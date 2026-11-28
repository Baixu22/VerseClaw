import { isDeepStrictEqual } from "node:util";
import type { TaskId } from "../../../shared/types/identity-scope.js";
import { normalizeAutonomySessionScope } from "../../../shared/types/identity-scope.js";
import {
  CONTEXT_FOLDING_LIMITS,
  createContextHandle,
  selectorToText,
} from "../../../shared/types/context-folding.js";
import type { BlockStore } from "./block-store.js";
import {
  CONTEXT_UPDATE_LIMITS,
  assertContextUpdateAuthorityUnchanged,
  normalizeContextUpdateRequest,
  readContextUpdateAuthority,
  verifyContextUpdateArchive,
  type ContextUpdateAuthority,
  type ContextUpdateExecution,
  type ContextUpdatePin,
  type ContextUpdateView,
} from "./context-update.js";
import {
  prepareContextArchive,
  verifyContextArchiveHandle,
} from "./registry/context-item-registry.js";
import { contextFoldingHash } from "./context-folding/expand.js";
import {
  createContextEvidenceGap,
  createContextGapRecoveryResult,
  recoverContextEvidenceGap,
  type ContextEvidenceGap,
  type ContextGapRecoveryInput,
  type ContextGapRecoveryResult,
} from "./context-gap-recovery.js";

type ViewReference = Pick<ContextUpdateView, "revision" | "digest">;
export type ContextWorkingViewEvidenceGap = ContextEvidenceGap & {
  workingView: ViewReference;
  sourcePin: ContextUpdatePin;
};

function normalizePin(view: ViewReference, pin: ContextUpdatePin): ContextUpdatePin {
  const request = normalizeContextUpdateRequest({
    operationId: "context-gap-readback",
    operation: "keep_exact",
    baseRevision: view.revision,
    baseDigest: view.digest,
    pins: [pin],
  });
  if (request.operation !== "keep_exact") throw new Error("working_view_pin_invalid");
  return request.pins[0]!;
}

function gapForPin(
  taskNodeId: TaskId,
  workingView: ViewReference,
  sourcePin: ContextUpdatePin,
  reason: string,
): ContextWorkingViewEvidenceGap {
  const selector = selectorToText({
    kind: "chars",
    offset: sourcePin.offset,
    length: sourcePin.length,
  });
  return {
    ...createContextEvidenceGap({
      taskNodeId,
      reason,
      resourceId: sourcePin.itemId,
      selector,
      checksum: sourcePin.digest,
      sourceRevision: sourcePin.revision,
    }),
    workingView: structuredClone(workingView),
    sourcePin: structuredClone(sourcePin),
  };
}

/** Required pins come from the current Task/checkpoint owner, not inferred text. */
export function detectContextWorkingViewEvidenceGaps(
  taskNodeId: TaskId,
  view: ContextUpdateView,
  requiredPins: readonly ContextUpdatePin[],
) {
  if (requiredPins.length > CONTEXT_UPDATE_LIMITS.pins)
    throw new Error("working_view_required_pins_exceeded");
  const unique = new Map<string, ContextWorkingViewEvidenceGap>();
  const reference = { revision: view.revision, digest: view.digest };
  for (const required of requiredPins) {
    const pin = normalizePin(reference, required);
    const rows = view.projection.items.filter((row) => row.pin.itemId === pin.itemId);
    const row = rows.length === 1 ? rows[0] : undefined;
    if (row && isDeepStrictEqual(row.pin, pin) && row.mode === "verbatim") continue;
    const reason =
      rows.length > 1
        ? "working_view_source_ambiguous"
        : !row
          ? "working_view_source_missing"
          : !isDeepStrictEqual(row.pin, pin)
            ? "working_view_pin_changed"
            : "source_selector_not_verbatim";
    const gap = gapForPin(taskNodeId, reference, pin, reason);
    unique.set(gap.gapId, gap);
  }
  return {
    gaps: [...unique.values()],
    detectionBasis: "declared-working-view-pins" as const,
    unassessedLosses: "unknown" as const,
  };
}

export type ContextWorkingViewRecoveryInput = Omit<
  ContextGapRecoveryInput,
  "gap" | "readCurrentHandle"
> & {
  gap: ContextWorkingViewEvidenceGap;
  contextStore: Pick<BlockStore, "readContextUpdateView">;
  execution: ContextUpdateExecution;
};
export type ContextWorkingViewRecoveryResult = ContextGapRecoveryResult & {
  workingView: ViewReference;
  sourcePin: ContextUpdatePin;
  projectionApplied: false;
};

function recoveryReason(error: unknown): string {
  return error instanceof Error && /^[a-z0-9_-]{1,64}$/.test(error.message)
    ? error.message
    : "working_view_owner_unavailable";
}

