import { KnowledgeStore } from "../../knowledge/sekb/knowledge-store.js";
import { RetrievalEngine } from "../../knowledge/sekb/retrieval-engine.js";
import { getPrincipleVersion } from "../../knowledge/sekb/types.js";
import { isSekbEnabled } from "../../knowledge/sekb/feature-flags.js";
// Role-first orchestration gateway methods.
//
// Exposes the role registry, team templates, and orchestrator planning/execution
// to operator clients (ClawX UI). Read methods are pure over the runtime config;
// orchestrator.run anchors on a caller-provided sessionKey and spawns real
// role-driven subagents via runOrchestrationObserved (orchestrator-run-observed.ts).
//
// Params are parsed defensively here rather than via generated protocol
// validators, so no change to the gateway-protocol package is required.
import crypto from "node:crypto";
import path from "node:path";
import { realpath } from "node:fs/promises";
import { resolveAgentWorkspaceDir, resolveSessionAgentId } from "../../agents/agent-scope.js";
import { getSessionEntry } from "../../config/sessions/store.js";
import { resolveStorePath } from "../../config/sessions/paths.js";
import { resolveRuntimeConfigCacheKey } from "../../config/runtime-snapshot.js";
import { normalizeSourceRefV2 } from "../../runtime-core/knowledge-owner-read.js";
import {
  createProductionChatKnowledgeSourceAdapters,
  RoleMemoryChatKnowledgeSourceAdapter,
  SekbChatKnowledgeSourceAdapter,
} from "../../context-engine/chat-knowledge-source-adapters.js";
import { ErrorCodes, errorShape } from "../../../packages/gateway-protocol/src/index.js";
import { GATEWAY_CLIENT_MODES } from "../../../packages/gateway-protocol/src/client-info.js";
import { updateSessionStoreEntry } from "../../config/sessions/store.js";
import {
  resolveGatewaySessionStoreTargetWithStore,
  resolveFreshestSessionStoreMatchFromStoreKeys,
} from "../session-utils.js";
import { compileRoleContractToSoul } from "../../agents/role-contract.js";
import {
  buildRoleRegistry,
  listRoleContracts,
  resolveRoleContract,
  roleOrigin,
} from "../../agents/role-registry.js";
import { getTeamTemplateSnapshot, resolveTeamTemplate } from "../../agents/team-template.js";
import { createOrchestratorPlan, type OrchestratorWorkerPlan } from "../../agents/orchestrator.js";
import {
  runOrchestrationObserved,
  type OrchestrationLifecycleEvent,
} from "../../agents/orchestrator-run-observed.js";
import type { DelegationAdmissionContext } from "../../agents/delegation-admission.js";
import { buildDelegationReceipt } from "../../agents/long-session-delegation-receipt.js";
import { synthesizeOrchestrationResult } from "../../agents/orchestration-synthesizer.js";
import { withSessionTaskRequesterReference } from "../../agents/session-task-scope.js";
import { resolveOrchestrationContext } from "../../agents/orchestration-workspace-context.js";
import type { RoleSpawnContext } from "../../agents/role-spawn.js";
import {
  normalizeQualityPolicy,
  normalizeIsolationMode,
  normalizeGraphMode,
  normalizeRepairPolicy,
  normalizeWorkerCommunication,
  summarizeQuality,
} from "../../agents/orchestration-protocol.js";
import { readRoutingMemoDashboard } from "../../agents/routing-memo.js";
import {
  buildTaskLoopVerifiedQualityAuthority,
  unavailableOrchestrationQualityAuthority,
  type OrchestrationQualityAuthority,
} from "../../agents/orchestration-quality-scorecard.js";
import { spawnSubagentDirect } from "../../agents/subagent-spawn.js";
import {
  getTaskLoopRun,
  runTaskLoop,
  type TaskLoopLifecycleEvent,
} from "../../agents/task-loop-controller.js";
import { DEFAULT_SUBAGENT_MAX_CHILDREN_PER_AGENT } from "../../config/agent-limits.js";
import {
  storeRuntimeTrace,
  getRuntimeTraceBuffer,
  getRuntimeScorecard,
  getRuntimeScorecards,
} from "../../observability/trace-buffer.js";
import type { ObservabilityTrace } from "../../observability/types.js";
import {
  archiveMemoryCard,
  buildMemoryMergeDraft,
  checkMemoryEvidence,
  ensureMemoryCardsLoaded,
  explainMemoryInjection,
  getMemoryCards,
  getMemoryConflictDetail,
  getMemoryDetail,
  getMemoryHealthReport,
  getMemoryUtilityReport,
  getRoleMemoryPolicy,
  getMemoryStats,
  isRoleMemoryEnabled,
  listMemoryFeedback,
  listMemoryAuditEvents,
  listMemoryConflicts,
  listMemoryProposals,
  listMemoryRetentionCandidates,
  listMemoryVersions,
  mergeMemoryEntries,
  previewMemoryProposal,
  proposeMemoryRetention,
  proposeMemoryCard,
  recordMemoryFeedback,
  reviewMemoryProposalBatch,
  reviewMemoryProposalRecord,
  resolveMemoryConflict,
  restoreMemoryCardAsProposal,
  simulateMemoryInjection,
  supersedeMemoryCard,
  updateMemoryCard,
} from "../../memory/memory-store.js";
import type {
  MemoryFeedbackOutcome,
  MemoryPhaseTag,
  MemoryProposal,
  MemoryRetentionAction,
  MemoryReviewAction,
  MemoryTaskSuccess,
} from "../../memory/types.js";
import type { OpenClawConfig } from "../../config/types.openclaw.js";
import { resolveControlPlaneActor, formatControlPlaneActor } from "../control-plane-audit.js";
import {
  buildMemorySurface,
  deleteMemorySurfaceEntry,
  type MemorySurfaceSource,
} from "./memory-surface.js";
import type { GatewayRequestHandlers, RespondFn } from "./types.js";
import {
  readTrajectoryPage,
  subscribeTrajectory,
  TrajectoryGatewayRequestError,
  unsubscribeTrajectory,
} from "../trajectory-gateway.js";

function readString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}

function readStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((entry) => {
    const text = readString(entry);
    return text ? [text] : [];
  });
}

function readBoolean(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

function readInteger(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) ? value : undefined;
}

function findInvalidIntegerParam(
  params: Record<string, unknown>,
  names: readonly string[],
): string | undefined {
  return names.find((name) => {
    if (!Object.prototype.hasOwnProperty.call(params, name) || params[name] === undefined) {
      return false;
    }
    return typeof params[name] !== "number" || !Number.isInteger(params[name]);
  });
}

function resolveQualityAuthority(
  params: Record<string, unknown>,
  anchoredSessionKey?: string,
): OrchestrationQualityAuthority {
  const loopRunId = readString(params.qualityAuthorityRunId);
  if (!loopRunId) {
    return unavailableOrchestrationQualityAuthority(
      Object.prototype.hasOwnProperty.call(params, "qualityState")
        ? "Client-supplied qualityState is non-authoritative and was ignored."
        : "No Task Loop quality authority reference was supplied.",
    );
  }
  const sessionKey = anchoredSessionKey ?? readString(params.sessionKey);
  if (!sessionKey) {
    return unavailableOrchestrationQualityAuthority(
      "Task Loop quality authority requires the originating sessionKey.",
    );
  }
  const record = getTaskLoopRun(loopRunId);
  if (!record) {
    return unavailableOrchestrationQualityAuthority(`Task Loop run ${loopRunId} was not found.`);
  }
  if (record.sessionKey !== sessionKey) {
    return unavailableOrchestrationQualityAuthority(
      `Task Loop run ${loopRunId} belongs to a different session.`,
    );
  }
  return buildTaskLoopVerifiedQualityAuthority({
    record,
    scorecard: record.traceId ? getRuntimeScorecard(record.traceId) : undefined,
  });
}

function readMemoryFeedbackOutcome(value: unknown): MemoryFeedbackOutcome | undefined {
  return value === "helpful" ||
    value === "neutral" ||
    value === "harmful" ||
    value === "missing_needed" ||
    value === "user_corrected"
    ? value
    : undefined;
}

function readMemoryTaskSuccess(value: unknown): MemoryTaskSuccess | undefined {
  return value === "success" || value === "partial" || value === "failure" || value === "unknown"
    ? value
    : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function readPositiveInteger(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return undefined;
  }
  const next = Math.floor(value);
  return next > 0 ? next : undefined;
}

/** Config carrier shape the role registry reads (cfg.agents.roles). */
function rolesConfig(cfg: OpenClawConfig): { agents?: { roles?: unknown; teams?: unknown } } {
  return cfg as unknown as { agents?: { roles?: unknown; teams?: unknown } };
}

/**
 * Selected memory slot owner (`plugins.slots.memory`), passed to the R3-1 E-1
 * owner-convergence gate. Undefined defaults fail-closed to memory-core inside
 * assertRuntimeMemoryOwnerConvergence, so runtime-memory persistence is only
 * legal when the operator has explicitly selected the runtime-memory owner.
 */
function readMemorySlotId(cfg: OpenClawConfig): string | undefined {
  const slot = (cfg as unknown as { plugins?: { slots?: { memory?: unknown } } })?.plugins?.slots
    ?.memory;
  return typeof slot === "string" && slot.length > 0 ? slot : undefined;
}

function respondMissingTask(respond: RespondFn, method: string): void {
  respond(
    false,
    undefined,
    errorShape(ErrorCodes.INVALID_REQUEST, `${method} requires a non-empty "task" string`),
  );
}

const ROLE_MEMORY_DISABLED_MESSAGE = "Role memory is disabled in Settings.";
const ORCHESTRATOR_RUN_QUALITY_STATE_REASON =
  "Ordinary orchestrator.run quality is scored from shadow evidence; Task Loop owns active repair quality semantics.";

function resolveOrchestratorRunStatus(
  spawnedCount: number,
  failureCount: number,
): "accepted" | "partial" | "error" {
  if (spawnedCount > 0 && failureCount === 0) {
    return "accepted";
  }
  if (spawnedCount > 0) {
    return "partial";
  }
  return "error";
}

