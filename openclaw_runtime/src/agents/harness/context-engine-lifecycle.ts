/**
 * Manages context-engine lifecycle hooks for native agent harnesses.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { isDeepStrictEqual } from "node:util";
import type { SessionContextApplicationReceipt } from "../../../../shared/types/session-effective-policy.js";
import type { MemoryCitationsMode } from "../../config/types.memory.js";
import {
  inspectMultimodalMaterials,
  resolveBackendContextPolicy,
} from "../../context-engine/backend-capability-policy.js";
import { collectCompassContext } from "../../context-engine/compass-context.js";
import {
  contextMessageReplacementText,
  reopenContextCandidateCollection,
} from "../../context-engine/context-candidate.js";
import {
  collectContextOrchestratorCandidate,
  endContextOrchestratorTurn,
  finalizeContextOrchestratorTurn,
} from "../../context-engine/context-orchestrator.js";
import { isContextEnhancementKillSwitchEngaged } from "../../context-engine/enhancement-kill-switch.js";
import { inspectContextEngineEffectiveState } from "../../context-engine/registry.js";
import {
  beginTurnInjectionBudget,
  endTurnInjectionBudget,
} from "../../context-engine/turn-injection-budget.js";
import type {
  AssembleResult,
  ContextEngine,
  ContextEngineHostCapability,
  ContextEngineProjectContextFile,
  ContextEngineRuntimeContext,
  ContextEngineSkillMetadata,
  ContextEngineToolMetadata,
} from "../../context-engine/types.js";
import { runContextEngineMaintenance } from "../embedded-agent-runner/context-engine-maintenance.js";
import {
  buildAfterTurnRuntimeContext,
  buildAfterTurnRuntimeContextFromUsage,
} from "../embedded-agent-runner/run/attempt.prompt-helpers.js";
import { stripRuntimeContextCustomMessages } from "../internal-runtime-context.js";
import type { AgentMessage } from "../runtime/index.js";
import type { SessionWriteLockAcquireTimeoutConfig } from "../session-write-lock.js";
import { getRegisteredAgentHarness } from "./registry.js";
import type { AgentHarnessAttemptParams, AgentHarnessAttemptResult } from "./types.js";

export type HarnessContextEngine = ContextEngine;

type NativeContextProjectionKey = {
  provider: string | null;
  modelId: string | null;
  capabilityGeneration: string | null;
  multimodalDigest: string;
};

// Carry the existing turn owner across the SDK call without changing plugin
// engine identity or making embedded assembly pay a second time.
type NativeContextBudgetAttempt = {
  turnId: string;
  cfg: AgentHarnessAttemptParams["config"];
  provider: string | null;
  modelId: string | null;
  capabilityGeneration: string | null;
  previous?: {
    key: NativeContextProjectionKey;
    original: AgentMessage[];
    assembled: AssembleResult;
    admitted: AssembleResult;
  };
};
type NativeContextBudgetScope = {
  turnId: string;
  cfg: AgentHarnessAttemptParams["config"];
  backendId: string;
  ownsNativeCompaction: boolean;
  hostCapabilities: readonly ContextEngineHostCapability[];
  provider: string | null;
  modelId: string | null;
  capabilityGeneration: string | null;
  admit: (
    original: AgentMessage[],
    assembled: AssembleResult,
    key?: NativeContextProjectionKey,
  ) => AssembleResult;
};
// Source hosts and built plugin SDKs can load distinct module instances. Share
// the scope, but route admission back to the attempt's original ledger owner.
const nativeContextBudgetKey = Symbol.for("openclaw.nativeContextBudget.v1");
const nativeContextBudgetGlobal = globalThis as typeof globalThis & {
  [nativeContextBudgetKey]?: AsyncLocalStorage<NativeContextBudgetScope>;
};
const nativeContextBudget = (nativeContextBudgetGlobal[nativeContextBudgetKey] ??=
  new AsyncLocalStorage<NativeContextBudgetScope>());

const harnessApplicationReceiptByTurn = new Map<string, SessionContextApplicationReceipt>();
let lastHarnessApplicationReceipt: SessionContextApplicationReceipt | null = null;

function recordHarnessApplicationReceipt(
  turnId: string | undefined,
  receipt: SessionContextApplicationReceipt,
): void {
  lastHarnessApplicationReceipt = receipt;
  if (turnId) {
    harnessApplicationReceiptByTurn.set(turnId, receipt);
  }
}

export function getHarnessContextApplicationReceipt(
  turnId: string,
): SessionContextApplicationReceipt | undefined {
  const receipt = harnessApplicationReceiptByTurn.get(turnId);
  return receipt ? structuredClone(receipt) : undefined;
}

export function getLastHarnessContextApplicationReceipt(): SessionContextApplicationReceipt | null {
  return lastHarnessApplicationReceipt ? structuredClone(lastHarnessApplicationReceipt) : null;
}

export function resetHarnessContextApplicationReceiptsForTests(): void {
  harnessApplicationReceiptByTurn.clear();
  lastHarnessApplicationReceipt = null;
}

export async function runWithHarnessContextBudget(
  params: AgentHarnessAttemptParams,
  native: boolean,
  run: (prepared: AgentHarnessAttemptParams) => Promise<AgentHarnessAttemptResult>,
): Promise<AgentHarnessAttemptResult> {
  // A native tool can start an embedded child run. Its own assembly hooks must
  // not inherit the parent's native budget or charge the child twice.
  if (!native) return nativeContextBudget.exit(() => run(params));
  const turnId = `harness:${params.sessionKey ?? params.sessionId}:${params.runId}:${params.attemptIndex ?? 0}`;
  beginTurnInjectionBudget({
    turnId,
    killed: isContextEnhancementKillSwitchEngaged(params.config),
  });
  try {
    // Knowledge has higher declared precedence than engine additions. Keep its
    // charge alive until the native attempt (including startup retries) ends.
    if (params.compassContext) collectCompassContext(turnId, params.compassContext, params.config);
    const compassPrompt = finalizeContextOrchestratorTurn({
      turnId,
      messages: [],
      cfg: params.config,
      seal: false,
    }).projection.systemPromptAddition;
    const backendId = params.agentHarnessId?.trim() || "native";
    const registeredHarness = getRegisteredAgentHarness(backendId)?.harness;
    const ownsNativeCompaction = registeredHarness
      ? typeof registeredHarness.compact === "function"
      : false;
    const hostCapabilities = registeredHarness?.contextEngineHostCapabilities ?? [];
    const capabilityGeneration =
      typeof (params as { capabilityGeneration?: unknown }).capabilityGeneration === "string"
        ? ((params as { capabilityGeneration?: string }).capabilityGeneration ?? null)
        : null;
    const attempt: NativeContextBudgetAttempt = {
      turnId,
      cfg: params.config,
      provider: params.provider ?? null,
      modelId: params.modelId ?? null,
      capabilityGeneration,
    };
    return await nativeContextBudget.run(
      {
        turnId,
        cfg: params.config,
        backendId,
        ownsNativeCompaction,
        hostCapabilities,
        provider: params.provider ?? null,
        modelId: params.modelId ?? null,
        capabilityGeneration,
        admit: (original, assembled, key) => admitNativeAssembly(attempt, original, assembled, key),
      },
      () =>
        run({
          ...params,
          compassContext: undefined,
          extraSystemPrompt:
            [params.extraSystemPrompt, compassPrompt].filter(Boolean).join("\n\n") || undefined,
        }),
    );
  } finally {
    endContextOrchestratorTurn(turnId);
    endTurnInjectionBudget(turnId);
  }
}

function admitNativeAssembly(
  scope: NativeContextBudgetAttempt,
  original: AgentMessage[],
  assembled: AssembleResult,
  key?: NativeContextProjectionKey,
): AssembleResult {
  const normalizedKey: NativeContextProjectionKey = key ?? {
    provider: scope.provider,
    modelId: scope.modelId,
    capabilityGeneration: scope.capabilityGeneration,
    multimodalDigest: inspectMultimodalMaterials(original).digest,
  };
  const previous = scope.previous;
  // A native startup retry may request the same projection again. Reuse only when
  // model, capability generation, multimodal digest, and input/output are identical;
  // model/generation/multimodal changes must recompute budget and available ops.
  if (
    previous &&
    isDeepStrictEqual(previous.key, normalizedKey) &&
    isDeepStrictEqual(previous.original, original) &&
    isDeepStrictEqual(previous.assembled, assembled)
  ) {
    return structuredClone(previous.admitted);
  }
  reopenContextCandidateCollection(scope.turnId);
  const text = contextMessageReplacementText(original, assembled.messages);
  for (const candidate of [
    ...(text
      ? [
          {
            sourceId: "cvk-messages",
            target: "message_replacement" as const,
            text,
            messageReplacement: { original, replacement: assembled.messages },
          },
        ]
      : []),
    ...(assembled.systemPromptAddition?.trim()
      ? [
          {
            sourceId: "cvk",
            target: "system_prompt" as const,
            text: assembled.systemPromptAddition.trim(),
          },
        ]
      : []),
  ]) {
    collectContextOrchestratorCandidate(scope.turnId, {
      ...candidate,
      channel: "cvk_addition",
      authorityObjectId: candidate.sourceId,
      authorityVersion: "1",
    });
  }
  const { projection } = finalizeContextOrchestratorTurn({
    turnId: scope.turnId,
    messages: original,
    cfg: scope.cfg,
    seal: false,
  });
  const messages = text
    ? (projection.messageReplacement?.replacement ?? original)
    : assembled.messages;
  const admitted = {
    ...assembled,
    messages,
    systemPromptAddition: projection.systemPromptAddition,
    // An engine fingerprint describes its full assembly. A budget-reduced
    // projection must not establish/reuse that thread-bootstrap identity.
    contextProjection: projection.lineage.some((entry) => entry.reason !== "applied")
      ? undefined
      : assembled.contextProjection,
  };
  scope.previous = structuredClone({ key: normalizedKey, original, assembled, admitted });
  return admitted;
}

/**
 * Run optional bootstrap + bootstrap maintenance for a harness-owned context engine.
 */