/** Call inside C03's original transcript-owner lock when the session is persisted. */
export async function recoverContextWorkingViewEvidenceGap(
  input: ContextWorkingViewRecoveryInput,
): Promise<ContextWorkingViewRecoveryResult> {
  const reference = structuredClone(input.gap.workingView);
  const pin = structuredClone(input.gap.sourcePin);
  const bound = (result: ContextGapRecoveryResult): ContextWorkingViewRecoveryResult => ({
    ...result,
    workingView: structuredClone(reference),
    sourcePin: structuredClone(pin),
    projectionApplied: false,
  });
  const failure = (error: unknown, detail: Partial<ContextGapRecoveryResult> = {}) =>
    bound(
      createContextGapRecoveryResult(
        input.gap.gapId,
        input.requestId,
        "unresolved",
        recoveryReason(error),
        detail,
      ),
    );
  if (!input.enabled)
    return bound(
      createContextGapRecoveryResult(input.gap.gapId, input.requestId, "skipped", "policy_off"),
    );
  try {
    normalizePin(reference, pin);
    const expected = structuredClone(input.expected);
    const canonical = gapForPin(expected.credential.taskNodeId, reference, pin, input.gap.reason);
    if (
      !isDeepStrictEqual(
        [
          input.gap.gapId,
          input.gap.taskNodeId,
          input.gap.resourceId,
          input.gap.selector,
          input.gap.checksum,
          input.gap.sourceRevision,
        ],
        [
          canonical.gapId,
          canonical.taskNodeId,
          canonical.resourceId,
          canonical.selector,
          canonical.checksum,
          canonical.sourceRevision,
        ],
      )
    )
      throw new Error("working_view_gap_invalid");
    const execution: ContextUpdateExecution = {
      ...input.execution,
      scope: structuredClone(input.execution.scope),
      credential: structuredClone(input.execution.credential),
      effectiveFromModelCall: structuredClone(input.execution.effectiveFromModelCall),
    };
    normalizeAutonomySessionScope(expected.scope, execution.scope);
    if (
      !isDeepStrictEqual(expected.credential, execution.credential) ||
      expected.taskRevision !== execution.taskRevision
    )
      throw new Error("working_view_execution_changed");
    const deps = { ...input.deps, requester: structuredClone(input.deps.requester) };
    if (
      deps.requester.workspaceId !== execution.scope.workspaceId ||
      deps.requester.sessionKey !== execution.scope.sessionKey ||
      deps.requester.sessionId !== execution.sessionId
    )
      throw new Error("working_view_scope_mismatch");
    let originalAuthority: ContextUpdateAuthority | undefined;
    const currentSource = () => {
      const authority = readContextUpdateAuthority(execution, [pin]);
      if (originalAuthority) assertContextUpdateAuthorityUnchanged(originalAuthority, authority);
      else originalAuthority = authority;
      const view = input.contextStore.readContextUpdateView(execution);
      if (view.revision !== reference.revision || view.digest !== reference.digest)
        throw new Error("working_view_changed");
      const rows = view.projection.items.filter((row) => row.pin.itemId === pin.itemId);
      if (rows.length > 1) throw new Error("working_view_source_ambiguous");
      const source = authority.sources[0]!;
      if (rows[0] && !isDeepStrictEqual(rows[0].item, source.item))
        throw new Error("working_view_source_changed");
      return { source, row: rows[0] };
    };
    const initial = currentSource();
    const archive =
      initial.row && isDeepStrictEqual(initial.row.pin, pin)
        ? initial.row.archiveHandle
        : undefined;
    const revision = archive ? `archive:${archive.createdAt ?? archive.checksum}` : pin.revision;
    const handle = createContextHandle(
      {
        owner: archive ? "context-archive" : "transcript",
        scope: deps.requester,
        resourceId: archive?.uri ?? pin.itemId,
        selector: archive
          ? { kind: "full" }
          : { kind: "chars", offset: pin.offset, length: pin.length },
        ...(archive
          ? { checksum: archive.checksum, estimatedChars: pin.length }
          : { content: initial.source.content.slice(pin.offset, pin.offset + pin.length) }),
        revision,
        allowedExpansion: {
          modes: ["excerpt"],
          maxChars: Math.min(input.maxChars, CONTEXT_FOLDING_LIMITS.expandMaxChars),
          maxBytes: Math.min(input.maxBytes, CONTEXT_FOLDING_LIMITS.expandMaxBytes),
        },
      },
      { hash: contextFoldingHash },
    );
    const verifier = execution.archive?.verify ?? deps.verifyArchive ?? verifyContextArchiveHandle;
    const result = await recoverContextEvidenceGap({
      ...input,
      expected,
      gap: { ...canonical, handle },
      deps: {
        ...deps,
        readTranscript: (resourceId) => {
          if (resourceId !== pin.itemId) return null;
          const { source } = currentSource();
          return {
            content: source.content,
            revision: source.revision,
            sourceSessionId: execution.sessionId,
          };
        },
        ...(archive
          ? {
              // verifyArchive checks the full payload and pin before this projection.
              selectArchiveContent: (verified) => (verified.payload as { content: string }).content,
              verifyArchive: async (incoming) => {
                if (incoming.uri !== archive.uri || incoming.checksum !== archive.checksum)
                  throw new Error("working_view_archive_changed");
                const { source } = currentSource();
                const verified = await verifier(archive);
                if (verified.ok)
                  await verifyContextUpdateArchive(archive, source, pin, {
                    ...execution,
                    archive: {
                      prepare: execution.archive?.prepare ?? prepareContextArchive,
                      verify: async () => verified,
                    },
                  });
                // The recovery owner rechecks authority after expansion has recorded
                // the completed read, so a concurrent revocation still charges bytes.
                return verified;
              },
            }
          : {}),
      },
      readCurrentHandle: () => {
        currentSource();
        return handle;
      },
    });
    if (["available", "partial", "duplicate"].includes(result.state)) {
      try {
        currentSource();
      } catch (error) {
        return failure(error, {
          receipt: result.receipt,
          decision: result.decision,
          byteCount: result.byteCount,
        });
      }
    }
    return bound(result);
  } catch (error) {
    return failure(error);
  }
}
