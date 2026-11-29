/**
 * Resolves effective context-strategy consumption from verified backend,
 * harness, context-engine, generation, and multimodal facts.
 *
 * Never infers native capabilities from model names, never allows two active
 * compaction owners simultaneously, and never reports wire application or zero
 * cost when wire/usage evidence is missing.
 */
import { createHash } from "node:crypto";
import {
  CONTEXT_BACKEND_APPLICATION_RECEIPT_SCHEMA,
  type SessionContextApplicationReceipt,
  type SessionContextBackendClass,
  type SessionContextBudgetResolution,
  type SessionContextCompactionOwner,
  type SessionContextEngineEffectiveState,
  type SessionContextMultimodalSummary,
  type SessionContextNativeCapabilitySource,
  type SessionContextOperationName,
  type SessionContextOperationPolicy,
  type SessionContextPolicy,
  type SessionEffectivePolicy,
  type SessionPolicyBackend,
  type SessionPolicyFactStatus,
} from "../../../shared/types/session-effective-policy.js";
import type { AgentMessage } from "../agents/runtime/index.js";
import { OPENCLAW_EMBEDDED_CONTEXT_ENGINE_HOST } from "./host-compat.js";
import type { ContextEngineHostCapability } from "./types.js";

const MULTIMODAL_TOKENS_PER_KIND: Record<string, number> = {
  image: 1024,
  audio: 1536,
  video: 2048,
  document: 1536,
};

export type BackendContextPolicyEngineInput = {
  configuredId?: string;
  effectiveId?: string;
  owner?: "core" | "plugin" | "unknown";
  ownsCompaction?: boolean;
  quarantined?: boolean;
  quarantineReason?: string | null;
  fallbackApplied?: boolean;
};

export type BackendContextPolicyInput = {
  runtime: string;
  kind: SessionPolicyBackend["kind"];
  ownsNativeCompaction: boolean | null;
  hostCapabilities?: readonly ContextEngineHostCapability[];
  provider?: string | null;
  model?: string | null;
  observedProvider?: string | null;
  observedModel?: string | null;
  capabilityGeneration?: string | null;
  previousCapabilityGeneration?: string | null;
  generationState?: SessionEffectivePolicy["generation"]["state"];
  explicitNativeCapabilities?: {
    nativeMemory?: boolean;
    nativeContextGating?: boolean;
  };
  nativeCapabilitySource?: SessionContextNativeCapabilitySource;
  contextEngine?: BackendContextPolicyEngineInput;
  workingViewEnabled?: boolean;
  baseContextTokens?: number | null;
  messages?: readonly AgentMessage[];
  projectionStatus?: "projected" | "not-projected" | "skipped";
  wireObserved?: boolean;
  usageObserved?: boolean;
  actualTokens?: number | null;
  actualCostUsd?: number | null;
  policyDisabled?: boolean;
};

