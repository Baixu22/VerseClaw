import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { TaskSystemStore } from "../../../shared/task-system/store";
import { resolveTaskDomain } from "../../../shared/task-system/identity";
import {
  normalizeAutonomySessionScope,
  normalizeRunScope,
  type AutonomySessionScope,
} from "../../../shared/types/identity-scope";
import { normalizeContextItem } from "../../../shared/types/context-item";
import { BlockStore } from "../../../openclaw_runtime/src/context-engine/block-store";
import { OPENCLAW_STATE_SCHEMA_SQL } from "../../../openclaw_runtime/src/state/openclaw-state-schema.generated";
import { SessionManager } from "../../../openclaw_runtime/src/agents/sessions/session-manager";
import {
  createSessionContextUpdateSourceReader,
  type ContextUpdateExecution,
  type ContextUpdatePin,
  type ContextUpdateSource,
} from "../../../openclaw_runtime/src/context-engine/context-update";
import {
  createContextItemId,
  stableContentHash,
  verifyContextArchiveHandle,
} from "../../../openclaw_runtime/src/context-engine/registry/context-item-registry";
import type {
  ContextMaintenanceCostRecord,
  ContextMaintenanceOwner,
} from "../../../openclaw_runtime/src/context-engine/context-maintenance-budget";
import {
  detectContextWorkingViewEvidenceGaps,
  recoverContextWorkingViewEvidenceGap,
  type ContextWorkingViewRecoveryInput,
  type ContextWorkingViewRecoveryResult,
} from "../../../openclaw_runtime/src/context-engine/context-working-view-recovery";
import { mintContextHandle } from "../../../openclaw_runtime/src/context-engine/context-folding/expand";

type Options = {
  sourceOwner?: "agent-file-fixture" | "session-manager-memory";
  body?: string;
  fragment?: { offset: number; length: number };
  mode?: "condense" | "offload" | "missing";
};

