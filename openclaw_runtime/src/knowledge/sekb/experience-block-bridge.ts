import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type {
  ContextBlock,
  ContextBlockSink,
} from "../../context-engine/block.js";
import type { DistillationSuggestion, Principle } from "./types.js";
import {
  canEnterHighTrustContext,
  type ConfirmIntegrityLevel,
  type ConfirmProvenance,
} from "./confirm-provenance.js";
import {
  approxTokenCount,
  experienceReadPolicy,
  getPrincipleVersion,
  isConfirmedPrinciple,
  normalizeTags,
} from "./types.js";
import {
  digestOwnerReadContent,
  evaluateOwnerReadSnapshot,
  type OwnerReadSnapshotV1,
  type ReadAdmissionContextV1,
} from "../../runtime-core/knowledge-owner-read.js";
import { productizeExperienceShadow } from "./experience-shadow-product.js";

/**
 * DCS Stage 5: Bridge between SEKB distillation `confirm_and_save` and the
 * BlockStore `experience` Block.
 *
 * Per DCS v1.6 spec §阶段5 and §P3:
 * - Only `confirm_and_save` confirmed principles write `experience` Blocks
 * - ANTI-8: `suggest_principles_from_trajectories` advisory results MUST NOT
 *   write any Block
 * - `source_system="sekb"`, `mutability="system_managed"`, `compression_depth=0`
 * - `presence = { always_on: false, on_demand: { expand_tool: "context_search",
 *   auto_register: false }, background: true }`
 * - Admission: `confirmed=true`, `confidence=suggestion.confidence`,
 *   `write_origin="handler"`
 */

export const EXPERIENCE_PROJECTION_SCHEMA = "experience-projection/v1";

/**
 * KS-02: stable projection revision derived from canonical principle content.
 * Same principle content + same session always maps to the same block_id, so
 * BlockStore upsert makes confirm retry/concurrency idempotent.
 */
export function experienceProjectionRevision(principle: Principle): string {
  return createHash("sha256").update(principle.full_content).digest("hex").slice(0, 16);
}

export function experienceProjectionBlockId(principle: Principle, sessionId: string): string {
  return `experience:sekb:${EXPERIENCE_PROJECTION_SCHEMA}:${sessionId}:${principle.principle_id}:${experienceProjectionRevision(principle)}`;
}

export interface BuildExperienceBlockParams {
  principle: Principle;
  suggestion: DistillationSuggestion;
  sessionId: string;
  now?: Date;
}

export function buildExperienceBlock(
  params: BuildExperienceBlockParams,
): ContextBlock {
  const now = params.now ?? new Date();
  const principle = params.principle;

  const entities = [
    ...principle.task_types,
    ...principle.context_tags,
  ];

  return {
    block_id: experienceProjectionBlockId(principle, params.sessionId),
    block_type: "experience",
    source_system: "sekb",
    session_id: params.sessionId,
    presence: {
      always_on: false,
      on_demand: { expand_tool: "context_search", auto_register: false },
      background: true,
    },
    entities,
    valid_at: now,
    created_at: now,
    mutability: "system_managed",
    summary: `## Experience\n${principle.title}`,
    full_content: principle.full_content,
    compression_depth: 0,
    entity_extraction_status: "empty",
  };
}

export interface HandleConfirmAndSaveParams {
  principle: Principle;
  suggestion: DistillationSuggestion;
  sessionId: string;
  contextBlockSink?: ContextBlockSink;
  now?: Date;
  integrity?: ConfirmIntegrityLevel;
  provenance?: ConfirmProvenance;
  highTrustEligible?: boolean;
  /**
   * C7-2: optional experience shadow journal. Omitted / enabled:false = zero
   * shadow side effects (production default path unchanged).
   */
  experienceShadow?: {
    workspaceRoot: string;
    enabled: boolean;
    dualWrite?: boolean;
  };
}

