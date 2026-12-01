// @vitest-environment node
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  normalizeAutonomySessionScope,
  type AutonomySessionScope,
} from "../../shared/types/identity-scope";
import { TaskSystemStore } from "../../shared/task-system/store";
import { resolveTaskDomain } from "../../shared/task-system/identity";
import {
  accountContextMaintenanceCosts,
  accountContextModelWindow,
  CONTEXT_MAINTENANCE_LIMITS,
  planContextMaintenance,
  type ContextMaintenanceIdentity,
  type ContextMaintenanceInput,
  type ContextMaintenanceOwner,
  type ContextMaintenanceCostRecord,
  type ContextMaintenanceTrigger,
} from "../../openclaw_runtime/src/context-engine/context-maintenance-budget";
import {
  beginTurnInjectionBudget,
  chargeTurnInjection,
  evaluateTurnContextMaintenance,
  resetTurnInjectionBudgetsForTests,
  summarizeTurnInjection,
} from "../../openclaw_runtime/src/context-engine/turn-injection-budget";
import {
  buildLoopContextPack,
  formatLoopContextPackForPrompt,
} from "../../openclaw_runtime/src/agents/loop-context-pack";
import { ResourceAwareWaveScheduler } from "../../openclaw_runtime/src/agents/resource-aware-wave-scheduler";
import type { OrchestrationTaskGraph } from "../../openclaw_runtime/src/agents/orchestration-protocol";
import {
  beginPromptCacheObservation,
  recordPromptCacheHitRateSample,
  readPromptCacheHitRate,
  resetPromptCacheObservabilityForTest,
} from "../../openclaw_runtime/src/agents/embedded-agent-runner/prompt-cache-observability";

const ownerScope = {
  workspaceId: "workspace-c04",
  projectId: "project-c04",
  sessionKey: "agent:main:c04",
  sessionGeneration: "g-c04",
} as AutonomySessionScope;
const scope = normalizeAutonomySessionScope(ownerScope, ownerScope);
const identity: ContextMaintenanceIdentity = {
  scope,
  credential: {
    taskNodeId: "task-c04" as never,
    sessionKey: scope.sessionKey,
    generation: scope.sessionGeneration,
    epoch: 1,
  },
  taskRevision: 1,
  provider: "fixture",
  model: "model-c04",
  backendGeneration: "backend-1",
};
const evidence: Record<string, unknown[]> = {
  "budget-ledger": [],
  "maintenance-decisions": [],
  "cache-cost-observations": [],
};
const out = process.env.CLAWX_C04_OUTPUT;
if (out) {
  mkdirSync(out, { recursive: true });
  if (existsSync(join(out, "budget-ledger.json"))) throw new Error("C04_OUTPUT_EXISTS");
}

function cost(phase: ContextMaintenanceCostRecord["phase"], i = 0): ContextMaintenanceCostRecord {
  return {
    phase,
    call: {
      callId: `call-${i}`,
      runId: "run-c04",
      provider: identity.provider,
      model: identity.model,
      credential: identity.credential,
      taskRevision: 1,
      sourceDigest: "source-c04",
      startedAt: 100,
      actorRole: "assigned",
    },
    usage: {
      terminal: "done",
      usage: { input: 40, output: 20, cacheRead: 60, cacheWrite: 10, total: 130 },
      costUsd: 0.2,
      priceVersion: "price-c04",
      endedAt: 110,
      toolCallIdHashes: [],
    },
  };
}
function fixture() {
  const owner: ContextMaintenanceOwner = {
    identity: structuredClone(identity),
    ownerRef: "TaskSystemStore/task-c04",
    phase: "diagnose",
    sourceDigest: "source-c04",
    permissionAllowed: true,
    resourceAllowed: true,
    unsettledEffects: 0,
    actions: { limit: 8, used: 3, maintenanceUsed: 0 },
    readbacks: { sameGapUsed: 0, bytesUsed: 0 },
    cost: { limited: true, remainingUsd: 1 },
    remainingMs: 1000,
    window: {
      ownerRef: "effective-model/c04",
      totalTokens: 1000,
      promptTokens: 600,
      contractTokens: 50,
      bootstrapTokens: 100,
      toolSchemaTokens: 150,
      outputReserveTokens: 100,
      basis: "tokenizer",
    },
    costs: [cost("execution")],
  };
  const input: ContextMaintenanceInput = {
    expected: identity,
    enabled: true,
    trigger: "pressure",
    request: {
      actions: 1,
      readbacks: 0,
      readbackBytes: 0,
      additionalPromptTokens: 50,
      estimatedCostUsd: 0.1,
      estimatedWallMs: 20,
      contentDigest: "view-c04",
    },
    readOwner: () => owner,
    now: 200,
  };
  return { owner, input };
}
afterEach(() => {
  resetTurnInjectionBudgetsForTests();
  resetPromptCacheObservabilityForTest();
});

