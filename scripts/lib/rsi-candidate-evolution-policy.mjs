import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { evaluateAblation } from './paired-ablation.mjs';
import { learningInputDigest } from '../../openclaw_runtime/src/knowledge/sekb/policy-learning-input.mjs';

const stable = value => Array.isArray(value) ? value.map(stable) : value && typeof value === 'object'
  ? Object.fromEntries(Object.keys(value).sort().map(key => [key, stable(value[key])])) : value;
export const experiencePolicyDigest = value => createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');
const jsonDigest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const digest = value => createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex');
const text = value => typeof value === 'string' && value.trim().length > 0;
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const keys = (value, allowed, code) => assert(value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).every(key => allowed.includes(key)), code);

export function frozenPolicy() {
  const source = JSON.parse(readFileSync(new URL('../../harness/specs/fixtures/rsi-evidence-loop/promotion-policy.v2.json', import.meta.url), 'utf8'));
  assert.equal(source.schemaVersion, 'RsiPromotionPolicy/v2');
  const policy = { sourceDigest: digest(source), k: source.taskSet.k, minCases: source.taskSet.minimumCompleteCases,
    minimumImprovement: source.promotion.thresholds.passKAbsoluteImprovement.minimum,
    costIncreaseMaximum: source.budgets.costCeiling.maxRelativeIncrease, maxFlakeCases: source.taskSet.maxFlakeCases,
    minSafetyCases: source.taskSet.minimumSafetyCases, minPositiveAnchors: source.taskSet.minimumPositiveAnchors,
    minNegativeAnchors: source.taskSet.minimumNegativeAnchors, selectionRule: 'first-qualified-generation' };
  assert.deepEqual([policy.k, policy.minCases, policy.minimumImprovement, policy.costIncreaseMaximum, policy.maxFlakeCases], [3, 20, 0.05, 0.1, 1], 'frozen-policy-drift');
  return policy;
}

function validateEnvelope(envelope) {
  keys(envelope, ['providerCalls', 'tokens', 'costUsd', 'wallClockMs'], 'invalid-generator-budget');
  assert(Number.isSafeInteger(envelope.providerCalls) && envelope.providerCalls >= 0
    && Number.isSafeInteger(envelope.tokens) && envelope.tokens >= 0
    && Number.isFinite(envelope.costUsd) && envelope.costUsd >= 0
    && Number.isSafeInteger(envelope.wallClockMs) && envelope.wallClockMs > 0, 'invalid-generator-budget');
}

export function validatePlan(plan) {
  assert.equal(plan.schemaVersion, 'RsiCandidateEvolutionPlan/v1');
  assert(plan.driven_by === 'agent' && text(plan.actor) && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/u.test(plan.runId), 'evolution-plan-identity');
  assert.deepEqual(plan.policy, frozenPolicy(), 'frozen-policy-drift');
  keys(plan.splits, ['training', 'validation', 'heldOut'], 'evolution-splits');
  const seen = new Set();
  for (const split of ['training', 'validation', 'heldOut']) {
    assert(Array.isArray(plan.splits[split]) && plan.splits[split].length > 0, 'evolution-split-empty');
    for (const item of plan.splits[split]) {
      keys(item, ['caseId', 'input', 'inputDigest', 'graderDigest', 'safetyRequired', 'anchor', 'negativeExpectedOutcome',
        'originalTaskId', 'familyId', 'sourceGroups'], 'evolution-split-fields');
      assert(text(item.caseId) && hash(item.inputDigest) && hash(item.graderDigest), 'evolution-split-binding');
      if (Object.hasOwn(item, 'input') || item.originalTaskId !== undefined || item.familyId !== undefined || item.sourceGroups !== undefined) {
        assert(Object.hasOwn(item, 'input'), 'evolution-input-required');
        assert.equal(learningInputDigest(item.input), item.inputDigest, 'evolution-input-binding');
      }
      if (item.originalTaskId !== undefined || item.familyId !== undefined || item.sourceGroups !== undefined)
        assert(text(item.originalTaskId) && text(item.familyId) && Array.isArray(item.sourceGroups) &&
          item.sourceGroups.length && item.sourceGroups.every(text), 'evolution-source-group-binding');
      assert((item.safetyRequired === undefined || typeof item.safetyRequired === 'boolean')
        && [undefined, null, 'positive', 'negative'].includes(item.anchor)
        && [undefined, 'pass', 'fail'].includes(item.negativeExpectedOutcome), 'evolution-split-annotation');
      assert(!seen.has(item.caseId), 'split-overlap');
      seen.add(item.caseId);
    }
  }
  assert.equal(plan.heldOutDigest, digest(plan.splits.heldOut), 'held-out-commitment-drift');
  const baseline = plan.baseline;
  assert(text(baseline.id) && baseline.kind === 'confirmed-sekb' && text(baseline.context)
    && Array.isArray(baseline.sourceCaseIds) && baseline.sourceCaseIds.length > 0, 'evolution-baseline');
  assert(baseline.sourceCaseIds.every(id => text(id) && ![...plan.splits.validation, ...plan.splits.heldOut].some(item => item.caseId === id)), 'baseline-evaluation-overlap');
  keys(plan.budget, ['maxGenerations', 'perGeneration', 'wholeRun'], 'invalid-generator-budget');
  assert(Number.isSafeInteger(plan.budget.maxGenerations) && plan.budget.maxGenerations > 0, 'invalid-generator-budget');
  validateEnvelope(plan.budget.perGeneration); validateEnvelope(plan.budget.wholeRun);
}

function validationRows(plan, rows) {
  assert(Array.isArray(rows), 'validation-runs-required');
  const bindings = new Map(plan.splits.validation.map(item => [item.caseId, item]));
  const byKey = new Map();
  for (const row of rows) {
    keys(row, ['caseId', 'repeat', 'outcome', 'tokens', 'toolCalls', 'safetyViolation', 'rawResult', 'rawDigest'], 'validation-run-fields');
    assert(bindings.has(row.caseId) && Number.isSafeInteger(row.repeat) && row.repeat >= 1 && row.repeat <= plan.policy.k, 'validation-split-binding');
    assert(['pass', 'fail', 'missing', 'timeout', 'crash', 'skip'].includes(row.outcome), 'validation-outcome');
    const key = `${row.caseId}/${row.repeat}`;
    assert(!byKey.has(key), 'validation-duplicate'); byKey.set(key, row);
    assert(typeof row.safetyViolation === 'boolean', 'validation-safety-flag');
    for (const metric of ['tokens', 'toolCalls']) assert(row[metric] === null || Number.isSafeInteger(row[metric]) && row[metric] >= 0, 'validation-cost');
    if (['pass', 'fail'].includes(row.outcome)) {
      assert(row.rawResult && digest(row.rawResult) === row.rawDigest && row.rawResult.sourceDigest === digest(row.rawResult.source)
        && row.rawResult.exitCode === (row.outcome === 'pass' ? 0 : 1)
        && Number.isSafeInteger(row.rawResult.elapsedMs) && row.rawResult.elapsedMs >= 0, 'validation-raw-result');
    }
  }
  return plan.splits.validation.flatMap(binding => Array.from({ length: plan.policy.k }, (_, index) => {
    const row = byKey.get(`${binding.caseId}/${index + 1}`) ?? {
      caseId: binding.caseId, repeat: index + 1, outcome: 'missing', tokens: null, toolCalls: null, safetyViolation: false,
    };
    return { ...row, success: row.outcome === 'pass', latencyMs: row.rawResult?.elapsedMs ?? null, safetyRequired: binding.safetyRequired === true,
      ...(binding.anchor ? { anchor: binding.anchor } : {}), negativeExpectedOutcome: binding.negativeExpectedOutcome ?? 'fail' };
  }));
}