export async function handleConfirmAndSave(
  params: HandleConfirmAndSaveParams,
): Promise<{ accepted: boolean; blockId: string } | undefined> {
  if (!params.contextBlockSink) {
    // Shadow-only confirm path: journal experience without production BlockStore write.
    if (params.experienceShadow?.enabled && params.experienceShadow.workspaceRoot) {
      try {
        productizeExperienceShadow({
          workspaceRoot: params.experienceShadow.workspaceRoot,
          enabled: true,
          dualWrite: params.experienceShadow.dualWrite ?? false,
          buildBlock: (build) => buildExperienceBlock(build),
          build: {
            principle: params.principle,
            suggestion: params.suggestion,
            sessionId: params.sessionId,
            now: params.now,
          },
        });
      } catch {
        // best-effort
      }
    }
    return undefined;
  }
  const block = buildExperienceBlock({
    principle: params.principle,
    suggestion: params.suggestion,
    sessionId: params.sessionId,
    now: params.now,
  });
  const integrity = params.integrity ?? "confirmed";
  const highTrust =
    params.highTrustEligible === true ||
    (params.provenance
      ? canEnterHighTrustContext(params.provenance)
      : false);
  // A3: unknown / non-lineage content never gets high-trust always_on presence.
  if (integrity === "high_trust" && !highTrust) {
    return { accepted: false, blockId: block.block_id };
  }
  if (params.provenance && !params.sessionId?.trim()) {
    return { accepted: false, blockId: block.block_id };
  }
  const [result] = await params.contextBlockSink([
    {
      block: {
        ...block,
        // Never promote experience to always_on high-trust without eligibility.
        presence: {
          ...block.presence,
          always_on: highTrust ? block.presence.always_on : false,
          background: true,
        },
      },
      admission: {
        confirmed: true,
        confidence: params.suggestion.confidence,
        write_origin: "handler",
        verification_status: integrity,
        integrity,
        session_id: params.sessionId,
        provenance_source: params.provenance?.sourceSystem ?? "sekb",
        high_trust_eligible: highTrust,
      } as {
        confirmed: boolean;
        confidence: number;
        write_origin: "handler";
        verification_status: string;
        integrity: ConfirmIntegrityLevel;
        session_id: string;
        provenance_source: string;
        high_trust_eligible: boolean;
      },
    },
  ]);

  // C7-2 shadow journal (default-off; never flips production cutover).
  if (params.experienceShadow?.enabled && params.experienceShadow.workspaceRoot) {
    try {
      productizeExperienceShadow({
        workspaceRoot: params.experienceShadow.workspaceRoot,
        enabled: true,
        dualWrite: params.experienceShadow.dualWrite ?? true,
        buildBlock: (build) => buildExperienceBlock(build),
        build: {
          principle: params.principle,
          suggestion: params.suggestion,
          sessionId: params.sessionId,
          now: params.now,
        },
      });
    } catch {
      // Shadow path is best-effort only.
    }
  }

  return result
    ? { accepted: result.accepted, blockId: block.block_id }
    : undefined;
}

export type ExperienceSelectionArm =
  | "no-experience"
  | "full-compliant"
  | "conditional"
  | "random-matched";

export type ExperienceCatalogEntry = {
  principle: Principle;
  ownerSnapshot: OwnerReadSnapshotV1;
  phase?: string;
  symptom?: string;
};

export type ExperienceCatalogSelectionRequest = {
  arm: ExperienceSelectionArm;
  entries: readonly ExperienceCatalogEntry[];
  namespaceId: string;
  readContext: ReadAdmissionContextV1;
  providerRef?: string;
  checkpointId: string;
  phase: string;
  symptoms: readonly string[];
  seedInput?: string;
  tokenBudget?: number;
  maxItems?: number;
  now?: Date;
};

