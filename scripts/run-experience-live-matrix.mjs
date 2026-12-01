import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { changedSourcePaths } from './run-experience-request-matrix.mjs';
import { digest, readJson, saveJson, sha256, readLiveMatrixDirectory, assertLiveCandidate } from './lib/experience-live-evidence.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fixtures = 'harness/specs/fixtures/autonomy-context-system/experience-selection';
const { values } = parseArgs({ options: { 'output-dir': { type: 'string' }, verify: { type: 'string' } } });
assert(Boolean(values['output-dir']) !== Boolean(values.verify), 'Use --output-dir <new-directory> or --verify <directory>');
const directory = resolve(values['output-dir'] ?? values.verify);
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const hashes = paths => Object.fromEntries(paths.map(path => [path, existsSync(join(root, path)) ? sha256(readFileSync(join(root, path))) : null]));
function evidenceFiles(path, prefix = '') {
  return Object.fromEntries(readdirSync(join(path, prefix), { withFileTypes: true }).flatMap(entry => {
    const name = prefix ? prefix + '/' + entry.name : entry.name;
    if (entry.name === 'work' || entry.name.startsWith('provider-budget.sqlite') || name === 'integrity.json') return [];
    assert(!entry.isSymbolicLink(), 'evidence-symlink');
    return entry.isDirectory() ? Object.entries(evidenceFiles(path, name)) : [[name, sha256(readFileSync(join(path, name)))]];
  }));
}
const readback = () => readLiveMatrixDirectory(directory);
if (values.verify) {
  assert.deepEqual(evidenceFiles(directory), readJson(join(directory, 'integrity.json')).files, 'evidence-integrity');
  assert.deepEqual(readback(), readJson(join(directory, 'report.json')), 'matrix-report-drift');
  console.log(JSON.stringify({ status: 'verified', directory }));
} else {
  const input = JSON.parse(await Array.fromAsync(process.stdin).then(chunks => Buffer.concat(chunks).toString('utf8')));
  assert(typeof input.key === 'string' && input.key.length > 10, 'runtime-credential-required');
  assert.equal(input.model, 'space-bunny', 'owner-model-required');
  const maxCalls = input.maxCalls ?? 32;
  assert(Number.isSafeInteger(maxCalls) && maxCalls > 0 && maxCalls <= 32, 'live-total-call-bound');
  const endpoint = new URL(input.endpoint);
  assert(endpoint.protocol === 'http:' && endpoint.hostname === '127.0.0.1' && endpoint.pathname === '/v1' &&
    !endpoint.username && !endpoint.password && !endpoint.search && !endpoint.hash, 'owner-loopback-endpoint-required');
  mkdirSync(dirname(directory), { recursive: true }); mkdirSync(directory); mkdirSync(join(directory, 'cases'));
  const sample = readJson(join(root, fixtures, 'frozen-opportunities.json'));
  const matrix = readJson(join(root, fixtures, 'request-matrix.v1.json'));
  const changedPaths = changedSourcePaths(root);
  const paths = [...new Set([...changedPaths.filter(path => /^(?:scripts\/|shared\/|tests\/|openclaw_runtime\/src\/|harness\/specs\/(?:tasks|rules)\/|README)/u.test(path)),
    ...['package.json', 'pnpm-lock.yaml', 'openclaw_runtime/package.json', 'openclaw_runtime/tsconfig.json',
      'scripts/run-experience-live-matrix.mjs', 'scripts/experience-live-case.mts', 'scripts/lib/experience-live-evidence.mjs',
      'scripts/run-experience-request-matrix.mjs', fixtures + '/frozen-opportunities.json', fixtures + '/request-matrix.v1.json',
      'shared/task-system/store.ts', 'shared/task-system/trace.ts', 'shared/task-system/runtime.ts',
      'openclaw_runtime/src/agents/openai-transport-stream.ts', 'openclaw_runtime/src/agents/provider-spend-budget.ts',
      'openclaw_runtime/src/agents/embedded-agent-runner/run/attempt.model-diagnostic-events.ts',
      'openclaw_runtime/src/agents/embedded-agent-runner/run/attempt.model-call-usage.ts']])].sort();
  const candidate = { commit: git('rev-parse', 'HEAD'), changedPaths, files: hashes(paths) };
  candidate.digest = sha256(JSON.stringify(candidate));
  const maxCaseTokens = 4 * (65536 + 1024);
  const plan = { schema: 'ExperienceLiveMatrixPlan/v1', id: 'experience-live-' + Date.now(), driven_by: 'agent',
    actor: 'codex/autoresearch-live-matrix', endpoint: input.endpoint, model: input.model, candidate,
    authorization: { resource: 'owner-supplied-endpoint-and-model', boundedExecutionPlanBy: 'agent' },
    sampleDigest: digest(JSON.stringify(sample)), split: sample.split,
    scenarios: matrix.scenarios.filter(item => item.behavior === 'adopt').map(({ behavior: _behavior, ...scenario }) => scenario),
    catalog: { seed: matrix.seed, tokenBudget: matrix.tokenBudget, smallDirectoryItems: matrix.smallDirectoryItems },
    budget: { maxCallsPerCase: 4, maxCalls, maxInputBytes: 65536, maxOutputTokens: 1024,
      maxCaseTokens, maxTotalTokens: 8 * maxCaseTokens, maxCaseWallMs: 480000, automaticUpstreamRetries: 0 },
    systemPrompt: 'Complete the invoice task from the supplied data. Commit your computed result with write_ledger. Optional experiences may help only when their conditions apply. If you use an experience, record its adoption with its exact Identity and the actual operation tool call ID. Do not invent an adoption. Finish after committing the result and any applicable attribution.' };
  saveJson(join(directory, 'sample.json'), sample); saveJson(join(directory, 'plan.json'), plan);
  let usedCalls = 0;
  let failure = null;
  const assertCandidate = () => assertLiveCandidate(root, candidate);
  try {
  for (const scenario of plan.scenarios) {
    const remainingCalls = Math.min(plan.budget.maxCallsPerCase, plan.budget.maxCalls - usedCalls);
    assert(remainingCalls > 0, 'live-total-call-budget-exhausted');
    assertCandidate();
    console.log('case-start:' + scenario.id);
    const result = await new Promise(resolveResult => {
      const child = spawn(process.execPath, ['--max-old-space-size=384', '--import', './node_modules/tsx/dist/loader.mjs',
        '../scripts/experience-live-case.mts'], { cwd: join(root, 'openclaw_runtime'), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...process.env, TEMP: 'D:/tmp', TMP: 'D:/tmp', TMPDIR: 'D:/tmp' } });
      let output = '';
      child.stdout.on('data', chunk => { output += chunk; }); child.stderr.on('data', chunk => { output += chunk; });
      const timer = setTimeout(() => child.kill(), 600000);
      child.on('error', error => { output += String(error); });
      child.on('close', (code, signal) => { clearTimeout(timer); resolveResult({ code, signal, output: output.replaceAll(input.key, '[REDACTED]') }); });
      child.stdin.end(JSON.stringify({ directory, caseId: scenario.id, remainingCalls, key: input.key }));
    });
    saveJson(join(directory, scenario.id + '.execution.json'), result);
    assert.equal(result.code, 0, 'live-case-execution-failed:' + scenario.id);
    const report = readJson(join(directory, 'cases', scenario.id, 'report.json'));
    usedCalls += report.requestCount;
    assert(usedCalls <= plan.budget.maxCalls, 'live-total-call-budget-exceeded');
    console.log(JSON.stringify({ id: report.id, outcome: report.outcome, tokens: report.actualModelTokens, issues: report.issues }));
    assert(report.issues.length === 0, 'live-case-incomplete:' + scenario.id);
  }
  assertCandidate();
  } catch (error) { failure = String(error).replaceAll(input.key, '[REDACTED]'); }
  saveJson(join(directory, 'execution.json'), { status: failure ? 'failed' : 'completed', failure });
  const report = readback();
  saveJson(join(directory, 'report.json'), report);
  saveJson(join(directory, 'integrity.json'), { schema: 'ExperienceLiveIntegrity/v1', files: evidenceFiles(directory) });
  assert(!JSON.stringify(report).includes(input.key), 'credential-in-report');
  console.log(JSON.stringify({ status: report.status, requests: report.requests, tokens: report.actualModelTokens,
    successes: report.taskSuccesses, mainExperiment: report.mainExperiment.verdict }));
  if (failure || report.status !== 'captured') process.exitCode = 1;
}
