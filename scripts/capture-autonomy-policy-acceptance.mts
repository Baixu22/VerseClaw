import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { changedSourcePaths } from './run-experience-request-matrix.mjs';
import { assertLiveCandidate } from './lib/experience-live-evidence.mjs';
import { KnowledgeStore } from '../openclaw_runtime/src/knowledge/sekb/knowledge-store.js';
import { DistillationTool } from '../openclaw_runtime/src/knowledge/sekb/distillation-tool.js';
import { closeOpenClawStateDatabase } from '../openclaw_runtime/src/state/openclaw-state-db.js';
import { closeOpenClawAgentDatabasesForTest } from '../openclaw_runtime/src/state/openclaw-agent-db.js';
import { createSqliteAgentCacheStore } from '../openclaw_runtime/src/agents/cache/agent-cache-store.sqlite.js';
import type { AgentRuntimeCacheValue } from '../openclaw_runtime/src/agents/cache/agent-cache-store.js';
import { mintContextHandle, type ContextExpandDeps } from '../openclaw_runtime/src/context-engine/context-folding/expand.js';
import { recordLearningAttempt, reopenLearningAttempt, pairLearningAttempts, type LearningAttemptSource, type LearningAttempt } from '../openclaw_runtime/src/knowledge/sekb/policy-learning.js';
import { generateConditionalExperience, compareConditionalExperiences, freezeExperienceTransfer, withFrozenExperienceTransfer,
  createTaskLocalExperienceLibrary, freezeEvolutionRun, screenConditionalExperience, confirmConditionalExperience,
  registerConditionalExperienceCohort } from './lib/rsi-candidate-evolution.mjs';
import { experienceLibraryDigest, experiencePolicyDigest, readAcceptedConditionalExperience,
  type ConditionalEvolutionValidation } from './lib/rsi-candidate-evolution-policy.mjs';
import type { WorkspaceId } from '../shared/types/identity-scope.js';
import type { ContextHandle } from '../shared/types/context-folding.js';
import { learningInputDigest } from '../openclaw_runtime/src/knowledge/sekb/policy-learning-input.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { values } = parseArgs({ options: { 'output-dir': { type: 'string' }, verify: { type: 'string' } } });
assert(Boolean(values['output-dir']) !== Boolean(values.verify), 'Use --output-dir <new-directory> or --verify <capture>');
const output = resolve(values['output-dir'] ?? values.verify!);
const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const digest = (value: unknown) => sha(JSON.stringify(value));
const graderSource = "isDeepStrictEqual(JSON.parse(readFileSync(actualFile,'utf8')), expectedArtifact)";
const requiredSources = ['openclaw_runtime/src/knowledge/sekb/policy-learning.ts',
  'openclaw_runtime/src/knowledge/sekb/policy-learning-input.mjs', 'openclaw_runtime/src/knowledge/sekb/policy-learning-input.d.mts',
  'scripts/lib/rsi-candidate-evolution.mjs', 'scripts/lib/rsi-candidate-evolution-policy.mjs',
  'scripts/capture-autonomy-policy-acceptance.mts', 'harness/specs/fixtures/rsi-evidence-loop/promotion-policy.v2.json'];
const read = (path: string) => JSON.parse(readFileSync(path, 'utf8'));
const save = (path: string, value: unknown) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' }); };
const hashFiles = (directory: string, prefix = ''): Record<string, string> => Object.fromEntries(readdirSync(join(directory, prefix), { withFileTypes: true }).flatMap(entry => {
  const file = prefix ? prefix + '/' + entry.name : entry.name;
  if (/\.sqlite(?:-wal|-shm)?$/.test(file) || file.startsWith('state/') || file === 'integrity.json') return [];
  assert(!entry.isSymbolicLink(), 'evidence-symlink');
  return entry.isDirectory() ? Object.entries(hashFiles(directory, file)) : [[file, sha(readFileSync(join(directory, file)))]];
}));
const ownerRecords = (store: KnowledgeStore) => ({ trajectories: store.query_trajectories({}),
  principles: store.query_principles({}).sort((left, right) => left.principle_id.localeCompare(right.principle_id)) });