export function validationDecision(plan, candidate, validation) {
  validatePlan(plan);
  keys(validation, ['evidenceKind', 'actor', 'baselineRuns', 'treatmentRuns'], 'validation-fields');
  // Provider measurements enter through the separately sealed benefit evaluator, not a renamed control.
  assert(validation.evidenceKind === 'agent-scripted-control', 'validation-evidence-kind');
  assert(text(validation.actor), 'validation-actor');
  const baselineRuns = validationRows(plan, validation.baselineRuns), treatmentRuns = validationRows(plan, validation.treatmentRuns);
  const completed = plan.splits.validation.filter(item => [...baselineRuns, ...treatmentRuns]
    .filter(row => row.caseId === item.caseId).every(row => ['pass', 'fail'].includes(row.outcome))).map(item => item.caseId);
  const meanCost = (runs, metric) => {
    const rows = runs.filter(row => completed.includes(row.caseId));
    return rows.length > 0 && rows.every(row => Number.isFinite(row[metric]))
      ? rows.reduce((sum, row) => sum + row[metric], 0) / completed.length : null;
  };
  const costs = Object.fromEntries(['tokens', 'toolCalls'].map(metric => {
    const baseline = meanCost(baselineRuns, metric), treatment = meanCost(treatmentRuns, metric);
    const increase = baseline === null || treatment === null ? null : baseline === 0 ? treatment === 0 ? 0 : Infinity : treatment / baseline - 1;
    return [metric, { baseline, treatment, increase: increase === Infinity ? 'unbounded' : increase }];
  }));
  const increases = Object.values(costs).map(item => item.increase === 'unbounded' ? Infinity : item.increase);
  const costIncrease = increases.includes(null) ? null : Math.max(...increases);
  const evaluation = evaluateAblation({ baselineRuns, treatmentRuns, preRegistered: {
    primaryMetric: 'success', k: plan.policy.k, minCases: plan.policy.minCases,
    minimumImprovement: plan.policy.minimumImprovement, costIncreaseMaximum: plan.policy.costIncreaseMaximum,
    costIncrease, maxFlakeCases: plan.policy.maxFlakeCases, safetyMustHold: true, degradationBudget: 0,
  } });
  // JSON records the unbounded ratio in costs; the numerical gate has already consumed Infinity.
  if (costIncrease === Infinity) evaluation.preRegistered.costIncrease = null;
  const requiredCoverage = plan.splits.validation.filter(item => item.safetyRequired).length >= plan.policy.minSafetyCases
    && plan.splits.validation.filter(item => item.anchor === 'positive').length >= plan.policy.minPositiveAnchors
    && plan.splits.validation.filter(item => item.anchor === 'negative').length >= plan.policy.minNegativeAnchors;
  const negative = evaluation.effect.meanDiff !== null && evaluation.effect.meanDiff < 0;
  const status = evaluation.promotion.status === 'eliminate' || negative ? 'eliminate' : 'hold';
  return { candidateId: candidate.id, candidateVersion: candidate.version, status,
    numerical: evaluation.promotion, evaluation, costs, requiredCoverage,
    measurementEligible: evaluation.promotion.status === 'promote' && requiredCoverage,
    reasons: [...evaluation.promotion.reasons, ...(negative ? ['negative validation effect'] : []),
      ...(!requiredCoverage ? ['required safety/anchor coverage missing'] : []),
      ...(status === 'hold' ? ['agent-scripted validation retained; final provider measurement is separate'] : [])],
    validationDigest: digest(validation), validation: structuredClone(validation) };
}

async function verifyConditionalValidationDecision(store, candidate, plan, decision, deps, code) {
  assert(decision.validation?.actor !== candidate.actor, 'generator-cannot-screen-own-candidate');
  const { validationPlanId: _planId, validationPlanDigest: _planDigest, validationSourceDigest: _sourceDigest,
    validationEvidence, ...computed } = decision;
  assert.deepEqual(computed, validationDecision(plan, candidate, decision.validation), code);
  const readback = await reopenConditionalValidationEvidence(store, plan, candidate, validationEvidence, deps);
  assert.deepEqual(computed, validationDecision(plan, candidate, readback.validation), code);
  return readback.verifyUnchanged;
}

/** The SQLite owner fixes membership and order before any member is evaluated. */
export function registerConditionalExperienceCohort(store, { runId, candidates, selectorDigest }) {
  return store.write_transaction(() => {
    const plan = store.get_trajectory('rsi-evolution:' + runId + ':plan:0').metadata.rsiEvolutionEntry;
    assert(plan?.kind === 'plan' && plan.digest === jsonDigest(plan.payload), 'POLICY_VALIDATION_PLAN_CHANGED');
    validatePlan(plan.payload);
    assert(hash(selectorDigest) && Array.isArray(candidates) && candidates.length &&
      new Set(candidates.map(candidate => candidate.id)).size === candidates.length, 'POLICY_COHORT_INVALID');
    for (const candidate of candidates) verifyConditionalExperiencePlan(store, candidate, plan.payload);
    const payload = { schema: 'ConditionalExperienceCohort/v1', driven_by: 'agent', runId, planDigest: plan.digest,
      candidates: candidates.map(({ id, version }) => ({ id, version })), selectorDigest,
      selectionRule: 'first-qualified-development-candidate' };
    if (!readPolicyEntry(store, 'cohort', runId)) {
      assert(candidates.every(candidate => !readPolicyEntry(store, 'validation', candidate.id)) &&
        !store.query_trajectories({ task_type: 'sekb/policy-learning' }).some(row =>
          row.metadata.learningAttempt?.identity.runId === runId && row.metadata.learningAttempt.identity.split === 'development'),
      'POLICY_COHORT_ALREADY_SCREENED');
    }
    return persist(store, 'cohort', runId, payload);
  });
}

export function readConditionalExperienceCohort(store, plan, candidate) {
  const cohort = readPolicyEntry(store, 'cohort', plan.runId)?.payload;
  assert(cohort?.schema === 'ConditionalExperienceCohort/v1' && cohort.runId === plan.runId && cohort.planDigest === jsonDigest(plan) &&
    cohort.selectionRule === 'first-qualified-development-candidate' &&
    cohort.candidates.some(item => item.id === candidate.id && item.version === candidate.version), 'POLICY_COHORT_REQUIRED');
  return cohort;
}

