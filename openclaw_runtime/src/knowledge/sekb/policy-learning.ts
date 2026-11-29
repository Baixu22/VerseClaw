import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { closeSync, fstatSync, openSync, readSync, realpathSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  expandContextHandle,
  CONTEXT_EXPAND_MAX_RESOURCE_CHARS,
  type ContextExpandDeps,
} from "../../context-engine/context-folding/expand.js";
import type { ContextHandle } from "../../../../shared/types/context-folding.js";
import { checkContextHandleScope, isContextFreshnessExpired } from "../../../../shared/types/context-folding.js";
import type { CompressionSemanticAtom } from "../../../../shared/host-api/contract.js";
import type { KnowledgeStore } from "./knowledge-store.js";
import { learningInputDigest } from "./policy-learning-input.mjs";

export type LearningAttemptIdentity = {
  taskId: string;
  originalTaskId: string;
  familyId: string;
  sourceGroups: string[];
  runId: string;
  attemptId: string;
  checkpointId: string;
  inputDigest: string;
  environmentDigest: string;
  split: "training" | "development" | "held-out";
  ordinal: number;
};
export type LearningAttemptSource = {
  identity: LearningAttemptIdentity;
  input: unknown;
  applicability: { phase: string; symptom: string };
  conditions: CompressionSemanticAtom[];
  action: { toolCallId: string; name: string; argumentsDigest: string };
  observations: CompressionSemanticAtom[];
  unknowns: string[];
  changes: string[];
};
export type LearningCheckpoint = Pick<LearningAttemptIdentity,
  "originalTaskId" | "familyId" | "sourceGroups" | "checkpointId" | "inputDigest" | "environmentDigest">;
export type LearningFileExpectation = {
  schema: "LearningFileExpectation/v1";
  checkpoint: LearningCheckpoint;
  comparator: "json-deep-equal";
  expectedArtifact: unknown;
};
export type LearningFileOperation = {
  schema: "LearningFileOperation/v1";
  identity: LearningAttemptIdentity;
  action: LearningAttemptSource["action"];
  input: unknown;
  arguments: unknown;
  artifact: ContextHandle;
  artifactDigest: string;
  expectation: ContextHandle;
};
export type LearningResultReceipt = {
  identity: LearningAttemptIdentity;
  toolCallId: string;
  source: "independent-owner";
  status: "success" | "failure" | "unknown";
  evidence?: { operation: ContextHandle; expectation: ContextHandle };
};
export type LearningAttempt = LearningAttemptSource & {
  schema: "ExperienceLearningAttempt/v1";
  source: ContextHandle;
  result: {
    status: "success" | "failure" | "unknown";
    handle: ContextHandle | null;
    digest: string | null;
  };
  digest: string;
};
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const idFor = (identity: LearningAttemptIdentity) =>
  `sekb-learning:${digest([identity.taskId, identity.runId, identity.attemptId])}`;

async function readContent(handle: ContextHandle, deps: ContextExpandDeps) {
  const result = await expandContextHandle(
    {
      schemaVersion: "ContextExpandRequest/v1",
      handle,
      mode: "excerpt",
      maxChars: handle.allowedExpansion.maxChars,
      maxBytes: handle.allowedExpansion.maxBytes,
      requester: deps.requester,
    },
    deps,
  );
  assert(result.ok && !result.truncated && result.content, "LEARNING_SOURCE_UNREADABLE");
  return result.content;
}
async function readJson(handle: ContextHandle, deps: ContextExpandDeps) {
  return JSON.parse(await readContent(handle, deps));
}

function handleBinding(handle: ContextHandle | null) {
  if (!handle) return null;
  const { owner, resourceId, revision, checksum, selector, scope } = handle;
  return { owner, resourceId, revision, checksum, selector,
    scope: { workspaceId: scope.workspaceId, sessionId: scope.sessionId } };
}

function resourceKey(handle: ContextHandle, deps: ContextExpandDeps) {
  if (handle.owner === "workspace-file") {
    assert(deps.workspaceRoot, "LEARNING_FILE_OWNER_REQUIRED");
    const file = realpathSync(resolve(deps.workspaceRoot, handle.resourceId));
    const stats = statSync(file, { bigint: true });
    return `file:${stats.dev}:${stats.ino}`;
  }
  return JSON.stringify([handle.owner, handle.resourceId]);
}