function disabledMemoryHealthReport() {
  return {
    ok: true,
    checkedAt: new Date().toISOString(),
    checks: [
      {
        name: "role-memory-enabled",
        status: "warn" as const,
        message: ROLE_MEMORY_DISABLED_MESSAGE,
      },
    ],
  };
}

function respondRoleMemoryDisabled(
  respond: RespondFn,
  options: { write?: boolean; payload?: Record<string, unknown> } = {},
): boolean {
  if (isRoleMemoryEnabled()) {
    return false;
  }
  if (options.write) {
    respond(false, undefined, errorShape(ErrorCodes.UNAVAILABLE, ROLE_MEMORY_DISABLED_MESSAGE));
    return true;
  }
  respond(true, { disabled: true, ...options.payload }, undefined);
  return true;
}

function readTemplateId(params: Record<string, unknown>): string | undefined {
  return readString(params.templateId) ?? readString(params.teamTemplateId);
}

function resolveMaxWorkers(params: Record<string, unknown>, cfg: OpenClawConfig): number {
  const configured =
    cfg.agents?.defaults?.subagents?.maxChildrenPerAgent ?? DEFAULT_SUBAGENT_MAX_CHILDREN_PER_AGENT;
  const requested = readPositiveInteger(params.maxWorkers);
  return Math.max(1, Math.min(configured, requested ?? configured));
}

function validateTemplateId(
  respond: RespondFn,
  cfg: OpenClawConfig,
  templateId: string | undefined,
): boolean {
  if (!templateId) {
    return true;
  }
  if (resolveTeamTemplate(templateId, rolesConfig(cfg))) {
    return true;
  }
  respond(
    false,
    undefined,
    errorShape(ErrorCodes.INVALID_REQUEST, `unknown team template "${templateId}"`),
  );
  return false;
}

function readWorkerCommunication(value: unknown): "none" | "lead_mediated" {
  const requested = normalizeWorkerCommunication(value);
  return requested === "bounded_a2a" ? "none" : requested;
}

function readDelegationAdmission(value: unknown): DelegationAdmissionContext | undefined {
  if (!isRecord(value)) return undefined;
  const coordinator = isRecord(value.coordinator) ? value.coordinator : null;
  if (
    !coordinator ||
    typeof coordinator.workspaceId !== "string" ||
    typeof coordinator.agentId !== "string" ||
    typeof coordinator.sessionKey !== "string" ||
    typeof coordinator.bindingRevision !== "number"
  )
    return undefined;
  const rawTask = value.taskRef;
  const taskRefNodeId =
    isRecord(rawTask) && rawTask.kind === "task-ledger" && typeof rawTask.nodeId === "string"
      ? rawTask.nodeId
      : typeof rawTask === "string" && rawTask.trim()
        ? rawTask.trim()
        : null;
  if (!taskRefNodeId) return undefined;
  const receiptId = typeof value.receiptId === "string" ? value.receiptId : value.admissionId;
  if (typeof value.idempotencyKey !== "string" || typeof receiptId !== "string") return undefined;
  return {
    receiptId,
    idempotencyKey: value.idempotencyKey,
    requestDigest:
      typeof value.requestDigest === "string"
        ? value.requestDigest
        : crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex"),
    createdAt: typeof value.createdAt === "string" ? value.createdAt : new Date().toISOString(),
    coordinator: {
      workspaceId: coordinator.workspaceId,
      agentId: coordinator.agentId,
      sessionKey: coordinator.sessionKey,
      sessionId:
        typeof coordinator.sessionId === "string"
          ? coordinator.sessionId
          : String(coordinator.sessionGeneration ?? ""),
      bindingRevision: coordinator.bindingRevision,
    },
    taskRef: { kind: "task-ledger", nodeId: taskRefNodeId },
  };
}

export function readExplicitWorkers(
  params: Record<string, unknown>,
  respond: RespondFn,
  cfg: OpenClawConfig,
): OrchestratorWorkerPlan[] | undefined {
  if (!Object.prototype.hasOwnProperty.call(params, "workers")) {
    return undefined;
  }
  if (!Array.isArray(params.workers) || params.workers.length === 0) {
    respond(
      false,
      undefined,
      errorShape(ErrorCodes.INVALID_REQUEST, "orchestrator workers must be a non-empty array"),
    );
    return undefined;
  }
  const workers: OrchestratorWorkerPlan[] = [];
  for (const [index, rawWorker] of params.workers.entries()) {
    if (!isRecord(rawWorker)) {
      respond(
        false,
        undefined,
        errorShape(
          ErrorCodes.INVALID_REQUEST,
          `orchestrator worker ${index + 1} must be an object`,
        ),
      );
      return undefined;
    }
    const roleName = readString(rawWorker.roleName);
    const task = readString(rawWorker.task);
    if (!roleName || !task) {
      respond(
        false,
        undefined,
        errorShape(
          ErrorCodes.INVALID_REQUEST,
          `orchestrator worker ${index + 1} requires roleName and task`,
        ),
      );
      return undefined;
    }
    if (!resolveRoleContract(roleName, rolesConfig(cfg))) {
      respond(
        false,
        undefined,
        errorShape(ErrorCodes.INVALID_REQUEST, `unknown role "${roleName}"`),
      );
      return undefined;
    }
    const writeSet = readStringArray(rawWorker.writeSet);
    let isolation: OrchestratorWorkerPlan["isolation"];
    try {
      isolation = rawWorker.isolation === undefined ? undefined : normalizeIsolationMode(rawWorker.isolation);
    } catch (error) {
      respond(false, undefined, errorShape(ErrorCodes.INVALID_REQUEST, String(error)));
      return undefined;
    }
    workers.push({
      roleName,
      task,
      ...(readString(rawWorker.label) ? { label: readString(rawWorker.label) } : {}),
      ...(readString(rawWorker.modelRef) ? { modelRef: readString(rawWorker.modelRef) } : {}),
      ...(Array.isArray(rawWorker.writeSet) ? { writeSet } : {}),
      ...(isolation ? { isolation } : {}),
      ...(readString(rawWorker.worktreeId) ? { worktreeId: readString(rawWorker.worktreeId) } : {}),
    });
  }
  return workers;
}

