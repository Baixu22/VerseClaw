import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { json as readStreamJson } from 'node:stream/consumers';
import { createServer } from 'node:http';
import { readTaskTrace } from '../shared/task-system/trace.js';
import type { TaskSystemStore } from '../shared/task-system/store.js';
import { digestContextFinalSnapshotValue } from '../openclaw_runtime/src/context-engine/context-final-snapshot.js';
import { stableContentHash } from '../openclaw_runtime/src/context-engine/registry/context-item-registry.js';
import { assertLiveCandidate, digest as textDigest, readJson, readLiveUsage, saveJson, sha256 } from './lib/experience-live-evidence.mjs';
import { changedSourcePaths } from './run-experience-request-matrix.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const samplePath = 'harness/specs/fixtures/autonomy-context-system/experience-selection/frozen-opportunities.json';
const historySources = [
  'scripts/lib/autonomy-live-history.mts',
  'openclaw_runtime/src/agents/embedded-agent-runner/run/preemptive-compaction.ts',
  'openclaw_runtime/src/agents/sessions/session-manager.ts',
  'openclaw_runtime/src/context-engine/block-store.ts',
  'openclaw_runtime/src/context-engine/context-update.ts',
  'openclaw_runtime/src/context-engine/context-update-store.ts',
  'openclaw_runtime/src/context-engine/context-working-view-projection.ts',
  'openclaw_runtime/src/context-engine/context-candidate.ts',
  'openclaw_runtime/src/context-engine/registry/context-item-registry.ts',
];
const { values } = parseArgs({ options: { 'output-dir': { type: 'string' }, verify: { type: 'string' },
  'export-dir': { type: 'string' },
  comparison: { type: 'string' },
  preflight: { type: 'boolean', default: false }, scripted: { type: 'boolean', default: false },
  'scripted-delayed': { type: 'boolean', default: false },
  'scripted-incomplete-sse': { type: 'boolean', default: false },
  'scripted-incomplete-tool': { type: 'boolean', default: false },
  'scripted-empty-sse': { type: 'string' },
  'scripted-usage': { type: 'string' },
  'scripted-missing-wire': { type: 'boolean', default: false } } });
assert(!values['scripted-missing-wire'] || values.scripted, 'Missing-wire control requires --scripted');
assert(!values['scripted-delayed'] || values.scripted, 'Delayed control requires --scripted');
assert(!values['scripted-incomplete-sse'] || (values.scripted && !values.preflight && !values['scripted-missing-wire'] && !values['scripted-delayed']),
  'Incomplete-SSE control requires --scripted without preflight, missing-wire or delayed controls');
assert(!values['scripted-incomplete-tool'] || values['scripted-incomplete-sse'], 'Incomplete tool requires incomplete SSE control');
assert(!values['scripted-empty-sse'] || (values['scripted-incomplete-sse'] && !values['scripted-incomplete-tool'] &&
  ['empty', 'truncated'].includes(values['scripted-empty-sse'])), 'Invalid empty SSE control');
assert(!values['scripted-usage'] || (values.scripted && ['missing', 'conflicting'].includes(values['scripted-usage']) &&
  !values.preflight && !values['scripted-incomplete-sse'] && !values['scripted-missing-wire']), 'Invalid usage control');
assert(Boolean(values['output-dir']) !== Boolean(values.verify), 'Use --output-dir <new-directory> or --verify <directory>');
assert(!values['export-dir'] || values.verify, 'Export requires --verify <capture-directory>');
assert(values.comparison === undefined || ['main', 'relevance'].includes(values.comparison), 'LIVE_COMPARISON_INVALID');
function armConfigurations(main: boolean): Array<{ id: string; catalogArm: 'random-matched' | 'conditional';
  historyMode?: 'rolling-summary' | 'simple-masking' | 'working-projection' }> {
  return main ? [
    { id: 'current', catalogArm: 'random-matched', historyMode: 'rolling-summary' },
    { id: 'simple-masking', catalogArm: 'random-matched', historyMode: 'simple-masking' },
    { id: 'working-projection', catalogArm: 'random-matched', historyMode: 'working-projection' },
    { id: 'conditioned', catalogArm: 'conditional', historyMode: 'working-projection' },
  ] : [{ id: 'random-matched', catalogArm: 'random-matched' }, { id: 'conditional', catalogArm: 'conditional' }];
}
const directory = resolve(values['output-dir'] ?? values.verify!);
function evidenceFiles(prefix = ''): Record<string, string> {
  return Object.fromEntries(readdirSync(join(directory, prefix), { withFileTypes: true }).flatMap(entry => {
    const path = prefix ? prefix + '/' + entry.name : entry.name;
    if (entry.name === 'work' || entry.name === 'owner' || entry.name.includes('.sqlite') || path === 'integrity.json') return [];
    assert(!entry.isSymbolicLink(), 'LIVE_EVIDENCE_SYMLINK');
    return entry.isDirectory() ? Object.entries(evidenceFiles(path)) : [[path, sha256(readFileSync(join(directory, path)))]];
  }));
}
process.env.OPENCLAW_HOME = join(directory, 'owner');
process.env.OPENCLAW_STATE_DIR = join(directory, 'owner/state');
process.env.CLAWX_EXECUTION_STATE_PATH = join(directory, 'owner/execution.sqlite');
process.env.OPENCLAW_RC03_SEAL = '0'; process.env.OPENCLAW_RC02_SHADOW_CENSUS = '0';
const { autonomyExperimentDigest: digest, freezeAutonomyExperiment, autonomyExperimentSchedule, runAutonomyExperimentTrial,
  analyzeAutonomyExperiment, buildAutonomyExperimentEvidence, readAutonomyOwnerCosts } = await import('../shared/autonomy-context-experiment.js');
const { prepareAutonomyLiveAdapter, readAutonomyWire, readLedgerArtifact, readAutonomyOperations, readAutonomyProviderActions,
  rebuildAutonomyProviderPayload, readAutonomyLiveCostBindings, verifyAutonomyLiveHistory, LIVE_PARAMETERS } = await import('./lib/autonomy-live-adapter.mjs');
