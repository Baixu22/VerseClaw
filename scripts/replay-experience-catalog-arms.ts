import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
  computeContextExtraSystemPrompt,
  endContextOrchestratorTurn,
  finalizeContextOrchestratorTurn,
} from "../openclaw_runtime/src/context-engine/context-orchestrator.js";
import {
  endTurnInjectionBudget,
  getTurnInjectionBudget,
} from "../openclaw_runtime/src/context-engine/turn-injection-budget.js";
import {
  selectExperienceCatalogArm,
  type ExperienceCatalogEntry,
  type ExperienceSelectionArm,
} from "../openclaw_runtime/src/knowledge/sekb/experience-block-bridge.js";
import {
  experienceReadPolicy,
  getPrincipleVersion,
  type Principle,
} from "../openclaw_runtime/src/knowledge/sekb/types.js";
import {
  createOwnerReadSnapshot,
  type ReadAdmissionContextV1,
} from "../openclaw_runtime/src/runtime-core/knowledge-owner-read.js";

type FrozenSource = {
  principle_id: string;
  title: string;
  phase: string;
  symptom: string;
  condition: string;
  action: string;
  reason: string;
  full_content: string;
  requiredOperation: unknown;
  revision: string;
  sourceDigest: string;
};

type FrozenInventoryRow = {
  source: string;
  admission: string;
  applicable: boolean;
  basis: string;
};

type FrozenCheckpoint = {
  checkpointId: string;
  phase: string;
  symptoms: string[];
  requests: Array<{ attemptId: string; requestId: string }>;
  inventory: FrozenInventoryRow[];
};

type FrozenSample = {
  schema: string;
  driven_by: string;
  actor: string;
  baseline: string;
  namespaceId: string;
  taskId: string;
  runId: string;
  sessionId: string;
  taskInput: unknown;
  expectedArtifact: unknown;
  sources: Record<string, FrozenSource>;
  checkpoints: FrozenCheckpoint[];
};

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const evidenceDirectory = resolve(
  root,
  "harness/specs/fixtures/autonomy-context-system/experience-selection",
);
const frozenPath = resolve(evidenceDirectory, "frozen-opportunities.json");
const receiptPath = resolve(evidenceDirectory, "offline-receipts.json");
const { values } = parseArgs({ options: { "output-dir": { type: "string" } } });
const outputDirectory = values["output-dir"] ? resolve(values["output-dir"]) : evidenceDirectory;
const frozenBytes = readFileSync(frozenPath);
const sample = JSON.parse(frozenBytes.toString("utf8")) as FrozenSample;
const arms: ExperienceSelectionArm[] = [
  "no-experience",
  "full-compliant",
  "conditional",
  "random-matched",
];
const tokenBudget = 350;
const smallDirectoryItemLimit = 2;
const seedInput = "tf1001-frozen-catalog-v1";
const replayDate = new Date("2026-11-27T00:00:00.000Z");
const sha256 = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
const readContext: ReadAdmissionContextV1 = {
  schema: "ReadAdmissionContext/v1",
  contextId: "tf1001-frozen-catalog",
  principalId: "operator",
  sessionId: sample.sessionId,
  sessionKey: "agent:main:main",
  workspaceId: sample.taskId,
  ownerNamespaces: [sample.namespaceId],
  policyDigest: sha256(sample.namespaceId),
  purpose: "knowledge-read",
  egressProviderRefs: [],
  expiresAt: "2026-11-28T00:00:00.000Z",
};

assert.equal(sample.schema, "ExperienceOpportunitySample/v1");
assert.equal(sample.driven_by, "agent");
const receipts = JSON.parse(readFileSync(receiptPath, "utf8")) as {
  schema: string;
  frozenSampleSha256: string;
  namespaceId: string;
};
assert.equal(receipts.schema, "OfflineExperienceReceipts/v1");
assert.equal(receipts.frozenSampleSha256, sha256(JSON.stringify(sample)));
assert.equal(receipts.namespaceId, sample.namespaceId);

