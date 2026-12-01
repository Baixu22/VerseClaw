import { isDeepStrictEqual } from "node:util";
import type { AutonomySessionScope } from "../../../shared/types/identity-scope.js";
import { normalizeAutonomySessionScope } from "../../../shared/types/identity-scope.js";
import type { TaskCredential } from "../../../shared/task-system/types.js";
import type { TaskModelCall, TaskModelUsage } from "../../../shared/task-system/trace.js";

import { CONTEXT_MAINTENANCE_LIMITS } from "../../../shared/task-system/context-readback.js";
export { CONTEXT_MAINTENANCE_LIMITS } from "../../../shared/task-system/context-readback.js";

/** The original prompt count includes the components below; never add them twice. */
export type ContextModelWindow = {
  ownerRef: string;
  totalTokens: number | null;
  promptTokens: number | null;
  contractTokens: number | null;
  bootstrapTokens: number | null;
  toolSchemaTokens: number | null;
  outputReserveTokens: number | null;
  basis: "provider" | "tokenizer" | "estimated" | "unknown";
};

function nonnegative(value: number | null, field: string): void {
  if (value !== null && (typeof value !== "number" || !Number.isFinite(value) || value < 0))
    throw new TypeError(`CONTEXT_MAINTENANCE_INVALID:${field}`);
}

function count(value: number | null, field: string): void {
  nonnegative(value, field);
  if (value !== null && !Number.isSafeInteger(value))
    throw new TypeError(`CONTEXT_MAINTENANCE_INVALID:${field}`);
}

export function accountContextModelWindow(
  window: ContextModelWindow,
  additionalTokens: number | null = 0,
) {
  if (!window.ownerRef?.trim()) throw new TypeError("CONTEXT_MODEL_WINDOW_OWNER_REQUIRED");
  for (const field of [
    "totalTokens",
    "promptTokens",
    "contractTokens",
    "bootstrapTokens",
    "toolSchemaTokens",
    "outputReserveTokens",
  ] as const)
    count(window[field], field);
  count(additionalTokens, "additionalTokens");
  const remainingTokens =
    window.totalTokens !== null &&
    window.promptTokens !== null &&
    window.outputReserveTokens !== null
      ? Math.max(0, window.totalTokens - window.promptTokens - window.outputReserveTokens)
      : null;
  const projectedTokens =
    window.promptTokens !== null && window.outputReserveTokens !== null && additionalTokens !== null
      ? window.promptTokens + window.outputReserveTokens + additionalTokens
      : null;
  const componentsKnown =
    window.contractTokens !== null &&
    window.bootstrapTokens !== null &&
    window.toolSchemaTokens !== null;
  const componentSubtotal =
    (window.contractTokens ?? 0) + (window.bootstrapTokens ?? 0) + (window.toolSchemaTokens ?? 0);
  if (window.promptTokens !== null && componentSubtotal > window.promptTokens)
    throw new TypeError("CONTEXT_MODEL_WINDOW_COMPONENT_MISMATCH");
  return {
    ...window,
    additionalTokens,
    componentSubtotal,
    componentsKnown,
    remainingTokens,
    projectedTokens,
    fits:
      window.basis !== "unknown" && window.totalTokens !== null && projectedTokens !== null
        ? projectedTokens <= window.totalTokens
        : null,
  };
}

export type ContextMaintenancePhase =
  | "execution"
  | "organization"
  | "readback"
  | "failure"
  | "retry";
export type ContextMaintenanceCostRecord = {
  call: TaskModelCall;
  usage: TaskModelUsage | null;
  /** Set by the dispatch/effect owner. Missing attribution stays unknown. */
  phase: ContextMaintenancePhase | null;
};
const COST_FIELDS = [
  "inputTokens",
  "outputTokens",
  "cacheReadTokens",
  "cacheWriteTokens",
  "costUsd",
  "wallMs",
] as const;
type Costs = Record<(typeof COST_FIELDS)[number], number | null>;

