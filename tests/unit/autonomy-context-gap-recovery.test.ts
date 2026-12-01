// @vitest-environment node
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TaskSystemStore } from "../../shared/task-system/store";
import { resolveTaskDomain } from "../../shared/task-system/identity";
import {
  normalizeAutonomySessionScope,
  type AutonomySessionScope,
} from "../../shared/types/identity-scope";
import type {
  ContextMaintenanceCostRecord,
  ContextMaintenanceOwner,
} from "../../openclaw_runtime/src/context-engine/context-maintenance-budget";
import {
  createContextEvidenceGap,
  detectCvkEvidenceGaps,
  recoverContextEvidenceGap,
  type ContextGapRecoveryInput,
} from "../../openclaw_runtime/src/context-engine/context-gap-recovery";
import { buildDeterministicCompressionArtifact } from "../../openclaw_runtime/packages/agent-core/src/harness/compaction/compression-artifact";
import { compileCvkFixtureSources } from "../../openclaw_runtime/src/context-engine/cvk/compiler";
import {
  mintContextHandle,
  type ContextExpandDeps,
} from "../../openclaw_runtime/src/context-engine/context-folding/expand";
import {
  createContextArchiveHandleForPayloadSync,
  verifyContextArchiveHandle,
} from "../../openclaw_runtime/src/context-engine/registry/context-item-registry";

const stores: TaskSystemStore[] = [];
const evidence: Record<string, unknown[]> = {
  "gap-detection": [],
  "recall-receipts": [],
  "unresolved-gaps": [],
};
const output = process.env.CLAWX_C05_OUTPUT;
if (output) {
  mkdirSync(output, { recursive: true });
  if (existsSync(join(output, "recall-receipts.json"))) throw new Error("C05_OUTPUT_EXISTS");
}
const hash = (text: string) => `sha256:${createHash("sha256").update(text).digest("hex")}`;
const scopeInput = {
  workspaceId: "workspace-c05",
  projectId: "project-c05",
  sessionKey: "agent:main:c05",
  sessionGeneration: "g-c05",
} as AutonomySessionScope;
const scope = normalizeAutonomySessionScope(scopeInput, scopeInput);