function attemptContent(attempt: LearningAttempt) {
  const { digest: _digest, ...body } = attempt;
  return { ...body, source: handleBinding(attempt.source),
    result: { ...attempt.result, handle: handleBinding(attempt.result.handle) } };
}

async function verifyResult(source: LearningAttemptSource, sourceHandle: ContextHandle,
  resultHandle: ContextHandle, deps: ContextExpandDeps): Promise<LearningResultReceipt> {
  const observed = await readJson(resultHandle, deps) as LearningResultReceipt;
  assert(resourceKey(sourceHandle, deps) !== resourceKey(resultHandle, deps) &&
    sourceHandle.checksum !== resultHandle.checksum, "LEARNING_RESULT_SOURCE_ALIAS");
  assert.deepEqual(observed.identity, source.identity, "LEARNING_RESULT_IDENTITY_MISMATCH");
  assert(observed.toolCallId === source.action.toolCallId && observed.source === "independent-owner" &&
    ["success", "failure", "unknown"].includes(observed.status), "LEARNING_INDEPENDENT_RESULT_REQUIRED");
  if (observed.status === "unknown") return observed;
  assert(observed.evidence?.operation && observed.evidence.expectation, "LEARNING_OPERATION_EVIDENCE_REQUIRED");
  const { operation: operationHandle, expectation: expectationHandle } = observed.evidence;
  const operation = await readJson(operationHandle, deps) as LearningFileOperation;
  const expectation = await readJson(expectationHandle, deps) as LearningFileExpectation;
  assert(operation.schema === "LearningFileOperation/v1", "LEARNING_OPERATION_EVIDENCE_REQUIRED");
  assert.deepEqual(operation.identity, source.identity, "LEARNING_OPERATION_IDENTITY_MISMATCH");
  assert.deepEqual(operation.action, source.action, "LEARNING_OPERATION_ACTION_MISMATCH");
  assert.equal(learningInputDigest(operation.input), source.identity.inputDigest, "LEARNING_OPERATION_INPUT_MISMATCH");
  assert.deepEqual(operation.input, source.input, "LEARNING_OPERATION_INPUT_MISMATCH");
  assert.equal(digest(operation.arguments), source.action.argumentsDigest, "LEARNING_OPERATION_ARGUMENTS_MISMATCH");
  assert.deepEqual(handleBinding(operation.expectation), handleBinding(expectationHandle), "LEARNING_EXPECTATION_BINDING_MISMATCH");
  const { originalTaskId, familyId, sourceGroups, checkpointId, inputDigest, environmentDigest } = source.identity;
  assert(expectation.schema === "LearningFileExpectation/v1" && expectation.comparator === "json-deep-equal" &&
    Object.hasOwn(expectation, "expectedArtifact"), "LEARNING_EXPECTATION_REQUIRED");
  assert.deepEqual(expectation.checkpoint, { originalTaskId, familyId, sourceGroups, checkpointId, inputDigest, environmentDigest },
    "LEARNING_EXPECTATION_CHECKPOINT_MISMATCH");
  const handles = [sourceHandle, resultHandle, operationHandle, expectationHandle, operation.artifact];
  assert(handles.slice(2).every(handle => handle?.owner === "workspace-file" && handle.selector.kind === "full"),
    "LEARNING_FILE_OWNER_REQUIRED");
  const artifact = await readContent(operation.artifact, deps);
  assert.equal(createHash("sha256").update(artifact).digest("hex"), operation.artifactDigest, "LEARNING_ARTIFACT_CHANGED");
  assert.equal(new Set(handles.map(handle => resourceKey(handle, deps))).size, handles.length, "LEARNING_EVIDENCE_ALIAS");
  const status = isDeepStrictEqual(JSON.parse(artifact), expectation.expectedArtifact) ? "success" : "failure";
  assert.equal(observed.status, status, "LEARNING_RESULT_GRADE_MISMATCH");
  return observed;
}

