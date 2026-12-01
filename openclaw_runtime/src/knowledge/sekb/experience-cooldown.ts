import { isDeepStrictEqual } from "node:util";
import { performance } from "node:perf_hooks";
import { createHash } from "node:crypto";
import type { KnowledgeStore } from "./knowledge-store.js";
import type { ExperienceRequestScope } from "../../../../shared/knowledge/experience.js";
import { isSourceRefV2, type SourceRefV2 } from "../../runtime-core/knowledge-owner-read.js";
import { expandContextHandle, type ContextExpandDeps } from "../../context-engine/context-folding/expand.js";
import type { ContextHandle } from "../../../../shared/types/context-folding.js";

export type ExperienceOpportunity = {
  /** Monotonic executor order, bound by both owner receipts. */
  sequence?: number | null;
  scope: ExperienceRequestScope;
  source: SourceRefV2;
  applicable: boolean | null;
  offered: boolean | null;
  selected: boolean | null;
  /** Independent condition annotation and selector receipt, supplied by the executor. */
  evidenceRefs: string[];
  receipts?: { condition: ContextHandle; selection: ContextHandle };
  ownerReceipt?: { trajectoryId: string; checksum: string };
};
export type ExperienceCooldownPolicy = {
  enabled: boolean;
  minimumOpportunities: number;
  windowOpportunities: number;
};
export type ExperienceOpportunityRead = {
  handleId: string | null;
  kind: "condition" | "selection";
  status: "read" | "missing" | "unavailable" | "invalid";
  returnedBytes: number | null;
  durationMs: number;
};
export type ExperienceOpportunityWrite = { kind: "retention" | "observation" | "order"; created: boolean; durationMs: number; writtenBytes: null; status?: "order-unverified" };

/** Call with one source pin. Equivalent request replays share one executor position. */
export function hasOrderedExperienceHistory(opportunities: readonly ExperienceOpportunity[]) {
  const requests = new Map<string, number | null>();
  for (const row of opportunities) {
    const s = row.scope;
    const key = JSON.stringify([s.taskId, s.runId, s.sessionId, s.checkpointId, s.attemptId, s.requestId]);
    const order = typeof row.sequence === "number" && Number.isSafeInteger(row.sequence) && row.sequence >= 0 ? row.sequence : null;
    const previous = requests.get(key);
    if (previous != null && order != null && previous !== order) return false;
    requests.set(key, previous ?? order);
  }
  const positions = [...requests.values()];
  return positions.every(order => order !== null) && new Set(positions).size === positions.length;
}

function validateOpportunity(opportunity: ExperienceOpportunity) {
  const scope = opportunity?.scope;
  if (!scope || ![scope.taskId, scope.runId, scope.sessionId, scope.checkpointId, scope.attemptId, scope.requestId]
    .every(value => typeof value === "string" && value.trim()) ||
    !Array.isArray(opportunity.evidenceRefs) || !opportunity.evidenceRefs.length ||
    !opportunity.evidenceRefs.every(value => typeof value === "string" && value.trim()) ||
    ![opportunity.applicable, opportunity.offered, opportunity.selected].every(value => value === null || typeof value === "boolean") ||
    (opportunity.selected === true && opportunity.offered !== true)) throw new Error("EXPERIENCE_OPPORTUNITY_INVALID");
}

function historyKey(store: KnowledgeStore, scope: { workspaceId: string; sessionId: string }) {
  return createHash("sha256").update(JSON.stringify([scope.workspaceId, scope.sessionId, store.get_source_namespace_id()])).digest("hex");
}

function sourceIdentity(source: SourceRefV2) {
  return [source.schema, source.domain, source.authorityId, source.namespaceId, source.subjectId, source.revision,
    source.sourceDigest, source.policyEpoch,
    source.locator ? [source.locator.coordinateSpace, source.locator.startByte, source.locator.endByteExclusive, source.locator.startLine, source.locator.endLine] : null];
}