export async function bootstrapHarnessContextEngine(params: {
  hadSessionFile: boolean;
  contextEngine?: HarnessContextEngine;
  sessionId: string;
  sessionKey?: string;
  sessionFile: string;
  sessionManager?: unknown;
  runtimeContext?: ContextEngineRuntimeContext;
  runMaintenance?: typeof runHarnessContextEngineMaintenance;
  config?: SessionWriteLockAcquireTimeoutConfig;
  warn: (message: string) => void;
}): Promise<void> {
  if (
    !params.hadSessionFile ||
    !(params.contextEngine?.bootstrap || params.contextEngine?.maintain)
  ) {
    return;
  }
  try {
    if (typeof params.contextEngine?.bootstrap === "function") {
      await params.contextEngine.bootstrap({
        sessionId: params.sessionId,
        sessionKey: params.sessionKey,
        sessionFile: params.sessionFile,
      });
    }
    await (params.runMaintenance ?? runHarnessContextEngineMaintenance)({
      contextEngine: params.contextEngine,
      sessionId: params.sessionId,
      sessionKey: params.sessionKey,
      sessionFile: params.sessionFile,
      reason: "bootstrap",
      sessionManager: params.sessionManager,
      runtimeContext: params.runtimeContext,
      config: params.config,
    });
  } catch (bootstrapErr) {
    params.warn(`context engine bootstrap failed: ${String(bootstrapErr)}`);
  }
}

