import { performance } from "node:perf_hooks";
import { isDeepStrictEqual } from "node:util";
import { getPrincipleVersion, experienceReadPolicy, isConfirmedPrinciple } from "../../knowledge/sekb/types.js";
import { isSekbEnabled } from "../../knowledge/sekb/feature-flags.js";
import { digestOwnerReadContent, evaluateOwnerReadSnapshot } from "../../runtime-core/knowledge-owner-read.js";
import type { OpenClawConfig } from "../../config/types.openclaw.js";
import { getRuntimeConfig } from "../../config/io.js";
import { SekbChatKnowledgeSourceAdapter } from "../../context-engine/chat-knowledge-source-adapters.js";
import { ContextWorkingViewRejectedError } from "../../context-engine/context-working-view-request.js";
import {
  resolveMemoryInjectPilotConfig,
  shouldInjectChatTurnMemory,
} from "../../context-engine/chat-turn-memory-injection.js";
import { isContextEnhancementKillSwitchEngaged } from "../../context-engine/enhancement-kill-switch.js";
import { resolveNativeContextNegotiation } from "../../context-engine/context-orchestrator.js";
import {
  selectExperienceCatalogArm,
  type ExperienceCatalogSelectionRequest,
  type ExperienceCatalogEntry,
} from "../../knowledge/sekb/experience-block-bridge.js";
import {
  projectExperienceCooldown,
  reopenExperienceOpportunities,
  retainExperienceOpportunities,
  recordExperienceOpportunity,
  retainExperienceOrder,
  retainExperienceReadiness,
  experienceHistoryVersion,
  hasOrderedExperienceHistory,
  type ExperienceCooldownPolicy,
  type ExperienceOpportunity,
  type ExperienceOpportunityRead,
  type ExperienceOpportunityWrite,
} from "../../knowledge/sekb/experience-cooldown.js";
import type { OwnerReadSnapshotV1, SourceRefV2 } from "../../runtime-core/knowledge-owner-read.js";
import type { EmbeddedSekbRuntime } from "./sekb-runtime.js";
import type { WorkspaceId } from "../../../../shared/types/identity-scope.js";
import type { ExperienceRequestScope } from "../../../../shared/knowledge/experience.js";
import type { ContextFinalSnapshot } from "../../context-engine/context-final-snapshot.js";

export type ExperienceCatalogRunOptions = Pick<
  ExperienceCatalogSelectionRequest,
  "arm" | "checkpointId" | "phase" | "symptoms" | "seedInput" | "tokenBudget" | "maxItems"
> & {
  /** Frozen library pins; omission reads the active owner library. */
  sources?: readonly SourceRefV2[];
  cooldown?: { policy: ExperienceCooldownPolicy; opportunities: readonly ExperienceOpportunity[] };
};

