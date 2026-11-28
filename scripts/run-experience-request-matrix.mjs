import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { isMainEntrypoint } from './lib/entrypoint.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fixtureRoot = 'harness/specs/fixtures/autonomy-context-system/experience-selection';
const matrixPath = fixtureRoot + '/request-matrix.v2.json';
const samplePath = fixtureRoot + '/frozen-opportunities.json';
const testPath = 'tests/unit/autonomy-context-experience-request.test.ts';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const digest = text => 'sha256:' + sha(text);
const json = path => JSON.parse(readFileSync(path, 'utf8'));
const save = (path, data) => writeFileSync(path, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
const git = (workspace, ...args) => execFileSync(process.platform === 'win32' ? 'git.exe' : 'git', args, { cwd: workspace, encoding: 'utf8' }).trim();

export function changedSourcePaths(workspace) {
  return [...new Set([...git(workspace, 'diff', 'HEAD', '--name-only', '-z').split('\0'),
    ...git(workspace, 'ls-files', '--others', '--exclude-standard', '-z').split('\0')].filter(Boolean))].sort();
}
const ratio = (rows, predicate, known = () => true) => {
  const unknown = rows.filter(row => !known(row)).length;
  const numerator = rows.filter(row => known(row) && predicate(row)).length;
  return { numerator, denominator: rows.length, unknown, rate: rows.length && !unknown ? numerator / rows.length : null };
};

/** Recompute observations from the original snapshots, owner receipts and captured artifact. */
export function summarizeRequestCase(sample, scenario, capture, raw, artifact) {
  assert.equal(sample.schema, 'ExperienceOpportunitySample/v1');
  const staged = capture.schema === 'ExperienceRequestMatrixCase/v2';
  assert(staged || capture.schema === 'ExperienceRequestMatrixCase/v1', 'unsupported-case-schema');
  assert.deepEqual(capture.scenario, scenario, 'scenario-binding');
  assert.equal(capture.frozenSampleDigest, digest(JSON.stringify(sample)), 'sample-binding');
  assert.equal(capture.driven_by, 'agent');
  assert.equal(capture.provider, 'local-scripted-http');
  assert.equal(capture.actualModelTokens, null);
  const checkpoint = sample.checkpoints.find(item => item.checkpointId === scenario.checkpoint);
  assert(checkpoint, 'checkpoint-binding');
  const first = raw.snapshots[0];
  assert(first && first.snapshotId === capture.requestId, 'request-binding');
  assert.deepEqual(capture.identity, raw.identity, 'identity-binding');
  assert.equal(capture.namespaceId, raw.namespaceId, 'namespace-binding');
  assert.equal(first.runId, raw.identity.runId, 'snapshot-run-changed');
  assert.equal(first.sessionKey, raw.identity.sessionKey, 'snapshot-session-changed');
  const selection = first.budget.experienceCatalog;
  if (staged) assert(Array.isArray(selection.offered), 'missing-offered-observation');
  assert.deepEqual(selection, capture.selection, 'selection-binding');
  assert.equal(selection.arm, scenario.arm, 'arm-binding');
  assert.equal(selection.checkpointId, scenario.checkpoint, 'checkpoint-binding');
  assert.equal(capture.requestCount, raw.requests.length, 'request-count');
  assert.deepEqual(capture.requestDigests, raw.requests.map(digest), 'wire-binding');
  assert.deepEqual(capture.receipts.filter(item => item.evidence.source !== 'grader'), raw.events, 'owner-receipts-binding');
  const unavailableWire = ['disconnect', 'revoke'].includes(scenario.behavior);
  assert.equal(capture.transport, scenario.behavior === 'revoke' ? 'not-sent'
    : scenario.behavior === 'disconnect' ? 'received-without-response-headers' : 'observed', 'transport-binding');
  if (scenario.behavior === 'revoke') assert.equal(raw.requests.length, 0, 'revoked-request-sent');
  else assert(raw.requests.length > 0, 'request-not-sent');
  if (staged && scenario.behavior === 'revoke') {
    assert(raw.messages?.some(message => message.errorMessage === 'EXPERIENCE_CATALOG_SOURCE_CHANGED'), 'missing-send-rejection');
  }
  const accepted = capture.receipts.filter(item => item.status === 'accepted');
  const exposure = accepted.filter(item => item.evidence.trigger === 'request-exposure');
  if (unavailableWire) assert.equal(exposure.length, 0, 'fault-control-has-exposure');
  for (const event of exposure) {
    for (const [key, value] of Object.entries(raw.identity)) assert.equal(event.evidence[key], value, 'receipt-scope-changed:' + key);
    assert.equal(event.evidence.request?.requestId, first.snapshotId, 'exposure-request-changed');
    assert.equal(event.evidence.wireDigest, digest(raw.requests[0]), 'exposure-wire-changed');
  }
  assert.equal(capture.sourceBindings.length, checkpoint.inventory.length, 'source-coverage');
  const rows = checkpoint.inventory.map(annotation => {
    const bindings = capture.sourceBindings.filter(item => item.label === annotation.source);
    assert.equal(bindings.length, 1, 'source-binding-ambiguous');
    const binding = bindings[0], source = sample.sources[annotation.source];
    assert.equal(binding.principleId, source.principle_id, 'source-id-changed');
    assert.equal(binding.sourceDigest, digest(source.full_content), 'source-content-changed');
    assert(/^[a-f0-9]{64}$/.test(binding.version), 'source-version-invalid');
    assert(binding.sourceRef?.schema === 'SourceRef/v2' && binding.sourceRef.domain === 'experience' &&
      typeof binding.sourceRef.policyEpoch === 'string' && binding.sourceRef.policyEpoch.trim() &&
      binding.sourceRef.authorityId === 'sekb' && binding.sourceRef.namespaceId === raw.namespaceId &&
      binding.sourceRef.subjectId === binding.principleId && binding.sourceRef.revision === binding.version &&
      binding.sourceRef.sourceDigest === binding.sourceDigest, 'source-pin-changed');
    const receipts = accepted.filter(item => item.principleId === binding.principleId && item.evidence.principleVersion === binding.version &&
      item.evidence.request?.requestId === first.snapshotId);
    for (const receipt of receipts) assert.equal(receipt.evidence.sourceDigest, binding.sourceDigest, 'receipt-source-digest-changed');
    if (receipts.some(item => item.evidence.trigger === 'request-exposure')) {
      const pins = (first.budget.retainedEvidence?.units ?? []).flatMap(unit => unit.citations.map(citation => citation.sourceRef));
      assert(pins.some(pin => isDeepStrictEqual(pin, binding.sourceRef)), 'receipt-source-not-retained');
    }
    const available = selection.available.some(item => item.id === binding.principleId && item.version === binding.version && item.sourceDigest === binding.sourceDigest);
    const selected = selection.selected.some(item => item.id === binding.principleId && item.version === binding.version);
    const offered = staged && selection.offered.some(item => item.id === binding.principleId && item.version === binding.version &&
      isDeepStrictEqual(item.source, binding.sourceRef));
    if (staged) {
      const pins = first.budget.retainedEvidence?.units.flatMap(unit => unit.citations.map(citation => citation.sourceRef)) ?? [];
      assert(!offered || available, 'offered-source-unavailable');
      assert(!selected || offered, 'selected-source-not-offered');
      assert.equal(selected, offered && pins.some(pin => isDeepStrictEqual(pin, binding.sourceRef)), 'selection-projection-binding');
    }
    assert.equal(available, annotation.admission === 'confirmed-readable', 'owner-availability-changed');
    const adopted = receipts.some(item => item.evidence.trigger === 'adopted');
    for (const receipt of receipts.filter(item => item.evidence.trigger === 'adopted')) {
      assert(receipts.some(item => item.evidence.trigger === 'request-exposure'), 'adoption-without-request');
      assert(receipts.some(item => item.evidence.trigger === 'operation' && item.evidence.operation?.toolCallId === receipt.evidence.operation?.toolCallId &&
        item.evidence.operation?.observed === true && item.evidence.operation?.succeeded === true), 'adoption-without-operation');
    }
    return { ...binding, applicable: annotation.applicable, available, ...(staged ? { offered } : {}), selected,
      enteredRequest: staged && scenario.behavior === 'revoke' ? false
        : unavailableWire ? null : receipts.some(item => item.evidence.trigger === 'request-exposure'),
      cited: receipts.some(item => item.evidence.trigger === 'cited'), adopted };
  });
  assert.deepEqual(rows, capture.rows, 'reported-rows-changed');
  if (!unavailableWire) assert.deepEqual(rows.filter(item => item.enteredRequest).map(item => item.label), rows.filter(item => item.selected).map(item => item.label), 'projection-not-delivered');
  const outcome = artifact ? isDeepStrictEqual(JSON.parse(artifact.toString('utf8')), sample.expectedArtifact) ? 'success' : 'failure' : 'unknown';
  assert.equal(capture.artifactDigest, artifact ? digest(artifact.toString('utf8')) : null, 'artifact-binding');
  assert.equal(capture.independentTaskOutcome, outcome, 'artifact-grade-changed');
  if (capture.grade) {
    assert.equal(capture.grade.status, 'accepted');
    assert.equal(capture.grade.evidence.outcome, outcome, 'owner-grade-changed');
    assert.equal(capture.grade.evidence.observationId, capture.artifactDigest, 'owner-artifact-changed');
  }
  const applicable = rows.filter(item => item.available && item.applicable);
  return { id: scenario.id, checkpoint: scenario.checkpoint, arm: scenario.arm, behavior: scenario.behavior,
    requestCount: raw.requests.length, transport: capture.transport, outcome,
    sourceVersions: rows.map(({ label, principleId, version, sourceDigest }) => ({ label, principleId, version, sourceDigest })),
    selected: selection.selected, seed: selection.seed, unmatchedPairings: selection.unmatchedPairings,
    applicableSelected: ratio(applicable, item => item.selected),
    applicableNotSelected: ratio(applicable, item => !item.selected),
    ...(staged ? {
      applicableNotOffered: ratio(applicable, item => !item.offered),
      offeredNotSelected: ratio(rows.filter(item => item.offered), item => !item.selected),
      selectedNotEnteredRequest: ratio(rows.filter(item => item.selected), item => item.enteredRequest === false, item => item.enteredRequest !== null),
    } : {}),
    requestExposure: ratio(rows.filter(item => item.selected), item => item.enteredRequest, item => item.enteredRequest !== null),
    adoption: ratio(rows.filter(item => item.enteredRequest === true), item => item.adopted),
    citationOnly: rows.filter(item => item.cited && !item.adopted).length, rows };
}

function readCases(directory, matrix, sample) {
  assert.equal(matrix.schema, 'ExperienceRequestMatrix/v1');
  assert.equal(new Set(matrix.scenarios.map(item => item.id)).size, matrix.scenarios.length, 'duplicate-scenario');
  return matrix.scenarios.map(scenario => {
    assert(/^[a-z][a-z0-9-]+$/.test(scenario.id), 'invalid-scenario-id');
    const dir = join(directory, 'cases', scenario.id);
    return summarizeRequestCase(sample, scenario, json(join(dir, 'report.json')), json(join(dir, 'raw.json')),
      existsSync(join(dir, 'artifact.json')) ? readFileSync(join(dir, 'artifact.json')) : null);
  });
}

function fileHashes(directory, prefix = '') {
  return Object.fromEntries(readdirSync(join(directory, prefix), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).flatMap(entry => {
    const path = prefix ? prefix + '/' + entry.name : entry.name;
    assert(!entry.isSymbolicLink(), 'evidence-symlink');
    return entry.isDirectory() ? Object.entries(fileHashes(directory, path)) : [[path, sha(readFileSync(join(directory, path)))]];
  }));
}

function verify(directory) {
  const manifest = json(join(directory, 'integrity.json'));
  assert.equal(manifest.schema, 'ExperienceRequestMatrixIntegrity/v1');
  for (const [file, hash] of Object.entries(manifest.files)) {
    assert(file && !file.includes('\\') && !file.startsWith('/') && !file.split('/').includes('..') && !file.includes(':'), 'invalid-evidence-path');
    assert.equal(sha(readFileSync(join(directory, file))), hash, 'evidence-drift:' + file);
  }
  const report = json(join(directory, 'report.json'));
  assert.equal(report.status, 'passed');
  const cases = readCases(directory, json(join(directory, 'matrix.json')), json(join(directory, 'sample.json')));
  assert.deepEqual(cases, report.cases, 'report-drift');
  return report;
}

function run(directory) {
  mkdirSync(dirname(directory), { recursive: true });
  mkdirSync(directory);
  mkdirSync(join(directory, 'cases'));
  const matrix = json(join(root, matrixPath)), sample = json(join(root, samplePath));
  save(join(directory, 'matrix.json'), matrix); save(join(directory, 'sample.json'), sample);
  const paths = [...new Set([...changedSourcePaths(root), testPath, matrixPath, samplePath, 'package.json', 'vitest.config.ts',
    'scripts/run-experience-request-matrix.mjs', 'openclaw_runtime/src/agents/embedded-agent-runner/experience-catalog-runtime.ts',
    'openclaw_runtime/src/agents/embedded-agent-runner/sekb-runtime.ts', 'openclaw_runtime/src/agents/provider-transport-fetch.ts',
    'openclaw_runtime/src/context-engine/context-final-snapshot.ts', 'openclaw_runtime/src/knowledge/sekb/harness-integration.ts'])].sort();
  const hashFile = path => existsSync(join(root, path)) ? sha(readFileSync(join(root, path))) : null;
  const sourceFiles = Object.fromEntries(paths.map(path => [path, hashFile(path)]));
  const commit = git(root, 'rev-parse', 'HEAD');
  const candidate = { commit, branch: git(root, 'branch', '--show-current'), sourceFiles, digest: sha(JSON.stringify({ commit, sourceFiles })) };
  save(join(directory, 'candidate.json'), candidate);
  const execution = spawnSync(process.execPath, ['--max-old-space-size=768', 'node_modules/vitest/vitest.mjs', 'run', testPath,
    '--testNamePattern', 'joins real session requests and owner receipts', '--maxWorkers=1', '--no-file-parallelism', '--reporter=json',
    '--outputFile=' + join(directory, 'tests.json')], { cwd: root, encoding: 'utf8', timeout: 600000, windowsHide: true, maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, TEMP: 'D:/tmp', TMP: 'D:/tmp', TMPDIR: 'D:/tmp', CLAWX_EXPERIENCE_REQUEST_OUTPUT: join(directory, 'cases') } });
  writeFileSync(join(directory, 'execution.log'), (execution.stdout ?? '') + (execution.stderr ?? '') + (execution.error ? String(execution.error) : ''));
  let cases = [], failure = null;
  try {
    assert.equal(execution.status, 0, 'session-matrix-process-failed');
    const tests = json(join(directory, 'tests.json'));
    assert(tests.success && tests.numFailedTests === 0 && tests.numPassedTests === matrix.scenarios.length + 2, 'session-matrix-test-coverage');
    assert.equal(git(root, 'rev-parse', 'HEAD'), commit, 'head-drift');
    for (const [path, hash] of Object.entries(sourceFiles)) assert.equal(hashFile(path), hash, 'source-drift:' + path);
    cases = readCases(directory, matrix, sample);
  } catch (error) { failure = String(error); }
  const report = { schema: 'ExperienceRequestMatrixReport/v1', driven_by: 'agent', actor: matrix.actor,
    status: failure ? 'failed' : 'passed', failure, candidateDigest: candidate.digest,
    provider: 'local-scripted-http', actualModelTokens: null, productBenefit: 'not-measured', cases };
  save(join(directory, 'report.json'), report);
  save(join(directory, 'integrity.json'), { schema: 'ExperienceRequestMatrixIntegrity/v1', files: fileHashes(directory) });
  assert(!failure, failure);
  return verify(directory);
}

if (isMainEntrypoint(import.meta.url)) {
  const { values } = parseArgs({ options: { 'output-dir': { type: 'string' }, verify: { type: 'string' } } });
  assert(Boolean(values['output-dir']) !== Boolean(values.verify), 'Use --output-dir <new-directory> or --verify <existing-directory>');
  const directory = resolve(values['output-dir'] ?? values.verify);
  assert(!relative(root, directory).split(/[\\/]/).includes('node_modules'), 'output-inside-dependencies');
  const report = values.verify ? verify(directory) : run(directory);
  console.log(JSON.stringify({ status: report.status, scenarios: report.cases.length,
    requests: report.cases.reduce((count, item) => count + item.requestCount, 0), directory }));
}