/**
 * Assemble model context through the active harness-owned context engine.
 */
export async function assembleHarnessContextEngine(params: {
  contextEngine?: HarnessContextEngine;
  sessionId: string;
  sessionKey?: string;
  messages: AgentMessage[];
  tokenBudget?: number;
  availableTools?: Set<string>;
  activeTools?: ContextEngineToolMetadata[];
  projectContextFiles?: ContextEngineProjectContextFile[];
  skillsMetadata?: ContextEngineSkillMetadata[];
  citationsMode?: MemoryCitationsMode;
  modelId: string;
  prompt?: string;
  provider?: string;
  capabilityGeneration?: string | null;
  previousCapabilityGeneration?: string | null;
  wireObserved?: boolean;
  usageObserved?: boolean;
  actualTokens?: number | null;
  actualCostUsd?: number | null;
  policyDisabled?: boolean;
}) {
  if (!params.contextEngine) {
    return undefined;
  }
  const messages = stripRuntimeContextCustomMessages(params.messages);
  const scope = nativeContextBudget.getStore();
  const multimodal = inspectMultimodalMaterials(messages);
  const policyDisabled = params.policyDisabled === true;
  const effectiveTokenBudget =
    policyDisabled
      ? params.tokenBudget
      : typeof params.tokenBudget === "number" && Number.isFinite(params.tokenBudget)
      ? Math.max(0, params.tokenBudget - multimodal.reservedTokens)
      : params.tokenBudget;
  const effectiveProvider = params.provider ?? scope?.provider ?? null;
  const effectiveCapabilityGeneration =
    params.capabilityGeneration !== undefined
      ? params.capabilityGeneration
      : (scope?.capabilityGeneration ?? null);
  if (scope && isContextEnhancementKillSwitchEngaged(scope.cfg)) {
    const engineState = inspectContextEngineEffectiveState(params.contextEngine);
    const policy = resolveBackendContextPolicy({
      runtime: scope.backendId,
      kind: scope.backendId === "openclaw" ? "openclaw" : "native",
      ownsNativeCompaction: scope.ownsNativeCompaction,
      hostCapabilities: scope.hostCapabilities,
      provider: effectiveProvider,
      model: params.modelId,
      observedProvider: scope.provider,
      observedModel: scope.modelId,
      capabilityGeneration: effectiveCapabilityGeneration,
      previousCapabilityGeneration: params.previousCapabilityGeneration ?? null,
      generationState: effectiveCapabilityGeneration ? "effective" : "unverified",
      contextEngine: engineState,
      baseContextTokens: params.tokenBudget ?? null,
      messages,
      projectionStatus: "skipped",
      wireObserved: params.wireObserved === true,
      usageObserved: params.usageObserved === true,
      actualTokens: params.actualTokens ?? null,
      actualCostUsd: params.actualCostUsd ?? null,
      policyDisabled: params.policyDisabled === true,
    });
    recordHarnessApplicationReceipt(scope.turnId, policy.receipt);
    return { messages, estimatedTokens: 0 };
  }
  const result = await params.contextEngine.assemble({
    sessionId: params.sessionId,
    sessionKey: params.sessionKey,
    messages: scope ? structuredClone(messages) : messages,
    tokenBudget: effectiveTokenBudget,
    ...(params.availableTools ? { availableTools: params.availableTools } : {}),
    ...(params.activeTools ? { activeTools: params.activeTools } : {}),
    ...(params.projectContextFiles ? { projectContextFiles: params.projectContextFiles } : {}),
    ...(params.skillsMetadata ? { skillsMetadata: params.skillsMetadata } : {}),
    ...(params.citationsMode ? { citationsMode: params.citationsMode } : {}),
    model: params.modelId,
    ...(params.prompt !== undefined ? { prompt: params.prompt } : {}),
  });
  const assembled = ensureAssembleResultShape(result, params.contextEngine.info.id);
  const admitted = scope
    ? scope.admit(messages, assembled, {
        provider: effectiveProvider,
        modelId: params.modelId,
        capabilityGeneration: effectiveCapabilityGeneration,
        multimodalDigest: multimodal.digest,
      })
    : assembled;
  const engineState = inspectContextEngineEffectiveState(params.contextEngine);
  const projected =
    Boolean(admitted.systemPromptAddition?.trim()) ||
    !isDeepStrictEqual(messages, admitted.messages);
  const policy = resolveBackendContextPolicy({
    runtime: scope?.backendId ?? "openclaw",
    kind: scope && scope.backendId !== "openclaw" ? "native" : "openclaw",
    ownsNativeCompaction: scope ? scope.ownsNativeCompaction : false,
    hostCapabilities: scope?.hostCapabilities,
    provider: effectiveProvider,
    model: params.modelId,
    observedProvider: scope?.provider ?? effectiveProvider,
    observedModel: scope?.modelId ?? params.modelId,
    capabilityGeneration: effectiveCapabilityGeneration,
    previousCapabilityGeneration: params.previousCapabilityGeneration ?? null,
    generationState: effectiveCapabilityGeneration ? "effective" : "unverified",
    contextEngine: engineState,
    baseContextTokens: params.tokenBudget ?? null,
    messages,
    projectionStatus: projected ? "projected" : "not-projected",
    wireObserved: params.wireObserved === true,
    usageObserved: params.usageObserved === true,
    actualTokens: params.actualTokens ?? null,
    actualCostUsd: params.actualCostUsd ?? null,
    policyDisabled: params.policyDisabled === true,
  });
  recordHarnessApplicationReceipt(scope?.turnId, policy.receipt);
  return admitted;
}