export function experienceHistoryVersion(store: KnowledgeStore, scope: { workspaceId: string; sessionId: string }, source?: SourceRefV2) {
  const key = historyKey(store, scope);
  const rows = ["experience-cooldown", ...(source ? [] : ["experience-opportunity"])].flatMap(task_type =>
    store.query_trajectories({ task_type, context_tags: [key] })).filter(row => !source ||
      isDeepStrictEqual((row.metadata.opportunity as ExperienceOpportunity).source, source));
  return createHash("sha256").update(JSON.stringify(rows.map(row => [row.trajectory_id, row.metadata]).sort((a, b) =>
    String(a[0]).localeCompare(String(b[0]))))).digest("hex");
}

function readinessId(store: KnowledgeStore, scope: { workspaceId: string; sessionId: string }, source: SourceRefV2) {
  return `experience-readiness:${historyKey(store, scope)}:${createHash("sha256").update(JSON.stringify(sourceIdentity(source))).digest("hex")}`;
}

export function retainExperienceReadiness(store: KnowledgeStore, scope: { workspaceId: string; sessionId: string }, source: SourceRefV2, ready: boolean) {
  const trajectoryId = readinessId(store, scope, source);
  const created = !store.find_trajectory(trajectoryId);
  store.save_trajectory({ trajectory_id: trajectoryId, created_at: new Date().toISOString(),
    task_intent: "Derived opportunity capture readiness", task_type: "experience-readiness", context_fingerprint: [historyKey(store, scope)],
    steps: [], outcome: "partial", error_signature: null, cost: { tokens: 0, duration_seconds: 0, retries: 0 },
    distilled: true, distilled_into: [], expires_at: null,
    metadata: { sessionId: scope.sessionId, source, ready, referencesVersion: experienceHistoryVersion(store, scope, source),
      driven_by: "agent", actor: "experience-catalog" } });
  return created;
}

/** The original owner assigns order inside its SQLite write transaction. */
export function recordExperienceOpportunity(store: KnowledgeStore, scope: { workspaceId: string; sessionId: string },
  opportunity: ExperienceOpportunity, minimumSequence: number) {
  validateOpportunity(opportunity);
  store.assert_persistence_safe(opportunity);
  if (opportunity.scope.sessionId !== scope.sessionId) throw new Error("EXPERIENCE_OPPORTUNITY_SESSION_MISMATCH");
  const key = historyKey(store, scope);
  const request = opportunity.scope, source = opportunity.source;
  const identity = createHash("sha256").update(JSON.stringify([
    request.taskId, request.runId, request.sessionId, request.checkpointId, request.attemptId, request.requestId,
    ...sourceIdentity(source),
  ])).digest("hex");
  const trajectoryId = `experience-opportunity:${key}:${identity}`;
  return store.write_transaction(() => {
  const readiness = store.find_trajectory(readinessId(store, scope, source));
  if (readiness?.metadata.ready !== true || readiness.metadata.referencesVersion !== experienceHistoryVersion(store, scope, source))
    return null;
  const created = store.create_trajectory({ trajectory_id: trajectoryId, created_at: new Date().toISOString(),
    task_intent: "Observe finalized catalog selection", task_type: "experience-opportunity", context_fingerprint: [key],
    steps: [], outcome: "partial", error_signature: null, cost: { tokens: 0, duration_seconds: 0, retries: 0 },
    distilled: true, distilled_into: [], expires_at: null,
    metadata: { sessionId: scope.sessionId, opportunity, driven_by: "agent", actor: "experience-catalog" } },
    { minimum: minimumSequence, peers: ["experience-opportunity", "experience-opportunity-order"] });
  if (!isDeepStrictEqual(store.get_trajectory(trajectoryId).metadata.opportunity, opportunity))
    throw new Error("EXPERIENCE_OPPORTUNITY_CONFLICT");
  return created;
  });
}