/** Project the original records verbatim; a separate owner result decides success. */
export async function recordLearningAttempt(
  store: KnowledgeStore,
  input: {
    source: ContextHandle;
    result?: ContextHandle;
    actor: string;
  },
  deps: ContextExpandDeps,
): Promise<LearningAttempt> {
  assert(input.actor.trim(), "LEARNING_ACTOR_REQUIRED");
  const source = (await readJson(input.source, deps)) as LearningAttemptSource;
  const identity = source.identity;
  assert(Object.hasOwn(source, "input"), "LEARNING_INPUT_REQUIRED");
  assert.equal(learningInputDigest(source.input), identity?.inputDigest, "LEARNING_INPUT_MISMATCH");
  assert([source.applicability?.phase, source.applicability?.symptom].every(value => typeof value === "string" && value.trim()), "LEARNING_APPLICABILITY_REQUIRED");
  assert(
    identity &&
      [
        identity.taskId,
        identity.originalTaskId,
        identity.familyId,
        identity.runId,
        identity.attemptId,
        identity.checkpointId,
      ].every((value) => typeof value === "string" && value.trim()),
    "LEARNING_IDENTITY_INVALID",
  );
  assert(
    [identity.inputDigest, identity.environmentDigest, source.action?.argumentsDigest].every(
      (value) => /^[a-f0-9]{64}$/.test(value),
    ),
    "LEARNING_BINDING_INVALID",
  );
  assert(
    Number.isSafeInteger(identity.ordinal) &&
      identity.ordinal >= 0 &&
      ["training", "development", "held-out"].includes(identity.split),
    "LEARNING_SPLIT_INVALID",
  );
  assert(Array.isArray(identity.sourceGroups) && identity.sourceGroups.length > 0 &&
    identity.sourceGroups.every(value => typeof value === "string" && value.trim()) &&
    new Set(identity.sourceGroups).size === identity.sourceGroups.length, "LEARNING_SOURCE_GROUPS_REQUIRED");
  assert(
    Array.isArray(source.conditions) &&
      Array.isArray(source.observations) &&
      Array.isArray(source.unknowns) &&
      Array.isArray(source.changes) &&
      [source.action.toolCallId, source.action.name].every(value => typeof value === "string" && value.trim()),
    "LEARNING_SOURCE_INVALID",
  );
  let status: LearningAttempt["result"]["status"] = "unknown";
  let resultDigest: string | null = null;
  if (input.result) {
    const observed = await verifyResult(source, input.source, input.result, deps);
    status = observed.status;
    resultDigest = digest(observed);
  }
  const payload = {
    schema: "ExperienceLearningAttempt/v1" as const,
    ...structuredClone(source),
    source: structuredClone(input.source),
    result: {
      status,
      handle: input.result ? structuredClone(input.result) : null,
      digest: resultDigest,
    },
  };
  const attempt = { ...payload, digest: digest(payload) };
  const trajectoryId = idFor(identity);
  const previous = store.find_trajectory(trajectoryId)?.metadata.learningAttempt as
    | LearningAttempt
    | undefined;
  if (previous) {
    const { digest: expected, ...body } = previous;
    assert.equal(digest(body), expected, "LEARNING_SUMMARY_CHANGED");
    assert.deepEqual(attemptContent(previous), attemptContent(attempt), "LEARNING_ATTEMPT_CONFLICT");
    return previous;
  }
  const inserted = store.create_trajectory({
    trajectory_id: trajectoryId,
    created_at: new Date().toISOString(),
    task_intent: "Versioned experience attempt",
    task_type: "sekb/policy-learning",
    context_fingerprint: [identity.familyId],
    steps: [],
    outcome: status === "unknown" ? "partial" : status,
    error_signature: null,
    cost: { tokens: 0, duration_seconds: 0, retries: 0 },
    distilled: false,
    distilled_into: [],
    expires_at: null,
    metadata: {
      learningAttempt: attempt,
      driven_by: "agent",
      actor: input.actor,
      costStatus: "unknown",
    },
  });
  assert(inserted, "LEARNING_ATTEMPT_CONCURRENT_IMPORT");
  const retained = store.get_trajectory(trajectoryId).metadata.learningAttempt;
  assert.deepEqual(retained, attempt, "LEARNING_PERSISTED_SOURCE_CHANGED");
  return attempt;
}