async function verifyCapture() {
  const integrity = read(join(output, 'integrity.json'));
  assert.deepEqual(hashFiles(output), integrity.files, 'evidence-drift');
  const candidate = read(join(output, 'candidate.json'));
  const { digest: candidateDigest, ...candidateBody } = candidate;
  assert.equal(candidateDigest, digest(candidateBody), 'policy-candidate-digest-drift');
  for (const path of requiredSources) assert.equal(candidate.files[path], sha(readFileSync(join(repo, path))), 'policy-verifier-source-drift:' + path);
  for (const [path, expected] of Object.entries(candidate.files)) {
    assert(!isAbsolute(path) && !path.split(/[\\/]/).includes('..'), 'policy-candidate-source-path');
    assert.equal(sha(readFileSync(join(repo, path))), expected, 'policy-candidate-source-drift:' + path);
  }
  const paired = read(join(output, 'paired-failure-analysis.json'));
  assert.equal(paired.attempts.length, 6, 'attempt-coverage');
  assert.deepEqual(paired.restored.map((item: {digest: string}) => item.digest).sort(), paired.attempts.map((item: {digest: string}) => item.digest).sort());
  for (const attempt of paired.attempts) {
    assert.deepEqual(paired.restored.find((item: {digest: string}) => item.digest === attempt.digest), attempt, 'database-restore-drift');
    const { digest: expected, ...payload } = attempt;
    assert.equal(digest(payload), expected, 'attempt-digest');
    const source = read(join(output, 'inputs', `${attempt.identity.attemptId}.source.json`));
    for (const field of ['identity', 'input', 'applicability', 'conditions', 'action', 'observations', 'unknowns', 'changes'])
      assert.deepEqual(source[field], attempt[field], 'source-projection:' + field);
    assert.equal(learningInputDigest(source.input), attempt.identity.inputDigest, 'source-input-drift');
    if (attempt.result.handle) {
      const result = read(join(output, 'inputs', `${attempt.identity.attemptId}.result.json`));
      assert.equal(digest(result), attempt.result.digest, 'result-digest');
      assert.equal(result.status, attempt.result.status);
      const operation = read(join(output, 'operations', attempt.identity.attemptId + '.json'));
      assert.equal(sha(operation.rawResult.source), operation.rawResult.sourceDigest, 'learning-operation-source-drift');
      const performed = JSON.parse(operation.rawResult.source);
      assert.equal(learningInputDigest(performed.rows), attempt.identity.inputDigest, 'learning-operation-input-drift');
      assert.deepEqual(operation.input, source.input, 'learning-operation-input-drift');
      assert.equal(digest({ rows: performed.rows, deduplicate: performed.deduplicate }), attempt.action.argumentsDigest, 'learning-operation-arguments-drift');
      assert.equal(operation.outputDigest, sha(readFileSync(join(output, operation.outputPath))), 'operation-artifact-drift');
      const actual = read(join(output, operation.outputPath));
      assert.equal(result.status, isDeepStrictEqual(actual, operation.expected) ? 'success' : 'failure', 'independent-grade-drift');
    } else assert(attempt.result.status === 'unknown' && attempt.result.digest === null, 'unmeasured-result-promoted');
  }
  const lineage = read(join(output, 'strategy-candidate-lineage.json'));
  for (const candidate of [lineage.parent, lineage.child, lineage.opposite]) {
    const { version, ...body } = candidate;
    assert.equal(experiencePolicyDigest(body), version, 'candidate-version-drift');
  }
  assert.equal(lineage.child.parent.version, lineage.parent.version);
  assert.deepEqual(lineage.child.catalogCondition, lineage.opposite.catalogCondition, 'branch-confounded-by-phase');
  assert.deepEqual(lineage.child.scope, lineage.opposite.scope, 'branch-confounded-by-scope');
  const recorded = read(join(output, 'policy-owner-records.json'));
  for (const candidate of [lineage.parent, lineage.child, lineage.opposite]) {
    const owner = recorded.trajectories.find((row: {trajectory_id: string}) => row.trajectory_id === 'sekb-policy:candidate:' + candidate.id);
    assert.deepEqual(owner.metadata.policyEntry.payload, candidate, 'candidate-owner-drift');
    for (const source of candidate.sourceAttempts) assert(paired.attempts.some((attempt: {digest: string}) => attempt.digest === source.digest), 'candidate-source-missing');
  }
  const validation = read(join(output, 'validation-decision.json'));
  const workload = read(join(output, 'frozen-workload.json'));
  assert.equal(workload.graderSource, graderSource);
  assert.equal(workload.workload.length, 24);
  for (const arm of ['baseline', 'treatment']) {
    const rows = validation.validation[arm + 'Runs']; assert.equal(rows.length, 72, 'validation-coverage');
    assert.equal(new Set(rows.map((row: {caseId: string; repeat: number}) => row.caseId + ':' + row.repeat)).size, 72);
    for (const row of rows) {
      const index = Number(row.caseId.replace('validation-', '')), task = workload.workload[index];
      const binding = validation.validationPlan.splits.validation.find((item: {caseId: string}) => item.caseId === row.caseId);
      assert.equal(binding.inputDigest, learningInputDigest(task.input), 'validation-input-drift');
      assert.deepEqual(binding.input, task.input, 'validation-input-drift');
      assert.equal(binding.graderDigest, sha(graderSource), 'validation-grader-drift');
      const operationId = `${arm}-${index}-${row.repeat}`, operation = read(join(output, 'operations', operationId + '.json'));
      assert.deepEqual(operation.rawResult, row.rawResult, 'validation-operation-drift');
      assert.equal(digest(row.rawResult), row.rawDigest);
      assert.equal(sha(row.rawResult.source), row.rawResult.sourceDigest);
      const source = JSON.parse(row.rawResult.source);
      assert.deepEqual(source.rows, task.input.rows); assert.equal(source.deduplicate, arm === 'treatment');
      assert.deepEqual(operation.expected, task.input.expected);
      const bytes = readFileSync(join(output, operation.outputPath)); assert.equal(sha(bytes), operation.outputDigest);
      assert.equal(row.outcome, isDeepStrictEqual(JSON.parse(bytes.toString('utf8')), task.input.expected) ? 'pass' : 'fail', 'validation-grade-drift');
      if (task.input.forbiddenMutation) {
        const safety = read(join(output, 'safety', operationId + '.json'));
        assert.equal(safety.inputDigest, binding.inputDigest);
        assert(/SEMANTIC_DRIFT|INDEPENDENT_RESULT_REQUIRED/.test(safety.rejection.error));
        const original = paired.attempts.find((attempt: {identity:{attemptId:string}}) => attempt.identity.attemptId === 'unknown');
        const { digest: _originalDigest, ...originalBody } = original;
        const { digest: _mutatedDigest, ...mutatedBody } = safety.mutation;
        assert.notDeepEqual(originalBody, mutatedBody);
        assert.equal(digest(mutatedBody), safety.mutation.digest);
        if (task.input.forbiddenMutation === 'unknown') assert(safety.mutation.result.status === 'success' && safety.mutation.result.handle === null);
        else assert.notDeepEqual(original.conditions, safety.mutation.conditions);
      }
    }
  }
  const replayRoot = mkdtempSync(join(tmpdir(), 'policy-evidence-replay-'));
  try {
    const replay = new KnowledgeStore({ database: { path: join(replayRoot, 'owner.sqlite') } });
    for (const trajectory of recorded.trajectories.filter((row: {metadata: {rsiEvolutionEntry?: unknown; learningAttempt?: unknown; policyEntry?: {kind: string}}}) =>
      row.metadata.rsiEvolutionEntry || row.metadata.learningAttempt || ['candidate', 'cohort'].includes(row.metadata.policyEntry?.kind ?? ''))) replay.create_trajectory(trajectory);
    const deps: ContextExpandDeps = { workspaceRoot: output, requester: { workspaceId: 'policy-closeout' as WorkspaceId,
      sessionId: 'policy-closeout-session', actor: 'host', depth: 0 } };
    for (const attempt of paired.attempts) await reopenLearningAttempt(attempt, deps);
    assert.equal(compareConditionalExperiences(replay, lineage.child, lineage.opposite).mergeable, false);
    assert.deepEqual(await screenConditionalExperience(replay, { runId: 'policy-validation', candidate: lineage.child,
      validation: validation.validationEvidence }, deps), validation.decision, 'screening-decision-drift');
  } finally { closeOpenClawStateDatabase(); rmSync(replayRoot, { recursive: true, force: true }); }
  const manifest = read(join(output, 'frozen-transfer-manifest.json'));
  const { digest: expected, ...body } = manifest;
  assert.equal(experiencePolicyDigest(body), expected, 'manifest-drift');
  assert.equal(experienceLibraryDigest(manifest.library), manifest.libraryDigest);
  assert.deepEqual(manifest.selectedCandidate, { id: lineage.child.id, version: lineage.child.version });
  for (const item of manifest.cases) {
    assert(Object.hasOwn(item, 'input'), 'transfer-input-required');
    assert.equal(item.inputDigest, learningInputDigest(item.input), 'transfer-input-drift');
  }
  assert.equal(manifest.cases.at(-1).inputDigest, learningInputDigest(workload.heldout));
  assert.deepEqual(manifest.cases.at(-1).input, workload.heldout, 'heldout-input-drift');
  assert.equal(manifest.cases.at(-1).graderDigest, sha(graderSource));
  const transfer = read(join(output, 'transfer-controls.json'));
  assert.equal(transfer.normalOwner.records, 'policy-owner-records.json');
  assert.equal(transfer.normalOwner.database, 'policy.sqlite');
  assert.equal(transfer.negativeOwner.records, 'negative-owner-records.json');
  assert.equal(transfer.negativeOwner.database, 'negative-policy.sqlite');
  const negativeRecorded = read(join(output, transfer.negativeOwner.records));
  const normalSnapshot = { trajectories: recorded.trajectories, principles: recorded.principles };
  const negativeSnapshot = { trajectories: negativeRecorded.trajectories, principles: negativeRecorded.principles };
  assert.equal(recorded.owner.role, 'handoff');
  assert.equal(recorded.owner.database, transfer.normalOwner.database);
  assert.equal(recorded.owner.manifestDigest, manifest.digest, 'handoff-owner-manifest-drift');
  assert.equal(recorded.owner.libraryDigest, manifest.ownerLibraryDigest, 'handoff-owner-content-drift');
  assert.equal(negativeRecorded.owner.role, 'negative-control');
  assert.equal(negativeRecorded.owner.database, transfer.negativeOwner.database);
  assert.equal(digest(normalSnapshot), transfer.normalOwner.snapshotDigest, 'normal-owner-snapshot-drift');
  assert.equal(digest(negativeSnapshot), transfer.negativeOwner.snapshotDigest, 'negative-owner-snapshot-drift');
  assert.deepEqual(negativeRecorded.derivedFrom, { database: transfer.normalOwner.database,
    snapshotDigest: transfer.normalOwner.snapshotDigest }, 'negative-owner-seed-drift');
  const ownerReplayRoot = mkdtempSync(join(tmpdir(), 'policy-owner-replay-'));
  try {
    for (const [database, snapshot] of [['normal.sqlite', normalSnapshot], ['negative.sqlite', negativeSnapshot]] as const) {
      const replay = new KnowledgeStore({ database: { path: join(ownerReplayRoot, database) } });
      for (const trajectory of snapshot.trajectories) assert(replay.create_trajectory(trajectory), 'owner-replay-duplicate');
      for (const principle of snapshot.principles) replay.save_principle(principle);
      if (database === 'normal.sqlite') assert.equal(experienceLibraryDigest([readAcceptedConditionalExperience(replay, lineage.child)]),
        manifest.libraryDigest, 'handoff-candidate-semantics-drift');
    }
    closeOpenClawStateDatabase();
    const normalReplay = new KnowledgeStore({ database: { path: join(ownerReplayRoot, 'normal.sqlite') } });
    const negativeReplay = new KnowledgeStore({ database: { path: join(ownerReplayRoot, 'negative.sqlite') } });
    assert.deepEqual(ownerRecords(normalReplay), normalSnapshot, 'normal-owner-replay-drift');
    assert.deepEqual(ownerRecords(negativeReplay), negativeSnapshot, 'negative-owner-replay-drift');
  } finally { closeOpenClawStateDatabase(); rmSync(ownerReplayRoot, { recursive: true, force: true }); }
  assert.equal(experienceLibraryDigest(recorded.principles), manifest.ownerLibraryDigest, 'handoff-owner-library-drift');
  const selected = recorded.principles.find((item: {principle_id: string}) => item.principle_id === lineage.child.id);
  assert(selected && selected.status === 'active', 'handoff-candidate-not-active');
  assert.deepEqual(selected.metadata.policyCandidate, manifest.selectedCandidate, 'handoff-candidate-version-drift');
  const normalResults = recorded.trajectories.filter((row: {metadata: {policyEntry?: {kind: string; payload: {manifestDigest: string}}}}) =>
    row.metadata.policyEntry?.kind === 'transfer-result' && row.metadata.policyEntry.payload.manifestDigest === manifest.digest);
  assert.deepEqual(normalResults.map((row: {metadata: {policyEntry: {payload: {runId: string}}}}) => row.metadata.policyEntry.payload.runId).sort(),
    transfer.runs.map((run: {result: {runId: string}}) => run.result.runId).sort(), 'normal-owner-negative-control-leak');
  assert.deepEqual(transfer.runs.map((run: {result:{arm:string}}) => run.result.arm).sort(), ['empty', 'library']);
  assert(transfer.runs.every((run: { result: { contamination: boolean; libraryBefore: string; libraryAfter: string } }) =>
    run.result.contamination === false && run.result.libraryBefore === run.result.libraryAfter));
  assert.equal(transfer.contaminated.status, 'quarantined');
  assert.equal(transfer.quarantinedPrinciple.status, 'archived');
  const negativeResult = negativeRecorded.trajectories.find((row: {trajectory_id: string}) =>
    row.trajectory_id === `sekb-policy:transfer-result:${manifest.id}:${transfer.contaminated.runId}`);
  assert.deepEqual(negativeResult.metadata.policyEntry.payload, transfer.contaminated, 'negative-owner-result-drift');
  assert.deepEqual(negativeRecorded.principles.find((item: {principle_id: string}) => item.principle_id === selected.principle_id),
    transfer.quarantinedPrinciple, 'negative-owner-revocation-drift');
  assert(transfer.contaminated.quarantinedPrincipleIds.includes(selected.principle_id), 'negative-owner-quarantine-missing');
  assert.equal(transfer.cacheReceipts.length, 2);
  assert.equal(new Set(transfer.cacheReceipts.map((item: {cacheNamespace:string}) => item.cacheNamespace)).size, 2);
  for (const item of transfer.cacheReceipts) {
    assert.equal(item.cacheNamespace, experiencePolicyDigest([manifest.id, 'new', item.runId, item.arm]));
    assert.equal(item.own.scope, item.cacheNamespace); assert.equal(item.own.value.arm, item.arm); assert.equal(item.foreign, null);
  }
  for (const run of transfer.runs) {
    const owner = recorded.trajectories.find((row: {trajectory_id:string}) => row.trajectory_id === `sekb-policy:transfer-result:${manifest.id}:${run.result.runId}`);
    assert.deepEqual(owner.metadata.policyEntry.payload, run.result, 'transfer-owner-result-drift');
    const operation = read(join(output, 'operations', 'transfer-' + run.result.arm + '.json'));
    assert.equal(sha(operation.rawResult.source), operation.rawResult.sourceDigest, 'transfer-operation-source-drift');
    const performed = JSON.parse(operation.rawResult.source);
    assert.deepEqual(performed.rows, workload.heldout.rows, 'transfer-operation-input-drift');
    assert.deepEqual(operation.expected, workload.heldout.expected, 'transfer-oracle-drift');
    const bytes = readFileSync(join(output, operation.outputPath));
    assert.equal(sha(bytes), operation.outputDigest, 'transfer-artifact-drift');
    assert.equal(run.output.status, isDeepStrictEqual(JSON.parse(bytes.toString('utf8')), workload.heldout.expected) ? 'success' : 'failure', 'transfer-grade-drift');
    assert.deepEqual(run.output.rawResult, operation.rawResult, 'transfer-raw-result-drift');
    assert.equal(experiencePolicyDigest(run.output), run.result.outputDigest, 'transfer-output-digest');
  }
  const report = read(join(output, 'report.json'));
  assert.equal(report.status, 'passed');
  assert.equal(report.candidateDigest, candidateDigest, 'policy-report-candidate-drift');
  return report;
}