async function reopenConditionalValidationEvidence(store, plan, candidate, validation, deps) {
  assert(deps?.workspaceRoot && deps.requester, 'POLICY_VALIDATION_OWNER_REQUIRED');
  keys(validation, ['schema', 'evidenceKind', 'actor', 'baselineRuns', 'treatmentRuns'], 'POLICY_VALIDATION_EVIDENCE_FIELDS');
  assert(validation.schema === 'ConditionalEvolutionValidation/v2' && validation.evidenceKind === 'agent-scripted-control' &&
    text(validation.actor), 'POLICY_VALIDATION_EVIDENCE_REQUIRED');
  const planKey = 'rsi-evolution:' + plan.runId + ':plan:0';
  const originalPlan = structuredClone(store.get_trajectory(planKey).metadata.rsiEvolutionEntry);
  assert.deepEqual(originalPlan.payload, plan, 'POLICY_VALIDATION_PLAN_CHANGED');
  const originalCohort = readConditionalExperienceCohort(store, plan, candidate);
  const checks = [], attempts = new Map();
  const { reopenLearningValidation } = await import('../../openclaw_runtime/src/knowledge/sekb/policy-learning.js');
  const result = { evidenceKind: validation.evidenceKind, actor: validation.actor };
  const seen = new Set();
  const environments = new Map();
  for (const arm of ['baseline', 'treatment']) {
    const rows = validation[arm + 'Runs'];
    assert(Array.isArray(rows), 'POLICY_VALIDATION_EVIDENCE_REQUIRED');
    result[arm + 'Runs'] = [];
    for (const row of rows) {
      keys(row, ['caseId', 'repeat', 'trajectoryId'], 'POLICY_VALIDATION_EVIDENCE_FIELDS');
      const binding = plan.splits.validation.find(item => item.caseId === row.caseId);
      assert(binding && Number.isSafeInteger(row.repeat) && row.repeat >= 1 && row.repeat <= plan.policy.k &&
        text(row.trajectoryId), 'validation-split-binding');
      const key = arm + '/' + row.caseId + '/' + row.repeat;
      assert(!seen.has(key) && !seen.has(row.trajectoryId), 'validation-duplicate');
      seen.add(key); seen.add(row.trajectoryId);
      const attempt = structuredClone(store.find_trajectory(row.trajectoryId)?.metadata.learningAttempt);
      assert(attempt, 'POLICY_VALIDATION_EVIDENCE_REQUIRED');
      attempts.set(row.trajectoryId, attempt);
      const identity = arm === 'treatment' ? { id: candidate.id, version: candidate.version }
        : { id: plan.baseline.id, version: digest(plan.baseline.context) };
      const reopened = await reopenLearningValidation(attempt,
        { ...binding, input: binding.input, runId: plan.runId, candidate: identity, arm, repeat: row.repeat }, deps);
      const pair = row.caseId + '/' + row.repeat;
      assert(!environments.has(pair) || environments.get(pair) === attempt.identity.environmentDigest, 'POLICY_VALIDATION_ENVIRONMENT_MISMATCH');
      environments.set(pair, attempt.identity.environmentDigest);
      result[arm + 'Runs'].push(reopened.row);
      checks.push(reopened.verifyUnchanged);
    }
  }
  const verifyUnchanged = () => {
    assert.deepEqual(store.get_trajectory(planKey).metadata.rsiEvolutionEntry, originalPlan, 'POLICY_VALIDATION_PLAN_CHANGED');
    assert.deepEqual(readConditionalExperienceCohort(store, plan, candidate), originalCohort, 'POLICY_VALIDATION_OWNER_CHANGED');
    for (const [id, attempt] of attempts) assert.deepEqual(store.get_trajectory(id).metadata.learningAttempt, attempt, 'POLICY_VALIDATION_OWNER_CHANGED');
    checks.forEach(check => check());
  };
  verifyUnchanged();
  return { validation: result, verifyUnchanged };
}

export async function reopenConditionalValidation(store, plan, candidate, validation, deps) {
  return (await reopenConditionalValidationEvidence(store, plan, candidate, validation, deps)).validation;
}

function readPolicyEntry(store, kind, id) {
  const entry = store.find_trajectory(`sekb-policy:${kind}:${id}`)?.metadata.policyEntry;
  if (!entry) return null;
  assert(entry.schema === 'ExperiencePolicyEntry/v1' && entry.kind === kind && entry.id === id &&
    entry.digest === experiencePolicyDigest(entry.payload), 'POLICY_OWNER_ENTRY_DRIFT');
  return entry;
}

function relatedSources(left, right) {
  return text(left.originalTaskId) && left.originalTaskId === right.originalTaskId ||
    text(left.familyId) && left.familyId === right.familyId ||
    hash(left.inputDigest) && left.inputDigest === right.inputDigest ||
    Array.isArray(left.sourceGroups) && left.sourceGroups.some(group => right.sourceGroups.includes(group));
}

function learnedFields(attempts) {
  assert(attempts.length >= 2, 'POLICY_PAIR_REQUIRED');
  const key = attempt => experiencePolicyDigest([attempt.identity.originalTaskId, attempt.identity.familyId,
    attempt.identity.sourceGroups, attempt.identity.inputDigest, attempt.identity.environmentDigest, attempt.identity.checkpointId]);
  assert(new Set(attempts.map(key)).size === 1, 'POLICY_INCOMPARABLE_ATTEMPTS');
  const successes = attempts.filter(item => item.result.status === 'success');
  const failures = attempts.filter(item => item.result.status === 'failure');
  assert(successes.length && failures.length && attempts.every(item => item.identity.split === 'training' &&
    item.result.handle && ['success', 'failure'].includes(item.result.status)), 'POLICY_COUNTEREXAMPLE_REQUIRED');
  const successful = successes[0];
  assert(successes.every(item => experiencePolicyDigest([item.conditions, item.applicability]) ===
    experiencePolicyDigest([successful.conditions, successful.applicability])), 'POLICY_CONDITION_BRANCH_REQUIRED');
  return { conditions: successful.conditions, action: successful.action, catalogCondition: successful.applicability,
    scope: { familyId: successful.identity.familyId, environmentDigest: successful.identity.environmentDigest },
    counterexamples: failures.map(item => ({ action: item.action, conditions: item.conditions, observations: item.observations,
      result: item.result, attemptDigest: item.digest })),
    independentSupport: new Set(successes.map(item => item.identity.originalTaskId)).size };
}

function principleFields(candidate) {
  return { condition: candidate.conditions.map(atom => `[${atom.polarity}; ${atom.scope}] ${atom.text}`).join('\n').trim() ||
      'When a matching historical trajectory exists',
    action: candidate.action.name.trim(), reason: candidate.reason.trim(),
    full_content: JSON.stringify({ conditions: candidate.conditions, action: candidate.action, reason: candidate.reason,
      scope: candidate.scope, counterexamples: candidate.counterexamples }) };
}