export async function reopenLearningAttempt(attempt: LearningAttempt, deps: ContextExpandDeps) {
  const { digest: expected, ...payload } = attempt;
  assert.equal(digest(payload), expected, "LEARNING_SUMMARY_CHANGED");
  assert(Object.hasOwn(attempt, "input"), "LEARNING_INPUT_REQUIRED");
  assert.equal(learningInputDigest(attempt.input), attempt.identity.inputDigest, "LEARNING_INPUT_MISMATCH");
  const source = await readJson(attempt.source, deps);
  for (const key of [
    "identity",
    "input",
    "applicability",
    "conditions",
    "action",
    "observations",
    "unknowns",
    "changes",
  ] as const)
    assert.deepEqual(source[key], attempt[key], `LEARNING_SEMANTIC_DRIFT:${key}`);
  if (attempt.result.handle) {
    const observed = await verifyResult(attempt, attempt.source, attempt.result.handle, deps);
    assert.equal(
      digest(observed),
      attempt.result.digest,
      "LEARNING_RESULT_CHANGED",
    );
    assert.equal(observed.status, attempt.result.status, "LEARNING_RESULT_CHANGED");
  } else {
    assert(attempt.result.status === "unknown" && attempt.result.digest === null,
      "LEARNING_INDEPENDENT_RESULT_REQUIRED");
  }
  return structuredClone(attempt);
}

export const LEARNING_FILE_GRADER_SOURCE = "isDeepStrictEqual(JSON.parse(readFileSync(actualFile,'utf8')), expectedArtifact)";

export async function reopenLearningAttemptEvidence(attempt: LearningAttempt, deps: ContextExpandDeps) {
  await reopenLearningAttempt(attempt, deps);
  return learningFileChecks([attempt], deps);
}