function ownerReadHandler(
  mode: "memory" | "experience" | "experience-search" | "experience-exposure",
): GatewayRequestHandlers[string] {
  return async ({ params, respond, context, client }) => {
    const reference = normalizeSourceRefV2(params.sourceRef);
    const rawIdentity = params.readIdentity;
    const validRequest =
      mode === "experience-search"
        ? typeof params.query === "string" &&
          Boolean(params.query.trim()) &&
          params.query.length <= 8000
        : mode === "experience-exposure"
          ? typeof params.requestId === "string" &&
            /^[a-f0-9-]{36}$/i.test(params.requestId) &&
            Array.isArray(params.sourceRefs) &&
            params.sourceRefs.length <= 5 &&
            params.sourceRefs.every((pin) => normalizeSourceRefV2(pin)?.domain === "experience")
          : reference &&
            (mode === "memory" ? ["native-memory", "role-memory"] : ["experience"]).includes(
              reference.domain,
            );
    if (
      !validRequest ||
      !rawIdentity ||
      typeof rawIdentity !== "object" ||
      Array.isArray(rawIdentity)
    ) {
      respond(
        false,
        undefined,
        errorShape(
          ErrorCodes.INVALID_REQUEST,
          "A memory owner pin and backend read identity are required",
        ),
      );
      return;
    }
    const identity = rawIdentity as Record<string, unknown>;
    if (
      client?.connect?.client?.mode !== GATEWAY_CLIENT_MODES.BACKEND ||
      !client.connect.scopes?.includes("operator.admin") ||
      (identity.egressProviderRefs !== undefined &&
        (!Array.isArray(identity.egressProviderRefs) ||
          identity.egressProviderRefs.length > 32 ||
          identity.egressProviderRefs.some(
            (ref) => typeof ref !== "string" || !ref.trim() || ref.length > 256,
          ))) ||
      ["workspaceId", "workspaceDir", "agentSessionKey", "sessionId"].some(
        (key) => typeof identity[key] !== "string" || !identity[key],
      )
    ) {
      respond(
        false,
        undefined,
        errorShape(ErrorCodes.INVALID_REQUEST, "Trusted backend owner identity is required"),
      );
      return;
    }
    const cfg = context.getRuntimeConfig();
    const configRevision = resolveRuntimeConfigCacheKey(cfg);
    const agentId = resolveSessionAgentId({
      config: cfg,
      sessionKey: identity.agentSessionKey as string,
    });
    const entry = getSessionEntry({
      agentId,
      sessionKey: identity.agentSessionKey as string,
      storePath: resolveStorePath(cfg.session?.store, { agentId }),
    });
    const canonicalPath = async (value: string) => {
      const root = await realpath(path.resolve(value));
      return process.platform === "win32" ? root.toLowerCase() : root;
    };
    try {
      if (
        !entry ||
        entry.sessionId !== identity.sessionId ||
        (entry.workspaceId && entry.workspaceId !== identity.workspaceId) ||
        (await canonicalPath(identity.workspaceDir as string)) !==
          (await canonicalPath(entry.workspaceDir ?? resolveAgentWorkspaceDir(cfg, agentId)))
      ) {
        respond(true, { status: "denied", reason: "invalid_context" });
        return;
      }
    } catch {
      respond(true, { status: "denied", reason: "invalid_context" });
      return;
    }
    const readIdentity = {
      workspaceId: identity.workspaceId as string,
      workspaceDir: identity.workspaceDir as string,
      agentSessionKey: identity.agentSessionKey as string,
      sessionId: identity.sessionId as string,
      egressProviderRefs: readStringArray(identity.egressProviderRefs),
    };
    const identityIsCurrent = () => {
      const currentConfig = context.getRuntimeConfig();
      if (
        resolveRuntimeConfigCacheKey(currentConfig) !== configRevision ||
        resolveSessionAgentId({
          config: currentConfig,
          sessionKey: readIdentity.agentSessionKey,
        }) !== agentId
      )
        return false;
      const current = getSessionEntry({
        agentId,
        sessionKey: readIdentity.agentSessionKey,
        storePath: resolveStorePath(currentConfig.session?.store, { agentId }),
      });
      return (
        current?.sessionId === readIdentity.sessionId &&
        current?.workspaceId === entry?.workspaceId &&
        current?.workspaceDir === entry?.workspaceDir
      );
    };
    const currentIdentity = async () => {
      if (!identityIsCurrent()) return false;
      const currentRoot = await canonicalPath(
        entry?.workspaceDir ?? resolveAgentWorkspaceDir(cfg, agentId),
      );
      const expectedRoot = await canonicalPath(readIdentity.workspaceDir);
      // Path IO can yield across a session rebind; sample its identity once more before return.
      return currentRoot === expectedRoot && identityIsCurrent();
    };
    if (mode === "experience-search") {
      try {
        if (!isSekbEnabled(cfg)) {
          respond(true, { status: "denied", reason: "denied", candidates: [] });
          return;
        }
        const store = new KnowledgeStore();
        const engine = new RetrievalEngine({ store, confirmedOnly: true });
        const adapter = new SekbChatKnowledgeSourceAdapter(store, { cfg, identity: readIdentity });
        const candidates = [];
        const requestId = crypto.randomUUID();
        const maxResults =
          typeof params.maxResults === "number" && Number.isSafeInteger(params.maxResults)
            ? Math.max(0, Math.min(5, params.maxResults))
            : 5;
        for (const principle of engine.retrieve_for_task(
          params.query as string,
          readString(params.taskType) ?? "chat",
          readStringArray(params.contextTags),
          maxResults,
        )) {
          const result = await adapter.resolve({
            id: principle.principle_id,
            title: principle.title,
            lookup: `sekb:${principle.principle_id}`,
            corpus: "all",
            revision: getPrincipleVersion(principle),
          });
          if (result.status !== "resolved") continue;
          const snapshot = result.resolved.ownerSnapshot;
          if (!snapshot) continue;
          candidates.push({
            principle_id: principle.principle_id,
            title: principle.title,
            condition: principle.condition,
            action: principle.action,
            reason: principle.reason,
            retrieval_count: principle.retrieval_count,
            sourceRef: snapshot.source,
            content: snapshot.content,
            snapshot,
          });
        }
        if (!(await currentIdentity())) {
          respond(true, { status: "denied", reason: "invalid_context", candidates: [] });
          return;
        }
        const currentConfig = context.getRuntimeConfig();
        if (!isSekbEnabled(currentConfig)) {
          respond(true, { status: "denied", reason: "denied", candidates: [] });
          return;
        }
        const currentAdapter = new SekbChatKnowledgeSourceAdapter(store, {
          cfg: currentConfig,
          identity: readIdentity,
        });
        const currentCandidates = candidates.flatMap((candidate) => {
          const read = currentAdapter.resolveCurrent({
            id: candidate.principle_id,
            title: candidate.title,
            lookup: `sekb:${candidate.principle_id}`,
            corpus: "all",
            sourceRef: candidate.sourceRef,
          });
          const snapshot = read.status === "resolved" ? read.resolved.ownerSnapshot : undefined;
          return snapshot
            ? [{ ...candidate, sourceRef: snapshot.source, content: snapshot.content, snapshot }]
            : [];
        });
        respond(true, { status: "admitted", requestId, candidates: currentCandidates });
      } catch {
        respond(true, { status: "denied", reason: "denied", candidates: [] });
      }
      return;
    }
    if (mode === "experience-exposure") {
      try {
        if (!isSekbEnabled(cfg)) {
          respond(true, { success: false, recorded: 0 });
          return;
        }
        const store = new KnowledgeStore();
        const adapter = new SekbChatKnowledgeSourceAdapter(store, { cfg, identity: readIdentity });
        const pins = (params.sourceRefs as unknown[]).map((value) => normalizeSourceRefV2(value)!);
        const admitted = [];
        for (const pin of pins) {
          const result = await adapter.resolve({
            id: pin.subjectId,
            title: pin.subjectId,
            lookup: `sekb:${pin.subjectId}`,
            sourceRef: pin,
            corpus: "all",
          });
          if (result.status === "resolved") admitted.push(pin);
        }
        if (!(await currentIdentity())) {
          respond(true, { success: false, recorded: 0 });
          return;
        }
        let recorded = 0;
        const currentConfig = context.getRuntimeConfig();
        if (!isSekbEnabled(currentConfig)) {
          respond(true, { success: false, recorded: 0 });
          return;
        }
        const currentAdapter = new SekbChatKnowledgeSourceAdapter(store, {
          cfg: currentConfig,
          identity: readIdentity,
        });
        for (const pin of admitted) {
          if (
            currentAdapter.resolveCurrent({
              id: pin.subjectId,
              title: pin.subjectId,
              lookup: `sekb:${pin.subjectId}`,
              corpus: "all",
              sourceRef: pin,
            }).status !== "resolved"
          )
            continue;
          const result = store.record_adoption(pin.subjectId, {
            schemaVersion: "RsiExperienceAttribution/v1",
            principleVersion: pin.revision,
            taskId: null,
            runId: `ui:${params.requestId}`,
            sessionId: readIdentity.sessionId,
            sessionKey: readIdentity.agentSessionKey,
            experimentId: null,
            arm: null,
            repeat: null,
            trajectoryId: null,
            trigger: "ui-exposure",
            source: "runtime",
            outcome: "unknown",
            outcomeKind: null,
            observationId: null,
            operation: null,
            actor: "project-rag-ui",
            driven_by: "agent",
          });
          if (result.status === "accepted") recorded++;
        }
        respond(true, { success: true, recorded });
      } catch {
        respond(true, { success: false, recorded: 0 });
      }
      return;
    }
    const owner = createProductionChatKnowledgeSourceAdapters(cfg, {
      identity: {
        workspaceId: identity.workspaceId as string,
        workspaceDir: identity.workspaceDir as string,
        agentSessionKey: identity.agentSessionKey as string,
        sessionId: identity.sessionId as string,
        egressProviderRefs: readStringArray(identity.egressProviderRefs),
      },
    }).find((adapter) => adapter.owner === reference!.authorityId);
    if (!owner) {
      respond(true, { status: "denied", reason: "namespace_mismatch" });
      return;
    }
    try {
      const intent = {
        id: reference!.subjectId,
        title: reference!.subjectId,
        lookup: reference!.subjectId,
        corpus: mode === "memory" ? ("memory" as const) : ("all" as const),
        sourceRef: reference,
      };
      if (!(await currentIdentity())) {
        respond(true, { status: "denied", reason: "invalid_context" });
        return;
      }
      // Read the owner after path IO, so a correction during identity checks cannot return stale bytes.
      const result =
        owner instanceof SekbChatKnowledgeSourceAdapter ||
        owner instanceof RoleMemoryChatKnowledgeSourceAdapter
          ? owner.resolveCurrent(intent)
          : await owner.resolve(intent);
      if (!identityIsCurrent()) {
        respond(true, { status: "denied", reason: "invalid_context" });
        return;
      }
      respond(
        true,
        result.status === "resolved"
          ? { status: "admitted", snapshot: result.resolved.ownerSnapshot }
          : { status: "denied", reason: result.status === "denied" ? result.reason : "not_found" },
      );
    } catch {
      respond(true, { status: "denied", reason: "denied" });
    }
  };
}

