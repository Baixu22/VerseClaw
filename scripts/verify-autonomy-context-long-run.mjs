import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { DatabaseSync } from 'node:sqlite';

const repository = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { values } = parseArgs({ options: { cycles: { type: 'string' }, 'output-dir': { type: 'string' },
  'timeout-seconds': { type: 'string', default: '900' } } });
const cycles = Number(values.cycles), timeout = Number(values['timeout-seconds']);
assert(Number.isSafeInteger(cycles) && cycles >= 2, '--cycles must freeze at least two iterations');
assert(Number.isSafeInteger(timeout) && timeout > 0 && timeout <= 86400, 'bounded per-process timeout required');
assert(values['output-dir'], '--output-dir must name a new evidence directory');
const output = resolve(values['output-dir']);
if (process.platform === 'win32') assert(/^d:/i.test(output), 'long-run output must use D:');
assert(!existsSync(output), 'preserve existing evidence; choose a new output directory');
const git = args => execFileSync('git', args, { cwd: repository, windowsHide: true, maxBuffer: 128 * 1024 * 1024 });
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const inside = relative(repository, output);
if (inside && !inside.startsWith(`..${sep}`) && !isAbsolute(inside))
  git(['check-ignore', '--', inside + '/plan.json']);
function source() {
  const sourceRoots = ['shared/task-system', 'shared/types', 'openclaw_runtime/src/agents', 'openclaw_runtime/src/context-engine',
    'openclaw_runtime/src/state', 'openclaw_runtime/src/config', 'openclaw_runtime/src/infra',
    'scripts/verify-autonomy-context-long-run.mjs', 'tests/fixtures/autonomy-context-c14-worker.mts',
    'package.json', 'pnpm-lock.yaml', 'openclaw_runtime/package.json', 'openclaw_runtime/pnpm-lock.yaml'];
  const paths = [...new Set([...git(['ls-files', '-z', '--', ...sourceRoots]).toString('utf8').split('\0'),
    ...git(['diff', 'HEAD', '--name-only', '-z']).toString('utf8').split('\0'),
    ...git(['ls-files', '--others', '--exclude-standard', '-z']).toString('utf8').split('\0')].filter(Boolean))].sort();
  const files = Object.fromEntries(paths.map(path => [path, existsSync(join(repository, path)) ? hash(readFileSync(join(repository, path))) : null]));
  const base = git(['rev-parse', 'HEAD']).toString('utf8').trim();
  return { base, files, digest: hash(JSON.stringify({ base, files })) };
}
const frozen = source();
mkdirSync(output, { recursive: true });
const plan = { schema: 'AutonomyLongRunControlPlan/v1', candidate: frozen.digest, source: frozen, cycles,
  driven_by: 'agent', actor: 'c14-control-driver', evidenceKind: 'agent-scripted-lifecycle-control',
  stages: ['prepare', 'resume', 'crash', 'recover'], timeoutSeconds: timeout,
  lifecycleGates: ['revision', 'pause-resume', 'handoff', 'fork-read-only', 'material-revocation', 'backend-policy-switch',
    'process-restart', 'unknown-effect', 'delegation-return-barrier', 'cancel-pending', 'artifact-preservation'],
};
const planBytes = JSON.stringify(plan, null, 2), planDigest = hash(planBytes);
writeFileSync(join(output, 'plan.json'), planBytes, { flag: 'wx' });
const stages = [];
const freezeCheck = () => {
  assert.equal(source().digest, frozen.digest, 'candidate changed during long-run controls');
  assert.equal(hash(readFileSync(join(output, 'plan.json'))), planDigest, 'frozen long-run plan changed');
};
async function stage(name) {
  freezeCheck();
  const command = ['--import', './openclaw_runtime/node_modules/tsx/dist/loader.mjs',
    join(repository, 'tests/fixtures/autonomy-context-c14-worker.mts')];
  const outPath = join(output, `${name}.stdout.log`), errPath = join(output, `${name}.stderr.log`);
  const stdout = openSync(outPath, 'wx'), stderr = openSync(errPath, 'wx');
  const startedAt = new Date().toISOString();
  let timedOut = false;
  try {
    const child = spawn(process.execPath, command, { cwd: repository, windowsHide: true, stdio: ['ignore', stdout, stderr],
      env: { ...process.env, TEMP: output, TMP: output, TMPDIR: output, C14_ROOT: output, C14_STAGE: name,
        TSX_TSCONFIG_PATH: join(repository, 'openclaw_runtime/tsconfig.json'),
        OPENCLAW_STATE_DIR: join(output, 'state'), CLAWX_EXECUTION_STATE_PATH: join(output, 'execution.sqlite'),
        CLAWX_WORKSPACE_OWNER_PATH: join(output, 'workspace-owner.json') } });
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeout * 1000);
    let ended;
    try { ended = await new Promise((accept, reject) => { child.once('error', reject); child.once('exit', (code, signal) => accept({ code, signal })); }); }
    finally { clearTimeout(timer); }
    const receipt = { stage: name, command: [process.execPath, ...command], processId: child.pid, startedAt,
      endedAt: new Date().toISOString(), exitCode: ended.code, signal: ended.signal, timedOut,
      expectedExitCode: name === 'crash' ? 17 : 0, candidate: frozen.digest,
      stdoutSha256: hash(readFileSync(outPath)), stderrSha256: hash(readFileSync(errPath)) };
    stages.push(receipt);
    writeFileSync(join(output, 'processes.json'), JSON.stringify(stages, null, 2));
    freezeCheck();
    assert(!timedOut && ended.code === receipt.expectedExitCode, `${name} failed; inspect ${output}`);
  } finally { closeSync(stdout); closeSync(stderr); }
}
writeFileSync(join(output, 'workspace-owner.json'), JSON.stringify({ systemControl: { paused: false } }), { flag: 'wx' });
try {
  for (const name of plan.stages) await stage(name);
  const reports = ['prepare', 'resume', 'recover'].map(name => JSON.parse(readFileSync(join(output, `${name}.json`), 'utf8')));
  const crash = JSON.parse(readFileSync(join(output, 'crash-boundary.json'), 'utf8'));
  const orderedReports = [reports[0], reports[1], crash, reports[2]];
  for (let index = 0; index < orderedReports.length; index++) {
    assert.equal(orderedReports[index].processId, stages[index].processId, 'original process identity required');
    if (index) assert(orderedReports[index].processStartedAt > orderedReports[index - 1].processStartedAt);
  }
  for (const report of reports) assert.equal(report.candidate, frozen.digest);
  assert.equal(reports[1].completedCycles, cycles);
  assert.equal(reports[0].checks.length + reports[1].checks.length, cycles);
  const last = reports.at(-1);
  const db = new DatabaseSync(last.database, { readOnly: true });
  let sqlite;
  try {
    sqlite = { contract: db.prepare('SELECT state,revision,json FROM task_contracts WHERE id=?').get(last.task.contract.taskNodeId),
      checkpoint: db.prepare('SELECT json FROM task_checkpoints WHERE task_id=?').get(last.task.contract.taskNodeId),
      operations: db.prepare('SELECT id,state FROM task_operations WHERE task_id=?').all(last.task.contract.taskNodeId),
      eventCount: db.prepare('SELECT COUNT(*) AS count FROM task_events WHERE task_id=?').get(last.task.contract.taskNodeId).count };
  } finally { db.close(); }
  assert.equal(sqlite.contract.state, 'cancelling');
  assert(sqlite.operations.some(item => item.id === 'interrupted-write' && item.state === 'unknown'));
  const retained = JSON.parse(readFileSync(join(output, 'progress.json'), 'utf8'));
  assert.deepEqual(JSON.parse(sqlite.checkpoint.json), retained.checkpoint);
  const evidence = { schema: 'AutonomyLongRunControls/v1', candidate: frozen.digest, driven_by: 'agent', actor: 'c14-control-driver',
    evidenceKind: plan.evidenceKind, status: 'controls-passed', cycles, planDigest, stages, sqlite,
    resourceObservations: reports.map(report => ({ stage: report.stage, maxRssKiB: report.maxRssKiB, databaseBytes: report.databaseBytes })),
    retainedFiles: Object.fromEntries([join(output, 'workspace/original.txt'), join(output, 'workspace/interrupted.txt'),
      join(retained.dirty.root, 'uncommitted.txt')].map(path => [relative(output, path), hash(readFileSync(path))])),
    artifacts: Object.fromEntries(readdirSync(output).filter(name => /\.(json|log)$/.test(name)).map(name => [name, hash(readFileSync(join(output, name)))])),
    adoption: 'hold', benefitEvidence: 'not-executed',
    coverage: { backend: 'policy-resolution-control', reclamation: 'inprocess-dirty-content-refusal',
      interruption: 'explicit-child-process-exit', experienceRevocation: 'pending-existing-SEKB-controls' },
    pending: ['C13 frozen live task evidence and full costs', 'Electron and complete static gates', 'independent ccs-ai/gpt-6.1-sol acceptance'],
  };
  writeFileSync(join(output, 'long-run-report.json'), JSON.stringify(evidence, null, 2), { flag: 'wx' });
  console.log(JSON.stringify({ output, status: evidence.status, adoption: evidence.adoption }));
} catch (error) {
  writeFileSync(join(output, 'first-failure.json'), JSON.stringify({ candidate: frozen.digest, driven_by: 'agent',
    actor: 'c14-control-driver', status: 'failed', error: String(error), stages }, null, 2), { flag: 'wx' });
  throw error;
}
