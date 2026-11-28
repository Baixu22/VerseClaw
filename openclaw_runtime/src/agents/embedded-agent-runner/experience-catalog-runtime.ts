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
  type ExperienceCooldownPolicy,
  type ExperienceOpportunity,
} from "../../knowledge/sekb/experience-cooldown.js";
import type { OwnerReadSnapshotV1, SourceRefV2 } from "../../runtime-core/knowledge-owner-read.js";
import type { EmbeddedSekbRuntime } from "./sekb-runtime.js";
import type { WorkspaceId } from "../../../../shared/types/identity-scope.js";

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
  const opportunities = control.cooldown ? await reopenExperienceOpportunities(control.cooldown.opportunities,
    input.workspaceId ? { workspaceRoot: input.workspaceDir, requester: { workspaceId: input.workspaceId as WorkspaceId,
      sessionId: input.sessionId, actor: "host", depth: 0 } } : undefined) : [];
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
    if (control.cooldown) {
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
        procedural: principle.metadata.experienceKind === "procedural",
        currentApplicable: applicable,
        policy: control.cooldown.policy,
        opportunities,
      });
      cooldown.push({ ...projected, readDurationMs: performance.now() - started });
      if (!projected.active) continue;
    }
    entries.push(entry);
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
  return {
    request,
    cooldown,
    assertCurrent(sources: readonly SourceRefV2[]) {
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
    async validate(sources: readonly SourceRefV2[]) {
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