async function fixture(options: Options = {}) {
  const temporaryRoot = resolve(tmpdir());
  const root = mkdtempSync(join(temporaryRoot, "c05-view-"));
  const previousArchiveRoot = process.env.OPENCLAW_CONTEXT_ARCHIVE_DIR;
  process.env.OPENCLAW_CONTEXT_ARCHIVE_DIR = join(root, "archive");
  const db = new DatabaseSync(join(root, "context.sqlite"));
  db.exec(OPENCLAW_STATE_SCHEMA_SQL);
  const contextStore = new BlockStore(db);
  const taskStore = new TaskSystemStore(resolveTaskDomain(root));
  const contractInput = {
    objective: "Recover current evidence without changing the task",
    target: ".",
    constraints: ["read only"],
    acceptance: [
      {
        id: "receipt",
        description: "original owner receipt",
        verification: { kind: "owner-receipt" as const, owner: "fixture" },
      },
    ],
  };
  const task = taskStore.create(contractInput, "create").task;
  const scope = normalizeAutonomySessionScope(
    {
      workspaceId: "ws-c05-view",
      projectId: "project-c05-view",
      sessionKey: "agent:main:c05-view",
      sessionGeneration: "g-c05-view",
    } as AutonomySessionScope,
    {
      workspaceId: "ws-c05-view",
      projectId: "project-c05-view",
      sessionKey: "agent:main:c05-view",
      sessionGeneration: "g-c05-view",
    } as AutonomySessionScope,
  );
  const credential = taskStore.claim(
    task.contract.taskNodeId,
    scope.sessionKey,
    scope.sessionGeneration,
    "claim",
  ).claim!;
  taskStore.beginRun(credential, "run-c05-view");
  taskStore.beginModelCall(credential, {
    callId: "call-c05-view",
    runId: "run-c05-view",
    provider: "fixture",
    model: "fixture",
  });
  taskStore.recordModelUsage(credential, "call-c05-view", {
    terminal: "done",
    usage: { input: 32, output: 16, cacheRead: 0, cacheWrite: 0, total: 48 },
    costUsd: 0.05,
    priceVersion: "fixture-price",
    toolCallIdHashes: [],
    endedAt: Date.now() + 1,
  });
  const trace = taskStore.traceSnapshot(task.contract.taskNodeId);
  const call = trace.usageEvents.find((row) => row.kind === "model_call_started")!
    .payload as ContextMaintenanceCostRecord["call"];
  const usage = (
    trace.usageEvents.find((row) => row.kind === "model_usage")!.payload as {
      usage: ContextMaintenanceCostRecord["usage"];
    }
  ).usage;
  const body = options.body ?? "prefix\nEvidence A-17 = 42.5; hypothesis rejected\nsuffix";
  const manager = SessionManager.inMemory(root);
  const entry = manager.appendMessage({
    role: "assistant",
    content: [{ type: "toolCall", id: "read-original", name: "read", arguments: {} }],
    api: "openai-responses",
    provider: "fixture",
    model: "fixture",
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
    toolCallId: "read-original",
    toolName: "read",
    content: [{ type: "text", text: body }],
    isError: false,
    timestamp: 3,
  });
  const file = join(root, "original-observation.txt");
  writeFileSync(file, body);
  const item = normalizeContextItem({
    id: createContextItemId(manager.getSessionId(), "observation", "fixture-file"),
    schemaVersion: 1,
    kind: "observation",
    lifecycleState: "active",
    source: { type: "transcript", sessionId: manager.getSessionId(), entryId: "fixture-file" },
    projection: { mode: "verbatim" },
    provenance: { producer: "agent-file-fixture" },
  });
  const sourceOwner = options.sourceOwner ?? "agent-file-fixture";
  const readSession = createSessionContextUpdateSourceReader(manager);
  const provisional: ContextUpdatePin = {
    itemId: createContextItemId(manager.getSessionId(), "observation", entry),
    revision: "pending",
    digest: stableContentHash("pending"),
    offset: 0,
    length: 1,
  };
  const readSource = (): ContextUpdateSource => {
    if (sourceOwner === "session-manager-memory") return readSession([provisional])[0]!;
    const content = readFileSync(file, "utf8");
    return { item, content, revision: stableContentHash(content), editable: true };
  };
  const source = readSource();
  const pin: ContextUpdatePin = {
    itemId: source.item.id,
    revision: source.revision,
    digest: stableContentHash(source.content),
    offset: options.fragment?.offset ?? 0,
    length: options.fragment?.length ?? source.content.length,
  };
  const permission = {
    allowed: true,
    decisionRef: "permission-fixture",
    policyDigest: "policy-fixture",
    revocationEpoch: "epoch-1",
  };
  const execution: ContextUpdateExecution = {
    scope,
    sessionId: manager.getSessionId(),
    credential,
    taskRevision: task.contract.revision,
    role: "implementer",
    effectiveFromModelCall: {
      run: normalizeRunScope({ runId: call.runId, scope }),
      callId: "next-c05-view",
      modelCallIndex: 1,
    },
    readAuthority: (pins) => ({
      scope,
      sessionId: manager.getSessionId(),
      credential,
      taskRevision: taskStore.get(task.contract.taskNodeId).contract.revision,
      permission,
      sources: pins.map(() => readSource()),
    }),
  };
  const apply = async (
    operation: "offload" | "condense" | "keep_exact" | "note_replace",
    operationId = `update-${operation}-${contextStore.readContextUpdateView(execution).revision}`,
  ) => {
    const view = contextStore.readContextUpdateView(execution);
    const request = {
      operationId,
      baseRevision: view.revision,
      baseDigest: view.digest,
      ...(operation === "note_replace"
        ? { operation, content: "new current notes" }
        : operation === "condense"
          ? { operation, pins: [pin], content: "bounded summary" }
          : { operation, pins: [pin] }),
    };
    const result = await contextStore.applyContextUpdate(request, execution);
    assert.equal(result.accepted, true, JSON.stringify(result));
    return contextStore.readContextUpdateView(execution);
  };
  if (options.mode !== "missing") await apply(options.mode ?? "condense");
  const owner: ContextMaintenanceOwner = {
    identity: {
      scope,
      credential,
      taskRevision: task.contract.revision,
      provider: "fixture",
      model: "fixture",
      backendGeneration: "backend-fixture",
    },
    ownerRef: "TaskSystem/c05-view",
    phase: "recovery",
    sourceDigest: contextStore.readContextUpdateView(execution).digest,
    permissionAllowed: true,
    resourceAllowed: true,
    unsettledEffects: 0,
    actions: { limit: 20, used: 1, maintenanceUsed: 0 },
    readbacks: { sameGapUsed: 0, bytesUsed: 0 },
    cost: { limited: true, remainingUsd: 1 },
    remainingMs: 10000,
    window: {
      ownerRef: "fixture-effective-model",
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
  const makeInput = (requestId = "read-c05-view-1"): ContextWorkingViewRecoveryInput => {
    const view = contextStore.readContextUpdateView(execution);
    const detection = detectContextWorkingViewEvidenceGaps(credential.taskNodeId, view, [pin]);
    assert.equal(detection.gaps.length, 1);
    owner.sourceDigest = view.digest;
    return {
      enabled: true,
      gap: detection.gaps[0]!,
      requestId,
      expected: structuredClone(owner.identity),
      sourceDigest: owner.sourceDigest,
      store: taskStore,
      contextStore,
      execution,
      deps: {
        requester: {
          workspaceId: scope.workspaceId,
          sessionKey: scope.sessionKey,
          sessionId: manager.getSessionId(),
          actor: "host",
          depth: 0,
        },
        workspaceRoot: root,
      },
      maxChars: 4096,
      maxBytes: 8192,
      maxWallMs: 1000,
      readBaseOwner: () => {
        owner.identity.taskRevision = taskStore.get(credential.taskNodeId).contract.revision;
        return owner;
      },
    };
  };
  return {
    root,
    file,
    item,
    manager,
    taskStore,
    contextStore,
    credential,
    pin,
    owner,
    permission,
    execution,
    readSource,
    apply,
    makeInput,
    contractInput,
    sourceOwner,
    observation(result: ContextWorkingViewRecoveryResult) {
      return {
        driven_by: "agent",
        sourceOwner,
        sourceSha256: pin.digest,
        result,
        contractRevision: taskStore.get(credential.taskNodeId).contract.revision,
        currentView: contextStore.readContextUpdateView(execution),
      };
    },
    dispose() {
      taskStore.close();
      db.close();
      if (dirname(resolve(root)) !== temporaryRoot)
        throw new Error("FIXTURE_CLEANUP_OUTSIDE_TEMP_ROOT");
      rmSync(root, { recursive: true, force: true });
      if (previousArchiveRoot === undefined) delete process.env.OPENCLAW_CONTEXT_ARCHIVE_DIR;
      else process.env.OPENCLAW_CONTEXT_ARCHIVE_DIR = previousArchiveRoot;
    },
  };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;
async function withFixture(options: Options, run: (f: Fixture) => Promise<unknown>) {
  const f = await fixture(options);
  try {
    return await run(f);
  } finally {
    f.dispose();
  }
}

export const contextWorkingViewChecks = [
  {
    name: "recovers an exact fragment from the current original source without publishing",
    run: () =>
      withFixture({ fragment: { offset: 7, length: 39 } }, async (f) => {
        const before = f.contextStore.readContextUpdateView(f.execution);
        const contract = f.taskStore.get(f.credential.taskNodeId).contract;
        const result = await recoverContextWorkingViewEvidenceGap(f.makeInput());
        assert.equal(result.state, "available");
        assert.equal(
          result.content,
          f.readSource().content.slice(f.pin.offset, f.pin.offset + f.pin.length),
        );
        assert.equal(result.projectionApplied, false);
        assert.equal(result.wireObserved, false);
        assert.deepEqual(f.contextStore.readContextUpdateView(f.execution), before);
        assert.deepEqual(f.taskStore.get(f.credential.taskNodeId).contract, contract);
        return f.observation(result);
      }),
  },
  {
    name: "reads the real SessionManager tool group with its original pairing",
    run: () =>
      withFixture({ sourceOwner: "session-manager-memory" }, async (f) => {
        const result = await recoverContextWorkingViewEvidenceGap(f.makeInput());
        assert.equal(result.state, "available");
        assert.equal(result.content, f.readSource().content);
        const messages = JSON.parse(result.content!);
        assert.equal(messages[0].content[0].id, messages[1].toolCallId);
        return f.observation(result);
      }),
  },
  {
    name: "verifies a real C03 offload archive and retains the complete source pin",
    run: () =>
      withFixture({ mode: "offload", fragment: { offset: 7, length: 39 } }, async (f) => {
        const input = f.makeInput();
        input.maxChars = 39;
        input.maxBytes = 39;
        const result = await recoverContextWorkingViewEvidenceGap(input);
        assert.equal(result.state, "available");
        assert.deepEqual(result.sourcePin, f.pin);
        assert.equal(
          result.content,
          f.readSource().content.slice(f.pin.offset, f.pin.offset + f.pin.length),
        );
        assert.equal(result.receipt?.outcome?.byteCount, Buffer.byteLength(result.content!));
        return f.observation(result);
      }),
  },
  {
    name: "bounds archive excerpts by original UTF8 content rather than wrapper metadata",
    run: () =>
      withFixture({ mode: "offload", body: "证据ABC" }, async (f) => {
        const input = f.makeInput();
        input.maxBytes = 6;
        const result = await recoverContextWorkingViewEvidenceGap(input);
        assert.equal(result.state, "partial");
        assert.equal(result.content, "证据");
        assert.equal(result.byteCount, 6);
        assert.equal(result.receipt?.outcome?.byteCount, 6);
        assert.equal(result.receipt?.outcome?.contentDigest, stableContentHash("证据"));
        return f.observation(result);
      }),
  },
  {
    name: "recovers a declared source omitted from the current view",
    run: () =>
      withFixture({ mode: "missing" }, async (f) => {
        const input = f.makeInput();
        assert.equal(input.gap.reason, "working_view_source_missing");
        const result = await recoverContextWorkingViewEvidenceGap(input);
        assert.equal(result.state, "available");
        assert.equal(result.content, f.readSource().content);
        assert.equal(f.contextStore.readContextUpdateView(f.execution).revision, 0);
        return f.observation(result);
      }),
  },
  {
    name: "deduplicates declared gaps and leaves undeclared losses unassessed",
    run: () =>
      withFixture({}, async (f) => {
        const view = f.contextStore.readContextUpdateView(f.execution);
        const detected = detectContextWorkingViewEvidenceGaps(f.credential.taskNodeId, view, [
          f.pin,
          f.pin,
        ]);
        assert.equal(detected.gaps.length, 1);
        const undeclared = detectContextWorkingViewEvidenceGaps(f.credential.taskNodeId, view, []);
        assert.deepEqual(undeclared.gaps, []);
        assert.equal(undeclared.unassessedLosses, "unknown");
        return {
          driven_by: "agent",
          detected,
          undeclared,
          externalGraderLosses: 1,
          detectedUndeclaredLosses: 0,
        };
      }),
  },
  {
    name: "rejects an old working view before reading",
    run: () =>
      withFixture({}, async (f) => {
        const input = f.makeInput();
        await f.apply("note_replace");
        const result = await recoverContextWorkingViewEvidenceGap(input);
        assert.equal(result.state, "unresolved");
        assert.equal(result.reason, "working_view_changed");
        assert.equal(result.content, undefined);
        assert.equal(result.receipt, undefined);
        return f.observation(result);
      }),
  },
  {
    name: "rejects a revoked source permission before reading",
    run: () =>
      withFixture({}, async (f) => {
        const input = f.makeInput();
        f.permission.allowed = false;
        const result = await recoverContextWorkingViewEvidenceGap(input);
        assert.equal(result.state, "unresolved");
        assert.equal(result.reason, "permission_denied");
        assert.equal(result.content, undefined);
        return f.observation(result);
      }),
  },
  {
    name: "rejects a changed original source digest",
    run: () =>
      withFixture({}, async (f) => {
        const input = f.makeInput();
        writeFileSync(f.file, "Evidence A-17 was superseded");
        const result = await recoverContextWorkingViewEvidenceGap(input);
        assert.equal(result.state, "unresolved");
        assert.equal(result.reason, "pin_stale");
        assert.equal(result.content, undefined);
        return f.observation(result);
      }),
  },
  {
    name: "keeps the original Task revision authoritative",
    run: () =>
      withFixture({}, async (f) => {
        const input = f.makeInput();
        f.taskStore.revise(f.credential.taskNodeId, 1, {
          ...f.contractInput,
          objective: "Revised current task",
        });
        const result = await recoverContextWorkingViewEvidenceGap(input);
        assert.equal(result.state, "unresolved");
        assert.equal(result.reason, "execution_task_changed");
        assert.equal(result.content, undefined);
        return f.observation(result);
      }),
  },
  {
    name: "rejects another runtime session even with the same logical key",
    run: () =>
      withFixture({}, async (f) => {
        const input = f.makeInput();
        input.deps.requester.sessionId = "other-runtime-session";
        const result = await recoverContextWorkingViewEvidenceGap(input);
        assert.equal(result.reason, "working_view_scope_mismatch");
        assert.equal(result.content, undefined);
        return f.observation(result);
      }),
  },
  {
    name: "does not let a changed gap ID reset the original budget",
    run: () =>
      withFixture({}, async (f) => {
        const input = f.makeInput();
        input.gap.gapId += "-alternate";
        const result = await recoverContextWorkingViewEvidenceGap(input);
        assert.equal(result.reason, "working_view_gap_invalid");
        assert.equal(result.receipt, undefined);
        return f.observation(result);
      }),
  },
  {
    name: "shares the two-read allowance through view and archive changes",
    run: () =>
      withFixture({ mode: "offload" }, async (f) => {
        const first = f.makeInput("read-1"),
          result1 = await recoverContextWorkingViewEvidenceGap(first);
        assert.equal(result1.state, "available");
        await f.apply("offload");
        const second = f.makeInput("read-2");
        assert.equal(first.gap.gapId, second.gap.gapId);
        const result2 = await recoverContextWorkingViewEvidenceGap(second);
        assert.equal(result2.state, "available");
        await f.apply("offload");
        const result3 = await recoverContextWorkingViewEvidenceGap(f.makeInput("read-3"));
        assert.equal(result3.state, "unresolved");
        assert.match(result3.reason, /readback.*(limit|budget|exceeded)/);
        return { driven_by: "agent", result1, result2, result3 };
      }),
  },
  {
    name: "keeps partial reads unresolved and stops at the shared byte allowance",
    run: () =>
      withFixture({ body: "negative evidence\n".repeat(2000) }, async (f) => {
        const first = f.makeInput("large-1");
        first.maxChars = 20000;
        first.maxBytes = 20000;
        const result1 = await recoverContextWorkingViewEvidenceGap(first);
        assert.equal(result1.state, "partial");
        assert.ok(result1.controlSignal);
        assert.equal(result1.byteCount, 20000);
        const second = f.makeInput("large-2");
        second.maxChars = 20000;
        second.maxBytes = 20000;
        const result2 = await recoverContextWorkingViewEvidenceGap(second);
        assert.equal(result2.state, "unresolved");
        assert.match(result2.reason, /readback.*(limit|budget|exceeded)/);
        return { driven_by: "agent", result1, result2 };
      }),
  },
  {
    name: "retains bytes already read when the final owner check revokes permission",
    run: () =>
      withFixture({}, async (f) => {
        const input = f.makeInput();
        let ownerReads = 0;
        input.readBaseOwner = () => {
          if (++ownerReads === 3) f.owner.permissionAllowed = false;
          return f.owner;
        };
        const result = await recoverContextWorkingViewEvidenceGap(input);
        assert.equal(result.state, "unresolved");
        assert.equal(result.reason, "permission_unavailable");
        assert.equal(result.content, undefined);
        assert.equal(result.receipt?.outcome?.status, "failed");
        assert.equal(result.receipt?.outcome?.byteCount, Buffer.byteLength(f.readSource().content));
        assert.equal(
          result.receipt?.outcome?.contentDigest,
          stableContentHash(f.readSource().content),
        );
        return f.observation(result);
      }),
  },
  {
    name: "leaves an in-flight archive read reserved after timeout",
    run: () =>
      withFixture({ mode: "offload" }, async (f) => {
        const input = f.makeInput();
        input.maxWallMs = 5;
        input.deps.verifyArchive = () => new Promise(() => {});
        const result = await recoverContextWorkingViewEvidenceGap(input);
        assert.equal(result.state, "unresolved");
        assert.equal(result.reason, "readback_timeout");
        assert.equal(result.receipt?.outcome, undefined);
        assert.equal(result.content, undefined);
        return f.observation(result);
      }),
  },
  {
    name: "reports an archive verification failure without falling back to old content",
    run: () =>
      withFixture({ mode: "offload" }, async (f) => {
        const input = f.makeInput();
        input.deps.verifyArchive = async (handle) => ({
          ok: false,
          handle,
          reason: "checksum_mismatch",
        });
        const result = await recoverContextWorkingViewEvidenceGap(input);
        assert.equal(result.state, "unresolved");
        assert.equal(result.reason, "stale_checksum");
        assert.equal(result.content, undefined);
        return f.observation(result);
      }),
  },
  {
    name: "rejects a view change during real archive verification",
    run: () =>
      withFixture({ mode: "offload" }, async (f) => {
        const input = f.makeInput();
        input.deps.verifyArchive = async (handle) => {
          const read = await verifyContextArchiveHandle(handle);
          await f.apply("note_replace");
          return read;
        };
        const result = await recoverContextWorkingViewEvidenceGap(input);
        assert.equal(result.state, "unresolved");
        assert.equal(result.content, undefined);
        assert.match(result.reason, /working_view_changed|owner_unavailable/);
        assert.equal(result.receipt?.outcome?.status, "failed");
        assert.ok((result.receipt?.outcome?.byteCount ?? 0) > 0);
        assert.ok(result.receipt?.outcome?.contentDigest);
        return f.observation(result);
      }),
  },
  {
    name: "charges a completed archive read when its source permission is revoked",
    run: () =>
      withFixture({ mode: "offload" }, async (f) => {
        const input = f.makeInput();
        let expectedBytes = 0;
        input.deps.verifyArchive = async (handle) => {
          const read = await verifyContextArchiveHandle(handle);
          assert.equal(read.ok, true);
          if (read.ok)
            expectedBytes = Buffer.byteLength((read.payload as { content: string }).content);
          f.permission.allowed = false;
          return read;
        };
        const result = await recoverContextWorkingViewEvidenceGap(input);
        assert.equal(result.state, "unresolved");
        assert.equal(result.content, undefined);
        assert.equal(result.receipt?.outcome?.status, "failed");
        assert.ok(expectedBytes > 0);
        assert.equal(result.receipt?.outcome?.byteCount, expectedBytes);
        return f.observation(result);
      }),
  },
  {
    name: "keeps transcript resolution unavailable without its injected original owner",
    run: () =>
      withFixture({}, async (f) => {
        const input = f.makeInput();
        const minted = await mintContextHandle(
          { owner: "transcript", resourceId: f.pin.itemId },
          input.deps,
        );
        assert.equal(minted.ok, false);
        if (!minted.ok) assert.equal(minted.diagnostic.code, "owner_unavailable");
        const allowed = await mintContextHandle(
          { owner: "transcript", resourceId: f.pin.itemId },
          {
            ...input.deps,
            readTranscript: () => ({
              content: f.readSource().content,
              revision: f.pin.revision,
              sourceSessionId: "other-session",
            }),
          },
        );
        assert.equal(allowed.ok, false);
        return { driven_by: "agent", minted, wrongOwner: allowed };
      }),
  },
  {
    name: "performs no owner reads or publication when disabled",
    run: () =>
      withFixture({}, async (f) => {
        const input = f.makeInput();
        input.enabled = false;
        input.execution.readAuthority = () => {
          throw new Error("disabled_owner_read");
        };
        const result = await recoverContextWorkingViewEvidenceGap(input);
        assert.equal(result.state, "skipped");
        assert.equal(result.reason, "policy_off");
        assert.equal(result.receipt, undefined);
        assert.equal(result.projectionApplied, false);
        return f.observation(result);
      }),
  },
];
