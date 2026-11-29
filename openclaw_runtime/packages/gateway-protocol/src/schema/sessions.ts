// Gateway Protocol schema module defines protocol validation shapes.
import { Type, type TSchema } from "typebox";
import { PluginJsonValueSchema } from "./plugins.js";
import { NonEmptyString, SessionLabelString } from "./primitives.js";

/**
 * Session protocol schemas.
 *
 * These requests and results cover transcript discovery, lifecycle control,
 * compaction checkpoints, per-session plugin state, and usage reporting. The
 * schemas are shared by dashboard, CLI, ACP, and gateway RPC callers.
 */

/** Reason a compaction checkpoint was created. */
export const SessionCompactionCheckpointReasonSchema = Type.Union([
  Type.Literal("manual"),
  Type.Literal("auto-threshold"),
  Type.Literal("overflow-retry"),
  Type.Literal("timeout-retry"),
]);

/** Start/end event emitted while a session compaction operation runs. */
export const SessionOperationEventSchema = Type.Object(
  {
    operationId: NonEmptyString,
    operation: Type.Literal("compact"),
    phase: Type.Union([Type.Literal("start"), Type.Literal("end")]),
    sessionKey: NonEmptyString,
    agentId: Type.Optional(NonEmptyString),
    ts: Type.Integer({ minimum: 0 }),
    completed: Type.Optional(Type.Boolean()),
    reason: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);

/** Reference to the transcript location before or after compaction. */
export const SessionCompactionTranscriptReferenceSchema = Type.Object(
  {
    sessionId: NonEmptyString,
    sessionFile: Type.Optional(NonEmptyString),
    leafId: Type.Optional(NonEmptyString),
    entryId: Type.Optional(NonEmptyString),
  },
  { additionalProperties: false },
);

/** Stored compaction checkpoint metadata for branching or restoring a session. */
export const SessionCompactionCheckpointSchema = Type.Object(
  {
    checkpointId: NonEmptyString,
    sessionKey: NonEmptyString,
    sessionId: NonEmptyString,
    createdAt: Type.Integer({ minimum: 0 }),
    reason: SessionCompactionCheckpointReasonSchema,
    tokensBefore: Type.Optional(Type.Integer({ minimum: 0 })),
    tokensAfter: Type.Optional(Type.Integer({ minimum: 0 })),
    summary: Type.Optional(Type.String()),
    firstKeptEntryId: Type.Optional(NonEmptyString),
    details: Type.Optional(Type.Unknown()),
    preCompaction: SessionCompactionTranscriptReferenceSchema,
    postCompaction: SessionCompactionTranscriptReferenceSchema,
  },
  { additionalProperties: false },
);

export const CompressionArtifactQualitySchema = Type.Object(
  {
    score: Type.Number({ minimum: 0, maximum: 1 }),
    level: Type.Union([Type.Literal("high"), Type.Literal("medium"), Type.Literal("low")]),
    fieldCoverage: Type.Number({ minimum: 0, maximum: 1 }),
    evidenceCoverage: Type.Number({ minimum: 0, maximum: 1 }),
    artifactTokens: Type.Integer({ minimum: 0 }),
    projectionTokens: Type.Integer({ minimum: 0 }),
    warnings: Type.Array(Type.String()),
  },
  { additionalProperties: false },
);

export const CompressionEvidenceRefSchema = Type.Object(
  {
    type: Type.Union([
      Type.Literal("session"),
      Type.Literal("trace"),
      Type.Literal("file"),
      Type.Literal("tool"),
      Type.Literal("task_ledger"),
      Type.Literal("clawgraph"),
      Type.Literal("manual"),
      Type.Literal("archive"),
      Type.Literal("cvk"),
      Type.Literal("other"),
      Type.String(),
    ]),
    ref: NonEmptyString,
    label: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);

export const CompressionFactSchema = Type.Object(
  {
    text: Type.String(),
    evidenceRefs: Type.Array(CompressionEvidenceRefSchema),
  },
  { additionalProperties: false },
);

function SemanticAtomVariantSchema(severity: TSchema, status: TSchema, evidenceRefs: TSchema) {
  return Type.Object(
    {
      id: NonEmptyString,
      type: Type.Union([
        Type.Literal("goal"),
        Type.Literal("latest_user_ask"),
        Type.Literal("decision"),
        Type.Literal("constraint"),
        Type.Literal("failed_attempt"),
        Type.Literal("entity"),
        Type.Literal("next_action"),
        Type.Literal("outcome"),
        Type.Literal("safety_boundary"),
      ]),
      canonicalIdentity: NonEmptyString,
      severity,
      confidence: Type.Number({ minimum: 0, maximum: 1 }),
      scope: NonEmptyString,
      polarity: Type.Union([
        Type.Literal("positive"),
        Type.Literal("negative"),
        Type.Literal("neutral"),
      ]),
      status,
      text: Type.String(),
      evidenceRefs,
      supersedes: Type.Optional(Type.Array(NonEmptyString)),
      conflicts: Type.Optional(Type.Array(NonEmptyString)),
      updatedAt: Type.Optional(Type.Integer({ minimum: 0 })),
      source: Type.Optional(
        Type.Object(
          {
            kind: Type.Union([
              Type.Literal("summary"),
              Type.Literal("message"),
              Type.Literal("ledger"),
              Type.Literal("cvk"),
              Type.Literal("archive"),
            ]),
            ref: NonEmptyString,
          },
          { additionalProperties: false },
        ),
      ),
    },
    { additionalProperties: false },
  );
}

export const CompressionSemanticAtomSchema = Type.Union([
  SemanticAtomVariantSchema(
    Type.Literal("critical"),
    Type.Literal("verified"),
    Type.Array(CompressionEvidenceRefSchema, { minItems: 1 }),
  ),
  SemanticAtomVariantSchema(
    Type.Union([Type.Literal("important"), Type.Literal("nice_to_have")]),
    Type.Literal("verified"),
    Type.Array(CompressionEvidenceRefSchema),
  ),
  SemanticAtomVariantSchema(
    Type.Union([Type.Literal("critical"), Type.Literal("important"), Type.Literal("nice_to_have")]),
    Type.Union([Type.Literal("unverified"), Type.Literal("stale"), Type.Literal("superseded")]),
    Type.Array(CompressionEvidenceRefSchema),
  ),
]);

export const CompressionArtifactSchema = Type.Object(
  {
    schemaVersion: Type.Literal(1),
    objective: Type.String(),
    constraints: Type.Array(CompressionFactSchema),
    currentState: Type.String(),
    done: Type.Array(CompressionFactSchema),
    inProgress: Type.Array(CompressionFactSchema),
    blocked: Type.Array(CompressionFactSchema),
    decisions: Type.Array(CompressionFactSchema),
    filesTouched: Type.Array(CompressionFactSchema),
    testsRun: Type.Array(CompressionFactSchema),
    failedAttempts: Type.Array(CompressionFactSchema),
    deviations: Type.Array(CompressionFactSchema),
    nextAction: Type.String(),
    reviewNeeded: Type.Array(CompressionFactSchema),
    evidenceRefs: Type.Array(CompressionEvidenceRefSchema),
    unverifiedClaims: Type.Array(Type.String()),
    quality: CompressionArtifactQualitySchema,
    tier: Type.Optional(Type.String()),
    strategy: Type.Optional(Type.String()),
    compressionRatio: Type.Optional(Type.Number({ minimum: 0 })),
    tokensBefore: Type.Optional(Type.Integer({ minimum: 0 })),
    tokensAfter: Type.Optional(Type.Integer({ minimum: 0 })),
    rehydratedFiles: Type.Optional(Type.Array(Type.String())),
    staleExcludedCount: Type.Optional(Type.Integer({ minimum: 0 })),
    causalAnchorCount: Type.Optional(Type.Integer({ minimum: 0 })),
    warnings: Type.Optional(Type.Array(Type.String())),
    semanticAtoms: Type.Optional(Type.Array(CompressionSemanticAtomSchema)),
  },
  { additionalProperties: false },
);

/** Lists sessions with optional scope, activity, label, and preview filters. */
export const SessionsListParamsSchema = Type.Object(
  {
    /**
     * Maximum rows to return. Omitted Gateway RPC calls use a bounded default
     * to keep large session stores from monopolizing the event loop.
     */
    limit: Type.Optional(Type.Integer({ minimum: 1 })),
    offset: Type.Optional(Type.Integer({ minimum: 0 })),
    activeMinutes: Type.Optional(Type.Integer({ minimum: 1 })),
    includeGlobal: Type.Optional(Type.Boolean()),
    includeUnknown: Type.Optional(Type.Boolean()),
    /**
     * Limit returned agent-scoped rows to agents currently present in config.
     * Broad disk discovery remains the default for recovery/ACP consumers.
     */
    configuredAgentsOnly: Type.Optional(Type.Boolean()),
    /**
     * Read first 8KB of each session transcript to derive title from first user message.
     * Performs a file read per session - use `limit` to bound result set on large stores.
     */
    includeDerivedTitles: Type.Optional(Type.Boolean()),
    /**
     * Read last 16KB of each session transcript to extract most recent message preview.
     * Performs a file read per session - use `limit` to bound result set on large stores.
     */
    includeLastMessage: Type.Optional(Type.Boolean()),
    label: Type.Optional(SessionLabelString),
    spawnedBy: Type.Optional(NonEmptyString),
    agentId: Type.Optional(NonEmptyString),
    search: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);

/** Repairs or removes invalid session records from the selected agent scope. */
export const SessionsCleanupParamsSchema = Type.Object(
  {
    agent: Type.Optional(NonEmptyString),
    allAgents: Type.Optional(Type.Boolean()),
    enforce: Type.Optional(Type.Boolean()),
    activeKey: Type.Optional(NonEmptyString),
    fixMissing: Type.Optional(Type.Boolean()),
    fixDmScope: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false },
);

/** Reads short previews for selected session keys. */
export const SessionsPreviewParamsSchema = Type.Object(
  {
    keys: Type.Array(NonEmptyString, { minItems: 1 }),
    limit: Type.Optional(Type.Integer({ minimum: 1 })),
    maxChars: Type.Optional(Type.Integer({ minimum: 20 })),
  },
  { additionalProperties: false },
);

/** Describes one session and optional derived title/last-message previews. */
export const SessionsDescribeParamsSchema = Type.Object(
  {
    key: NonEmptyString,
    identityOnly: Type.Optional(Type.Boolean()),
    includeArchived: Type.Optional(Type.Boolean()),
    referenceHistory: Type.Optional(Type.Boolean()),
    expectedSessionGeneration: Type.Optional(NonEmptyString),
    includeDerivedTitles: Type.Optional(Type.Boolean()),
    includeLastMessage: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false },
);

/** Resolves a session by key, raw session id, label, or parent/agent scope. */
export const SessionsResolveParamsSchema = Type.Object(
  {
    key: Type.Optional(NonEmptyString),
    sessionId: Type.Optional(NonEmptyString),
    label: Type.Optional(SessionLabelString),
    agentId: Type.Optional(NonEmptyString),
    spawnedBy: Type.Optional(NonEmptyString),
    includeGlobal: Type.Optional(Type.Boolean()),
    includeUnknown: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false },
);

/** Creates or adopts a session with optional model, label, and parent linkage. */
export const SessionsCreateParamsSchema = Type.Object(
  {
    key: Type.Optional(NonEmptyString),
    agentId: Type.Optional(NonEmptyString),
    label: Type.Optional(SessionLabelString),
    model: Type.Optional(NonEmptyString),
    parentSessionKey: Type.Optional(NonEmptyString),
    emitCommandHooks: Type.Optional(Type.Boolean()),
    task: Type.Optional(Type.String()),
    message: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);

/**
 * Forks a new session from the current active transcript branch of a parent.
 *
 * `fromLeafId` (#180) selects a fork point inside the parent transcript instead
 * of its tip; omitting it preserves the original whole-session fork. An id that
 * does not exist on the parent transcript — or that has no assistant turn at or
 * before it — is rejected (fail closed), never silently retried against the tip.
 */
export const SessionsForkParamsSchema = Type.Object(
  {
    key: NonEmptyString,
    agentId: Type.Optional(NonEmptyString),
    label: Type.Optional(SessionLabelString),
    fromLeafId: Type.Optional(NonEmptyString),
  },
  { additionalProperties: false },
);

/** Sends one message into an existing session. */
export const SessionsSendParamsSchema = Type.Object(
  {
    key: NonEmptyString,
    collaboration: Type.Optional(Type.Unknown()),
    expectedSessionId: Type.Optional(NonEmptyString),
    expectedRunId: Type.Optional(NonEmptyString),
    requesterSessionKey: Type.Optional(NonEmptyString),
    expectedRequesterSessionId: Type.Optional(NonEmptyString),
    workspaceId: Type.Optional(NonEmptyString),
    workspaceDir: Type.Optional(NonEmptyString),
    agentId: Type.Optional(NonEmptyString),
    message: Type.String(),
    thinking: Type.Optional(Type.String()),
    attachments: Type.Optional(Type.Array(Type.Unknown())),
    timeoutMs: Type.Optional(Type.Integer({ minimum: 0 })),
    idempotencyKey: Type.Optional(NonEmptyString),
  },
  { additionalProperties: false },
);

/** Subscribes a client to live message updates for one session. */
export const SessionsMessagesSubscribeParamsSchema = Type.Object(
  {
    key: NonEmptyString,
    agentId: Type.Optional(NonEmptyString),
  },
  { additionalProperties: false },
);

/** Removes a live message subscription for one session. */
export const SessionsMessagesUnsubscribeParamsSchema = Type.Object(
  {
    key: NonEmptyString,
    agentId: Type.Optional(NonEmptyString),
  },
  { additionalProperties: false },
);

/** Aborts the active or named run for a session. */
export const SessionsAbortParamsSchema = Type.Object(
  {
    key: Type.Optional(NonEmptyString),
    runId: Type.Optional(NonEmptyString),
    agentId: Type.Optional(NonEmptyString),
  },
  { additionalProperties: false },
);

/**
 * Stops all runtime activity owned by one session generation without mutating
 * the session store or transcript.
 */
export const SessionsStopParamsSchema = Type.Object(
  {
    key: NonEmptyString,
    agentId: Type.Optional(NonEmptyString),
    expectedSessionId: Type.Optional(NonEmptyString),
  },
  { additionalProperties: false },
);

/** Result returned after the session stop pipeline drains. */
export const SessionsStopResultSchema = Type.Object(
  {
    ok: Type.Literal(true),
    key: NonEmptyString,
  },
  { additionalProperties: false },
);

/** Mutable per-session preferences and routing metadata. */
export const SessionsPatchParamsSchema = Type.Object(
  {
    key: NonEmptyString,
    expectedSessionId: Type.Optional(NonEmptyString),
    workspaceDir: Type.Optional(NonEmptyString),
    agentId: Type.Optional(NonEmptyString),
    label: Type.Optional(Type.Union([SessionLabelString, Type.Null()])),
    thinkingLevel: Type.Optional(Type.Union([NonEmptyString, Type.Null()])),
    fastMode: Type.Optional(Type.Union([Type.Boolean(), Type.Null()])),
    verboseLevel: Type.Optional(Type.Union([NonEmptyString, Type.Null()])),
    traceLevel: Type.Optional(Type.Union([NonEmptyString, Type.Null()])),
    reasoningLevel: Type.Optional(Type.Union([NonEmptyString, Type.Null()])),
    responseUsage: Type.Optional(
      Type.Union([
        Type.Literal("off"),
        Type.Literal("tokens"),
        Type.Literal("full"),
        // Backward compat with older clients/stores.
        Type.Literal("on"),
        Type.Null(),
      ]),
    ),
    elevatedLevel: Type.Optional(Type.Union([NonEmptyString, Type.Null()])),
    execHost: Type.Optional(Type.Union([NonEmptyString, Type.Null()])),
    execSecurity: Type.Optional(Type.Union([NonEmptyString, Type.Null()])),
    execAsk: Type.Optional(Type.Union([NonEmptyString, Type.Null()])),
    execNode: Type.Optional(Type.Union([NonEmptyString, Type.Null()])),
    model: Type.Optional(Type.Union([NonEmptyString, Type.Null()])),
    spawnedBy: Type.Optional(Type.Union([NonEmptyString, Type.Null()])),
    spawnedWorkspaceDir: Type.Optional(Type.Union([NonEmptyString, Type.Null()])),
    spawnedCwd: Type.Optional(Type.Union([NonEmptyString, Type.Null()])),
    spawnDepth: Type.Optional(Type.Union([Type.Integer({ minimum: 0 }), Type.Null()])),
    subagentRole: Type.Optional(
      Type.Union([Type.Literal("orchestrator"), Type.Literal("leaf"), Type.Null()]),
    ),
    subagentControlScope: Type.Optional(
      Type.Union([Type.Literal("children"), Type.Literal("none"), Type.Null()]),
    ),
    inheritedToolAllow: Type.Optional(Type.Union([Type.Array(NonEmptyString), Type.Null()])),
    inheritedToolDeny: Type.Optional(Type.Union([Type.Array(NonEmptyString), Type.Null()])),
    sendPolicy: Type.Optional(
      Type.Union([Type.Literal("allow"), Type.Literal("deny"), Type.Null()]),
    ),
    groupActivation: Type.Optional(
      Type.Union([Type.Literal("mention"), Type.Literal("always"), Type.Null()]),
    ),
  },
  { additionalProperties: false },
);

/** Updates or clears one plugin namespace value on a session record. */
export const SessionsPluginPatchParamsSchema = Type.Object(
  {
    key: NonEmptyString,
    pluginId: NonEmptyString,
    namespace: NonEmptyString,
    value: Type.Optional(PluginJsonValueSchema),
    unset: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false },
);

/** Result returned after patching session plugin state. */
export const SessionsPluginPatchResultSchema = Type.Object(
  {
    ok: Type.Literal(true),
    key: NonEmptyString,
    value: Type.Optional(PluginJsonValueSchema),
  },
  { additionalProperties: false },
);

/** Resets a session to a new or reset transcript state. */
export const SessionsResetParamsSchema = Type.Object(
  {
    key: NonEmptyString,
    agentId: Type.Optional(NonEmptyString),
    reason: Type.Optional(Type.Union([Type.Literal("new"), Type.Literal("reset")])),
  },
  { additionalProperties: false },
);

/** Deletes a session record and optionally its transcript. */
export const SessionsDeleteParamsSchema = Type.Object(
  {
    key: NonEmptyString,
    agentId: Type.Optional(NonEmptyString),
    deleteTranscript: Type.Optional(Type.Boolean()),
    // Caller-generated durable operation id for the delete operation journal.
    // The Electron mirror gate is released only after the matching committed receipt.
    operationId: NonEmptyString,
    // Internal control: when false, still unbind thread bindings but skip hook emission.
    emitLifecycleHooks: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false },
);

/** Archives one live session behind the runtime lifecycle fence. */
export const SessionsArchiveParamsSchema = Type.Object(
  {
    key: NonEmptyString,
    agentId: Type.Optional(NonEmptyString),
    operationId: NonEmptyString,
    label: Type.Optional(NonEmptyString),
    originalWorkspaceId: Type.Optional(Type.Union([NonEmptyString, Type.Null()])),
    originalFolderId: Type.Optional(Type.Union([NonEmptyString, Type.Null()])),
  },
  { additionalProperties: false },
);

/** Restores one archived session with a fresh physical generation. */
export const SessionsRestoreParamsSchema = Type.Object(
  {
    key: NonEmptyString,
    expectedSessionGeneration: Type.Optional(NonEmptyString),
    agentId: Type.Optional(NonEmptyString),
    operationId: NonEmptyString,
  },
  { additionalProperties: false },
);

/** Immutable receipt returned after archive/restore mutation commit. */
export const SessionsMutationReceiptSchema = Type.Object(
  {
    ok: Type.Literal(true),
    key: NonEmptyString,
    operationId: NonEmptyString,
    journalState: Type.Literal("runtime_committed"),
  },
  { additionalProperties: true },
);

/** Requests manual compaction for a session transcript. */
export const SessionsCompactParamsSchema = Type.Object(
  {
    key: NonEmptyString,
    expectedSessionId: Type.Optional(NonEmptyString),
    agentId: Type.Optional(NonEmptyString),
    maxLines: Type.Optional(Type.Integer({ minimum: 1 })),
    customInstructions: Type.Optional(Type.String()),
    force: Type.Optional(Type.Boolean()),
    /**
     * #178: keep this transcript entry (and everything after it) verbatim,
     * summarizing the older entries. Reserved for located compaction; the
     * public entry point is `sessions.compactRange`. An id that is absent,
     * off-branch, or not a valid cut point fails closed.
     */
    keepFromEntryId: Type.Optional(NonEmptyString),
  },
  { additionalProperties: false },
);

/**
 * #178: summarizes one located stretch of a session transcript, keeping the
 * untouched side verbatim. `toLeafId` folds the head (through that entry) into
 * the summary; `fromLeafId` keeps that entry (and everything after it) verbatim
 * and summarizes the older entries. Exactly one of the two must be supplied; an
 * id that is absent, off-branch, or not a valid cut point is rejected.
 */
export const SessionsCompactRangeParamsSchema = Type.Object(
  {
    key: NonEmptyString,
    expectedSessionId: Type.Optional(NonEmptyString),
    agentId: Type.Optional(NonEmptyString),
    customInstructions: Type.Optional(Type.String()),
    toLeafId: Type.Optional(NonEmptyString),
    fromLeafId: Type.Optional(NonEmptyString),
  },
  { additionalProperties: false },
);

/** Reads manual compaction availability and context pressure for one session. */
export const SessionsCompactionStatusParamsSchema = Type.Object(
  {
    key: NonEmptyString,
    agentId: Type.Optional(NonEmptyString),
  },
  { additionalProperties: false },
);

/** Reads recent compaction checkpoints as a lightweight history. */
export const SessionsCompactionHistoryParamsSchema = Type.Object(
  {
    key: NonEmptyString,
    agentId: Type.Optional(NonEmptyString),
    limit: Type.Optional(Type.Integer({ minimum: 1 })),
  },
  { additionalProperties: false },
);

export const SessionsCompactionHistoryEntrySchema = Type.Object(
  {
    id: NonEmptyString,
    timestamp: Type.Integer({ minimum: 0 }),
    summary: Type.Optional(Type.String()),
    tokensBefore: Type.Optional(Type.Integer({ minimum: 0 })),
    tokensAfter: Type.Optional(Type.Integer({ minimum: 0 })),
    firstKeptEntryId: Type.Optional(NonEmptyString),
    trigger: SessionCompactionCheckpointReasonSchema,
    quality: Type.Optional(CompressionArtifactQualitySchema),
    artifactTokens: Type.Optional(Type.Integer({ minimum: 0 })),
    projectionTokens: Type.Optional(Type.Integer({ minimum: 0 })),
    evidenceCoverage: Type.Optional(Type.Number({ minimum: 0, maximum: 1 })),
    unverifiedCount: Type.Optional(Type.Integer({ minimum: 0 })),
    warnings: Type.Optional(Type.Array(Type.String())),
  },
  { additionalProperties: false },
);

export const SessionsCompactionStatusResultSchema = Type.Object(
  {
    ok: Type.Literal(true),
    key: NonEmptyString,
    available: Type.Boolean(),
    canCompact: Type.Boolean(),
    inProgress: Type.Boolean(),
    reason: Type.Optional(Type.String()),
    usedTokens: Type.Optional(Type.Integer({ minimum: 0 })),
    maxTokens: Type.Optional(Type.Integer({ minimum: 1 })),
    remainingTokens: Type.Optional(Type.Integer({ minimum: 0 })),
    pressure: Type.Union([
      Type.Literal("unknown"),
      Type.Literal("low"),
      Type.Literal("medium"),
      Type.Literal("high"),
    ]),
    lastCompaction: Type.Optional(SessionsCompactionHistoryEntrySchema),
    truncatedMessageCount: Type.Integer({ minimum: 0 }),
    warnings: Type.Array(Type.String()),
  },
  { additionalProperties: false },
);

export const SessionsCompactionHistoryResultSchema = Type.Object(
  {
    ok: Type.Literal(true),
    key: NonEmptyString,
    entries: Type.Array(SessionsCompactionHistoryEntrySchema),
  },
  { additionalProperties: false },
);

export const ArchiveHandleSchema = Type.Object(
  {
    uri: NonEmptyString,
    checksum: NonEmptyString,
    byteLength: Type.Integer({ minimum: 0 }),
    source: Type.Optional(Type.Record(Type.String(), Type.Unknown())),
    createdAt: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);

export const SessionRecallDiagnosticSchema = Type.Object(
  {
    code: NonEmptyString,
    message: Type.String(),
    ref: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);

export const SessionsRecallOriginalParamsSchema = Type.Object(
  {
    key: NonEmptyString,
    agentId: Type.Optional(NonEmptyString),
    archiveHandle: ArchiveHandleSchema,
  },
  { additionalProperties: false },
);

export const SessionsRecallOriginalResultSchema = Type.Object(
  {
    ok: Type.Boolean(),
    payload: Type.Optional(Type.Unknown()),
    archiveHandle: Type.Optional(ArchiveHandleSchema),
    diagnostics: Type.Array(SessionRecallDiagnosticSchema),
  },
  { additionalProperties: false },
);

export const SessionsExpandSelectorParamsSchema = Type.Object(
  {
    key: NonEmptyString,
    agentId: Type.Optional(NonEmptyString),
    resourceId: NonEmptyString,
    selector: NonEmptyString,
    checksum: Type.Optional(NonEmptyString),
  },
  { additionalProperties: false },
);

export const SessionsExpandSelectorResultSchema = Type.Object(
  {
    ok: Type.Boolean(),
    content: Type.Optional(Type.String()),
    resourceId: Type.Optional(Type.String()),
    selector: Type.Optional(Type.String()),
    checksum: Type.Optional(Type.String()),
    diagnostics: Type.Array(SessionRecallDiagnosticSchema),
  },
  { additionalProperties: false },
);

export const SessionsCompressionArtifactParamsSchema = Type.Object(
  {
    key: NonEmptyString,
    agentId: Type.Optional(NonEmptyString),
    checkpointId: Type.Optional(NonEmptyString),
  },
  { additionalProperties: false },
);

export const SessionsRecoveryContextParamsSchema = Type.Object(
  {
    key: NonEmptyString,
    agentId: Type.Optional(NonEmptyString),
    checkpointId: Type.Optional(NonEmptyString),
    budgetTokens: Type.Optional(Type.Integer({ minimum: 1 })),
    purpose: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);

export const SessionsCompressionArtifactResultSchema = Type.Object(
  {
    ok: Type.Literal(true),
    key: NonEmptyString,
    checkpointId: Type.Optional(NonEmptyString),
    artifact: Type.Optional(CompressionArtifactSchema),
    quality: Type.Optional(CompressionArtifactQualitySchema),
    warnings: Type.Array(Type.String()),
  },
  { additionalProperties: false },
);

export const SessionsRecoveryContextResultSchema = Type.Object(
  {
    ok: Type.Literal(true),
    key: NonEmptyString,
    checkpointId: Type.Optional(NonEmptyString),
    context: Type.String(),
    projectionTokens: Type.Integer({ minimum: 0 }),
    artifact: Type.Optional(CompressionArtifactSchema),
    quality: Type.Optional(CompressionArtifactQualitySchema),
    warnings: Type.Array(Type.String()),
  },
  { additionalProperties: false },
);

export const ResumeCheckpointTriggerSchema = Type.Union([
  Type.Literal("compaction"),
  Type.Literal("interrupt"),
  Type.Literal("run_abort"),
  Type.Literal("clawgraph_node_handoff"),
  Type.Literal("audit_fail"),
  Type.Literal("manual_review"),
  Type.Literal("session_rotation"),
  Type.Literal("queue_drain"),
  Type.Literal("guide"),
]);

export const LongTaskInputModeSchema = Type.Union([
  Type.Literal("interrupt"),
  Type.Literal("guide"),
  Type.Literal("queue"),
]);

export const LongTaskEvidenceRefSchema = Type.Object(
  {
    type: Type.String(),
    ref: NonEmptyString,
    label: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);

export const ResumeCheckpointSchema = Type.Object(
  {
    schemaVersion: Type.Literal(1),
    id: Type.Optional(NonEmptyString),
    workspaceId: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    sessionKey: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    agentId: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    trigger: ResumeCheckpointTriggerSchema,
    objective: Type.Optional(Type.String()),
    activeNodeId: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    activeTask: Type.Optional(Type.String()),
    lastConfirmedHandoff: Type.Optional(Type.String()),
    openBlockers: Type.Array(Type.String()),
    decisions: Type.Array(Type.String()),
    deviations: Type.Array(Type.String()),
    filesTouched: Type.Array(Type.String()),
    testsRun: Type.Array(Type.String()),
    nextAction: Type.Optional(Type.String()),
    reviewNeededItems: Type.Array(Type.String()),
    evidenceRefs: Type.Array(LongTaskEvidenceRefSchema),
    createdAt: Type.String(),
    metadata: Type.Optional(Type.Record(Type.String(), PluginJsonValueSchema)),
  },
  { additionalProperties: false },
);

export const LongTaskInterventionEventSchema = Type.Object(
  {
    id: NonEmptyString,
    idempotencyKey: Type.Optional(Type.String()),
    sessionKey: NonEmptyString,
    agentId: Type.Optional(Type.String()),
    workspaceId: Type.Optional(Type.String()),
    runId: Type.Optional(Type.String()),
    traceId: Type.Optional(Type.String()),
    clawGraphRunId: Type.Optional(Type.String()),
    checkpointId: Type.Optional(Type.String()),
    mode: Type.Optional(LongTaskInputModeSchema),
    trigger: ResumeCheckpointTriggerSchema,
    status: Type.String(),
    payload: Type.Record(Type.String(), PluginJsonValueSchema),
    createdAt: Type.Integer({ minimum: 0 }),
    updatedAt: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);

export const LongTaskQueueItemSchema = Type.Object(
  {
    id: NonEmptyString,
    idempotencyKey: Type.Optional(Type.String()),
    text: Type.String(),
    sessionKey: NonEmptyString,
    agentId: Type.Optional(Type.String()),
    workspaceId: Type.Optional(Type.String()),
    status: Type.Union([
      Type.Literal("pending"),
      Type.Literal("draining"),
      Type.Literal("drained"),
      Type.Literal("failed"),
    ]),
    attempts: Type.Integer({ minimum: 0 }),
    lastAttemptAt: Type.Optional(Type.Integer({ minimum: 0 })),
    lastError: Type.Optional(Type.String()),
    drainedAt: Type.Optional(Type.Integer({ minimum: 0 })),
    enqueuedAt: Type.Integer({ minimum: 0 }),
    updatedAt: Type.Integer({ minimum: 0 }),
    source: Type.String(),
    payload: Type.Record(Type.String(), PluginJsonValueSchema),
  },
  { additionalProperties: false },
);

export const LongTaskCheckpointRecordSchema = Type.Object(
  {
    id: NonEmptyString,
    idempotencyKey: Type.Optional(Type.String()),
    sessionKey: NonEmptyString,
    agentId: Type.Optional(Type.String()),
    workspaceId: Type.Optional(Type.String()),
    runId: Type.Optional(Type.String()),
    traceId: Type.Optional(Type.String()),
    clawGraphRunId: Type.Optional(Type.String()),
    trigger: ResumeCheckpointTriggerSchema,
    status: Type.String(),
    checkpoint: ResumeCheckpointSchema,
    archiveHandle: Type.Optional(ArchiveHandleSchema),
    createdAt: Type.Integer({ minimum: 0 }),
    updatedAt: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);

export const SessionsLongTaskControlStatusParamsSchema = Type.Object(
  {
    key: NonEmptyString,
    agentId: Type.Optional(NonEmptyString),
  },
  { additionalProperties: false },
);

export const SessionsLongTaskControlHistoryParamsSchema = Type.Object(
  {
    key: NonEmptyString,
    agentId: Type.Optional(NonEmptyString),
    limit: Type.Optional(Type.Integer({ minimum: 1 })),
    guideReceipt: Type.Optional(Type.Object({
      id: NonEmptyString, workspaceId: NonEmptyString, sessionGeneration: NonEmptyString, runId: NonEmptyString,
    }, { additionalProperties: false })),
  },
  { additionalProperties: false },
);

export const SessionsResumeCheckpointsParamsSchema = Type.Object(
  {
    key: NonEmptyString,
    agentId: Type.Optional(NonEmptyString),
    limit: Type.Optional(Type.Integer({ minimum: 1 })),
  },
  { additionalProperties: false },
);

export const SessionsQueueDrainParamsSchema = Type.Object(
  {
    key: NonEmptyString,
    agentId: Type.Optional(NonEmptyString),
    /** TF-0082 generation guard: refuse draining a post-reset/forked generation. */
    expectedSessionId: Type.Optional(NonEmptyString),
  },
  { additionalProperties: false },
);

export const SessionsRestoreCheckpointParamsSchema = Type.Object(
  {
    key: NonEmptyString,
    expectedSessionId: Type.Optional(NonEmptyString),
    agentId: Type.Optional(NonEmptyString),
    checkpointId: NonEmptyString,
  },
  { additionalProperties: false },
);

export const SessionsLongTaskControlStatusResultSchema = Type.Object(
  {
    ok: Type.Literal(true),
    key: NonEmptyString,
    available: Type.Boolean(),
    queueCount: Type.Integer({ minimum: 0 }),
    latestCheckpoint: Type.Optional(LongTaskCheckpointRecordSchema),
    latestIntervention: Type.Optional(LongTaskInterventionEventSchema),
    warnings: Type.Array(Type.String()),
  },
  { additionalProperties: false },
);

export const SessionsLongTaskControlHistoryResultSchema = Type.Object(
  {
    ok: Type.Literal(true),
    key: NonEmptyString,
    events: Type.Array(LongTaskInterventionEventSchema),
  },
  { additionalProperties: false },
);

export const SessionsResumeCheckpointsResultSchema = Type.Object(
  {
    ok: Type.Literal(true),
    key: NonEmptyString,
    checkpoints: Type.Array(LongTaskCheckpointRecordSchema),
  },
  { additionalProperties: false },
);

export const SessionsRestoreCheckpointResultSchema = Type.Object(
  {
    ok: Type.Literal(true),
    key: NonEmptyString,
    checkpointId: NonEmptyString,
    rolledBackTo: Type.String(),
    mode: Type.Union([
      Type.Literal("legacy_checkpoint_fallback"),
      Type.Literal("event_log_replay"),
    ]),
    evidenceSummary: Type.String(),
  },
  { additionalProperties: false },
);

export const SessionsQueueDrainResultSchema = Type.Object(
  {
    ok: Type.Literal(true),
    key: NonEmptyString,
    drained: Type.Boolean(),
    queueCount: Type.Integer({ minimum: 0 }),
    messageCount: Type.Optional(Type.Integer({ minimum: 0 })),
    reason: Type.Optional(Type.String()),
  },
  { additionalProperties: false },
);

/**
 * TF-0082 owner path 6: read-only yield / goal-wait surface.
 *
 * `sessions_yield` and `goal_wait` stay tool-only for arming (both bind mission,
 * tick, and turn identity from the live run context). This RPC exposes the
 * resulting state so a caller can observe a paused parent or an armed goal wait
 * without polling a subagent roster, and without any new mutation path.
 */
export const SessionsYieldStateParamsSchema = Type.Object(
  {
    key: NonEmptyString,
    agentId: Type.Optional(NonEmptyString),
    /** TF-0082 generation guard: refuse reporting a post-reset/forked generation. */
    expectedSessionId: Type.Optional(NonEmptyString),
  },
  { additionalProperties: false },
);

/**
 * TF-0084 owner path 1: read-only lifecycle ledger.
 *
 * Joins the transitions the lifecycle owners already record (session store,
 * mission runs, goal-wake flows, goal-owned tasks, bash registry, process
 * supervisor, subagent registry) into one ordered list. Each entry names its
 * owner and either carries the generation that owner pinned or declares why the
 * owner records none, so a caller can tell a covered lifecycle from a gap. There
 * is no mutation path and no second session identity source.
 */
export const SessionsLifecycleLedgerParamsSchema = Type.Object(
  {
    key: NonEmptyString,
    agentId: Type.Optional(NonEmptyString),
    /** Generation guard: a mismatch refuses before any owner read. */
    expectedSessionId: Type.Optional(NonEmptyString),
  },
  { additionalProperties: false },
);

const SessionsLifecycleLedgerLineageSchema = Type.Object(
  {
    sessionId: Type.Optional(NonEmptyString),
    runId: Type.Optional(NonEmptyString),
    parentSessionKey: Type.Optional(NonEmptyString),
    ownerEpoch: Type.Optional(NonEmptyString),
    missionId: Type.Optional(NonEmptyString),
  },
  { additionalProperties: false },
);

export const SessionsLifecycleLedgerResultSchema = Type.Object(
  {
    ok: Type.Literal(true),
    key: NonEmptyString,
    sessionId: Type.Union([NonEmptyString, Type.Null()]),
    /** Set when the request was refused; entries and census stay empty. */
    reason: Type.Optional(Type.String()),
    entries: Type.Array(
      Type.Object(
        {
          id: NonEmptyString,
          owner: NonEmptyString,
          subject: NonEmptyString,
          /** The owner's own status token, never a re-worded UI status. */
          transition: NonEmptyString,
          outcome: Type.Optional(NonEmptyString),
          at: Type.Integer({ minimum: 0 }),
          /** Present only when `generationSource` is `owner-pinned`. */
          generation: Type.Optional(NonEmptyString),
          generationSource: NonEmptyString,
          lineage: Type.Optional(SessionsLifecycleLedgerLineageSchema),
        },
        { additionalProperties: false },
      ),
    ),
    census: Type.Object(
      {
        total: Type.Integer({ minimum: 0 }),
        byOwner: Type.Record(Type.String(), Type.Integer({ minimum: 0 })),
        pinnedTransitions: Type.Integer({ minimum: 0 }),
        explainedTransitions: Type.Integer({ minimum: 0 }),
        /** TF-0084 success metric target is 0. */
        unexplainedTransitions: Type.Integer({ minimum: 0 }),
        unjoinedEntries: Type.Integer({ minimum: 0 }),
      },
      { additionalProperties: false },
    ),
    /** Owners whose transitions this projection cannot read, declared not dropped. */
    declaredGaps: Type.Array(
      Type.Object(
        {
          owner: NonEmptyString,
          subject: NonEmptyString,
          reason: NonEmptyString,
        },
        { additionalProperties: false },
      ),
    ),
    capturedAt: Type.Integer({ minimum: 0 }),
  },
  { additionalProperties: false },
);

export const SessionsYieldStateResultSchema = Type.Object(
  {
    ok: Type.Literal(true),
    key: NonEmptyString,
    sessionId: Type.Union([NonEmptyString, Type.Null()]),
    /** Set when the request was refused; the state fields stay empty. */
    reason: Type.Optional(Type.String()),
    yield: Type.Object(
      {
        /** This session's own run is paused by `sessions_yield`. */
        paused: Type.Boolean(),
        runId: Type.Optional(NonEmptyString),
        parentSessionKey: Type.Optional(NonEmptyString),
        /** Generation pin recorded at spawn; a completion may only steer this one. */
        parentSessionId: Type.Optional(NonEmptyString),
        wakeOnDescendantSettle: Type.Boolean(),
        /** Child runs of this session that have not settled yet. */
        pendingChildren: Type.Integer({ minimum: 0 }),
        updatedAt: Type.Optional(Type.Integer({ minimum: 0 })),
      },
      { additionalProperties: false },
    ),
    goalWait: Type.Object(
      {
        armed: Type.Boolean(),
        flowId: Type.Optional(NonEmptyString),
        taskId: Type.Optional(NonEmptyString),
        missionId: Type.Optional(NonEmptyString),
        status: Type.Optional(NonEmptyString),
        turnBarrier: Type.Optional(NonEmptyString),
        runId: Type.Optional(NonEmptyString),
        ownerEpoch: Type.Optional(NonEmptyString),
        timeoutMs: Type.Optional(Type.Integer({ minimum: 0 })),
        updatedAt: Type.Optional(Type.Integer({ minimum: 0 })),
      },
      { additionalProperties: false },
    ),
  },
  { additionalProperties: false },
);

/** Lists compaction checkpoints for one session. */
export const SessionsCompactionListParamsSchema = Type.Object(
  {
    key: NonEmptyString,
    agentId: Type.Optional(NonEmptyString),
  },
  { additionalProperties: false },
);

/** Reads one compaction checkpoint by id. */
export const SessionsCompactionGetParamsSchema = Type.Object(
  {
    key: NonEmptyString,
    agentId: Type.Optional(NonEmptyString),
    checkpointId: NonEmptyString,
  },
  { additionalProperties: false },
);

/** Creates a new branch from a compaction checkpoint. */
export const SessionsCompactionBranchParamsSchema = Type.Object(
  {
    key: NonEmptyString,
    agentId: Type.Optional(NonEmptyString),
    checkpointId: NonEmptyString,
  },
  { additionalProperties: false },
);

/** Restores an existing session to a compaction checkpoint. */
export const SessionsCompactionRestoreParamsSchema = Type.Object(
  {
    key: NonEmptyString,
    expectedSessionId: Type.Optional(NonEmptyString),
    agentId: Type.Optional(NonEmptyString),
    checkpointId: NonEmptyString,
  },
  { additionalProperties: false },
);

/** List response for session compaction checkpoints. */
export const SessionsCompactionListResultSchema = Type.Object(
  {
    ok: Type.Literal(true),
    key: NonEmptyString,
    checkpoints: Type.Array(SessionCompactionCheckpointSchema),
  },
  { additionalProperties: false },
);

/** Get response for a single compaction checkpoint. */
export const SessionsCompactionGetResultSchema = Type.Object(
  {
    ok: Type.Literal(true),
    key: NonEmptyString,
    checkpoint: SessionCompactionCheckpointSchema,
  },
  { additionalProperties: false },
);

/** Branch response with the newly created session key and entry metadata. */
export const SessionsCompactionBranchResultSchema = Type.Object(
  {
    ok: Type.Literal(true),
    sourceKey: NonEmptyString,
    key: NonEmptyString,
    sessionId: NonEmptyString,
    checkpoint: SessionCompactionCheckpointSchema,
    entry: Type.Object(
      {
        sessionId: NonEmptyString,
        updatedAt: Type.Integer({ minimum: 0 }),
      },
      { additionalProperties: true },
    ),
  },
  { additionalProperties: false },
);

/** Restore response with updated session entry metadata. */
export const SessionsCompactionRestoreResultSchema = Type.Object(
  {
    ok: Type.Literal(true),
    key: NonEmptyString,
    sessionId: NonEmptyString,
    checkpoint: SessionCompactionCheckpointSchema,
    entry: Type.Object(
      {
        sessionId: NonEmptyString,
        updatedAt: Type.Integer({ minimum: 0 }),
      },
      { additionalProperties: true },
    ),
  },
  { additionalProperties: false },
);

/** Usage report query across one session, one agent, or all agent sessions. */
export const SessionsUsageParamsSchema = Type.Object(
  {
    /** Specific session key to analyze; if omitted returns sessions for the effective agent. */
    key: Type.Optional(NonEmptyString),
    /** Agent scope for list-style usage queries. */
    agentId: Type.Optional(NonEmptyString),
    /** Explicit all-agent scope for list-style usage queries. */
    agentScope: Type.Optional(Type.Literal("all")),
    /** Start date for range filter (YYYY-MM-DD). */
    startDate: Type.Optional(Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" })),
    /** End date for range filter (YYYY-MM-DD). */
    endDate: Type.Optional(Type.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" })),
    /** How start/end dates should be interpreted. Defaults to UTC when omitted. */
    mode: Type.Optional(
      Type.Union([Type.Literal("utc"), Type.Literal("gateway"), Type.Literal("specific")]),
    ),
    /** Preset range for usage queries when explicit start/end dates are omitted. */
    range: Type.Optional(
      Type.Union([
        Type.Literal("7d"),
        Type.Literal("30d"),
        Type.Literal("90d"),
        Type.Literal("1y"),
        Type.Literal("all"),
      ]),
    ),
    /** Usage row grouping. `family` rolls up known rotated session ids for a logical key. */
    groupBy: Type.Optional(Type.Union([Type.Literal("instance"), Type.Literal("family")])),
    /** Backward-compatible alias for requesting family grouping. */
    includeHistorical: Type.Optional(Type.Boolean()),
    /** UTC offset to use when mode is `specific` (for example, UTC-4 or UTC+5:30). */
    utcOffset: Type.Optional(Type.String({ pattern: "^UTC[+-]\\d{1,2}(?::[0-5]\\d)?$" })),
    /** Maximum sessions to return (default 50). */
    limit: Type.Optional(Type.Integer({ minimum: 1 })),
    /** Include context weight breakdown (systemPromptReport). */
    includeContextWeight: Type.Optional(Type.Boolean()),
  },
  { additionalProperties: false },
);