/**
 * Validate that a context engine's assemble() return value matches the
 * AssembleResult contract before the runner consumes it. Engines that omit
 * `messages` or return a non-array previously crashed the runner downstream
 * when prompt assembly tried to read `activeSession.messages.length` (#75541).
 *
 * Throws a descriptive error so the runner's existing assemble try/catch can
 * log the offending engine id and fall back to the unmodified pipeline
 * messages instead of poisoning session state.
 */
function ensureAssembleResultShape(result: unknown, engineId: string): AssembleResult {
  if (!result || typeof result !== "object") {
    throw new Error(
      `context engine "${engineId}" assemble() returned an invalid result: expected an object with a "messages" array (got ${describeAssembleResultType(result)})`,
    );
  }
  const candidate = result as { messages?: unknown };
  if (!Array.isArray(candidate.messages)) {
    throw new Error(
      `context engine "${engineId}" assemble() returned an invalid result: expected an object with a "messages" array (got messages of type ${describeAssembleResultType(candidate.messages)})`,
    );
  }
  return result as AssembleResult;
}

function describeAssembleResultType(value: unknown): string {
  if (value === null) {
    return "null";
  }
  if (Array.isArray(value)) {
    return "array";
  }
  return typeof value;
}

/**
 * Finalize a completed harness turn via afterTurn or ingest fallbacks.
 */