async function fixture(
  body = "exact-source-A-17\nnegative conclusion remains negative",
  archive = false,
) {
  const root = mkdtempSync(join(tmpdir(), "c05-owner-"));
  const domain = resolveTaskDomain(root);
  const store = new TaskSystemStore(domain);
  stores.push(store);
  const task = store.create(
    {
      objective: "Preserve the original task",
      target: ".",
      constraints: ["read only"],
      acceptance: [
        {
          id: "owner",
          description: "owner receipt",
          verification: { kind: "owner-receipt", owner: "fixture" },
        },
      ],
    },
    "create",
  ).task;
  const credential = store.claim(
    task.contract.taskNodeId,
    scope.sessionKey,
    scope.sessionGeneration,
    "claim",
  ).claim!;
  store.beginRun(credential, "run-c05");
  store.beginModelCall(credential, {
    callId: "call-c05",
    runId: "run-c05",
    provider: "fixture",
    model: "fixture",
  });
  store.recordModelUsage(credential, "call-c05", {
    terminal: "done",
    usage: { input: 32, output: 16, cacheRead: 0, cacheWrite: 0, total: 48 },
    costUsd: 0.05,
    priceVersion: "fixture-price",
    toolCallIdHashes: [],
    endedAt: Date.now() + 1,
  });
  const snapshot = store.traceSnapshot(task.contract.taskNodeId);
  const call = snapshot.usageEvents.find((row) => row.kind === "model_call_started")!
    .payload as ContextMaintenanceCostRecord["call"];
  const usage = (
    snapshot.usageEvents.find((row) => row.kind === "model_usage")!.payload as {
      usage: ContextMaintenanceCostRecord["usage"];
    }
  ).usage;
  const owner: ContextMaintenanceOwner = {
    identity: {
      scope,
      credential,
      taskRevision: task.contract.revision,
      provider: "fixture",
      model: "fixture",
      backendGeneration: "b-c05",
    },
    ownerRef: "TaskSystem/c05",
    phase: "recovery",
    sourceDigest: "bundle-c05",
    permissionAllowed: true,
    resourceAllowed: true,
    unsettledEffects: 0,
    actions: { limit: 8, used: 3, maintenanceUsed: 0 },
    readbacks: { sameGapUsed: 0, bytesUsed: 0 },
    cost: { limited: true, remainingUsd: 1 },
    remainingMs: 10000,
    window: {
      ownerRef: "effective-model/c05",
      totalTokens: 10000,
      promptTokens: 1000,
      contractTokens: 40,
      bootstrapTokens: 60,
      toolSchemaTokens: 100,
      outputReserveTokens: 500,
      basis: "tokenizer",
    },
    costs: [{ call, usage, phase: "execution" }],
  };
  const deps: ContextExpandDeps = {
    requester: {
      workspaceId: scope.workspaceId,
      sessionKey: scope.sessionKey,
      sessionId: "session-c05",
      actor: "host",
      depth: 0,
    },
    workspaceRoot: root,
  };
  writeFileSync(join(root, "evidence.txt"), body);
  const archived = archive
    ? createContextArchiveHandleForPayloadSync({
        sessionId: "session-c05",
        itemId: "c05-observation" as never,
        payload: body,
        archiveRoot: join(root, "archive"),
        source: { type: "transcript", sessionId: "session-c05", entryId: "entry-c05" },
      })
    : undefined;
  const minted = await mintContextHandle(
    {
      owner: archive ? "context-archive" : "workspace-file",
      resourceId: archived?.uri ?? "evidence.txt",
    },
    deps,
    archived ? { checksum: archived.checksum } : {},
  );
  if (!minted.ok) throw new Error(minted.diagnostic.code);
  let current = minted.handle;
  const gap = createContextEvidenceGap({
    taskNodeId: credential.taskNodeId,
    reason: "evidence_missing",
    resourceId: minted.handle.resourceId,
    selector: "full",
    checksum: minted.handle.checksum,
    handle: minted.handle,
  });
  const input: ContextGapRecoveryInput = {
    enabled: true,
    gap,
    requestId: "read-c05-1",
    expected: structuredClone(owner.identity),
    sourceDigest: owner.sourceDigest,
    store,
    deps,
    maxChars: 512,
    maxBytes: 2048,
    maxWallMs: 500,
    readBaseOwner: () => owner,
    readCurrentHandle: () => current,
  };
  return {
    root,
    domain,
    store,
    credential,
    owner,
    input,
    body,
    setCurrent: (handle: typeof current) => {
      current = handle;
    },
  };
}
afterEach(() => {
  for (const store of stores.splice(0)) store.close();
});