export async function prepareEmbeddedExperienceCatalog(input: {
  options?: ExperienceCatalogRunOptions;
  cfg?: OpenClawConfig;
  runtime?: EmbeddedSekbRuntime;
  sessionId: string;
  sessionKey?: string;
  workspaceId?: string;
  workspaceDir: string;
  provider: string;
}) {
  const control = input.options;
  if (!control) return undefined;
  const enabled = (cfg?: OpenClawConfig) =>
    Boolean(
      input.runtime &&
      isSekbEnabled(cfg) &&
      input.sessionKey &&
      cfg?.runtime?.contextFamily?.workingView?.enabled &&
      !isContextEnhancementKillSwitchEngaged(cfg) &&
      !resolveNativeContextNegotiation(cfg).memoryPilotDisabled &&
      shouldInjectChatTurnMemory(resolveMemoryInjectPilotConfig(cfg), {
        sessionKey: input.sessionKey,
      }),
    );
  if (!enabled(input.cfg)) return undefined;
  const sourceIds = new Map<string, SourceRefV2>();
  for (const source of control.sources ?? []) {
    const previous = sourceIds.get(source.subjectId);
    if (previous && !isDeepStrictEqual(previous, source))
      throw new Error("EXPERIENCE_CATALOG_CONFLICTING_PIN");
    sourceIds.set(source.subjectId, source);
  }
  const store = input.runtime!.store;
  const identity = {
    sessionId: input.sessionId,
    agentSessionKey: input.sessionKey,
    workspaceId: input.workspaceId,
    workspaceDir: input.workspaceDir,
    egressProviderRefs: [input.provider],
  };
  const adapter = new SekbChatKnowledgeSourceAdapter(store, { cfg: input.cfg, identity });
  const principles = store.query_principles({ status: "active" });
  const entries: ExperienceCatalogEntry[] = [];
  const maintenanceStarted = performance.now();
  const opportunityReads: ExperienceOpportunityRead[] = [];
  const opportunityWrites: ExperienceOpportunityWrite[] = [];
  const ownerReads: Array<{ principleId: string; durationMs: number; returnedBytes: number | null; status: string }> = [];
  const cooldownEnabled = control.cooldown?.policy.enabled === true;
  const managedIds = new Set(principles.filter(principle => principle.metadata.experienceKind === "procedural" &&
    !principle.pinned && principle.criticality !== "critical" && (!control.sources || sourceIds.has(principle.principle_id))).map(principle => principle.principle_id));
  if (cooldownEnabled && managedIds.size && !input.workspaceId) throw new Error("EXPERIENCE_COOLDOWN_WORKSPACE_REQUIRED");
  const historyScope = { workspaceId: input.workspaceId!, sessionId: input.sessionId };
  const historyVersion = cooldownEnabled && managedIds.size ? experienceHistoryVersion(store, historyScope) : undefined;
  const supplied = cooldownEnabled && managedIds.size ? control.cooldown!.opportunities.filter(opportunity => managedIds.has(opportunity.source?.subjectId)) : [];
  const belongsToOwner = (opportunity: ExperienceOpportunity) => managedIds.has(opportunity.source?.subjectId) &&
    opportunity.source.domain === "experience" && opportunity.source.authorityId === "sekb" && opportunity.source.namespaceId === store.get_source_namespace_id();
  let history = cooldownEnabled && managedIds.size ? retainExperienceOpportunities(store, historyScope, supplied, false).filter(belongsToOwner) : [];
  const opportunities = cooldownEnabled && managedIds.size ? await reopenExperienceOpportunities(history,
    input.workspaceId ? { workspaceRoot: input.workspaceDir, requester: { workspaceId: input.workspaceId as WorkspaceId,
      sessionId: input.sessionId, actor: "host", depth: 0 } } : undefined, event => opportunityReads.push(event), store) : [];
  for (const source of new Map(opportunities.map(row => [JSON.stringify(row.source), row.source])).values()) {
    projectExperienceCooldown({ source, procedural: true, currentApplicable: false,
      policy: control.cooldown!.policy, opportunities });
  }
  const observedEntries: Array<{ entry: ExperienceCatalogEntry; applicable: boolean }> = [];
  const cooldown: Array<ReturnType<typeof projectExperienceCooldown> & { readDurationMs: number }> =
    [];
  for (const principle of principles) {
    const pin = sourceIds.get(principle.principle_id);
    if (control.sources && !pin) continue;
    const started = performance.now();
    const read = await adapter.resolve({
      id: principle.principle_id,
      title: principle.title,
      lookup: `sekb:${principle.principle_id}`,
      ...(pin ? { sourceRef: pin } : {}),
    });
    ownerReads.push({ principleId: principle.principle_id, durationMs: performance.now() - started, status: read.status,
      returnedBytes: read.status === "resolved" && read.resolved.ownerSnapshot ? Buffer.byteLength(read.resolved.ownerSnapshot.content, "utf8") : null });
    if (read.status !== "resolved" || !read.resolved.ownerSnapshot) continue;
    const metadata = principle.metadata.catalogCondition as
      | { phase?: unknown; symptom?: unknown }
      | undefined;
    const entry = {
      principle,
      ownerSnapshot: read.resolved.ownerSnapshot,
      ...(typeof metadata?.phase === "string" ? { phase: metadata.phase } : {}),
      ...(typeof metadata?.symptom === "string" ? { symptom: metadata.symptom } : {}),
    };
    if (cooldownEnabled) {
      const applicable =
        selectExperienceCatalogArm({
          ...control,
          arm: "conditional",
          entries: [entry],
          readContext: entry.ownerSnapshot.context,
          namespaceId: store.get_source_namespace_id(),
          providerRef: input.provider,
          tokenBudget: undefined,
          maxItems: undefined,
        }).selectedIds.length > 0;
      const projected = projectExperienceCooldown({
        source: entry.ownerSnapshot.source,
        procedural: principle.metadata.experienceKind === "procedural" && !principle.pinned && principle.criticality !== "critical",
        currentApplicable: applicable,
        policy: control.cooldown!.policy,
        opportunities,
      });
      if (managedIds.has(principle.principle_id)) observedEntries.push({ entry, applicable });
      cooldown.push({ ...projected, readDurationMs: performance.now() - started });
      if (!projected.active) continue;
    }
    entries.push(entry);
  }
  // All reopened source histories must project without a conflict before any new references persist.
  if (cooldownEnabled && managedIds.size) {
    store.write_transaction(() => {
    if (experienceHistoryVersion(store, historyScope) !== historyVersion) throw new Error("EXPERIENCE_OPPORTUNITY_HISTORY_CHANGED");
    const maximum = Math.max(-1, ...opportunities.map(row => row.sequence ?? -1));
    if (maximum >= 0) {
      const started = performance.now();
      const created = retainExperienceOrder(store, historyScope, maximum);
      opportunityWrites.push({ kind: "order", created, durationMs: performance.now() - started, writtenBytes: null });
    }
    history = retainExperienceOpportunities(store, historyScope, supplied, true, event => opportunityWrites.push(event)).filter(belongsToOwner);
    for (const { entry } of observedEntries) {
      const sourceHistory = opportunities.filter(row => isDeepStrictEqual(row.source, entry.ownerSnapshot.source));
      const ready = hasOrderedExperienceHistory(sourceHistory);
      const started = performance.now();
      const created = retainExperienceReadiness(store, historyScope, entry.ownerSnapshot.source, ready);
      opportunityWrites.push({ kind: "order", created, durationMs: performance.now() - started, writtenBytes: null });
    }
    });
  }
  const context = entries[0]?.ownerSnapshot.context;
  // An empty admitted library still selects the no-experience arm and suppresses legacy injection.
  const request = context
    ? {
        ...control,
        entries,
        namespaceId: store.get_source_namespace_id(),
        readContext: context,
        providerRef: input.provider,
      }
    : undefined;
  // The Orchestrator can choose different entries after reserving other memory costs.
  // Validate the pins actually retained in this model call, never a preliminary selection.
  const retainedEntries = (sources: readonly SourceRefV2[]) => sources.map(source => {
    const entry = entries.find(item => isDeepStrictEqual(item.ownerSnapshot.source, source));
    if (!entry) throw new ContextWorkingViewRejectedError(new Error("EXPERIENCE_CATALOG_SOURCE_CHANGED"));
    return entry;
  });
  const validatedSnapshots = new Map<ExperienceCatalogEntry, OwnerReadSnapshotV1>();
  const maintenance = { opportunityReads, ownerReads, durationMs: performance.now() - maintenanceStarted,
    opportunityWrites,
    providerCalls: 0, actualModelTokens: 0, costUsd: null };
  const historyOrderKnown = observedEntries.every(({ entry }) => hasOrderedExperienceHistory(
    opportunities.filter(row => isDeepStrictEqual(entry.ownerSnapshot.source, row.source))));
  const recordOpportunity = (scope: ExperienceRequestScope, snapshot: ContextFinalSnapshot) => {
      if (!cooldownEnabled || !observedEntries.length || !enabled(getRuntimeConfig())) return;
      const observationStarted = performance.now();
      if (scope.sessionId !== input.sessionId || scope.runId !== snapshot.runId || scope.requestId !== snapshot.snapshotId ||
        snapshot.sessionKey !== input.sessionKey) throw new Error("EXPERIENCE_OPPORTUNITY_REQUEST_MISMATCH");
      const selection = snapshot.budget.experienceCatalog;
      const minimumSequence = opportunities.reduce((maximum, row) => Math.max(maximum, row.sequence ?? -1), -1);
      const currentPrinciples = new Map(store.query_principles({ status: "active" }).map(principle => [principle.principle_id, principle]));
      for (const { entry, applicable } of observedEntries) {
        const source = entry.ownerSnapshot.source;
        const current = currentPrinciples.get(source.subjectId);
        if (!current || !isConfirmedPrinciple(current) || getPrincipleVersion(current) !== source.revision ||
          current.metadata.experienceKind !== "procedural" || current.pinned || current.criticality === "critical" ||
          digestOwnerReadContent(JSON.stringify(experienceReadPolicy(current))) !== source.policyEpoch) continue;
        const offered = selection?.offered.some(row => isDeepStrictEqual(row.source, source)) ?? false;
        const selected = offered && (selection?.selected.some(row => row.id === source.subjectId && row.version === source.revision) ?? false);
        const started = performance.now();
        const created = recordExperienceOpportunity(store, { workspaceId: input.workspaceId!, sessionId: input.sessionId },
          { scope, source, applicable, offered, selected, evidenceRefs: [snapshot.snapshotId, snapshot.budgetDigest] }, minimumSequence);
        const durationMs = performance.now() - started;
        maintenance.opportunityWrites.push({ kind: "observation", created: created === true, durationMs, writtenBytes: null,
          ...(created === null ? { status: "order-unverified" as const } : {}) });
      }
      maintenance.durationMs += performance.now() - observationStarted;
  };
  return {
    request,
    cooldown,
    history,
    maintenance,
    // Unreadable imported order cannot safely share the automatic executor sequence yet.
    opportunityCapture: historyOrderKnown ? "ready" : "unknown-history-order",
    recordOpportunity: cooldownEnabled && observedEntries.length && historyOrderKnown ? recordOpportunity : undefined,
    assertCurrent(this: void, sources: readonly SourceRefV2[]) {
      const selectedEntries = retainedEntries(sources);
      if (!selectedEntries.length) return;
      if (!enabled(getRuntimeConfig())) throw new ContextWorkingViewRejectedError(new Error("EXPERIENCE_CATALOG_DISABLED"));
      for (const entry of selectedEntries) {
        const current = store.get_principle(entry.principle.principle_id);
        const snapshot = validatedSnapshots.get(entry) ?? entry.ownerSnapshot;
        if (!isConfirmedPrinciple(current) || getPrincipleVersion(current) !== snapshot.source.revision ||
          digestOwnerReadContent(current.full_content) !== snapshot.source.sourceDigest ||
          digestOwnerReadContent(JSON.stringify(experienceReadPolicy(current))) !== snapshot.source.policyEpoch ||
          evaluateOwnerReadSnapshot(snapshot, snapshot.context, { stage: "prompt", providerRef: input.provider }))
          throw new ContextWorkingViewRejectedError(new Error("EXPERIENCE_CATALOG_SOURCE_CHANGED"));
      }
    },
    async validate(this: void, sources: readonly SourceRefV2[]) {
      const selectedEntries = retainedEntries(sources);
      if (!selectedEntries.length) return;
      const cfg = getRuntimeConfig();
      if (!enabled(cfg))
        throw new ContextWorkingViewRejectedError(new Error("EXPERIENCE_CATALOG_DISABLED"));
      const fresh = new SekbChatKnowledgeSourceAdapter(store, { cfg, identity });
      for (const entry of selectedEntries) {
        const read = await fresh.resolve({
          id: entry.principle.principle_id,
          title: entry.principle.title,
          lookup: `sekb:${entry.principle.principle_id}`,
          sourceRef: entry.ownerSnapshot.source,
        });
        if (
          read.status !== "resolved" ||
          !read.resolved.ownerSnapshot ||
          read.resolved.ownerSnapshot.source.policyEpoch !== entry.ownerSnapshot.source.policyEpoch
        )
          throw new ContextWorkingViewRejectedError(new Error("EXPERIENCE_CATALOG_SOURCE_CHANGED"));
        // Refresh admission lifetime without rewriting the frozen projection or source pin.
        validatedSnapshots.set(entry, read.resolved.ownerSnapshot);
      }
    },
  };
}
