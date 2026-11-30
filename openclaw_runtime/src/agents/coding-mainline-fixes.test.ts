import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ResourceLeaseManager,
  normalizeWorkspaceLeaseKey,
  resetResourceLeasesForTest,
} from "./resource-leases.js";
import {
  __resetBatchLocks,
  acquirePatchBatchLocks,
  withPatchBatchLocks,
} from "./apply-patch-batch-lock.js";
import { withFileMutationQueue } from "./sessions/tools/file-mutation-queue.js";
import {
  __resetWriteJournals,
  createUndoWriteTool,
  getOrCreateWriteJournal,
  listJournalSnapshotFiles,
  wrapToolWithWriteJournal,
} from "./tools/write-journal.js";
import { createEditTool } from "./sessions/tools/edit.js";
import { createWriteTool } from "./sessions/tools/write.js";
import { createStaleWriteGuard } from "./stale-write-guard.js";
import {
  __resetSessionReadHashes,
  getSessionReadHash,
  hashFileContent,
  recordSessionReadHash,
} from "./session-read-hashes.js";
import { wrapToolWithParseOnTouch } from "./parse-on-touch.js";
import { wrapToolWithWriteSideEffects } from "./write-side-effects.js";
import {
  getBackgroundWorkGate,
  resetBackgroundWorkGateForTest,
} from "../resources/background-work-gate.js";
import {
  managedProcessReservations,
  setManagedProcessHostPressure,
  setSharedBackgroundWorkDefer,
} from "./verseshell/managed-process-reservation.js";
import {
  admitManagedProcess,
  configureManagedProcessCapacity,
  managedProcessCapacityStats,
  resetManagedProcessCapacity,
} from "./verseshell/managed-process-capacity.js";
import { closeOpenClawStateDatabaseForTest } from "../state/openclaw-state-db.js";
import {
  collectWindowsSubtree,
  killProcessTree,
  selectMatchingWindowsSurvivors,
  type WindowsProcessEntry,
} from "../../packages/agent-core/src/harness/env/kill-tree.js";
import {
  createBashRawOutputCapture,
  sliceUtf8BufferSafe,
} from "./bash-raw-output-capture.js";
import { runExecProcess } from "./bash-tools.exec-runtime.js";
import { createExecPermissionEffect } from "./bash-tools.exec-permission.js";
import { sessionAdmissionRegistry } from "../sessions/session-admission-registry.js";
import { getProcessSupervisor } from "../process/supervisor/index.js";
import type { RunExit } from "../process/supervisor/types.js";
import type { AnyAgentTool } from "./agent-tools.types.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 10));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  try {
    setManagedProcessHostPressure(false);
  } catch {
    // ignore if db was closed
  }
  try {
    setSharedBackgroundWorkDefer(false);
  } catch {
    // ignore if db was closed
  }
  resetManagedProcessCapacity();
  resetResourceLeasesForTest();
  __resetBatchLocks();
  __resetWriteJournals();
  __resetSessionReadHashes();
  resetBackgroundWorkGateForTest();
  sessionAdmissionRegistry.clearForTests();
  closeOpenClawStateDatabaseForTest();
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("#300 unified file write locks, parent realpath, and per-kind queue bounds", () => {
  it("serializes acquirePatchBatchLocks and withFileMutationQueue on the same file", async () => {
    const dir = makeTempDir("clawx-300-");
    const target = path.join(dir, "shared.ts");
    fs.writeFileSync(target, "v0", "utf8");

    const events: string[] = [];
    const releasePatch = await acquirePatchBatchLocks([target]);
    events.push("patch:acquired");

    const writerDone = withFileMutationQueue(target, async () => {
      events.push("writer:started");
    });

    await flush();
    expect(events).toEqual(["patch:acquired"]);

    releasePatch();
    await writerDone;
    expect(events).toEqual(["patch:acquired", "writer:started"]);
  });

  it("supports reentrant withFileMutationQueue inside withPatchBatchLocks without deadlocking", async () => {
    const dir = makeTempDir("clawx-300-reentrant-");
    const target = path.join(dir, "file.ts");
    fs.writeFileSync(target, "v0", "utf8");

    const gate = deferred();
    const events: string[] = [];

    const outer = withPatchBatchLocks([target], async () => {
      events.push("outer:start");
      await withFileMutationQueue(target, async () => {
        events.push("inner:start");
        await gate.promise;
        events.push("inner:end");
      });
      events.push("outer:end");
    });

    await flush();
    expect(events).toEqual(["outer:start", "inner:start"]);

    const competitor = acquirePatchBatchLocks([target]).then((rel) => {
      events.push("competitor:acquired");
      rel();
    });

    await flush();
    expect(events).not.toContain("competitor:acquired");

    gate.resolve();
    await Promise.all([outer, competitor]);
    expect(events).toEqual([
      "outer:start",
      "inner:start",
      "inner:end",
      "outer:end",
      "competitor:acquired",
    ]);
  });

  it("aborts queued acquirePatchBatchLocks and releases partially held locks", async () => {
    const dir = makeTempDir("clawx-300-abort-");
    const fileA = path.join(dir, "a.ts");
    const fileB = path.join(dir, "b.ts");
    fs.writeFileSync(fileA, "a", "utf8");
    fs.writeFileSync(fileB, "b", "utf8");

    const releaseB = await acquirePatchBatchLocks([fileB]);
    const controller = new AbortController();
    const pendingBatch = acquirePatchBatchLocks([fileA, fileB], { signal: controller.signal });

    await flush();
    controller.abort();
    await expect(pendingBatch).rejects.toMatchObject({ name: "AbortError" });

    const releaseA = await acquirePatchBatchLocks([fileA], { timeoutMs: 200 });
    releaseA();
    releaseB();
  });

  it("resolves parent directory realpath for non-existent target files", () => {
    const dir = makeTempDir("clawx-300-link-");
    const realDir = path.join(dir, "real");
    const linkDir = path.join(dir, "alias");
    fs.mkdirSync(realDir, { recursive: true });
    fs.symlinkSync(realDir, linkDir, process.platform === "win32" ? "junction" : "dir");

    const viaReal = normalizeWorkspaceLeaseKey(path.join(realDir, "sub", "new.ts"));
    const viaLink = normalizeWorkspaceLeaseKey(path.join(linkDir, "sub", "new.ts"));
    expect(viaLink).toBe(viaReal);
  });

  it("isolates queueLength per lease kind so fileMutation waiters do not starve workspaceSearch", async () => {
    const manager = new ResourceLeaseManager({ queueLength: 1 });
    const heldFile = await manager.acquire("fileMutation", "file-a");
    const queuedFile = manager.acquire("fileMutation", "file-a", { timeoutMs: 0 });
    await expect(manager.acquire("fileMutation", "file-a", { timeoutMs: 0 })).rejects.toMatchObject({
      code: "RESOURCE_QUEUE_FULL",
    });

    const searchLease = await manager.acquire("workspaceSearch", "ws-1");
    searchLease.release();

    heldFile.release();
    (await queuedFile).release();
  });
});