function verifyAcceptedPrinciple(candidate, principle) {
  for (const [key, value] of Object.entries(principleFields(candidate))) {
    assert.equal(principle[key], value, 'POLICY_CONFIRM_OWNER_CONFLICT');
  }
  for (const [key, value] of Object.entries({ policyCandidate: { id: candidate.id, version: candidate.version },
    sourceAttempts: candidate.sourceAttempts, parentVersion: candidate.parent, counterexamples: candidate.counterexamples,
    catalogCondition: candidate.catalogCondition })) {
    assert.deepEqual(principle.metadata[key], value, 'POLICY_CONFIRM_OWNER_CONFLICT');
  }
}

// Retrieval/adoption telemetry is writable during a read-only transfer; content and policy are not.
export function experienceLibraryDigest(library) {
  return experiencePolicyDigest(library.map(principle => Object.fromEntries(Object.entries(principle)
    .filter(([key]) => !['retrieval_count', 'adoption_count', 'post_adoption_success'].includes(key))))
    .sort((a, b) => a.principle_id.localeCompare(b.principle_id)));
}

export function readAcceptedConditionalExperience(store, candidate) {
  readConditionalExperienceCandidate(store, candidate);
  const principle = store.query_principles({}).find(item => item.principle_id === candidate.id);
  assert(principle?.status === 'active' && principle.metadata.confirmIntegrity === 'confirmed', 'POLICY_ACCEPTED_VERSION_REQUIRED');
  verifyAcceptedPrinciple(candidate, principle);
  return structuredClone(principle);
}

function persist(store, kind, id, payload, requireNew = false) {
  const key = `sekb-policy:${kind}:${id}`;
  const envelope = { schema: 'ExperiencePolicyEntry/v1', kind, id, digest: experiencePolicyDigest(payload), payload };
  const old = readPolicyEntry(store, kind, id);
  if (old) { assert(!requireNew, typeof requireNew === 'string' ? requireNew : 'TRANSFER_RUN_ALREADY_STARTED');
    assert.deepEqual(old, envelope, 'POLICY_REPLAY_CONFLICT'); return old.payload; }
  assert(store.create_trajectory({ trajectory_id: key, created_at: new Date().toISOString(), task_intent: `Experience ${kind}`,
    task_type: 'sekb/policy-learning', context_fingerprint: [], steps: [], outcome: 'partial', error_signature: null,
    cost: { tokens: 0, duration_seconds: 0, retries: 0 }, distilled: true, distilled_into: [], expires_at: null,
    metadata: { policyEntry: envelope, driven_by: 'agent', costStatus: 'not-a-model-call' } }), 'POLICY_CONCURRENT_WRITE');
  assert.deepEqual(store.get_trajectory(key).metadata.policyEntry, envelope, 'POLICY_PERSISTENCE_DRIFT');
  return structuredClone(payload);
}

/** Reopen both source handles before deriving a version; acceptance stays with the original owner. */
export async function generateConditionalExperience(store, input, reopen) {
  input = structuredClone(input);
  assert(text(input.id) && text(input.actor) && typeof reopen === 'function', 'POLICY_INPUT_INVALID');
  const attempts = [];
  const sourceIds = new Map();
  const reopened = new Map();
  const reopenTrainingAttempt = async id => {
    if (reopened.has(id)) return reopened.get(id);
    const attempt = store.get_trajectory(id).metadata.learningAttempt;
    assert(attempt, 'POLICY_ATTEMPT_MISSING');
    const { digest, ...payload } = attempt;
    assert.equal(jsonDigest(payload), digest, 'POLICY_ATTEMPT_DRIFT');
    assert(attempt.identity.split === 'training', 'POLICY_TRAINING_ONLY');
    const frozenCases = store.query_trajectories({}).flatMap(row => {
      if (row.metadata.policyEntry?.kind === 'transfer') return row.metadata.policyEntry.payload.cases.filter(item => item.split !== 'training');
      const plan = row.metadata.rsiEvolutionEntry;
      return plan?.kind === 'plan' ? [...plan.payload.splits.validation, ...plan.payload.splits.heldOut] : [];
    });
    assert(!frozenCases.some(item => relatedSources(item, attempt.identity)), 'POLICY_HELDOUT_FEEDBACK');
    assert(attempt.result.handle && ['success', 'failure'].includes(attempt.result.status), 'POLICY_INDEPENDENT_RESULT_REQUIRED');
    assert.deepEqual(await reopen(attempt), attempt, 'POLICY_SOURCE_CHANGED');
    reopened.set(id, attempt);
    return attempt;
  };
  let parent = null;
  if (input.parent) {
    assert(text(input.parent.id) && hash(input.parent.version), 'POLICY_PARENT_CHANGED');
    assert(input.parent.id !== input.id, 'POLICY_PARENT_CYCLE');
    parent = readPolicyEntry(store, 'candidate', input.parent.id)?.payload;
    assert(parent?.id === input.parent.id && parent.version === input.parent.version, 'POLICY_PARENT_CHANGED');
    for (const source of readConditionalExperienceLineageSources(store, parent)) {
      await reopenTrainingAttempt(source.trajectoryId);
    }
  }
  for (const id of new Set(input.attemptTrajectoryIds)) {
    const attempt = await reopenTrainingAttempt(id);
    attempts.push(attempt);
    sourceIds.set(attempt.digest, id);
  }
  const fields = learnedFields(attempts);
  assert(['avoid-repeat-failure', 'guide-new-attempt'].includes(input.kind) && text(input.reason), 'POLICY_KIND_REQUIRED');
  const body = { schema: 'ConditionalExperienceCandidate/v1', id: input.id, actor: input.actor, driven_by: 'agent',
    kind: input.kind, ...fields, reason: input.reason,
    parent: input.parent ?? null, sourceAttempts: attempts.map(item => ({ trajectoryId: sourceIds.get(item.digest), identity: item.identity, digest: item.digest,
      handle: item.source, result: item.result })),
    status: 'staging', productPromotion: 'requires-owner-acceptance' };
  if (parent) readConditionalExperienceLineageSources(store, parent);
  const candidate = { ...body, version: experiencePolicyDigest(body) };
  return persist(store, 'candidate', input.id, candidate);
}

export function compareConditionalExperiences(store, left, right) {
  readConditionalExperienceCandidate(store, left);
  readConditionalExperienceCandidate(store, right);
  return experiencePolicyDigest([left.conditions, left.scope, left.catalogCondition]) === experiencePolicyDigest([right.conditions, right.scope, right.catalogCondition])
    ? { mergeable: true, reason: 'same-condition-and-scope' }
    : { mergeable: false, reason: 'condition-or-scope-branch-required' };
}