export function retainExperienceOrder(store: KnowledgeStore, scope: { workspaceId: string; sessionId: string }, sequence: number) {
  if (!Number.isSafeInteger(sequence) || sequence < 0) return false;
  const key = historyKey(store, scope);
  return store.create_trajectory({ trajectory_id: `experience-opportunity-order:${key}:${sequence}`, created_at: new Date().toISOString(),
    task_intent: "Retain verified executor high-water mark", task_type: "experience-opportunity-order", context_fingerprint: [key],
    steps: [], outcome: "partial", error_signature: null, cost: { tokens: 0, duration_seconds: 0, retries: 0 },
    distilled: true, distilled_into: [], expires_at: null,
    metadata: { sessionId: scope.sessionId, sequence, driven_by: "agent", actor: "experience-catalog" } });
}

function ownerOpportunity(row: ReturnType<KnowledgeStore["get_trajectory"]>): ExperienceOpportunity {
  const opportunity = { ...(row.metadata.opportunity as ExperienceOpportunity), sequence: row.metadata.sequence as number };
  validateOpportunity(opportunity);
  return { ...opportunity, ownerReceipt: { trajectoryId: row.trajectory_id,
    checksum: createHash("sha256").update(JSON.stringify(opportunity)).digest("hex") } };
}

/** Immutable references stay in the original SEKB owner even when a later caller omits them. */
export function retainExperienceOpportunities(store: KnowledgeStore, scope: { workspaceId: string; sessionId: string },
  opportunities: readonly ExperienceOpportunity[], persist = true, observe?: (event: ExperienceOpportunityWrite) => void) {
  const key = historyKey(store, scope);
  // Preflight the whole batch; rejected input must never poison later owner readback.
  for (const opportunity of opportunities) {
    validateOpportunity(opportunity);
    store.assert_persistence_safe(opportunity);
    if (!isSourceRefV2(opportunity.source)) throw new Error("EXPERIENCE_OPPORTUNITY_INVALID");
    if (opportunity.scope.sessionId !== scope.sessionId) throw new Error("EXPERIENCE_OPPORTUNITY_SESSION_MISMATCH");
    if (opportunity.source.domain !== "experience" || opportunity.source.authorityId !== "sekb" ||
      opportunity.source.namespaceId !== store.get_source_namespace_id()) throw new Error("EXPERIENCE_OPPORTUNITY_OWNER_MISMATCH");
  }
  for (const opportunity of persist ? opportunities : []) {
    const started = performance.now();
    const digest = createHash("sha256").update(JSON.stringify(opportunity)).digest("hex");
    const created = store.create_trajectory({ trajectory_id: `experience-cooldown:${key}:${digest}`, created_at: new Date().toISOString(),
      task_intent: "Retain verified opportunity references", task_type: "experience-cooldown", context_fingerprint: [key],
      steps: [], outcome: "partial", error_signature: null, cost: { tokens: 0, duration_seconds: 0, retries: 0 },
      distilled: true, distilled_into: [], expires_at: null,
      metadata: { sessionId: scope.sessionId, opportunity, opportunityDigest: digest, driven_by: "agent", actor: "experience-catalog" } });
    observe?.({ kind: "retention", created, durationMs: performance.now() - started, writtenBytes: null });
  }
  const retained = store.query_trajectories({ task_type: "experience-cooldown", context_tags: [key] }).map(row => {
    const opportunity = row.metadata.opportunity as ExperienceOpportunity;
    if (createHash("sha256").update(JSON.stringify(opportunity)).digest("hex") !== row.metadata.opportunityDigest)
      throw new Error("EXPERIENCE_OPPORTUNITY_STORAGE_CHANGED");
    return opportunity;
  });
  return [...retained, ...store.query_trajectories({ task_type: "experience-opportunity", context_tags: [key] }).map(ownerOpportunity),
    ...(persist ? [] : opportunities)];
}