describe("#301 write-journal discards snapshots on no-op failures", () => {
  it("does not leave stale journal entries when edit fails to match", async () => {
    const dir = makeTempDir("clawx-301-");
    const target = path.join(dir, "app.ts");
    fs.writeFileSync(target, "export const x = 1;\n", "utf8");

    const sessionId = "sess-301";
    const writeTool = wrapToolWithWriteJournal(
      createWriteTool(dir) as unknown as AnyAgentTool,
      { workspaceRoot: dir, sessionId, enabled: true },
    );
    const editTool = wrapToolWithWriteJournal(
      createEditTool(dir) as unknown as AnyAgentTool,
      { workspaceRoot: dir, sessionId, enabled: true },
    );
    const undoTool = createUndoWriteTool({ workspaceRoot: dir, sessionId, enabled: true })!;

    await writeTool.execute("w1", { path: "app.ts", content: "export const x = 2;\n" });
    expect(getOrCreateWriteJournal(dir, sessionId).entries).toHaveLength(1);

    await expect(
      editTool.execute("e1", {
        path: "app.ts",
        edits: [{ oldText: "DOES_NOT_EXIST", newText: "export const x = 3;" }],
      }),
    ).rejects.toThrow();

    expect(getOrCreateWriteJournal(dir, sessionId).entries).toHaveLength(1);
    expect(listJournalSnapshotFiles(dir, sessionId)).toHaveLength(1);

    const undoRes = await undoTool.execute("u1", { steps: 1 });
    expect(JSON.parse((undoRes.content[0] as { text: string }).text)).toMatchObject({
      ok: true,
      restored: ["app.ts"],
    });
    expect(fs.readFileSync(target, "utf8")).toBe("export const x = 1;\n");
  });
});