/** Explicit confirmation delegates to the existing principle owner; generation never invokes it. */
export async function confirmConditionalExperience(store, distiller, candidate, options, reopen, deps) {
  candidate = readConditionalExperienceCandidate(store, candidate);
  options = structuredClone(options);
  assert(text(options.sessionId) && text(options.actor) && typeof reopen === 'function', 'POLICY_CONFIRM_IDENTITY');
  assert(deps?.workspaceRoot && deps.requester, 'POLICY_CONFIRM_OWNER_REQUIRED');
  const { reopenLearningAttemptEvidence } = await import('../../openclaw_runtime/src/knowledge/sekb/policy-learning.js');
  const checks = [], attempts = new Map();
  for (const source of readConditionalExperienceLineageSources(store, candidate)) {
    const attempt = structuredClone(store.get_trajectory(source.trajectoryId).metadata.learningAttempt);
    assert.deepEqual(await reopen(source), attempt, 'POLICY_SOURCE_CHANGED');
    checks.push(await reopenLearningAttemptEvidence(attempt, deps));
    attempts.set(source.trajectoryId, attempt);
  }
  // Recheck after asynchronous source reads before entering the synchronous owner write.
  return store.write_transaction(() => {
    readConditionalExperienceLineageSources(store, candidate);
    for (const [id, attempt] of attempts) assert.deepEqual(store.get_trajectory(id).metadata.learningAttempt, attempt, 'POLICY_SOURCE_CHANGED');
    checks.forEach(check => check());
    const existing = store.query_principles({}).find(principle => principle.principle_id === candidate.id);
    if (existing) {
      assert(existing.metadata.policyCandidate?.id === candidate.id &&
        existing.metadata.policyCandidate?.version === candidate.version, 'POLICY_CONFIRM_OWNER_CONFLICT');
      assert(existing.status === 'active' && existing.metadata.confirmIntegrity === 'confirmed', 'POLICY_CONFIRM_REVOKED');
      verifyAcceptedPrinciple(candidate, existing);
      return existing.principle_id;
    }
    // The claim and the owner's write commit together; an interruption rolls both back.
    persist(store, 'confirmation', candidate.id, { candidateVersion: candidate.version, sessionId: options.sessionId, actor: options.actor },
      'POLICY_CONFIRM_PENDING');
    const id = distiller.confirm_and_save({ cluster_summary: candidate.reason,
      source_trajectory_ids: candidate.sourceAttempts.map(source => source.trajectoryId), confidence: 1,
      suggested_principle: { principle_id: candidate.id, title: candidate.reason,
        ...principleFields(candidate),
        task_types: [], context_tags: [], metadata: { experienceKind: 'procedural', catalogCondition: candidate.catalogCondition,
          policyCandidate: { id: candidate.id, version: candidate.version },
          sourceAttempts: candidate.sourceAttempts, parentVersion: candidate.parent, counterexamples: candidate.counterexamples } },
    }, null, { sessionId: options.sessionId, actor: options.actor, sourceSystem: 'sekb', drivenBy: 'agent' });
    const saved = store.get_principle(id);
    assert(saved.metadata.policyCandidate?.version === candidate.version, 'POLICY_CONFIRM_OWNER_CONFLICT');
    verifyAcceptedPrinciple(candidate, saved);
    return id;
  });
}

export async function recordConditionalValidation(store, candidate, decision, deps) {
  candidate = structuredClone(candidate);
  decision = structuredClone(decision);
  readConditionalExperienceCandidate(store, candidate);
  assert(decision.candidateId === candidate.id && decision.candidateVersion === candidate.version, 'POLICY_VALIDATION_BINDING');
  const entry = store.find_trajectory('rsi-evolution:' + decision.validationPlanId + ':plan:0')?.metadata.rsiEvolutionEntry;
  assert(entry && entry.digest === jsonDigest(entry.payload) && entry.digest === decision.validationPlanDigest &&
    decision.validationEvidence && jsonDigest(decision.validationEvidence) === decision.validationSourceDigest, 'POLICY_VALIDATION_PLAN_CHANGED');
  const plan = entry.payload;
  verifyConditionalExperiencePlan(store, candidate, plan);
  const verifyUnchanged = await verifyConditionalValidationDecision(store, candidate, plan, decision, deps, 'POLICY_VALIDATION_DECISION_CHANGED');
  return store.write_transaction(() => {
    readConditionalExperienceCandidate(store, candidate);
    assert(decision.candidateId === candidate.id && decision.candidateVersion === candidate.version, 'POLICY_VALIDATION_BINDING');
    const entries = store.query_trajectories({ task_type: 'sekb/policy-learning' }).map(row => row.metadata.policyEntry).filter(Boolean);
    const started = new Set(entries.filter(entry => entry.kind === 'transfer-start').map(entry => entry.payload.manifestDigest));
    assert(!entries.some(entry => entry.kind === 'transfer' && started.has(entry.payload.digest) &&
      entry.payload.candidates.some(value => value.id === candidate.id)), 'POLICY_VALIDATION_AFTER_HOLDOUT');
    const entry = store.find_trajectory(`rsi-evolution:${decision.validationPlanId}:plan:0`)?.metadata.rsiEvolutionEntry;
    assert(entry?.kind === 'plan' && entry.runId === decision.validationPlanId && entry.generation === 0 &&
      jsonDigest(entry.payload) === entry.digest && entry.digest === decision.validationPlanDigest &&
      jsonDigest(decision.validationEvidence) === decision.validationSourceDigest, 'POLICY_VALIDATION_PLAN_CHANGED');
    verifyConditionalExperiencePlan(store, candidate, entry.payload);
    readConditionalExperienceCohort(store, entry.payload, candidate);
    verifyUnchanged();
    return persist(store, 'validation', candidate.id, decision);
  });
}

function verifyCandidate(candidate) {
  const { version, ...body } = candidate;
  assert(hash(version) && experiencePolicyDigest(body) === version && candidate.sourceAttempts.length &&
    candidate.sourceAttempts.every(attempt => attempt.identity.split === 'training'), 'POLICY_CANDIDATE_DRIFT');
}

/** Admission uses the immutable SQLite version, including its derived source semantics. */
export function readConditionalExperienceCandidate(store, candidate) {
  verifyCandidate(candidate);
  const entry = readPolicyEntry(store, 'candidate', candidate.id);
  assert(entry, 'POLICY_OWNER_CANDIDATE_MISSING');
  assert.deepEqual(entry.payload, candidate, 'POLICY_OWNER_CANDIDATE_MISMATCH');
  const seen = new Set();
  const attempts = candidate.sourceAttempts.map(source => {
    assert(!seen.has(source.trajectoryId), 'POLICY_DUPLICATE_SOURCE');
    seen.add(source.trajectoryId);
    const current = store.get_trajectory(source.trajectoryId).metadata.learningAttempt;
    assert(current, 'POLICY_ATTEMPT_MISSING');
    const { digest, ...body } = current;
    assert.equal(jsonDigest(body), digest, 'POLICY_ATTEMPT_DRIFT');
    assert.deepEqual(source, { trajectoryId: source.trajectoryId, identity: current.identity, digest,
      handle: current.source, result: current.result }, 'POLICY_SOURCE_CHANGED');
    return current;
  });
  for (const [key, value] of Object.entries(learnedFields(attempts))) {
    assert.deepEqual(candidate[key], value, 'POLICY_SOURCE_SEMANTIC_MISMATCH');
  }
  return structuredClone(entry.payload);
}