function normalizeNullableString(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function normalizePositiveNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function classifyMultimodalBlock(block: unknown): string | null {
  if (!block || typeof block !== "object") {
    return null;
  }
  const record = block as Record<string, unknown>;
  const rawType = typeof record.type === "string" ? record.type.trim().toLowerCase() : "";
  if (rawType === "image" || rawType === "image_url" || rawType === "input_image") {
    return "image";
  }
  if (rawType === "audio" || rawType === "input_audio") {
    return "audio";
  }
  if (rawType === "video" || rawType === "input_video") {
    return "video";
  }
  if (rawType === "document" || rawType === "file" || rawType === "pdf") {
    return "document";
  }
  const mime =
    typeof record.mimeType === "string"
      ? record.mimeType
      : typeof record.mediaType === "string"
        ? record.mediaType
        : typeof record.mime_type === "string"
          ? record.mime_type
          : "";
  const normalizedMime = mime.trim().toLowerCase();
  if (normalizedMime.startsWith("image/")) return "image";
  if (normalizedMime.startsWith("audio/")) return "audio";
  if (normalizedMime.startsWith("video/")) return "video";
  if (normalizedMime === "application/pdf") return "document";
  return null;
}

/** Inspects message content blocks for multimodal payloads without logging body content. */
export function inspectMultimodalMaterials(
  messages?: readonly AgentMessage[],
): SessionContextMultimodalSummary {
  const counts = new Map<string, number>();
  let blockCount = 0;
  let reservedTokens = 0;
  for (const message of messages ?? []) {
    if (!message || typeof message !== "object") continue;
    const record = message as unknown as Record<string, unknown>;
    const blocks: unknown[] = [];
    if (Array.isArray(record.content)) {
      blocks.push(...record.content);
    }
    if (Array.isArray(record.parts)) {
      blocks.push(...record.parts);
    }
    for (const block of blocks) {
      const kind = classifyMultimodalBlock(block);
      if (!kind) continue;
      blockCount += 1;
      counts.set(kind, (counts.get(kind) ?? 0) + 1);
      reservedTokens += MULTIMODAL_TOKENS_PER_KIND[kind] ?? 1024;
    }
  }
  const kinds = [...counts.keys()].toSorted();
  const canonical = kinds.map((kind) => `${kind}:${counts.get(kind)}`).join(",");
  const digest = `sha256:${createHash("sha256").update(canonical || "text-only", "utf8").digest("hex")}`;
  return {
    hasMultimodal: blockCount > 0,
    kinds,
    blockCount,
    reservedTokens,
    budgetRecomputed: blockCount > 0,
    digest,
  };
}

function resolveBackendClass(params: {
  runtime: string;
  kind: SessionPolicyBackend["kind"];
  ownsNativeCompaction: boolean | null;
  hostCapabilities: readonly ContextEngineHostCapability[];
}): SessionContextBackendClass {
  if (params.runtime === "openclaw" || params.kind === "openclaw") {
    return "host-editable";
  }
  if (params.ownsNativeCompaction === true) {
    return "native-compaction";
  }
  if (params.kind === "native" || params.kind === "cli") {
    return params.hostCapabilities.includes("assemble-before-prompt") ? "host-editable" : "opaque";
  }
  return "unknown";
}

function op(
  operation: SessionContextOperationName,
  status: SessionPolicyFactStatus,
  owner: string | null,
  reason: string | null,
): SessionContextOperationPolicy {
  return { operation, status, owner, reason };
}

export function resolveBackendContextPolicy(
  input: BackendContextPolicyInput,
): SessionContextPolicy {
  const runtime = normalizeNullableString(input.runtime) ?? "unknown";
  const provider = normalizeNullableString(input.provider);
  const model = normalizeNullableString(input.model);
  const observedProvider = normalizeNullableString(input.observedProvider);
  const observedModel = normalizeNullableString(input.observedModel);
  const capabilityGeneration = normalizeNullableString(input.capabilityGeneration);
  const previousCapabilityGeneration = normalizeNullableString(input.previousCapabilityGeneration);
  const generationState = input.generationState ?? "unverified";

  const defaultHostCapabilities: readonly ContextEngineHostCapability[] =
    runtime === "openclaw" || input.kind === "openclaw"
      ? OPENCLAW_EMBEDDED_CONTEXT_ENGINE_HOST.capabilities
      : [];
  const supportedHostCapabilities = [
    ...new Set(input.hostCapabilities ?? defaultHostCapabilities),
  ];
  const hostCapSet = new Set<ContextEngineHostCapability>(supportedHostCapabilities);

  const backendClass = resolveBackendClass({
    runtime,
    kind: input.kind,
    ownsNativeCompaction: input.ownsNativeCompaction,
    hostCapabilities: supportedHostCapabilities,
  });

  const quarantined = input.contextEngine?.quarantined === true;
  const configuredEngineId = normalizeNullableString(input.contextEngine?.configuredId) ?? "legacy";
  const effectiveEngineId = quarantined
    ? "legacy"
    : (normalizeNullableString(input.contextEngine?.effectiveId) ?? configuredEngineId);
  const effectiveEngineOwner: SessionContextEngineEffectiveState["owner"] = quarantined
    ? "core"
    : (input.contextEngine?.owner ?? (effectiveEngineId === "legacy" ? "core" : "unknown"));
  const contextEngine: SessionContextEngineEffectiveState = {
    configuredId: configuredEngineId,
    effectiveId: effectiveEngineId,
    owner: effectiveEngineOwner,
    quarantined,
    quarantineReason: quarantined
      ? (normalizeNullableString(input.contextEngine?.quarantineReason) ??
        "context-engine-quarantined")
      : null,
    fallbackApplied: quarantined || input.contextEngine?.fallbackApplied === true,
    permissionExpanded: false,
  };

  // Quarantined plugins lose compaction ownership immediately and never inherit elevated capabilities.
  const engineOwnsCompaction = !quarantined && input.contextEngine?.ownsCompaction === true;

  let compactionOwner: SessionContextCompactionOwner;
  let dualCompactionPrevented = false;
  if (backendClass === "native-compaction" || input.ownsNativeCompaction === true) {
    compactionOwner = "native-backend";
    // Native backend owns compaction; prevent simultaneous host or context-engine compaction.
    dualCompactionPrevented = true;
  } else if (backendClass === "host-editable") {
    if (engineOwnsCompaction) {
      compactionOwner = "context-engine";
      dualCompactionPrevented = true;
    } else {
      compactionOwner = "host";
    }
  } else if (backendClass === "opaque") {
    if (engineOwnsCompaction && hostCapSet.has("compact")) {
      compactionOwner = "context-engine";
      dualCompactionPrevented = true;
    } else if (hostCapSet.has("compact")) {
      compactionOwner = "host";
    } else {
      compactionOwner = "unknown";
    }
  } else {
    compactionOwner = "unknown";
  }

  // Native capability source must come from verified runtime/harness/CLI declarations, never modelId.
  const hasExplicitNative =
    typeof input.explicitNativeCapabilities?.nativeMemory === "boolean" ||
    typeof input.explicitNativeCapabilities?.nativeContextGating === "boolean";
  const nativeCapabilitySource: SessionContextNativeCapabilitySource =
    input.nativeCapabilitySource ??
    (hasExplicitNative
      ? "explicit-declaration"
      : input.ownsNativeCompaction === true
        ? input.kind === "cli"
          ? "registered-cli-backend"
          : "registered-harness"
        : "none");

  const multimodal = inspectMultimodalMaterials(input.messages);
  const recomputeReasons: string[] = [];
  const providerSwitched = Boolean(observedProvider && provider && observedProvider !== provider);
  const modelSwitched = Boolean(observedModel && model && observedModel !== model);
  const generationChanged = Boolean(
    previousCapabilityGeneration &&
      capabilityGeneration &&
      previousCapabilityGeneration !== capabilityGeneration,
  );
  if (providerSwitched) recomputeReasons.push("provider-switched");
  if (modelSwitched) recomputeReasons.push("model-switched");
  if (generationChanged) recomputeReasons.push("capability-generation-changed");
  if (generationState === "stale") recomputeReasons.push("capability-generation-stale");
  if (generationState === "mismatch") recomputeReasons.push("capability-generation-mismatch");
  if (generationState === "missing") recomputeReasons.push("capability-generation-missing");
  if (multimodal.hasMultimodal) recomputeReasons.push("multimodal-material");

  const identityUnverified =
    providerSwitched ||
    modelSwitched ||
    generationState === "stale" ||
    generationState === "mismatch" ||
    generationState === "missing";

  const baseContextTokens = normalizePositiveNumber(input.baseContextTokens);
  const policyRollback = input.policyDisabled === true;
  const effectiveReservedMultimodalTokens = policyRollback ? 0 : multimodal.reservedTokens;
  const effectiveRecomputeReasons = policyRollback ? [] : recomputeReasons;
  const availablePromptTokens =
    baseContextTokens !== null
      ? Math.max(0, baseContextTokens - effectiveReservedMultimodalTokens)
      : null;
  const budget: SessionContextBudgetResolution = {
    baseContextTokens,
    availablePromptTokens,
    reservedMultimodalTokens: effectiveReservedMultimodalTokens,
    recomputed: effectiveRecomputeReasons.length > 0,
    recomputeReasons: effectiveRecomputeReasons,
    status:
      baseContextTokens === null || (!policyRollback && identityUnverified)
        ? "unverified"
        : generationState === "effective"
          ? "effective"
          : "configured",
  };
  const canAssemble = hostCapSet.has("assemble-before-prompt");
  const canBootstrap = hostCapSet.has("bootstrap");
  const canMaintain = hostCapSet.has("maintain");
  const canCompact = hostCapSet.has("compact");

  const operations: SessionContextOperationPolicy[] = [];

  // Working view editing requires host-editable request surface and verified model/generation identity.
  if (policyRollback) {
    operations.push(
      op("working-view", "ignored", runtime, "backend-context-policy-disabled-rollback"),
    );
  } else if (backendClass !== "host-editable") {
    operations.push(
      op(
        "working-view",
        "unsupported",
        runtime,
        backendClass === "native-compaction"
          ? "native-owner-does-not-accept-host-working-view-edits"
          : "opaque-or-unknown-backend-cannot-edit-provider-request",
      ),
    );
  } else if (identityUnverified) {
    operations.push(
      op(
        "working-view",
        "ignored",
        runtime,
        "recompute-required-after-model-or-generation-change",
      ),
    );
  } else if (input.workingViewEnabled === true) {
    operations.push(op("working-view", "effective", runtime, null));
  } else {
    operations.push(op("working-view", "ignored", runtime, "working-view-pilot-disabled"));
  }

  // Message replacement requires assemble-before-prompt and host-editable transport.
  if (backendClass !== "host-editable" || !canAssemble) {
    operations.push(
      op(
        "message-replacement",
        "unsupported",
        runtime,
        !canAssemble
          ? "backend-lacks-assemble-before-prompt-capability"
          : "backend-does-not-support-host-message-replacement",
      ),
    );
  } else if (identityUnverified) {
    operations.push(
      op(
        "message-replacement",
        "ignored",
        runtime,
        "recompute-required-after-model-or-generation-change",
      ),
    );
  } else {
    operations.push(op("message-replacement", "effective", runtime, null));
  }

  // Single compaction owner enforcement.
  if (compactionOwner === "native-backend") {
    operations.push(
      op(
        "host-auto-compaction",
        "ignored",
        runtime,
        "native-backend-owns-compaction-no-dual-owner",
      ),
    );
    operations.push(
      op("native-compaction", "effective", runtime, "native-backend-owns-automatic-compaction"),
    );
    operations.push(
      op(
        "manual-compaction",
        canCompact || input.ownsNativeCompaction === true ? "effective" : "unsupported",
        runtime,
        canCompact || input.ownsNativeCompaction === true
          ? "manual-compaction-routes-through-native-owner"
          : "native-backend-does-not-expose-manual-compaction",
      ),
    );
  } else if (compactionOwner === "context-engine") {
    operations.push(
      op(
        "host-auto-compaction",
        "ignored",
        effectiveEngineId,
        "context-engine-owns-compaction-no-dual-owner",
      ),
    );
    operations.push(
      op(
        "native-compaction",
        "unsupported",
        runtime,
        "backend-does-not-own-native-compaction",
      ),
    );
    operations.push(
      op(
        "manual-compaction",
        canCompact ? "effective" : "unsupported",
        effectiveEngineId,
        canCompact ? null : "host-lacks-compact-capability",
      ),
    );
  } else if (compactionOwner === "host") {
    operations.push(
      op(
        "host-auto-compaction",
        identityUnverified ? "unverified" : "effective",
        runtime,
        identityUnverified ? "recompute-required-after-model-or-generation-change" : null,
      ),
    );
    operations.push(
      op(
        "native-compaction",
        "unsupported",
        runtime,
        "backend-does-not-own-native-compaction",
      ),
    );
    operations.push(
      op(
        "manual-compaction",
        canCompact ? "effective" : "unsupported",
        runtime,
        canCompact ? null : "host-lacks-compact-capability",
      ),
    );
  } else {
    operations.push(
      op(
        "host-auto-compaction",
        "unverified",
        runtime,
        "backend-compaction-ownership-unknown",
      ),
    );
    operations.push(
      op(
        "native-compaction",
        "unverified",
        runtime,
        "backend-compaction-ownership-unknown",
      ),
    );
    operations.push(
      op(
        "manual-compaction",
        "unverified",
        runtime,
        "backend-compaction-ownership-unknown",
      ),
    );
  }

  // Native memory / context gating are NEVER inferred from model name.
  operations.push(
    op(
      "native-memory",
      input.explicitNativeCapabilities?.nativeMemory === true ? "effective" : "unsupported",
      input.explicitNativeCapabilities?.nativeMemory === true ? runtime : null,
      input.explicitNativeCapabilities?.nativeMemory === true
        ? "explicit-native-memory-capability-declared"
        : "native-capability-not-declared-never-inferred-from-model-name",
    ),
  );
  operations.push(
    op(
      "native-context-gating",
      input.explicitNativeCapabilities?.nativeContextGating === true ? "effective" : "unsupported",
      input.explicitNativeCapabilities?.nativeContextGating === true ? runtime : null,
      input.explicitNativeCapabilities?.nativeContextGating === true
        ? "explicit-native-context-gating-capability-declared"
        : "native-capability-not-declared-never-inferred-from-model-name",
    ),
  );

  // Multimodal payload protection.
  if (multimodal.hasMultimodal) {
    operations.push(
      op(
        "multimodal-text-compaction",
        "unsupported",
        runtime,
        "multimodal-attachments-preserve-binary-blocks",
      ),
    );
  } else {
    operations.push(
      op(
        "multimodal-text-compaction",
        "ignored",
        runtime,
        "no-multimodal-attachments-in-turn",
      ),
    );
  }

  // Context engine lifecycle hooks consume only capabilities declared by the host/harness.
  operations.push(
    op(
      "context-engine-bootstrap",
      canBootstrap ? "effective" : "unsupported",
      effectiveEngineId,
      canBootstrap ? null : "host-lacks-bootstrap-capability",
    ),
  );
  operations.push(
    op(
      "context-engine-assemble",
      canAssemble ? "effective" : "unsupported",
      effectiveEngineId,
      canAssemble ? null : "host-lacks-assemble-before-prompt-capability",
    ),
  );
  operations.push(
    op(
      "context-engine-maintain",
      canMaintain
        ? compactionOwner === "native-backend"
          ? "ignored"
          : "effective"
        : "unsupported",
      effectiveEngineId,
      !canMaintain
        ? "host-lacks-maintain-capability"
        : compactionOwner === "native-backend"
          ? "native-backend-owns-compaction-maintenance-deferred"
          : null,
    ),
  );

  // Honest wire & usage observation (missing wire/usage never reports applied or zero cost).
  const projectionStatus = input.projectionStatus ?? "not-projected";
  const wireStatus: SessionContextApplicationReceipt["wireStatus"] =
    backendClass === "opaque" || backendClass === "unknown"
      ? "unsupported"
      : input.wireObserved === true
        ? "observed"
        : "missing";
  const appliedOnWire: boolean | null =
    wireStatus === "observed" ? projectionStatus === "projected" : null;

  const validTokens =
    input.usageObserved === true ? normalizePositiveNumber(input.actualTokens) : null;
  const usageStatus: SessionContextApplicationReceipt["usageStatus"] =
    validTokens !== null ? "observed" : "unknown";
  const costUsd =
    usageStatus === "observed" ? normalizePositiveNumber(input.actualCostUsd) : null;

  operations.push(
    op(
      "wire-observation",
      wireStatus === "observed"
        ? "effective"
        : wireStatus === "unsupported"
          ? "unsupported"
          : "unverified",
      runtime,
      wireStatus === "observed"
        ? null
        : wireStatus === "unsupported"
          ? "backend-does-not-expose-wire-payload"
          : "wire-receipt-missing-cannot-claim-applied",
    ),
  );
  operations.push(
    op(
      "usage-observation",
      usageStatus === "observed" ? "effective" : "unverified",
      runtime,
      usageStatus === "observed"
        ? null
        : "usage-missing-or-unsettled-cannot-claim-zero-cost",
    ),
  );

  const ignoredOperations = operations.filter((entry) => entry.status === "ignored");
  const unsupportedOperations = operations.filter((entry) => entry.status === "unsupported");

  const receipt: SessionContextApplicationReceipt = {
    schemaVersion: CONTEXT_BACKEND_APPLICATION_RECEIPT_SCHEMA,
    backend: runtime,
    backendClass,
    provider,
    model,
    capabilityGeneration,
    generationState,
    compactionOwner,
    dualCompactionPrevented,
    nativeCapabilitySource,
    contextEngine,
    multimodal,
    budget,
    projectionStatus,
    wireStatus,
    usageStatus,
    appliedOnWire,
    tokens: validTokens,
    costUsd,
    ignoredOperations,
    unsupportedOperations,
    policyRollback,
  };

  return {
    backendClass,
    compactionOwner,
    dualCompactionPrevented,
    nativeCapabilitySource,
    supportedHostCapabilities,
    modelIdentity: {
      provider,
      model,
      capabilityGeneration,
      generationState,
    },
    multimodal,
    budget,
    contextEngine,
    operations,
    receipt,
  };
}