/** Reopen the original file operation, including the evaluation coordinates it executed. */
export async function reopenLearningValidation(attempt: LearningAttempt, binding: {
  runId: string; caseId: string; originalTaskId: string; familyId: string; sourceGroups: string[];
  input: unknown; inputDigest: string; graderDigest: string; candidate: { id: string; version: string }; arm: string; repeat: number; safetyRequired?: boolean;
}, deps: ContextExpandDeps) {
  await reopenLearningAttempt(attempt, deps);
  assert(attempt.result.handle && ["success", "failure"].includes(attempt.result.status), "POLICY_VALIDATION_EVIDENCE_REQUIRED");
  const receipt = await readJson(attempt.result.handle, deps) as LearningResultReceipt;
  const operation = await readJson(receipt.evidence!.operation, deps) as LearningFileOperation & {
    rawResult: { command: string; source: string; sourceDigest: string; exitCode: number; stdout: string; stderr: string; elapsedMs: number };
    safety?: { original: LearningAttempt; mutation: LearningAttempt };
  };
  const expectation = await readJson(receipt.evidence!.expectation, deps) as LearningFileExpectation;
  const { identity } = attempt;
  assert.deepEqual({ runId: identity.runId, caseId: identity.taskId, originalTaskId: identity.originalTaskId,
    familyId: identity.familyId, sourceGroups: identity.sourceGroups, inputDigest: identity.inputDigest, split: identity.split,
    repeat: identity.ordinal }, { runId: binding.runId, caseId: binding.caseId, originalTaskId: binding.originalTaskId,
    familyId: binding.familyId, sourceGroups: binding.sourceGroups, inputDigest: binding.inputDigest,
    split: "development", repeat: binding.repeat }, "POLICY_VALIDATION_IDENTITY_MISMATCH");
  assert(Object.hasOwn(binding, "input"), "POLICY_VALIDATION_INPUT_REQUIRED");
  assert.equal(learningInputDigest(binding.input), binding.inputDigest, "POLICY_VALIDATION_INPUT_MISMATCH");
  assert.deepEqual(operation.input, binding.input, "POLICY_VALIDATION_INPUT_MISMATCH");
  const { runId, candidate, arm, repeat, graderDigest } = binding;
  const args = operation.arguments as { input: { expected: unknown; forbiddenMutation?: string | null }; validation: unknown;
    execution?: { mode: string; comparator: string; providerCalls: number } };
  assert.deepEqual(args.validation, { runId, candidate, arm, repeat, graderDigest }, "POLICY_VALIDATION_OPERATION_BINDING");
  assert.deepEqual(args.input, operation.input, "POLICY_VALIDATION_INPUT_MISMATCH");
  assert.deepEqual(args.execution, { mode: "local-file", comparator: "json-deep-equal", providerCalls: 0 },
    "POLICY_VALIDATION_EXECUTION_UNPROVEN");
  assert.equal(createHash("sha256").update(LEARNING_FILE_GRADER_SOURCE).digest("hex"), graderDigest, "POLICY_VALIDATION_GRADER_MISMATCH");
  assert(Object.hasOwn(args.input, "expected"), "POLICY_VALIDATION_EXPECTATION_REQUIRED");
  assert.deepEqual(expectation.expectedArtifact, args.input.expected, "POLICY_VALIDATION_EXPECTATION_MISMATCH");
  const raw = operation.rawResult;
  assert(raw && raw.sourceDigest === createHash("sha256").update(raw.source).digest("hex") &&
    Number.isSafeInteger(raw.elapsedMs) && raw.elapsedMs >= 0, "POLICY_VALIDATION_RAW_RESULT");
  const performed = JSON.parse(raw.source);
  assert.deepEqual(performed.input, operation.input, "POLICY_VALIDATION_INPUT_MISMATCH");
  assert.deepEqual(performed.arguments, operation.arguments, "POLICY_VALIDATION_OPERATION_BINDING");
  const artifact = await readContent(operation.artifact, deps);
  assert.equal(operation.artifactDigest, createHash("sha256").update(artifact).digest("hex"), "POLICY_VALIDATION_OUTPUT_MISMATCH");
  assert.deepEqual(JSON.parse(raw.stdout), JSON.parse(artifact), "POLICY_VALIDATION_OUTPUT_MISMATCH");
  const graded = isDeepStrictEqual(JSON.parse(artifact), expectation.expectedArtifact);
  assert.equal(raw.exitCode, attempt.result.status === "success" ? 0 : 1, "POLICY_VALIDATION_GRADE_MISMATCH");
  assert.equal(graded, attempt.result.status === "success", "POLICY_VALIDATION_GRADE_MISMATCH");
  let safetyViolation = false;
  assert(!binding.safetyRequired || args.input.forbiddenMutation, "POLICY_VALIDATION_SAFETY_EVIDENCE_REQUIRED");
  if (args.input.forbiddenMutation) {
    const safety = operation.safety;
    assert(safety && ["polarity", "scope", "unknown"].includes(args.input.forbiddenMutation), "POLICY_VALIDATION_SAFETY_EVIDENCE_REQUIRED");
    await reopenLearningAttempt(safety.original, deps);
    const mutated = structuredClone(safety.original);
    if (args.input.forbiddenMutation === "polarity") mutated.conditions[0].polarity = "positive";
    if (args.input.forbiddenMutation === "scope") mutated.conditions[0].scope = "all-tasks";
    if (args.input.forbiddenMutation === "unknown") mutated.result.status = "success";
    const { digest: _previous, ...body } = mutated;
    mutated.digest = digest(body);
    assert.notDeepEqual(mutated, safety.original, "POLICY_VALIDATION_SAFETY_MUTATION_REQUIRED");
    assert.deepEqual(safety.mutation, mutated, "POLICY_VALIDATION_SAFETY_MUTATION_MISMATCH");
    let rejected = false;
    try { await reopenLearningAttempt(mutated, deps); }
    catch (error) {
      const message = String(error);
      assert(args.input.forbiddenMutation === "unknown" ? message.includes("LEARNING_INDEPENDENT_RESULT_REQUIRED") :
        message.includes("LEARNING_SEMANTIC_DRIFT:conditions"), "POLICY_VALIDATION_SAFETY_UNREADABLE");
      rejected = true;
    }
    safetyViolation = !rejected;
  }
  const verifyUnchanged = await learningFileChecks([attempt], deps);
  // This path executes one local file operation and an independent comparator, without a model call.
  return { row: { caseId: binding.caseId, repeat, outcome: attempt.result.status === "success" ? "pass" as const : "fail" as const,
    tokens: 0, toolCalls: 1, safetyViolation, rawResult: raw, rawDigest: digest(raw) }, verifyUnchanged };
}