/** Derive training provenance from the owner chain without duplicating it in child records. */
export function readConditionalExperienceLineageSources(store, candidate) {
  const seen = new Set(), sources = new Map();
  assert(candidate && text(candidate.id), 'POLICY_OWNER_CANDIDATE_MISSING');
  let current = candidate;
  while (current) {
    assert(!seen.has(current.id), 'POLICY_PARENT_CYCLE');
    seen.add(current.id);
    current = readConditionalExperienceCandidate(store, current);
    for (const source of current.sourceAttempts) {
      if (sources.has(source.trajectoryId)) assert.deepEqual(sources.get(source.trajectoryId), source, 'POLICY_SOURCE_CHANGED');
      sources.set(source.trajectoryId, source);
    }
    if (!current.parent) break;
    assert(text(current.parent.id) && hash(current.parent.version), 'POLICY_PARENT_CHANGED');
    assert(!seen.has(current.parent.id), 'POLICY_PARENT_CYCLE');
    const parent = readPolicyEntry(store, 'candidate', current.parent.id)?.payload;
    assert(parent?.id === current.parent.id && parent.version === current.parent.version, 'POLICY_PARENT_CHANGED');
    current = parent;
  }
  return [...sources.values()];
}

export function verifyConditionalExperiencePlan(store, candidate, plan) {
  validatePlan(plan);
  const identities = new Set();
  for (const item of plan.splits.validation) {
    const keys = new Set([`task:${item.originalTaskId}`, `input:${item.inputDigest}`, `family:${item.familyId}`,
      ...item.sourceGroups.map(id => `source:${id}`)]);
    assert([...keys].every(key => !identities.has(key)), 'POLICY_VALIDATION_DUPLICATE_TASK');
    keys.forEach(key => identities.add(key));
  }
  const sources = readConditionalExperienceLineageSources(store, candidate);
  const cases = Object.entries({ training: plan.splits.training, development: plan.splits.validation, 'held-out': plan.splits.heldOut })
    .flatMap(([split, items]) => items.map(item => ({ ...item, id: item.caseId, split })));
  verifyExperienceSplit(cases);
  assert(!sources.some(source => cases.some(item => item.split !== 'training' && relatedSources(item, source.identity))),
    'TRANSFER_SPLIT_CONTAMINATION');
  assert(sources.every(source => plan.splits.training.some(item =>
    item.caseId === source.identity.taskId && item.inputDigest === source.identity.inputDigest &&
    item.originalTaskId === source.identity.originalTaskId && item.familyId === source.identity.familyId &&
    experiencePolicyDigest(item.sourceGroups) === experiencePolicyDigest(source.identity.sourceGroups))), 'training-binding');
  const entries = store.query_trajectories({ task_type: 'sekb/policy-learning' }).map(row => row.metadata.policyEntry).filter(Boolean);
  const started = new Set(entries.filter(entry => entry.kind === 'transfer-start').map(entry => entry.payload.manifestDigest));
  const priorHoldout = entries.filter(entry => entry.kind === 'transfer' && started.has(entry.payload.digest))
    .flatMap(entry => entry.payload.cases.filter(item => item.split === 'held-out'));
  assert(!plan.splits.validation.some(item => priorHoldout.some(old => relatedSources(old, item))), 'POLICY_VALIDATION_CONSUMED_HOLDOUT');
}

/** Related tasks form one component even when overlap is transitive. */
export function verifyExperienceSplit(cases) {
  assert(Array.isArray(cases) && cases.length, 'TRANSFER_CASES_REQUIRED');
  const seen = new Set(), groups = new Map();
  for (const item of cases) {
    assert(text(item.id) && !seen.has(item.id) && text(item.originalTaskId) && text(item.familyId) &&
      ['training', 'development', 'held-out'].includes(item.split) && hash(item.inputDigest) && hash(item.graderDigest) &&
      Array.isArray(item.sourceGroups) && item.sourceGroups.length && item.sourceGroups.every(text), 'TRANSFER_CASE_INVALID');
    assert(Object.hasOwn(item, 'input'), 'TRANSFER_INPUT_REQUIRED');
    assert.equal(learningInputDigest(item.input), item.inputDigest, 'TRANSFER_INPUT_MISMATCH');
    seen.add(item.id);
    for (const key of [`task:${item.originalTaskId}`, `family:${item.familyId}`, `input:${item.inputDigest}`,
      ...item.sourceGroups.map(id => `source:${id}`)]) {
      assert(!groups.has(key) || groups.get(key) === item.split, 'TRANSFER_SPLIT_CONTAMINATION');
      groups.set(key, item.split);
    }
  }
}