function makePrinciple(source: FrozenSource, admission: string): Principle {
  const active = admission === "confirmed-readable";
  return {
    principle_id: source.principle_id,
    created_at: replayDate.toISOString(),
    updated_at: replayDate.toISOString(),
    title: source.title,
    condition: source.condition,
    action: source.action,
    reason: source.reason,
    full_content: source.full_content,
    task_types: [],
    context_tags: [],
    embedding: null,
    source_trajectories: [],
    created_by: "agent",
    status: active ? "active" : "archived",
    retrieval_count: 0,
    adoption_count: 0,
    post_adoption_success: 0,
    criticality: "medium",
    pinned: false,
    metadata: {
      confirmIntegrity: "confirmed",
      confirmProvenance: {
        schema: "sekb-confirm-provenance.v1",
        integrity: "confirmed",
        sourceSystem: "sekb",
        sessionId: sample.sessionId,
        confirmedAt: replayDate.toISOString(),
        revokeKey: `revoke:sekb-principle:${source.principle_id}`,
      },
    },
  };
}

function makeEntries(checkpoint: FrozenCheckpoint): ExperienceCatalogEntry[] {
  return checkpoint.inventory.map((row) => {
    const source = sample.sources[row.source];
    assert.ok(source, `Missing frozen source ${row.source}`);
    const principle = makePrinciple(source, row.admission);
    assert.equal(
      getPrincipleVersion(principle),
      source.revision,
      `Version drift for ${row.source}`,
    );
    return {
      principle,
      ownerSnapshot: createOwnerReadSnapshot({
        raw: principle.full_content,
        startChar: 0,
        endChar: principle.full_content.length,
        source: {
          domain: "experience",
          authorityId: "sekb",
          namespaceId: sample.namespaceId,
          subjectId: principle.principle_id,
          revision: source.revision,
        },
        title: principle.title,
        policy: experienceReadPolicy(principle),
        context: readContext,
      }),
      phase: source.phase,
      symptom: source.symptom,
    };
  });
}

function promptMessages(messages: unknown[]): Array<{ role: string; content: string }> {
  return messages.map((message) => {
    assert.ok(message && typeof message === "object" && !Array.isArray(message));
    const row = message as Record<string, unknown>;
    assert.equal(typeof row.role, "string");
    assert.equal(typeof row.content, "string");
    return { role: row.role as string, content: row.content as string };
  });
}

async function projectArm(input: {
  checkpoint: FrozenCheckpoint;
  entries: ExperienceCatalogEntry[];
  attemptId: string;
  requestId: string;
  arm: ExperienceSelectionArm;
}) {
  const { checkpoint, entries, attemptId, requestId, arm } = input;
  const turnId = [sample.taskId, checkpoint.checkpointId, attemptId, requestId, arm].join(":");
  const request = {
    arm,
    entries,
    namespaceId: sample.namespaceId,
    readContext,
    checkpointId: checkpoint.checkpointId,
    phase: checkpoint.phase,
    symptoms: checkpoint.symptoms,
    seedInput,
    tokenBudget,
    ...(arm === "conditional" || arm === "random-matched"
      ? { maxItems: smallDirectoryItemLimit }
      : {}),
    now: replayDate,
  };
  const selection = selectExperienceCatalogArm(request);
  let projectedMessages: unknown[];
  let finalProjection;
  let effectiveTurnCharBudget: number | undefined;
  try {
    const orchestrated = await computeContextExtraSystemPrompt(
      undefined,
      { runtime: { memory: { injectPilot: { enabled: true, totalTokenBudget: tokenBudget } } } },
      {
        turnId,
        sessionId: sample.sessionId,
        sessionKey: readContext.sessionKey,
        deferProjection: true,
        experienceCatalog: request,
      },
      { stages: ["memory"] },
    );
    assert.equal(orchestrated.lineage.error, undefined);
    assert.deepEqual(orchestrated.experienceCatalog, selection);
    const finalized = finalizeContextOrchestratorTurn({ turnId, messages: [], seal: false });
    projectedMessages = JSON.parse(JSON.stringify(finalized.messages)) as unknown[];
    finalProjection = finalized.projection.lineage.filter(
      (entry) => entry.sourceId === "sekb-experience-catalog",
    );
    effectiveTurnCharBudget = getTurnInjectionBudget(turnId)?.budget.total;
  } finally {
    endContextOrchestratorTurn(turnId);
    endTurnInjectionBudget(turnId);
  }

  const projectedPromptMessages = promptMessages(projectedMessages);
  const projectedText = JSON.stringify(projectedPromptMessages);
  const expectedMessages = selection.formattedInjection
    ? [{ role: "user", content: selection.formattedInjection }]
    : [];
  assert.deepEqual(
    projectedPromptMessages,
    expectedMessages,
    `${arm} requires complete catalog projection`,
  );
  assert.equal(finalProjection.length, 1);
  assert.equal(finalProjection[0].target, "message");
  assert.equal(finalProjection[0].reason, selection.formattedInjection ? "applied" : "empty");
  assert.equal(finalProjection[0].charsApplied, selection.formattedInjection.length);

  return {
    ...selection,
    actualTokens: null,
    effectiveTurnCharBudget,
    finalProjection,
    projectedPromptMessages,
    projectedPromptSha256: sha256(projectedText),
  };
}