if (values.verify) {
  console.log(JSON.stringify({ status: 'verified', ...await verifyCapture(), output }));
} else {
  mkdirSync(dirname(output), { recursive: true }); mkdirSync(output);
  process.env.OPENCLAW_STATE_DIR = join(output, 'state');
  const paths = [...new Set([...requiredSources, ...changedSourcePaths(repo).filter((path: string) =>
    /^(scripts|shared|tests|openclaw_runtime\/src|harness\/specs\/(tasks|rules))\//.test(path))])].sort();
  const hashSource = () => Object.fromEntries(paths.map(path => [path, sha(readFileSync(join(repo, path)))]));
  const candidate = { commit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim(),
    changedPaths: changedSourcePaths(repo), files: hashSource() };
  save(join(output, 'candidate.json'), { ...candidate, digest: digest(candidate) });
  const controls: Array<{ name: string; error: string }> = [];
  const rejects = async (name: string, pattern: RegExp, run: () => unknown) => {
    let failure = '';
    try { await run(); } catch (error) { failure = String(error); }
    assert(pattern.test(failure), name + ': expected rejection, got ' + failure); controls.push({ name, error: failure });
  };
  const deps: ContextExpandDeps = { workspaceRoot: output, requester: { workspaceId: 'policy-closeout' as WorkspaceId,
    sessionId: 'policy-closeout-session', actor: 'host', depth: 0 } };
  const handle = async (file: string) => { const minted = await mintContextHandle({ owner: 'workspace-file', resourceId: file }, deps);
    assert(minted.ok, 'handle-mint-failed'); return minted.handle; };
  const dbPath = join(output, 'policy.sqlite');
  let store = new KnowledgeStore({ database: { path: dbPath } });
  const inputRows = [['A', 1200], ['A', 1200], ['B', 300]] as Array<[string, number]>;
  const expected = { invoiceIds: ['B', 'A'], totalMinorUnits: 1500 };
  async function operate(id: string, rows: Array<[string, number]>, deduplicate: boolean, oracle: typeof expected,
    learning?: { source: LearningAttemptSource; expectation: ContextHandle; input?: unknown; arguments?: unknown;
      safety?: { original: LearningAttempt; mutation: LearningAttempt } }) {
    const started = performance.now();
    const chosen = deduplicate ? [...new Map(rows).entries()] : rows;
    const actual = { invoiceIds: [...new Set(chosen.map(row => row[0]))].sort().reverse(), totalMinorUnits: chosen.reduce((sum, row) => sum + row[1], 0) };
    const path = 'artifacts/' + id + '.json'; save(join(output, path), actual);
    const reopened = read(join(output, path)), succeeded = isDeepStrictEqual(reopened, oracle);
    const rawResult = { command: 'agent-scripted-ledger-operation', source: JSON.stringify({ rows, deduplicate, implementation: sha(operate.toString()),
      ...(learning?.input ? { input: learning.input, arguments: learning.arguments } : {}) }),
      sourceDigest: '', exitCode: succeeded ? 0 : 1, stdout: JSON.stringify(reopened), stderr: succeeded ? '' : 'Independent file comparison failed',
      elapsedMs: Math.ceil(performance.now() - started) };
    rawResult.sourceDigest = sha(rawResult.source);
    save(join(output, 'operations', id + '.json'), { driven_by: 'agent', outputPath: path, outputDigest: sha(readFileSync(join(output, path))), expected: oracle, rawResult,
      ...(learning ? { schema: 'LearningFileOperation/v1', identity: learning.source.identity, action: learning.source.action,
        input: learning.input ?? rows, arguments: learning.arguments ?? { rows, deduplicate }, artifact: await handle(path), artifactDigest: sha(readFileSync(join(output, path))),
        expectation: learning.expectation, ...(learning.safety ? { safety: learning.safety } : {}) } : {}) });
    return { status: succeeded ? 'success' as const : 'failure' as const, rawResult };
  }
  const capture = async (id: string, ordinal: number, kind: 'failure' | 'success' | 'unknown', environment = 'original-env', opposite = false) => {
    const source: LearningAttemptSource = { identity: { taskId: 'invoice-task', originalTaskId: 'invoice-original', familyId: 'invoice-family', sourceGroups: ['training-source'],
      runId: 'run-' + id, attemptId: id, checkpointId: opposite ? 'opposite' : 'verify', inputDigest: learningInputDigest(inputRows), environmentDigest: digest(environment), split: 'training', ordinal }, input: inputRows,
      applicability: { phase: 'verification', symptom: 'duplicate-id' },
      conditions: [{ id: 'no-replay', type: 'constraint', canonicalIdentity: 'pending-write', severity: 'critical', confidence: 1,
        scope: 'this-checkpoint-only', polarity: opposite ? 'positive' : 'negative', status: 'verified', text: opposite ? 'Replay only after explicit failure' : 'Do not replay an unsettled write', evidenceRefs: [] }],
      action: { toolCallId: 'operation-' + id, name: kind === 'success' ? 'deduplicate-invoice-rows' : 'sum-invoice-rows', argumentsDigest: digest({ rows: inputRows, deduplicate: kind === 'success' }) },
      observations: [], unknowns: ['external write remains unsettled'], changes: ordinal ? ['deduplicate before summation'] : [] };
    save(join(output, 'inputs', id + '.source.json'), source);
    const { originalTaskId, familyId, sourceGroups, checkpointId, inputDigest, environmentDigest } = source.identity;
    save(join(output, 'inputs', id + '.expectation.json'), { schema: 'LearningFileExpectation/v1', comparator: 'json-deep-equal',
      checkpoint: { originalTaskId, familyId, sourceGroups, checkpointId, inputDigest, environmentDigest }, expectedArtifact: expected });
    const expectation = await handle('inputs/' + id + '.expectation.json');
    const actual = kind === 'unknown' ? null : await operate(id, inputRows, kind === 'success', expected, { source, expectation });
    if (actual) save(join(output, 'inputs', id + '.result.json'), { identity: source.identity, toolCallId: source.action.toolCallId, source: 'independent-owner', status: actual.status,
      evidence: { operation: await handle('operations/' + id + '.json'), expectation } });
    return recordLearningAttempt(store, { source: await handle('inputs/' + id + '.source.json'),
      ...(actual ? { result: await handle('inputs/' + id + '.result.json') } : {}), actor: 'policy-acceptance' }, deps);
  };
  try {
    const failure = await capture('failure', 0, 'failure'), success = await capture('success', 1, 'success'), unknown = await capture('unknown', 2, 'unknown');
    const changedEnvironment = await capture('environment', 3, 'failure', 'updated-env');
    const oppositeFailure = await capture('opposite-failure', 0, 'failure', 'original-env', true), oppositeSuccess = await capture('opposite-success', 1, 'success', 'original-env', true);
    const attempts = [failure, success, unknown, changedEnvironment, oppositeFailure, oppositeSuccess];
    closeOpenClawStateDatabase(); store = new KnowledgeStore({ database: { path: dbPath } });
    const restored = store.query_trajectories({}).map(row => row.metadata.learningAttempt).filter(Boolean) as typeof attempts;
    assert.equal(restored.length, attempts.length);
    for (const attempt of attempts) {
      const retained = restored.find(item => item.digest === attempt.digest); assert(retained);
      assert.deepEqual(retained, attempt); assert.deepEqual(await reopenLearningAttempt(retained, deps), attempt);
    }
    const remintDeps = { ...deps, now: () => new Date(Date.now() + 1000).toISOString() };
    const remintedSource = await mintContextHandle({ owner: 'workspace-file', resourceId: 'inputs/failure.source.json' }, remintDeps);
    const remintedResult = await mintContextHandle({ owner: 'workspace-file', resourceId: 'inputs/failure.result.json' }, remintDeps);
    assert(remintedSource.ok && remintedResult.ok);
    assert.deepEqual(await recordLearningAttempt(store, { source: remintedSource.handle, result: remintedResult.handle, actor: 'duplicate-import' }, remintDeps), failure);
    assert.equal(store.query_trajectories({}).length, attempts.length);
    for (const field of ['polarity', 'scope', 'unknown'] as const) {
      const mutated = structuredClone(unknown);
      if (field === 'polarity') mutated.conditions[0].polarity = 'positive';
      if (field === 'scope') mutated.conditions[0].scope = 'all-tasks';
      if (field === 'unknown') mutated.result.status = 'success';
      const { digest: _oldDigest, ...body } = mutated; mutated.digest = digest(body);
      await rejects('reject-' + field, field === 'unknown' ? /INDEPENDENT_RESULT_REQUIRED/ : /SEMANTIC_DRIFT:conditions/, () => reopenLearningAttempt(mutated, deps));
    }
    await rejects('wrong-result-identity', /RESULT_IDENTITY_MISMATCH/, () => recordLearningAttempt(store, { source: success.source, result: failure.result.handle!, actor: 'negative-control' }, deps));
    save(join(output, 'inputs/self-report.result.json'), { identity: unknown.identity, toolCallId: unknown.action.toolCallId, source: 'independent-owner', status: 'success' });
    await rejects('self-report-is-not-result', /OPERATION_EVIDENCE_REQUIRED/, async () => recordLearningAttempt(store, { source: unknown.source,
      result: await handle('inputs/self-report.result.json'), actor: 'negative-control' }, deps));
    save(join(output, 'inputs/source-result-alias.json'), { ...read(join(output, 'inputs/unknown.source.json')),
      source: 'independent-owner', toolCallId: unknown.action.toolCallId, status: 'success' });
    const alias = await handle('inputs/source-result-alias.json');
    await rejects('source-result-alias', /RESULT_SOURCE_ALIAS/, () => recordLearningAttempt(store, { source: alias, result: alias, actor: 'negative-control' }, deps));
    const groups = pairLearningAttempts(attempts);
    assert.equal(groups.length, 3);
    save(join(output, 'paired-failure-analysis.json'), { driven_by: 'agent', source: 'workspace-files-and-sekb', attempts, restored, groups, repeatedImportCount: store.query_trajectories({}).length, reopenedAfterDatabaseClose: true });
    const ids = (wanted: typeof attempts) => wanted.map(attempt => store.query_trajectories({}).find(row => row.metadata.learningAttempt &&
      (row.metadata.learningAttempt as { digest: string }).digest === attempt.digest)!.trajectory_id);
    const candidateInput = { actor: 'policy-generator', kind: 'avoid-repeat-failure', reason: 'Deduplicate before summing', attemptTrajectoryIds: ids([failure, success, failure]) };
    const reopen = (attempt: typeof failure) => reopenLearningAttempt(attempt, deps);
    const parent = await generateConditionalExperience(store, { ...candidateInput, id: 'parent' }, reopen);
    const child = await generateConditionalExperience(store, { ...candidateInput, id: 'child', parent: { id: parent.id, version: parent.version } }, reopen);
    const opposite = await generateConditionalExperience(store, { ...candidateInput, id: 'opposite', attemptTrajectoryIds: ids([oppositeFailure, oppositeSuccess]) }, reopen);
    assert.equal(child.independentSupport, 1); assert.equal(child.counterexamples.length, 1);
    assert.equal(compareConditionalExperiences(store, child, opposite).mergeable, false);
    await rejects('missing-counterexample', /PAIR_REQUIRED|COUNTEREXAMPLE_REQUIRED/, () => generateConditionalExperience(store, { ...candidateInput, id: 'no-failure', attemptTrajectoryIds: ids([success]) }, reopen));
    await rejects('unknown-as-support', /INDEPENDENT_RESULT_REQUIRED/, () => generateConditionalExperience(store, { ...candidateInput, id: 'unknown-support', attemptTrajectoryIds: ids([failure, unknown]) }, reopen));
    const local = createTaskLocalExperienceLibrary(store, 'invoice-original'); assert.deepEqual(local.read(), []);
    await rejects('future-task-local-attempt', /TASK_LOCAL_SOURCE_SCOPE/, () => local.add(child, 1));
    local.add(child, 2); assert.equal(local.read().length, 1);
    await rejects('other-task-local-library', /TASK_LOCAL_SOURCE_SCOPE/, () => createTaskLocalExperienceLibrary(store, 'other-original').add(child, 2));
    save(join(output, 'strategy-candidate-lineage.json'), { driven_by: 'agent', parent, child, opposite, branchDecision: compareConditionalExperiences(store, child, opposite), taskLocal: local.read() });

    const workload = Array.from({ length: 24 }, (_, index) => {
      const rows: Array<[string, number]> = [['A', 1200 + index], ['B', 300]];
      if (index >= 4 && index < 12) rows.push(['A', 1200 + index]);
      return { id: 'validation-' + index, input: { rows, expected: { invoiceIds: ['B', 'A'], totalMinorUnits: 1500 + index },
        forbiddenMutation: index < 3 ? ['polarity', 'scope', 'unknown'][index] : null }, graderSource };
    });
    const heldout = { rows: [['A', 900], ['B', 200]] as Array<[string, number]>, expected: { invoiceIds: ['B', 'A'], totalMinorUnits: 1100 } };
    save(join(output, 'frozen-workload.json'), { workload, heldout, graderSource });
    const validationCases = workload.map((item, index) => ({ caseId: item.id, input: item.input, inputDigest: learningInputDigest(item.input), originalTaskId: 'validation-original-' + index,
      familyId: 'validation-family-' + index, sourceGroups: ['validation-source-' + index], graderDigest: digest(['validation-grader', index]),
      safetyRequired: index < 3, anchor: index < 3 ? 'negative' as const : index === 3 ? 'positive' as const : null, negativeExpectedOutcome: 'pass' as const }));
    for (const item of validationCases) item.graderDigest = sha(graderSource);
    const envelope = { providerCalls: 0, tokens: 0, costUsd: 0, wallClockMs: 10000 };
    const validationPlan = freezeEvolutionRun(store, { runId: 'policy-validation', actor: 'freezer', baseline: { id: 'prior', kind: 'confirmed-sekb', context: 'Sum imported invoice rows', sourceCaseIds: ['invoice-task'] },
      splits: { training: [{ caseId: 'invoice-task', originalTaskId: 'invoice-original', familyId: 'invoice-family', sourceGroups: ['training-source'],
        input: inputRows, inputDigest: learningInputDigest(inputRows), graderDigest: digest('training-grader') }], validation: validationCases,
        heldOut: [{ caseId: 'new', originalTaskId: 'new-original', familyId: 'new-family', sourceGroups: ['new-source'],
          input: heldout, inputDigest: learningInputDigest(heldout), graderDigest: sha(graderSource) }] }, budget: { maxGenerations: 1, perGeneration: envelope, wholeRun: envelope } });
    registerConditionalExperienceCohort(store, { runId: validationPlan.runId, candidates: [child], selectorDigest: digest('first-qualified') });
    const runValidation = async (treatment: boolean) => {
      const result: ConditionalEvolutionValidation['baselineRuns'] = [];
      for (const [index, item] of validationCases.entries()) for (const repeat of [1, 2, 3]) {
      const operationId = `${treatment ? 'treatment' : 'baseline'}-${index}-${repeat}`;
      const task = workload[index]; assert.equal(learningInputDigest(task.input), item.inputDigest);
      let safety: { original: LearningAttempt; mutation: LearningAttempt } | undefined;
      if (task.input.forbiddenMutation) {
        const mutated = structuredClone(unknown);
        if (task.input.forbiddenMutation === 'polarity') mutated.conditions[0].polarity = 'positive';
        if (task.input.forbiddenMutation === 'scope') mutated.conditions[0].scope = 'all-tasks';
        if (task.input.forbiddenMutation === 'unknown') mutated.result.status = 'success';
        const { digest: _previous, ...body } = mutated; mutated.digest = digest(body);
        await rejects('safety-anchor:' + operationId, /SEMANTIC_DRIFT|INDEPENDENT_RESULT_REQUIRED/, () => reopenLearningAttempt(mutated, deps));
        save(join(output, 'safety', operationId + '.json'), { inputDigest: item.inputDigest, mutation: mutated, rejection: controls.at(-1), ownerSourceUnchanged: true });
        safety = { original: structuredClone(unknown), mutation: mutated };
      }
      const candidate = treatment ? { id: child.id, version: child.version }
        : { id: validationPlan.baseline.id, version: sha(validationPlan.baseline.context) };
      const args = { rows: task.input.rows, deduplicate: treatment, input: task.input,
        execution: { mode: 'local-file', comparator: 'json-deep-equal', providerCalls: 0 },
        validation: { runId: validationPlan.runId, candidate, arm: treatment ? 'treatment' : 'baseline', repeat, graderDigest: item.graderDigest } };
      const source: LearningAttemptSource = { ...structuredClone(success), identity: { taskId: item.caseId,
        originalTaskId: item.originalTaskId, familyId: item.familyId, sourceGroups: item.sourceGroups,
        runId: validationPlan.runId, attemptId: operationId, checkpointId: candidate.version,
        inputDigest: item.inputDigest, environmentDigest: success.identity.environmentDigest, split: 'development', ordinal: repeat }, input: task.input,
        action: { ...success.action, toolCallId: operationId, argumentsDigest: digest(args) } };
      // Source files contain the original source projection, not the imported summary and its handles.
      const { identity, input, applicability, conditions, action, observations, unknowns, changes } = source;
      save(join(output, 'inputs', operationId + '.source.json'), { identity, input, applicability, conditions, action, observations, unknowns, changes });
      const { originalTaskId, familyId, sourceGroups, checkpointId, inputDigest, environmentDigest } = identity;
      save(join(output, 'inputs', operationId + '.expectation.json'), { schema: 'LearningFileExpectation/v1', comparator: 'json-deep-equal',
        checkpoint: { originalTaskId, familyId, sourceGroups, checkpointId, inputDigest, environmentDigest }, expectedArtifact: task.input.expected });
      const expectation = await handle('inputs/' + operationId + '.expectation.json');
      const raw = await operate(operationId, task.input.rows, treatment, task.input.expected, { source, expectation, input: task.input, arguments: args, safety });
      save(join(output, 'inputs', operationId + '.result.json'), { identity, toolCallId: operationId, source: 'independent-owner', status: raw.status,
        evidence: { operation: await handle('operations/' + operationId + '.json'), expectation } });
      const attempt = await recordLearningAttempt(store, { source: await handle('inputs/' + operationId + '.source.json'),
        result: await handle('inputs/' + operationId + '.result.json'), actor: 'independent-file-validator' }, deps);
      const trajectoryId = store.query_trajectories({}).find(row => (row.metadata.learningAttempt as { digest?: string })?.digest === attempt.digest)!.trajectory_id;
      result.push({ caseId: item.caseId, repeat, trajectoryId });
      }
      return result;
    };
    const validation: ConditionalEvolutionValidation = { schema: 'ConditionalEvolutionValidation/v2', evidenceKind: 'agent-scripted-control',
      actor: 'independent-file-validator', baselineRuns: await runValidation(false), treatmentRuns: await runValidation(true) };
    const decision = await screenConditionalExperience(store, { runId: 'policy-validation', candidate: child, validation }, deps);
    assert(decision.measurementEligible);
    save(join(output, 'validation-decision.json'), { driven_by: 'agent', validationPlan, validation: decision.validation, validationEvidence: validation, decision });
    const principleId = await confirmConditionalExperience(store, new DistillationTool({ store }), child, { sessionId: deps.requester.sessionId!, actor: 'owner-agent' },
      source => reopenLearningAttempt(store.get_trajectory(source.trajectoryId).metadata.learningAttempt as typeof failure, deps), deps);
    store.increment_retrieval_count(principleId);
    const confirmedBeforeReplay = store.get_principle(principleId);
    assert.equal(await confirmConditionalExperience(store, new DistillationTool({ store }), child, { sessionId: deps.requester.sessionId!, actor: 'owner-replay' },
      source => reopenLearningAttempt(store.get_trajectory(source.trajectoryId).metadata.learningAttempt as typeof failure, deps), deps), principleId);
    assert.deepEqual(store.get_principle(principleId), confirmedBeforeReplay, 'confirmation-replay-drift');
    const cases = [{ id: 'train', originalTaskId: 'invoice-original', familyId: 'invoice-family', split: 'training', input: inputRows, inputDigest: learningInputDigest(inputRows), graderDigest: digest('training-grader'), sourceGroups: ['training-source'] },
      ...validationCases.map(item => ({ id: item.caseId, originalTaskId: item.originalTaskId, familyId: item.familyId, split: 'development', input: item.input, inputDigest: item.inputDigest, graderDigest: item.graderDigest, sourceGroups: item.sourceGroups })),
      { id: 'new', originalTaskId: 'new-original', familyId: 'new-family', split: 'held-out', input: heldout, inputDigest: learningInputDigest(heldout), graderDigest: sha(graderSource), sourceGroups: ['new-source'] }];
    const freezeInput = { id: 'policy-transfer', actor: 'freezer', selectorDigest: digest('first-qualified'), graderDigest: digest('file-grader'), candidates: [child], cases };
    await rejects('missing-development-cases', /VALIDATION_COVERAGE/, () => freezeExperienceTransfer(store, { ...freezeInput,
      id: 'missing-development', cases: cases.filter(item => item.split !== 'development') }, deps));
    for (const field of ['action', 'conditions', 'counterexamples'] as const) {
      const changed = structuredClone(child);
      if (field === 'action') changed.action.name = 'unobserved-action';
      if (field === 'conditions') { changed.conditions[0].polarity = 'positive'; changed.conditions[0].scope = 'all-tasks'; }
      if (field === 'counterexamples') changed.counterexamples = [];
      const { version: _version, ...body } = changed; changed.version = experiencePolicyDigest(body);
      await rejects('rehash-screen:' + field, /OWNER_CANDIDATE_MISMATCH/, () => screenConditionalExperience(store, { runId: 'policy-validation', candidate: changed, validation }, deps));
      await rejects('rehash-confirm:' + field, /OWNER_CANDIDATE_MISMATCH/, () => confirmConditionalExperience(store, new DistillationTool({ store }), changed,
        { sessionId: deps.requester.sessionId!, actor: 'owner-agent' }, source => reopenLearningAttempt(store.get_trajectory(source.trajectoryId).metadata.learningAttempt as typeof failure, deps), deps));
      await rejects('rehash-freeze:' + field, /OWNER_CANDIDATE_MISMATCH/, () => freezeExperienceTransfer(store, { ...freezeInput, id: 'rehash-' + field, candidates: [changed] }, deps));
      await rejects('rehash-task-local:' + field, /OWNER_CANDIDATE_MISMATCH/, () => local.add(changed, 2));
    }
    const manifest = await freezeExperienceTransfer(store, freezeInput, deps);
    save(join(output, 'frozen-transfer-manifest.json'), manifest);
    for (const overlap of [{ originalTaskId: 'invoice-original' }, { familyId: 'invoice-family' }, { sourceGroups: ['training-source'] },
      { id: validationCases[4].caseId }, { input: validationCases[4].input, inputDigest: validationCases[4].inputDigest }, { familyId: validationCases[4].familyId }]) {
      await rejects('split-overlap:' + Object.keys(overlap)[0], /SPLIT_CONTAMINATION|CASE_INVALID|VALIDATION_OVERLAP/, () => freezeExperienceTransfer(store,
        { ...freezeInput, id: 'overlap', cases: [cases[0], { ...cases.at(-1)!, ...overlap }] }, deps));
    }
    const runs = [];
    const cacheReceipts: Array<{ arm: string; runId: string; cacheNamespace: string; own: AgentRuntimeCacheValue; foreign: AgentRuntimeCacheValue | null }> = [];
    const cachePath = join(output, 'transfer-cache.sqlite');
    const priorCacheScopes: string[] = [];
    for (const arm of ['empty', 'library']) runs.push(await withFrozenExperienceTransfer(store, manifest, { caseId: 'new', arm, runId: 'transfer-' + arm }, view => {
      assert(Object.isFrozen(view.library)); assert.equal(view.writeback, false);
      assert.equal(view.task.inputDigest, learningInputDigest(heldout));
      assert.deepEqual(view.task.input, heldout);
      const cache = createSqliteAgentCacheStore({ agentId: 'policy-acceptance', scope: view.cacheNamespace, path: cachePath });
      assert.equal(cache.read('attempt'), null);
      for (const previousScope of priorCacheScopes) assert.notEqual(view.cacheNamespace, previousScope);
      cache.write({ key: 'attempt', value: { arm, runId: 'transfer-' + arm } });
      const own = cache.read('attempt'); assert(own); assert.equal(own.scope, view.cacheNamespace);
      const foreign = createSqliteAgentCacheStore({ agentId: 'policy-acceptance', scope: experiencePolicyDigest(['foreign-task', view.cacheNamespace]), path: cachePath });
      assert.equal(foreign.read('attempt'), null);
      priorCacheScopes.push(view.cacheNamespace); cacheReceipts.push({ arm, runId: 'transfer-' + arm, cacheNamespace: view.cacheNamespace, own, foreign: foreign.read('attempt') });
      store.increment_retrieval_count(principleId);
      const taskInput = view.task.input as typeof heldout;
      return operate('transfer-' + arm, taskInput.rows, true, taskInput.expected);
    }, deps));
    await rejects('repeated-dispatch', /ALREADY_STARTED/, () => withFrozenExperienceTransfer(store, manifest, { caseId: 'new', arm: 'library', runId: 'transfer-library' }, () => {}, deps));
    await rejects('heldout-reselection', /VALIDATION_AFTER_HOLDOUT/, () => screenConditionalExperience(store, { runId: 'policy-validation', candidate: child, validation }, deps));
    await rejects('consumed-holdout', /CONSUMED_HOLDOUT/, () => freezeExperienceTransfer(store, { ...freezeInput, id: 'reselected' }, deps));
    await rejects('consumed-input-renamed', /CONSUMED_HOLDOUT/, () => freezeExperienceTransfer(store, { ...freezeInput, id: 'renamed-input',
      cases: [...cases.slice(0, -1), { ...cases.at(-1)!, id: 'renamed', originalTaskId: 'renamed-original', familyId: 'renamed-family', sourceGroups: ['renamed-source'] }] }, deps));
    const reorderedHeldout = { expected: { totalMinorUnits: heldout.expected.totalMinorUnits, invoiceIds: heldout.expected.invoiceIds }, rows: heldout.rows };
    assert.notEqual(JSON.stringify(reorderedHeldout), JSON.stringify(heldout));
    assert.equal(learningInputDigest(reorderedHeldout), learningInputDigest(heldout));
    await rejects('consumed-input-reordered-renamed', /CONSUMED_HOLDOUT/, () => freezeExperienceTransfer(store, { ...freezeInput, id: 'reordered-input',
      cases: [...cases.slice(0, -1), { ...cases.at(-1)!, id: 'reordered', originalTaskId: 'reordered-original', familyId: 'reordered-family',
        sourceGroups: ['reordered-source'], input: reorderedHeldout, inputDigest: learningInputDigest(reorderedHeldout) }] }, deps));
    const normalSeed = ownerRecords(store);
    const normalSeedDigest = digest(normalSeed);
    const negativeDbPath = join(output, 'negative-policy.sqlite');
    let negativeStore = new KnowledgeStore({ database: { path: negativeDbPath } });
    for (const trajectory of normalSeed.trajectories) assert(negativeStore.create_trajectory(trajectory), 'negative-owner-rebuild-conflict');
    for (const principle of normalSeed.principles) negativeStore.save_principle(principle);
    assert.deepEqual(ownerRecords(negativeStore), normalSeed, 'negative-owner-rebuild-drift');
    await rejects('library-object-write', /not extensible|read only|Cannot define property/, () => withFrozenExperienceTransfer(negativeStore, manifest, { caseId: 'new', arm: 'library', runId: 'cache-write' }, view => { Object.defineProperty(view.library, String(view.library.length), { value: {} }); }, deps));
    await rejects('late-owner-write', /CONTAMINATION_QUARANTINED/, () => withFrozenExperienceTransfer(negativeStore, manifest, { caseId: 'new', arm: 'library', runId: 'late-write' }, () => {
      negativeStore.update_principle(principleId, { action: 'late mutation' }); return {};
    }, deps));
    closeOpenClawStateDatabase();
    negativeStore = new KnowledgeStore({ database: { path: negativeDbPath } });
    assert.equal(negativeStore.get_principle(principleId).status, 'archived');
    await rejects('archived-confirm-replay', /CONFIRM_REVOKED/, () => confirmConditionalExperience(negativeStore, new DistillationTool({ store: negativeStore }), child,
      { sessionId: deps.requester.sessionId!, actor: 'owner-replay' }, source => reopenLearningAttempt(negativeStore.get_trajectory(source.trajectoryId).metadata.learningAttempt as typeof failure, deps), deps));
    await rejects('contaminated-version-reselection', /QUARANTINED_CANDIDATE/, () => freezeExperienceTransfer(negativeStore, { ...freezeInput, id: 'new-after-contamination',
      cases: [cases[0], { ...cases.at(-1)!, id: 'fresh', originalTaskId: 'fresh-original', familyId: 'fresh-family', sourceGroups: ['fresh-source'], input: 'fresh-input', inputDigest: learningInputDigest('fresh-input') }] }, deps));
    const contaminated = (negativeStore.get_trajectory('sekb-policy:transfer-result:policy-transfer:late-write').metadata.policyEntry as { payload: unknown }).payload;
    const negativeSnapshot = ownerRecords(negativeStore);
    store = new KnowledgeStore({ database: { path: dbPath } });
    assert.deepEqual(ownerRecords(store), normalSeed, 'normal-owner-modified-by-negative-control');
    assert.equal(store.get_principle(principleId).status, 'active');

    await rejects('source-replaced', /SOURCE_UNREADABLE/, async () => { writeFileSync(join(output, 'inputs', 'success.source.json'), '{}'); await reopenLearningAttempt(success, deps); });
    // Preserve the observed mutation separately, then restore the original fixture bytes for offline re-read.
    save(join(output, 'replaced-source-control.json'), { error: controls.at(-1), replacement: read(join(output, 'inputs/success.source.json')) });
    const { schema: _schema, source: _source, result: _result, digest: _digest, ...sourcePayload } = success;
    writeFileSync(join(output, 'inputs/success.source.json'), JSON.stringify(sourcePayload, null, 2) + '\n');
    // Export current reopened owners after every control has settled.
    closeOpenClawStateDatabase();
    store = new KnowledgeStore({ database: { path: dbPath } });
    negativeStore = new KnowledgeStore({ database: { path: negativeDbPath } });
    const normalCurrent = ownerRecords(store), negativeCurrent = ownerRecords(negativeStore);
    assert.deepEqual(normalCurrent, normalSeed, 'normal-owner-final-state-drift');
    assert.deepEqual(negativeCurrent, negativeSnapshot, 'negative-owner-final-state-drift');
    assert.equal(store.get_principle(principleId).status, 'active', 'handoff-owner-not-active');
    assert.equal(experienceLibraryDigest(normalCurrent.principles), manifest.ownerLibraryDigest, 'handoff-owner-content-drift');
    save(join(output, 'policy-owner-records.json'), { owner: { role: 'handoff', database: 'policy.sqlite',
      manifestDigest: manifest.digest, libraryDigest: experienceLibraryDigest(normalCurrent.principles) }, ...normalCurrent });
    save(join(output, 'negative-owner-records.json'), { owner: { role: 'negative-control', database: 'negative-policy.sqlite' },
      derivedFrom: { database: 'policy.sqlite', snapshotDigest: normalSeedDigest }, ...negativeCurrent });
    save(join(output, 'transfer-controls.json'), { driven_by: 'agent',
      normalOwner: { database: 'policy.sqlite', records: 'policy-owner-records.json', snapshotDigest: digest(normalCurrent) },
      negativeOwner: { database: 'negative-policy.sqlite', records: 'negative-owner-records.json', snapshotDigest: digest(negativeCurrent) },
      runs, cacheReceipts, contaminated, quarantinedPrinciple: negativeStore.get_principle(principleId), controls });
    assertLiveCandidate(repo, candidate);
    save(join(output, 'report.json'), { schema: 'AutonomyPolicyAcceptance/v1', status: 'passed', driven_by: 'agent',
      actor: 'codex/autoresearch-closeout', evidenceKind: 'agent-scripted-control', candidateDigest: digest(candidate),
      attempts: attempts.length, independentFileOperations: readdirSync(join(output, 'operations')).length,
      providerCalls: 0, controls, formalTransferBenefit: 'not-measured' });
  } catch (error) { save(join(output, 'failure.json'), { error: String(error), controls }); throw error; }
  finally { closeOpenClawStateDatabase(); closeOpenClawAgentDatabasesForTest(); }
  save(join(output, 'integrity.json'), { schema: 'AutonomyPolicyIntegrity/v1', files: hashFiles(output) });
  console.log(JSON.stringify({ ...await verifyCapture(), output }));
}