export type ExperienceCatalogSelectedItem = {
  principleId: string;
  version: string;
  title: string;
  charLength: number;
  estimatedTokens: number;
  lengthBucket: "short" | "medium" | "long";
  applicable: boolean;
  phase: string | null;
  symptom: string | null;
  formatted: string;
};

export type ExperienceCatalogSelectionResult = {
  compliantSources: OwnerReadSnapshotV1["source"][];
  arm: ExperienceSelectionArm;
  checkpointId: string;
  seed: string | null;
  compliantCount: number;
  rejectedCount: number;
  selectedIds: string[];
  selectedVersions: Record<string, string>;
  selectedItems: ExperienceCatalogSelectedItem[];
  estimatedTotalTokens: number;
  tokenBudget: number | null;
  unmatchedPairings: Array<{
    principleId: string;
    reason: string;
  }>;
  pairings: Array<{ conditionalId: string; selectedId: string | null; reason: string | null }>;
  formattedInjection: string;
};

function lengthBucketFor(chars: number): "short" | "medium" | "long" {
  if (chars <= 90) return "short";
  if (chars <= 180) return "medium";
  return "long";
}

function isEntryCompliant(
  entry: ExperienceCatalogEntry,
  request: ExperienceCatalogSelectionRequest,
  now: Date,
): boolean {
  const { principle, ownerSnapshot: snapshot } = entry;
  if (
    !snapshot ||
    !isConfirmedPrinciple(principle) ||
    snapshot.source.domain !== "experience" ||
    snapshot.source.authorityId !== "sekb" ||
    snapshot.source.namespaceId !== request.namespaceId ||
    snapshot.source.subjectId !== principle.principle_id ||
    snapshot.source.revision !== getPrincipleVersion(principle) ||
    snapshot.source.sourceDigest !== digestOwnerReadContent(principle.full_content) ||
    snapshot.source.policyEpoch !==
      digestOwnerReadContent(JSON.stringify(experienceReadPolicy(principle))) ||
    snapshot.content !== principle.full_content ||
    snapshot.truncated
  ) {
    return false;
  }
  return (
    evaluateOwnerReadSnapshot(snapshot, request.readContext, {
      stage: "prompt",
      nowMs: now.getTime(),
      providerRef: request.providerRef,
    }) === undefined
  );
}

function isEntryApplicable(
  entry: ExperienceCatalogEntry,
  phase: string,
  symptoms: ReadonlySet<string>,
): boolean {
  const entryPhase = entry.phase?.trim().toLowerCase();
  const entrySymptom = entry.symptom?.trim().toLowerCase();
  if (entryPhase && entryPhase !== phase.trim().toLowerCase()) return false;
  if (entrySymptom && !symptoms.has(entrySymptom)) return false;
  const tags = normalizeTags([...entry.principle.task_types, ...entry.principle.context_tags]);
  return entrySymptom ? true : tags.some((tag) => symptoms.has(tag));
}

function deterministicScore(seed: string, principleId: string, version: string): string {
  return createHash("sha256").update(`${seed}:${principleId}:${version}`).digest("hex");
}

function formatCatalogEntry(principle: Principle, index: number): string {
  return [
    `[Relevant SEKB principle ${index + 1}] ${principle.title}`,
    `Identity: ${principle.principle_id}@${getPrincipleVersion(principle)}`,
    `Condition: ${principle.condition}`,
    `Action: ${principle.action}`,
    `Reason: ${principle.reason}`,
    "---",
  ].join("\n");
}

function packWithinBudget(
  items: ExperienceCatalogSelectedItem[],
  tokenBudget: number | null,
  maxItems: number | null,
): ExperienceCatalogSelectedItem[] {
  const packed: ExperienceCatalogSelectedItem[] = [];
  for (const item of items) {
    if (maxItems !== null && packed.length >= maxItems) break;
    const indexedItem = reindexCatalogItem(item, packed.length);
    if (!fitsCatalogBudget(packed, indexedItem, tokenBudget)) continue;
    packed.push(indexedItem);
  }
  return packed;
}

