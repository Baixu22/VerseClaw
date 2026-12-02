import { createHash } from "node:crypto";

import type { AgentMessage } from "../agents/runtime/index.js";
import type { ContextCandidateLineage, ContextCandidateProjection } from "./context-candidate.js";
import type { TurnInjectionAccounting } from "./turn-injection-budget.js";
import type { ContextWorkingViewBinding } from "./context-working-view-projection.js";
import type { TaskModelUsage } from "../../../shared/task-system/trace.js";
import type { TaskContextObservation } from "../../../shared/task-system/context-observation.js";

export type ContextWorkingViewWire = {
  operationId: string;
  revision: number;
  projectionDigest: string;
  finalContextDigest: string;
  wireDigest: string;
  inputTokenUpperBound: number;
  outputTokens: number;
  wireInputTokenUpperBound: number;
  usage: "unknown";
  wireObserved: true;
};

export const CONTEXT_FINAL_SNAPSHOT_SCHEMA = "ContextFinalSnapshot/v1" as const;

export type PromptBudgetCoverage = {
  managedChars: number;
  postOrchestratorChars: number;
  /** Full system prompt plus turn injection message charges; excludes ordinary history/user/tool data. */
  totalPromptChars: number;
  basePromptChars: number;
  unaccountedChars: number;
  overaccountedChars: number;
  unbudgeted: boolean;
};

export function buildPromptBudgetCoverage(
  systemPrompt: string,
  budget: TurnInjectionAccounting,
): PromptBudgetCoverage {
  const accounting = budget.promptAccounting;
  const postEntries = Object.values(accounting?.postOrchestrator ?? {});
  const postMessageChars = postEntries
    .filter((entry) => entry.target === "message")
    .reduce((sum, entry) => sum + entry.charsApplied, 0);
  const postOrchestratorChars = postEntries.reduce((sum, entry) => sum + entry.charsApplied, 0);
  const managedChars = budget.charsApplied;
  const managedMessageChars = Math.max(0, managedChars - (accounting?.managedSystemChars ?? 0));
  const totalPromptChars = systemPrompt.length + managedMessageChars + postMessageChars;
  const basePromptChars = accounting?.basePromptChars ?? 0;
  const delta = totalPromptChars - basePromptChars - managedChars - postOrchestratorChars;
  return {
    managedChars,
    postOrchestratorChars,
    totalPromptChars,
    basePromptChars,
    unaccountedChars: Math.max(0, delta),
    overaccountedChars: Math.max(0, -delta),
    unbudgeted: accounting?.basePromptChars === undefined,
  };
}

export type ContextFinalSnapshotInput = {
  backend?: TaskContextObservation['backend'];
  turnId: string;
  sessionKey?: string;
  runId?: string;
  providerId?: string;
  attemptIndex?: number;
  modelCallIndex?: number;
  systemPrompt?: string;
  messages: readonly AgentMessage[];
  projection: ContextCandidateProjection;
  budget: TurnInjectionAccounting;
  rc03PlanId?: string;
  bundleDigest?: string;
  createdAt?: number;
};

export type ContextFinalSnapshot = {
  backend?: TaskContextObservation['backend'];
  /** Whole-request usage, separate from estimated optional-catalog cost. */
  requestUsage?: { callId: string; receipt: TaskModelUsage };
  workingView?: ContextWorkingViewBinding;
  /** Later transport observations do not change the sealed projection. */
  workingViewWire?: ContextWorkingViewWire[];
  schema: typeof CONTEXT_FINAL_SNAPSHOT_SCHEMA;
  snapshotId: string;
  turnId: string;
  sessionKey?: string;
  runId: string;
  providerId?: string;
  attemptIndex: number;
  modelCallIndex: number;
  /** Immutable finalization; RC-03 enforcement is reported separately. */
  sealed: true;
  sealCoverage: "disabled" | "enforced";
  systemPromptDigest: string;
  messagesDigest: string;
  contextCompositionDigest: string;
  providerRequestDigest: string;
  budgetDigest: string;
  budget: TurnInjectionAccounting;
  lineage: readonly ContextCandidateLineage[];
  budgetCoverage: PromptBudgetCoverage;
  rc03PlanId?: string;
  bundleDigest?: string;
  createdAt: number;
};