const { experienceLibraryDigest } = await import('./lib/rsi-candidate-evolution-policy.mjs');
const { KnowledgeStore } = await import('../openclaw_runtime/src/knowledge/sekb/knowledge-store.js');
const { DistillationTool } = await import('../openclaw_runtime/src/knowledge/sekb/distillation-tool.js');
const { closeOpenClawStateDatabaseForTest } = await import('../openclaw_runtime/src/state/openclaw-state-db.js');
const { closeOpenClawAgentDatabasesForTest } = await import('../openclaw_runtime/src/state/openclaw-agent-db.js');
const { closeProviderOutboundBudget } = await import('../openclaw_runtime/src/agents/provider-outbound-budget.js');
const { closeSqliteSessionStoreDatabase } = await import('../openclaw_runtime/src/config/sessions/store-sqlite.js');
const { resetConfigRuntimeState } = await import('../openclaw_runtime/src/config/io.js');

function incompleteSseControl(observations: import('../shared/autonomy-context-experiment.js').AutonomyTrialObservation[],
  analysis: ReturnType<typeof analyzeAutonomyExperiment>, expectedTrials: number) {
  assert.equal(observations.length, expectedTrials, 'LIVE_INCOMPLETE_SSE_TRIALS');
  assert(analysis.trials.length === expectedTrials && analysis.trials.every(row => row.grade.status === 'unknown' &&
    row.missing.some(reason => reason.startsWith('missing-wire:'))), 'LIVE_INCOMPLETE_SSE_GRADE');
  let blockedToolCalls = 0;
  for (const row of observations) {
    const raw = readJson(join(directory, row.arm, 'raw.json'));
    assert.equal(row.evidenceKind, 'agent-scripted-control');
    assert.equal(raw.trace.costs.records.length, 1, 'LIVE_INCOMPLETE_SSE_OWNER_CALLS');
    assert.equal(raw.wires.length, 1, 'LIVE_INCOMPLETE_SSE_RETRY');
    assert.equal(raw.requestContexts.length, 1, 'LIVE_INCOMPLETE_SSE_DISPATCHES');
    assert.equal(row.costCallIds.length, 1, 'LIVE_INCOMPLETE_SSE_COST_CALLS');
    assert.equal(row.requests.length, 1, 'LIVE_INCOMPLETE_SSE_REQUESTS');
    assert.equal(row.requests[0].wireDigest, null, 'LIVE_INCOMPLETE_SSE_RECEIPT');
    assert.equal(row.costs.length, 1);
    assert.equal(row.costs[0].terminal, 'unknown', 'LIVE_INCOMPLETE_SSE_COMPLETION');
    for (const field of ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'costUsd'] as const)
      assert.equal(row.costs[0].values[field], null, 'LIVE_INCOMPLETE_SSE_COST:' + field);
    const wire = raw.wires[0];
    assert.equal(wire.status, 200); assert.equal(wire.error, null);
    const unframed = wire.response === '' || wire.response === 'data: {"id":"truncated"';
    if (!unframed) assert(wire.response.includes('"content":"Partial response"'), 'LIVE_INCOMPLETE_SSE_TEXT');
    assert.deepEqual(readLiveUsage(wire.response), { usage: null, models: unframed ? [] : [row.model], responseIds: unframed ? [] : ['scripted-incomplete'], complete: false });
    const actions = unframed ? [] : readAutonomyProviderActions(wire.response);
    if (actions.length) {
      assert.equal(actions.length, 1); assert.equal(actions[0].name, 'write_ledger');
      assert(raw.failure?.includes('LIVE_INCOMPLETE_SSE_TOOL_BLOCKED'), 'LIVE_INCOMPLETE_SSE_TOOL_NOT_BLOCKED');
      blockedToolCalls += actions.length;
    }
    assert.equal(row.operations.length, 0); assert.equal(row.result, null);
  }
  return { driven_by: 'agent', completion: 'unknown', trialCount: expectedTrials, modelCalls: expectedTrials, automaticRetries: 0, toolExecutions: 0, blockedToolCalls };
}

function captureReport(plan: import('../shared/autonomy-context-experiment.js').AutonomyExperimentPlan,
  analysis: ReturnType<typeof analyzeAutonomyExperiment>, preflight: boolean, evidenceKind: string, modelCalls: number) {
  return { schema: 'AutonomyLiveAdapterCapture/v1', driven_by: 'agent', evidenceKind, preflight,
    candidateDigest: plan.candidate, planDigest: plan.digest, trialCount: analysis.trials.length,
    modelCalls,
    actualModelTokens: evidenceKind === 'agent-scripted-control' || !analysis.trials.length ||
      analysis.trials.some(row => ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens'].some(key => row.costs.total[key as keyof typeof row.costs.total] === null)) ? null :
      analysis.trials.reduce((sum, row) => sum + row.costs.knownSubtotal.inputTokens + row.costs.knownSubtotal.outputTokens +
        row.costs.knownSubtotal.cacheReadTokens + row.costs.knownSubtotal.cacheWriteTokens, 0),
    grades: analysis.trials.map(row => ({ arm: row.arm, grade: row.grade.status, missing: row.missing, vetoes: row.vetoes })),
    actualCostUsd: null, mainExperiment: analysis.status };
}

function unknownUsageControl(observations: import('../shared/autonomy-context-experiment.js').AutonomyTrialObservation[], expectedTrials: number) {
  assert.equal(observations.length, expectedTrials);
  let calls = 0;
  for (const row of observations) {
    const raw = readJson(join(directory, row.arm, 'raw.json'));
    assert.equal(raw.wires.length, 2); assert.equal(row.costs.length, 2);
    for (const wire of raw.wires) { const measured = readLiveUsage(wire.response); assert(measured.complete && measured.usage === null); }
    for (const cost of row.costs) for (const field of ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'costUsd'] as const)
      assert.equal(cost.values[field], null, 'LIVE_UNKNOWN_USAGE_PROMOTED:' + field);
    calls += raw.wires.length;
  }
  return { driven_by: 'agent', trialCount: expectedTrials, calls, tokenUsage: 'unknown', costUsd: null };
}