describe("C04 owner-derived context maintenance", () => {
  it("separates the model window from the 6000 character injection ledger", () => {
    const { input } = fixture(),
      ledger = beginTurnInjectionBudget({ turnId: "c04" });
    chargeTurnInjection(ledger, "working_memory", "state".repeat(20));
    const before = JSON.stringify(ledger.budget),
      decision = evaluateTurnContextMaintenance(ledger, input);
    expect(decision.mode).toBe("maintain");
    expect(decision.injection).toEqual({
      unit: "characters",
      total: 6000,
      used: 100,
      remaining: 5900,
    });
    expect(decision.window).toMatchObject({
      remainingTokens: 300,
      projectedTokens: 750,
      fits: true,
      componentSubtotal: 300,
    });
    expect(JSON.stringify(ledger.budget)).toBe(before);
    expect(summarizeTurnInjection(ledger).maintenance).toEqual(decision);
    evidence["budget-ledger"].push({ decision, accounting: summarizeTurnInjection(ledger) });
  });
  it("keeps missing window components unknown and refuses inconsistent inclusive counts", () => {
    const { owner } = fixture();
    expect(accountContextModelWindow({ ...owner.window, totalTokens: null }).fits).toBeNull();
    expect(
      accountContextModelWindow({ ...owner.window, promptTokens: null }).remainingTokens,
    ).toBeNull();
    expect(
      accountContextModelWindow({ ...owner.window, toolSchemaTokens: null }).componentsKnown,
    ).toBe(false);
    expect(() => accountContextModelWindow({ ...owner.window, promptTokens: 10 })).toThrow(
      "COMPONENT_MISMATCH",
    );
    expect(() => accountContextModelWindow({ ...owner.window, totalTokens: NaN })).toThrow(
      "INVALID",
    );
    expect(accountContextModelWindow({ ...owner.window, basis: "unknown" }).fits).toBeNull();
  });
  it.each([
    "phase-change",
    "task-revision",
    "source-change",
    "hard-overflow",
    "recovery",
    "explicit-request",
    "backend-change",
  ] as ContextMaintenanceTrigger[])(
    "processes %s immediately despite the current hot cache",
    (trigger) => {
      const { input } = fixture();
      input.trigger = trigger;
      input.cache = { identity, sourceDigest: "source-c04", hotUntil: 1000 };
      const decision = planContextMaintenance(input);
      expect(decision.mode).toBe("maintain");
      evidence["maintenance-decisions"].push(decision);
    },
  );
  it("defers pressure only for a matching current source and model", () => {
    const { input, owner } = fixture();
    input.cache = { identity, sourceDigest: owner.sourceDigest, hotUntil: 1000 };
    expect(planContextMaintenance(input).mode).toBe("defer");
    input.cache.sourceDigest = "stale";
    expect(planContextMaintenance(input).mode).toBe("maintain");
    input.cache.sourceDigest = owner.sourceDigest;
    input.cache.identity = { ...identity, model: "old-model" };
    expect(planContextMaintenance(input).mode).toBe("maintain");
    evidence["cache-cost-observations"].push({
      decision: planContextMaintenance(input),
      cache: input.cache,
    });
  });
  it("refuses revoked permission and unsettled effects before cache deferral", () => {
    const { owner, input } = fixture();
    input.cache = { identity, sourceDigest: owner.sourceDigest, hotUntil: 1000 };
    owner.permissionAllowed = false;
    input.trigger = "permission-revoked";
    expect(planContextMaintenance(input)).toMatchObject({
      mode: "refused",
      reason: "permission_unavailable",
    });
    owner.permissionAllowed = true;
    owner.unsettledEffects = 1;
    expect(planContextMaintenance(input)).toMatchObject({
      mode: "refused",
      reason: "effect_reconciliation_required",
    });
    owner.unsettledEffects = null as unknown as number;
    expect(planContextMaintenance(input).reason).toBe("effect_state_unknown");
  });
  it("requires fresh scope and dispatch identity after an owner or model change", () => {
    const { owner, input } = fixture();
    owner.identity.scope.sessionGeneration = "g-next";
    expect(planContextMaintenance(input).reason).toBe("owner_scope_mismatch");
    owner.identity.credential.generation = "g-next";
    owner.identity.credential.epoch++;
    owner.identity.model = "model-next";
    input.expected = structuredClone(owner.identity);
    input.trigger = "backend-change";
    input.cache = { identity, sourceDigest: owner.sourceDigest, hotUntil: 1000 };
    expect(planContextMaintenance(input).mode).toBe("maintain");
    owner.identity.taskRevision++;
    expect(planContextMaintenance(input).reason).toBe("owner_changed");
    input.expected = structuredClone(owner.identity);
    owner.actions.maintenanceUsed = 2;
    expect(planContextMaintenance(input).reason).toBe("maintenance_action_budget");
  });
  it("keeps a normal short task and disabled policy free of extra work", () => {
    const { input } = fixture();
    input.trigger = "none";
    expect(planContextMaintenance(input)).toMatchObject({ mode: "skip", reason: "no_trigger" });
    input.enabled = false;
    input.readOwner = () => {
      throw new Error("owner should not be read");
    };
    expect(planContextMaintenance(input)).toEqual({
      mode: "skip",
      reason: "policy_off",
      trigger: "none",
    });
  });
  it("reuses only an unchanged recovered view and rereads the current owner", () => {
    const { owner, input } = fixture();
    input.trigger = "recovery";
    input.previousProjection = {
      identity,
      sourceDigest: owner.sourceDigest,
      contentDigest: input.request.contentDigest,
    };
    expect(planContextMaintenance(input)).toMatchObject({
      mode: "skip",
      reason: "unchanged_projection",
    });
    owner.sourceDigest = "source-new";
    expect(planContextMaintenance(input).mode).toBe("maintain");
    owner.identity.taskRevision++;
    expect(planContextMaintenance(input)).toMatchObject({
      mode: "refused",
      reason: "owner_changed",
    });
  });
  it.each(["actions", "readbacks", "bytes", "cost", "time", "tokens"])(
    "returns the original path when %s budget is exhausted",
    (limit) => {
      const { input, owner } = fixture();
      if (limit === "actions") owner.actions.maintenanceUsed = 2;
      if (limit === "readbacks") {
        owner.readbacks.sameGapUsed = 2;
        input.request.readbacks = 1;
      }
      if (limit === "bytes") {
        owner.readbacks.bytesUsed = 32768;
        input.request.readbacks = 1;
        input.request.readbackBytes = 1;
      }
      if (limit === "cost") owner.cost.remainingUsd = 0;
      if (limit === "time") owner.remainingMs = 1;
      if (limit === "tokens") input.request.additionalPromptTokens = 400;
      const decision = planContextMaintenance(input);
      expect(decision.mode).toBe("fallback");
      evidence["maintenance-decisions"].push({ limit, decision });
    },
  );
  it("does not reset original counters after revisions or recovery", () => {
    const { input, owner } = fixture();
    owner.actions.maintenanceUsed = 2;
    for (const trigger of ["task-revision", "recovery", "phase-change"] as const) {
      input.trigger = trigger;
      expect(planContextMaintenance(input).reason).toBe("maintenance_action_budget");
    }
    expect(CONTEXT_MAINTENANCE_LIMITS).toEqual({
      actionsShareMax: 0.25,
      sameGapReadbacksMax: 2,
      readbackBytesMax: 32768,
    });
    expect(() => {
      input.request.actions = 0.5;
      planContextMaintenance(input);
    }).toThrow("INVALID");
  });
  it("preserves unknown receipt costs and de-duplicates original calls", () => {
    const records = (["execution", "organization", "readback", "failure", "retry"] as const).map(
      (phase, i) => cost(phase, i),
    );
    const report = accountContextMaintenanceCosts([...records, records[0]]);
    expect(report.calls).toBe(5);
    expect(report.duplicateObservations).toBe(1);
    expect(report.total).toEqual({
      inputTokens: 200,
      outputTokens: 100,
      cacheReadTokens: 300,
      cacheWriteTokens: 50,
      costUsd: 1,
      wallMs: 50,
    });
    expect(Object.keys(report.byPhase)).toHaveLength(5);
    const unknown = structuredClone(records);
    unknown[1].usage = null;
    expect(accountContextMaintenanceCosts(unknown).total.costUsd).toBeNull();
    expect(accountContextMaintenanceCosts(unknown).knownSubtotal.costUsd).toBe(0.8);
    const conflict = cost("execution");
    conflict.usage!.costUsd = 0.3;
    expect(accountContextMaintenanceCosts([records[0], conflict]).conflicts).toHaveLength(1);
    expect(accountContextMaintenanceCosts([records[0], conflict]).total.costUsd).toBeNull();
    const { owner, input } = fixture();
    owner.costs = unknown;
    expect(planContextMaintenance(input).reason).toBe("cost_unknown");
    evidence["budget-ledger"].push({ report, unknown: accountContextMaintenanceCosts(unknown) });
  });
  it("accounts persisted TaskSystem call receipts after reopening", () => {
    const root = mkdtempSync(join(tmpdir(), "c04-owner-")),
      domain = resolveTaskDomain(root);
    let store = new TaskSystemStore(domain, () => 100);
    try {
      const task = store.create(
        {
          objective: "Keep task budget",
          target: ".",
          constraints: ["keep owner"],
          acceptance: [
            {
              id: "receipt",
              description: "owner evidence",
              verification: { kind: "owner-receipt", owner: "fixture" },
            },
          ],
        },
        "create",
      ).task;
      const claim = store.claim(
        task.contract.taskNodeId,
        scope.sessionKey,
        scope.sessionGeneration,
        "claim",
      ).claim!;
      store.beginRun(claim, "run-owner");
      store.beginModelCall(claim, {
        callId: "original-call",
        runId: "run-owner",
        provider: "fixture",
        model: "fixture",
      });
      store.recordModelUsage(claim, "original-call", {
        ...cost("organization").usage!,
        endedAt: 110,
      });
      store.endRun(claim, "run-owner");
      store.close();
      store = new TaskSystemStore(domain, () => 110);
      const snapshot = store.traceSnapshot(claim.taskNodeId);
      const call = snapshot.usageEvents.find((event) => event.kind === "model_call_started")!
        .payload as ContextMaintenanceCostRecord["call"];
      const usage = (
        snapshot.usageEvents.find((event) => event.kind === "model_usage")!.payload as {
          usage: ContextMaintenanceCostRecord["usage"];
        }
      ).usage;
      const report = accountContextMaintenanceCosts([{ call, usage, phase: "organization" }]);
      expect(report.total.costUsd).toBe(0.2);
      expect(report.total.cacheWriteTokens).toBe(10);
      writeFileSync(join(root, "cost-readback.json"), JSON.stringify(report));
      expect(JSON.parse(readFileSync(join(root, "cost-readback.json"), "utf8")).total).toEqual(
        report.total,
      );
      evidence["budget-ledger"].push({
        ownerPath: domain.database,
        records: [{ call, usage, phase: "organization" }],
        report,
      });
    } finally {
      store.close();
    }
  });
  it("attaches bounded decisions to LoopContextPack without changing its default projection", () => {
    const raw = {
      currentTask: { goal: "Continue owner task", acceptance: ["read actual receipt"] },
    };
    const before = buildLoopContextPack(raw),
      { input } = fixture();
    const pack = buildLoopContextPack({ ...raw, maintenance: planContextMaintenance(input) });
    expect(pack.sections).toEqual(before.sections);
    expect(pack.budget).toEqual(before.budget);
    expect(pack.maintenance?.mode).toBe("maintain");
    expect(pack.hash).toBe(before.hash);
    expect(formatLoopContextPackForPrompt(pack)).toBe(formatLoopContextPackForPrompt(before));
    evidence["maintenance-decisions"].push({ pack, baselineHash: before.hash });
  });
  it("keeps started and completed waves unchanged during a budget replan", () => {
    const graph: OrchestrationTaskGraph = {
      graphRunId: "c04-graph",
      mode: "flat",
      status: "planned",
      edges: [],
      nodes: Array.from({ length: 6 }, (_, i) => ({
        taskNodeId: `task-${i}`,
        roleName: "worker",
        task: "work",
        phase: "worker",
        dependsOn: [],
        scope: "default",
        requiredCapabilities: [],
        attemptPolicy: { maxRepairAttempts: 0, maxRedoAttempts: 0 },
        status: "planned",
        isVerifier: false,
      })),
    };
    const scheduler = new ResourceAwareWaveScheduler(graph, { maxWorkers: 2 });
    scheduler.plan();
    scheduler.startWave(1);
    scheduler.completeWave(1);
    scheduler.startWave(2);
    const started = structuredClone(scheduler.getWave(2)),
      completed = structuredClone(scheduler.getWave(1));
    expect(scheduler.rePlan({ appliesToWave: 2, maxWorkers: 1 }).accepted).toBe(false);
    expect(scheduler.rePlan({ appliesToWave: 3, maxWorkers: 1 }).accepted).toBe(true);
    expect(scheduler.getWave(2)).toEqual(started);
    expect(scheduler.getWave(1)).toEqual(completed);
    evidence["maintenance-decisions"].push({ started, completed, current: scheduler.getWaves() });
  });
  it("requires complete cache input usage and includes cache-write cost in the denominator", () => {
    beginPromptCacheObservation({
      sessionId: "cache-c04",
      provider: "fixture",
      modelId: "fixture",
      streamStrategy: "fixture",
      systemPrompt: "prefix",
      toolNames: [],
    });
    expect(
      recordPromptCacheHitRateSample({ sessionId: "cache-c04", usage: { cacheRead: 100 } }),
    ).toBeNull();
    expect(readPromptCacheHitRate({ sessionId: "cache-c04" })).toBeNull();
    const sample = recordPromptCacheHitRateSample({
      sessionId: "cache-c04",
      usage: { input: 50, cacheRead: 100, cacheWrite: 50 },
    })!;
    expect(sample.totalPromptTokens).toBe(200);
    expect(sample.hitRate).toBe(0.5);
    evidence["cache-cost-observations"].push(sample);
  });
});

afterAll(() => {
  if (!out) return;
  for (const [name, observations] of Object.entries(evidence)) {
    const report = {
      schema: "ContextMaintenanceEvidence/v1",
      actor: "codex/context-c04-01a2136f",
      driven_by: "agent",
      observations,
      providerCalls: 0,
      measurementBasis: "production-functions-with-agent-driven-owner-fixtures",
    };
    const path = join(out, `${name}.json`);
    writeFileSync(path, JSON.stringify(report, null, 2));
    expect(JSON.parse(readFileSync(path, "utf8")).observations).toHaveLength(observations.length);
  }
});
