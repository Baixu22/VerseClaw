import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { TaskId } from "../../../shared/types/identity-scope.js";
import { normalizeAutonomySessionScope } from "../../../shared/types/identity-scope.js";
import type { ContextHandle } from "../../../shared/types/context-folding.js";
import { selectorToText } from "../../../shared/types/context-folding.js";
import type { TaskSystemStore } from "../../../shared/task-system/store.js";
import type { TaskContextReadbackReceipt } from "../../../shared/task-system/context-readback.js";
import {
  CONTEXT_MAINTENANCE_LIMITS,
  planContextMaintenance,
  type ContextMaintenanceDecision,
  type ContextMaintenanceIdentity,
  type ContextMaintenanceOwner,
} from "./context-maintenance-budget.js";
import { expandContextHandle, type ContextExpandDeps } from "./context-folding/expand.js";
import { buildCvkRecoveryContext, type CvkRecoveryContextInput } from "./cvk/recovery.js";
import type { LongConversationControlSignal } from "../agents/long-conversation-control-signals.js";

export type ContextEvidenceGap = {
  gapId: string;
  taskNodeId: TaskId;
  reason: string;
  resourceId: string;
  selector: string;
  checksum: string | null;
  /** Original source version when the read handle is a derived archive reference. */
  sourceRevision?: string;
  handle?: ContextHandle;
};

export function createContextEvidenceGap(
  input: Omit<ContextEvidenceGap, "gapId">,
): ContextEvidenceGap {
  // Stable source gaps keep their allowance through task revisions and owner/model changes.
  const key = JSON.stringify([
    input.taskNodeId,
    input.resourceId,
    input.selector,
    input.checksum,
    input.sourceRevision ?? input.handle?.revision ?? null,
  ]);
  return {
    ...structuredClone(input),
    gapId: `gap_${createHash("sha256").update(key).digest("hex")}`,
  };
}

/** Only declared selector failures are observable; unregistered losses remain unknown. */
export function detectCvkEvidenceGaps(
  taskNodeId: TaskId,
  input: CvkRecoveryContextInput,
  handles: readonly { resourceId: string; selector: string; handle: ContextHandle }[],
) {
  const recovery = buildCvkRecoveryContext(input);
  const unique = new Map<string, ContextEvidenceGap>();
  for (const diagnostic of recovery.diagnostics) {
    const matches = handles.filter(
      (row) => row.resourceId === diagnostic.resourceId && row.selector === diagnostic.selector,
    );
    const gap = createContextEvidenceGap({
      taskNodeId,
      reason: diagnostic.status,
      resourceId: diagnostic.resourceId,
      selector: diagnostic.selector,
      checksum: diagnostic.checksum ?? null,
      ...(matches.length === 1 ? { handle: matches[0].handle } : {}),
    });
    unique.set(gap.gapId, gap);
  }
  return {
    gaps: [...unique.values()],
    detectionBasis: "declared-owner-references" as const,
    unassessedLosses: "unknown" as const,
    recovery,
  };
}

export type ContextGapRecoveryInput = {
  enabled: boolean;
  gap: ContextEvidenceGap;
  requestId: string;
  expected: ContextMaintenanceIdentity;
  sourceDigest: string;
  store: TaskSystemStore;
  deps: ContextExpandDeps;
  maxChars: number;
  maxBytes: number;
  maxWallMs: number;
  /** Original owner counters excluding this API's journaled admissions. */
  readBaseOwner(): ContextMaintenanceOwner;
  /** Return the currently admitted handle from its original owner, or null. */
  readCurrentHandle(): ContextHandle | null;
  now?: () => number;
};
export type ContextGapRecoveryResult = {
  state: "skipped" | "unresolved" | "available" | "partial" | "duplicate";
  reason: string;
  gapId: string;
  requestId: string;
  content?: string;
  byteCount: number;
  selector?: string;
  receipt?: TaskContextReadbackReceipt;
  decision?: ContextMaintenanceDecision;
  wireObserved: false;
  controlSignal?: LongConversationControlSignal;
};