/** Caller annotations are hints; only intact owner records can establish an opportunity. */
export async function reopenExperienceOpportunities(opportunities: readonly ExperienceOpportunity[], deps?: ContextExpandDeps,
  observe?: (event: ExperienceOpportunityRead) => void, store?: KnowledgeStore) {
  const read = async (handle: ContextHandle | undefined, kind: "condition" | "selection", opportunity: ExperienceOpportunity) => {
    const started = performance.now();
    let status: ExperienceOpportunityRead["status"] = "missing";
    let returnedBytes: number | null = null;
    try {
      if (opportunity.ownerReceipt && store && deps) {
        status = "unavailable";
        const row = store.find_trajectory(opportunity.ownerReceipt.trajectoryId);
        if (!row || row.task_type !== "experience-opportunity" || !row.context_fingerprint.includes(historyKey(store,
          { workspaceId: deps.requester.workspaceId, sessionId: deps.requester.sessionId }))) return null;
        const verified = ownerOpportunity(row);
        status = "invalid";
        if (verified.ownerReceipt!.checksum !== opportunity.ownerReceipt.checksum ||
          !isDeepStrictEqual(verified.scope, opportunity.scope) || !isDeepStrictEqual(verified.source, opportunity.source)) return null;
        returnedBytes = Buffer.byteLength(JSON.stringify(verified));
        status = "read";
        return verified;
      }
      if (!handle || !deps) return null;
      status = "unavailable";
      const expanded = await expandContextHandle({ schemaVersion: "ContextExpandRequest/v1", handle, mode: "excerpt",
        maxChars: handle.allowedExpansion.maxChars, maxBytes: handle.allowedExpansion.maxBytes, requester: deps.requester }, deps);
      if (!expanded.ok) return null;
      returnedBytes = expanded.byteCount;
      status = "invalid";
      if (expanded.truncated || !expanded.content) return null;
      const receipt = JSON.parse(expanded.content);
      if (receipt.schema !== "ExperienceOpportunityReceipt/v1" || receipt.kind !== kind ||
        !isDeepStrictEqual(receipt.scope, opportunity.scope) || !isDeepStrictEqual(receipt.source, opportunity.source)) return null;
      status = "read";
      return receipt as { sequence?: unknown; applicable?: unknown; offered?: unknown; selected?: unknown };
    } catch { return null; }
    finally { observe?.({ handleId: opportunity.ownerReceipt?.trajectoryId ?? handle?.handleId ?? null, kind, status, returnedBytes, durationMs: performance.now() - started }); }
  };
  const result: ExperienceOpportunity[] = [];
  for (const opportunity of opportunities) {
    const condition = await read(opportunity.receipts?.condition, "condition", opportunity);
    const selection = await read(opportunity.receipts?.selection, "selection", opportunity);
    const offered = typeof selection?.offered === "boolean" ? selection.offered : null;
    const order = condition?.sequence ?? selection?.sequence;
    const sequence = typeof order === "number" && Number.isSafeInteger(order) && order >= 0 &&
      (condition?.sequence === undefined || selection?.sequence === undefined || condition.sequence === selection.sequence) ? order : null;
    result.push({ ...opportunity, sequence, applicable: typeof condition?.applicable === "boolean" ? condition.applicable : null,
      offered, selected: sequence !== null && condition?.sequence === sequence && selection?.sequence === sequence &&
        typeof selection?.selected === "boolean" && (selection.selected === false || offered === true) ? selection.selected : null });
  }
  return result;
}