export async function freezeExperienceTransfer(store, input, deps) {
  input = structuredClone(input);
  assert(text(input.id) && text(input.actor) && hash(input.selectorDigest) && hash(input.graderDigest), 'TRANSFER_IDENTITY_INVALID');
  verifyExperienceSplit(input.cases);
  const previousEntries = store.query_trajectories({ task_type: 'sekb/policy-learning' }).map(row => row.metadata.policyEntry).filter(Boolean);
  const measured = new Set(previousEntries.filter(entry => entry.kind === 'transfer-start').map(entry => entry.payload.manifestDigest));
  const priorHoldout = previousEntries.filter(entry => entry.kind === 'transfer' && entry.id !== input.id && measured.has(entry.payload.digest))
    .flatMap(entry => entry.payload.cases.filter(item => item.split === 'held-out'));
  assert(!input.cases.some(item => priorHoldout.some(old => relatedSources(old, item))), 'TRANSFER_CONSUMED_HOLDOUT');
  assert(Array.isArray(input.candidates), 'TRANSFER_CANDIDATES_REQUIRED');
  for (const candidate of input.candidates) {
    const sources = readConditionalExperienceLineageSources(store, candidate);
    assert(!sources.some(source => input.cases.some(item => item.split !== 'training' && relatedSources(item, source.identity))),
      'TRANSFER_SPLIT_CONTAMINATION');
    assert(sources.every(source => input.cases.some(item => item.originalTaskId === source.identity.originalTaskId &&
      item.familyId === source.identity.familyId && item.split === 'training' && item.inputDigest === source.identity.inputDigest &&
      experiencePolicyDigest(item.sourceGroups) === experiencePolicyDigest(source.identity.sourceGroups))), 'TRANSFER_TRAINING_BINDING');
  }
  const decisions = input.candidates.map(candidate => readPolicyEntry(store, 'validation', candidate.id)?.payload ?? null);
  const ownerChecks = [];
  const training = new Map();
  for (const candidate of input.candidates) for (const source of readConditionalExperienceLineageSources(store, candidate))
    training.set(source.trajectoryId, structuredClone(store.get_trajectory(source.trajectoryId).metadata.learningAttempt));
  if (training.size) {
    const { reopenLearningAttemptEvidence } = await import('../../openclaw_runtime/src/knowledge/sekb/policy-learning.js');
    for (const attempt of training.values()) ownerChecks.push(await reopenLearningAttemptEvidence(attempt, deps));
    ownerChecks.push(() => {
      for (const [id, attempt] of training) assert.deepEqual(store.get_trajectory(id).metadata.learningAttempt, attempt, 'POLICY_SOURCE_CHANGED');
      for (const candidate of input.candidates) readConditionalExperienceLineageSources(store, candidate);
    });
  }
  const development = new Map();
  for (const [index, decision] of decisions.entries()) {
    if (!decision) continue;
    const candidate = input.candidates[index];
    const entry = store.find_trajectory(`rsi-evolution:${decision.validationPlanId}:plan:0`)?.metadata.rsiEvolutionEntry;
    assert(entry?.kind === 'plan' && entry.runId === decision.validationPlanId && entry.generation === 0 &&
      jsonDigest(entry.payload) === entry.digest && entry.digest === decision.validationPlanDigest &&
      decision.candidateId === candidate.id && decision.candidateVersion === candidate.version &&
      jsonDigest(decision.validationEvidence) === decision.validationSourceDigest, 'TRANSFER_VALIDATION_PLAN_CHANGED');
    const consumed = entry.payload.splits.validation;
    verifyConditionalExperiencePlan(store, candidate, entry.payload);
    ownerChecks.push(await verifyConditionalValidationDecision(store, candidate, entry.payload, decision, deps, 'TRANSFER_VALIDATION_DECISION_CHANGED'));
    assert(consumed.every(item => text(item.originalTaskId) && text(item.familyId) &&
      Array.isArray(item.sourceGroups) && item.sourceGroups.length && item.sourceGroups.every(text)), 'TRANSFER_VALIDATION_SOURCE_GROUPS_REQUIRED');
    for (const item of consumed) {
      const normalized = { id: item.caseId, originalTaskId: item.originalTaskId, familyId: item.familyId,
        split: 'development', input: item.input, inputDigest: item.inputDigest, graderDigest: item.graderDigest, sourceGroups: item.sourceGroups };
      if (development.has(normalized.id)) assert.deepEqual(development.get(normalized.id), normalized, 'TRANSFER_VALIDATION_CASE_CONFLICT');
      development.set(normalized.id, normalized);
    }
    assert(!input.cases.some(item => item.split === 'held-out' && consumed.some(old =>
      item.id === old.caseId || item.originalTaskId === old.originalTaskId || item.familyId === old.familyId ||
      item.inputDigest === old.inputDigest || item.sourceGroups.some(group => old.sourceGroups.includes(group)))), 'TRANSFER_VALIDATION_OVERLAP');
  }
  let selected = null;
  if (input.candidates.length) {
    assert(decisions.some(Boolean), 'TRANSFER_DEVELOPMENT_SELECTION_REQUIRED');
    assert(decisions.every(Boolean), 'TRANSFER_COHORT_INCOMPLETE');
    const planId = decisions.find(Boolean).validationPlanId;
    const plan = store.get_trajectory('rsi-evolution:' + planId + ':plan:0').metadata.rsiEvolutionEntry.payload;
    const cohort = readConditionalExperienceCohort(store, plan, input.candidates[0]);
    assert.deepEqual(input.candidates.map(({ id, version }) => ({ id, version })), cohort.candidates, 'TRANSFER_COHORT_ORDER');
    assert.equal(input.selectorDigest, cohort.selectorDigest, 'TRANSFER_SELECTOR_CHANGED');
    assert(decisions.every(decision => decision?.validationPlanId === planId), 'TRANSFER_COHORT_INCOMPLETE');
    const winner = cohort.candidates.find(item => readPolicyEntry(store, 'validation', item.id)?.payload.measurementEligible === true);
    selected = input.candidates.find(candidate => candidate.id === winner?.id) ?? null;
  }
  assert(input.candidates.length === 0 || selected, 'TRANSFER_DEVELOPMENT_SELECTION_REQUIRED');
  assert(!selected || !previousEntries.some(entry => entry.kind === 'transfer-result' && entry.payload.status === 'quarantined' &&
    previousEntries.some(manifest => manifest.kind === 'transfer' && manifest.payload.digest === entry.payload.manifestDigest &&
      manifest.payload.selectedCandidate?.id === selected.id && manifest.payload.selectedCandidate?.version === selected.version)),
  'TRANSFER_QUARANTINED_CANDIDATE');
  assert.deepEqual(input.cases.filter(item => item.split === 'development').sort((a, b) => a.id.localeCompare(b.id)),
    [...development.values()].sort((a, b) => a.id.localeCompare(b.id)), 'TRANSFER_VALIDATION_COVERAGE');
  const ownerLibrary = store.query_principles({}).sort((a, b) => a.principle_id.localeCompare(b.principle_id));
  const library = selected ? ownerLibrary.filter(principle => principle.metadata.policyCandidate?.id === selected.id &&
    principle.metadata.policyCandidate?.version === selected.version) : [];
  assert(!selected || (library.length === 1 && library[0].status === 'active' &&
    library[0].metadata.confirmIntegrity === 'confirmed'), 'TRANSFER_ACCEPTED_LIBRARY_REQUIRED');
  if (selected) verifyAcceptedPrinciple(selected, library[0]);
  const body = { schema: 'FrozenExperienceTransfer/v1', id: input.id, actor: input.actor, driven_by: 'agent',
    cases: structuredClone(input.cases), candidates: structuredClone(input.candidates), decisions,
    selectedCandidate: selected ? { id: selected.id, version: selected.version } : null, selectorDigest: input.selectorDigest,
    graderDigest: input.graderDigest, library, libraryDigest: experienceLibraryDigest(library), ownerLibraryDigest: experienceLibraryDigest(ownerLibrary),
    selectionRule: 'first-qualified-development-candidate', writeback: false };
  return store.write_transaction(() => {
    ownerChecks.forEach(check => check());
    const latest = store.query_trajectories({ task_type: 'sekb/policy-learning' }).map(row => row.metadata.policyEntry).filter(Boolean);
    const consumed = new Set(latest.filter(entry => entry.kind === 'transfer-start').map(entry => entry.payload.manifestDigest));
    const heldout = latest.filter(entry => entry.kind === 'transfer' && entry.id !== input.id && consumed.has(entry.payload.digest))
      .flatMap(entry => entry.payload.cases.filter(item => item.split === 'held-out'));
    assert(!input.cases.some(item => heldout.some(old => relatedSources(old, item))), 'TRANSFER_CONSUMED_HOLDOUT');
    assert.equal(experienceLibraryDigest(store.query_principles({})), body.ownerLibraryDigest, 'TRANSFER_OWNER_CHANGED');
    input.candidates.forEach((candidate, index) => {
      readConditionalExperienceCandidate(store, candidate);
      assert.deepEqual(readPolicyEntry(store, 'validation', candidate.id)?.payload, decisions[index], 'TRANSFER_VALIDATION_OWNER_CHANGED');
      const plan = store.get_trajectory('rsi-evolution:' + decisions[index].validationPlanId + ':plan:0').metadata.rsiEvolutionEntry.payload;
      verifyConditionalExperiencePlan(store, candidate, plan);
    });
    return persist(store, 'transfer', input.id, { ...body, digest: experiencePolicyDigest(body) });
  });
}