function handlePin(handle: ContextHandle) {
  return {
    handleId: handle.handleId,
    owner: handle.owner,
    scope: handle.scope,
    resourceId: handle.resourceId,
    selector: handle.selector,
    checksum: handle.checksum,
    revision: handle.revision,
  };
}

export function createContextGapRecoveryResult(
  gapId: string,
  requestId: string,
  state: ContextGapRecoveryResult["state"],
  reason: string,
  detail: Partial<ContextGapRecoveryResult> = {},
): ContextGapRecoveryResult {
  return {
    state,
    reason,
    gapId,
    requestId,
    byteCount: 0,
    wireObserved: false,
    ...detail,
    ...(state === "unresolved" || state === "partial"
      ? {
          controlSignal: {
            kind: "recovery_gap",
            severity: "warning",
            suggestedAction: "verify",
            message: `Context evidence gap remains unresolved: ${reason}`,
            source: "context-gap-recovery",
            refs: [gapId],
          } satisfies LongConversationControlSignal,
        }
      : {}),
  };
}

export async function recoverContextEvidenceGap(
  input: ContextGapRecoveryInput,
): Promise<ContextGapRecoveryResult> {
  const result = (
    state: ContextGapRecoveryResult["state"],
    reason: string,
    detail: Partial<ContextGapRecoveryResult> = {},
  ): ContextGapRecoveryResult =>
    createContextGapRecoveryResult(input.gap.gapId, input.requestId, state, reason, detail);
  if (!input.enabled) return result("skipped", "policy_off");
  if (!input.gap.handle) return result("unresolved", "handle_unavailable");
  if (input.gap.taskNodeId !== input.expected.credential.taskNodeId)
    return result("unresolved", "task_scope_mismatch");
  if (
    ![input.maxChars, input.maxBytes, input.maxWallMs].every(
      (value) => Number.isSafeInteger(value) && value > 0,
    ) ||
    input.maxBytes > CONTEXT_MAINTENANCE_LIMITS.readbackBytesMax
  )
    return result("unresolved", "readback_limit_invalid");
  const now = input.now ?? Date.now;
  const started = now();
  let decision: ContextMaintenanceDecision | undefined;
  let receipt: TaskContextReadbackReceipt | undefined;
  let readCompletionKnown = true;
  let readByteCount = 0;
  let readContentDigest: string | null = null;
  const currentOwner = () => {
    const owner = structuredClone(input.readBaseOwner());
    try {
      normalizeAutonomySessionScope(input.expected.scope, owner.identity.scope);
    } catch {
      throw new Error("owner_scope_mismatch");
    }
    if (!isDeepStrictEqual(owner.identity, input.expected)) throw new Error("owner_changed");
    if (owner.sourceDigest !== input.sourceDigest) throw new Error("source_changed");
    if (owner.permissionAllowed !== true) throw new Error("permission_unavailable");
    if (owner.resourceAllowed !== true) throw new Error("resource_unavailable");
    if (owner.unsettledEffects !== 0) throw new Error("effect_reconciliation_required");
    if (
      input.deps.requester.workspaceId !== owner.identity.scope.workspaceId ||
      input.deps.requester.sessionKey !== owner.identity.scope.sessionKey
    )
      throw new Error("owner_scope_mismatch");
    return owner;
  };
  const currentHandle = () => {
    const handle = input.readCurrentHandle();
    if (!handle) throw new Error("source_unavailable");
    if (!isDeepStrictEqual(handlePin(handle), handlePin(input.gap.handle!)))
      throw new Error("source_pin_changed");
    return structuredClone(handle);
  };
  try {
    currentOwner();
    currentHandle();
    const admission = input.store.reserveContextReadback(
      input.expected.credential,
      {
        requestId: input.requestId,
        gapId: input.gap.gapId,
        taskRevision: input.expected.taskRevision,
        maxBytes: input.maxBytes,
      },
      (accounting) => {
        const owner = currentOwner();
        currentHandle();
        const add = (value: number | null, used: number) => (value === null ? null : value + used);
        owner.actions.used = add(owner.actions.used, accounting.calls);
        owner.actions.maintenanceUsed = add(owner.actions.maintenanceUsed, accounting.calls);
        owner.readbacks.sameGapUsed = add(owner.readbacks.sameGapUsed, accounting.sameGapCalls);
        owner.readbacks.bytesUsed = add(owner.readbacks.bytesUsed, accounting.bytesUsedOrReserved);
        decision = planContextMaintenance({
          enabled: true,
          expected: input.expected,
          trigger: "recovery",
          readOwner: () => owner,
          now: now(),
          request: {
            actions: 1,
            readbacks: 1,
            readbackBytes: input.maxBytes,
            additionalPromptTokens: 0,
            estimatedCostUsd: 0,
            estimatedWallMs: input.maxWallMs,
            contentDigest: input.gap.gapId,
          },
        });
        return {
          allowed: decision.mode === "maintain",
          ownerRef: owner.ownerRef,
          reason: decision.reason,
        };
      },
    );
    if (!admission.accepted) return result("unresolved", admission.reason, { decision });
    receipt = admission.receipt;
    if (admission.duplicate)
      return result(
        receipt.outcome?.status === "read" ? "duplicate" : "unresolved",
        !receipt.outcome
          ? "readback_outcome_unknown"
          : receipt.outcome.status === "read"
            ? "already_read"
            : "previous_readback_incomplete",
        { receipt },
      );
    const handle = currentHandle();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let expanded: Awaited<ReturnType<typeof expandContextHandle>>;
    try {
      readCompletionKnown = false;
      expanded = await Promise.race([
        expandContextHandle(
          {
            schemaVersion: "ContextExpandRequest/v1",
            handle,
            mode: "excerpt",
            requester: input.deps.requester,
            maxChars: input.maxChars,
            maxBytes: input.maxBytes,
          },
          input.deps,
        ),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error("readback_timeout")), input.maxWallMs);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
    const byteCount =
      expanded.content === undefined ? 0 : Buffer.byteLength(expanded.content, "utf8");
    if (byteCount !== expanded.byteCount || byteCount > input.maxBytes)
      throw new Error("readback_result_invalid");
    readCompletionKnown = true;
    readByteCount = byteCount;
    readContentDigest =
      expanded.content === undefined
        ? null
        : `sha256:${createHash("sha256").update(expanded.content).digest("hex")}`;
    const elapsedMs = now() - started;
    currentOwner();
    currentHandle();
    if (elapsedMs > input.maxWallMs) throw new Error("readback_time_budget_exceeded");
    if (expanded.ok && expanded.freshness.revision !== handle.revision)
      throw new Error("source_version_changed");
    receipt = input.store.settleContextReadback(input.expected.credential, input.requestId, {
      status: expanded.ok ? (expanded.truncated ? "partial" : "read") : "failed",
      byteCount,
      elapsedMs,
      diagnosticCodes: expanded.diagnostics.map((row) => row.code),
      contentDigest: readContentDigest,
    });
    if (!expanded.ok)
      return result("unresolved", expanded.diagnostics[0]?.code ?? "readback_failed", {
        receipt,
        decision,
      });
    return result(
      expanded.truncated ? "partial" : "available",
      expanded.truncated ? "selector_partially_read" : "selector_readback_available",
      {
        content: expanded.content,
        byteCount,
        selector: selectorToText(expanded.resolvedSelector),
        receipt,
        decision,
      },
    );
  } catch (error) {
    const reason =
      error instanceof Error && /^(?:[a-z0-9_-]{1,64}|TASK_[A-Z0-9_]{1,59})$/.test(error.message)
        ? error.message.toLowerCase()
        : "readback_owner_unavailable";
    // A completed read remains charged even if its content is subsequently refused.
    // Unknown or still-running reads keep their original reservation.
    if (receipt && readCompletionKnown) {
      try {
        receipt = input.store.settleContextReadback(input.expected.credential, input.requestId, {
          status: "failed",
          byteCount: readByteCount,
          contentDigest: readContentDigest,
          elapsedMs: Math.max(0, now() - started),
          diagnosticCodes: [reason],
        });
      } catch {
        /* A lost owner keeps the original reservation and outcome unknown. */
      }
    }
    return result("unresolved", reason, { receipt, decision });
  }
}