describe("#298 cross-process BackgroundWorkGate sync and lease pressure wakeup", () => {
  it("propagates shared SQLite defer/pressure to BackgroundWorkGate while keeping foreground exempt", () => {
    const dbDir = makeTempDir("clawx-298-db-");
    vi.stubEnv("CLAWX_EXECUTION_STATE_PATH", path.join(dbDir, "execution-state.sqlite"));
    resetBackgroundWorkGateForTest();

    const gate = getBackgroundWorkGate();
    expect(gate.shouldDefer("background")).toBe(false);

    setSharedBackgroundWorkDefer(true);
    expect(gate.shouldDefer("background")).toBe(true);
    expect(gate.shouldDefer("foreground")).toBe(false);
    expect(gate.shouldResume("background")).toBe(false);

    setSharedBackgroundWorkDefer(false);
    expect(gate.shouldDefer("background")).toBe(false);
    expect(gate.shouldResume("background")).toBe(true);

    setManagedProcessHostPressure(true);
    expect(gate.shouldDefer("background")).toBe(true);
    setManagedProcessHostPressure(false);
    expect(gate.shouldDefer("background")).toBe(false);
  });

  it("does not self-lock Main BackgroundWorkGate.update recovery on its own shared defer row", () => {
    const dbDir = makeTempDir("clawx-298-self-lock-");
    vi.stubEnv("CLAWX_EXECUTION_STATE_PATH", path.join(dbDir, "execution-state.sqlite"));
    resetBackgroundWorkGateForTest();
    let nowMs = 1_000;
    const gate = getBackgroundWorkGate();
    const entered = gate.update({ shedSignal: true, queueDepth: 0 });
    expect(entered.deferring).toBe(true);
    setSharedBackgroundWorkDefer(true);
    expect(gate.shouldDefer("background")).toBe(true);

    // Advance past default minDwellMs (10s) and clear local shed signal.
    vi.useFakeTimers();
    try {
      nowMs += 20_000;
      vi.setSystemTime(Date.now() + nowMs);
      const recovered = gate.update({ shedSignal: false, queueDepth: 0 });
      expect(recovered.deferring).toBe(false);
      setSharedBackgroundWorkDefer(recovered.deferring);
      expect(gate.getState().deferring).toBe(false);
      expect(gate.shouldDefer("background")).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("wakes pressure-blocked workspaceExec waiters once host pressure clears", async () => {
    const dbDir = makeTempDir("clawx-298-wake-");
    vi.stubEnv("CLAWX_EXECUTION_STATE_PATH", path.join(dbDir, "execution-state.sqlite"));
    const manager = new ResourceLeaseManager({ pressurePollMs: 20 });

    setManagedProcessHostPressure(true);
    const first = await manager.acquire("workspaceExec", "ws-pressure", { timeoutMs: 2_000 });
    let secondGranted = false;
    const secondPromise = manager
      .acquire("workspaceExec", "ws-pressure", { timeoutMs: 2_000 })
      .then((lease) => {
        secondGranted = true;
        return lease;
      });

    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(secondGranted).toBe(false);

    setManagedProcessHostPressure(false);
    const second = await secondPromise;
    expect(secondGranted).toBe(true);

    second.release();
    first.release();
  });
});

describe("#299 & #302 native runExecProcess capacity, workspace lease, and PTY fallback permit", () => {
  it("queues concurrent native runExecProcess behind managed process capacity and releases cleanly", async () => {
    const dbDir = makeTempDir("clawx-299-db-");
    const workdir = makeTempDir("clawx-299-ws-");
    vi.stubEnv("CLAWX_EXECUTION_STATE_PATH", path.join(dbDir, "execution-state.sqlite"));
    configureManagedProcessCapacity({ maxLiveProcesses: 1 });

    const waitGate = deferred<RunExit>();
    const supervisor = getProcessSupervisor();
    let spawnCount = 0;
    const spawnSpy = vi.spyOn(supervisor, "spawn").mockImplementation(async () => {
      const callIndex = ++spawnCount;
      return {
        runId: callIndex === 1 ? "run-1" : "run-2",
        pid: callIndex === 1 ? 4242 : 4243,
        startedAtMs: Date.now(),
        stdin: undefined,
        wait: () =>
          callIndex === 1
            ? waitGate.promise
            : Promise.resolve({
                exitCode: 0,
                exitSignal: null,
                reason: "exit" as const,
                timedOut: false,
                noOutputTimedOut: false,
                durationMs: 5,
                stdout: "two\n",
                stderr: "",
                termination: "verified" as const,
              }),
        cancel: () => {},
      };
    });

    const first = await runExecProcess({
      command: "echo one",
      permissionEffect: createExecPermissionEffect({
        ownerDecisionRef: "test-299-1",
        command: "echo one",
        host: "gateway",
        workdir,
        agentId: "agent-299",
      }),
      workdir,
      env: {},
      usePty: false,
      warnings: [],
      maxOutput: 4096,
      pendingMaxOutput: 4096,
      notifyOnExit: false,
      agentId: "agent-299",
      timeoutSec: 5,
    });
    expect(managedProcessCapacityStats().live).toBe(1);

    let secondStarted = false;
    const secondPromise = runExecProcess({
      command: "echo two",
      permissionEffect: createExecPermissionEffect({
        ownerDecisionRef: "test-299-2",
        command: "echo two",
        host: "gateway",
        workdir,
        agentId: "agent-299",
      }),
      workdir,
      env: {},
      usePty: false,
      warnings: [],
      maxOutput: 4096,
      pendingMaxOutput: 4096,
      notifyOnExit: false,
      agentId: "agent-299",
      timeoutSec: 5,
    }).then((handle) => {
      secondStarted = true;
      return handle;
    });

    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(secondStarted).toBe(false);
    expect(spawnSpy).toHaveBeenCalledTimes(1);

    waitGate.resolve({
      exitCode: 0,
      exitSignal: null,
      reason: "exit",
      timedOut: false,
      noOutputTimedOut: false,
      durationMs: 10,
      stdout: "one\n",
      stderr: "",
      termination: "verified",
    });
    await first.promise;
    const second = await secondPromise;
    await second.promise;
    await flush();

    expect(secondStarted).toBe(true);
    expect(managedProcessCapacityStats().live).toBe(0);
    expect(spawnSpy).toHaveBeenCalledTimes(2);
  });

  it("rejects native runExecProcess with E_PROCESS_CAPACITY_LIMIT when shared host quota is exhausted", async () => {
    const dbDir = makeTempDir("clawx-299-host-db-");
    const workdir = makeTempDir("clawx-299-host-ws-");
    vi.stubEnv("CLAWX_EXECUTION_STATE_PATH", path.join(dbDir, "execution-state.sqlite"));
    configureManagedProcessCapacity({ maxLiveProcesses: 1 });

    const external = admitManagedProcess({ owner: "external-terminal" });
    if (!external.ok) {
      throw new Error("expected initial external managed process slot");
    }
    external.lease.markDispatched();

    const supervisor = getProcessSupervisor();
    const spawnSpy = vi.spyOn(supervisor, "spawn");

    await expect(
      runExecProcess({
        command: "echo blocked",
        permissionEffect: createExecPermissionEffect({
          ownerDecisionRef: "test-299-host-1",
          command: "echo blocked",
          host: "gateway",
          workdir,
          agentId: "agent-299",
        }),
        workdir,
        env: {},
        usePty: false,
        warnings: [],
        maxOutput: 4096,
        pendingMaxOutput: 4096,
        notifyOnExit: false,
        agentId: "agent-299",
        timeoutSec: 5,
      }),
    ).rejects.toMatchObject({ code: "E_PROCESS_CAPACITY_LIMIT" });

    expect(spawnSpy).not.toHaveBeenCalled();
    external.lease.markTerminal();
    external.lease.release();
    expect(managedProcessCapacityStats().live).toBe(0);
  });

  it.each(["residual", "unknown"] as const)(
    "retains managed capacity when the process tree exits as %s",
    async (termination) => {
      const dbDir = makeTempDir(`clawx-299-${termination}-db-`);
      const workdir = makeTempDir(`clawx-299-${termination}-ws-`);
      vi.stubEnv("CLAWX_EXECUTION_STATE_PATH", path.join(dbDir, "execution-state.sqlite"));
      configureManagedProcessCapacity({ maxLiveProcesses: 1 });

      const supervisor = getProcessSupervisor();
      vi.spyOn(supervisor, "spawn").mockResolvedValue({
        runId: `run-${termination}`,
        startedAtMs: Date.now(),
        wait: async () => ({
          exitCode: 0,
          exitSignal: null,
          reason: "exit",
          timedOut: false,
          noOutputTimedOut: false,
          durationMs: 5,
          stdout: "done\n",
          stderr: "",
          termination,
        }),
        cancel: () => {},
      });

      const handle = await runExecProcess({
        command: "echo done",
        permissionEffect: createExecPermissionEffect({
          ownerDecisionRef: `test-299-${termination}`,
          command: "echo done",
          host: "gateway",
          workdir,
          agentId: "agent-299",
        }),
        workdir,
        env: {},
        usePty: false,
        warnings: [],
        maxOutput: 4096,
        pendingMaxOutput: 4096,
        notifyOnExit: false,
        agentId: "agent-299",
        timeoutSec: 5,
      });
      await handle.promise;

      expect(managedProcessReservations()).toMatchObject([
        { phase: "unknown", failure: `process-tree-${termination}` },
      ]);
      expect(managedProcessCapacityStats().live).toBe(1);
      expect(admitManagedProcess()).toMatchObject({
        ok: false,
        reason: "capacity",
        live: 1,
        limit: 1,
      });
    },
  );

  it("holds session admission permit across PTY-to-child fallback and releases once (#302)", async () => {
    const dbDir = makeTempDir("clawx-302-db-");
    const workdir = makeTempDir("clawx-302-ws-");
    vi.stubEnv("CLAWX_EXECUTION_STATE_PATH", path.join(dbDir, "execution-state.sqlite"));

    const observedInFlightDuringFallback: number[] = [];
    const supervisor = getProcessSupervisor();
    let calls = 0;
    vi.spyOn(supervisor, "spawn").mockImplementation(async () => {
      calls += 1;
      if (calls === 1) {
        throw new Error("PTY spawn failed");
      }
      observedInFlightDuringFallback.push(
        sessionAdmissionRegistry.snapshot({
          agentId: "agent-1",
          canonicalSessionKey: "sess-pty",
          expectedSessionId: "gen-1",
        })?.active ?? 0,
      );
      return {
        runId: "run-fallback",
        pid: 5151,
        startedAtMs: Date.now(),
        stdin: undefined,
        wait: async () => ({
          exitCode: 0,
          exitSignal: null,
          reason: "exit" as const,
          timedOut: false,
          noOutputTimedOut: false,
          durationMs: 5,
          stdout: "ok",
          stderr: "",
          termination: "verified" as const,
        }),
        cancel: () => {},
      };
    });

    const handle = await runExecProcess({
      command: "echo fallback",
      permissionEffect: createExecPermissionEffect({
        ownerDecisionRef: "test-302-1",
        command: "echo fallback",
        host: "gateway",
        workdir,
        agentId: "agent-1",
        sessionKey: "sess-pty",
        expectedSessionId: "gen-1",
      }),
      workdir,
      env: {},
      usePty: true,
      warnings: [],
      maxOutput: 4096,
      pendingMaxOutput: 4096,
      notifyOnExit: false,
      agentId: "agent-1",
      sessionKey: "sess-pty",
      expectedSessionId: "gen-1",
      timeoutSec: 5,
    });
    await handle.promise;

    expect(calls).toBe(2);
    expect(observedInFlightDuringFallback).toEqual([1]);
    expect(
      sessionAdmissionRegistry.snapshot({
        agentId: "agent-1",
        canonicalSessionKey: "sess-pty",
        expectedSessionId: "gen-1",
      })?.active ?? 0,
    ).toBe(0);
  });
});

describe("#303 stale-write self-refresh, parse-on-touch zero-TOCTOU, and bounded hashes", () => {
  it("allows read -> edit -> write in the same session without false STALE_WRITE", async () => {
    const dir = makeTempDir("clawx-303-");
    const target = path.join(dir, "mod.ts");
    const original = "export const v = 1;\n";
    fs.writeFileSync(target, original, "utf8");
    const sessionId = "sess-303";

    recordSessionReadHash(sessionId, "mod.ts", hashFileContent(original));

    const editTool = wrapToolWithWriteSideEffects(
      createEditTool(dir) as unknown as AnyAgentTool,
      {
        workspaceRoot: dir,
        sessionId,
        parseOnWriteEnabled: false,
        syntaxCheckEnabled: false,
        diagEnabled: false,
        verifyConsumeEnabled: false,
        testRunnerDetectEnabled: false,
      },
    );
    const writeTool = wrapToolWithWriteSideEffects(
      createWriteTool(dir, {
        beforeWrite: createStaleWriteGuard(
          { workspaceRoot: dir, sessionId, enabled: true },
          (p) => fs.promises.readFile(p),
        ),
      }) as unknown as AnyAgentTool,
      {
        workspaceRoot: dir,
        sessionId,
        parseOnWriteEnabled: false,
        syntaxCheckEnabled: false,
        diagEnabled: false,
        verifyConsumeEnabled: false,
        testRunnerDetectEnabled: false,
      },
    );

    await editTool.execute("e1", {
      path: "mod.ts",
      edits: [{ oldText: "v = 1", newText: "v = 2" }],
    });

    await expect(
      writeTool.execute("w1", { path: "mod.ts", content: "export const v = 3;\n" }),
    ).resolves.toBeDefined();

    fs.writeFileSync(target, "export const v = 999;\n", "utf8");
    await expect(
      writeTool.execute("w2", { path: "mod.ts", content: "export const v = 4;\n" }),
    ).rejects.toMatchObject({ code: "STALE_WRITE" });

    await expect(
      writeTool.execute("w3", { path: "mod.ts", content: "export const v = 4;\n", force: true }),
    ).resolves.toBeDefined();
  });

  it("reuses read result SHA-256 in parse-on-touch to prevent TOCTOU", async () => {
    const dir = makeTempDir("clawx-303-toctou-");
    const target = path.join(dir, "race.ts");
    const v1 = "const a = 1;\n";
    const v2 = "const a = 2;\n";
    fs.writeFileSync(target, v1, "utf8");

    const stubRead: AnyAgentTool = {
      name: "read",
      label: "read",
      description: "stub read",
      parameters: {},
      execute: async () => {
        fs.writeFileSync(target, v2, "utf8");
        return {
          content: [{ type: "text", text: v1 }],
          details: {
            versegit_basis: { fileSha256: hashFileContent(v1) },
          },
        };
      },
    } as unknown as AnyAgentTool;

    const wrapped = wrapToolWithParseOnTouch(stubRead, {
      workspaceRoot: dir,
      sessionId: "sess-toctou",
      trackReadHashes: true,
    });
    await wrapped.execute("r1", { path: "race.ts" });

    expect(getSessionReadHash("sess-toctou", "race.ts")).toBe(hashFileContent(v1));
  });
});

describe("#302 Windows kill-tree survivor matching and PID reuse protection", () => {
  it("force-kills orphaned descendants and skips reused root PIDs", async () => {
    const initialTable = new Map<number, WindowsProcessEntry>([
      [100, { pid: 100, parentPid: 1, creationToken: "1000" }],
      [200, { pid: 200, parentPid: 100, creationToken: "2000" }],
      [300, { pid: 300, parentPid: 200, creationToken: "3000" }],
      [999, { pid: 999, parentPid: 1, creationToken: "9999" }],
    ]);
    const captured = collectWindowsSubtree(100, initialTable);
    expect([...captured.keys()]).toEqual([100, 200, 300]);

    const laterTable = new Map<number, WindowsProcessEntry>([
      [100, { pid: 100, parentPid: 1, creationToken: "5555" }],
      [300, { pid: 300, parentPid: 200, creationToken: "3000" }],
      [999, { pid: 999, parentPid: 1, creationToken: "9999" }],
    ]);
    expect(selectMatchingWindowsSurvivors(captured, laterTable)).toEqual([300]);

    if (process.platform === "win32") {
      const calls: string[][] = [];
      let probeCalls = 0;
      killProcessTree(100, {
        graceMs: 25,
        probeWindowsProcesses: async () => (++probeCalls === 1 ? initialTable : laterTable),
        runTaskkillImpl: (args) => calls.push(args),
      });
      await new Promise((resolve) => setTimeout(resolve, 80));
      expect(calls).toEqual([
        ["/T", "/PID", "100"],
        ["/F", "/T", "/PID", "300"],
      ]);
    }
  });
});

describe("#304 bash-raw-output-capture UTF-8 safe truncation and buffered spill", () => {
  it("never splits multi-byte UTF-8 characters when truncating at byte budget", () => {
    const sample = Buffer.from("a中😀b", "utf8");
    expect(sliceUtf8BufferSafe(sample, 1).toString("utf8")).toBe("a");
    expect(sliceUtf8BufferSafe(sample, 2).toString("utf8")).toBe("a");
    expect(sliceUtf8BufferSafe(sample, 3).toString("utf8")).toBe("a");
    expect(sliceUtf8BufferSafe(sample, 4).toString("utf8")).toBe("a中");
    expect(sliceUtf8BufferSafe(sample, 7).toString("utf8")).toBe("a中");
    expect(sliceUtf8BufferSafe(sample, 8).toString("utf8")).toBe("a中😀");
    expect(sliceUtf8BufferSafe(sample, 9).toString("utf8")).toBe("a中😀b");
  });

  it("handles small in-memory capture and >32KiB spilled capture with clean truncation", () => {
    const archiveRoot = makeTempDir("clawx-304-archive-");

    const small = createBashRawOutputCapture({
      sessionId: "sess-304",
      itemKey: "small",
      archiveRoot,
      maxBytes: 1024,
    });
    small.append("stdout", "hello ");
    small.append("stderr", "世界");
    const smallRes = small.finalize();
    expect(smallRes?.truncated).toBe(false);
    expect(smallRes?.byteCount).toBe(Buffer.byteLength("hello 世界", "utf8"));
    expect(smallRes?.handle).toBeDefined();

    const spilled = createBashRawOutputCapture({
      sessionId: "sess-304",
      itemKey: "spilled",
      archiveRoot,
      maxBytes: 40_000,
    });
    const chunk = "测试输出line-0123456789\n";
    for (let i = 0; i < 3000; i += 1) {
      spilled.append("stdout", chunk);
    }
    const spilledRes = spilled.finalize();
    expect(spilledRes?.truncated).toBe(true);
    expect(spilledRes?.byteCount).toBeLessThanOrEqual(40_000);
    expect(spilledRes?.handle).toBeDefined();
  });
});