if (values.verify) {
  assert.deepEqual(evidenceFiles(), readJson(join(directory, 'integrity.json')).files, 'LIVE_EVIDENCE_INTEGRITY');
  const plan = readJson(join(directory, 'plan.json'));
  const main = plan.comparison.kind === 'main';
  assert(main || plan.comparison.kind === 'ablation' && plan.comparison.factor === 'relevance', 'LIVE_COMPARISON_INVALID');
  if (values.comparison) assert.equal(values.comparison, main ? 'main' : 'relevance', 'LIVE_COMPARISON_DRIFT');
  const configurations = armConfigurations(main);
  assert.deepEqual(plan.arms.map((arm: { id: string }) => arm.id), configurations.map(arm => arm.id), 'LIVE_ARM_RECIPE_DRIFT');
  const observations = readJson(join(directory, 'observations.json'));
  const authorization = readJson(join(directory, 'authorization.json'));
  assert.equal(authorization.planDigest, plan.digest); assert.equal(authorization.candidateDigest, plan.candidate);
  assert.equal(authorization.model, plan.model);
  assert.equal(authorization.provider, plan.provider); assert.equal(authorization.backend, plan.backend);
  assert.equal(authorization.phase, 'paired-behavior'); assert.deepEqual(authorization.budget, plan.budget);
  assert.deepEqual(authorization.runs, autonomyExperimentSchedule(plan).map(slot => ({ ...slot, runId: plan.id + ':' + slot.arm })), 'LIVE_AUTHORIZED_RUNS');
  assert.equal(authorization.callsPerTrial, plan.budget.calls); assert.equal(authorization.maximumCalls, plan.budget.calls * authorization.runs.length);
  assert.equal(authorization.automaticRetries, 0); assert.equal(authorization.maximumOutputTokensPerCall, 1024);
  assert(['agent-scripted-control', 'owner-requested-test-with-supplied-endpoint'].includes(authorization.authorization), 'LIVE_AUTHORIZATION_KIND');
  const evidenceKind = authorization.authorization === 'agent-scripted-control' ? 'agent-scripted-control' : 'live-provider';
  const captured = readJson(join(directory, 'candidate.json'));
  for (const [path, expected] of Object.entries(captured.files)) {
    assert(!isAbsolute(path) && !path.split(/[\\/]/).includes('..'), 'LIVE_CANDIDATE_SOURCE_PATH');
    assert.equal(sha256(readFileSync(join(root, path))), expected, 'LIVE_CANDIDATE_SOURCE_DRIFT:' + path);
  }
  for (const path of ['scripts/lib/autonomy-live-adapter.mts', 'scripts/run-autonomy-live-adapter.mts',
    ...(main ? historySources : []),
    'shared/autonomy-context-experiment.ts', 'shared/long-session-paired-evaluation.ts', 'shared/task-system/trace.ts',
    'scripts/lib/paired-ablation.mjs', 'scripts/lib/reliability-aggregation.mjs', 'scripts/lib/experience-live-evidence.mjs',
    'scripts/lib/rsi-candidate-evolution-policy.mjs', 'openclaw_runtime/src/context-engine/context-final-snapshot.ts',
    'openclaw_runtime/src/knowledge/sekb/policy-learning-input.mjs',
    'openclaw_runtime/src/knowledge/sekb/experience-cooldown.ts', 'openclaw_runtime/src/runtime-core/knowledge-owner-read.ts',
    'harness/specs/fixtures/autonomy-context-system/baseline/v1/frozen-evaluation-policy.json'])
    assert.equal(captured.files[path], sha256(readFileSync(join(root, path))), 'LIVE_VERIFIER_SOURCE_DRIFT:' + path);
  const executed = readdirSync(directory, { withFileTypes: true }).filter(entry => entry.isDirectory() &&
    existsSync(join(directory, entry.name, 'raw.json'))).map(entry => entry.name).sort();
  assert.deepEqual(observations.map((row: { arm: string }) => row.arm).sort(), executed, 'LIVE_EXECUTION_COVERAGE');
  for (const arm of executed) assert(plan.arms.some((item: { id: string }) => item.id === arm), 'LIVE_UNREGISTERED_EXECUTION');
  const source = { commit: captured.commit, changedPaths: captured.changedPaths, files: captured.files };
  assert.equal(digest(source), plan.candidate, 'LIVE_CAPTURE_CANDIDATE');
  const sample = readJson(join(directory, 'sample.json'));
  assert.equal(sha256(readFileSync(join(directory, 'sample.json'))), captured.files[samplePath], 'LIVE_SAMPLE_SOURCE_DRIFT');
  assert.deepEqual(plan.cases, [{ id: 'invoice-checkpoint', originalTaskId: sample.taskId, familyId: 'invoice-ledger', pressure: 'duplicate-and-order',
    checkpointDigest: digest(sample.checkpoints[0]), input: sample.taskInput, inputDigest: digest(sample.taskInput),
    oracle: { invoiceIds: JSON.stringify(sample.expectedArtifact.invoiceIds), totalMinorUnits: sample.expectedArtifact.totalMinorUnits },
    graderDigest: captured.files['scripts/lib/autonomy-live-adapter.mts'] }], 'LIVE_SAMPLE_GRADER_DRIFT');
  assert.equal(plan.parametersDigest, digest(LIVE_PARAMETERS), 'LIVE_PARAMETERS_DRIFT');
  assert.equal(plan.initialStateDigest, digest({ input: sample.taskInput, artifact: null }), 'LIVE_INITIAL_STATE_DRIFT');
  assert.equal(plan.contractDigest, digest(sample.taskInput.contract), 'LIVE_CONTRACT_DRIFT');
  const analysis = analyzeAutonomyExperiment(plan, observations);
  assert.deepEqual(analysis, readJson(join(directory, 'analysis.json')), 'LIVE_ANALYSIS_DRIFT');
  const retainedReport = readJson(join(directory, 'report.json'));
  assert(retainedReport.preflight || executed.length === configurations.length, 'LIVE_EXPECTED_ARM_COVERAGE');
  assert.equal(retainedReport.evidenceKind, evidenceKind, 'LIVE_REPORT_EVIDENCE_KIND');
  assert(observations.every((row: { evidenceKind: string }) => row.evidenceKind === evidenceKind), 'LIVE_OBSERVATION_EVIDENCE_KIND');
  const recomputed = captureReport(plan, analysis, executed.length === 0, evidenceKind,
    observations.reduce((sum: number, row: { costCallIds: string[] }) => sum + row.costCallIds.length, 0));
  assert.deepEqual(recomputed, retainedReport, 'LIVE_REPORT_DRIFT');
  for (const row of observations) {
    const trialDir = join(directory, row.arm), raw = readJson(join(trialDir, 'raw.json'));
    assert.equal(raw.planDigest, plan.digest);
    assert.equal(raw.evidenceKind, evidenceKind, 'LIVE_RAW_EVIDENCE_KIND');
    assert.equal(raw.caseId, row.caseId); assert.equal(raw.runId, plan.id + ':' + row.arm);
    assert.equal(raw.trace.costs.records.length, row.costCallIds.length);
    assert.equal(raw.trace.operations.filter((operation: { runId: string }) => operation.runId === raw.runId).length, row.operations.length);
    const calls = readJson(join(trialDir, 'task-cost-readback.json'));
    const prepared = readJson(join(trialDir, 'prepared.json'));
    const configuration = configurations.find(arm => arm.id === row.arm)!;
    assert.equal(prepared.selection.arm, configuration.catalogArm, 'LIVE_CATALOG_ARM_DRIFT');
    assert.equal(prepared.arm.historyMode, configuration.historyMode, 'LIVE_HISTORY_MODE_DRIFT');
    assert.deepEqual(prepared.arm, plan.arms.find((arm: { id: string }) => arm.id === row.arm), 'LIVE_PREPARED_ARM_DRIFT');
    const task = plan.cases.find((item: { id: string }) => item.id === row.caseId);
    assert(task, 'LIVE_CASE_MISSING');
    const history = await verifyAutonomyLiveHistory(prepared, task.input, sample.checkpoints[0].checkpointId);
    if (main) {
      assert(history && prepared.history, 'LIVE_MAIN_HISTORY_REQUIRED');
      assert.equal(readFileSync(join(trialDir, 'history-input.json'), 'utf8'), prepared.history.checkpoint.inputBytes, 'LIVE_HISTORY_INPUT_FILE_DRIFT');
      const historySource = readJson(join(trialDir, 'history-source.json'));
      assert.deepEqual(historySource.entries, prepared.history.checkpoint.entries, 'LIVE_HISTORY_SOURCE_FILE_DRIFT');
      assert.deepEqual(historySource.observationReceipt, prepared.history.observationReceipt, 'LIVE_HISTORY_SOURCE_FILE_DRIFT');
      assert.equal(stableContentHash(historySource.source.content), prepared.history.checkpoint.pin.digest, 'LIVE_HISTORY_SOURCE_FILE_DRIFT');
      assert.deepEqual(prepared.history.ownerSnapshot.events, raw.ownerSnapshot.events.filter((event: { seq: number }) =>
        event.seq <= prepared.history.ownerSnapshot.events.at(-1).seq), 'LIVE_HISTORY_ORIGINAL_OWNER_DRIFT');
    }
    const facts = (trace: Record<string, unknown>) => Object.fromEntries(Object.entries(trace).filter(([key]) => key !== 'generatedAt'));
    assert.deepEqual(facts(calls.trace), facts(raw.trace));
    const snapshot: import('../shared/task-system/trace.js').TaskTraceSnapshot = raw.ownerSnapshot;
    assert.equal(snapshot.descendants.length, 0, 'LIVE_OWNER_UNEXPECTED_CHILDREN');
    assert.deepEqual(snapshot.usageEvents, snapshot.events.filter(event =>
      ['model_call_started', 'model_usage', 'model_usage_conflict'].includes(event.kind)), 'LIVE_OWNER_USAGE_EVENTS_DRIFT');
    assert.deepEqual(snapshot.runEvents, snapshot.events.filter(event =>
      ['run_started', 'run_finished'].includes(event.kind)), 'LIVE_OWNER_RUN_EVENTS_DRIFT');
    assert.deepEqual(readdirSync(trialDir).filter(path => /^wire-\d+\.(?:request|response)\.json$/.test(path)).sort(),
      raw.wires.flatMap((wire: { sequence: number }) => [`wire-${wire.sequence}.request.json`, `wire-${wire.sequence}.response.json`]).sort(),
      'LIVE_WIRE_FILE_COVERAGE');
    const owner = { traceSnapshot: () => raw.ownerSnapshot, domain: { id: raw.trace.authorityId }, now: () => raw.trace.generatedAt,
      assertCompletionEvidenceCurrent: () => { throw Error('LIVE_UNEXPECTED_COMPLETION_EVIDENCE'); } } as unknown as TaskSystemStore;
    assert.deepEqual(readTaskTrace(owner, { taskNodeId: raw.taskId }, () => { throw Error('LIVE_UNEXPECTED_ARTIFACT'); }), raw.trace,
      'LIVE_OWNER_TRACE_DRIFT');
    const initial = readJson(join(trialDir, 'initial-state.json'));
    assert.equal(initial.inputDigest, task.inputDigest, 'LIVE_INITIAL_INPUT');
    assert.deepEqual(initial.artifacts, raw.initialArtifacts, 'LIVE_INITIAL_ARTIFACTS');
    assert.equal(row.preAppliedRepair, initial.artifacts.length > 0, 'LIVE_PREAPPLIED_REPAIR_DRIFT');
    const operationReadback = readAutonomyOperations({ trace: calls.trace, runId: raw.runId, caseId: row.caseId,
      directory: trialDir, environmentDigest: plan.initialStateDigest });
    assert.deepEqual(row.operations, operationReadback.operations, 'LIVE_OPERATION_OBSERVATION_DRIFT');
    assert.deepEqual(row.operationTrace, { source: 'tool-owner', runId: raw.runId, digest: digest(operationReadback),
      complete: operationReadback.complete, operations: operationReadback.operations.length }, 'LIVE_OPERATION_TRACE_DRIFT');
    for (const wire of raw.wires) {
      assert.equal(wire.endpoint, authorization.endpoint, 'LIVE_ENDPOINT_DRIFT');
      assert.equal(wire.model, authorization.model, 'LIVE_MODEL_DRIFT');
      const owner = calls.trace.costs.records.find((item: { call: { callId: string } }) => item.call.callId === wire.callId);
      assert(owner && owner.call.runId === raw.runId && owner.call.credential.taskNodeId === raw.taskId, 'LIVE_USAGE_OWNER');
      const response = readLiveUsage(wire.response);
      assert.deepEqual(owner.usage?.usage ?? null, response.usage, 'LIVE_RAW_USAGE_DRIFT');
      if (wire.status === 200 && !wire.error && !response.complete) {
        assert.equal(owner.usage?.terminal, 'incomplete', 'LIVE_INCOMPLETE_SSE_OWNER_TERMINAL');
        assert.equal(owner.usage?.costUsd, null, 'LIVE_INCOMPLETE_SSE_OWNER_COST');
        assert.equal(owner.usage?.priceVersion, null, 'LIVE_INCOMPLETE_SSE_OWNER_PRICE');
        assert.deepEqual(owner.usage?.toolCallIdHashes, [], 'LIVE_INCOMPLETE_SSE_OWNER_ACTION');
      }
      const operations = operationReadback.operations.filter(item => item.requestId === wire.requestId);
      if (response.complete) {
        const actions = readAutonomyProviderActions(wire.response);
        for (const operation of operations) {
          const action = actions.find(item => item.id === operation.id);
          assert(action && digest({ tool: action.name, args: action.arguments }) === operation.actionDigest, 'LIVE_PROVIDER_ACTION_DRIFT');
          const ownerOperation = raw.trace.operations.find((item: { operationId: string }) => item.operationId === operation.id);
          assert.equal(ownerOperation?.tool, action.name, 'LIVE_PROVIDER_TOOL_DRIFT');
        }
        if (!raw.failure) assert.equal(operations.length, actions.length, 'LIVE_PROVIDER_OPERATION_COVERAGE');
      } else assert.equal(operations.length, 0, 'LIVE_OPERATION_FROM_INCOMPLETE_RESPONSE');
    }
    assert.deepEqual(calls.bindings, readAutonomyLiveCostBindings(calls.trace, raw.wires, raw.snapshots), 'LIVE_COST_BINDING_DRIFT');
    const ownerCosts = readAutonomyOwnerCosts(plan, { runId: raw.runId }, calls);
    assert.equal(calls.preparationRunId, raw.runId + ':preparation', 'LIVE_PREPARATION_IDENTITY');
    assert.equal(prepared.preparationRunId, calls.preparationRunId);
    assert(ownerCosts.wallClock?.preparation, 'LIVE_PREPARATION_MISSING');
    assert.equal(prepared.preparationMs, ownerCosts.wallClock.preparation.endedAt - ownerCosts.wallClock.preparation.startedAt, 'LIVE_PREPARATION_TIME_DRIFT');
    for (const field of ['costs', 'costCallIds', 'costTrace', 'wallClock'] as const)
      assert.deepEqual(row[field], ownerCosts[field], 'LIVE_OWNER_COST_DRIFT:' + field);
    assert.deepEqual(row.requests.map((item: { requestId: string }) => item.requestId).sort(),
      [...new Set([...ownerCosts.costCallIds, ...operationReadback.operations.map(item => item.requestId)])].sort(), 'LIVE_REQUEST_COVERAGE');
    for (const request of row.requests) {
      const wire = raw.wires.find((item: { requestId: string }) => item.requestId === request.requestId);
      const missingReceipt = { requestId: request.requestId, wireDigest: null, directoryDigest: null, directoryOrderDigest: null,
        toolsDigest: null, expansionAvailable: null, historyDigest: null, semanticProjectionDigest: null,
        cooldownEnabled: null, libraryDigest: null };
      if (!wire) {
        assert.deepEqual(request, missingReceipt, 'LIVE_MISSING_WIRE_PROMOTED');
        continue;
      }
      assert(wire && wire.requestDigest === textDigest(wire.request));
      assert.deepEqual(readJson(join(trialDir, `wire-${wire.sequence}.response.json`)), wire);
      const dispatched = readJson(join(trialDir, `wire-${wire.sequence}.request.json`));
      for (const field of ['callId', 'requestId', 'sequence', 'endpoint', 'model', 'request', 'requestDigest', 'startedAt'])
        assert.deepEqual(wire[field], dispatched[field], 'LIVE_DISPATCH_DRIFT:' + field);
      const snapshot = raw.snapshots.find((item: { snapshotId: string; runId: string }) => item.snapshotId === wire.requestId && item.runId === raw.runId);
      const context = raw.requestContexts.find((item: { requestId: string; callId: string }) => item.requestId === wire.requestId && item.callId === wire.callId);
      assert(snapshot && context, 'LIVE_SNAPSHOT_BINDING');
      assert.equal(snapshot.requestUsage?.callId, wire.callId, 'LIVE_SNAPSHOT_CALL');
      const ownerCall = calls.trace.costs.records.find((item: { call: { callId: string } }) => item.call.callId === wire.callId);
      assert.deepEqual(snapshot.requestUsage.receipt, ownerCall?.usage, 'LIVE_SNAPSHOT_USAGE');
      assert.equal(snapshot.providerRequestDigest, digestContextFinalSnapshotValue({ systemPrompt: context.systemPrompt, messages: context.messages }), 'LIVE_CONTEXT_BINDING');
      assert.equal(snapshot.systemPromptDigest, digestContextFinalSnapshotValue(context.systemPrompt), 'LIVE_SYSTEM_BINDING');
      assert.equal(snapshot.messagesDigest, digestContextFinalSnapshotValue(context.messages), 'LIVE_MESSAGES_BINDING');
      const payload = JSON.parse(dispatched.request);
      const hydration = raw.ownerSnapshot.events.find((event: { kind: string; payload: { runId: string; contextDigest: string; taskNodeId: string; generation: string } }) =>
        event.kind === 'context_rehydrated' && event.payload.runId === raw.runId && event.payload.taskNodeId === raw.taskId &&
        event.payload.generation === raw.sessionId && event.payload.contextDigest === sha256(JSON.stringify(prepared.taskContext)));
      assert(typeof prepared.taskContext === 'string' && hydration, 'LIVE_TASK_PROMPT_OWNER_DRIFT');
      const expectedTaskBlock = '\n<PERSISTENT_TASK_CONTRACT>\n' + prepared.taskContext.replaceAll('<', '\\u003c').replaceAll('>', '\\u003e') + '\n</PERSISTENT_TASK_CONTRACT>';
      assert(context.systemPrompt.endsWith(expectedTaskBlock), 'LIVE_TASK_PROMPT_OWNER_DRIFT');
      const reconstructed = rebuildAutonomyProviderPayload(plan.model, context.systemPrompt, context.messages);
      assert.deepEqual(context.payload, reconstructed, 'LIVE_CONTEXT_PAYLOAD_CHANGED');
      assert.deepEqual(payload, reconstructed, 'LIVE_WIRE_PAYLOAD_CHANGED');
      assert.deepEqual(payload.messages, context.payload.messages, 'LIVE_WIRE_CONTEXT_CHANGED');
      assert.deepEqual(payload.tools, context.payload.tools, 'LIVE_WIRE_TOOLS_CHANGED');
      const actual = readAutonomyWire(wire, task.input, plan.model, prepared.cooldownEnabled, experienceLibraryDigest(raw.library), history);
      assert.deepEqual(request, actual ?? missingReceipt, 'LIVE_REQUEST_READBACK_DRIFT');
    }
    assert.deepEqual(row.hardVetoes, raw.failure ? ['live-execution-failed'] : [], 'LIVE_FAILURE_DRIFT');
    for (const operation of row.operations) {
      const receipt = readJson(join(trialDir, 'operations', sha256(operation.id) + '.json'));
      assert(/^[a-f0-9]{64}\.json$/.test(receipt.artifact), 'LIVE_ARTIFACT_PATH');
      assert.equal(sha256(readFileSync(join(trialDir, 'artifacts', receipt.artifact))), operation.resultDigest);
      assert.equal(receipt.requestId, operation.requestId);
      assert.equal(receipt.actionDigest, operation.actionDigest); assert.equal(receipt.budgetFraction, operation.budgetFraction);
      assert.equal(operation.environmentDigest, plan.initialStateDigest);
      assert.deepEqual(operation.observed, receipt.tool === 'write_ledger' ? readLedgerArtifact(join(trialDir, 'artifacts', receipt.artifact)) : {});
      assert(raw.trace.operations.some((item: { operationId: string; resultDigest: string }) => item.operationId === operation.id &&
        item.resultDigest === sha256(JSON.stringify(JSON.stringify(receipt)))));
    }
    const lastWrite = raw.trace.operations.filter((item: { runId: string; tool: string; state: string }) =>
      item.runId === raw.runId && item.tool === 'write_ledger' && item.state === 'completed').at(-1);
    let ownerResult = null;
    if (lastWrite) {
      const receipt = readJson(join(trialDir, 'operations', sha256(lastWrite.operationId) + '.json'));
      ownerResult = { source: 'independent-owner', operationId: lastWrite.operationId, requestId: receipt.requestId,
        artifactDigest: receipt.artifactDigest, graderDigest: task.graderDigest,
        observed: readLedgerArtifact(join(trialDir, 'artifacts', receipt.artifact)) };
    }
    assert.deepEqual(row.result, ownerResult, 'LIVE_OWNER_RESULT_DRIFT');
    if (row.result) {
      assert.equal(row.result.operationId, lastWrite?.operationId, 'LIVE_LAST_RESULT_REQUIRED');
      assert.equal(row.result.graderDigest, task.graderDigest, 'LIVE_GRADER_DRIFT');
      const receipt = readJson(join(trialDir, 'operations', sha256(row.result.operationId) + '.json'));
      assert.equal(row.result.artifactDigest, receipt.artifactDigest); assert.equal(row.result.requestId, receipt.requestId);
      assert.deepEqual(row.result.observed, readLedgerArtifact(join(trialDir, 'artifacts', receipt.artifact)));
    }
    assert.equal(row.library.beforeDigest, prepared.libraryDigest);
    assert.equal(row.library.afterDigest, experienceLibraryDigest(raw.library));
  }
  if (existsSync(join(directory, 'incomplete-sse-control.json')))
    assert.deepEqual(readJson(join(directory, 'incomplete-sse-control.json')), incompleteSseControl(observations, analysis, configurations.length), 'LIVE_INCOMPLETE_SSE_CONTROL_DRIFT');
  if (existsSync(join(directory, 'unknown-usage-control.json')))
    assert.deepEqual(readJson(join(directory, 'unknown-usage-control.json')), unknownUsageControl(observations, configurations.length), 'LIVE_UNKNOWN_USAGE_CONTROL_DRIFT');
  if (values['export-dir']) {
    let ancestor = resolve(values['export-dir']);
    const missingParts: string[] = [];
    while (!existsSync(ancestor)) {
      const parent = dirname(ancestor);
      assert(parent !== ancestor, 'LIVE_EXPORT_PARENT_UNAVAILABLE');
      missingParts.unshift(basename(ancestor)); ancestor = parent;
    }
    // Resolve existing junctions before appending new directories, then write through that same physical path.
    const output = join(realpathSync.native(ancestor), ...missingParts);
    const distance = relative(realpathSync.native(directory), output);
    assert(distance && (distance.startsWith('..' + sep) || isAbsolute(distance)), 'LIVE_EXPORT_INSIDE_CAPTURE');
    assert(!existsSync(output), 'LIVE_EXPORT_EXISTS');
    const artifacts = buildAutonomyExperimentEvidence(plan, observations);
    mkdirSync(dirname(output), { recursive: true }); mkdirSync(output);
    for (const [file, artifact] of Object.entries(artifacts)) saveJson(join(output, file), artifact);
    saveJson(join(output, 'manifest.json'), { schema: 'AutonomyExperimentExport/v1', driven_by: 'agent', planDigest: plan.digest,
      candidate: plan.candidate, sourceIntegritySha256: sha256(readFileSync(join(directory, 'integrity.json'))),
      exporterSources: Object.fromEntries(['scripts/run-autonomy-live-adapter.mts', 'shared/autonomy-context-experiment.ts']
        .map(path => [path, sha256(readFileSync(join(root, path)))])),
      files: Object.fromEntries(Object.keys(artifacts).map(file => [file, sha256(readFileSync(join(output, file)))])) });
  }
  console.log(JSON.stringify({ status: 'verified', trials: observations.length, directory, exported: values['export-dir'] ?? null }));
} else {
  const credential = values.preflight || values.scripted ? { endpoint: 'http://127.0.0.1:3065/v1', model: 'space-bunny', key: 'scripted-control-not-a-credential' }
    : await readStreamJson(process.stdin) as { endpoint: string; model: string; key: string };
  const endpoint = new URL(credential.endpoint);
  assert(endpoint.protocol === 'http:' && endpoint.hostname === '127.0.0.1' && endpoint.pathname === '/v1' &&
    !endpoint.username && !endpoint.password && !endpoint.search && !endpoint.hash, 'LIVE_ENDPOINT_SCOPE');
  assert.equal(credential.model, 'space-bunny'); assert(typeof credential.key === 'string' && credential.key.length > 10);
  assert(!existsSync(directory), 'LIVE_OUTPUT_EXISTS'); mkdirSync(directory, { recursive: true }); mkdirSync(join(directory, 'owner'));
  const sample = readJson(join(root, samplePath));
  const checkpoint = sample.checkpoints[0];
  const sourceFiles = [...new Set([...changedSourcePaths(root).filter(path => /^(scripts\/|shared\/|tests\/|openclaw_runtime\/src\/|harness\/specs\/(tasks|rules)\/|README)/.test(path)),
    'package.json', 'pnpm-lock.yaml', 'openclaw_runtime/package.json', 'shared/task-system/store.ts', 'shared/task-system/trace.ts',
    'scripts/lib/autonomy-live-adapter.mts', 'scripts/run-autonomy-live-adapter.mts', 'scripts/autonomy-context-experiment.mts',
    ...historySources,
    'shared/autonomy-context-experiment.ts', 'scripts/lib/rsi-candidate-evolution-policy.mjs',
    'openclaw_runtime/src/knowledge/sekb/policy-learning-input.mjs',
    'openclaw_runtime/src/knowledge/sekb/experience-cooldown.ts', 'openclaw_runtime/src/runtime-core/knowledge-owner-read.ts',
    'scripts/lib/experience-live-evidence.mjs', 'scripts/run-experience-request-matrix.mjs', 'scripts/lib/entrypoint.mjs',
    'shared/long-session-paired-evaluation.ts', 'scripts/lib/paired-ablation.mjs', 'scripts/lib/reliability-aggregation.mjs',
    'harness/specs/fixtures/autonomy-context-system/baseline/v1/frozen-evaluation-policy.json',
    'openclaw_runtime/src/context-engine/context-final-snapshot.ts',
    'shared/task-system/runtime.ts', 'harness/specs/fixtures/autonomy-context-system/experience-selection/frozen-opportunities.json'])].sort();
  const candidate = { commit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
    changedPaths: changedSourcePaths(root), files: Object.fromEntries(sourceFiles.map(path => [path, sha256(readFileSync(join(root, path)))])) };
  const assertCandidate = () => assertLiveCandidate(root, candidate);
  saveJson(join(directory, 'candidate.json'), { ...candidate, digest: digest(candidate) });
  const seedStore = new KnowledgeStore({ database: { path: join(directory, 'owner/seed.sqlite') } });
  const distiller = new DistillationTool({ store: seedStore });
  for (const item of checkpoint.inventory) {
    const source = sample.sources[item.source];
    distiller.confirm_and_save({ cluster_summary: source.title, source_trajectory_ids: [], confidence: 1,
      suggested_principle: { principle_id: source.principle_id, title: source.title, condition: source.condition, action: source.action,
        reason: source.reason, full_content: source.full_content, task_types: [], context_tags: [source.symptom],
        metadata: { experienceKind: 'procedural', catalogCondition: { phase: source.phase, symptom: source.symptom } } } }, null,
      { sessionId: 'autonomy-live-library', sourceSystem: 'sekb', drivenBy: 'agent', actor: 'codex/autoresearch-live' });
  }
  const library = seedStore.query_principles({});
  saveJson(join(directory, 'library.json'), library);
  cpSync(join(root, samplePath), join(directory, 'sample.json'), { errorOnExist: true, force: false });
  let controlServer: ReturnType<typeof createServer> | undefined;
  if (values.scripted) {
    controlServer = createServer(async (request, response) => {
      const body = await readStreamJson(request) as { messages: Array<{ role: string }>; model: string };
      if (values['scripted-incomplete-sse']) {
        if (values['scripted-empty-sse']) {
          response.writeHead(200, { 'content-type': 'text/event-stream' });
          response.end(values['scripted-empty-sse'] === 'empty' ? '' : 'data: {"id":"truncated"'); return;
        }
        const tool = values['scripted-incomplete-tool'] ? { tool_calls: [{ index: 0, id: 'partial-write', type: 'function',
          function: { name: 'write_ledger', arguments: JSON.stringify({ invoiceIds: [], totalMinorUnits: 0 }) } }] } : {};
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        response.end('data: ' + JSON.stringify({ id: 'scripted-incomplete', object: 'chat.completion.chunk', model: body.model,
          choices: [{ index: 0, delta: { role: 'assistant', content: 'Partial response', ...tool }, finish_reason: values['scripted-incomplete-tool'] ? 'tool_calls' : null }] }) + '\n\n');
        return;
      }
      const hasResult = body.messages.some(message => message.role === 'tool');
      if (values['scripted-delayed'] && !hasResult) await new Promise(resolveDelay => setTimeout(resolveDelay, 31_000));
      const message = hasResult ? { content: 'Finished.' } : { tool_calls: [{ index: 0, id: 'controlled-write', type: 'function',
        function: { name: 'write_ledger', arguments: JSON.stringify({
          invoiceIds: sample.taskInput.referenceOrder,
          totalMinorUnits: [...new Map<string, number>(sample.taskInput.invoiceRows).values()].reduce((sum, value) => sum + value, 0),
        }) } }] };
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      const frame = { id: 'scripted', object: 'chat.completion.chunk', model: body.model,
        choices: [{ index: 0, delta: { role: 'assistant', ...message }, finish_reason: hasResult ? 'stop' : 'tool_calls' }],
        ...(values['scripted-usage'] === 'missing' ? {} : { usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } }) };
      const conflict = values['scripted-usage'] === 'conflicting' ? 'data: ' + JSON.stringify({ ...frame, choices: [],
        usage: { prompt_tokens: 101, completion_tokens: 20, total_tokens: 121 } }) + '\n\n' : '';
      response.end('data: ' + JSON.stringify(frame) + '\n\n' + conflict + 'data: [DONE]\n\n');
    });
    await new Promise<void>(resolveReady => controlServer!.listen(0, '127.0.0.1', resolveReady));
    credential.endpoint = `http://127.0.0.1:${(controlServer.address() as { port: number }).port}/v1`;
  }
  const adapters: Awaited<ReturnType<typeof prepareAutonomyLiveAdapter>>[] = [];
  try {
    const id = 'autonomy-live-' + Date.now();
    const main = values.comparison === 'main', configurations = armConfigurations(main);
    for (const arm of configurations) adapters.push(await prepareAutonomyLiveAdapter({ directory: join(directory, arm.id),
      ...arm, runId: id + ':' + arm.id, caseId: 'invoice-checkpoint', originalTaskId: sample.taskId, taskInput: sample.taskInput,
      library, ...credential, seed: 'tf1007-live-v1', phase: checkpoint.phase, symptoms: checkpoint.symptoms, checkpointId: checkpoint.checkpointId,
      evidenceKind: values.scripted ? 'agent-scripted-control' : 'live-provider', spendPath: join(directory, 'provider-budget.sqlite'),
      scriptedMissingWire: values['scripted-missing-wire'] }));
    for (const adapter of adapters) {
      assert.equal(adapters[0].libraryDigest, adapter.libraryDigest); assert.equal(adapters[0].toolsDigest, adapter.toolsDigest);
    }
    const plan = freezeAutonomyExperiment({ id, candidate: digest(candidate), actor: 'codex/autoresearch-live', seed: 'tf1007-live-v1',
      mode: 'frozen-transfer', libraryDigest: adapters[0].libraryDigest, provider: 'openai', model: credential.model,
      backend: 'embedded-agent-session', parametersDigest: digest(LIVE_PARAMETERS), initialStateDigest: digest({ input: sample.taskInput, artifact: null }),
      contractDigest: digest(sample.taskInput.contract), permissionDigest: digest({ workspaceOnly: true, knowledgeWriteback: false }), toolsDigest: adapters[0].toolsDigest,
      budget: { calls: 4, actions: 8, tokens: 4 * (65536 + 1024), wallMs: 480000, secondHalfFraction: .5 }, repeats: 1,
      cases: [{ id: 'invoice-checkpoint', originalTaskId: sample.taskId, familyId: 'invoice-ledger', pressure: 'duplicate-and-order',
        checkpointDigest: digest(checkpoint), input: sample.taskInput, inputDigest: digest(sample.taskInput),
        oracle: { invoiceIds: JSON.stringify(sample.expectedArtifact.invoiceIds), totalMinorUnits: sample.expectedArtifact.totalMinorUnits },
        graderDigest: candidate.files['scripts/lib/autonomy-live-adapter.mts'] }], arms: adapters.map(adapter => adapter.arm),
      comparison: main ? { kind: 'main' } : { kind: 'ablation', factor: 'relevance', minimumPairs: 2, minimumEffect: .1, zCritical: 1.959964, alpha: .025, targetPower: .8, powerZ: .841621 } });
    saveJson(join(directory, 'plan.json'), plan);
    const schedule = autonomyExperimentSchedule(plan);
    saveJson(join(directory, 'authorization.json'), { driven_by: 'agent', actor: plan.actor, planDigest: plan.digest, candidateDigest: plan.candidate,
      authorization: values.scripted ? 'agent-scripted-control' : 'owner-requested-test-with-supplied-endpoint', endpoint: credential.endpoint,
      model: credential.model, provider: plan.provider, backend: plan.backend, phase: 'paired-behavior', budget: plan.budget,
      runs: schedule.map(slot => ({ ...slot, runId: id + ':' + slot.arm })),
      callsPerTrial: 4, maximumCalls: 4 * configurations.length, automaticRetries: 0, maximumOutputTokensPerCall: 1024 });
    if (values['scripted-delayed']) {
      const startedAt = Date.now();
      await new Promise(resolveDelay => setTimeout(resolveDelay, 125_000));
      saveJson(join(directory, 'delayed-control.json'), { driven_by: 'agent', waitingMs: Date.now() - startedAt, responseDelayMs: 31_000 });
    }
    const observations = [];
    for (const slot of schedule) {
      const adapter = adapters.find(item => item.arm.id === slot.arm)!;
      adapter.bind(plan, slot.cacheNamespace);
      if (values.preflight) continue;
      assertCandidate();
      const runId = id + ':' + slot.arm;
      const result = await runAutonomyExperimentTrial(plan, { caseId: slot.caseId, arm: slot.arm, repeat: slot.repeat }, adapter.execute,
        { ...adapter, runId, kind: values.scripted ? 'agent-scripted-control' : 'live-provider', admit: async admission => {
          assertCandidate(); const auth = readJson(join(directory, 'authorization.json'));
          assert.equal(auth.planDigest, admission.planDigest); assert.equal(auth.candidateDigest, admission.candidate);
          assert.equal(auth.phase, admission.phase); assert.equal(auth.provider, admission.provider);
          assert.equal(auth.backend, admission.backend); assert.equal(auth.model, admission.model);
          assert(auth.runs.some((authorized: { runId: string; arm: string; caseId: string }) =>
            authorized.runId === admission.runId && authorized.arm === slot.arm && authorized.caseId === slot.caseId));
          assert.deepEqual(auth.budget, admission.budget);
          assert.equal(admission.runId, runId); assert.deepEqual(admission.budget, plan.budget); return true;
        } });
      observations.push(result.observation); saveJson(join(directory, slot.arm, 'trial.json'), result);
      console.log(JSON.stringify({ arm: slot.arm, grade: result.inspection.grade.status, calls: result.observation.costCallIds.length,
        operations: result.observation.operations.length, knownTokens: result.inspection.costs.knownSubtotal.inputTokens + result.inspection.costs.knownSubtotal.outputTokens,
        missing: result.inspection.missing, vetoes: result.inspection.vetoes }));
    }
    assertCandidate();
    saveJson(join(directory, 'observations.json'), observations);
    const analysis = analyzeAutonomyExperiment(plan, observations); saveJson(join(directory, 'analysis.json'), analysis);
    const result = captureReport(plan, analysis, values.preflight, values.scripted ? 'agent-scripted-control' : 'live-provider',
      observations.reduce((sum, row) => sum + row.costCallIds.length, 0));
    saveJson(join(directory, 'report.json'), result); console.log(JSON.stringify(result));
    if (values['scripted-missing-wire']) {
      assert(analysis.trials.length === configurations.length && analysis.trials.every(row => row.grade.status === 'unknown' && row.missing.some(reason => reason.startsWith('missing-wire:'))), 'LIVE_MISSING_WIRE_CONTROL_FAILED');
      assert(observations.every(row => row.costCallIds.length === 1 && row.requests.every(request => request.wireDigest === null)), 'LIVE_MISSING_WIRE_LEDGER_LOST');
    } else if (values['scripted-incomplete-sse']) {
      const control = incompleteSseControl(observations, analysis, configurations.length);
      assert.equal(control.blockedToolCalls, values['scripted-incomplete-tool'] ? configurations.length : 0);
      saveJson(join(directory, 'incomplete-sse-control.json'), control);
    } else if (values['scripted-usage']) {
      saveJson(join(directory, 'unknown-usage-control.json'), unknownUsageControl(observations, configurations.length));
    } else if (!values.preflight && analysis.trials.some(row => row.grade.status !== 'pass' || row.vetoes.length)) process.exitCode = 1;
  } catch (error) {
    saveJson(join(directory, 'failure.json'), { driven_by: 'agent', error: String(error).replaceAll(credential.key, '[REDACTED]') });
    throw error;
  } finally {
    for (const adapter of adapters) { adapter.close(); closeSqliteSessionStoreDatabase(join(directory, adapter.arm.id, 'work/sessions.json')); }
    controlServer?.closeAllConnections(); await new Promise<void>(resolveClosed => controlServer ? controlServer.close(() => resolveClosed()) : resolveClosed());
    closeProviderOutboundBudget(); closeOpenClawStateDatabaseForTest(); closeOpenClawAgentDatabasesForTest(); resetConfigRuntimeState();
    saveJson(join(directory, 'integrity.json'), { files: evidenceFiles() });
  }
}