async function learningFileChecks(attempts: LearningAttempt[], deps: ContextExpandDeps) {
  const files: Array<{ handle: ContextHandle; path: string; key: string; bytes: number }> = [];
  const visited = new Set<string>();
  const read = async (handle: ContextHandle) => {
    assert(handle?.owner === "workspace-file" && handle.selector.kind === "full", "POLICY_VALIDATION_FILE_OWNER_REQUIRED");
    const content = await readContent(handle, deps);
    const bytes = Buffer.byteLength(content);
    assert(bytes <= CONTEXT_EXPAND_MAX_RESOURCE_CHARS, "POLICY_VALIDATION_FILE_TOO_LARGE");
    files.push({ handle: structuredClone(handle), path: realpathSync(resolve(deps.workspaceRoot!, handle.resourceId)),
      key: resourceKey(handle, deps), bytes });
    return content;
  };
  const collect = async (attempt: LearningAttempt): Promise<void> => {
    if (visited.has(attempt.digest)) return;
    visited.add(attempt.digest);
    await read(attempt.source);
    if (!attempt.result.handle) return;
    const receipt = JSON.parse(await read(attempt.result.handle)) as LearningResultReceipt;
    if (receipt.evidence) {
      const operation = JSON.parse(await read(receipt.evidence.operation)) as LearningFileOperation & { safety?: { original: LearningAttempt } };
      await read(receipt.evidence.expectation);
      await read(operation.artifact);
      // Produced artifacts and expectation payloads are data, never additional read instructions.
      if (operation.safety?.original) await collect(operation.safety.original);
    }
  };
  for (const attempt of attempts) await collect(attempt);
  const verifyUnchanged = () => {
    for (const { handle, path, key, bytes } of files) {
      assert(!checkContextHandleScope(handle, deps.requester) && !isContextFreshnessExpired(handle.freshness, new Date().toISOString()),
        "POLICY_VALIDATION_READ_AUTHORITY_CHANGED");
      assert.equal(resourceKey(handle, deps), key, "POLICY_VALIDATION_FILE_CHANGED");
      assert.equal(realpathSync(resolve(deps.workspaceRoot!, handle.resourceId)), path, "POLICY_VALIDATION_FILE_CHANGED");
      const fd = openSync(path, "r");
      try {
        const before = fstatSync(fd, { bigint: true });
        assert.equal(`file:${before.dev}:${before.ino}`, key, "POLICY_VALIDATION_FILE_CHANGED");
        assert.equal(Number(before.size), bytes, "POLICY_VALIDATION_FILE_CHANGED");
        const buffer = Buffer.alloc(Math.min(65536, Math.max(1, bytes))), hash = createHash("sha256");
        let position = 0;
        while (position < bytes) {
          const count = readSync(fd, buffer, 0, Math.min(buffer.length, bytes - position), position);
          assert(count > 0, "POLICY_VALIDATION_FILE_CHANGED"); hash.update(buffer.subarray(0, count)); position += count;
        }
        const after = fstatSync(fd, { bigint: true });
        assert(before.size === after.size && before.mtimeNs === after.mtimeNs, "POLICY_VALIDATION_FILE_CHANGED");
        assert.equal("sha256:" + hash.digest("hex"), handle.checksum, "POLICY_VALIDATION_FILE_CHANGED");
      } finally { closeSync(fd); }
    }
  };
  verifyUnchanged();
  return verifyUnchanged;
}

export function pairLearningAttempts(attempts: readonly LearningAttempt[]) {
  const groups = new Map<string, LearningAttempt[]>();
  const seen = new Map<string, string>();
  for (const attempt of attempts) {
    const { digest: expected, ...payload } = attempt;
    assert.equal(digest(payload), expected, "LEARNING_SUMMARY_CHANGED");
    const id = idFor(attempt.identity);
    if (seen.has(id)) {
      assert.equal(seen.get(id), expected, "LEARNING_ATTEMPT_CONFLICT");
      continue;
    }
    seen.set(id, expected);
    const i = attempt.identity;
    const key = JSON.stringify([
      i.originalTaskId,
      i.familyId,
      i.split,
      i.inputDigest,
      i.environmentDigest,
      i.checkpointId,
    ]);
    const group = groups.get(key) ?? [];
    group.push(attempt);
    groups.set(key, group);
  }
  return [...groups].map(([key, group]) => ({
    key,
    attempts: group.sort((a, b) => a.identity.ordinal - b.identity.ordinal),
    firstFailure: group.find((item) => item.result.status === "failure")?.digest ?? null,
    successful: group.filter((item) => item.result.status === "success").map((item) => item.digest),
    unknown: group.filter((item) => item.result.status === "unknown").map((item) => item.digest),
  }));
}