const snapshotsByRun = new Map<string, Map<string, ContextFinalSnapshot>>();

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
    .join(",")}}`;
}

function digest(value: unknown): string {
  return `sha256:${createHash("sha256").update(stableStringify(value), "utf8").digest("hex")}`;
}

export { digest as digestContextFinalSnapshotValue };

function normalizedIndex(value: number | undefined): number {
  return Number.isSafeInteger(value) && (value ?? 0) >= 0 ? value! : 0;
}

function resolvedRunId(input: ContextFinalSnapshotInput): string {
  return input.runId?.trim() || input.turnId;
}

function snapshotKey(attemptIndex: number, modelCallIndex: number): string {
  return `${attemptIndex}:${modelCallIndex}`;
}

function createSnapshot(input: ContextFinalSnapshotInput): ContextFinalSnapshot {
  const attemptIndex = normalizedIndex(input.attemptIndex);
  const modelCallIndex = normalizedIndex(input.modelCallIndex);
  const runId = resolvedRunId(input);
  const systemPrompt = input.systemPrompt ?? input.projection.systemPromptAddition;
  const systemPromptDigest = digest(systemPrompt ?? "");
  const messagesDigest = digest(input.messages);
  const contextCompositionDigest = digest({
    retainedEvidence: input.projection.retainedEvidence,
    systemPromptAddition: input.projection.systemPromptAddition,
    systemPromptContributions: input.projection.systemPromptContributions ?? [],
    messageReplacement: input.projection.messageReplacement,
    lineage: input.projection.lineage,
  });
  const budgetDigest = digest(input.budget);
  const providerRequestDigest = digest({
    systemPrompt: systemPrompt ?? null,
    messages: input.messages,
  });
  return {
    schema: CONTEXT_FINAL_SNAPSHOT_SCHEMA,
    ...(input.backend ? { backend: structuredClone(input.backend) } : {}),
    ...(input.projection.messageReplacement?.workingView
      ? { workingView: structuredClone(input.projection.messageReplacement.workingView) }
      : {}),
    snapshotId: `ctx-final-${createHash("sha256")
      .update(`${runId}:${attemptIndex}:${modelCallIndex}`)
      .digest("hex")
      .slice(0, 20)}`,
    turnId: input.turnId,
    ...(input.sessionKey ? { sessionKey: input.sessionKey } : {}),
    runId,
    ...(input.providerId ? { providerId: input.providerId } : {}),
    attemptIndex,
    modelCallIndex,
    sealed: true,
    sealCoverage: input.rc03PlanId ? "enforced" : "disabled",
    systemPromptDigest,
    messagesDigest,
    contextCompositionDigest,
    providerRequestDigest,
    budgetDigest,
    budget: input.budget,
    budgetCoverage: buildPromptBudgetCoverage(systemPrompt ?? "", input.budget),
    lineage: input.projection.lineage,
    ...(input.rc03PlanId ? { rc03PlanId: input.rc03PlanId } : {}),
    ...(input.bundleDigest ? { bundleDigest: input.bundleDigest } : {}),
    createdAt: input.createdAt ?? Date.now(),
  };
}

/**
 * Record exactly one immutable final snapshot for one actual model call.
 * Identical retries are idempotent; a different final state for the same
 * run/attempt/model-call identity is a hard contract violation.
 */
export function recordContextFinalSnapshot(input: ContextFinalSnapshotInput): ContextFinalSnapshot {
  const snapshot = createSnapshot(input);
  const key = snapshotKey(snapshot.attemptIndex, snapshot.modelCallIndex);
  let byCall = snapshotsByRun.get(snapshot.runId);
  if (!byCall) {
    byCall = new Map();
    snapshotsByRun.set(snapshot.runId, byCall);
  }
  const existing = byCall.get(key);
  if (existing) {
    if (
      existing.providerRequestDigest !== snapshot.providerRequestDigest ||
      existing.contextCompositionDigest !== snapshot.contextCompositionDigest ||
      existing.budgetDigest !== snapshot.budgetDigest
      || digest(existing.backend ?? null) !== digest(snapshot.backend ?? null)
    ) {
      throw new Error(
        `context final snapshot conflict for ${snapshot.runId} attempt=${snapshot.attemptIndex} modelCall=${snapshot.modelCallIndex}`,
      );
    }
    return structuredClone(existing);
  }
  byCall.set(key, snapshot);
  return structuredClone(snapshot);
}

export function getContextFinalSnapshot(
  runId: string | undefined,
  attemptIndex: number,
  modelCallIndex: number,
): ContextFinalSnapshot | undefined {
  if (!runId) return undefined;
  const snapshot = snapshotsByRun.get(runId)?.get(snapshotKey(attemptIndex, modelCallIndex));
  return snapshot ? structuredClone(snapshot) : undefined;
}

export function listContextFinalSnapshots(runId: string | undefined): ContextFinalSnapshot[] {
  if (!runId) return [];
  return [...(snapshotsByRun.get(runId)?.values() ?? [])]
    .map((snapshot) => structuredClone(snapshot))
    .sort(
      (left, right) =>
        left.attemptIndex - right.attemptIndex || left.modelCallIndex - right.modelCallIndex,
    );
}

export function matchesContextFinalSnapshot(
  snapshot: ContextFinalSnapshot,
  context: { systemPrompt?: string; messages: readonly AgentMessage[] },
): boolean {
  return (
    snapshot.systemPromptDigest === digest(context.systemPrompt ?? "") &&
    snapshot.messagesDigest === digest(context.messages)
  );
}

export function resetContextFinalSnapshotsForTests(): void {
  snapshotsByRun.clear();
}

export function recordContextRequestUsage(runId: string, attemptIndex: number, modelCallIndex: number,
  callId: string, receipt: TaskModelUsage): void {
  const snapshot = snapshotsByRun.get(runId)?.get(snapshotKey(attemptIndex, modelCallIndex));
  if (!snapshot) throw new Error("CONTEXT_USAGE_SNAPSHOT_MISSING");
  const value = { callId, receipt: structuredClone(receipt) };
  if (snapshot.requestUsage && digest(snapshot.requestUsage) !== digest(value))
    throw new Error("CONTEXT_USAGE_CONFLICT");
  snapshot.requestUsage = value;
}

/** Bounded identifiers and counts only; the Task call owner supplies the durable identity. */
export function projectTaskContextObservation(snapshot: ContextFinalSnapshot, callId: string): TaskContextObservation | undefined {
  if (!snapshot.sessionKey) return undefined;
  const view = snapshot.workingView;
  return { schema: 1, callId, requestId: snapshot.snapshotId, runId: snapshot.runId, sessionKey: snapshot.sessionKey,
    attemptIndex: snapshot.attemptIndex, modelCallIndex: snapshot.modelCallIndex,
    projectionDigest: snapshot.providerRequestDigest, budgetDigest: snapshot.budgetDigest,
    wireDigests: [...new Set((snapshot.workingViewWire ?? []).map(wire => wire.wireDigest))].slice(0, 8),
    backend: snapshot.backend ?? null,
    budget: { unit: 'characters', limit: snapshot.budget.total, requested: snapshot.budget.charsRequested,
      applied: snapshot.budget.charsApplied, remaining: snapshot.budget.remaining },
    workingView: view ? { operationId: view.operationId, revision: view.revision, digest: view.digest,
      taskNodeId: view.identity.credential.taskNodeId, taskRevision: view.identity.taskRevision,
      generation: view.identity.credential.generation, epoch: view.identity.credential.epoch,
      pins: view.pins.slice(0, 32).map(pin => ({ itemId: pin.itemId, revision: pin.revision, digest: pin.digest })),
      omittedPins: Math.max(0, view.pins.length - 32) } : null,
    sources: snapshot.lineage.slice(0, 32).map(source => ({ sourceId: source.sourceId, reason: source.reason,
      requestedChars: source.charsRequested, appliedChars: source.charsApplied })),
    omittedSources: Math.max(0, snapshot.lineage.length - 32) };
}

export function recordContextWorkingViewWire(
  runId: string,
  attemptIndex: number,
  modelCallIndex: number,
  receipt: ContextWorkingViewWire,
): void {
  const snapshot = snapshotsByRun.get(runId)?.get(snapshotKey(attemptIndex, modelCallIndex));
  if (
    !snapshot?.workingView ||
    snapshot.workingView.operationId !== receipt.operationId ||
    snapshot.workingView.revision !== receipt.revision ||
    snapshot.workingView.digest !== receipt.projectionDigest
  )
    throw new Error("CONTEXT_WORKING_VIEW_WIRE_IDENTITY_MISMATCH");
  const receipts = (snapshot.workingViewWire ??= []);
  if (!receipts.some((prior) => prior.wireDigest === receipt.wireDigest))
    receipts.push(structuredClone(receipt));
}