export async function finalizeHarnessContextEngineTurn(params: {
  contextEngine?: HarnessContextEngine;
  promptError: boolean;
  aborted: boolean;
  yieldAborted: boolean;
  sessionIdUsed: string;
  sessionKey?: string;
  sessionFile: string;
  messagesSnapshot: AgentMessage[];
  prePromptMessageCount: number;
  tokenBudget?: number;
  runtimeContext?: ContextEngineRuntimeContext;
  runMaintenance?: typeof runHarnessContextEngineMaintenance;
  sessionManager?: unknown;
  config?: SessionWriteLockAcquireTimeoutConfig;
  warn: (message: string) => void;
  /** True when this turn belongs to a heartbeat run. */
  isHeartbeat?: boolean;
}) {
  if (!params.contextEngine) {
    return { postTurnFinalizationSucceeded: true };
  }

  const conversationSnapshot = buildContextEngineConversationSnapshot({
    messagesSnapshot: params.messagesSnapshot,
    prePromptMessageCount: params.prePromptMessageCount,
  });
  let postTurnFinalizationSucceeded = true;

  if (typeof params.contextEngine.afterTurn === "function") {
    try {
      await params.contextEngine.afterTurn({
        sessionId: params.sessionIdUsed,
        sessionKey: params.sessionKey,
        sessionFile: params.sessionFile,
        messages: conversationSnapshot.messages,
        prePromptMessageCount: conversationSnapshot.prePromptMessageCount,
        tokenBudget: params.tokenBudget,
        runtimeContext: params.runtimeContext,
        isHeartbeat: params.isHeartbeat,
      });
    } catch (afterTurnErr) {
      postTurnFinalizationSucceeded = false;
      params.warn(`context engine afterTurn failed: ${String(afterTurnErr)}`);
    }
  } else {
    const newMessages = conversationSnapshot.messages.slice(
      conversationSnapshot.prePromptMessageCount,
    );
    if (newMessages.length > 0) {
      if (typeof params.contextEngine.ingestBatch === "function") {
        try {
          await params.contextEngine.ingestBatch({
            sessionId: params.sessionIdUsed,
            sessionKey: params.sessionKey,
            messages: newMessages,
            isHeartbeat: params.isHeartbeat,
          });
        } catch (ingestErr) {
          postTurnFinalizationSucceeded = false;
          params.warn(`context engine ingest failed: ${String(ingestErr)}`);
        }
      } else {
        for (const msg of newMessages) {
          try {
            await params.contextEngine.ingest?.({
              sessionId: params.sessionIdUsed,
              sessionKey: params.sessionKey,
              message: msg,
              isHeartbeat: params.isHeartbeat,
            });
          } catch (ingestErr) {
            postTurnFinalizationSucceeded = false;
            params.warn(`context engine ingest failed: ${String(ingestErr)}`);
          }
        }
      }
    }
  }

  if (
    !params.promptError &&
    !params.aborted &&
    !params.yieldAborted &&
    postTurnFinalizationSucceeded
  ) {
    await (params.runMaintenance ?? runHarnessContextEngineMaintenance)({
      contextEngine: params.contextEngine,
      sessionId: params.sessionIdUsed,
      sessionKey: params.sessionKey,
      sessionFile: params.sessionFile,
      reason: "turn",
      sessionManager: params.sessionManager,
      runtimeContext: params.runtimeContext,
      config: params.config,
    });
  }

  return { postTurnFinalizationSucceeded };
}