export const roleOrchestrationHandlers: GatewayRequestHandlers = {
  "memory.readSource": ownerReadHandler("memory"),
  "sekb.readSource": ownerReadHandler("experience"),
  "sekb.retrieve": ownerReadHandler("experience-search"),
  "sekb.recordExposure": ownerReadHandler("experience-exposure"),
  "roles.list": async ({ respond, context }) => {
    const cfg = context.getRuntimeConfig();
    const registry = buildRoleRegistry(rolesConfig(cfg));
    const roles = registry.roles.map((role) => ({
      ...role,
      origin: roleOrigin(role.name, registry),
    }));
    // Issue #109: surface the registry diagnostics (tool/permission conflicts and
    // unresolvable handoff targets) through the existing roles.list surface so a
    // caller does not have to derive the role and wait for it to fail.
    respond(true, { roles, count: roles.length, issues: registry.issues }, undefined);
  },

  "roles.get": async ({ params, respond, context }) => {
    const name = readString(params.name) ?? readString(params.role);
    if (!name) {
      respond(
        false,
        undefined,
        errorShape(ErrorCodes.INVALID_REQUEST, 'roles.get requires a "name" string'),
      );
      return;
    }
    const cfg = context.getRuntimeConfig();
    const registry = buildRoleRegistry(rolesConfig(cfg));
    const role = registry.byName.get(name);
    if (!role) {
      respond(false, undefined, errorShape(ErrorCodes.INVALID_REQUEST, `unknown role "${name}"`));
      return;
    }
    respond(
      true,
      {
        role: { ...role, origin: roleOrigin(role.name, registry) },
        soul: compileRoleContractToSoul(role),
      },
      undefined,
    );
  },

  "teams.list": async ({ respond, context }) => {
    const cfg = context.getRuntimeConfig();
    respond(
      true,
      getTeamTemplateSnapshot(rolesConfig(cfg) as { agents?: { teams?: unknown } }),
      undefined,
    );
  },

  "orchestrator.plan": async ({ params, respond, context }) => {
    const task = readString(params.task);
    if (!task) {
      respondMissingTask(respond, "orchestrator.plan");
      return;
    }
    const cfg = context.getRuntimeConfig();
    const requestedBackend = readString(params.backend);
    if (requestedBackend && requestedBackend !== "subagent") {
      respond(
        false,
        undefined,
        errorShape(
          ErrorCodes.INVALID_REQUEST,
          `unsupported orchestration backend "${requestedBackend}"`,
        ),
      );
      return;
    }
    const templateId = readTemplateId(params);
    if (!validateTemplateId(respond, cfg, templateId)) {
      return;
    }
    const workers = readExplicitWorkers(params, respond, cfg);
    if (Object.prototype.hasOwnProperty.call(params, "workers") && !workers) {
      return;
    }
    let spawnContext: RoleSpawnContext;
    let isolation: ReturnType<typeof normalizeIsolationMode>;
    try {
      isolation = normalizeIsolationMode(params.isolation);
      spawnContext = resolveOrchestrationContext(params, () => context.getRuntimeConfig());
    } catch (error) {
      respond(false, undefined, errorShape(ErrorCodes.INVALID_REQUEST, String(error)));
      return;
    }
    const plan = createOrchestratorPlan({
      task,
      isolation,
      agentId: readString(params.agentId),
      fileHints: readStringArray(params.fileHints),
      important: readBoolean(params.important) ?? false,
      workers,
      templateId,
      explicitRunbookId: readString(params.runbookId) ?? readString(params.explicitRunbookId),
      riskHints: readStringArray(params.riskHints),
      capabilityHints: readStringArray(params.capabilityHints),
      toolHints: readStringArray(params.toolHints),
      priorFailureCount: readPositiveInteger(params.priorFailureCount),
      maxWorkers: resolveMaxWorkers(params, cfg),
      graphMode: normalizeGraphMode(params.graphMode),
      allowAutoRepair: readBoolean(params.allowAutoRepair) ?? true,
      cfg: rolesConfig(cfg),
      roles: listRoleContracts(rolesConfig(cfg)),
      preferredLeadRole: readString(params.leadRole) ?? readString(params.preferredLeadRole),
      qualityPolicy: normalizeQualityPolicy(params.qualityPolicy),
      repairPolicy: normalizeRepairPolicy(params.repairPolicy),
      workerCommunication: readWorkerCommunication(params.workerCommunication),
      allowFollowupPlanning: readBoolean(params.allowFollowupPlanning) ?? false,
      workspaceDir: spawnContext.workspaceDir,
      qualityAuthority: resolveQualityAuthority(params),
    });
    respond(
      true,
      {
        plan,
        taskGraph: plan.taskGraph,
        executionWaves: plan.executionWaves,
        routeDiagnostics: plan.routeDiagnostics,
        capabilityGaps: plan.capabilityGaps,
        estimatedRepairPolicy: plan.estimatedRepairPolicy,
        complexityDecision: plan.complexityDecision,
        runbookSelection: plan.runbookSelection,
        qualityRouting: plan.qualityRouting,
      },
      undefined,
    );
  },

  "orchestrator.run": async ({ params, respond, context, client }) => {
    const task = readString(params.task);
    if (!task) {
      respondMissingTask(respond, "orchestrator.run");
      return;
    }
    const sessionKey = readString(params.sessionKey);
    if (!sessionKey) {
      respond(
        false,
        undefined,
        errorShape(
          ErrorCodes.INVALID_REQUEST,
          'orchestrator.run requires a "sessionKey" to anchor spawned subagents',
        ),
      );
      return;
    }
    const cfg = context.getRuntimeConfig();
    const requestedBackend = readString(params.backend);
    if (requestedBackend && requestedBackend !== "subagent") {
      respond(
        false,
        undefined,
        errorShape(
          ErrorCodes.INVALID_REQUEST,
          `unsupported orchestration backend "${requestedBackend}"`,
        ),
      );
      return;
    }
    const requestedWorkspaceId = readString(params.workspaceId);
    if (requestedWorkspaceId) {
      if (client?.connect?.client?.mode !== GATEWAY_CLIENT_MODES.BACKEND) {
        respond(
          false,
          undefined,
          errorShape(
            ErrorCodes.INVALID_REQUEST,
            "Orchestration workspaceId is reserved for backend callers.",
          ),
        );
        return;
      }
      const target = resolveGatewaySessionStoreTargetWithStore({ cfg, key: sessionKey });
      const parent = resolveFreshestSessionStoreMatchFromStoreKeys(
        target.store,
        target.storeKeys,
      )?.entry;
      if (!parent?.sessionId) {
        respond(
          false,
          undefined,
          errorShape(
            ErrorCodes.INVALID_REQUEST,
            "Orchestration workspace requires a session owner generation.",
          ),
        );
        return;
      }
      try {
        const bound = await updateSessionStoreEntry({
          storePath: target.storePath,
          sessionKey: target.canonicalKey ?? sessionKey,
          skipMaintenance: true,
          update: (owner) => {
            if (
              owner.sessionId !== parent.sessionId ||
              (owner.workspaceId && owner.workspaceId !== requestedWorkspaceId)
            ) {
              throw new Error("Orchestration session workspace scope changed before dispatch");
            }
            return owner.workspaceId ? null : { workspaceId: requestedWorkspaceId };
          },
        });
        if (!bound) throw new Error("Orchestration session owner disappeared before dispatch");
      } catch (error) {
        respond(
          false,
          undefined,
          errorShape(
            ErrorCodes.INVALID_REQUEST,
            error instanceof Error ? error.message : String(error),
          ),
        );
        return;
      }
    }
    const templateId = readTemplateId(params);
    if (!validateTemplateId(respond, cfg, templateId)) {
      return;
    }
    const workers = readExplicitWorkers(params, respond, cfg);
    if (Object.prototype.hasOwnProperty.call(params, "workers") && !workers) {
      return;
    }
    const delegationAdmission = readDelegationAdmission(params.delegationAdmission);
    if (delegationAdmission?.idempotencyKey.startsWith('project-dispatch:')) {
      const budget = cfg.runtime?.providerBudget?.project;
      if (!requestedWorkspaceId || delegationAdmission.coordinator.workspaceId !== requestedWorkspaceId || !budget ||
          (budget.maxTokens === undefined && budget.maxCostUsd === undefined) || budget.maxTokens === 0 || budget.maxCostUsd === 0) {
        respond(true, { rejectedBeforeDispatch: true, error: 'TASK_PROJECT_BUDGET_UNAVAILABLE' });
        return;
      }
    }
    if (params.delegationAdmission !== undefined && !delegationAdmission) {
      respond(
        false,
        undefined,
        errorShape(ErrorCodes.INVALID_REQUEST, "delegationAdmission is malformed"),
      );
      return;
    }
    let spawnContext: RoleSpawnContext;
    let isolation: ReturnType<typeof normalizeIsolationMode>;
    try {
      isolation = normalizeIsolationMode(params.isolation);
      spawnContext = resolveOrchestrationContext(params, () => context.getRuntimeConfig(), delegationAdmission);
    } catch (error) {
      respond(false, undefined, errorShape(ErrorCodes.INVALID_REQUEST, String(error)));
      return;
    }
    const orchestrationRunId = `orch_${crypto.randomUUID()}`;
    // Capture actor identity for the audit log (enterprise: who/which/when).
    const actor = resolveControlPlaneActor(client ?? null);
    const leadRoleHint =
      readString(params.leadRole) ?? readString(params.preferredLeadRole) ?? "auto";
    // Broadcast lifecycle events to all operator clients so the renderer can
    // show real-time orchestration progress (per-worker started/completed/error).
    const broadcastLifecycle = (event: OrchestrationLifecycleEvent) => {
      try {
        context.broadcast("subagent-lifecycle", { sessionKey, ...event }, { dropIfSlow: true });
      } catch {
        /* broadcast is best-effort */
      }
    };
    try {
      const taskReference = delegationAdmission
        ? {
            taskRef:
              typeof delegationAdmission.taskRef === "string"
                ? delegationAdmission.taskRef
                : delegationAdmission.taskRef.nodeId,
            coordinator: {
              workspaceId: delegationAdmission.coordinator.workspaceId,
              sessionKey: delegationAdmission.coordinator.sessionKey,
              sessionGeneration: String(delegationAdmission.coordinator.sessionId ?? ""),
              bindingRevision: delegationAdmission.coordinator.bindingRevision,
            },
          }
        : undefined;
      const result = await withSessionTaskRequesterReference(taskReference, () =>
        runOrchestrationObserved(
          {
            task,
            isolation,
            fileHints: readStringArray(params.fileHints),
            important: readBoolean(params.important) ?? false,
            includeVerifier: readBoolean(params.includeVerifier) ?? true,
            agentId: readString(params.agentId),
            workers,
            templateId,
            explicitRunbookId: readString(params.runbookId) ?? readString(params.explicitRunbookId),
            riskHints: readStringArray(params.riskHints),
            capabilityHints: readStringArray(params.capabilityHints),
            toolHints: readStringArray(params.toolHints),
            priorFailureCount: readPositiveInteger(params.priorFailureCount),
            durationMinutes: readPositiveInteger(params.durationMinutes),
            patchFlowExecution: params.patchFlowExecution === true ? true : undefined,
            maxWorkers: resolveMaxWorkers(params, cfg),
            graphMode: normalizeGraphMode(params.graphMode),
            allowAutoRepair: readBoolean(params.allowAutoRepair) ?? true,
            cfg: rolesConfig(cfg),
            roles: listRoleContracts(rolesConfig(cfg)),
            preferredLeadRole: readString(params.leadRole) ?? readString(params.preferredLeadRole),
            qualityPolicy: normalizeQualityPolicy(params.qualityPolicy),
            repairPolicy: normalizeRepairPolicy(params.repairPolicy),
            workerCommunication: readWorkerCommunication(params.workerCommunication),
            allowFollowupPlanning: readBoolean(params.allowFollowupPlanning) ?? false,
            orchestrationRunId,
            patchRegistryMetadata: true,
            workspaceDir: spawnContext.workspaceDir,
            qualityAuthority: resolveQualityAuthority(params, sessionKey),
            ...(delegationAdmission ? { delegationAdmission } : {}),
          },
          spawnContext,
          { spawn: spawnSubagentDirect },
          { sessionKey, runId: orchestrationRunId },
          broadcastLifecycle,
        ),
      );
      spawnContext.assertWorkspaceCurrent?.();
      const delegationReceipt = delegationAdmission
        ? buildDelegationReceipt({
            admission: {
              schemaVersion: "clawx.session-delegation-admission/v1",
              admissionId: delegationAdmission.receiptId,
              idempotencyKey: delegationAdmission.idempotencyKey,
              coordinator: {
                workspaceId: delegationAdmission.coordinator.workspaceId,
                agentId: delegationAdmission.coordinator.agentId,
                sessionKey: delegationAdmission.coordinator.sessionKey,
                bindingRevision: delegationAdmission.coordinator.bindingRevision,
                sessionGeneration: String(delegationAdmission.coordinator.sessionId ?? ""),
              },
              taskRef:
                typeof delegationAdmission.taskRef === "string"
                  ? delegationAdmission.taskRef
                  : delegationAdmission.taskRef.nodeId,
              parentEnvironment: {
                kind: "local",
                canonicalRoot: spawnContext.workspaceDir!,
                backend: "local-workspace",
                branch: null,
                detachedHead: false,
                setupProfile: null,
              },
            },
            orchestrationRunId,
            result,
            maxWorkers: resolveMaxWorkers(params, cfg),
            cfg,
            parentGenerationAfterRun: delegationAdmission.coordinator.sessionId,
          })
        : null;
      const synthesis = synthesizeOrchestrationResult({
        bundle: result.resultBundle,
        blackboardSummary: result.blackboardSummary,
      });
      // Audit log: structured record for enterprise compliance/observability.
      context.logGateway.info(
        `[role-audit] orchestrator.run ${formatControlPlaneActor(actor)} lead=${leadRoleHint} mode=${result.plan.mode} workers=${result.spawnedRunIds.length} failures=${result.failures.length} sessionKey=${sessionKey}`,
      );
      const status = resolveOrchestratorRunStatus(
        result.spawnedRunIds.length,
        result.failures.length,
      );
      const qualityScorecard = result.qualityScorecard ?? null;
      const quality = qualityScorecard?.workerScores ?? [];
      respond(
        true,
        {
          status,
          orchestrationRunId,
          plan: result.plan,
          resultBundle: result.resultBundle,
          admissionReceipts: result.admissionReceipts,
          ...(delegationReceipt ? { delegationReceipt } : {}),
          handoffMode: result.handoffMode,
          handoffState: result.handoffState,
          handoffArtifacts: result.handoffArtifacts,

          blackboardState: result.blackboardState,
          blackboardSummary: result.blackboardSummary,
          synthesis,
          complexityDecision: result.plan.complexityDecision,
          runbookSelection: result.plan.runbookSelection,
          routeDiagnostics: result.plan.routeDiagnostics,
          taskGraph: result.taskGraph,
          graphStatus: result.graphStatus,
          executionWaves: result.executionWaves,
          schedulerMetrics: result.schedulerMetrics,
          spawnedRunIds: result.spawnedRunIds,
          expectedChildren: result.outcomes
            .filter((outcome) => !outcome.isVerifier)
            .map((outcome) => ({
              roleName: outcome.roleName,
              task: outcome.task,
              taskId: outcome.ledger.taskId,
              roleInstanceId: outcome.ledger.roleInstanceId,
              runId: outcome.spawn.result?.runId,
              childSessionKey: outcome.spawn.result?.childSessionKey,
            })),
          pendingVerifier: result.pendingVerifier,
          attempts: result.attempts,
          pendingGraphNodes: result.pendingGraphNodes,
          orchestrationDiagnostics: result.orchestrationDiagnostics,
          rerouteRecommendations: result.rerouteRecommendations,
          capabilityGaps: result.plan.capabilityGaps,
          estimatedRepairPolicy: result.plan.estimatedRepairPolicy,
          quality,
          qualityState: qualityScorecard?.state ?? null,
          qualityStateReason: qualityScorecard?.reason ?? ORCHESTRATOR_RUN_QUALITY_STATE_REASON,
          qualityScorecard,
          qualitySummary: qualityScorecard?.summary ?? summarizeQuality([]),
          qualityDecision: {
            result:
              qualityScorecard?.authority ??
              unavailableOrchestrationQualityAuthority(
                "Ordinary orchestration produced no scorecard-backed quality evidence.",
              ),
            routing: result.plan.qualityRouting,
          },
          followupCandidates: [],
          memoryCandidates: [],
          outcomes: result.outcomes.map((outcome) => ({
            roleName: outcome.roleName,
            task: outcome.task,
            isVerifier: outcome.isVerifier,
            ledger: outcome.ledger,
            status: outcome.spawn.status,
            runId: outcome.spawn.result?.runId,
            childSessionKey: outcome.spawn.result?.childSessionKey,
            error: outcome.spawn.error ?? outcome.spawn.result?.error,
          })),
          failures: result.failures,
        },
        undefined,
      );
    } catch (err) {
      context.logGateway.warn(
        `[role-audit] orchestrator.run FAILED ${formatControlPlaneActor(actor)} lead=${leadRoleHint} error=${err instanceof Error ? err.message : String(err)} sessionKey=${sessionKey}`,
      );
      respond(
        false,
        undefined,
        errorShape(
          ErrorCodes.UNAVAILABLE,
          `orchestrator.run failed: ${err instanceof Error ? err.message : String(err)}`,
        ),
      );
    }
  },

  // ── Observability bridge ──
  "routing_memo.summary": async ({ params, respond, context }) => {
    respond(
      true,
      readRoutingMemoDashboard(readString(params.workspaceDir), context.getRuntimeConfig(), {
        qualityAuthority: resolveQualityAuthority(params),
      }),
      undefined,
    );
  },

  "task_loop.run": async ({ params, respond, context, client }) => {
    const task = readString(params.task);
    if (!task) {
      respondMissingTask(respond, "task_loop.run");
      return;
    }
    const sessionKey = readString(params.sessionKey);
    if (!sessionKey) {
      respond(
        false,
        undefined,
        errorShape(ErrorCodes.INVALID_REQUEST, 'task_loop.run requires a "sessionKey"'),
      );
      return;
    }
    const cfg = context.getRuntimeConfig();
    const actor = resolveControlPlaneActor(client ?? null);
    const broadcastLifecycle = (event: TaskLoopLifecycleEvent) => {
      try {
        context.broadcast("task-loop-lifecycle", event, { dropIfSlow: true });
      } catch {
        /* broadcast is best-effort */
      }
    };
    const broadcastSubagentLifecycle = (event: OrchestrationLifecycleEvent) => {
      try {
        context.broadcast("subagent-lifecycle", { sessionKey, ...event }, { dropIfSlow: true });
      } catch {
        /* broadcast is best-effort */
      }
    };
    try {
      const result = await runTaskLoop(
        {
          task,
          sessionKey,
          agentId: readString(params.agentId),
          workspaceId: readString(params.workspaceId),
          taskLedgerRootId: readString(params.taskLedgerRootId),
          fileHints: readStringArray(params.fileHints),
          acceptance: readStringArray(params.acceptance),
          important: readBoolean(params.important) ?? false,
          includeVerifier: readBoolean(params.includeVerifier),
          templateId: readTemplateId(params),
          leadRole: readString(params.leadRole),
          preferredLeadRole: readString(params.preferredLeadRole),
          maxWorkers: readPositiveInteger(params.maxWorkers),
        },
        cfg,
        {
          spawn: spawnSubagentDirect,
          lifecycle: broadcastLifecycle,
          orchestrationLifecycle: broadcastSubagentLifecycle,
        },
      );
      context.logGateway.info(
        `[role-audit] task_loop.run ${formatControlPlaneActor(actor)} status=${result.status} loopRunId=${result.loopRunId} sessionKey=${sessionKey}`,
      );
      respond(true, { loop: result }, undefined);
    } catch (err) {
      context.logGateway.warn(
        `[role-audit] task_loop.run FAILED ${formatControlPlaneActor(actor)} error=${err instanceof Error ? err.message : String(err)} sessionKey=${sessionKey}`,
      );
      respond(
        false,
        undefined,
        errorShape(
          ErrorCodes.UNAVAILABLE,
          `task_loop.run failed: ${err instanceof Error ? err.message : String(err)}`,
        ),
      );
    }
  },

  "task_loop.status": async ({ params, respond }) => {
    const loopRunId = readString(params.loopRunId);
    if (!loopRunId) {
      respond(
        false,
        undefined,
        errorShape(ErrorCodes.INVALID_REQUEST, 'task_loop.status requires a "loopRunId"'),
      );
      return;
    }
    const loop = getTaskLoopRun(loopRunId);
    if (!loop) {
      respond(
        false,
        undefined,
        errorShape(ErrorCodes.INVALID_REQUEST, `unknown task loop "${loopRunId}"`),
      );
      return;
    }
    respond(true, { loop }, undefined);
  },

  "observability.reportTrace": async ({ params, respond }) => {
    const trace = params.trace as ObservabilityTrace | undefined;
    if (!trace || typeof trace !== "object" || !trace.id) {
      respond(
        false,
        undefined,
        errorShape(
          ErrorCodes.INVALID_REQUEST,
          'observability.reportTrace requires a { trace } object with at least an "id" field',
        ),
      );
      return;
    }
    storeRuntimeTrace(trace);
    respond(true, { ok: true, traceId: trace.id }, undefined);
  },

  "observability.traces": async ({ respond }) => {
    respond(
      true,
      { traces: getRuntimeTraceBuffer(), scorecards: getRuntimeScorecards() },
      undefined,
    );
  },

  "observability.readFrom": async ({ params, respond }) => {
    const sessionKey = readString(params.sessionKey);
    if (!sessionKey) {
      respond(false, undefined, errorShape(ErrorCodes.INVALID_REQUEST, "sessionKey is required"));
      return;
    }
    const invalidIntegerParam = findInvalidIntegerParam(params, ["fromSeq", "toSeq", "limit"]);
    if (invalidIntegerParam) {
      respond(
        false,
        undefined,
        errorShape(ErrorCodes.INVALID_REQUEST, `${invalidIntegerParam} must be an integer`),
      );
      return;
    }
    try {
      const page = await readTrajectoryPage({
        sessionKey,
        fromSeq: readInteger(params.fromSeq),
        toSeq: readInteger(params.toSeq),
        limit: readInteger(params.limit),
      });
      respond(true, page, undefined);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const code =
        error instanceof TrajectoryGatewayRequestError && error.code === "source-too-large"
          ? ErrorCodes.UNAVAILABLE
          : ErrorCodes.INVALID_REQUEST;
      respond(false, undefined, errorShape(code, message));
    }
  },

  "observability.subscribe": async ({ params, respond, client, context }) => {
    const sessionKey = readString(params.sessionKey);
    const connId = client?.connId;
    const invalidIntegerParam = findInvalidIntegerParam(params, ["fromSeq"]);
    const fromSeq = readInteger(params.fromSeq);
    if (!sessionKey || !connId) {
      respond(
        false,
        undefined,
        errorShape(
          ErrorCodes.INVALID_REQUEST,
          "observability.subscribe requires sessionKey and an authenticated connection",
        ),
      );
      return;
    }
    if (invalidIntegerParam || (typeof fromSeq !== "undefined" && fromSeq < 0)) {
      respond(
        false,
        undefined,
        errorShape(ErrorCodes.INVALID_REQUEST, "fromSeq must be a non-negative integer"),
      );
      return;
    }
    try {
      const initial = await readTrajectoryPage({ sessionKey, fromSeq: fromSeq ?? 0, limit: 1 });
      const subscription = subscribeTrajectory({
        connId,
        sessionKey,
        fromSeq: fromSeq ?? 0,
        broadcastToConnIds: context.broadcastToConnIds,
      });
      respond(
        true,
        {
          subscriptionId: subscription.subscriptionId,
          sessionKey,
          fromSeq: subscription.fromSeq,
          nextSeq: initial.nextSeq,
          sourceAvailable: initial.sourceAvailable,
        },
        undefined,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      respond(false, undefined, errorShape(ErrorCodes.INVALID_REQUEST, message));
    }
  },

  "observability.unsubscribe": async ({ respond, client }) => {
    const connId = client?.connId;
    if (!connId) {
      respond(
        false,
        undefined,
        errorShape(ErrorCodes.INVALID_REQUEST, "authenticated connection required"),
      );
      return;
    }
    respond(true, { unsubscribed: unsubscribeTrajectory(connId) }, undefined);
  },

  // ── Memory subsystem ──
  "memory.list": async ({ params, respond }) => {
    if (respondRoleMemoryDisabled(respond, { payload: { cards: [], count: 0 } })) return;
    ensureMemoryCardsLoaded();
    const cards = getMemoryCards({
      scope: readString(params.scope),
      scopeKey: readString(params.scopeKey),
      roleName: readString(params.roleName),
      status: readString(params.status),
      type: readString(params.type),
      sensitivity: readString(params.sensitivity),
      conflictStatus: readString(params.conflictStatus),
    });
    respond(true, { cards, count: cards.length }, undefined);
  },

  "memory.surface": async ({ params, respond, context }) => {
    try {
      const projection = await buildMemorySurface({
        limit: typeof params.limit === "number" ? params.limit : undefined,
        getRuntimeConfig: () => context.getRuntimeConfig(),
      });
      respond(true, projection, undefined);
    } catch (error) {
      respond(
        false,
        undefined,
        errorShape(
          ErrorCodes.UNAVAILABLE,
          `memory.surface failed: ${error instanceof Error ? error.message : String(error)}`,
        ),
      );
    }
  },

  "memory.propose": async ({ params, respond }) => {
    if (respondRoleMemoryDisabled(respond, { write: true })) return;
    const proposal = params.proposal as MemoryProposal | undefined;
    if (!proposal || typeof proposal !== "object" || !proposal.content) {
      respond(
        false,
        undefined,
        errorShape(
          ErrorCodes.INVALID_REQUEST,
          'memory.propose requires a { proposal } object with at least a "content" field',
        ),
      );
      return;
    }
    ensureMemoryCardsLoaded();
    respond(true, proposeMemoryCard(proposal), undefined);
  },

  "memory.previewProposal": async ({ params, respond }) => {
    if (respondRoleMemoryDisabled(respond, { payload: { preview: null } })) return;
    const proposal = params.proposal as MemoryProposal | undefined;
    const operation = readString(params.operation);
    const targetId = readString(params.targetId ?? params.id);
    if (!proposal || typeof proposal !== "object" || (!proposal.content && !targetId)) {
      respond(
        false,
        undefined,
        errorShape(
          ErrorCodes.INVALID_REQUEST,
          "memory.previewProposal requires a { proposal } object with content or a target id",
        ),
      );
      return;
    }
    ensureMemoryCardsLoaded();
    respond(
      true,
      {
        preview: previewMemoryProposal(proposal, {
          operation:
            operation === "create" ||
            operation === "update" ||
            operation === "archive" ||
            operation === "supersede" ||
            operation === "tombstone"
              ? operation
              : undefined,
          targetId,
        }),
      },
      undefined,
    );
  },

  "memory.store": async ({ params, respond }) => {
    if (respondRoleMemoryDisabled(respond, { write: true })) return;
    const proposal = params.proposal as MemoryProposal | undefined;
    if (!proposal || typeof proposal !== "object" || !proposal.content) {
      respond(
        false,
        undefined,
        errorShape(
          ErrorCodes.INVALID_REQUEST,
          'memory.store requires a { proposal } object with at least a "content" field',
        ),
      );
      return;
    }
    ensureMemoryCardsLoaded();
    respond(true, { legacy: true, ...proposeMemoryCard(proposal) }, undefined);
  },

  "memory.update": async ({ params, respond }) => {
    if (respondRoleMemoryDisabled(respond, { write: true })) return;
    const id = readString(params.id);
    if (!id) {
      respond(
        false,
        undefined,
        errorShape(ErrorCodes.INVALID_REQUEST, 'memory.update requires an "id" string'),
      );
      return;
    }
    respond(
      true,
      updateMemoryCard(id, (params.patch ?? params.proposal ?? {}) as Partial<MemoryProposal>),
      undefined,
    );
  },

  "memory.archive": async ({ params, respond }) => {
    if (respondRoleMemoryDisabled(respond, { write: true })) return;
    const id = readString(params.id);
    if (!id) {
      respond(
        false,
        undefined,
        errorShape(ErrorCodes.INVALID_REQUEST, 'memory.archive requires an "id" string'),
      );
      return;
    }
    const tombstone = readBoolean(params.tombstone) === true;
    respond(true, archiveMemoryCard(id, tombstone ? "tombstone" : "archived"), undefined);
  },

  "memory.delete": async ({ params, respond, context }) => {
    const source = readString(params.source);
    const id = readString(params.id);
    if ((source !== "role-memory-card" && source !== "runtime-fact") || !id) {
      respond(
        false,
        undefined,
        errorShape(
          ErrorCodes.INVALID_REQUEST,
          'memory.delete requires source="role-memory-card"|"runtime-fact" and an "id" string',
        ),
      );
      return;
    }
    try {
      const outcome = await deleteMemorySurfaceEntry({
        source: source as MemorySurfaceSource,
        id,
        reason: readString(params.reason),
        getRuntimeConfig: () => context.getRuntimeConfig(),
      });
      if (!outcome.ok) {
        respond(false, undefined, errorShape(ErrorCodes.UNAVAILABLE, outcome.error));
        return;
      }
      respond(true, outcome, undefined);
    } catch (error) {
      respond(
        false,
        undefined,
        errorShape(
          ErrorCodes.UNAVAILABLE,
          `memory.delete failed: ${error instanceof Error ? error.message : String(error)}`,
        ),
      );
    }
  },

  "memory.supersede": async ({ params, respond }) => {
    if (respondRoleMemoryDisabled(respond, { write: true })) return;
    const id = readString(params.id);
    const proposal = params.proposal as MemoryProposal | undefined;
    if (!id || !proposal || typeof proposal !== "object" || !proposal.content) {
      respond(
        false,
        undefined,
        errorShape(ErrorCodes.INVALID_REQUEST, 'memory.supersede requires "id" and { proposal }'),
      );
      return;
    }
    respond(true, supersedeMemoryCard(id, proposal), undefined);
  },

  "memory.conflicts": async ({ params, respond }) => {
    if (respondRoleMemoryDisabled(respond, { payload: { conflicts: [] } })) return;
    respond(
      true,
      { conflicts: listMemoryConflicts({ status: readString(params.status) }) },
      undefined,
    );
  },

  "memory.conflictDetail": async ({ params, respond }) => {
    if (
      respondRoleMemoryDisabled(respond, {
        payload: {
          cards: [],
          proposals: [],
          evidence: [],
          scopePrecedence: [],
          suggestedAction: "reject",
          reasonSummary: ROLE_MEMORY_DISABLED_MESSAGE,
        },
      })
    )
      return;
    const id = readString(params.id);
    if (!id) {
      respond(
        false,
        undefined,
        errorShape(ErrorCodes.INVALID_REQUEST, 'memory.conflictDetail requires "id"'),
      );
      return;
    }
    respond(true, getMemoryConflictDetail(id), undefined);
  },

  "memory.proposals": async ({ params, respond }) => {
    if (respondRoleMemoryDisabled(respond, { payload: { proposals: [] } })) return;
    respond(
      true,
      {
        proposals: listMemoryProposals({
          status: readString(params.status),
          roleName: readString(params.roleName),
          scope: readString(params.scope),
          operation: readString(params.operation),
          decision: readString(params.decision),
          limit: typeof params.limit === "number" ? params.limit : undefined,
        }),
      },
      undefined,
    );
  },

  "memory.review": async ({ params, respond }) => {
    if (respondRoleMemoryDisabled(respond, { write: true })) return;
    const id = readString(params.id);
    const action = readString(params.action);
    if (
      !id ||
      !action ||
      !["approve", "reject", "applyAsCold", "supersede", "merge"].includes(action)
    ) {
      respond(
        false,
        undefined,
        errorShape(ErrorCodes.INVALID_REQUEST, 'memory.review requires "id" and a valid "action"'),
      );
      return;
    }
    respond(
      true,
      reviewMemoryProposalRecord(
        id,
        action as "approve" | "reject" | "applyAsCold" | "supersede" | "merge",
        {
          reason: readString(params.reason),
        },
      ),
      undefined,
    );
  },

  "memory.reviewBatch": async ({ params, respond }) => {
    if (respondRoleMemoryDisabled(respond, { write: true })) return;
    const ids = readStringArray(params.ids ?? params.proposalIds);
    const action = readString(params.action);
    if (
      ids.length === 0 ||
      !action ||
      !["approve", "reject", "applyAsCold", "supersede", "merge"].includes(action)
    ) {
      respond(
        false,
        undefined,
        errorShape(
          ErrorCodes.INVALID_REQUEST,
          'memory.reviewBatch requires "ids" and a valid "action"',
        ),
      );
      return;
    }
    respond(
      true,
      reviewMemoryProposalBatch({
        ids,
        action: action as MemoryReviewAction,
        reason: readString(params.reason),
      }),
      undefined,
    );
  },

  "memory.merge": async ({ params, respond }) => {
    if (respondRoleMemoryDisabled(respond, { write: true })) return;
    respond(
      true,
      mergeMemoryEntries({
        cardIds: readStringArray(params.cardIds),
        proposalIds: readStringArray(params.proposalIds),
        content: readString(params.content),
        roleTags: readStringArray(params.roleTags),
        scope: readString(params.scope) as MemoryProposal["scope"] | undefined,
        scopeKey: readString(params.scopeKey) ?? null,
        reason: readString(params.reason),
      }),
      undefined,
    );
  },

  "memory.mergeDraft": async ({ params, respond }) => {
    if (respondRoleMemoryDisabled(respond, { payload: { draft: null } })) return;
    const suggestedAction = readString(params.suggestedAction);
    respond(
      true,
      buildMemoryMergeDraft({
        cardIds: readStringArray(params.cardIds),
        proposalIds: readStringArray(params.proposalIds),
        content: readString(params.content),
        roleTags: readStringArray(params.roleTags),
        scope: readString(params.scope) as MemoryProposal["scope"] | undefined,
        scopeKey: readString(params.scopeKey) ?? null,
        suggestedAction: suggestedAction === "supersede" ? "supersede" : "merge",
      }),
      undefined,
    );
  },

  "memory.versions": async ({ params, respond }) => {
    if (respondRoleMemoryDisabled(respond, { payload: { versions: [] } })) return;
    const cardId = readString(params.cardId ?? params.id);
    if (!cardId) {
      respond(
        false,
        undefined,
        errorShape(ErrorCodes.INVALID_REQUEST, 'memory.versions requires "cardId"'),
      );
      return;
    }
    respond(
      true,
      {
        versions: listMemoryVersions({
          cardId,
          limit: typeof params.limit === "number" ? params.limit : undefined,
        }),
      },
      undefined,
    );
  },

  "memory.audit": async ({ params, respond }) => {
    if (respondRoleMemoryDisabled(respond, { payload: { events: [] } })) return;
    respond(
      true,
      {
        events: listMemoryAuditEvents({
          cardId: readString(params.cardId),
          action: readString(params.action),
          limit: typeof params.limit === "number" ? params.limit : undefined,
        }),
      },
      undefined,
    );
  },

  "memory.stats": async ({ respond }) => {
    if (respondRoleMemoryDisabled(respond, { payload: { stats: {} } })) return;
    respond(true, { stats: getMemoryStats() }, undefined);
  },

  "memory.policy": async ({ respond }) => {
    if (
      respondRoleMemoryDisabled(respond, {
        payload: { policy: { ...getRoleMemoryPolicy(), enabled: false } },
      })
    )
      return;
    respond(true, { policy: getRoleMemoryPolicy() }, undefined);
  },

  "memory.retentionCandidates": async ({ params, respond }) => {
    if (respondRoleMemoryDisabled(respond, { payload: { candidates: [] } })) return;
    respond(
      true,
      {
        candidates: listMemoryRetentionCandidates({
          roleName: readString(params.roleName),
          limit: typeof params.limit === "number" ? params.limit : undefined,
          includeKeep: readBoolean(params.includeKeep) === true,
        }),
      },
      undefined,
    );
  },

  "memory.retentionPropose": async ({ params, respond }) => {
    if (respondRoleMemoryDisabled(respond, { write: true })) return;
    const action = readString(params.action);
    if (action && !["cold", "archive", "tombstone", "review"].includes(action)) {
      respond(
        false,
        undefined,
        errorShape(
          ErrorCodes.INVALID_REQUEST,
          "memory.retentionPropose action must be cold, archive, tombstone, or review",
        ),
      );
      return;
    }
    respond(
      true,
      proposeMemoryRetention({
        cardId: readString(params.cardId ?? params.id),
        cardIds: readStringArray(params.cardIds),
        roleName: readString(params.roleName),
        action: action as MemoryRetentionAction | undefined,
        limit: typeof params.limit === "number" ? params.limit : undefined,
        reason: readString(params.reason),
      }),
      undefined,
    );
  },

  "memory.evidenceCheck": async ({ params, respond }) => {
    if (
      respondRoleMemoryDisabled(respond, {
        payload: {
          evidence: {
            id: "role-memory-disabled",
            targetKind: "refs",
            targetId: null,
            status: "unchecked",
            refs: [],
            summary: ROLE_MEMORY_DISABLED_MESSAGE,
            checkedAt: new Date().toISOString(),
          },
        },
      })
    )
      return;
    const kind = readString(params.kind);
    respond(
      true,
      checkMemoryEvidence({
        id: readString(params.id),
        kind: kind === "proposal" ? "proposal" : "card",
        refs: Array.isArray(params.refs)
          ? (params.refs as MemoryProposal["evidenceRefs"])
          : undefined,
        content: readString(params.content),
      }),
      undefined,
    );
  },

  "memory.simulateInjection": async ({ params, respond }) => {
    if (
      respondRoleMemoryDisabled(respond, {
        payload: {
          roleName: readString(params.roleName) ?? "",
          pack: {
            budget: {},
            buckets: {},
            estimatedTokens: { total: 0 },
            truncated: false,
            candidateExplanations: [],
          },
          selectedCards: [],
          selectorSnapshot: { disabled: true },
        },
      })
    )
      return;
    const roleName = readString(params.roleName);
    if (!roleName) {
      respond(
        false,
        undefined,
        errorShape(ErrorCodes.INVALID_REQUEST, 'memory.simulateInjection requires "roleName"'),
      );
      return;
    }
    respond(
      true,
      simulateMemoryInjection({
        roleName,
        phase: readString(params.phase) as MemoryPhaseTag | undefined,
        task: readString(params.task ?? params.taskState),
        scope: {
          workspace: readString(params.workspace ?? params.workspaceId),
          sessionKey: readString(params.sessionKey),
          taskId: readString(params.taskId),
        },
      }),
      undefined,
    );
  },

  "memory.health": async ({ respond }) => {
    if (respondRoleMemoryDisabled(respond, { payload: { health: disabledMemoryHealthReport() } }))
      return;
    respond(true, { health: getMemoryHealthReport() }, undefined);
  },

  "memory.governance": async ({ params, respond, context }) => {
    // Runtime-memory governance report (roadmap §D3): 4 signals over the
    // runtime-memory fact store, separate from role-memory (memory.health).
    try {
      const { createRuntimeMemoryRuntimeIntegration } =
        await import("../../runtime-core/memory-runtime-integration.js");
      const { buildHealthReport } = await import("../../runtime-core/memory-governance.js");
      const integration = createRuntimeMemoryRuntimeIntegration({
        config: context.getRuntimeConfig(),
      });
      const { store } = integration.loadStore();
      const facts = store.queryFacts();
      const usage = store.getUsageStats();
      const usageByFact = new Map(usage.map((u) => [u.factId, u]));
      const governanceFacts = facts
        .filter((fact) => "factId" in fact && typeof fact.factId === "string")
        .map((fact) => {
          const typed = fact as {
            factId: string;
            invalid_at?: number;
            subject?: string;
            predicate?: string;
          };
          const stat = usageByFact.get(typed.factId);
          return {
            factId: typed.factId,
            invalidAt: typeof typed.invalid_at === "number" ? typed.invalid_at : undefined,
            lastAccessedAt: stat?.lastAccessedAt,
            accessCount: stat?.count ?? 0,
            subject: typed.subject ?? "unknown",
            predicate: typed.predicate ?? "",
          };
        });
      const limit = readPositiveInteger(params.limit) ?? 0;
      const userId = readString(params.userId) ?? "operator";
      const report = buildHealthReport(userId, {
        facts: limit > 0 ? governanceFacts.slice(0, limit) : governanceFacts,
      });
      respond(true, { report }, undefined);
    } catch (error) {
      respond(
        false,
        undefined,
        errorShape(
          ErrorCodes.UNAVAILABLE,
          `memory.governance failed: ${error instanceof Error ? error.message : String(error)}`,
        ),
      );
    }
  },

  "memory.operatorInspection": async ({ params, respond, context }) => {
    // Read-only sanitized runtime-memory episode inspection for operators.
    // Admin scope: episodes may contain sensitive text, redacted before return.
    try {
      const { inspectRuntimeMemoryForOperator } =
        await import("../../runtime-core/memory-operator-inspection.js");
      const limit = readPositiveInteger(params.limit) ?? 50;
      const inspection = inspectRuntimeMemoryForOperator({
        config: context.getRuntimeConfig(),
        limit: Math.max(1, Math.min(200, limit)),
      });
      respond(true, { inspection }, undefined);
    } catch (error) {
      respond(
        false,
        undefined,
        errorShape(
          ErrorCodes.UNAVAILABLE,
          `memory.operatorInspection failed: ${error instanceof Error ? error.message : String(error)}`,
        ),
      );
    }
  },

  "memory.utilityReport": async ({ params, respond }) => {
    if (
      respondRoleMemoryDisabled(respond, {
        payload: {
          report: {
            roleName: readString(params.roleName),
            generatedAt: new Date().toISOString(),
            dataQuality: "insufficient",
            missingEvidence: [ROLE_MEMORY_DISABLED_MESSAGE],
            sample: { cards: 0, injections: 0, feedback: 0, proposals: 0, conflicts: 0 },
            aggregate: {
              contextPrecisionAtK: null,
              helpfulnessRate: null,
              harmRate: null,
              staleRate: null,
              conflictRate: null,
              reviewAcceptanceRate: null,
              tokenOverheadPerRun: null,
              taskSuccessDelta: null,
            },
            cards: [],
          },
        },
      })
    )
      return;
    respond(
      true,
      {
        report: getMemoryUtilityReport({
          roleName: readString(params.roleName),
          limit: typeof params.limit === "number" ? params.limit : undefined,
        }),
      },
      undefined,
    );
  },

  "memory.evalReport": async ({ params, respond }) => {
    if (
      respondRoleMemoryDisabled(respond, {
        payload: {
          report: {
            roleName: readString(params.roleName),
            generatedAt: new Date().toISOString(),
            dataQuality: "insufficient",
            missingEvidence: [ROLE_MEMORY_DISABLED_MESSAGE],
            sample: { cards: 0, injections: 0, feedback: 0, proposals: 0, conflicts: 0 },
            aggregate: {
              contextPrecisionAtK: null,
              helpfulnessRate: null,
              harmRate: null,
              staleRate: null,
              conflictRate: null,
              reviewAcceptanceRate: null,
              tokenOverheadPerRun: null,
              taskSuccessDelta: null,
            },
            cards: [],
          },
          dryRun: undefined,
        },
      })
    )
      return;
    respond(
      true,
      {
        report: getMemoryUtilityReport({
          roleName: readString(params.roleName),
          limit: typeof params.limit === "number" ? params.limit : undefined,
        }),
        dryRun: readString(params.roleName)
          ? simulateMemoryInjection({
              roleName: readString(params.roleName)!,
              phase: readString(params.phase) as MemoryPhaseTag | undefined,
              task: readString(params.task ?? params.taskState),
              scope: {
                workspace: readString(params.workspace ?? params.workspaceId),
                sessionKey: readString(params.sessionKey),
                taskId: readString(params.taskId),
              },
            })
          : undefined,
      },
      undefined,
    );
  },

  "memory.detail": async ({ params, respond }) => {
    if (respondRoleMemoryDisabled(respond, { payload: { detail: null } })) return;
    const id = readString(params.id);
    if (!id) {
      respond(
        false,
        undefined,
        errorShape(ErrorCodes.INVALID_REQUEST, 'memory.detail requires "id"'),
      );
      return;
    }
    const kind = readString(params.kind);
    respond(
      true,
      getMemoryDetail({
        id,
        kind:
          kind === "card" || kind === "proposal" || kind === "conflict" || kind === "injection"
            ? kind
            : undefined,
      }),
      undefined,
    );
  },

  "memory.restore": async ({ params, respond }) => {
    if (respondRoleMemoryDisabled(respond, { write: true })) return;
    const id = readString(params.id);
    if (!id) {
      respond(
        false,
        undefined,
        errorShape(ErrorCodes.INVALID_REQUEST, 'memory.restore requires "id"'),
      );
      return;
    }
    respond(
      true,
      restoreMemoryCardAsProposal(id, { reason: readString(params.reason) }),
      undefined,
    );
  },

  "memory.resolveConflict": async ({ params, respond }) => {
    if (respondRoleMemoryDisabled(respond, { write: true })) return;
    const id = readString(params.id);
    const resolution = readString(params.resolution);
    if (!id || !resolution) {
      respond(
        false,
        undefined,
        errorShape(
          ErrorCodes.INVALID_REQUEST,
          'memory.resolveConflict requires "id" and "resolution"',
        ),
      );
      return;
    }
    const conflict = resolveMemoryConflict(id, resolution);
    respond(true, { resolved: Boolean(conflict), conflict }, undefined);
  },

  "memory.explainInjection": async ({ params, respond }) => {
    if (respondRoleMemoryDisabled(respond, { payload: { injections: [] } })) return;
    respond(
      true,
      {
        injections: explainMemoryInjection({
          id: readString(params.id),
          roleName: readString(params.roleName),
          sessionKey: readString(params.sessionKey),
          limit: typeof params.limit === "number" ? params.limit : undefined,
        }),
      },
      undefined,
    );
  },

  "memory.feedbackList": async ({ params, respond }) => {
    if (respondRoleMemoryDisabled(respond, { payload: { feedback: [] } })) return;
    respond(
      true,
      {
        feedback: listMemoryFeedback({
          injectionId: readString(params.injectionId),
          cardId: readString(params.cardId),
          roleName: readString(params.roleName),
          outcome: readMemoryFeedbackOutcome(params.outcome),
          limit: typeof params.limit === "number" ? params.limit : undefined,
        }),
      },
      undefined,
    );
  },

  "memory.feedback": async ({ params, respond }) => {
    if (respondRoleMemoryDisabled(respond, { write: true })) return;
    const outcome = readMemoryFeedbackOutcome(params.outcome);
    if (!outcome) {
      respond(
        false,
        undefined,
        errorShape(ErrorCodes.INVALID_REQUEST, 'memory.feedback requires a valid "outcome"'),
      );
      return;
    }
    respond(
      true,
      {
        feedback: recordMemoryFeedback({
          injectionId: readString(params.injectionId),
          cardId: readString(params.cardId),
          roleName: readString(params.roleName),
          outcome,
          taskSuccess: readMemoryTaskSuccess(params.taskSuccess),
          note: readString(params.note),
          actor: { type: "user" },
        }),
      },
      undefined,
    );
  },

  // R3-2.2 "本轮注入了什么": read the sanitized COMPASS memory-injection
  // receipts persisted by recordCompassMemoryInjectionReceipt through the
  // approved ReceiptStore. This is NOT role-memory (memory.explainInjection);
  // it is the runtime pre-reply retrieval receipt read path. The reader never
  // throws (returns [] on any store error), so no role-memory gate applies.
  "memory.injectionReceipts": async ({ params, respond }) => {
    try {
      const { listMemoryInjectionReceipts } =
        await import("../../context-engine/memory-injection-receipt.js");
      const sessionKey = readString(params.sessionKey);
      const receipts = listMemoryInjectionReceipts({
        ...(sessionKey ? { sessionKey } : {}),
        limit: readPositiveInteger(params.limit) ?? 50,
      });
      respond(true, { receipts }, undefined);
    } catch (error) {
      respond(
        false,
        undefined,
        errorShape(
          ErrorCodes.UNAVAILABLE,
          `memory.injectionReceipts failed: ${error instanceof Error ? error.message : String(error)}`,
        ),
      );
    }
  },

  // R3-2.4 proposeFacts confirm queue (read). Lists pending runtime-memory
  // fact candidates awaiting human confirmation. Default-off: when the
  // shadow/proposeFacts flags are off the queue is empty and no store is read.
  "memory.proposeFacts.list": async ({ params, respond, context }) => {
    try {
      const cfg = context.getRuntimeConfig();
      const { resolveRuntimeMemoryFeatureFlags, isRuntimeMemoryTemporalFactCandidate } =
        await import("../../runtime-core/memory-context.js");
      const flags = resolveRuntimeMemoryFeatureFlags(cfg);
      if (!flags.shadow || !flags.proposeFacts) {
        respond(true, { enabled: false, candidates: [] }, undefined);
        return;
      }
      const { createRuntimeMemoryRuntimeIntegration } =
        await import("../../runtime-core/memory-runtime-integration.js");
      const integration = createRuntimeMemoryRuntimeIntegration({ config: cfg });
      const { store } = integration.loadStore();
      const limit = readPositiveInteger(params.limit) ?? 50;
      const candidates = store
        .queryFacts({ verificationStatus: "candidate", limit })
        .filter(isRuntimeMemoryTemporalFactCandidate)
        .map((candidate) => ({
          factId: candidate.factId,
          subject: candidate.subject,
          predicate: candidate.predicate,
          objectSummary: candidate.objectSummary,
          confidence: typeof candidate.confidence === "number" ? candidate.confidence : null,
          source: candidate.source,
          proposedAt: typeof candidate.proposedAt === "number" ? candidate.proposedAt : null,
        }));
      respond(true, { enabled: true, candidates }, undefined);
    } catch (error) {
      respond(
        false,
        undefined,
        errorShape(
          ErrorCodes.UNAVAILABLE,
          `memory.proposeFacts.list failed: ${error instanceof Error ? error.message : String(error)}`,
        ),
      );
    }
  },

  // R3-2.4 proposeFacts confirm (write). Promotes a shadow candidate into a
  // durable human-approved fact through the SINGLE approved composition:
  // assertRuntimeMemoryOwnerConvergence -> promoteRuntimeMemoryFactCandidate ->
  // P0-B appendFact, all inside confirmRuntimeMemoryFactProposal. Fail-closed by
  // the R3-1 E-1 authority ruling: a non-persisting outcome is a legitimate
  // business result (confirmed:false), not an RPC error.
  "memory.proposeFacts.confirm": async ({ params, respond, context }) => {
    const factId = readString(params.factId);
    if (!factId) {
      respond(
        false,
        undefined,
        errorShape(
          ErrorCodes.INVALID_REQUEST,
          'memory.proposeFacts.confirm requires a "factId" string',
        ),
      );
      return;
    }
    try {
      const cfg = context.getRuntimeConfig();
      const { createRuntimeMemoryRuntimeIntegration } =
        await import("../../runtime-core/memory-runtime-integration.js");
      const { confirmRuntimeMemoryFactProposal } =
        await import("../../runtime-core/memory-proposal-shadow.js");
      const { isRuntimeMemoryTemporalFactCandidate } =
        await import("../../runtime-core/memory-context.js");
      const integration = createRuntimeMemoryRuntimeIntegration({ config: cfg });
      const { store } = integration.loadStore();
      const [candidate] = store.queryFacts({ factId, verificationStatus: "candidate", limit: 1 });
      if (!candidate || !isRuntimeMemoryTemporalFactCandidate(candidate)) {
        respond(
          false,
          undefined,
          errorShape(
            ErrorCodes.NOT_FOUND,
            `no pending proposeFacts candidate for factId ${factId}`,
          ),
        );
        return;
      }
      const memorySlotId = readMemorySlotId(cfg);
      const approvedBy = readString(params.approvedBy);
      const result = confirmRuntimeMemoryFactProposal({
        candidate,
        evidenceRefs: [...candidate.evidenceRefs],
        persistence: integration,
        ...(memorySlotId ? { memorySlotId } : {}),
        ...(approvedBy ? { approvedBy } : {}),
      });
      respond(
        true,
        {
          confirmed: result.ok,
          message: result.message,
          ...(result.ok ? { factId: result.fact.factId } : {}),
        },
        undefined,
      );
    } catch (error) {
      respond(
        false,
        undefined,
        errorShape(
          ErrorCodes.UNAVAILABLE,
          `memory.proposeFacts.confirm failed: ${error instanceof Error ? error.message : String(error)}`,
        ),
      );
    }
  },
};