function fitsCatalogBudget(
  packed: readonly ExperienceCatalogSelectedItem[],
  item: ExperienceCatalogSelectedItem,
  tokenBudget: number | null,
): boolean {
  const text = [...packed.map((entry) => entry.formatted), item.formatted].join("\n");
  return tokenBudget === null || approxTokenCount(text) <= tokenBudget;
}

function reindexCatalogItem(
  item: ExperienceCatalogSelectedItem,
  index: number,
): ExperienceCatalogSelectedItem {
  const formatted = item.formatted.replace(
    /^\[Relevant SEKB principle \d+\]/u,
    `[Relevant SEKB principle ${index + 1}]`,
  );
  return { ...item, formatted, estimatedTokens: approxTokenCount(formatted) };
}

function toSelectedItem(
  entry: ExperienceCatalogEntry,
  applicable: boolean,
  index: number,
): ExperienceCatalogSelectedItem {
  const formatted = formatCatalogEntry(entry.principle, index);
  const charLength = entry.principle.full_content.length;
  return {
    principleId: entry.principle.principle_id,
    version: getPrincipleVersion(entry.principle),
    title: entry.principle.title,
    charLength,
    estimatedTokens: approxTokenCount(formatted),
    lengthBucket: lengthBucketFor(charLength),
    applicable,
    phase: entry.phase ?? null,
    symptom: entry.symptom ?? null,
    formatted,
  };
}