/** Read-only projection of original call receipts; no new budget or usage store. */
export function accountContextMaintenanceCosts(records: readonly ContextMaintenanceCostRecord[]) {
  const unique = new Map<string, ContextMaintenanceCostRecord>();
  const conflicts = new Set<string>();
  let duplicateObservations = 0;
  for (const record of records) {
    if (!record.call.callId?.trim()) throw new TypeError("CONTEXT_MAINTENANCE_CALL_ID_REQUIRED");
    // TaskSystem's original callId is the idempotency key. A changed credential
    // for that same ID is a conflict, never a second charge under a new owner.
    const key = record.call.callId;
    const previous = unique.get(key);
    if (previous && !isDeepStrictEqual(previous, record)) conflicts.add(key);
    else if (previous) duplicateObservations++;
    else unique.set(key, record);
  }
  const observed = [...unique].map(([key, record]) => {
    const usage = conflicts.has(key) ? null : record.usage;
    const settled =
      usage &&
      (usage.terminal === "done" || usage.terminal === "error" || usage.terminal === "aborted");
    const values: Costs = {
      inputTokens: settled ? (usage.usage?.input ?? null) : null,
      outputTokens: settled ? (usage.usage?.output ?? null) : null,
      cacheReadTokens: settled ? (usage.usage?.cacheRead ?? null) : null,
      cacheWriteTokens: settled ? (usage.usage?.cacheWrite ?? null) : null,
      costUsd: settled && usage.priceVersion ? usage.costUsd : null,
      wallMs:
        settled &&
        Number.isFinite(record.call.startedAt) &&
        Number.isFinite(usage.endedAt) &&
        usage.endedAt >= record.call.startedAt
          ? usage.endedAt - record.call.startedAt
          : null,
    };
    for (const field of COST_FIELDS) nonnegative(values[field], field);
    const phase = ["execution", "organization", "readback", "failure", "retry"].includes(
      record.phase ?? "",
    )
      ? record.phase
      : null;
    return { key, phase, values, conflict: conflicts.has(key) };
  });
  const sum = (rows: typeof observed) => {
    const total = {} as Costs,
      knownSubtotal = {} as Record<keyof Costs, number>,
      unknownCells = {} as Record<keyof Costs, number>;
    for (const field of COST_FIELDS) {
      knownSubtotal[field] = rows.reduce((n, row) => n + (row.values[field] ?? 0), 0);
      unknownCells[field] = rows.filter((row) => row.values[field] === null).length;
      total[field] = rows.length && unknownCells[field] === 0 ? knownSubtotal[field] : null;
    }
    return { total, knownSubtotal, unknownCells, calls: rows.length };
  };
  return {
    ...sum(observed),
    duplicateObservations,
    conflicts: [...conflicts],
    unknownPhaseCalls: observed.filter((row) => row.phase === null).length,
    byPhase: Object.fromEntries(
      (["execution", "organization", "readback", "failure", "retry"] as const).map((phase) => [
        phase,
        sum(observed.filter((row) => row.phase === phase)),
      ]),
    ),
  };
}

export type ContextMaintenanceIdentity = {
  scope: AutonomySessionScope;
  credential: TaskCredential;
  taskRevision: number;
  provider: string;
  model: string;
  backendGeneration: string;
};
export type ContextMaintenanceOwner = {
  identity: ContextMaintenanceIdentity;
  ownerRef: string;
  phase: string;
  sourceDigest: string;
  permissionAllowed: boolean | null;
  resourceAllowed: boolean | null;
  unsettledEffects: number;
  actions: { limit: number | null; used: number | null; maintenanceUsed: number | null };
  readbacks: { sameGapUsed: number | null; bytesUsed: number | null };
  cost: { limited: boolean | null; remainingUsd: number | null };
  remainingMs: number | null;
  window: ContextModelWindow;
  costs: readonly ContextMaintenanceCostRecord[];
};
export type ContextMaintenanceRequest = {
  actions: number;
  readbacks: number;
  readbackBytes: number;
  additionalPromptTokens: number | null;
  estimatedCostUsd: number | null;
  estimatedWallMs: number | null;
  contentDigest: string;
};
export type ContextMaintenanceTrigger =
  | "none"
  | "phase-change"
  | "task-revision"
  | "source-change"
  | "pressure"
  | "hard-overflow"
  | "recovery"
  | "explicit-request"
  | "permission-revoked"
  | "backend-change";