/** Recomputed projection only; the original principle and its lifecycle are unchanged. */
export function projectExperienceCooldown(input: {
  source: SourceRefV2;
  procedural: boolean;
  currentApplicable: boolean;
  policy: ExperienceCooldownPolicy;
  opportunities: readonly ExperienceOpportunity[];
}) {
  const { policy } = input;
  const result = (active: boolean, track: string, opportunityCount = 0, unknownOpportunityCount = 0, recovered = false) => ({
    active, track, source: structuredClone(input.source), opportunityCount, unknownOpportunityCount, recovered, actualRecoveryTokens: null,
  });
  if (!policy.enabled || !input.procedural) return result(true, "not-managed");
  if (
    !Number.isSafeInteger(policy.minimumOpportunities) ||
    policy.minimumOpportunities < 1 ||
    !Number.isSafeInteger(policy.windowOpportunities) ||
    policy.windowOpportunities < policy.minimumOpportunities
  )
    throw new Error("EXPERIENCE_COOLDOWN_POLICY_INVALID");
  const seen = new Map<string, ExperienceOpportunity>();
  for (const opportunity of input.opportunities) {
    if (!isDeepStrictEqual(opportunity.source, input.source)) continue;
    const scope = opportunity.scope;
    validateOpportunity(opportunity);
    const key = JSON.stringify([
      scope.taskId,
      scope.runId,
      scope.sessionId,
      scope.checkpointId,
      scope.attemptId,
      scope.requestId,
    ]);
    const previous = seen.get(key);
    if (previous) {
      for (const field of ["sequence", "applicable", "offered", "selected"] as const) {
        if (previous[field] != null && opportunity[field] != null && previous[field] !== opportunity[field])
          throw new Error("EXPERIENCE_OPPORTUNITY_CONFLICT");
      }
      seen.set(key, { ...previous, sequence: previous.sequence ?? opportunity.sequence,
        applicable: previous.applicable ?? opportunity.applicable, offered: previous.offered ?? opportunity.offered, selected: previous.selected ?? opportunity.selected });
    } else seen.set(key, opportunity);
  }
  const observations = [...seen.values()].sort((left, right) => (left.sequence ?? 0) - (right.sequence ?? 0));
  const unknown = observations.filter(item => !Number.isSafeInteger(item.sequence) || item.sequence! < 0 ||
    item.applicable === null || item.offered === null || item.selected === null).length;
  const sequenceConflict = new Set(observations.map(item => item.sequence)).size !== observations.length;
  // Without owner-proven ordering no complete window can be established as later.
  // Restoring either order receipt permits convergence while unknown values stay unknown.
  if (sequenceConflict || observations.some(item => !Number.isSafeInteger(item.sequence) || item.sequence! < 0))
    return result(false, "unknown-opportunity-history", 0, unknown || observations.length);
  let eligible: ExperienceOpportunity[] = [];
  let cooled = false,
    conditionAbsent = false,
    recovered = false,
    uncertain = false;
  for (const observation of observations) {
    if (observation.applicable === null || observation.offered === null || observation.selected === null) {
      uncertain = true; eligible = []; conditionAbsent = false; continue;
    }
    if ((cooled || uncertain) && observation.applicable === false) conditionAbsent = true;
    if ((cooled || uncertain) && conditionAbsent && observation.applicable === true) {
      cooled = false;
      conditionAbsent = false;
      eligible = [];
      recovered = true;
      uncertain = false;
    }
    if (
      observation.applicable !== true ||
      observation.offered !== true ||
      observation.selected === null
    )
      continue;
    eligible.push(observation);
    eligible = eligible.slice(-policy.windowOpportunities);
    if (eligible.length >= policy.windowOpportunities) uncertain = false;
    if (
      eligible.length >= policy.minimumOpportunities &&
      eligible.every((item) => item.selected === false)
    )
      { cooled = true; uncertain = false; }
  }
  if ((cooled || uncertain) && conditionAbsent && input.currentApplicable) {
    cooled = false;
    recovered = true;
    uncertain = false;
  }
  if (uncertain) return result(false, "unknown-opportunity-history", eligible.length, unknown);
  const active = !cooled;
  const track =
    recovered && !cooled
        ? "recovered-on-reappearing-condition"
        : cooled
          ? "cooled-after-sufficient-opportunities"
          : !observations.some((item) => item.applicable === true)
            ? "consecutive-no-opportunity"
            : !observations.some((item) => item.applicable === true && item.offered === true)
              ? "never-offered"
              : "offered-not-selected";
  return result(active, track, eligible.length, unknown, recovered && !cooled);
}