export function selectExperienceCatalogArm(
  request: ExperienceCatalogSelectionRequest,
): ExperienceCatalogSelectionResult {
  const now = request.now ?? new Date();
  if (!Number.isFinite(now.getTime())) throw new Error("Invalid catalog observation time");
  if (!request.namespaceId.trim()) throw new Error("Catalog namespace is required");
  if (!["no-experience", "full-compliant", "conditional", "random-matched"].includes(request.arm)) {
    throw new Error("Unknown experience selection arm");
  }
  for (const limit of [request.tokenBudget, request.maxItems]) {
    if (limit !== undefined && (!Number.isSafeInteger(limit) || limit < 0)) {
      throw new Error("Catalog limits must be nonnegative safe integers");
    }
  }
  const symptoms = new Set(request.symptoms.map((s) => s.trim().toLowerCase()).filter(Boolean));
  const tokenBudget = request.tokenBudget ?? null;
  const maxItems = request.maxItems ?? null;

  const compliant: Array<{ entry: ExperienceCatalogEntry; applicable: boolean }> = [];
  const seen = new Map<string, ExperienceCatalogEntry>();
  let rejectedCount = 0;
  for (const entry of request.entries) {
    if (!isEntryCompliant(entry, request, now)) {
      rejectedCount += 1;
      continue;
    }
    const previous = seen.get(entry.principle.principle_id);
    if (previous) {
      if (
        getPrincipleVersion(previous.principle) !== getPrincipleVersion(entry.principle) ||
        !isDeepStrictEqual(previous.ownerSnapshot.source, entry.ownerSnapshot.source) ||
        previous.phase !== entry.phase ||
        previous.symptom !== entry.symptom
      ) {
        throw new Error(`Conflicting catalog identity: ${entry.principle.principle_id}`);
      }
      continue;
    }
    seen.set(entry.principle.principle_id, entry);
    compliant.push({
      entry,
      applicable: isEntryApplicable(entry, request.phase, symptoms),
    });
  }

  const seed =
    request.arm === "random-matched"
      ? createHash("sha256")
          .update(
            JSON.stringify([
              request.checkpointId,
              request.phase,
              [...symptoms].toSorted(),
              request.seedInput ?? "",
            ]),
          )
          .digest("hex")
          .slice(0, 16)
      : null;

  if (request.arm === "no-experience") {
    return {
      compliantSources: compliant.map(row => structuredClone(row.entry.ownerSnapshot.source)),
      arm: request.arm,
      checkpointId: request.checkpointId,
      seed,
      compliantCount: compliant.length,
      rejectedCount,
      selectedIds: [],
      selectedVersions: {},
      selectedItems: [],
      estimatedTotalTokens: 0,
      tokenBudget,
      unmatchedPairings: [],
      pairings: [],
      formattedInjection: "",
    };
  }

  const conditionalItems = packWithinBudget(
    compliant
      .filter((row) => row.applicable)
      .map((row, index) => toSelectedItem(row.entry, true, index)),
    tokenBudget,
    maxItems,
  );

  let selectedItems: ExperienceCatalogSelectedItem[] = [];
  const unmatchedPairings: Array<{ principleId: string; reason: string }> = [];
  const pairings: ExperienceCatalogSelectionResult["pairings"] = [];

  if (request.arm === "full-compliant") {
    selectedItems = packWithinBudget(
      compliant.map((row, index) => toSelectedItem(row.entry, row.applicable, index)),
      tokenBudget,
      maxItems,
    );
  } else if (request.arm === "conditional") {
    selectedItems = conditionalItems;
  } else {
    const remainingPool = compliant
      .map((row, index) => toSelectedItem(row.entry, row.applicable, index))
      .toSorted(
        (left, right) =>
          deterministicScore(seed!, left.principleId, left.version).localeCompare(
            deterministicScore(seed!, right.principleId, right.version),
          ) || left.principleId.localeCompare(right.principleId),
      );
    for (const target of conditionalItems) {
      const candidateIdx = remainingPool.findIndex((candidate) => {
        const indexedCandidate = reindexCatalogItem(candidate, selectedItems.length);
        return (
          candidate.lengthBucket === target.lengthBucket &&
          fitsCatalogBudget(selectedItems, indexedCandidate, tokenBudget)
        );
      });
      if (candidateIdx >= 0) {
        const [picked] = remainingPool.splice(candidateIdx, 1);
        const indexedItem = reindexCatalogItem(picked, selectedItems.length);
        selectedItems.push(indexedItem);
        pairings.push({
          conditionalId: target.principleId,
          selectedId: picked.principleId,
          reason: null,
        });
        continue;
      }
      const anyIdx = remainingPool.findIndex((candidate) => {
        const indexedCandidate = reindexCatalogItem(candidate, selectedItems.length);
        return fitsCatalogBudget(selectedItems, indexedCandidate, tokenBudget);
      });
      if (anyIdx >= 0) {
        const [picked] = remainingPool.splice(anyIdx, 1);
        const indexedItem = reindexCatalogItem(picked, selectedItems.length);
        selectedItems.push(indexedItem);
        pairings.push({
          conditionalId: target.principleId,
          selectedId: picked.principleId,
          reason: "length-bucket-mismatch",
        });
        unmatchedPairings.push({
          principleId: target.principleId,
          reason: "length-bucket-mismatch",
        });
        continue;
      }
      pairings.push({
        conditionalId: target.principleId,
        selectedId: null,
        reason: "insufficient-matching-pool",
      });
      unmatchedPairings.push({
        principleId: target.principleId,
        reason: "insufficient-matching-pool",
      });
    }
  }

  const formattedInjection = selectedItems.map((item) => item.formatted).join("\n");

  const selectedVersions = Object.fromEntries(
    selectedItems.map((item) => [item.principleId, item.version]),
  );

  return {
    arm: request.arm,
    compliantSources: compliant.map(row => structuredClone(row.entry.ownerSnapshot.source)),
    checkpointId: request.checkpointId,
    seed,
    compliantCount: compliant.length,
    rejectedCount,
    selectedIds: selectedItems.map((item) => item.principleId),
    selectedVersions,
    selectedItems,
    estimatedTotalTokens: approxTokenCount(formattedInjection),
    tokenBudget,
    unmatchedPairings,
    pairings,
    formattedInjection,
  };
}
