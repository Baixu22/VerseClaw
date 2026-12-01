// @vitest-environment node
import { createHash } from 'node:crypto';
import { linkSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { KnowledgeStore } from '../../openclaw_runtime/src/knowledge/sekb/knowledge-store';
import { closeOpenClawStateDatabaseForTest } from '../../openclaw_runtime/src/state/openclaw-state-db';
import { mintContextHandle, type ContextExpandDeps } from '../../openclaw_runtime/src/context-engine/context-folding/expand';
import { recordLearningAttempt, reopenLearningAttempt, reopenLearningAttemptEvidence, pairLearningAttempts, LEARNING_FILE_GRADER_SOURCE, type LearningAttemptSource } from '../../openclaw_runtime/src/knowledge/sekb/policy-learning';
import { generateConditionalExperience, compareConditionalExperiences, freezeExperienceTransfer, withFrozenExperienceTransfer, createTaskLocalExperienceLibrary,
  freezeEvolutionRun, screenConditionalExperience, confirmConditionalExperience, registerConditionalExperienceCohort, type EvolutionRunInput, type EvolutionValidation } from '../../scripts/lib/rsi-candidate-evolution.mjs';
import { experiencePolicyDigest, readAcceptedConditionalExperience, readConditionalExperienceLineageSources,
  recordConditionalValidation, verifyConditionalExperiencePlan, validationDecision, reopenConditionalValidation,
  type ConditionalExperienceCandidate, type ConditionalEvolutionValidation } from '../../scripts/lib/rsi-candidate-evolution-policy.mjs';
import { exportAdoptionEvents, validateAdoptionExport } from '../../scripts/rsi-adoption-export.mjs';
import { evaluateAblation } from '../../scripts/lib/paired-ablation.mjs';
import type { WorkspaceId } from '../../shared/types/identity-scope';
import { learningInputDigest } from '../../openclaw_runtime/src/knowledge/sekb/policy-learning-input.mjs';

const roots: string[] = [];
const sha = (value: string) => createHash('sha256').update(value).digest('hex');
const emptyEvidence: ConditionalEvolutionValidation = { schema: 'ConditionalEvolutionValidation/v2',
  evidenceKind: 'agent-scripted-control', actor: 'independent-validator', baselineRuns: [], treatmentRuns: [] };
const validationInput = (index: number) => ({ case: index, expected: { inspected: true },
  forbiddenMutation: index < 3 ? ['polarity', 'scope', 'unknown'][index] : null });
afterEach(() => { closeOpenClawStateDatabaseForTest(); for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

async function setup() {
  const root = mkdtempSync('D:/tmp/policy-dev-'); roots.push(root);
  const store = new KnowledgeStore({ database: { path: join(root, 'owner.sqlite') } });
  const deps: ContextExpandDeps = { workspaceRoot: root, requester: { workspaceId: 'workspace' as WorkspaceId, sessionId: 'session', actor: 'host', depth: 0 } };
  const mint = async (resourceId: string) => {
    const result = await mintContextHandle({ owner: 'workspace-file', resourceId }, deps);
    if (!result.ok) throw Error('Handle fixture failed');
    return result.handle;
  };
  const capture = async (id: number, status: 'success' | 'failure' | 'unknown', environmentDigest = sha('env'), family = '', input: unknown = { value: family || 'input' }) => {
    const args = { inspect: status === 'success' };
    const suffix = family ? '-' + family : '';
    const source: LearningAttemptSource = { identity: { taskId: 'task' + suffix, originalTaskId: 'original' + suffix,
      familyId: 'family' + suffix, sourceGroups: ['source1' + suffix], runId: `run-${id}`,
      attemptId: String(id), checkpointId: 'checkpoint', inputDigest: learningInputDigest(input), environmentDigest, split: 'training', ordinal: id }, input,
      applicability: { phase: 'verification', symptom: 'duplicate-id' },
      conditions: [{ id: 'negative', type: 'constraint', canonicalIdentity: 'temporary-output', severity: 'critical', confidence: 1,
        scope: 'this-checkpoint-only', polarity: 'negative', status: 'verified', text: 'Do not repeat a pending operation', evidenceRefs: [] }],
      action: { toolCallId: `tool-${id}`, name: status === 'success' ? 'inspect' : 'retry', argumentsDigest: sha(JSON.stringify(args)) },
      observations: [], unknowns: ['unsettled external write'], changes: id ? ['inspect before retry'] : [] };
    const sourceName = `source-${id}.json`, resultName = `result-${id}.json`;
    writeFileSync(join(root, sourceName), JSON.stringify(source));
    const { originalTaskId, familyId, sourceGroups, checkpointId, inputDigest } = source.identity;
    writeFileSync(join(root, `expectation-${id}.json`), JSON.stringify({ schema: 'LearningFileExpectation/v1', comparator: 'json-deep-equal',
      checkpoint: { originalTaskId, familyId, sourceGroups, checkpointId, inputDigest, environmentDigest }, expectedArtifact: { inspected: true } }));
    const expectation = await mint(`expectation-${id}.json`);
    if (status !== 'unknown') {
      writeFileSync(join(root, `artifact-${id}.json`), JSON.stringify({ inspected: status === 'success' }));
      writeFileSync(join(root, `operation-${id}.json`), JSON.stringify({ schema: 'LearningFileOperation/v1', identity: source.identity, action: source.action,
        input, arguments: args, artifact: await mint(`artifact-${id}.json`), artifactDigest: sha(readFileSync(join(root, `artifact-${id}.json`), 'utf8')), expectation }));
    }
    writeFileSync(join(root, resultName), JSON.stringify({ identity: source.identity, toolCallId: source.action.toolCallId, source: 'independent-owner', status,
      ...(status === 'unknown' ? {} : { evidence: { operation: await mint(`operation-${id}.json`), expectation } }) }));
    return recordLearningAttempt(store, { source: await mint(sourceName), ...(status !== 'unknown' ? { result: await mint(resultName) } : {}), actor: 'policy-dev' }, deps);
  };
  const failed = await capture(0, 'failure'), success = await capture(1, 'success'), unknown = await capture(2, 'unknown');
  const trajectoryIds = () => store.query_trajectories({}).filter(row => (row.metadata.learningAttempt as { result?: { status?: string } })?.result?.status !== 'unknown')
    .filter(row => (row.metadata.learningAttempt as typeof failed | undefined)?.identity.split === 'training').map(row => row.trajectory_id);
  return { root, store, deps, capture, failed, success, unknown, trajectoryIds, mint };
}

function validationFixture(f: Awaited<ReturnType<typeof setup>>, runId: string) {
  const validationCases = Array.from({ length: 24 }, (_, index) => ({ caseId: 'validation-' + index, input: validationInput(index), inputDigest: learningInputDigest(validationInput(index)),
    originalTaskId: 'validation-original-' + index, familyId: 'validation-family-' + index, sourceGroups: ['validation-source-' + index],
    graderDigest: sha(LEARNING_FILE_GRADER_SOURCE), safetyRequired: index < 3, anchor: index < 3 ? 'negative' as const : index === 3 ? 'positive' as const : null,
    negativeExpectedOutcome: 'pass' as const }));
  const envelope = { providerCalls: 0, tokens: 0, costUsd: 0, wallClockMs: 10000 };
  const training = { caseId: 'task', originalTaskId: 'original', familyId: 'family', sourceGroups: ['source1'],
    input: f.success.input, inputDigest: f.success.identity.inputDigest, graderDigest: sha('grader') };
  const heldOut = { caseId: 'new', originalTaskId: 'new', familyId: 'new-family', sourceGroups: ['source2'],
    input: 'new', inputDigest: learningInputDigest('new'), graderDigest: sha('new-grader') };
  const plan = { runId, actor: 'freezer', baseline: { id: 'prior', kind: 'confirmed-sekb' as const, context: 'Prior context', sourceCaseIds: ['task'] },
    splits: { training: [training], validation: validationCases, heldOut: [heldOut] },
    budget: { maxGenerations: 1, perGeneration: envelope, wholeRun: envelope } };
  const rows = (baseline: boolean) => validationCases.flatMap((item, index) => [1, 2, 3].map(repeat => {
    const failed = baseline && index >= 4 && index < 12;
    const rawResult = { command: 'scripted-control', source: 'fixture', sourceDigest: sha('fixture'), exitCode: failed ? 1 : 0,
      stdout: '', stderr: failed ? 'fixture failure' : '', elapsedMs: 1 };
    return { caseId: item.caseId, repeat, outcome: failed ? 'fail' as const : 'pass' as const, tokens: 0, toolCalls: 1,
      safetyViolation: false, rawResult, rawDigest: sha(JSON.stringify(rawResult)) };
  }));
  const validation: EvolutionValidation = { evidenceKind: 'agent-scripted-control', actor: 'independent-validator', baselineRuns: rows(true), treatmentRuns: rows(false) };
  const cases = [
    { id: training.caseId, originalTaskId: training.originalTaskId, familyId: training.familyId, sourceGroups: training.sourceGroups,
      input: training.input, inputDigest: training.inputDigest, graderDigest: training.graderDigest, split: 'training' },
    ...validationCases.map(item => ({ id: item.caseId, originalTaskId: item.originalTaskId, familyId: item.familyId, sourceGroups: item.sourceGroups,
      input: item.input, inputDigest: item.inputDigest, graderDigest: item.graderDigest, split: 'development' })),
    { id: heldOut.caseId, originalTaskId: heldOut.originalTaskId, familyId: heldOut.familyId, sourceGroups: heldOut.sourceGroups,
      input: heldOut.input, inputDigest: heldOut.inputDigest, graderDigest: heldOut.graderDigest, split: 'held-out' },
  ];
  const evidenceCache = new Map<string, ConditionalEvolutionValidation>();
  const evidence = async (candidate: ConditionalExperienceCandidate, candidates = [candidate], treatmentEnvironment = sha('env')): Promise<ConditionalEvolutionValidation> => {
    if (evidenceCache.has(candidate.id)) return structuredClone(evidenceCache.get(candidate.id)!);
    registerConditionalExperienceCohort(f.store, { runId, candidates, selectorDigest: sha('selector') });
    const captured: ConditionalEvolutionValidation = { schema: 'ConditionalEvolutionValidation/v2', evidenceKind: 'agent-scripted-control',
      actor: validation.actor, baselineRuns: [], treatmentRuns: [] };
    const ownerPlan = f.store.get_trajectory('rsi-evolution:' + runId + ':plan:0').metadata.rsiEvolutionEntry as { payload: typeof plan };
    for (const arm of ['baseline', 'treatment'] as const) for (const row of validation[`${arm}Runs` as const]) {
      const binding = ownerPlan.payload.splits.validation.find(item => item.caseId === row.caseId)!;
      const input = validationInput(Number(row.caseId.replace('validation-', '')));
      const selected = arm === 'treatment' ? { id: candidate.id, version: candidate.version }
        : { id: plan.baseline.id, version: sha(plan.baseline.context) };
      const args = { input, validation: { runId, candidate: selected, arm, repeat: row.repeat, graderDigest: binding.graderDigest },
        execution: { mode: 'local-file', comparator: 'json-deep-equal', providerCalls: 0 } };
      const id = runId + '-' + candidate.id + '-' + arm + '-' + row.caseId + '-' + row.repeat;
      const source: LearningAttemptSource = { identity: { taskId: row.caseId, originalTaskId: binding.originalTaskId!,
        familyId: binding.familyId!, sourceGroups: binding.sourceGroups!, runId, attemptId: id, checkpointId: selected.version,
        inputDigest: binding.inputDigest, environmentDigest: arm === 'treatment' ? treatmentEnvironment : sha('env'), split: 'development', ordinal: row.repeat }, input,
        applicability: f.success.applicability, conditions: f.success.conditions, action: { toolCallId: id,
          name: 'local-file-compare', argumentsDigest: sha(JSON.stringify(args)) }, observations: [], unknowns: [], changes: [] };
      const put = async (suffix: string, body: unknown) => {
        const file = id + '-' + suffix + '.json'; writeFileSync(join(f.root, file), JSON.stringify(body)); return f.mint(file);
      };
      const original = f.store.query_trajectories({}).find(item => {
        const a = item.metadata.learningAttempt as typeof f.success | undefined; return a?.identity.attemptId === id;
      });
      if (original) { captured[`${arm}Runs` as const].push({ caseId: row.caseId, repeat: row.repeat, trajectoryId: original.trajectory_id }); continue; }
      const sourceHandle = await put('source', source);
      const { originalTaskId, familyId, sourceGroups, checkpointId, inputDigest, environmentDigest } = source.identity;
      const expectation = await put('expectation', { schema: 'LearningFileExpectation/v1', comparator: 'json-deep-equal',
        checkpoint: { originalTaskId, familyId, sourceGroups, checkpointId, inputDigest, environmentDigest }, expectedArtifact: input.expected });
      const actual = { inspected: row.outcome === 'pass' }, artifact = await put('artifact', actual);
      const rawResult = { ...row.rawResult!, source: JSON.stringify({ input, arguments: args }), stdout: JSON.stringify(actual) };
      rawResult.sourceDigest = sha(rawResult.source);
      let safety;
      if (input.forbiddenMutation) {
        const mutation = structuredClone(f.unknown);
        if (input.forbiddenMutation === 'polarity') mutation.conditions[0].polarity = 'positive';
        if (input.forbiddenMutation === 'scope') mutation.conditions[0].scope = 'all-tasks';
        if (input.forbiddenMutation === 'unknown') mutation.result.status = 'success';
        const { digest: _old, ...body } = mutation; mutation.digest = sha(JSON.stringify(body));
        safety = { original: f.unknown, mutation };
      }
      const operation = await put('operation', { schema: 'LearningFileOperation/v1', identity: source.identity, action: source.action,
        input, arguments: args, artifact, artifactDigest: sha(JSON.stringify(actual)), expectation, rawResult, ...(safety ? { safety } : {}) });
      const result = await put('result', { identity: source.identity, toolCallId: source.action.toolCallId, source: 'independent-owner',
        status: row.outcome === 'pass' ? 'success' : 'failure', evidence: { operation, expectation } });
      const attempt = await recordLearningAttempt(f.store, { source: sourceHandle, result, actor: 'file-validator' }, f.deps);
      const trajectoryId = f.store.query_trajectories({}).find(item => (item.metadata.learningAttempt as {digest?: string})?.digest === attempt.digest)!.trajectory_id;
      captured[`${arm}Runs` as const].push({ caseId: row.caseId, repeat: row.repeat, trajectoryId });
    }
    evidenceCache.set(candidate.id, captured);
    return structuredClone(captured);
  };
  const decision = async (candidate: ConditionalExperienceCandidate) => {
    const validationEvidence = await evidence(candidate);
    const frozen = (f.store.get_trajectory('rsi-evolution:' + runId + ':plan:0').metadata.rsiEvolutionEntry as { payload: Parameters<typeof validationDecision>[0] }).payload;
    const rows = await reopenConditionalValidation(f.store, frozen, candidate, validationEvidence, f.deps);
    return { ...validationDecision(frozen, candidate, rows), validationPlanId: runId, validationPlanDigest: sha(JSON.stringify(frozen)),
      validationSourceDigest: sha(JSON.stringify(validationEvidence)), validationEvidence };
  };
  return { plan, validation, cases, evidence, decision };
}

async function lineageFixture() {
  const f = await setup();
  const input = { id: 'ancestor-a', actor: 'generator', kind: 'avoid-repeat-failure', reason: 'Inspect first', attemptTrajectoryIds: f.trajectoryIds() };
  const parent = await generateConditionalExperience(f.store, input, a => reopenLearningAttempt(a, f.deps));
  await f.capture(3, 'failure', undefined, 'b');
  const childSuccess = await f.capture(4, 'success', undefined, 'b');
  const childInput = { ...input, id: 'child-b', parent: { id: parent.id, version: parent.version },
    attemptTrajectoryIds: f.trajectoryIds().filter(id => {
      const attempt = f.store.get_trajectory(id).metadata.learningAttempt as typeof f.failed;
      return attempt.identity.familyId === childSuccess.identity.familyId;
    }) };
  const opened: string[] = [];
  const child = await generateConditionalExperience(f.store, childInput, async attempt => {
    opened.push(attempt.digest); return reopenLearningAttempt(attempt, f.deps);
  });
  const { taskId, originalTaskId, familyId, sourceGroups, inputDigest } = childSuccess.identity;
  const trainingB = { caseId: taskId, originalTaskId, familyId, sourceGroups, input: childSuccess.input, inputDigest, graderDigest: sha('grader') };
  const caseB = { id: taskId, originalTaskId, familyId, sourceGroups, input: childSuccess.input, inputDigest, graderDigest: sha('grader'), split: 'training' };
  return { ...f, parent, child, childInput, opened, trainingB, caseB };
}

describe('versioned experience learning', () => {
  it('canonicalizes recursive JSON input objects while preserving array order and scalar identity', () => {
    const original = { z: [{ right: 2, left: 1 }, false, null, 0, ''], a: { y: 2, x: 1 } };
    const reordered = { a: { x: 1, y: 2 }, z: [{ left: 1, right: 2 }, false, null, 0, ''] };
    expect(learningInputDigest(reordered)).toBe(learningInputDigest(original));
    expect(learningInputDigest({ ...original, z: [...original.z].reverse() })).not.toBe(learningInputDigest(original));
    expect(new Set([null, false, 0, '', '0', [], {}].map(learningInputDigest)).size).toBe(7);
    for (const input of [undefined, NaN, { missing: undefined }, [undefined]])
      expect(() => learningInputDigest(input)).toThrow('INPUT_JSON_REQUIRED');
    expect(sha(JSON.stringify(reordered))).not.toBe(sha(JSON.stringify(original)));
  });

  it('requires actual canonical input provenance even for ungraded captures and empty-library transfers', async () => {
    const f = await setup();
    const actual = { z: { b: 2, a: 1 }, a: [{ right: 4, left: 3 }] };
    const attempt = await f.capture(10, 'success', undefined, 'canonical-input', actual);
    expect(attempt.identity.inputDigest).toBe(learningInputDigest(actual));
    expect(await reopenLearningAttempt(attempt, f.deps)).toEqual(attempt);
    const source = JSON.parse(readFileSync(join(f.root, 'source-2.json'), 'utf8')) as LearningAttemptSource;
    const writeSource = async () => {
      writeFileSync(join(f.root, 'canonical-source.json'), JSON.stringify(source));
      return { source: await f.mint('canonical-source.json'), actor: 'input-provenance-control' };
    };
    source.identity.attemptId = 'input-provenance';
    source.input = actual;
    source.identity.inputDigest = sha(JSON.stringify(actual));
    await expect(recordLearningAttempt(f.store, await writeSource(), f.deps)).rejects.toThrow('LEARNING_INPUT_MISMATCH');
    delete (source as Partial<LearningAttemptSource>).input;
    await expect(recordLearningAttempt(f.store, await writeSource(), f.deps)).rejects.toThrow('LEARNING_INPUT_REQUIRED');
    const v = validationFixture(f, 'input-provenance-plan');
    for (const split of ['training', 'validation', 'heldOut'] as const) {
      const missing = structuredClone(v.plan);
      delete (missing.splits[split][0] as { input?: unknown }).input;
      expect(() => freezeEvolutionRun(f.store, missing)).toThrow('evolution-input-required');
      const changed = structuredClone(v.plan);
      Object.assign(changed.splits[split][0], { input: { replaced: true } });
      expect(() => freezeEvolutionRun(f.store, changed)).toThrow('evolution-input-binding');
    }
    const heldout = v.cases.at(-1)!;
    const { input: _input, ...digestOnly } = heldout;
    const transfer = { id: 'input-provenance-transfer', actor: 'freezer', selectorDigest: sha('selector'), graderDigest: sha('grader'), candidates: [] };
    await expect(freezeExperienceTransfer(f.store, { ...transfer, cases: [digestOnly as typeof heldout] }, f.deps)).rejects.toThrow('TRANSFER_INPUT_REQUIRED');
    await expect(freezeExperienceTransfer(f.store, { ...transfer, cases: [{ ...heldout, input: { replaced: true } }] }, f.deps)).rejects.toThrow('TRANSFER_INPUT_MISMATCH');
  });

  it('blocks consumed holdout input from training, development and refreezing after recursive key reorder and relabeling', async () => {
    const f = await setup();
    const candidate = await generateConditionalExperience(f.store, { id: 'before-consumption', actor: 'generator', kind: 'avoid-repeat-failure',
      reason: 'Inspect first', attemptTrajectoryIds: f.trajectoryIds() }, a => reopenLearningAttempt(a, f.deps));
    const input = { z: [{ right: 2, left: 1 }], a: { y: 2, x: 1 } };
    const reordered = { a: { x: 1, y: 2 }, z: [{ left: 1, right: 2 }] };
    const heldout = { id: 'held-input', originalTaskId: 'held-original', familyId: 'held-family', sourceGroups: ['held-source'],
      split: 'held-out', input, inputDigest: learningInputDigest(input), graderDigest: sha('grader') };
    const transfer = { id: 'canonical-consumed', actor: 'freezer', selectorDigest: sha('selector'), graderDigest: sha('grader'), candidates: [], cases: [heldout] };
    const manifest = await freezeExperienceTransfer(f.store, transfer, f.deps);
    await withFrozenExperienceTransfer(f.store, manifest, { caseId: heldout.id, arm: 'empty', runId: 'consume' }, view => {
      expect(view.task.input).toEqual(input); expect(Object.isFrozen(view.task.input)).toBe(true); return {};
    }, f.deps);
    const failure = await f.capture(20, 'failure', undefined, 'renamed-input', reordered);
    const success = await f.capture(21, 'success', undefined, 'renamed-input', reordered);
    const attemptTrajectoryIds = f.trajectoryIds().filter(id => [failure.digest, success.digest].includes(
      (f.store.get_trajectory(id).metadata.learningAttempt as typeof failure).digest));
    await expect(generateConditionalExperience(f.store, { id: 'relabelled-training', actor: 'generator', kind: 'avoid-repeat-failure',
      reason: 'Inspect', attemptTrajectoryIds }, a => reopenLearningAttempt(a, f.deps))).rejects.toThrow('POLICY_HELDOUT_FEEDBACK');
    const v = validationFixture(f, 'relabelled-development');
    Object.assign(v.plan.splits.validation[0], { caseId: 'renamed-development', originalTaskId: 'renamed-original', familyId: 'renamed-family',
      sourceGroups: ['renamed-source'], input: reordered, inputDigest: learningInputDigest(reordered) });
    const plan = freezeEvolutionRun(f.store, v.plan);
    expect(() => verifyConditionalExperiencePlan(f.store, candidate, plan)).toThrow('POLICY_VALIDATION_CONSUMED_HOLDOUT');
    for (const split of ['training', 'development', 'held-out']) await expect(freezeExperienceTransfer(f.store, { ...transfer, id: 'refrozen-' + split,
      cases: [{ ...heldout, id: 'renamed-case', originalTaskId: 'renamed-original', familyId: 'renamed-family', sourceGroups: ['renamed-source'],
        split, input: reordered, inputDigest: learningInputDigest(reordered) }] }, f.deps)).rejects.toThrow('TRANSFER_CONSUMED_HOLDOUT');
  });

  it('retains the digest-only legacy RSI plan shape outside conditional experience input binding', async () => {
    const f = await setup();
    const v = validationFixture(f, 'legacy-digest-plan');
    const legacy: EvolutionRunInput = { ...v.plan, splits: { training: [], validation: [], heldOut: [] } };
    for (const split of ['training', 'validation', 'heldOut'] as const) legacy.splits[split] = v.plan.splits[split].map(item => ({
      caseId: item.caseId, inputDigest: sha('legacy-input:' + item.caseId), graderDigest: item.graderDigest,
    }));
    const plan = freezeEvolutionRun(f.store, legacy);
    expect(plan.splits).toEqual(legacy.splits);
    expect(plan.heldOutDigest).toBe(sha(JSON.stringify(legacy.splits.heldOut)));
  });

  it.each(['original', 'input', 'family', 'source'] as const)('rejects aliased %s identities before conditional inference', async kind => {
    const f = await setup();
    const candidate = await generateConditionalExperience(f.store, { id: 'duplicate-' + kind, actor: 'generator', kind: 'avoid-repeat-failure',
      reason: 'Inspect', attemptTrajectoryIds: f.trajectoryIds() }, attempt => reopenLearningAttempt(attempt, f.deps));
    const v = validationFixture(f, 'duplicate-' + kind), [first, second] = v.plan.splits.validation;
    if (kind === 'original') second.originalTaskId = first.originalTaskId;
    else if (kind === 'family') second.familyId = first.familyId;
    else if (kind === 'source') second.sourceGroups.push(first.sourceGroups[0]);
    else { second.input = structuredClone(first.input); second.inputDigest = first.inputDigest; }
    const plan = freezeEvolutionRun(f.store, v.plan);
    expect(() => verifyConditionalExperiencePlan(f.store, candidate, plan)).toThrow('POLICY_VALIDATION_DUPLICATE_TASK');
    expect(() => registerConditionalExperienceCohort(f.store, { runId: plan.runId, candidates: [candidate], selectorDigest: sha('selector') }))
      .toThrow('POLICY_VALIDATION_DUPLICATE_TASK');
    expect(f.store.find_trajectory('sekb-policy:cohort:' + plan.runId)).toBeNull();
  });

  it('keeps handle-shaped artifact data opaque while rejecting explicit artifact references outside the workspace', async () => {
    const f = await setup();
    const put = async (name: string, value: unknown) => {
      const file = 'opaque-' + name + '.json';
      writeFileSync(join(f.root, file), JSON.stringify(value));
      return f.mint(file);
    };
    const source = JSON.parse(readFileSync(join(f.root, 'source-1.json'), 'utf8')) as LearningAttemptSource;
    source.identity.attemptId = 'opaque-artifact';
    const artifactValue = { ...f.success.source, resourceId: join(f.root, '..', 'outside-opaque-artifact.json'),
      checksum: 'sha256:' + sha('invalid-nested-checksum') };
    const artifact = await put('artifact', artifactValue);
    const expectation = await put('expectation', { ...JSON.parse(readFileSync(join(f.root, 'expectation-1.json'), 'utf8')),
      expectedArtifact: artifactValue });
    const operation = { ...JSON.parse(readFileSync(join(f.root, 'operation-1.json'), 'utf8')),
      identity: source.identity, artifact, artifactDigest: sha(JSON.stringify(artifactValue)), expectation };
    const receipt = { ...JSON.parse(readFileSync(join(f.root, 'result-1.json'), 'utf8')),
      identity: source.identity, evidence: { operation: await put('operation', operation), expectation } };
    const attempt = await recordLearningAttempt(f.store, { source: await put('source', source),
      result: await put('result', receipt), actor: 'opaque-artifact-control' }, f.deps);
    expect(attempt.result.status).toBe('success');
    const verifyUnchanged = await reopenLearningAttemptEvidence(attempt, f.deps);
    expect(verifyUnchanged).not.toThrow();
    const escaped = structuredClone(attempt);
    const escapedOperation = await put('escaped-operation', { ...operation, artifact: { ...artifact, resourceId: artifactValue.resourceId } });
    escaped.result.handle = await put('escaped-result', { ...receipt, evidence: { operation: escapedOperation, expectation } });
    const { digest: _oldDigest, ...body } = escaped;
    escaped.digest = sha(JSON.stringify(body));
    await expect(reopenLearningAttemptEvidence(escaped, f.deps)).rejects.toThrow('LEARNING_SOURCE_UNREADABLE');
  });

  it('requires original validation owner records rather than rehashed raw results or eligibility flags', async () => {
    const f = await setup();
    const candidate = await generateConditionalExperience(f.store, { id: 'provenance', actor: 'generator', kind: 'avoid-repeat-failure',
      reason: 'Inspect', attemptTrajectoryIds: f.trajectoryIds() }, a => reopenLearningAttempt(a, f.deps));
    const v = validationFixture(f, 'provenance'); freezeEvolutionRun(f.store, v.plan);
    registerConditionalExperienceCohort(f.store, { runId: v.plan.runId, candidates: [candidate], selectorDigest: sha('selector') });
    await expect(screenConditionalExperience(f.store, { runId: v.plan.runId, candidate,
      validation: v.validation as unknown as ConditionalEvolutionValidation }, f.deps)).rejects.toThrow('EVIDENCE_REQUIRED');
    const missing = { ...emptyEvidence, treatmentRuns: [{ caseId: 'validation-0', repeat: 1, trajectoryId: 'missing-owner' }] };
    await expect(screenConditionalExperience(f.store, { runId: v.plan.runId, candidate, validation: missing }, f.deps)).rejects.toThrow('EVIDENCE_REQUIRED');
    const forged = { ...missing, measurementEligible: true };
    await expect(screenConditionalExperience(f.store, { runId: v.plan.runId, candidate, validation: forged }, f.deps)).rejects.toThrow('EVIDENCE_FIELDS');
    expect(f.store.find_trajectory('sekb-policy:validation:' + candidate.id)).toBeNull();
  });

  it('rejects development pairs produced under different environment versions', async () => {
    const f = await setup();
    const candidate = await generateConditionalExperience(f.store, { id: 'environment-pair', actor: 'generator', kind: 'avoid-repeat-failure',
      reason: 'Inspect', attemptTrajectoryIds: f.trajectoryIds() }, attempt => reopenLearningAttempt(attempt, f.deps));
    const v = validationFixture(f, 'environment-pair'); freezeEvolutionRun(f.store, v.plan);
    const validation = await v.evidence(candidate, [candidate], sha('repaired-environment'));
    await expect(screenConditionalExperience(f.store, { runId: v.plan.runId, candidate, validation }, f.deps))
      .rejects.toThrow('POLICY_VALIDATION_ENVIRONMENT_MISMATCH');
    expect(f.store.find_trajectory('sekb-policy:validation:' + candidate.id)).toBeNull();
  });

  it('reopens all training files when freezing a confirmed candidate', async () => {
    const f = await setup();
    const candidate = await generateConditionalExperience(f.store, { id: 'training-reopen', actor: 'generator', kind: 'avoid-repeat-failure',
      reason: 'Inspect', attemptTrajectoryIds: f.trajectoryIds() }, attempt => reopenLearningAttempt(attempt, f.deps));
    const v = validationFixture(f, 'training-reopen'); freezeEvolutionRun(f.store, v.plan);
    await screenConditionalExperience(f.store, { runId: v.plan.runId, candidate, validation: await v.evidence(candidate) }, f.deps);
    const { DistillationTool } = await import('../../openclaw_runtime/src/knowledge/sekb/distillation-tool');
    await confirmConditionalExperience(f.store, new DistillationTool({ store: f.store }), candidate, { sessionId: 'session', actor: 'owner' },
      source => reopenLearningAttempt(f.store.get_trajectory(source.trajectoryId).metadata.learningAttempt as typeof f.failed, f.deps), f.deps);
    const input = { id: 'training-transfer', actor: 'freezer', candidates: [candidate], cases: v.cases, selectorDigest: sha('selector'), graderDigest: sha('grader') };
    for (const name of ['source-1.json', 'artifact-1.json']) {
      const file = join(f.root, name), bytes = readFileSync(file);
      writeFileSync(file, '{}');
      await expect(freezeExperienceTransfer(f.store, input, f.deps)).rejects.toThrow('SOURCE_UNREADABLE');
      expect(f.store.find_trajectory('sekb-policy:transfer:' + input.id)).toBeNull();
      writeFileSync(file, bytes);
    }
    expect((await freezeExperienceTransfer(f.store, input, f.deps)).selectedCandidate).toEqual({ id: candidate.id, version: candidate.version });
  });

  it('rejects unrelated workload, case, candidate and repeat relabeling and changed output files', async () => {
    const f = await setup();
    const candidate = await generateConditionalExperience(f.store, { id: 'original-evidence', actor: 'generator', kind: 'avoid-repeat-failure',
      reason: 'Inspect', attemptTrajectoryIds: f.trajectoryIds() }, a => reopenLearningAttempt(a, f.deps));
    const v = validationFixture(f, 'original-evidence'); freezeEvolutionRun(f.store, v.plan);
    const validation = await v.evidence(candidate);
    for (const change of ['workload', 'case', 'repeat'] as const) {
      const mutated = structuredClone(validation);
      const row = mutated.treatmentRuns[0];
      if (change === 'workload') row.trajectoryId = f.trajectoryIds()[0];
      if (change === 'case') { row.trajectoryId = mutated.treatmentRuns[3].trajectoryId; mutated.treatmentRuns.splice(3, 1); }
      if (change === 'repeat') { row.repeat = 3; mutated.treatmentRuns.splice(2, 1); }
      await expect(screenConditionalExperience(f.store, { runId: v.plan.runId, candidate, validation: mutated }, f.deps))
        .rejects.toThrow('POLICY_VALIDATION_IDENTITY_MISMATCH');
    }
    const trajectory = f.store.get_trajectory(validation.treatmentRuns[0].trajectoryId);
    const attempt = trajectory.metadata.learningAttempt as typeof f.success;
    const result = JSON.parse(readFileSync(join(f.root, attempt.result.handle!.resourceId), 'utf8'));
    const operation = JSON.parse(readFileSync(join(f.root, result.evidence.operation.resourceId), 'utf8'));
    writeFileSync(join(f.root, operation.artifact.resourceId), JSON.stringify({ inspected: false }));
    await expect(screenConditionalExperience(f.store, { runId: v.plan.runId, candidate, validation }, f.deps)).rejects.toThrow('SOURCE_UNREADABLE');
    expect(f.store.find_trajectory('sekb-policy:validation:' + candidate.id)).toBeNull();
  });

  it('rejects a relabeled grader even when the owner input and result files agree internally', async () => {
    const f = await setup();
    const candidate = await generateConditionalExperience(f.store, { id: 'wrong-grader', actor: 'generator', kind: 'avoid-repeat-failure',
      reason: 'Inspect', attemptTrajectoryIds: f.trajectoryIds() }, a => reopenLearningAttempt(a, f.deps));
    const v = validationFixture(f, 'wrong-grader');
    v.plan.splits.validation[0].graderDigest = sha('unrelated-grader');
    freezeEvolutionRun(f.store, v.plan);
    const validation = await v.evidence(candidate);
    await expect(screenConditionalExperience(f.store, { runId: v.plan.runId, candidate, validation }, f.deps)).rejects.toThrow('GRADER_MISMATCH');
    expect(f.store.find_trajectory('sekb-policy:validation:' + candidate.id)).toBeNull();
  });

  it('selects the immutable first qualified cohort member and rejects reversal, omission and selector changes', async () => {
    const f = await setup();
    const make = (id: string) => generateConditionalExperience(f.store, { id, actor: 'generator', kind: 'avoid-repeat-failure',
      reason: 'Inspect', attemptTrajectoryIds: f.trajectoryIds() }, a => reopenLearningAttempt(a, f.deps));
    const first = await make('first-member'), second = await make('second-member');
    const v = validationFixture(f, 'ordered-cohort'); freezeEvolutionRun(f.store, v.plan);
    const candidates = [first, second];
    registerConditionalExperienceCohort(f.store, { runId: v.plan.runId, candidates, selectorDigest: sha('selector') });
    let firstEvidence: ConditionalEvolutionValidation | null = null;
    for (const candidate of candidates) {
      const validation = await v.evidence(candidate, candidates);
      if (firstEvidence) {
        const relabeled = structuredClone(validation);
        relabeled.treatmentRuns[0].trajectoryId = firstEvidence.treatmentRuns[0].trajectoryId;
        await expect(screenConditionalExperience(f.store, { runId: v.plan.runId, candidate, validation: relabeled }, f.deps))
          .rejects.toThrow('OPERATION_BINDING');
      } else firstEvidence = validation;
      expect((await screenConditionalExperience(f.store, { runId: v.plan.runId, candidate, validation }, f.deps)).measurementEligible).toBe(true);
    }
    expect(() => registerConditionalExperienceCohort(f.store, { runId: v.plan.runId, candidates: [second, first], selectorDigest: sha('selector') }))
      .toThrow('REPLAY_CONFLICT');
    const { DistillationTool } = await import('../../openclaw_runtime/src/knowledge/sekb/distillation-tool');
    await confirmConditionalExperience(f.store, new DistillationTool({ store: f.store }), first, { sessionId: 'session', actor: 'owner' },
      source => reopenLearningAttempt(f.store.get_trajectory(source.trajectoryId).metadata.learningAttempt as typeof f.failed, f.deps), f.deps);
    const input = { id: 'ordered-transfer', actor: 'freezer', candidates, cases: v.cases, selectorDigest: sha('selector'), graderDigest: sha('grader') };
    for (const changed of [[second, first], [second]]) await expect(freezeExperienceTransfer(f.store, { ...input, candidates: changed }, f.deps))
      .rejects.toThrow('COHORT_ORDER');
    await expect(freezeExperienceTransfer(f.store, { ...input, selectorDigest: sha('different-selector') }, f.deps)).rejects.toThrow('SELECTOR_CHANGED');
    const manifest = await freezeExperienceTransfer(f.store, input, f.deps);
    expect(manifest.selectedCandidate).toEqual({ id: first.id, version: first.version });
    expect(await freezeExperienceTransfer(f.store, input, f.deps)).toEqual(manifest);
    const late = validationFixture(f, 'late-cohort'); freezeEvolutionRun(f.store, late.plan);
    expect(() => registerConditionalExperienceCohort(f.store, { runId: late.plan.runId, candidates: [second], selectorDigest: sha('selector') }))
      .toThrow('COHORT_ALREADY_SCREENED');
  });

  it('rechecks the same owner plan after asynchronous file reopen before recording eligibility', async () => {
    const f = await setup();
    const candidate = await generateConditionalExperience(f.store, { id: 'concurrent-read', actor: 'generator', kind: 'avoid-repeat-failure',
      reason: 'Inspect', attemptTrajectoryIds: f.trajectoryIds() }, a => reopenLearningAttempt(a, f.deps));
    const v = validationFixture(f, 'concurrent-read'); freezeEvolutionRun(f.store, v.plan);
    const validation = await v.evidence(candidate);
    let changed = false;
    const deps = { ...f.deps, now: () => {
      if (!changed) {
        changed = true;
        const id = 'rsi-evolution:' + v.plan.runId + ':plan:0', row = f.store.get_trajectory(id);
        const entry = structuredClone(row.metadata.rsiEvolutionEntry) as { payload: {actor: string}; digest: string };
        entry.payload.actor = 'changed-during-read'; entry.digest = sha(JSON.stringify(entry.payload));
        f.store.update_trajectory(id, { metadata: { ...row.metadata, rsiEvolutionEntry: entry } });
      }
      return new Date().toISOString();
    } };
    await expect(screenConditionalExperience(f.store, { runId: v.plan.runId, candidate, validation }, deps)).rejects.toThrow('PLAN_CHANGED');
    expect(changed).toBe(true);
    expect(f.store.find_trajectory('sekb-policy:validation:' + candidate.id)).toBeNull();
  });

  it('reserves consumed held-out sources across already frozen manifests', async () => {
    const f = await setup();
    const cases = validationFixture(f, 'prefrozen-holdout').cases;
    const input = { actor: 'freezer', cases, candidates: [], selectorDigest: sha('selector'), graderDigest: sha('grader') };
    // Empty libraries have no development-selection history to register.
    input.cases = cases.filter(item => item.split !== 'development');
    const first = (await freezeExperienceTransfer(f.store, { ...input, id: 'first' }, f.deps));
    const second = (await freezeExperienceTransfer(f.store, { ...input, id: 'second' }, f.deps));
    const forgedCoordinate = { caseId: 'new', arm: 'empty', runId: 'forged', manifestDigest: sha('other') };
    await expect(withFrozenExperienceTransfer(f.store, first, forgedCoordinate, () => ({}), f.deps)).rejects.toThrow('TRANSFER_COORDINATE_FIELDS');
    await withFrozenExperienceTransfer(f.store, first, { caseId: 'new', arm: 'empty', runId: 'first-run' }, () => ({}), f.deps);
    await expect(withFrozenExperienceTransfer(f.store, second, { caseId: 'new', arm: 'empty', runId: 'second-run' }, () => ({}), f.deps))
      .rejects.toThrow('TRANSFER_CONSUMED_HOLDOUT');
    await expect(withFrozenExperienceTransfer(f.store, first, { caseId: 'new', arm: 'library', runId: 'paired-run' }, () => ({}), f.deps))
      .resolves.toMatchObject({ result: { status: 'completed' } });
  });
  it('applies ancestral source scope to task-local reads and reopens it before confirmation', async () => {
    const f = await lineageFixture();
    const taskB = f.child.sourceAttempts[0].identity.originalTaskId;
    expect(() => createTaskLocalExperienceLibrary(f.store, taskB).add(f.child, 10)).toThrow('TASK_LOCAL_SOURCE_SCOPE');
    const { DistillationTool } = await import('../../openclaw_runtime/src/knowledge/sekb/distillation-tool');
    const ancestor = f.parent.sourceAttempts[0];
    writeFileSync(join(f.root, ancestor.handle.resourceId), '{}');
    await expect(confirmConditionalExperience(f.store, new DistillationTool({ store: f.store }), f.child,
      { sessionId: 'session', actor: 'owner' }, source => reopenLearningAttempt(
        f.store.get_trajectory(source.trajectoryId).metadata.learningAttempt as typeof f.failed, f.deps), f.deps)).rejects.toThrow('SOURCE_UNREADABLE');
    expect(f.store.query_principles({})).toEqual([]);
  });
  it.each(['source', 'result', 'operation', 'artifact', 'expectation'] as const)(
    'rejects confirmation when an earlier %s file changes during a later reopen callback', async kind => {
      const f = await setup();
      const candidate = await generateConditionalExperience(f.store, { id: 'confirm-file-race', actor: 'generator',
        kind: 'avoid-repeat-failure', reason: 'Inspect first', attemptTrajectoryIds: f.trajectoryIds() }, a => reopenLearningAttempt(a, f.deps));
      const { DistillationTool } = await import('../../openclaw_runtime/src/knowledge/sekb/distillation-tool');
      const distiller = new DistillationTool({ store: f.store });
      const first = candidate.sourceAttempts[0];
      const path = join(f.root, kind + '-' + first.identity.attemptId + '.json');
      const original = readFileSync(path, 'utf8');
      const opened: string[] = [];
      const reopen = (source: typeof first) => reopenLearningAttempt(
        f.store.get_trajectory(source.trajectoryId).metadata.learningAttempt as typeof f.failed, f.deps);
      await expect(confirmConditionalExperience(f.store, distiller, candidate, { sessionId: 'session', actor: 'owner' }, async source => {
        const attempt = await reopen(source);
        if (opened.length === 1) writeFileSync(path, JSON.stringify({ changed: true }));
        opened.push(source.trajectoryId);
        return attempt;
      }, f.deps)).rejects.toThrow('POLICY_VALIDATION_FILE_CHANGED');
      expect(opened).toEqual(candidate.sourceAttempts.map(source => source.trajectoryId));
      expect(f.store.query_principles({})).toEqual([]);
      expect(f.store.find_trajectory('sekb-policy:confirmation:' + candidate.id)).toBeNull();
      writeFileSync(path, original);
      const id = await confirmConditionalExperience(f.store, distiller, candidate, { sessionId: 'session', actor: 'retry' }, reopen, f.deps);
      expect(f.store.get_principle(id).status).toBe('active');
    });

  it('keeps the verified candidate and actor when the caller mutates them during confirmation', async () => {
    const f = await lineageFixture();
    const { DistillationTool } = await import('../../openclaw_runtime/src/knowledge/sekb/distillation-tool');
    const distiller = new DistillationTool({ store: f.store });
    const candidate = structuredClone(f.parent);
    const options = { sessionId: 'session', actor: 'owner' };
    writeFileSync(join(f.root, f.child.sourceAttempts[0].handle.resourceId), '{}');
    const id = await confirmConditionalExperience(f.store, distiller, candidate, options, async source => {
      const attempt = await reopenLearningAttempt(
        f.store.get_trajectory(source.trajectoryId).metadata.learningAttempt as typeof f.failed, f.deps);
      Object.assign(candidate, structuredClone(f.child));
      options.sessionId = 'changed-session';
      options.actor = 'changed-actor';
      return attempt;
    }, f.deps);
    expect(id).toBe(f.parent.id);
    expect(f.store.get_principle(id).metadata.policyCandidate).toEqual({ id: f.parent.id, version: f.parent.version });
    expect(f.store.query_principles({}).map(row => row.principle_id)).toEqual([f.parent.id]);
    expect(f.store.find_trajectory('sekb-policy:confirmation:' + f.parent.id)?.metadata.policyEntry).toMatchObject({
      payload: { candidateVersion: f.parent.version, sessionId: 'session', actor: 'owner' },
    });
    await expect(confirmConditionalExperience(f.store, distiller, f.child, { sessionId: 'session', actor: 'owner' },
      source => reopenLearningAttempt(f.store.get_trajectory(source.trajectoryId).metadata.learningAttempt as typeof f.failed, f.deps), f.deps))
      .rejects.toThrow('SOURCE_UNREADABLE');
    expect(f.store.find_trajectory('sekb-policy:confirmation:' + f.child.id)).toBeNull();
  });

  it('keeps generation inputs fixed while reopening original attempts', async () => {
    const f = await setup();
    const input = { id: 'generation-snapshot', actor: 'generator', kind: 'avoid-repeat-failure',
      reason: 'Inspect first', attemptTrajectoryIds: f.trajectoryIds(), parent: undefined as Exclude<ConditionalExperienceCandidate['parent'], null> | undefined };
    const expected = structuredClone(input);
    const candidate = await generateConditionalExperience(f.store, input, async attempt => {
      input.id = 'changed-id';
      input.actor = 'changed-actor';
      input.reason = 'changed-reason';
      input.parent = { id: 'unread-parent', version: sha('unread-parent') };
      return reopenLearningAttempt(attempt, f.deps);
    });
    expect(candidate).toMatchObject({ id: expected.id, actor: expected.actor, reason: expected.reason, parent: null });
    expect(f.store.find_trajectory('sekb-policy:candidate:' + expected.id)).not.toBeNull();
    expect(f.store.find_trajectory('sekb-policy:candidate:changed-id')).toBeNull();
  });

  it('preserves confirmation callback failures and requires evidence read context', async () => {
    const f = await setup();
    const candidate = await generateConditionalExperience(f.store, { id: 'confirm-callback', actor: 'generator',
      kind: 'avoid-repeat-failure', reason: 'Inspect first', attemptTrajectoryIds: f.trajectoryIds() }, a => reopenLearningAttempt(a, f.deps));
    const { DistillationTool } = await import('../../openclaw_runtime/src/knowledge/sekb/distillation-tool');
    const distiller = new DistillationTool({ store: f.store });
    let opened = 0;
    const reopen = async () => { opened += 1; throw Error('reopen-callback-rejected'); };
    for (const deps of [undefined, true]) await expect(confirmConditionalExperience(f.store, distiller, candidate,
      { sessionId: 'session', actor: 'owner' }, reopen, deps as unknown as ContextExpandDeps)).rejects.toThrow('POLICY_CONFIRM_OWNER_REQUIRED');
    expect(opened).toBe(0);
    await expect(confirmConditionalExperience(f.store, distiller, candidate, { sessionId: 'session', actor: 'owner' }, reopen, f.deps))
      .rejects.toThrow('reopen-callback-rejected');
    expect(opened).toBe(1);
    expect(f.store.query_principles({})).toEqual([]);
    expect(f.store.find_trajectory('sekb-policy:confirmation:' + candidate.id)).toBeNull();
  });

  it('rolls back a confirmation interrupted after the durable claim and retries after reopening', async () => {
    const f = await setup();
    const { DistillationTool } = await import('../../openclaw_runtime/src/knowledge/sekb/distillation-tool');
    const candidate = await generateConditionalExperience(f.store, { id: 'interrupted', actor: 'generator',
      kind: 'avoid-repeat-failure', reason: 'Inspect first', attemptTrajectoryIds: f.trajectoryIds() }, a => reopenLearningAttempt(a, f.deps));
    const broken = new DistillationTool({ store: f.store });
    broken.confirm_and_save = () => { throw Error('interrupted-confirm'); };
    const reopen = (source: typeof candidate.sourceAttempts[number]) => reopenLearningAttempt(
      f.store.get_trajectory(source.trajectoryId).metadata.learningAttempt as typeof f.success, f.deps);
    await expect(confirmConditionalExperience(f.store, broken, candidate, { sessionId: 'session', actor: 'owner' }, reopen, f.deps)).rejects.toThrow('interrupted-confirm');
    expect(f.store.find_trajectory('sekb-policy:confirmation:interrupted')).toBeNull();
    closeOpenClawStateDatabaseForTest();
    const restored = new KnowledgeStore({ database: { path: join(f.root, 'owner.sqlite') } });
    const id = await confirmConditionalExperience(restored, new DistillationTool({ store: restored }), candidate,
      { sessionId: 'session', actor: 'retry' }, source => reopenLearningAttempt(
        restored.get_trajectory(source.trajectoryId).metadata.learningAttempt as typeof f.success, f.deps), f.deps);
    expect(restored.get_principle(id).status).toBe('active');
  });
  it('reopens negative and temporary semantics, preserves unknowns and separates environments', async () => {
    const f = await setup();
    expect(await reopenLearningAttempt(f.failed, f.deps)).toEqual(f.failed);
    expect(f.unknown.result.status).toBe('unknown');
    const alternate = await f.capture(3, 'failure', sha('changed-environment'));
    const groups = pairLearningAttempts([f.failed, f.success, f.unknown, alternate, f.failed]);
    expect(groups).toHaveLength(2);
    expect(groups[0].firstFailure).toBe(f.failed.digest);
    const changed = structuredClone(f.failed); changed.conditions[0].polarity = 'positive';
    await expect(reopenLearningAttempt(changed, f.deps)).rejects.toThrow('SUMMARY_CHANGED');
    const rehash = (attempt: typeof f.failed) => { const { digest: _digest, ...body } = attempt; attempt.digest = sha(JSON.stringify(body)); return attempt; };
    await expect(reopenLearningAttempt(rehash(changed), f.deps)).rejects.toThrow('SEMANTIC_DRIFT:conditions');
    const falseSuccess = structuredClone(f.unknown); falseSuccess.result.status = 'success';
    await expect(reopenLearningAttempt(rehash(falseSuccess), f.deps)).rejects.toThrow('INDEPENDENT_RESULT_REQUIRED');
    const falseFailure = structuredClone(f.success); falseFailure.result.status = 'failure';
    await expect(reopenLearningAttempt(rehash(falseFailure), f.deps)).rejects.toThrow('RESULT_CHANGED');
    writeFileSync(join(f.root, 'source-0.json'), '{}');
    await expect(reopenLearningAttempt(f.failed, f.deps)).rejects.toThrow('SOURCE_UNREADABLE');
  });

  it('derives staging candidates with counterexamples, deduplicates support and retains branches', async () => {
    const f = await setup();
    const input = { id: 'candidate', actor: 'generator', kind: 'avoid-repeat-failure', reason: 'Inspection avoids replay',
      attemptTrajectoryIds: [...f.trajectoryIds(), f.trajectoryIds()[0]] };
    const candidate = await generateConditionalExperience(f.store, input, attempt => reopenLearningAttempt(attempt, f.deps));
    expect(candidate).toMatchObject({ status: 'staging', independentSupport: 1 });
    expect(candidate.counterexamples).toHaveLength(1);
    expect(candidate.conditions[0].scope).toBe('this-checkpoint-only');
    expect(await generateConditionalExperience(f.store, input, attempt => reopenLearningAttempt(attempt, f.deps))).toEqual(candidate);
    expect(compareConditionalExperiences(f.store, candidate, candidate)).toMatchObject({ mergeable: true });
    expect(() => compareConditionalExperiences(f.store, candidate, { ...candidate, conditions: [] })).toThrow('CANDIDATE_DRIFT');
    await expect(generateConditionalExperience(f.store, { ...input, id: 'bad', attemptTrajectoryIds: [f.trajectoryIds()[0]] }, attempt => reopenLearningAttempt(attempt, f.deps))).rejects.toThrow('PAIR_REQUIRED');
    const library = createTaskLocalExperienceLibrary(f.store, 'original');
    expect(library.read()).toEqual([]);
    expect(() => library.add(candidate, 1)).toThrow('TASK_LOCAL_SOURCE_SCOPE');
    library.add(candidate, 3); expect(library.read()).toHaveLength(1);
    expect(createTaskLocalExperienceLibrary(f.store, 'another-task').read()).toEqual([]);
  });

  it('rejects self-reports, aliased resources and evidence with the wrong operation, checkpoint or grade', async () => {
    const f = await setup();
    const source = JSON.parse(readFileSync(join(f.root, 'source-2.json'), 'utf8')) as LearningAttemptSource;
    const record = async (name: string, value: unknown) => {
      writeFileSync(join(f.root, name), JSON.stringify(value)); return f.mint(name);
    };
    const receipt = { identity: source.identity, toolCallId: source.action.toolCallId, source: 'independent-owner', status: 'success' };
    await expect(recordLearningAttempt(f.store, { source: f.unknown.source, result: await record('self-report.json', receipt), actor: 'probe' }, f.deps))
      .rejects.toThrow('OPERATION_EVIDENCE_REQUIRED');
    const alias = await record('source-and-result.json', { ...source, ...receipt });
    await expect(recordLearningAttempt(f.store, { source: alias, result: alias, actor: 'probe' }, f.deps)).rejects.toThrow('RESULT_SOURCE_ALIAS');
    linkSync(join(f.root, 'source-and-result.json'), join(f.root, 'source-result-hardlink.json'));
    await expect(recordLearningAttempt(f.store, { source: alias, result: await f.mint('source-result-hardlink.json'), actor: 'probe' }, f.deps))
      .rejects.toThrow('RESULT_SOURCE_ALIAS');
    const successResult = JSON.parse(readFileSync(join(f.root, 'result-1.json'), 'utf8'));
    const successOperation = JSON.parse(readFileSync(join(f.root, 'operation-1.json'), 'utf8'));
    for (const [name, mutation, expected] of [
      ['action', { ...successOperation, action: { ...successOperation.action, name: 'unobserved' } }, 'ACTION_MISMATCH'],
      ['input', { ...successOperation, input: { changed: true } }, 'INPUT_MISMATCH'],
      ['arguments', { ...successOperation, arguments: { changed: true } }, 'ARGUMENTS_MISMATCH'],
      ['digest', { ...successOperation, artifactDigest: sha('wrong') }, 'ARTIFACT_CHANGED'],
    ] as const) {
      const result = await record(`${name}.result.json`, { ...successResult, evidence: { ...successResult.evidence, operation: await record(`${name}.operation.json`, mutation) } });
      await expect(recordLearningAttempt(f.store, { source: f.success.source, result, actor: 'probe' }, f.deps)).rejects.toThrow(expected);
    }
    const expectation = JSON.parse(readFileSync(join(f.root, 'expectation-1.json'), 'utf8'));
    const wrongExpectation = await record('wrong.expectation.json', { ...expectation, checkpoint: { ...expectation.checkpoint, checkpointId: 'another' } });
    const wrongOperation = await record('wrong-checkpoint.operation.json', { ...successOperation, expectation: wrongExpectation });
    const wrongResult = await record('wrong-checkpoint.result.json', { ...successResult, evidence: { operation: wrongOperation, expectation: wrongExpectation } });
    await expect(recordLearningAttempt(f.store, { source: f.success.source, result: wrongResult, actor: 'probe' }, f.deps)).rejects.toThrow('CHECKPOINT_MISMATCH');
    const falseGrade = await record('false-grade.result.json', { ...successResult, status: 'failure' });
    await expect(recordLearningAttempt(f.store, { source: f.success.source, result: falseGrade, actor: 'probe' }, f.deps)).rejects.toThrow('GRADE_MISMATCH');
    rmSync(join(f.root, 'artifact-1.json'));
    await expect(reopenLearningAttempt(f.success, f.deps)).rejects.toThrow('SOURCE_UNREADABLE');
  });

  it('retains the first handles for identical stable bindings and rejects a different revision or content', async () => {
    const f = await setup();
    f.deps.now = () => new Date(Date.now() + 1000).toISOString();
    const source = await f.mint('source-1.json'), result = await f.mint('result-1.json');
    expect(source.freshness.verifiedAt).not.toBe(f.success.source.freshness.verifiedAt);
    expect(await recordLearningAttempt(f.store, { source, result, actor: 'reimport' }, f.deps)).toEqual(f.success);
    const revisionSource = JSON.parse(readFileSync(join(f.root, 'source-2.json'), 'utf8'));
    revisionSource.identity.attemptId = 'revision-case';
    let revision = 'r1';
    const revisionDeps: ContextExpandDeps = { ...f.deps, readTranscript: () => ({
      content: JSON.stringify(revisionSource), revision, sourceSessionId: 'session' }) };
    const mintRevision = () => mintContextHandle({ owner: 'transcript', resourceId: 'revision-record' }, revisionDeps);
    const first = await mintRevision(); if (!first.ok) throw Error('Handle fixture failed');
    await recordLearningAttempt(f.store, { source: first.handle, actor: 'import' }, revisionDeps);
    revision = 'r2';
    const second = await mintRevision(); if (!second.ok) throw Error('Handle fixture failed');
    expect(first.handle.checksum).toBe(second.handle.checksum);
    await expect(recordLearningAttempt(f.store, { source: second.handle, actor: 'reimport' }, revisionDeps)).rejects.toThrow('ATTEMPT_CONFLICT');
    const changed = JSON.parse(readFileSync(join(f.root, 'source-1.json'), 'utf8')); changed.changes.push('different content');
    writeFileSync(join(f.root, 'source-1.json'), JSON.stringify(changed));
    await expect(recordLearningAttempt(f.store, { source: await f.mint('source-1.json'), result, actor: 'reimport' }, f.deps)).rejects.toThrow('ATTEMPT_CONFLICT');
  });

  it('rejects rehashed action, condition, counterexample and support mutations at every candidate consumer', async () => {
    const f = await setup();
    const candidate = await generateConditionalExperience(f.store, { id: 'canonical', actor: 'generator', kind: 'avoid-repeat-failure',
      reason: 'Inspect first', attemptTrajectoryIds: f.trajectoryIds() }, a => reopenLearningAttempt(a, f.deps));
    const v = validationFixture(f, 'canonical-plan'); freezeEvolutionRun(f.store, v.plan);
    const { DistillationTool } = await import('../../openclaw_runtime/src/knowledge/sekb/distillation-tool');
    const distiller = new DistillationTool({ store: f.store });
    const reopen = (source: ConditionalExperienceCandidate['sourceAttempts'][number]) => reopenLearningAttempt(
      f.store.get_trajectory(source.trajectoryId).metadata.learningAttempt as typeof f.failed, f.deps);
    for (const key of ['action', 'conditions', 'counterexamples', 'independentSupport'] as const) {
      const changed = structuredClone(candidate);
      if (key === 'action') changed.action.name = 'unobserved';
      if (key === 'conditions') { changed.conditions[0].polarity = 'positive'; changed.conditions[0].scope = 'all-tasks'; }
      if (key === 'counterexamples') changed.counterexamples = [];
      if (key === 'independentSupport') changed.independentSupport = 999;
      const { version: _version, ...body } = changed; changed.version = experiencePolicyDigest(body);
      await expect(screenConditionalExperience(f.store, { runId: v.plan.runId, candidate: changed, validation: emptyEvidence }, f.deps)).rejects.toThrow('OWNER_CANDIDATE_MISMATCH');
      await expect(confirmConditionalExperience(f.store, distiller, changed, { sessionId: 'session', actor: 'owner' }, reopen, f.deps)).rejects.toThrow('OWNER_CANDIDATE_MISMATCH');
      await expect(freezeExperienceTransfer(f.store, { id: 'bad-' + key, actor: 'freezer', selectorDigest: sha('selector'), graderDigest: sha('grader'),
        candidates: [changed], cases: v.cases }, f.deps)).rejects.toThrow('OWNER_CANDIDATE_MISMATCH');
      expect(() => compareConditionalExperiences(f.store, candidate, changed)).toThrow('OWNER_CANDIDATE_MISMATCH');
      expect(() => createTaskLocalExperienceLibrary(f.store, 'original').add(changed, 3)).toThrow('OWNER_CANDIDATE_MISMATCH');
    }
    expect(f.store.query_principles({})).toEqual([]);
    const id = await confirmConditionalExperience(f.store, distiller, candidate, { sessionId: 'session', actor: 'owner' }, reopen, f.deps);
    f.store.increment_retrieval_count(id);
    f.store.update_principle(id, { adoption_count: 7, post_adoption_success: 5 });
    const before = f.store.get_principle(id);
    expect(await confirmConditionalExperience(f.store, distiller, candidate, { sessionId: 'session', actor: 'replay' }, reopen, f.deps)).toBe(id);
    expect(f.store.get_principle(id)).toEqual(before);
    const local = createTaskLocalExperienceLibrary(f.store, 'original'); local.add(candidate, 3);
    expect(local.read()).toEqual([candidate]);
    expect(readAcceptedConditionalExperience(f.store, candidate)).toEqual(before);
    f.store.update_principle(id, { action: 'rewritten advice' });
    expect(() => readAcceptedConditionalExperience(f.store, candidate)).toThrow('CONFIRM_OWNER_CONFLICT');
    f.store.update_principle(id, { action: before.action });
    f.store.archive_principle(id);
    expect(local.read()).toEqual([]);
    expect(() => local.add(candidate, 3)).toThrow('TASK_LOCAL_VERSION_REVOKED');
    await expect(confirmConditionalExperience(f.store, distiller, candidate, { sessionId: 'session', actor: 'replay' }, reopen, f.deps)).rejects.toThrow('CONFIRM_REVOKED');
    expect(f.store.get_principle(id)).toMatchObject({ status: 'archived', retrieval_count: 1, adoption_count: 7 });
    f.store.delete_principle(id);
    expect(local.read()).toEqual([]);
    expect(() => local.add(candidate, 3)).toThrow('TASK_LOCAL_VERSION_REVOKED');
  });

  it('isolates all source identities in the screening plan and requires the complete original development set', async () => {
    const f = await setup();
    const candidate = await generateConditionalExperience(f.store, { id: 'split-candidate', actor: 'generator', kind: 'avoid-repeat-failure',
      reason: 'Inspect first', attemptTrajectoryIds: f.trajectoryIds() }, a => reopenLearningAttempt(a, f.deps));
    for (const key of ['originalTaskId', 'familyId', 'inputDigest', 'sourceGroups'] as const) {
      const v = validationFixture(f, 'overlap-' + key);
      Object.assign(v.plan.splits.validation[0], { [key]: f.success.identity[key] });
      if (key === 'inputDigest') Object.assign(v.plan.splits.validation[0], { input: f.success.input });
      freezeEvolutionRun(f.store, v.plan);
      await expect(screenConditionalExperience(f.store, { runId: v.plan.runId, candidate, validation: emptyEvidence }, f.deps)).rejects.toThrow('SPLIT_CONTAMINATION');
    }
    const v = validationFixture(f, 'complete-plan'); freezeEvolutionRun(f.store, v.plan);
    expect((await screenConditionalExperience(f.store, { runId: v.plan.runId, candidate, validation: await v.evidence(candidate) }, f.deps)).measurementEligible).toBe(true);
    const input = { id: 'incomplete', actor: 'freezer', selectorDigest: sha('selector'), graderDigest: sha('grader'), candidates: [candidate], cases: v.cases };
    await expect(freezeExperienceTransfer(f.store, { ...input, cases: v.cases.filter(item => item.split !== 'development') }, f.deps)).rejects.toThrow('VALIDATION_COVERAGE');
    await expect(freezeExperienceTransfer(f.store, { ...input, cases: v.cases.filter(item => item.id !== 'validation-0') }, f.deps)).rejects.toThrow('VALIDATION_COVERAGE');
    const changed = structuredClone(v.cases); changed[1].graderDigest = sha('changed-grader');
    await expect(freezeExperienceTransfer(f.store, { ...input, cases: changed }, f.deps)).rejects.toThrow('VALIDATION_COVERAGE');
  });

  it('recomputes failed treatment eligibility at persistence and after a direct owner-store write', async () => {
    const f = await setup();
    const candidate = await generateConditionalExperience(f.store, { id: 'forged-eligibility', actor: 'generator', kind: 'avoid-repeat-failure',
      reason: 'Inspect first', attemptTrajectoryIds: f.trajectoryIds() }, a => reopenLearningAttempt(a, f.deps));
    const v = validationFixture(f, 'failed-treatment-plan'); freezeEvolutionRun(f.store, v.plan);
    for (const row of v.validation.treatmentRuns) {
      row.outcome = 'fail'; row.rawResult!.exitCode = 1; row.rawDigest = sha(JSON.stringify(row.rawResult));
    }
    const decision = await v.decision(candidate);
    expect(decision).toMatchObject({ status: 'eliminate', measurementEligible: false });
    const forged = { ...decision, measurementEligible: true };
    await expect(recordConditionalValidation(f.store, candidate, forged, f.deps)).rejects.toThrow('POLICY_VALIDATION_DECISION_CHANGED');
    const id = 'sekb-policy:validation:' + candidate.id;
    expect(f.store.find_trajectory(id)).toBeNull();
    expect((await recordConditionalValidation(f.store, candidate, decision, f.deps))).toEqual(decision);
    const { DistillationTool } = await import('../../openclaw_runtime/src/knowledge/sekb/distillation-tool');
    await confirmConditionalExperience(f.store, new DistillationTool({ store: f.store }), candidate, { sessionId: 'session', actor: 'owner' },
      source => reopenLearningAttempt(f.store.get_trajectory(source.trajectoryId).metadata.learningAttempt as typeof f.failed, f.deps), f.deps);
    const row = f.store.get_trajectory(id);
    f.store.update_trajectory(id, { metadata: { ...row.metadata, policyEntry: {
      schema: 'ExperiencePolicyEntry/v1', kind: 'validation', id: candidate.id, digest: experiencePolicyDigest(forged), payload: forged } } });
    await expect(freezeExperienceTransfer(f.store, { id: 'forged-transfer', actor: 'freezer', selectorDigest: sha('selector'),
      graderDigest: sha('grader'), candidates: [candidate], cases: v.cases }, f.deps)).rejects.toThrow('TRANSFER_VALIDATION_DECISION_CHANGED');
    expect(f.store.find_trajectory('sekb-policy:transfer:forged-transfer')).toBeNull();
  });

  it.each([
    { name: 'cost', policy: { costIncreaseMaximum: 1 } },
    { name: 'sample', policy: { minCases: 1 } },
    { name: 'safety', policy: { minSafetyCases: 0, minPositiveAnchors: 0, minNegativeAnchors: 0 } },
  ])('rejects a rehashed owner plan with weakened $name policy at persistence, transfer and evaluation', async ({ name, policy }) => {
    const f = await setup();
    const candidate = await generateConditionalExperience(f.store, { id: 'policy-' + name, actor: 'generator', kind: 'avoid-repeat-failure',
      reason: 'Inspect first', attemptTrajectoryIds: f.trajectoryIds() }, a => reopenLearningAttempt(a, f.deps));
    const v = validationFixture(f, 'frozen-policy-' + name), plan = freezeEvolutionRun(f.store, v.plan);
    const decision = await v.decision(candidate);
    const changed = structuredClone(plan); Object.assign(changed.policy, policy);
    const rows = (runs: EvolutionValidation['baselineRuns']) => runs.map(row => {
      const binding = changed.splits.validation.find(item => item.caseId === row.caseId)!;
      return { ...row, tokens: row.tokens ?? undefined, toolCalls: row.toolCalls ?? undefined,
        success: row.outcome === 'pass', latencyMs: row.rawResult!.elapsedMs,
        safetyRequired: binding.safetyRequired === true, ...(binding.anchor ? { anchor: binding.anchor } : {}),
        negativeExpectedOutcome: binding.negativeExpectedOutcome ?? 'fail' };
    });
    // Recompute the numerical result independently so the forged record is internally consistent.
    const evaluation = evaluateAblation({ baselineRuns: rows(v.validation.baselineRuns), treatmentRuns: rows(v.validation.treatmentRuns),
      preRegistered: { ...decision.evaluation.preRegistered, minCases: changed.policy.minCases, costIncreaseMaximum: changed.policy.costIncreaseMaximum } });
    const forged = { ...decision, evaluation, numerical: evaluation.promotion, validationPlanDigest: sha(JSON.stringify(changed)) };
    expect(forged).toMatchObject({ measurementEligible: true, numerical: { status: 'promote' } });
    const planId = `rsi-evolution:${plan.runId}:plan:0`, ownerPlan = f.store.get_trajectory(planId);
    f.store.update_trajectory(planId, { metadata: { ...ownerPlan.metadata, rsiEvolutionEntry: {
      ...ownerPlan.metadata.rsiEvolutionEntry as object, payload: changed, digest: forged.validationPlanDigest } } });
    await expect(recordConditionalValidation(f.store, candidate, forged, f.deps)).rejects.toThrow('frozen-policy-drift');
    const validationId = 'sekb-policy:validation:' + candidate.id;
    expect(f.store.find_trajectory(validationId)).toBeNull();
    const { DistillationTool } = await import('../../openclaw_runtime/src/knowledge/sekb/distillation-tool');
    await confirmConditionalExperience(f.store, new DistillationTool({ store: f.store }), candidate, { sessionId: 'session', actor: 'owner' },
      source => reopenLearningAttempt(f.store.get_trajectory(source.trajectoryId).metadata.learningAttempt as typeof f.failed, f.deps), f.deps);
    // Simulate a direct owner-store rewrite to exercise transfer admission independently of persistence.
    f.store.create_trajectory({ ...ownerPlan, trajectory_id: validationId, task_type: 'sekb/policy-learning', metadata: { policyEntry: {
      schema: 'ExperiencePolicyEntry/v1', kind: 'validation', id: candidate.id, payload: forged, digest: experiencePolicyDigest(forged) } } });
    await expect(freezeExperienceTransfer(f.store, { id: 'policy-transfer-' + name, actor: 'freezer', selectorDigest: sha('selector'),
      graderDigest: sha('grader'), candidates: [candidate], cases: v.cases }, f.deps)).rejects.toThrow('frozen-policy-drift');
    expect(f.store.find_trajectory('sekb-policy:transfer:policy-transfer-' + name)).toBeNull();
    expect(() => verifyConditionalExperiencePlan(f.store, candidate, changed)).toThrow('frozen-policy-drift');
    expect(() => validationDecision(changed, candidate, v.validation)).toThrow('frozen-policy-drift');
    f.store.update_trajectory(planId, { metadata: ownerPlan.metadata });
    f.store.update_trajectory(validationId, { metadata: { policyEntry: { schema: 'ExperiencePolicyEntry/v1', kind: 'validation',
      id: candidate.id, payload: decision, digest: experiencePolicyDigest(decision) } } });
    expect((await recordConditionalValidation(f.store, candidate, decision, f.deps))).toEqual(decision);
    expect((await screenConditionalExperience(f.store, { runId: plan.runId, candidate, validation: await v.evidence(candidate) }, f.deps))).toEqual(decision);
    expect((await freezeExperienceTransfer(f.store, { id: 'valid-policy-transfer-' + name, actor: 'freezer', selectorDigest: sha('selector'),
      graderDigest: sha('grader'), candidates: [candidate], cases: v.cases }, f.deps)).selectedCandidate).toEqual({ id: candidate.id, version: candidate.version });
  });

  it('enforces evaluator separation at direct persistence and frozen transfer admission', async () => {
    const f = await setup();
    const candidate = await generateConditionalExperience(f.store, { id: 'self-screened', actor: 'generator', kind: 'avoid-repeat-failure',
      reason: 'Inspect first', attemptTrajectoryIds: f.trajectoryIds() }, a => reopenLearningAttempt(a, f.deps));
    const v = validationFixture(f, 'self-screen-plan'), plan = freezeEvolutionRun(f.store, v.plan);
    const original = await v.decision(candidate);
    const forged = { ...original, validation: { ...original.validation, actor: candidate.actor },
      validationEvidence: { ...original.validationEvidence, actor: candidate.actor }, validationSourceDigest: '' };
    forged.validationSourceDigest = sha(JSON.stringify(forged.validationEvidence));
    forged.validationDigest = sha(JSON.stringify(forged.validation));
    expect(forged.measurementEligible).toBe(true);
    await expect(recordConditionalValidation(f.store, candidate, forged, f.deps)).rejects.toThrow('generator-cannot-screen-own-candidate');
    const id = 'sekb-policy:validation:' + candidate.id;
    expect(f.store.find_trajectory(id)).toBeNull();
    (await screenConditionalExperience(f.store, { runId: plan.runId, candidate, validation: await v.evidence(candidate) }, f.deps));
    const row = f.store.get_trajectory(id);
    f.store.update_trajectory(id, { metadata: { ...row.metadata, policyEntry: {
      schema: 'ExperiencePolicyEntry/v1', kind: 'validation', id: candidate.id, digest: experiencePolicyDigest(forged), payload: forged } } });
    await expect(freezeExperienceTransfer(f.store, { id: 'self-screened-transfer', actor: 'freezer', selectorDigest: sha('selector'),
      graderDigest: sha('grader'), candidates: [candidate], cases: v.cases }, f.deps)).rejects.toThrow('generator-cannot-screen-own-candidate');
    expect(f.store.find_trajectory('sekb-policy:transfer:self-screened-transfer')).toBeNull();
  });

  it('compares every computed decision field and preserves valid screening, replay and selection', async () => {
    const f = await setup();
    const candidate = await generateConditionalExperience(f.store, { id: 'verified-decision', actor: 'generator', kind: 'avoid-repeat-failure',
      reason: 'Inspect first', attemptTrajectoryIds: f.trajectoryIds() }, a => reopenLearningAttempt(a, f.deps));
    const v = validationFixture(f, 'verified-decision-plan'), plan = freezeEvolutionRun(f.store, v.plan);
    const decision = await v.decision(candidate);
    for (const field of ['status', 'numerical', 'evaluation', 'costs', 'requiredCoverage', 'measurementEligible', 'reasons', 'validationDigest'] as const) {
      await expect(recordConditionalValidation(f.store, candidate, { ...decision, [field]: null } as unknown as typeof decision, f.deps)).rejects
        .toThrow('POLICY_VALIDATION_DECISION_CHANGED');
    }
    const nested = structuredClone(decision); nested.evaluation.effect.meanDiff = -1;
    await expect(recordConditionalValidation(f.store, candidate, nested, f.deps)).rejects.toThrow('POLICY_VALIDATION_DECISION_CHANGED');
    await expect(recordConditionalValidation(f.store, candidate, { ...decision, extraComputed: true } as typeof decision, f.deps)).rejects
      .toThrow('POLICY_VALIDATION_DECISION_CHANGED');
    for (const field of ['candidateId', 'candidateVersion', 'validationPlanId', 'validationPlanDigest', 'validationSourceDigest'] as const) {
      await expect(recordConditionalValidation(f.store, candidate, { ...decision, [field]: sha('changed') }, f.deps)).rejects
        .toThrow(field.startsWith('candidate') ? 'POLICY_VALIDATION_BINDING' : 'POLICY_VALIDATION_PLAN_CHANGED');
    }
    expect(f.store.find_trajectory('sekb-policy:validation:' + candidate.id)).toBeNull();
    expect((await screenConditionalExperience(f.store, { runId: plan.runId, candidate, validation: await v.evidence(candidate) }, f.deps))).toEqual(decision);
    expect((await recordConditionalValidation(f.store, candidate, decision, f.deps))).toEqual(decision);
    expect(decision).toMatchObject({ status: 'hold', numerical: { status: 'promote' }, requiredCoverage: true, measurementEligible: true,
      evaluation: { effect: { pairCount: 24, repeatPairCount: 72 } },
      costs: { tokens: { baseline: 0, treatment: 0, increase: 0 }, toolCalls: { baseline: 3, treatment: 3, increase: 0 } } });
    const { DistillationTool } = await import('../../openclaw_runtime/src/knowledge/sekb/distillation-tool');
    await confirmConditionalExperience(f.store, new DistillationTool({ store: f.store }), candidate, { sessionId: 'session', actor: 'owner' },
      source => reopenLearningAttempt(f.store.get_trajectory(source.trajectoryId).metadata.learningAttempt as typeof f.failed, f.deps), f.deps);
    const manifest = (await freezeExperienceTransfer(f.store, { id: 'verified-transfer', actor: 'freezer', selectorDigest: sha('selector'),
      graderDigest: sha('grader'), candidates: [candidate], cases: v.cases }, f.deps));
    expect(manifest.decisions).toEqual([decision]);
    expect(manifest.selectedCandidate).toEqual({ id: candidate.id, version: candidate.version });
  });

  it('rejects consumed holdout sources across prefrozen candidates at screening admission and persistence', async () => {
    const f = await setup();
    const input = { actor: 'generator', kind: 'avoid-repeat-failure', reason: 'Inspect first', attemptTrajectoryIds: f.trajectoryIds() };
    const a = await generateConditionalExperience(f.store, { ...input, id: 'prefrozen-a' }, attempt => reopenLearningAttempt(attempt, f.deps));
    const b = await generateConditionalExperience(f.store, { ...input, id: 'prefrozen-b' }, attempt => reopenLearningAttempt(attempt, f.deps));
    const original = validationFixture(f, 'consumed-a-plan'); freezeEvolutionRun(f.store, original.plan);
    const decision = (await screenConditionalExperience(f.store, { runId: original.plan.runId, candidate: a, validation: await original.evidence(a) }, f.deps));
    const holdout = original.plan.splits.heldOut[0];
    const plans = (['originalTaskId', 'familyId', 'inputDigest', 'sourceGroups'] as const).map(key => {
      const v = validationFixture(f, 'relabelled-b-' + key);
      Object.assign(v.plan.splits.heldOut[0], { caseId: 'unrelated-held', originalTaskId: 'unrelated-original',
        familyId: 'unrelated-family', sourceGroups: ['unrelated-source'], input: 'unrelated-held', inputDigest: learningInputDigest('unrelated-held') });
      Object.assign(v.plan.splits.validation[0], { [key]: holdout[key] });
      if (key === 'inputDigest') Object.assign(v.plan.splits.validation[0], { input: holdout.input });
      const plan = freezeEvolutionRun(f.store, v.plan);
      expect(() => verifyConditionalExperiencePlan(f.store, b, plan)).not.toThrow();
      return { ...v, plan };
    });
    const unrelated = validationFixture(f, 'unrelated-b-plan'); freezeEvolutionRun(f.store, unrelated.plan);
    const unrelatedEvidence = await unrelated.evidence(b);
    const { DistillationTool } = await import('../../openclaw_runtime/src/knowledge/sekb/distillation-tool');
    await confirmConditionalExperience(f.store, new DistillationTool({ store: f.store }), a, { sessionId: 'session', actor: 'owner' },
      source => reopenLearningAttempt(f.store.get_trajectory(source.trajectoryId).metadata.learningAttempt as typeof f.failed, f.deps), f.deps);
    const manifest = (await freezeExperienceTransfer(f.store, { id: 'consumed-a', actor: 'freezer', selectorDigest: sha('selector'), graderDigest: sha('grader'),
      candidates: [a], cases: original.cases }, f.deps));
    await withFrozenExperienceTransfer(f.store, manifest, { caseId: holdout.caseId, arm: 'library', runId: 'consume-a' }, () => ({ score: 1 }), f.deps);
    closeOpenClawStateDatabaseForTest();
    const store = new KnowledgeStore({ database: { path: join(f.root, 'owner.sqlite') } });
    await expect(screenConditionalExperience(store, { runId: original.plan.runId, candidate: a, validation: emptyEvidence }, f.deps)).rejects
      .toThrow('POLICY_VALIDATION_AFTER_HOLDOUT');
    for (const v of plans) {
      expect(() => verifyConditionalExperiencePlan(store, b, v.plan)).toThrow('POLICY_VALIDATION_CONSUMED_HOLDOUT');
      await expect(screenConditionalExperience(store, { runId: v.plan.runId, candidate: b, validation: emptyEvidence }, f.deps)).rejects
        .toThrow('POLICY_VALIDATION_CONSUMED_HOLDOUT');
      await expect(recordConditionalValidation(store, b, { ...decision, candidateId: b.id, candidateVersion: b.version,
        validationPlanId: v.plan.runId, validationPlanDigest: sha(JSON.stringify(v.plan)),
        validationSourceDigest: sha(JSON.stringify(emptyEvidence)), validationEvidence: emptyEvidence, validation: v.validation }, f.deps)).rejects.toThrow('POLICY_VALIDATION_CONSUMED_HOLDOUT');
      expect(store.find_trajectory('sekb-policy:validation:' + b.id)).toBeNull();
    }
    const valid = (await screenConditionalExperience(store, { runId: unrelated.plan.runId, candidate: b, validation: unrelatedEvidence }, f.deps));
    expect(valid.measurementEligible).toBe(true);
    expect((await recordConditionalValidation(store, b, valid, f.deps))).toEqual(valid);
    expect(store.get_trajectory('sekb-policy:validation:' + b.id).metadata.policyEntry).toMatchObject({ payload: valid });
  });

  it('derives and reopens ancestor A when child B changes training sources without copying the lineage', async () => {
    const f = await lineageFixture();
    expect(f.child.sourceAttempts).toHaveLength(2);
    expect(f.child.sourceAttempts.every(source => source.identity.familyId === f.trainingB.familyId)).toBe(true);
    expect(f.opened).toHaveLength(4);
    for (const source of f.parent.sourceAttempts) expect(f.opened).toContain(source.digest);
    const grandchild = await generateConditionalExperience(f.store, { ...f.childInput, id: 'grandchild-b',
      parent: { id: f.child.id, version: f.child.version } }, a => reopenLearningAttempt(a, f.deps));
    const sources = readConditionalExperienceLineageSources(f.store, grandchild);
    expect(sources).toHaveLength(4);
    expect(new Set(sources.map(source => source.identity.familyId))).toEqual(new Set(['family', 'family-b']));
    expect(grandchild.sourceAttempts).toEqual(f.child.sourceAttempts);
    const v = validationFixture(f, 'lineage-plan');
    v.plan.splits.training.push(f.trainingB); v.cases.splice(1, 0, f.caseB);
    freezeEvolutionRun(f.store, v.plan);
    expect((await screenConditionalExperience(f.store, { runId: v.plan.runId, candidate: grandchild, validation: await v.evidence(grandchild) }, f.deps)).measurementEligible).toBe(true);
    const { DistillationTool } = await import('../../openclaw_runtime/src/knowledge/sekb/distillation-tool');
    await confirmConditionalExperience(f.store, new DistillationTool({ store: f.store }), grandchild, { sessionId: 'session', actor: 'owner' },
      source => reopenLearningAttempt(f.store.get_trajectory(source.trajectoryId).metadata.learningAttempt as typeof f.failed, f.deps), f.deps);
    const manifest = (await freezeExperienceTransfer(f.store, { id: 'lineage-transfer', actor: 'freezer', selectorDigest: sha('selector'), graderDigest: sha('grader'),
      candidates: [grandchild], cases: v.cases }, f.deps));
    expect(manifest.cases.filter(item => item.split === 'training')).toHaveLength(2);
    expect(manifest.candidates[0].sourceAttempts).toHaveLength(2);
    let missingOwnerExecuted = false;
    await expect(withFrozenExperienceTransfer(f.store, manifest, { caseId: 'new', arm: 'library', runId: 'missing-owner' }, () => {
      missingOwnerExecuted = true;
    }, undefined)).rejects.toThrow('TRANSFER_OWNER_REQUIRED');
    expect(missingOwnerExecuted).toBe(false);
    expect(f.store.find_trajectory('sekb-policy:transfer-start:' + manifest.id + ':missing-owner')).toBeNull();
    const intact = await withFrozenExperienceTransfer(f.store, manifest, { caseId: 'new', arm: 'library', runId: 'intact-library' },
      view => ({ members: view.library.length }), f.deps);
    expect(intact).toMatchObject({ result: { status: 'completed' }, output: { members: 1 } });
    const parentKey = 'sekb-policy:candidate:' + f.parent.id, parentOwner = f.store.get_trajectory(parentKey);
    const sourceId = f.parent.sourceAttempts[0].trajectoryId, sourceOwner = f.store.get_trajectory(sourceId);
    const writeTransaction = f.store.write_transaction.bind(f.store);
    for (const phase of ['initial', 'transaction'] as const) for (const attemptId of [0, 4])
      for (const kind of ['source', 'result', 'operation', 'expectation', 'artifact']) for (const mutation of ['change', 'delete']) {
        const path = join(f.root, kind + '-' + attemptId + '.json'), original = readFileSync(path);
        const runId = [phase, attemptId, kind, mutation].join('-');
        const coordinate = { caseId: 'new', arm: attemptId === 0 ? 'empty' : 'library', runId };
        const mutate = () => mutation === 'delete' ? rmSync(path) : writeFileSync(path, JSON.stringify({ changed: true }));
        let entered = false, executed = false;
        f.store.write_transaction = operation => {
          entered = true;
          f.store.write_transaction = writeTransaction;
          if (phase === 'transaction') mutate();
          return writeTransaction(operation);
        };
        try {
          if (phase === 'initial') mutate();
          await expect(withFrozenExperienceTransfer(f.store, manifest, coordinate, () => {
            executed = true; return {};
          }, f.deps)).rejects.toThrow(phase === 'initial' ? /LEARNING_SOURCE_UNREADABLE/ : /FILE_CHANGED|ENOENT/);
          expect(entered).toBe(phase === 'transaction');
          expect(executed).toBe(false);
          expect(f.store.find_trajectory('sekb-policy:transfer-start:' + manifest.id + ':' + runId)).toBeNull();
          expect(f.store.find_trajectory('sekb-policy:transfer-result:' + manifest.id + ':' + runId)).toBeNull();
        } finally {
          f.store.write_transaction = writeTransaction;
          writeFileSync(path, original);
        }
        const retry = await withFrozenExperienceTransfer(f.store, manifest, coordinate, view => {
          executed = true; return { members: view.library.length };
        }, f.deps);
        expect(executed).toBe(true);
        expect(retry).toMatchObject({ result: { status: 'completed' }, output: { members: attemptId === 0 ? 0 : 1 } });
      }
    for (const phase of ['initial', 'transaction'] as const) for (const mutation of ['delete-parent', 'parent-version', 'source-identity'] as const) {
      const mutate = () => {
        if (mutation === 'delete-parent') f.store.delete_trajectory(parentKey);
        if (mutation === 'parent-version') {
          const { version: _oldVersion, ...body } = f.parent;
          const changed = { ...body, reason: 'Replaced after freeze' };
          const payload = { ...changed, version: experiencePolicyDigest(changed) };
          f.store.update_trajectory(parentKey, { metadata: { ...parentOwner.metadata, policyEntry: {
            schema: 'ExperiencePolicyEntry/v1', kind: 'candidate', id: f.parent.id, digest: experiencePolicyDigest(payload), payload } } });
        }
        if (mutation === 'source-identity') {
          const { digest: _oldDigest, ...body } = sourceOwner.metadata.learningAttempt as typeof f.failed;
          const changed = { ...body, identity: { ...body.identity, familyId: 'replaced-ancestor-family' } };
          f.store.update_trajectory(sourceId, { metadata: { ...sourceOwner.metadata,
            learningAttempt: { ...changed, digest: sha(JSON.stringify(changed)) } } });
        }
      };
      const runId = phase + '-' + mutation;
      let entered = false, executed = false;
      f.store.write_transaction = operation => {
        entered = true;
        f.store.write_transaction = writeTransaction;
        if (phase === 'transaction') mutate();
        return writeTransaction(operation);
      };
      try {
        if (phase === 'initial') mutate();
        await expect(withFrozenExperienceTransfer(f.store, manifest, { caseId: 'new', arm: 'library', runId }, () => {
          executed = true; return {};
        }, f.deps)).rejects.toThrow(mutation === 'source-identity' ? 'POLICY_SOURCE_CHANGED' : 'POLICY_PARENT_CHANGED');
        expect(entered).toBe(phase === 'transaction');
        expect(executed).toBe(false);
        expect(f.store.find_trajectory('sekb-policy:transfer-start:' + manifest.id + ':' + runId)).toBeNull();
        expect(f.store.find_trajectory('sekb-policy:transfer-result:' + manifest.id + ':' + runId)).toBeNull();
      } finally {
        f.store.write_transaction = writeTransaction;
        if (!f.store.find_trajectory(parentKey)) f.store.create_trajectory(parentOwner);
        else f.store.update_trajectory(parentKey, { metadata: parentOwner.metadata });
        f.store.update_trajectory(sourceId, { metadata: sourceOwner.metadata });
      }
    }
    const restored = await withFrozenExperienceTransfer(f.store, manifest, { caseId: 'new', arm: 'empty', runId: 'restored-empty' },
      view => ({ members: view.library.length }), f.deps);
    expect(restored).toMatchObject({ result: { status: 'completed' }, output: { members: 0 } });
  });

  it('requires ancestor training bindings and rejects ancestor A in either evaluation split for child B', async () => {
    const f = await lineageFixture();
    const missing = validationFixture(f, 'missing-ancestor');
    missing.plan.splits.training = [f.trainingB]; missing.plan.baseline.sourceCaseIds = [f.trainingB.caseId];
    missing.cases[0] = f.caseB;
    freezeEvolutionRun(f.store, missing.plan);
    await expect(screenConditionalExperience(f.store, { runId: missing.plan.runId, candidate: f.child, validation: emptyEvidence }, f.deps)).rejects.toThrow('training-binding');
    const transfer = { id: 'missing-ancestor-transfer', actor: 'freezer', selectorDigest: sha('selector'), graderDigest: sha('grader'), candidates: [f.child], cases: missing.cases };
    await expect(freezeExperienceTransfer(f.store, transfer, f.deps)).rejects.toThrow('TRANSFER_TRAINING_BINDING');
    for (const split of ['development', 'held-out'] as const) for (const key of ['originalTaskId', 'familyId', 'inputDigest', 'sourceGroups'] as const) {
      const v = validationFixture(f, 'ancestor-overlap-' + split + '-' + key);
      v.plan.splits.training = [f.trainingB]; v.plan.baseline.sourceCaseIds = [f.trainingB.caseId];
      v.cases[0] = f.caseB;
      const evaluation = split === 'development' ? v.plan.splits.validation[0] : v.plan.splits.heldOut[0];
      Object.assign(evaluation, { [key]: f.success.identity[key] });
      Object.assign(v.cases.find(item => item.split === split)!, { [key]: f.success.identity[key] });
      if (key === 'inputDigest') {
        Object.assign(evaluation, { input: f.success.input });
        Object.assign(v.cases.find(item => item.split === split)!, { input: f.success.input });
      }
      freezeEvolutionRun(f.store, v.plan);
      await expect(screenConditionalExperience(f.store, { runId: v.plan.runId, candidate: f.child, validation: emptyEvidence }, f.deps)).rejects.toThrow('SPLIT_CONTAMINATION');
      await expect(freezeExperienceTransfer(f.store, { ...transfer, id: v.plan.runId, cases: v.cases }, f.deps)).rejects.toThrow('SPLIT_CONTAMINATION');
    }
  });

  it.each(['development', 'held-out'] as const)('rejects descendants when ancestor A was already frozen for %s', async split => {
    const f = await lineageFixture();
    if (split === 'development') {
      const v = validationFixture(f, 'ancestor-already-evaluated');
      v.plan.splits.training = [f.trainingB]; v.plan.baseline.sourceCaseIds = [f.trainingB.caseId];
      v.plan.splits.validation[0].familyId = f.success.identity.familyId;
      freezeEvolutionRun(f.store, v.plan);
    } else {
      const manifest = (await freezeExperienceTransfer(f.store, { id: 'ancestor-consumed', actor: 'freezer', selectorDigest: sha('selector'), graderDigest: sha('grader'),
        candidates: [], cases: [{ id: 'held-a', originalTaskId: 'renamed-a', familyId: 'renamed-family-a', sourceGroups: ['renamed-source-a'],
          input: f.success.input, inputDigest: f.success.identity.inputDigest, graderDigest: sha('grader'), split: 'held-out' }] }, f.deps));
      await withFrozenExperienceTransfer(f.store, manifest, { caseId: 'held-a', arm: 'empty', runId: 'consume-a' }, () => ({ score: 1 }), f.deps);
    }
    await expect(generateConditionalExperience(f.store, { ...f.childInput, id: 'feedback-descendant',
      parent: { id: f.child.id, version: f.child.version } }, a => reopenLearningAttempt(a, f.deps))).rejects.toThrow('HELDOUT_FEEDBACK');
    expect(f.store.find_trajectory('sekb-policy:candidate:feedback-descendant')).toBeNull();
  });

  it('rejects changed ancestor artifacts before generating a descendant', async () => {
    const f = await lineageFixture();
    writeFileSync(join(f.root, 'artifact-0.json'), JSON.stringify({ replaced: true }));
    await expect(generateConditionalExperience(f.store, { ...f.childInput, id: 'source-drift-descendant',
      parent: { id: f.child.id, version: f.child.version } }, a => reopenLearningAttempt(a, f.deps))).rejects.toThrow('SOURCE_UNREADABLE');
    expect(f.store.find_trajectory('sekb-policy:candidate:source-drift-descendant')).toBeNull();
  });

  it('rejects cycles and ancestor versions that drift from the stored parent link', async () => {
    const f = await lineageFixture();
    const replaceOwner = (candidate: ConditionalExperienceCandidate) => {
      const id = 'sekb-policy:candidate:' + candidate.id, row = f.store.get_trajectory(id);
      f.store.update_trajectory(id, { metadata: { ...row.metadata, policyEntry: {
        schema: 'ExperiencePolicyEntry/v1', kind: 'candidate', id: candidate.id, digest: experiencePolicyDigest(candidate), payload: candidate } } });
    };
    const changed = { ...f.parent, reason: 'Replaced ancestor' };
    const { version: _oldVersion, ...changedBody } = changed; changed.version = experiencePolicyDigest(changedBody);
    replaceOwner(changed);
    expect(() => readConditionalExperienceLineageSources(f.store, f.child)).toThrow('PARENT_CHANGED');
    await expect(generateConditionalExperience(f.store, { ...f.childInput, id: 'drift-descendant',
      parent: { id: f.child.id, version: f.child.version } }, a => reopenLearningAttempt(a, f.deps))).rejects.toThrow('PARENT_CHANGED');
    replaceOwner(f.parent);
    const cyclic = { ...f.child, parent: { id: f.child.id, version: f.child.version } };
    const { version: _cycleVersion, ...cycleBody } = cyclic; cyclic.version = experiencePolicyDigest(cycleBody);
    replaceOwner(cyclic);
    expect(() => readConditionalExperienceLineageSources(f.store, cyclic)).toThrow('PARENT_CYCLE');
    await expect(generateConditionalExperience(f.store, { ...f.childInput, id: 'cycle-descendant',
      parent: { id: cyclic.id, version: cyclic.version } }, a => reopenLearningAttempt(a, f.deps))).rejects.toThrow('PARENT_CYCLE');
  });

  it('freezes source families and prevents repeated or contaminated transfer runs', async () => {
    const f = await setup();
    const candidate = await generateConditionalExperience(f.store, { id: 'candidate', actor: 'generator', kind: 'guide-new-attempt',
      reason: 'Use observed progress', attemptTrajectoryIds: f.trajectoryIds() }, attempt => reopenLearningAttempt(attempt, f.deps));
    const cases = [ { id: 'train', originalTaskId: 'original', familyId: 'family', split: 'training', input: f.success.input, inputDigest: f.success.identity.inputDigest, graderDigest: sha('grade'), sourceGroups: ['source1'] },
      { id: 'new', originalTaskId: 'new', familyId: 'new-family', split: 'held-out', input: 'new-input', inputDigest: learningInputDigest('new-input'), graderDigest: sha('grade2'), sourceGroups: ['source2'] } ];
    const plan = { id: 'transfer', actor: 'freezer', cases, candidates: [candidate], selectorDigest: sha('selector'), graderDigest: sha('grader') };
    await expect(freezeExperienceTransfer(f.store, { ...plan, cases: [cases[0], { ...cases[1], sourceGroups: ['source1'] }] }, f.deps)).rejects.toThrow('SPLIT_CONTAMINATION');
    await expect(freezeExperienceTransfer(f.store, plan, f.deps)).rejects.toThrow('DEVELOPMENT_SELECTION_REQUIRED');
    const manifest = (await freezeExperienceTransfer(f.store, { ...plan, candidates: [] }, f.deps));
    const result = await withFrozenExperienceTransfer(f.store, manifest, { caseId: 'new', arm: 'empty', runId: 'transfer1' }, async view => {
      expect(view.library).toEqual([]); expect(Object.isFrozen(view.library)).toBe(true); return { score: 1 };
    }, f.deps);
    expect(result.result).toMatchObject({ status: 'completed', contamination: false });
    await expect(freezeExperienceTransfer(f.store, { ...plan, id: 'new-plan', candidates: [] }, f.deps)).rejects.toThrow('CONSUMED_HOLDOUT');
    await expect(freezeExperienceTransfer(f.store, { ...plan, id: 'renamed-plan', candidates: [], cases: [cases[0],
      { ...cases[1], id: 'renamed', originalTaskId: 'renamed-original', familyId: 'renamed-family', sourceGroups: ['renamed-source'] }] }, f.deps)).rejects.toThrow('CONSUMED_HOLDOUT');
    await expect(withFrozenExperienceTransfer(f.store, manifest, { caseId: 'new', arm: 'empty', runId: 'transfer1' }, () => {}, f.deps)).rejects.toThrow('ALREADY_STARTED');
    const mutated = { ...manifest, selectorDigest: sha('changed') };
    await expect(withFrozenExperienceTransfer(f.store, mutated, { caseId: 'new', arm: 'empty', runId: 'transfer2' }, () => {}, f.deps)).rejects.toThrow('MANIFEST_DRIFT');
    expect(experiencePolicyDigest(manifest.library)).toBe(manifest.libraryDigest);
  });

  it('rejects held-out feedback with renamed source labels but the same input digest', async () => {
    const f = await setup();
    const manifest = (await freezeExperienceTransfer(f.store, { id: 'consumed-input', actor: 'freezer', selectorDigest: sha('selector'), graderDigest: sha('grader'),
      candidates: [], cases: [{ id: 'held', originalTaskId: 'held-original', familyId: 'held-family', sourceGroups: ['held-source'],
        input: f.success.input, inputDigest: f.success.identity.inputDigest, graderDigest: sha('grader'), split: 'held-out' }] }, f.deps));
    await withFrozenExperienceTransfer(f.store, manifest, { caseId: 'held', arm: 'empty', runId: 'first' }, () => ({ score: 1 }), f.deps);
    await expect(generateConditionalExperience(f.store, { id: 'feedback', actor: 'generator', kind: 'avoid-repeat-failure',
      reason: 'Inspect', attemptTrajectoryIds: f.trajectoryIds() }, a => reopenLearningAttempt(a, f.deps))).rejects.toThrow('HELDOUT_FEEDBACK');
  });

  it('exports request-scoped receipts with the same identities as the owner', async () => {
    const f = await setup();
    const { DistillationTool } = await import('../../openclaw_runtime/src/knowledge/sekb/distillation-tool');
    const { getPrincipleVersion } = await import('../../openclaw_runtime/src/knowledge/sekb/types');
    const id = new DistillationTool({ store: f.store }).confirm_and_save({ cluster_summary: 'test', confidence: 1, source_trajectory_ids: [],
      suggested_principle: { title: 'Test', condition: 'test', action: 'inspect', reason: 'check' } }, null,
      { sessionId: 'session', sourceSystem: 'sekb', drivenBy: 'agent', actor: 'policy-dev' });
    const principle = f.store.get_principle(id);
    f.store.record_adoption(id, { schemaVersion: 'RsiExperienceAttribution/v1', principleVersion: getPrincipleVersion(principle),
      taskId: 'task', runId: 'run', sessionId: 'session', sessionKey: null, experimentId: null, arm: null, repeat: null, trajectoryId: null,
      trigger: 'request-exposure', source: 'runtime', outcome: 'unknown', outcomeKind: null, observationId: null, operation: null,
      actor: 'policy-dev', driven_by: 'agent', request: { checkpointId: 'checkpoint', attemptId: 'attempt', requestId: 'request' },
      sourceDigest: 'sha256:' + sha(principle.full_content), wireDigest: 'sha256:' + sha('wire') });
    const exported = exportAdoptionEvents({ dbPath: join(f.root, 'owner.sqlite') });
    expect(exported.source.state).toBe('present');
    expect(validateAdoptionExport(exported)).toMatchObject({ passed: true });
  });

  it('keeps the handoff owner active when pollution controls run on a separately rebuilt SQLite owner', async () => {
    const f = await setup();
    const candidate = await generateConditionalExperience(f.store, { id: 'handoff-candidate', actor: 'generator', kind: 'avoid-repeat-failure',
      reason: 'Inspect first', attemptTrajectoryIds: f.trajectoryIds() }, a => reopenLearningAttempt(a, f.deps));
    const v = validationFixture(f, 'handoff-plan'); freezeEvolutionRun(f.store, v.plan);
    expect((await screenConditionalExperience(f.store, { runId: v.plan.runId, candidate, validation: await v.evidence(candidate) }, f.deps)).measurementEligible).toBe(true);
    const { DistillationTool } = await import('../../openclaw_runtime/src/knowledge/sekb/distillation-tool');
    const id = await confirmConditionalExperience(f.store, new DistillationTool({ store: f.store }), candidate, { sessionId: 'session', actor: 'owner' },
      source => reopenLearningAttempt(f.store.get_trajectory(source.trajectoryId).metadata.learningAttempt as typeof f.failed, f.deps), f.deps);
    const manifest = (await freezeExperienceTransfer(f.store, { id: 'handoff-transfer', actor: 'freezer', selectorDigest: sha('selector'), graderDigest: sha('grader'),
      candidates: [candidate], cases: v.cases }, f.deps));
    for (const arm of ['empty', 'library']) {
      await withFrozenExperienceTransfer(f.store, manifest, { caseId: 'new', arm, runId: 'normal-' + arm }, () => ({ score: 1 }), f.deps);
    }
    const snapshot = { trajectories: f.store.query_trajectories({}), principles: f.store.query_principles({}) };
    const negativePath = join(f.root, 'negative-owner.sqlite');
    const negative = new KnowledgeStore({ database: { path: negativePath } });
    for (const trajectory of snapshot.trajectories) expect(negative.create_trajectory(trajectory)).toBe(true);
    for (const principle of snapshot.principles) negative.save_principle(principle);
    expect({ trajectories: negative.query_trajectories({}), principles: negative.query_principles({}) }).toEqual(snapshot);
    await expect(withFrozenExperienceTransfer(negative, manifest, { caseId: 'new', arm: 'library', runId: 'late-write' }, () => {
      negative.update_principle(id, { action: 'contamination control' }); return {};
    }, f.deps)).rejects.toThrow('CONTAMINATION_QUARANTINED');
    closeOpenClawStateDatabaseForTest();
    const normalCurrent = new KnowledgeStore({ database: { path: join(f.root, 'owner.sqlite') } });
    const negativeCurrent = new KnowledgeStore({ database: { path: negativePath } });
    expect({ trajectories: normalCurrent.query_trajectories({}), principles: normalCurrent.query_principles({}) }).toEqual(snapshot);
    expect(normalCurrent.get_principle(id).status).toBe('active');
    expect(normalCurrent.find_trajectory('sekb-policy:transfer-result:handoff-transfer:late-write')).toBeNull();
    expect(negativeCurrent.get_principle(id).status).toBe('archived');
    expect(negativeCurrent.get_trajectory('sekb-policy:transfer-result:handoff-transfer:late-write').metadata.policyEntry)
      .toMatchObject({ payload: { status: 'quarantined', quarantinedPrincipleIds: [id] } });
  });

  it('screens with the original frozen rules, confirms through the owner and freezes the selected library', async () => {
    const f = await setup();
    const candidate = await generateConditionalExperience(f.store, { id: 'accepted-candidate', actor: 'generator', kind: 'avoid-repeat-failure',
      reason: 'Inspect first', attemptTrajectoryIds: f.trajectoryIds() }, attempt => reopenLearningAttempt(attempt, f.deps));
    const v = validationFixture(f, 'validation-plan');
    const validationCases = v.plan.splits.validation;
    freezeEvolutionRun(f.store, v.plan);
    const validation = await v.evidence(candidate);
    expect((await screenConditionalExperience(f.store, { runId: v.plan.runId, candidate, validation }, f.deps)).measurementEligible).toBe(true);
    const { DistillationTool } = await import('../../openclaw_runtime/src/knowledge/sekb/distillation-tool');
    const id = await confirmConditionalExperience(f.store, new DistillationTool({ store: f.store }), candidate, { sessionId: 'session', actor: 'owner-agent' },
      source => reopenLearningAttempt(f.store.get_trajectory(source.trajectoryId).metadata.learningAttempt as typeof f.failed, f.deps), f.deps);
    expect(f.store.get_principle(id).metadata.catalogCondition).toEqual({ phase: 'verification', symptom: 'duplicate-id' });
    const manifest = (await freezeExperienceTransfer(f.store, { id: 'selected-transfer', actor: 'freezer', selectorDigest: sha('selector'), graderDigest: sha('grader'),
      candidates: [candidate], cases: [
        { id: 'train', originalTaskId: 'original', familyId: 'family', split: 'training', input: f.success.input, inputDigest: f.success.identity.inputDigest, graderDigest: sha('grader'), sourceGroups: ['source1'] },
        ...validationCases.map(item => ({ id: item.caseId, originalTaskId: item.originalTaskId, familyId: item.familyId,
          sourceGroups: item.sourceGroups, split: 'development', input: item.input, inputDigest: item.inputDigest, graderDigest: item.graderDigest })),
        { id: 'new', originalTaskId: 'new', familyId: 'new-family', split: 'held-out', input: 'new', inputDigest: learningInputDigest('new'), graderDigest: sha('new-grader'), sourceGroups: ['source2'] },
      ] }, f.deps));
    expect(manifest.library.map(item => item.principle_id)).toEqual([id]);
    expect(manifest.selectedCandidate).toEqual({ id: candidate.id, version: candidate.version });
    for (const overlap of [
      { id: validationCases[4].caseId }, { input: validationCases[4].input, inputDigest: validationCases[4].inputDigest },
      { originalTaskId: validationCases[4].originalTaskId }, { familyId: validationCases[4].familyId },
      { sourceGroups: validationCases[4].sourceGroups },
    ]) {
      await expect(freezeExperienceTransfer(f.store, { id: 'reused-validation', actor: 'freezer', selectorDigest: sha('selector'), graderDigest: sha('grader'),
        candidates: [candidate], cases: [manifest.cases[0], { ...manifest.cases.at(-1)!, ...overlap }] }, f.deps)).rejects.toThrow('TRANSFER_VALIDATION');
    }
    const original = f.store.get_principle(id);
    const readOnly = await withFrozenExperienceTransfer(f.store, manifest, { caseId: 'new', arm: 'library', runId: 'normal-read' }, () => {
      f.store.increment_retrieval_count(id);
      return { result: 'read-only' };
    }, f.deps);
    expect(readOnly.result).toMatchObject({ status: 'completed', contamination: false });
    expect(f.store.get_principle(id)).toMatchObject({ full_content: original.full_content, retrieval_count: original.retrieval_count + 1 });
    await expect(withFrozenExperienceTransfer(f.store, manifest, { caseId: 'new', arm: 'library', runId: 'contaminated' }, () => {
      f.store.save_principle({ ...structuredClone(original), principle_id: 'heldout-inserted', action: 'test leakage' });
      f.store.update_principle(id, { action: 'changed during held-out run', metadata: { ...original.metadata, policyCandidate: null } }); return { result: 'not admissible' };
    }, f.deps)).rejects.toThrow('CONTAMINATION_QUARANTINED');
    expect(f.store.get_trajectory('sekb-policy:transfer-result:selected-transfer:contaminated').metadata.policyEntry)
      .toMatchObject({ payload: { status: 'quarantined' } });
    closeOpenClawStateDatabaseForTest();
    const reopened = new KnowledgeStore({ database: { path: join(f.root, 'owner.sqlite') } });
    expect(reopened.get_principle(id).status).toBe('archived');
    expect(reopened.get_principle('heldout-inserted').status).toBe('archived');
    await expect(freezeExperienceTransfer(reopened, { id: 'fresh-transfer', actor: 'freezer', selectorDigest: sha('selector'), graderDigest: sha('grader'),
      candidates: [candidate], cases: [manifest.cases[0], { id: 'fresh', originalTaskId: 'fresh-original', familyId: 'fresh-family',
        split: 'held-out', input: 'fresh-input', inputDigest: learningInputDigest('fresh-input'), graderDigest: sha('fresh-grade'), sourceGroups: ['fresh-source'] }] }, f.deps)).rejects
      .toThrow('QUARANTINED_CANDIDATE');
  });
});