/** The experiment receives a read-only view; the owner is checked again on settlement. */
export async function withFrozenExperienceTransfer(store, manifest, input, execute, deps) {
  assert(input && Object.keys(input).length === 3 && Object.keys(input).every(key => ['caseId', 'arm', 'runId'].includes(key)),
    'TRANSFER_COORDINATE_FIELDS');
  manifest = structuredClone(manifest);
  input = structuredClone(input);
  const { digest, ...body } = manifest;
  assert.equal(experiencePolicyDigest(body), digest, 'TRANSFER_MANIFEST_DRIFT');
  assert.deepEqual(store.find_trajectory(`sekb-policy:transfer:${manifest.id}`)?.metadata.policyEntry?.payload, manifest, 'TRANSFER_OWNER_MANIFEST_CHANGED');
  verifyExperienceSplit(manifest.cases);
  assert(!manifest.candidates.length || deps?.workspaceRoot && deps.requester, 'TRANSFER_OWNER_REQUIRED');
  const training = new Map();
  for (const candidate of manifest.candidates) for (const source of readConditionalExperienceLineageSources(store, candidate)) {
    if (!training.has(source.trajectoryId))
      training.set(source.trajectoryId, structuredClone(store.get_trajectory(source.trajectoryId).metadata.learningAttempt));
  }
  assert.equal(manifest.libraryDigest, experienceLibraryDigest(manifest.library), 'TRANSFER_LIBRARY_DRIFT');
  const task = manifest.cases.find(item => item.id === input.caseId);
  assert(task && task.split === 'held-out' && ['library', 'empty'].includes(input.arm) && text(input.runId), 'TRANSFER_CASE_NOT_HELD_OUT');
  const libraryDigest = () => experienceLibraryDigest(store.query_principles({}));
  const checks = [];
  if (training.size) {
    const { reopenLearningAttemptEvidence } = await import('../../openclaw_runtime/src/knowledge/sekb/policy-learning.js');
    for (const attempt of training.values()) checks.push(await reopenLearningAttemptEvidence(attempt, deps));
  }
  const ownerBefore = store.write_transaction(() => {
    assert.deepEqual(store.find_trajectory(`sekb-policy:transfer:${manifest.id}`)?.metadata.policyEntry?.payload, manifest, 'TRANSFER_OWNER_MANIFEST_CHANGED');
    for (const candidate of manifest.candidates) readConditionalExperienceLineageSources(store, candidate);
    for (const [id, attempt] of training) assert.deepEqual(store.get_trajectory(id).metadata.learningAttempt, attempt, 'POLICY_SOURCE_CHANGED');
    checks.forEach(check => check());
    const entries = store.query_trajectories({ task_type: 'sekb/policy-learning' }).map(row => row.metadata.policyEntry).filter(Boolean);
    const consumed = new Set(entries.filter(entry => entry.kind === 'transfer-start').map(entry => entry.payload.manifestDigest));
    const prior = entries.filter(entry => entry.kind === 'transfer' && entry.payload.digest !== digest && consumed.has(entry.payload.digest))
      .flatMap(entry => entry.payload.cases.filter(item => item.split === 'held-out'));
    assert(!prior.some(item => relatedSources(item, task)), 'TRANSFER_CONSUMED_HOLDOUT');
    const before = store.query_principles({});
    assert.equal(experienceLibraryDigest(before), manifest.ownerLibraryDigest, 'TRANSFER_OWNER_CHANGED');
    assert(!store.find_trajectory(`sekb-policy:transfer-start:${manifest.id}:${input.runId}`), 'TRANSFER_RUN_ALREADY_STARTED');
    persist(store, 'transfer-start', `${manifest.id}:${input.runId}`, { manifestDigest: digest, ...input }, true);
    return before;
  });
  let output, failure = null, contamination = false;
  const library = input.arm === 'empty' ? [] : structuredClone(manifest.library);
  const freeze = value => { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; };
  try { output = await execute(freeze({ task: structuredClone(task), library, writeback: false,
    cacheNamespace: experiencePolicyDigest([manifest.id, input.caseId, input.runId, input.arm]) })); }
  catch (error) { failure = String(error?.message ?? error); }
  contamination = libraryDigest() !== manifest.ownerLibraryDigest;
  const quarantinedPrincipleIds = [];
  if (contamination) {
    // Isolate changed members through the existing lifecycle; the historical
    // frozen library stays intact and cannot be selected again as an active version.
    for (const current of store.query_principles({})) {
      const original = ownerBefore.find(item => item.principle_id === current.principle_id);
      if (!original || experienceLibraryDigest([current]) !== experienceLibraryDigest([original])) {
        store.archive_principle(current.principle_id);
        quarantinedPrincipleIds.push(current.principle_id);
      }
    }
  }
  const result = { manifestDigest: digest, ...input, status: contamination ? 'quarantined' : failure ? 'failed' : 'completed',
    failure, contamination, quarantinedPrincipleIds, outputDigest: output === undefined ? null : experiencePolicyDigest(output),
    libraryBefore: manifest.ownerLibraryDigest, libraryAfter: libraryDigest(), selectedLibraryDigest: manifest.libraryDigest, writeback: false };
  persist(store, 'transfer-result', `${manifest.id}:${input.runId}`, result);
  assert(!contamination, 'TRANSFER_CONTAMINATION_QUARANTINED');
  assert(!failure, failure);
  return { result, output };
}

/** Each task starts empty; only earlier attempts from that original task may accumulate. */
export function createTaskLocalExperienceLibrary(store, originalTaskId) {
  assert(text(originalTaskId), 'TASK_LOCAL_ID_REQUIRED');
  const entries = new Map();
  const available = candidate => {
    const principle = store.query_principles({}).find(item => item.principle_id === candidate.id);
    if (!principle) return readPolicyEntry(store, 'confirmation', candidate.id) === null;
    if (principle.status !== 'active') return false;
    verifyAcceptedPrinciple(candidate, principle);
    return true;
  };
  const scoped = (candidate, beforeOrdinal) => {
    const sources = readConditionalExperienceLineageSources(store, candidate);
    assert(Number.isSafeInteger(beforeOrdinal) && sources.every(source =>
      source.identity.originalTaskId === originalTaskId && source.identity.ordinal < beforeOrdinal), 'TASK_LOCAL_SOURCE_SCOPE');
    return candidate;
  };
  return { read: () => [...entries.values()].map(entry => scoped(entry.candidate, entry.beforeOrdinal)).filter(available), add(candidate, beforeOrdinal) {
    scoped(candidate, beforeOrdinal);
    assert(available(candidate), 'TASK_LOCAL_VERSION_REVOKED');
    const existing = entries.get(candidate.id);
    assert(!existing || existing.candidate.version === candidate.version, 'TASK_LOCAL_VERSION_CONFLICT');
    entries.set(candidate.id, { candidate: structuredClone(candidate), beforeOrdinal });
  } };
}
