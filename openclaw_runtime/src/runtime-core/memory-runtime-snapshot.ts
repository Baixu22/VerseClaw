import { clearHybridSearchIndexCache } from "./memory-hybrid-retrieval.js";
import {
  isRuntimeMemoryTemporalFact,
  isRuntimeMemoryTemporalFactCandidate,
  runtimeMemoryFlagEnabled,
  type RuntimeMemoryQueryableFact,
} from "./memory-context.js";
import { createRuntimeMemoryRuntimeIntegration } from "./memory-runtime-integration.js";
import { subscribeRuntimeMemoryChanges } from "./memory-persistence.js";

export type MemoryReadFreshness = {
  loadedAt: number;
  sourceRevision: string | null;
  scope: "sqlite-connection-snapshot" | "unverified";
  stale: boolean;
};

/** A snapshot is current only at an observed owner revision, never indefinitely. */
export function observeMemoryReadFreshness(
  integration: { getReadRevision?: () => string | undefined },
  snapshot?: Pick<MemoryReadFreshness, "loadedAt" | "sourceRevision"> & Partial<Pick<MemoryReadFreshness, "scope" | "stale">>,
): MemoryReadFreshness {
  let revision: string | undefined;
  try { revision = integration.getReadRevision?.(); } catch { /* Unknown stays stale. */ }
  return {
    loadedAt: snapshot?.loadedAt ?? Date.now(),
    sourceRevision: snapshot ? snapshot.sourceRevision : revision ?? null,
    scope: snapshot?.scope ?? ((snapshot ? snapshot.sourceRevision : revision) ? "sqlite-connection-snapshot" : "unverified"),
    stale: !revision || Boolean(snapshot && (snapshot.stale || snapshot.sourceRevision !== revision)),
  };
}

const runtimeMemoryFactsCache = new Map<
  string,
  { facts: readonly RuntimeMemoryQueryableFact[]; freshness: MemoryReadFreshness }
>();
const RUNTIME_MEMORY_FACTS_CACHE_TTL_MS = 30_000;
subscribeRuntimeMemoryChanges(() => clearRuntimeMemoryFactsCache());

/** Load a revision-checked runtime memory snapshot shared by memory_query. */
export function loadRuntimeMemoryFactsSnapshot(
  cfg: unknown,
  cacheKey: string = "default",
): { facts: readonly RuntimeMemoryQueryableFact[]; freshness: MemoryReadFreshness } {
  const unavailable = (): ReturnType<typeof loadRuntimeMemoryFactsSnapshot> => ({
    facts: [], freshness: { loadedAt: Date.now(), sourceRevision: null, scope: "unverified", stale: true },
  });
  if (!runtimeMemoryFlagEnabled(cfg, "persist")) return unavailable();

  try {
    const integration = createRuntimeMemoryRuntimeIntegration({ config: cfg });
    const cached = runtimeMemoryFactsCache.get(cacheKey);
    if (cached && Date.now() - cached.freshness.loadedAt < RUNTIME_MEMORY_FACTS_CACHE_TTL_MS) {
      const freshness = observeMemoryReadFreshness(integration, cached.freshness);
      if (!freshness.stale) return { facts: cached.facts, freshness };
    }
    // The retrieval index is keyed by fact identities/times, so an external
    // edit of the same fact also has to retire the old index projection.
    clearHybridSearchIndexCache();
    const result = integration.loadStore();
    if (result.status !== "loaded") return unavailable();
    const facts = result.store.queryFacts().map(cloneQueryableFact);
    const snapshot = { facts, freshness: observeMemoryReadFreshness(integration,
      result.readSnapshot ?? { loadedAt: Date.now(), sourceRevision: null }) };
    if (!snapshot.freshness.stale) runtimeMemoryFactsCache.set(cacheKey, snapshot);
    return snapshot;
  } catch {
    return unavailable();
  }
}

/** Invalidate both projections after an owner commit or an explicit flush. */
export function clearRuntimeMemoryFactsCache(): void {
  runtimeMemoryFactsCache.clear();
  clearHybridSearchIndexCache();
}

function cloneQueryableFact(fact: unknown): RuntimeMemoryQueryableFact {
  const clone: unknown = structuredClone(fact);
  if (
    isRuntimeMemoryTemporalFact(clone) ||
    isRuntimeMemoryTemporalFactCandidate(clone)
  ) {
    return clone;
  }
  throw new Error("Runtime memory store returned an invalid fact.");
}