describe("C05 original Task readback accounting", () => {
  it("serializes simultaneous readback admission across two original Task processes", async () => {
    const runPair = async (
      f: Awaited<ReturnType<typeof fixture>>,
      gaps: string[],
      maxBytes: number,
    ) => {
      const barrier = join(f.root, "barrier");
      mkdirSync(barrier);
      const credentialPath = join(f.root, "credential.json");
      writeFileSync(credentialPath, JSON.stringify(f.credential));
      const budgetPath = join(f.root, "base-budget.json");
      writeFileSync(budgetPath, JSON.stringify(f.owner));
      const outputs = [join(f.root, "worker-a.json"), join(f.root, "worker-b.json")];
      const children = gaps.map((gapId, index) =>
        spawn(
          process.execPath,
          [
            "--import",
            "tsx",
            join(process.cwd(), "tests/unit/fixtures/context-readback-process.mjs"),
            process.cwd(),
            f.root,
            credentialPath,
            gapId,
            `worker-${index}`,
            barrier,
            outputs[index],
            String(maxBytes),
            budgetPath,
          ],
          { cwd: process.cwd(), windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
        ),
      );
      const completions = children.map(
        (child) =>
          new Promise<void>((resolve, reject) => {
            let diagnostic = "";
            child.stderr?.on("data", (data) => {
              diagnostic += String(data);
            });
            child.on("error", reject);
            child.on("close", (code) =>
              code === 0 ? resolve() : reject(new Error(diagnostic || `worker exit ${code}`)),
            );
          }),
      );
      // Child setup can fail before the parent reaches the shared start barrier.
      for (const completion of completions) void completion.catch(() => {});
      try {
        const deadline = Date.now() + 15000;
        while (![0, 1].every((index) => existsSync(join(barrier, `worker-${index}.ready`)))) {
          if (Date.now() > deadline) throw new Error("READBACK_WORKER_READY_TIMEOUT");
          await new Promise((resolve) => setTimeout(resolve, 5));
        }
        writeFileSync(join(barrier, "go"), "go");
        await Promise.all(completions);
        return outputs.map((path) => JSON.parse(readFileSync(path, "utf8")));
      } finally {
        for (const child of children)
          if (child.exitCode === null && child.signalCode === null) child.kill();
        await Promise.allSettled(completions);
      }
    };
    const bytes = await fixture();
    const alternate = createContextEvidenceGap({
      ...bytes.input.gap,
      resourceId: "another-resource",
    });
    const byteResults = await runPair(bytes, [bytes.input.gap.gapId, alternate.gapId], 32768);
    expect(byteResults.filter((row) => row.result.accepted)).toHaveLength(1);
    expect(byteResults.filter((row) => !row.result.accepted)[0].result.reason).toBe(
      "readback_budget_exceeded",
    );
    const attempts = await fixture();
    attempts.store.reserveContextReadback(
      attempts.credential,
      { requestId: "initial", gapId: attempts.input.gap.gapId, taskRevision: 1, maxBytes: 512 },
      () => ({ allowed: true, ownerRef: "fixture" }),
    );
    const attemptResults = await runPair(
      attempts,
      [attempts.input.gap.gapId, attempts.input.gap.gapId],
      512,
    );
    expect(attemptResults.filter((row) => row.result.accepted)).toHaveLength(1);
    expect(new Set(attemptResults.map((row) => row.pid)).size).toBe(2);
    const actions = await fixture();
    actions.owner.actions = { limit: 4, used: 0, maintenanceUsed: 0 };
    const actionGap = createContextEvidenceGap({
      ...actions.input.gap,
      resourceId: "other-action-source",
    });
    const actionResults = await runPair(actions, [actions.input.gap.gapId, actionGap.gapId], 512);
    expect(actionResults.filter((row) => row.result.accepted)).toHaveLength(1);
    expect(actionResults.filter((row) => !row.result.accepted)[0].result.reason).toBe(
      "maintenance_action_budget",
    );
    evidence["recall-receipts"].push({ byteResults, attemptResults, actionResults });
  }, 40000);
  it("records verified bounded reads without changing the task or storing its source body", async () => {
    const f = await fixture();
    const before = f.store.get(f.credential.taskNodeId).contract;
    const result = await recoverContextEvidenceGap(f.input);
    expect(result.state).toBe("available");
    expect(result.content).toBe(f.body);
    expect(result.byteCount).toBe(Buffer.byteLength(f.body));
    expect(result.wireObserved).toBe(false);
    expect(result.receipt?.outcome?.contentDigest).toBe(hash(f.body));
    expect(f.store.get(f.credential.taskNodeId).contract).toEqual(before);
    expect(f.store.get(f.credential.taskNodeId).pendingOperations).toBe(0);
    const recorded = f.store.db.prepare("SELECT result FROM task_requests").all();
    expect(JSON.stringify(recorded)).not.toContain(f.body);
    evidence["recall-receipts"].push({
      result,
      database: f.domain.database,
      sourceHash: hash(f.body),
    });
  });
  it("replays the original receipt without reading or charging the same request again", async () => {
    const f = await fixture();
    await recoverContextEvidenceGap(f.input);
    writeFileSync(join(f.root, "evidence.txt"), "changed after the first read");
    const duplicate = await recoverContextEvidenceGap(f.input);
    expect(duplicate.state).toBe("duplicate");
    expect(duplicate.content).toBeUndefined();
    expect(
      f.store
        .traceSnapshot(f.credential.taskNodeId)
        .events.filter((row) => row.kind === "context_readback_admitted"),
    ).toHaveLength(1);
    const mismatch = await recoverContextEvidenceGap({ ...f.input, maxBytes: 2000 });
    expect(mismatch.reason).toBe("task_idempotency_conflict");
  });
  it("preserves per-gap attempts and task-wide maintenance share across store reopen", async () => {
    const f = await fixture();
    await recoverContextEvidenceGap(f.input);
    f.store.close();
    stores.splice(stores.indexOf(f.store), 1);
    const reopened = new TaskSystemStore(f.domain);
    stores.push(reopened);
    const second = await recoverContextEvidenceGap({
      ...f.input,
      store: reopened,
      requestId: "read-c05-2",
    });
    expect(second.state).toBe("available");
    const third = await recoverContextEvidenceGap({
      ...f.input,
      store: reopened,
      requestId: "read-c05-3",
    });
    expect(third.reason).toBe("readback_budget_exceeded");
    const different = createContextEvidenceGap({ ...f.input.gap, resourceId: "different-source" });
    const fourth = await recoverContextEvidenceGap({
      ...f.input,
      gap: different,
      store: reopened,
      requestId: "read-c05-4",
    });
    expect(fourth.reason).toBe("maintenance_action_budget");
    evidence["unresolved-gaps"].push({ third, fourth });
  });
  it("retains pending bytes and releases only the owner's confirmed returned amount", async () => {
    const f = await fixture();
    const admit = () => ({ allowed: true, ownerRef: "fixture-budget" });
    const reserved = f.store.reserveContextReadback(
      f.credential,
      { requestId: "reserve", gapId: f.input.gap.gapId, taskRevision: 1, maxBytes: 32768 },
      admit,
    );
    expect(reserved.accepted).toBe(true);
    const other = createContextEvidenceGap({ ...f.input.gap, resourceId: "other-source" });
    expect(
      f.store.reserveContextReadback(
        f.credential,
        { requestId: "pending-overflow", gapId: other.gapId, taskRevision: 1, maxBytes: 1 },
        admit,
      ),
    ).toMatchObject({ accepted: false, reason: "readback_budget_exceeded" });
    f.store.settleContextReadback(f.credential, "reserve", {
      status: "read",
      byteCount: 10,
      contentDigest: hash("1234567890"),
      elapsedMs: 2,
      diagnosticCodes: [],
    });
    expect(
      f.store.reserveContextReadback(
        f.credential,
        { requestId: "remaining", gapId: other.gapId, taskRevision: 1, maxBytes: 32758 },
        admit,
      ).accepted,
    ).toBe(true);
  });
  it("rejects corrupted budget history rather than treating it as unused capacity", async () => {
    const f = await fixture();
    await recoverContextEvidenceGap(f.input);
    const row = f.store.db
      .prepare("SELECT seq,json FROM task_events WHERE kind='context_readback_settled'")
      .get() as { seq: number; json: string };
    const value = JSON.parse(row.json);
    value.requestedBytes = 1;
    f.store.db
      .prepare("UPDATE task_events SET json=? WHERE seq=?")
      .run(JSON.stringify(value), row.seq);
    expect(() =>
      f.store.reserveContextReadback(
        f.credential,
        { requestId: "corrupted", gapId: f.input.gap.gapId, taskRevision: 1, maxBytes: 1 },
        () => ({ allowed: true, ownerRef: "fixture" }),
      ),
    ).toThrow("HISTORY_INVALID");
  });
});

describe("C05 source and owner recovery fences", () => {
  it("uses the production CVK diagnostics, de-duplicates gaps and preserves unassessed losses", async () => {
    const f = await fixture();
    const cvk = compileCvkFixtureSources(
      JSON.parse(readFileSync("tests/fixtures/context-runtime-kit/compiler.fixture.json", "utf8")),
    );
    const ref = {
      resourceId: "missing-resource-c05",
      selector: "missing-selector-c05",
      kind: "toolset" as const,
    };
    const artifact = buildDeterministicCompressionArtifact({
      messages: [{ role: "user", content: "Keep selector-backed evidence" }] as never,
      summary: "## Goal\n- Preserve source references\n## Next Steps\n- Read missing selector",
      contextRuntimeKit: {
        requiredSelectors: [ref, ref],
        retrievedContext: [],
        retrievalTrace: [],
        unverifiedClaims: [],
      },
    });
    const detected = detectCvkEvidenceGaps(
      f.credential.taskNodeId,
      { compressionArtifact: artifact, cvkArtifact: cvk },
      [],
    );
    expect(detected.gaps).toHaveLength(1);
    expect(detected.gaps[0].resourceId).toBe(ref.resourceId);
    expect((await recoverContextEvidenceGap({ ...f.input, gap: detected.gaps[0] })).reason).toBe(
      "handle_unavailable",
    );
    const undeclared = detectCvkEvidenceGaps(
      f.credential.taskNodeId,
      { compressionArtifact: { ...artifact, requiredSelectors: [] }, cvkArtifact: cvk },
      [],
    );
    expect(undeclared.gaps).toHaveLength(0);
    expect(undeclared.unassessedLosses).toBe("unknown");
    evidence["gap-detection"].push({ detected, undeclared });
  });
  it("keeps disabled policy free of owner reads and receipt writes", async () => {
    const f = await fixture();
    const before = f.store.traceSnapshot(f.credential.taskNodeId).events.length;
    const result = await recoverContextEvidenceGap({
      ...f.input,
      enabled: false,
      readBaseOwner: () => {
        throw new Error("must not read");
      },
    });
    expect(result.state).toBe("skipped");
    expect(f.store.traceSnapshot(f.credential.taskNodeId).events).toHaveLength(before);
  });
  it("refuses stale scope, revoked source and mismatched current source pins", async () => {
    const f = await fixture();
    f.owner.identity.scope = { ...scope, sessionGeneration: "g-next" };
    expect((await recoverContextEvidenceGap(f.input)).reason).toBe("owner_scope_mismatch");
    f.owner.identity.scope = scope;
    expect(
      (await recoverContextEvidenceGap({ ...f.input, readCurrentHandle: () => null })).reason,
    ).toBe("source_unavailable");
    f.setCurrent({ ...f.input.gap.handle!, revision: "new-version" });
    const changed = await recoverContextEvidenceGap(f.input);
    expect(changed.reason).toBe("source_pin_changed");
    expect(changed.content).toBeUndefined();
    evidence["unresolved-gaps"].push(changed);
  });
  it("uses actual checksum and UTF8 bounds, keeping partial reads unresolved", async () => {
    const f = await fixture("编号中文-精确-A-17");
    const partial = await recoverContextEvidenceGap({ ...f.input, maxBytes: 8 });
    expect(partial.state).toBe("partial");
    expect(partial.byteCount).toBeLessThanOrEqual(8);
    expect(partial.byteCount).toBe(Buffer.byteLength(partial.content!));
    expect(partial.controlSignal?.kind).toBe("recovery_gap");
    writeFileSync(join(f.root, "evidence.txt"), "changed");
    const stale = await recoverContextEvidenceGap({ ...f.input, requestId: "changed-read" });
    expect(stale.reason).toBe("stale_checksum");
    expect(stale.content).toBeUndefined();
    evidence["recall-receipts"].push({ partial, stale });
  });
  it("withholds an archive's body after the permission owner revokes it during read", async () => {
    const f = await fixture("archive-current-source", true);
    f.input.deps.verifyArchive = async (...args) => {
      const read = await verifyContextArchiveHandle(...args);
      f.owner.permissionAllowed = false;
      return read;
    };
    const result = await recoverContextEvidenceGap(f.input);
    expect(result.reason).toBe("permission_unavailable");
    expect(result.content).toBeUndefined();
    expect(result.receipt?.outcome?.status).toBe("failed");
    evidence["unresolved-gaps"].push(result);
  });
});

afterAll(() => {
  if (!output) return;
  for (const [name, observations] of Object.entries(evidence)) {
    const path = join(output, name + ".json");
    const report = {
      schema: "ContextGapRecoveryEvidence/v1",
      actor: "codex/context-system-01a2136f",
      driven_by: "agent",
      observations,
      productProviderCalls: 0,
      measurementBasis: "production-functions-and-original-TaskSystem-SQLite",
    };
    writeFileSync(path, JSON.stringify(report, null, 2));
    expect(JSON.parse(readFileSync(path, "utf8")).observations).toHaveLength(observations.length);
  }
});
