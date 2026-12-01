// @vitest-environment node
import { DatabaseSync } from "node:sqlite";
import {
  appendFileSync,
  mkdtempSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { BlockStore } from "../../openclaw_runtime/src/context-engine/block-store";
import { OPENCLAW_STATE_SCHEMA_SQL } from "../../openclaw_runtime/src/state/openclaw-state-schema.generated";
import { SessionManager } from "../../openclaw_runtime/src/agents/sessions/session-manager";
import {
  acquireSessionWriteLock,
  drainSessionWriteLockStateForTest,
  testing as sessionLockTesting,
} from "../../openclaw_runtime/src/agents/session-write-lock";
import { createEmbeddedAttemptSessionLockController } from "../../openclaw_runtime/src/agents/embedded-agent-runner/run/attempt.session-lock";
import {
  createSessionContextUpdateSourceReader,
  withSessionContextUpdateSourceReader,
  type ContextUpdateExecution,
  type ContextUpdatePin,
} from "../../openclaw_runtime/src/context-engine/context-update";
import {
  prepareContextArchive,
  stableContentHash,
  verifyContextArchiveHandle,
} from "../../openclaw_runtime/src/context-engine/registry/context-item-registry";
import type { AutonomySessionScope, TaskId } from "../../shared/types/identity-scope";
import { cleanupContextArchiveArtifacts } from "../../electron/utils/session-files";

const roots: string[] = [];
const databases: DatabaseSync[] = [];
const observations: unknown[] = [];
afterEach(async () => {
  await drainSessionWriteLockStateForTest();
  for (const db of databases.splice(0)) db.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  vi.unstubAllEnvs();
});
afterAll(() => {
  const output = process.env.CLAWX_C03_OUTPUT;
  if (!output) return;
  mkdirSync(output, { recursive: true });
  writeFileSync(
    join(output, "transcript-owner-fence.json"),
    JSON.stringify({ driven_by: "agent", observations }, null, 2),
  );
});
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "c03-transcript-"));
  roots.push(root);
  vi.stubEnv("OPENCLAW_CONTEXT_ARCHIVE_DIR", join(root, "archives"));
  const manager = SessionManager.create(root, join(root, "sessions"));
  const user = manager.appendMessage({ role: "user", content: "inspect", timestamp: 1 });
  const assistant = manager.appendMessage({
    role: "assistant",
    content: [{ type: "toolCall", id: "call-a", name: "read", arguments: {} }],
    api: "openai-responses",
    provider: "test",
    model: "test",
    stopReason: "toolUse",
    timestamp: 2,
    usage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
  });
  manager.appendMessage({
    role: "toolResult",
    toolCallId: "call-a",
    toolName: "read",
    content: [{ type: "text", text: "original result" }],
    isError: false,
    timestamp: 3,
  });
  const db = new DatabaseSync(join(root, "state.sqlite"));
  db.exec(OPENCLAW_STATE_SCHEMA_SQL);
  databases.push(db);
  const store = new BlockStore(db);
  const scope = {
    workspaceId: "ws",
    projectId: "ws",
    sessionKey: "agent:main:c03",
    sessionGeneration: "g1",
  } as AutonomySessionScope;
  const credential = {
    taskNodeId: "task-a" as TaskId,
    sessionKey: scope.sessionKey,
    generation: "g1",
    epoch: 1,
  };
  const identity = { scope, sessionId: manager.getSessionId(), credential, taskRevision: 1 };
  const provisional: ContextUpdatePin = {
    itemId: `ctx:${manager.getSessionId()}/observation/${assistant}`,
    revision: "pending",
    digest: stableContentHash(""),
    offset: 0,
    length: 1,
  };
  const execution = (
    read: ReturnType<typeof createSessionContextUpdateSourceReader>,
  ): ContextUpdateExecution => ({
    ...identity,
    sessionId: manager.getSessionId(),
    role: "implementer",
    effectiveFromModelCall: {
      run: {
        runId: "run" as ContextUpdateExecution["effectiveFromModelCall"]["run"]["runId"],
        scope,
      },
      callId: "next",
      modelCallIndex: 1,
    },
    readAuthority: (pins) => ({
      ...identity,
      sessionId: manager.getSessionId(),
      permission: { allowed: true, decisionRef: "d1", policyDigest: "p1", revocationEpoch: "r1" },
      sources: read(pins),
    }),
  });
  const controller = () =>
    createEmbeddedAttemptSessionLockController({
      acquireSessionWriteLock,
      lockOptions: {
        sessionFile: manager.getSessionFile()!,
        timeoutMs: 1000,
        staleMs: 30000,
        maxHoldMs: 60000,
      },
    });
  return {
    root,
    db,
    store,
    manager,
    user,
    assistant,
    identity,
    provisional,
    execution,
    controller,
  };
}
describe("C03 persisted transcript owner fence", () => {
  it("checks the persisted owner on a pinless update even when the authority reader skips source reads", async () => {
    const f = fixture(),
      controller = await f.controller();
    try {
      await withSessionContextUpdateSourceReader(f.manager, controller, async (read) => {
        const execution = f.execution(read);
        execution.readAuthority = () => ({
          ...f.identity,
          sessionId: f.manager.getSessionId(),
          sources: [],
          permission: {
            allowed: true,
            decisionRef: "d1",
            policyDigest: "p1",
            revocationEpoch: "r1",
          },
        });
        const base = f.store.readContextUpdateView(execution);
        queueMicrotask(() => appendFileSync(f.manager.getSessionFile()!, "\n"));
        const result = await f.store.applyContextUpdate(
          {
            operationId: "pinless-change",
            baseRevision: base.revision,
            baseDigest: base.digest,
            operation: "note_replace",
            content: "must not publish",
          },
          execution,
        );
        expect(result).toEqual({ accepted: false, reason: "transcript_owner_changed" });
        expect(f.store.readContextUpdateView(execution).revision).toBe(0);
        observations.push({ scenario: "pinless-owner-fence", result });
      });
    } finally {
      await controller.dispose();
    }
  });
  it("retains buffered owner entries when refresh is refused", async () => {
    const root = mkdtempSync(join(tmpdir(), "c03-pending-transcript-"));
    roots.push(root);
    const manager = SessionManager.create(root, join(root, "sessions"));
    manager.appendMessage({ role: "user", content: "begin", timestamp: 1 });
    const pending = manager.appendCustomMessageEntry("context", "pending owner context", false);
    const file = manager.getSessionFile()!;
    const original = readFileSync(file, "utf8");
    const controller = await createEmbeddedAttemptSessionLockController({
      acquireSessionWriteLock,
      lockOptions: { sessionFile: file, timeoutMs: 1000, staleMs: 30000, maxHoldMs: 60000 },
    });
    try {
      await expect(
        withSessionContextUpdateSourceReader(manager, controller, async (read) => read([])),
      ).rejects.toThrow("transcript_entries_pending");
      expect(manager.getLeafId()).toBe(pending);
      expect(manager.getEntry(pending)?.type).toBe("custom_message");
      expect(readFileSync(file, "utf8")).toBe(original);
      const next = manager.appendMessage({ role: "user", content: "continue", timestamp: 2 });
      expect(manager.getEntry(next)?.parentId).toBe(pending);
      expect(SessionManager.open(file).getEntry(pending)?.type).toBe("custom_message");
      observations.push({
        scenario: "pending-transcript-entry-preserved",
        pending,
        parent: manager.getEntry(next)?.parentId,
      });
    } finally {
      await controller.dispose();
    }
  });
  it.each(["branch", "reset"] as const)(
    "preserves an explicit %s selection and its next append parent",
    async (mode) => {
      const f = fixture();
      const selected = mode === "branch" ? f.user : null;
      if (selected) f.manager.branch(selected);
      else f.manager.resetLeaf();
      const before = readFileSync(f.manager.getSessionFile()!, "utf8");
      const controller = await f.controller();
      try {
        await withSessionContextUpdateSourceReader(f.manager, controller, async (read) => {
          expect(() => read([f.provisional])).toThrow("source_missing");
          expect(f.manager.getLeafId()).toBe(selected);
          expect(readFileSync(f.manager.getSessionFile()!, "utf8")).toBe(before);
        });
        const appended = f.manager.appendMessage({
          role: "user",
          content: "continue selected branch",
          timestamp: 5,
        });
        expect(f.manager.getEntry(appended)?.parentId).toBe(selected);
        observations.push({
          scenario: `selected-${mode}`,
          parentId: f.manager.getEntry(appended)?.parentId,
        });
      } finally {
        await controller.dispose();
      }
    },
  );
  it("refuses unfenced persisted readers and refreshes a stale manager under its original lock", async () => {
    const f = fixture();
    expect(() => createSessionContextUpdateSourceReader(f.manager)).toThrow(
      "transcript_lock_required",
    );
    const other = SessionManager.open(f.manager.getSessionFile()!);
    other.branch(f.user);
    other.appendMessage({ role: "user", content: "new branch", timestamp: 4 });
    const controller = await f.controller();
    try {
      await expect(
        withSessionContextUpdateSourceReader(f.manager, controller, async (read) =>
          read([f.provisional]),
        ),
      ).rejects.toThrow("source_missing");
      expect(f.store.readContextUpdateView(f.identity).revision).toBe(0);
      observations.push({
        scenario: "persisted-new-branch",
        revision: f.store.readContextUpdateView(f.identity).revision,
      });
    } finally {
      await controller.dispose();
    }
  });
  it("holds the transcript lock through asynchronous archive preparation and publication", async () => {
    const f = fixture(),
      controller = await f.controller();
    let escaped: ReturnType<typeof createSessionContextUpdateSourceReader> | undefined;
    try {
      const result = await withSessionContextUpdateSourceReader(
        f.manager,
        controller,
        async (read) => {
          escaped = read;
          const source = read([f.provisional])[0]!;
          const pin = {
            ...f.provisional,
            revision: source.revision,
            digest: stableContentHash(source.content),
            length: source.content.length,
          };
          const execution = f.execution(read);
          execution.archive = {
            prepare: prepareContextArchive,
            verify: async (handle) => {
              await expect(
                acquireSessionWriteLock({
                  sessionFile: f.manager.getSessionFile()!,
                  timeoutMs: 30,
                  allowReentrant: false,
                }),
              ).rejects.toThrow();
              return verifyContextArchiveHandle(handle);
            },
          };
          const view = f.store.readContextUpdateView(execution);
          return f.store.applyContextUpdate(
            {
              operationId: "persisted-offload",
              baseRevision: view.revision,
              baseDigest: view.digest,
              operation: "offload",
              pins: [pin],
            },
            execution,
          );
        },
      );
      expect(result.accepted).toBe(true);
      const view = f.store.readContextUpdateView(f.identity);
      expect(
        await verifyContextArchiveHandle(view.projection.items[0]!.archiveHandle!),
      ).toMatchObject({ ok: true });
      expect(() => escaped!([])).toThrow("transcript_owner_changed");
      observations.push({ scenario: "locked-publication", result, view });
    } finally {
      await controller.dispose();
    }
  });
  it.each(["corrupt", "replaced"] as const)(
    "refuses a %s transcript without rewriting its bytes",
    async (kind) => {
      const f = fixture();
      const file = f.manager.getSessionFile()!;
      const original = readFileSync(file, "utf8");
      const changed =
        kind === "corrupt"
          ? "{invalid header}\n"
          : original.replace(f.manager.getSessionId(), "another-session");
      writeFileSync(file, changed);
      const controller = await f.controller();
      try {
        await expect(
          withSessionContextUpdateSourceReader(f.manager, controller, async (read) => read([])),
        ).rejects.toThrow("transcript_owner_changed");
        expect(readFileSync(file, "utf8")).toBe(changed);
        observations.push({ scenario: `${kind}-transcript-readonly`, unchanged: true });
      } finally {
        await controller.dispose();
      }
    },
  );
  it.each(["deadline", "watchdog", "sidecar"] as const)(
    "refuses publication after transcript lease loss by %s",
    async (mode) => {
      const f = fixture(),
        controller = await f.controller();
      const realNow = Date.now.bind(Date);
      let clock: ReturnType<typeof vi.spyOn> | undefined;
      try {
        await withSessionContextUpdateSourceReader(f.manager, controller, async (read) => {
          const source = read([f.provisional])[0]!;
          const execution = f.execution(read);
          execution.archive = {
            prepare: prepareContextArchive,
            verify: async (handle) => {
              const verified = await verifyContextArchiveHandle(handle);
              if (mode === "deadline")
                clock = vi.spyOn(Date, "now").mockImplementation(() => realNow() + 60001);
              else if (mode === "watchdog")
                expect(await sessionLockTesting.runLockWatchdogCheck(realNow() + 60001)).toBe(1);
              else
                writeFileSync(
                  f.manager.getSessionFile()! + ".lock",
                  JSON.stringify({ pid: process.pid, createdAt: "replaced-owner" }),
                );
              return verified;
            },
          };
          const view = f.store.readContextUpdateView(execution);
          const result = await f.store.applyContextUpdate(
            {
              operationId: "expired-lease",
              baseRevision: view.revision,
              baseDigest: view.digest,
              operation: "offload",
              pins: [
                {
                  ...f.provisional,
                  revision: source.revision,
                  digest: stableContentHash(source.content),
                  length: source.content.length,
                },
              ],
            },
            execution,
          );
          expect(result).toMatchObject({
            accepted: false,
            reason: expect.stringContaining("session"),
          });
          expect(f.store.readContextUpdateView(execution).revision).toBe(0);
          expect(controller.hasSessionTakeover()).toBe(true);
          observations.push({ scenario: "lost-transcript-lease", mode, result });
          clock?.mockRestore();
        });
      } finally {
        clock?.mockRestore();
        await controller.dispose();
      }
    },
  );
  it("rejects a transcript changed outside the lock before publishing the view", async () => {
    const f = fixture(),
      controller = await f.controller();
    try {
      await withSessionContextUpdateSourceReader(f.manager, controller, async (read) => {
        const source = read([f.provisional])[0]!;
        const execution = f.execution(read);
        execution.archive = {
          prepare: (input) => {
            const archive = prepareContextArchive(input);
            appendFileSync(f.manager.getSessionFile()!, "\n");
            return archive;
          },
          verify: verifyContextArchiveHandle,
        };
        const view = f.store.readContextUpdateView(execution);
        const result = await f.store.applyContextUpdate(
          {
            operationId: "stale-file",
            baseRevision: view.revision,
            baseDigest: view.digest,
            operation: "offload",
            pins: [
              {
                ...f.provisional,
                revision: source.revision,
                digest: stableContentHash(source.content),
                length: source.content.length,
              },
            ],
          },
          execution,
        );
        expect(result).toEqual({ accepted: false, reason: "transcript_owner_changed" });
        expect(f.store.readContextUpdateView(execution).revision).toBe(0);
        observations.push({ scenario: "out-of-band-write", result });
      });
    } finally {
      await controller.dispose();
    }
  });
  it("cleans an interrupted first preparation through the real host archive sweep", async () => {
    const f = fixture();
    const directory = join(f.root, "archives", f.manager.getSessionId());
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, "first.context-archive.json.pending"), "interrupted raw payload");
    writeFileSync(join(directory, "unrelated.pending"), "keep");
    const result = await cleanupContextArchiveArtifacts({ sessionIds: [f.manager.getSessionId()] });
    expect(result.errors).toEqual([]);
    expect(readdirSync(directory)).toEqual(["unrelated.pending"]);
    observations.push({ scenario: "first-preparation-host-delete", result });
  });
});