export type ContextMaintenanceInput = {
  enabled: boolean;
  expected: ContextMaintenanceIdentity;
  trigger: ContextMaintenanceTrigger;
  request: ContextMaintenanceRequest;
  readOwner(): ContextMaintenanceOwner;
  /** Already resolved by the existing cache TTL owner for this model and source. */
  cache?: { identity: ContextMaintenanceIdentity; sourceDigest: string; hotUntil: number };
  previousProjection?: {
    identity: ContextMaintenanceIdentity;
    sourceDigest: string;
    contentDigest: string;
  };
  now: number;
};
export type ContextMaintenanceDecision = {
  mode: "maintain" | "skip" | "defer" | "fallback" | "refused";
  reason: string;
  trigger: ContextMaintenanceTrigger;
  ownerRef?: string;
  phase?: string;
  identity?: ContextMaintenanceIdentity;
  sourceDigest?: string;
  request?: ContextMaintenanceRequest;
  actionsAvailable?: number | null;
  window?: ReturnType<typeof accountContextModelWindow>;
  costs?: ReturnType<typeof accountContextMaintenanceCosts>;
  injection?: { unit: "characters"; total: number; used: number; remaining: number };
};

export function planContextMaintenance(input: ContextMaintenanceInput): ContextMaintenanceDecision {
  const result = (
    mode: ContextMaintenanceDecision["mode"],
    reason: string,
    detail: Partial<ContextMaintenanceDecision> = {},
  ) => ({ mode, reason, trigger: input.trigger, ...detail });
  if (!input.enabled) return result("skip", "policy_off");
  let owner: ContextMaintenanceOwner;
  try {
    owner = input.readOwner();
  } catch {
    return result("fallback", "owner_unavailable");
  }
  try {
    normalizeAutonomySessionScope(input.expected.scope, owner.identity.scope);
  } catch {
    return result("refused", "owner_scope_mismatch");
  }
  if (!isDeepStrictEqual(owner.identity, input.expected)) return result("refused", "owner_changed");
  if (
    owner.identity.credential.sessionKey !== owner.identity.scope.sessionKey ||
    owner.identity.credential.generation !== owner.identity.scope.sessionGeneration
  )
    return result("refused", "owner_scope_mismatch");
  if (!owner.ownerRef?.trim() || !owner.phase?.trim() || !owner.sourceDigest?.trim())
    return result("fallback", "owner_incomplete");
  if (owner.permissionAllowed !== true)
    return result("refused", "permission_unavailable", { ownerRef: owner.ownerRef });
  if (owner.resourceAllowed !== true)
    return result("fallback", "resource_unavailable", { ownerRef: owner.ownerRef });
  if (typeof owner.unsettledEffects !== "number")
    return result("refused", "effect_state_unknown", { ownerRef: owner.ownerRef });
  count(owner.unsettledEffects, "unsettledEffects");
  if (owner.unsettledEffects > 0)
    return result("refused", "effect_reconciliation_required", { ownerRef: owner.ownerRef });
  if (input.trigger === "none")
    return result("skip", "no_trigger", { ownerRef: owner.ownerRef, phase: owner.phase });
  const costs = accountContextMaintenanceCosts(owner.costs);
  const window = accountContextModelWindow(owner.window, input.request.additionalPromptTokens);
  const detail: Partial<ContextMaintenanceDecision> = {
    ownerRef: owner.ownerRef,
    identity: structuredClone(owner.identity),
    sourceDigest: owner.sourceDigest,
    phase: owner.phase,
    request: structuredClone(input.request),
    window,
    costs,
  };
  for (const [field, value] of Object.entries({
    ...owner.actions,
    sameGapUsed: owner.readbacks.sameGapUsed,
    bytesUsed: owner.readbacks.bytesUsed,
    actions: input.request.actions,
    readbacks: input.request.readbacks,
    readbackBytes: input.request.readbackBytes,
    unsettledEffects: owner.unsettledEffects,
  }))
    count(value, field);
  for (const [field, value] of Object.entries({
    remainingUsd: owner.cost.remainingUsd,
    remainingMs: owner.remainingMs,
    estimatedCostUsd: input.request.estimatedCostUsd,
    estimatedWallMs: input.request.estimatedWallMs,
  }))
    nonnegative(value, field);
  if (
    input.request.actions < 1 ||
    input.request.readbacks > input.request.actions ||
    (!input.request.readbacks && input.request.readbackBytes > 0)
  )
    throw new TypeError("CONTEXT_MAINTENANCE_INVALID:request_counts");
  if (
    owner.actions.used !== null &&
    owner.actions.maintenanceUsed !== null &&
    owner.actions.maintenanceUsed > owner.actions.used
  )
    throw new TypeError("CONTEXT_MAINTENANCE_INVALID:maintenance_count");
  if (
    owner.costs.some(
      (record) => record.call.credential.taskNodeId !== owner.identity.credential.taskNodeId,
    )
  )
    return result("refused", "cost_scope_mismatch", detail);
  if (window.fits !== true)
    return result(
      "fallback",
      window.fits === false ? "model_window_exceeded" : "model_window_unknown",
      detail,
    );
  const previous = input.previousProjection;
  if (
    input.trigger === "recovery" &&
    previous &&
    isDeepStrictEqual(previous.identity, owner.identity) &&
    previous.sourceDigest === owner.sourceDigest &&
    previous.contentDigest === input.request.contentDigest
  )
    return result("skip", "unchanged_projection", detail);
  if (
    owner.actions.limit === null ||
    owner.actions.used === null ||
    owner.actions.maintenanceUsed === null
  )
    return result("fallback", "action_budget_unknown", detail);
  const remaining = owner.actions.limit - owner.actions.used;
  const maintenanceRemaining =
    Math.floor(owner.actions.limit * CONTEXT_MAINTENANCE_LIMITS.actionsShareMax) -
    owner.actions.maintenanceUsed;
  const actionsAvailable = Math.max(0, Math.min(remaining, maintenanceRemaining));
  detail.actionsAvailable = actionsAvailable;
  if (input.request.actions > actionsAvailable)
    return result("fallback", "maintenance_action_budget", detail);
  if (
    input.request.readbacks > 0 &&
    (owner.readbacks.sameGapUsed === null || owner.readbacks.bytesUsed === null)
  )
    return result("fallback", "readback_budget_unknown", detail);
  if (
    (owner.readbacks.sameGapUsed ?? 0) + input.request.readbacks >
      CONTEXT_MAINTENANCE_LIMITS.sameGapReadbacksMax ||
    (owner.readbacks.bytesUsed ?? 0) + input.request.readbackBytes >
      CONTEXT_MAINTENANCE_LIMITS.readbackBytesMax
  )
    return result("fallback", "readback_budget_exceeded", detail);
  if (
    owner.cost.limited !== false &&
    (owner.cost.limited === null ||
      owner.cost.remainingUsd === null ||
      input.request.estimatedCostUsd === null ||
      costs.total.costUsd === null)
  )
    return result("fallback", "cost_unknown", detail);
  if (owner.cost.limited && input.request.estimatedCostUsd! > owner.cost.remainingUsd!)
    return result("fallback", "cost_budget_exceeded", detail);
  if (owner.remainingMs === null || input.request.estimatedWallMs === null)
    return result("fallback", "time_budget_unknown", detail);
  if (input.request.estimatedWallMs > owner.remainingMs)
    return result("fallback", "time_budget_exceeded", detail);
  const cache = input.cache;
  if (
    input.trigger === "pressure" &&
    cache &&
    isDeepStrictEqual(cache.identity, owner.identity) &&
    cache.sourceDigest === owner.sourceDigest &&
    Number.isFinite(cache.hotUntil) &&
    Number.isFinite(input.now) &&
    cache.hotUntil > input.now
  )
    return result("defer", "cache_hot", detail);
  return result("maintain", "boundary_budget_available", detail);
}
