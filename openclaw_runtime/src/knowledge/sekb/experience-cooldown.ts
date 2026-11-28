import { isDeepStrictEqual } from "node:util";
import type { ExperienceRequestScope } from "../../../../shared/knowledge/experience.js";
import type { SourceRefV2 } from "../../runtime-core/knowledge-owner-read.js";
import { expandContextHandle, type ContextExpandDeps } from "../../context-engine/context-folding/expand.js";
import type { ContextHandle } from "../../../../shared/types/context-folding.js";

export type ExperienceOpportunity = {
  scope: ExperienceRequestScope;
  source: SourceRefV2;
  applicable: boolean | null;
  offered: boolean | null;
  selected: boolean | null;
  /** Independent condition annotation and selector receipt, supplied by the executor. */
  evidenceRefs: string[];
  receipts?: { condition: ContextHandle; selection: ContextHandle };
};
export type ExperienceCooldownPolicy = {
  enabled: boolean;
  minimumOpportunities: number;
  windowOpportunities: number;
};

/** Caller annotations are hints; only intact owner records can establish an opportunity. */
export async function reopenExperienceOpportunities(opportunities: readonly ExperienceOpportunity[], deps?: ContextExpandDeps) {
  const read = async (handle: ContextHandle | undefined, kind: "condition" | "selection", opportunity: ExperienceOpportunity) => {
    if (!handle || !deps) return null;
    try {
      const expanded = await expandContextHandle({ schemaVersion: "ContextExpandRequest/v1", handle, mode: "excerpt",
        maxChars: handle.allowedExpansion.maxChars, maxBytes: handle.allowedExpansion.maxBytes, requester: deps.requester }, deps);
      if (!expanded.ok || expanded.truncated || !expanded.content) return null;
      const receipt = JSON.parse(expanded.content);
      if (receipt.schema !== "ExperienceOpportunityReceipt/v1" || receipt.kind !== kind ||
        !isDeepStrictEqual(receipt.scope, opportunity.scope) || !isDeepStrictEqual(receipt.source, opportunity.source)) return null;
      return receipt as { applicable?: unknown; offered?: unknown; selected?: unknown };
    } catch { return null; }
  };
  const result: ExperienceOpportunity[] = [];
  for (const opportunity of opportunities) {
    const condition = await read(opportunity.receipts?.condition, "condition", opportunity);
    const selection = await read(opportunity.receipts?.selection, "selection", opportunity);
    const offered = typeof selection?.offered === "boolean" ? selection.offered : null;
    result.push({ ...opportunity, applicable: typeof condition?.applicable === "boolean" ? condition.applicable : null,
      offered, selected: typeof selection?.selected === "boolean" && (selection.selected === false || offered === true) ? selection.selected : null });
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
  if (
    !Number.isSafeInteger(policy.minimumOpportunities) ||
    policy.minimumOpportunities < 1 ||
    !Number.isSafeInteger(policy.windowOpportunities) ||
    policy.windowOpportunities < policy.minimumOpportunities
  )
    throw new Error("EXPERIENCE_COOLDOWN_POLICY_INVALID");
  const seen = new Map<string, ExperienceOpportunity>();
  for (const opportunity of input.opportunities) {
    const scope = opportunity.scope;
    if (
      ![
        scope.taskId,
        scope.runId,
        scope.sessionId,
        scope.checkpointId,
        scope.attemptId,
        scope.requestId,
      ].every((value) => typeof value === "string" && value.trim()) ||
      !opportunity.evidenceRefs.length ||
      !opportunity.evidenceRefs.every((value) => typeof value === "string" && value.trim()) ||
      ![opportunity.applicable, opportunity.offered, opportunity.selected].every(
        (value) => value === null || typeof value === "boolean",
      ) ||
      (opportunity.selected === true && opportunity.offered !== true)
    )
      throw new Error("EXPERIENCE_OPPORTUNITY_INVALID");
    if (!isDeepStrictEqual(opportunity.source, input.source)) continue;
    const key = JSON.stringify([
      scope.taskId,
      scope.runId,
      scope.sessionId,
      scope.checkpointId,
      scope.attemptId,
      scope.requestId,
    ]);
    const previous = seen.get(key);
    if (previous && !isDeepStrictEqual(previous, opportunity))
      throw new Error("EXPERIENCE_OPPORTUNITY_CONFLICT");
    seen.set(key, opportunity);
  }
  const observations = [...seen.values()];
  let eligible: ExperienceOpportunity[] = [];
  let cooled = false,
    conditionAbsent = false,
    recovered = false;
  for (const observation of observations) {
    if (cooled && observation.applicable === false) conditionAbsent = true;
    if (cooled && conditionAbsent && observation.applicable === true) {
      cooled = false;
      conditionAbsent = false;
      eligible = [];
      recovered = true;
    }
    if (
      observation.applicable !== true ||
      observation.offered !== true ||
      observation.selected === null
    )
      continue;
    eligible.push(observation);
    eligible = eligible.slice(-policy.windowOpportunities);
    if (
      eligible.length >= policy.minimumOpportunities &&
      eligible.every((item) => item.selected === false)
    )
      cooled = true;
  }
  if (cooled && conditionAbsent && input.currentApplicable) {
    cooled = false;
    recovered = true;
  }
  const active = !policy.enabled || !input.procedural || !cooled;
  const track =
    !policy.enabled || !input.procedural
      ? "not-managed"
      : recovered && !cooled
        ? "recovered-on-reappearing-condition"
        : cooled
          ? "cooled-after-sufficient-opportunities"
          : !observations.some((item) => item.applicable === true)
            ? "consecutive-no-opportunity"
            : !observations.some((item) => item.applicable === true && item.offered === true)
              ? "never-offered"
              : "offered-not-selected";
  return {
    active,
    track,
    source: structuredClone(input.source),
    opportunityCount: eligible.length,
    unknownOpportunityCount: observations.filter(item => item.applicable === null || item.offered === null || item.selected === null).length,
    recovered: policy.enabled && input.procedural && recovered && !cooled,
    actualRecoveryTokens: null,
  };
}