function buildContextEngineConversationSnapshot(params: {
  messagesSnapshot: AgentMessage[];
  prePromptMessageCount: number;
}): { messages: AgentMessage[]; prePromptMessageCount: number } {
  const prePromptMessages = stripRuntimeContextCustomMessages(
    params.messagesSnapshot.slice(0, params.prePromptMessageCount),
  );
  const turnMessages = stripRuntimeContextCustomMessages(
    params.messagesSnapshot.slice(params.prePromptMessageCount),
  );
  return {
    messages: [...prePromptMessages, ...turnMessages],
    prePromptMessageCount: prePromptMessages.length,
  };
}

/**
 * Build runtime context passed into harness context-engine hooks.
 */
export function buildHarnessContextEngineRuntimeContext(
  params: Parameters<typeof buildAfterTurnRuntimeContext>[0],
): ContextEngineRuntimeContext {
  return buildAfterTurnRuntimeContext(params);
}

/**
 * Build runtime context passed into harness context-engine hooks from usage data.
 */
export function buildHarnessContextEngineRuntimeContextFromUsage(
  params: Parameters<typeof buildAfterTurnRuntimeContextFromUsage>[0],
): ContextEngineRuntimeContext {
  return buildAfterTurnRuntimeContextFromUsage(params);
}

/**
 * Run optional transcript maintenance for a harness-owned context engine.
 */
export async function runHarnessContextEngineMaintenance(params: {
  contextEngine?: HarnessContextEngine;
  sessionId: string;
  sessionKey?: string;
  sessionFile: string;
  reason: "bootstrap" | "compaction" | "turn";
  sessionManager?: unknown;
  runtimeContext?: ContextEngineRuntimeContext;
  executionMode?: "foreground" | "background";
  onDeferredMaintenance?: (promise: Promise<void>) => void;
  config?: SessionWriteLockAcquireTimeoutConfig;
  /** True when a native backend already owns compaction for this session. */
  ownsNativeCompaction?: boolean;
}) {
  const scope = nativeContextBudget.getStore();
  if (
    params.reason === "compaction" &&
    (params.ownsNativeCompaction === true || scope?.ownsNativeCompaction === true)
  ) {
    return {
      changed: false,
      bytesFreed: 0,
      rewrittenEntries: 0,
      reason: "native-backend-owns-compaction-no-dual-owner",
    };
  }
  return await runContextEngineMaintenance({
    contextEngine: params.contextEngine,
    sessionId: params.sessionId,
    sessionKey: params.sessionKey,
    sessionFile: params.sessionFile,
    reason: params.reason,
    sessionManager: params.sessionManager as Parameters<
      typeof runContextEngineMaintenance
    >[0]["sessionManager"],
    runtimeContext: params.runtimeContext,
    executionMode: params.executionMode,
    onDeferredMaintenance: params.onDeferredMaintenance,
    config: params.config,
  });
}

/**
 * Return true when a non-legacy context engine should affect plugin harness behavior.
 */
export function isActiveHarnessContextEngine(
  contextEngine: ContextEngine | undefined,
): contextEngine is ContextEngine {
  return Boolean(contextEngine && contextEngine.info.id !== "legacy");
}
