import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { freezeAutonomyExperiment, analyzeAutonomyExperiment, runAutonomyExperimentTrial,
  type AutonomyExperimentPlan, type AutonomyTrialObservation } from '../shared/autonomy-context-experiment.js';
import { KnowledgeStore } from '../openclaw_runtime/src/knowledge/sekb/knowledge-store.js';
import { closeOpenClawStateDatabase } from '../openclaw_runtime/src/state/openclaw-state-db.js';

const { values } = parseArgs({ options: { mode: { type: 'string' }, input: { type: 'string' },
  plan: { type: 'string' }, output: { type: 'string' }, executor: { type: 'string' }, db: { type: 'string' }, capture: { type: 'string' },
  'run-id': { type: 'string' }, 'evidence-kind': { type: 'string' } } });
if (!values.input || !values.output || !['freeze', 'analyze', 'run'].includes(values.mode ?? ''))
  throw Error('Use --mode freeze|analyze|run --input <json> --output <json>; analyze/run also require --plan.');
const input = JSON.parse(readFileSync(resolve(values.input), 'utf8'));
const result = values.mode === 'freeze' ? freezeAutonomyExperiment(input) : await (async () => {
  if (!values.plan) throw Error('Analysis and execution require --plan');
  const plan = JSON.parse(readFileSync(resolve(values.plan), 'utf8'));
  if (values.mode === 'analyze') {
    assert(values.capture, 'EXPERIMENT_VERIFIED_CAPTURE_REQUIRED: analyze requires --capture <original owner capture>');
    const directory = resolve(values.capture), root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
    let originalPlan: AutonomyExperimentPlan | undefined, observations: AutonomyTrialObservation[] | undefined;
    if (existsSync(join(directory, 'plan.json'))) {
      execFileSync(process.execPath, ['--max-old-space-size=512', '--import', './node_modules/tsx/dist/loader.mjs',
        '../scripts/run-autonomy-live-adapter.mts', '--verify', directory], {
        cwd: join(root, 'openclaw_runtime'), env: { ...process.env, TEMP: 'D:/tmp', TMP: 'D:/tmp' },
        encoding: 'utf8', windowsHide: true, timeout: 120000, maxBuffer: 4 * 1024 * 1024,
      });
      originalPlan = JSON.parse(readFileSync(join(directory, 'plan.json'), 'utf8'));
      observations = JSON.parse(readFileSync(join(directory, 'observations.json'), 'utf8'));
    } else {
      const { verifyExperimentControls } = await import('./capture-autonomy-experiment-controls.mjs');
      assert.equal((await verifyExperimentControls(directory)).status, 'verified', 'EXPERIMENT_CAPTURE_INCOMPLETE');
      const plans = JSON.parse(readFileSync(join(directory, 'plans.json'), 'utf8')) as AutonomyExperimentPlan[];
      originalPlan = plans.find(item => item.digest === plan.digest);
      const reports = JSON.parse(readFileSync(join(directory, 'paired-task-results.json'), 'utf8'));
      observations = reports.modes[plan.mode]?.plans.find((item: { id: string }) => item.id === plan.id)?.observations;
    }
    assert(originalPlan && observations, 'EXPERIMENT_CAPTURE_PLAN_MISSING');
    assert.deepEqual(plan, originalPlan, 'EXPERIMENT_CAPTURE_PLAN_MISMATCH');
    assert.deepEqual(input, observations, 'EXPERIMENT_CAPTURE_OBSERVATIONS_MISMATCH');
    return analyzeAutonomyExperiment(plan, input);
  }
  if (!values.executor || !values.db || !values['run-id'] ||
    !['live-provider', 'agent-scripted-control'].includes(values['evidence-kind'] ?? ''))
    throw Error('Execution requires --executor <local module> --db --run-id --evidence-kind live-provider|agent-scripted-control.');
  const executor = await import(pathToFileURL(resolve(values.executor)).href);
  if (['execute', 'readIndependentResult', 'readRequestReceipt', 'readLibraryState', 'readTaskTrace', 'readOperations'].some(name => typeof executor[name] !== 'function'))
    throw Error('Executor must export execute, readIndependentResult, readRequestReceipt, readLibraryState, readTaskTrace and readOperations. Live calls also require admit.');
  const store = new KnowledgeStore({ database: { path: resolve(values.db) } });
  try {
    return await runAutonomyExperimentTrial(plan, input, executor.execute, { store, runId: values['run-id'],
      kind: values['evidence-kind'] as 'live-provider' | 'agent-scripted-control',
      admit: executor.admit, readIndependentResult: executor.readIndependentResult,
      readRequestReceipt: executor.readRequestReceipt, readLibraryState: executor.readLibraryState, readTaskTrace: executor.readTaskTrace,
      readOperations: executor.readOperations });
  } finally { closeOpenClawStateDatabase(); }
})();
mkdirSync(dirname(resolve(values.output)), { recursive: true });
writeFileSync(resolve(values.output), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ mode: values.mode, output: resolve(values.output) }));