const sampleIdentity = {
  taskId: sample.taskId,
  runId: sample.runId,
  sessionId: sample.sessionId,
};
const taskContractSha256 = sha256(JSON.stringify([sample.taskInput, sample.expectedArtifact]));
const requestReports: Array<Record<string, unknown>> = [];
const pairingReports: Array<Record<string, unknown>> = [];
const replayProjections = new Map<string, Record<ExperienceSelectionArm, string>>();

async function main() {
  for (const checkpoint of sample.checkpoints) {
    const entries = makeEntries(checkpoint);
    const requestOccurrences = new Map<string, number>();
    for (const frozenRequest of checkpoint.requests) {
      const replayOrdinal = (requestOccurrences.get(frozenRequest.requestId) ?? 0) + 1;
      requestOccurrences.set(frozenRequest.requestId, replayOrdinal);
      const projections: Array<[ExperienceSelectionArm, Awaited<ReturnType<typeof projectArm>>]> =
        [];
      for (const arm of arms) {
        projections.push([
          arm,
          await projectArm({
            checkpoint,
            entries,
            attemptId: frozenRequest.attemptId,
            requestId: frozenRequest.requestId,
            arm,
          }),
        ]);
      }
      const projectedArms = Object.fromEntries(projections) as Record<
        ExperienceSelectionArm,
        Awaited<ReturnType<typeof projectArm>>
      >;
      const repeatedRandom = selectExperienceCatalogArm({
        arm: "random-matched",
        entries,
        namespaceId: sample.namespaceId,
        readContext,
        checkpointId: checkpoint.checkpointId,
        phase: checkpoint.phase,
        symptoms: checkpoint.symptoms,
        seedInput,
        tokenBudget,
        maxItems: smallDirectoryItemLimit,
        now: replayDate,
      });
      assert.deepEqual(repeatedRandom.selectedIds, projectedArms["random-matched"].selectedIds);
      assert.equal(repeatedRandom.seed, projectedArms["random-matched"].seed);

      const replayKey = `${checkpoint.checkpointId}:${frozenRequest.requestId}`;
      const projectionDigests = Object.fromEntries(
        arms.map((arm) => [arm, projectedArms[arm].projectedPromptSha256]),
      ) as Record<ExperienceSelectionArm, string>;
      const previousProjection = replayProjections.get(replayKey);
      if (previousProjection) {
        for (const arm of arms) {
          assert.equal(
            projectionDigests[arm],
            previousProjection[arm],
            `Projection replay drift for ${replayKey}/${arm}`,
          );
        }
      } else {
        replayProjections.set(replayKey, projectionDigests);
      }

      const conditional = projectedArms.conditional;
      const random = projectedArms["random-matched"];
      const pairings = random.pairings.map((pairing) => {
        const target = conditional.selectedItems.find(
          (item) => item.principleId === pairing.conditionalId,
        )!;
        const selected = random.selectedItems.find(
          (item) => item.principleId === pairing.selectedId,
        );
        return {
          conditionalId: target.principleId,
          conditionalVersion: target.version,
          randomId: selected?.principleId ?? null,
          randomVersion: selected?.version ?? null,
          conditionalLengthBucket: target.lengthBucket,
          randomLengthBucket: selected?.lengthBucket ?? null,
          lengthBucketMatched: selected?.lengthBucket === target.lengthBucket,
          estimatedTokens: selected?.estimatedTokens ?? null,
          unmatchedReason: pairing.reason,
        };
      });
      assert.equal(conditional.estimatedTotalTokens <= tokenBudget, true);
      assert.equal(random.estimatedTotalTokens <= tokenBudget, true);

      const scope = {
        ...sampleIdentity,
        checkpointId: checkpoint.checkpointId,
        attemptId: frozenRequest.attemptId,
        requestId: frozenRequest.requestId,
      };
      const sourceInventory = checkpoint.inventory.map((row) => ({
        source: row.source,
        admission: row.admission,
        applicable: row.applicable,
        basis: row.basis,
        principleId: sample.sources[row.source].principle_id,
        revision: sample.sources[row.source].revision,
        sourceDigest: sample.sources[row.source].sourceDigest,
      }));
      for (const result of Object.values(projectedArms)) {
        for (const selected of result.selectedItems) {
          const expected = sourceInventory.find(
            (source) =>
              source.principleId === selected.principleId && source.revision === selected.version,
          );
          assert.ok(expected, `Unknown selected version ${selected.principleId}`);
          assert.equal(selected.applicable, expected.applicable);
        }
      }
      requestReports.push({
        scope,
        repeatedRequestIdOrdinal: replayOrdinal,
        taskContractSha256,
        taskOutcome: "unknown",
        actualTokens: null,
        actualProviderCalls: 0,
        actualTransportReceipt: null,
        sourceInventory,
        arms: projectedArms,
      });
      pairingReports.push({
        scope,
        tokenBudgetEstimate: tokenBudget,
        fullItemCount: projectedArms["full-compliant"].selectedItems.length,
        conditionalItemCount: conditional.selectedItems.length,
        randomItemCount: random.selectedItems.length,
        countMatched: conditional.selectedItems.length === random.selectedItems.length,
        conditionalEstimatedTokens: conditional.estimatedTotalTokens,
        randomEstimatedTokens: random.estimatedTotalTokens,
        fullEstimatedTokens: projectedArms["full-compliant"].estimatedTotalTokens,
        pairings,
        unmatchedPairings: random.unmatchedPairings,
      });
    }
  }

  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
  const candidate = {
    headCommit: git("rev-parse", "HEAD"),
    headTree: git("rev-parse", "HEAD^{tree}"),
    sourceDirty: Boolean(
      git(
        "status",
        "--porcelain",
        "--",
        "scripts/replay-experience-catalog-arms.ts",
        "openclaw_runtime/src/context-engine/context-orchestrator.ts",
        "openclaw_runtime/src/knowledge/sekb/experience-block-bridge.ts",
        "tests/unit/autonomy-context-experience-selection.test.ts",
        "harness/specs/tasks/autonomy-context-c09.md",
      ),
    ),
    sourceFileSha256: Object.fromEntries(
      [
        "harness/specs/tasks/autonomy-context-c09.md",
        "scripts/replay-experience-catalog-arms.ts",
        "openclaw_runtime/src/context-engine/context-orchestrator.ts",
        "openclaw_runtime/src/knowledge/sekb/experience-block-bridge.ts",
        "tests/unit/autonomy-context-experience-selection.test.ts",
      ].map((path) => [path, sha256(readFileSync(resolve(root, path)))]),
    ),
  };
  const sharedEvidence = {
    node: "TF-1001",
    driven_by: "agent",
    actor: "codex/autoresearch-memory-implementation",
    evidenceKind: "offline-frozen-sample-context-projection",
    candidate,
    frozenSampleBaseline: sample.baseline,
    frozenSampleIdentity: sampleIdentity,
    frozenSampleSha256: sha256(JSON.stringify(sample)),
    frozenSampleFileSha256: sha256(frozenBytes),
    offlineReceiptsSha256: sha256(readFileSync(receiptPath)),
    namespaceId: sample.namespaceId,
    policy: {
      tokenBudgetEstimate: tokenBudget,
      conditionalAndRandomItemLimit: smallDirectoryItemLimit,
      fullCompliantItemLimit: null,
      seedInput,
      evaluatedAt: replayDate.toISOString(),
    },
    providerCalls: 0,
    finalTransportReceipts: 0,
    liveAcceptance: "pending-C06",
  };

  mkdirSync(outputDirectory, { recursive: true });
  writeFileSync(
    resolve(outputDirectory, "experience-selection.json"),
    `${JSON.stringify({ schema: "ExperienceCatalogArms/v1", ...sharedEvidence, requests: requestReports }, null, 2)}\n`,
  );
  writeFileSync(
    resolve(outputDirectory, "irrelevant-experience-controls.json"),
    `${JSON.stringify({ schema: "ExperienceIrrelevantControls/v1", ...sharedEvidence, pairings: pairingReports }, null, 2)}\n`,
  );
  process.stdout.write(
    `${JSON.stringify({ requests: requestReports.length, pairings: pairingReports.length, tokenBudget, source: candidate.headCommit })}\n`,
  );
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
