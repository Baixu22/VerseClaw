import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { gradeAutonomyContinuation } from '../shared/long-session-paired-evaluation.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const base = 'harness/specs/fixtures/autonomy-context-system/baseline/v1/';
const json = path => JSON.parse(readFileSync(resolve(root, path), 'utf8'));
const sha = value => createHash('sha256').update(value).digest('hex');
const textHash = path => sha(readFileSync(resolve(root, path), 'utf8').replaceAll('\r\n', '\n'));
const manifest = json(base + 'baseline-manifest.json');
const readback = json(base + 'offline-readback.json');
const policy = json(base + 'frozen-evaluation-policy.json');
const fixture = json(manifest.fixturePath);
const { values } = parseArgs({ options: { 'run-report': { type: 'string' }, 'candidate-report': { type: 'string' },
  'frozen-source': { type: 'boolean', default: false } } });
assert(!(values['run-report'] && values['candidate-report']), 'Choose historical replay or candidate comparison');
for (const entry of manifest.sourceFiles) {
  const actual = values['frozen-source']
    ? sha(execFileSync('git', ['show', `${manifest.sourceCandidate}:${entry.path}`], { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }).replaceAll('\r\n', '\n'))
    : textHash(entry.path);
  assert.equal(actual, entry.sha256, `Changed source: ${entry.path}`);
}
for (const entry of manifest.artifacts) {
  assert.equal(textHash(entry.path), entry.sha256, `Changed file: ${entry.path}`);
}
for (const entry of json(base + 'preregistration-portable.json').inputs) {
  assert.equal(textHash(entry.path), entry.sha256, `Preregistration changed: ${entry.path}`);
}
if (values['frozen-source']) {
  assert.equal(execFileSync('git', ['rev-parse', `${manifest.sourceCandidate}^{tree}`], { cwd: root, encoding: 'utf8' }).trim(), manifest.sourceTree,
    'Frozen source tree changed');
} else assert.equal(execFileSync('git', ['merge-base', '--is-ancestor', manifest.sourceCandidate, 'HEAD'], { cwd: root }).length, 0);
assert.equal(fixture.cases.length, 45);
assert.equal(new Set(fixture.cases.map(entry => entry.family)).size, 15);
assert.deepEqual(policy.arms.filter(arm => arm.status === 'planned').map(arm => arm.id), ['working-projection', 'conditioned']);
const reportPath = values['run-report'] ?? values['candidate-report'];
const report = reportPath ? json(reportPath) : readback;
assert.equal(report.liveProviderCalls, 0);
assert.equal(report.heldoutExecuted, 0);
assert.equal(report.liveQuality, 'not-measured');
assert.equal(report.productTaskResult, 'not-measured');
assert.equal(report.fixtureSha256, textHash(manifest.fixturePath));
assert.equal(report.policySha256, textHash(base + 'frozen-evaluation-policy.json'));
assert.equal(report.rows.length, 60);
const expectedCases = fixture.cases.filter(entry => policy.offline.defaultSplits.includes(entry.split));
const expectedKeys = expectedCases.flatMap(entry => ['current', 'simple-masking'].map(arm => `${entry.id}:${arm}`)).sort();
assert.deepEqual(report.rows.map(row => `${row.id}:${row.arm}`).sort(), expectedKeys);
for (const row of report.rows) {
  const entry = expectedCases.find(entry => entry.id === row.id);
  assert.equal(row.actor, manifest.actor);
  assert.equal(row.driven_by, 'agent');
  assert.equal(row.measurementBasis, 'offline-scripted-continuation');
  assert.deepEqual(row.grade, gradeAutonomyContinuation(entry.oracle.assertions, row.observed), row.id);
  assert.equal(row.negativeControl.detected, true);
  assert.equal(row.productTaskGrade, null);
  assert.equal(row.costs.total.costUsd, null);
  assert.equal(row.costs.providerMeasured, false);
  assert(row.steps.length <= entry.remainingBudget.actions, `Action budget exceeded: ${row.id}`);
}
const digest = sha(JSON.stringify(report.rows.map(row => ({ id: row.id, arm: row.arm, observed: row.observed, grade: row.grade }))));
assert.equal(report.semanticDigest, digest);
if (!values['candidate-report']) assert.equal(digest, readback.semanticDigest, 'Continuation differs from frozen baseline');
const counts = Object.fromEntries(['current', 'simple-masking'].map(arm => [arm,
  Object.fromEntries(['pass', 'fail', 'unknown'].map(status => [status, report.rows.filter(row => row.arm === arm && row.grade.status === status).length]))]));
if (!values['candidate-report']) assert.deepEqual(counts, readback.gradeCounts);
const changedRows = values['candidate-report'] ? report.rows.flatMap(row => {
  const previous = readback.rows.find(item => item.id === row.id && item.arm === row.arm);
  return JSON.stringify({ observed: row.observed, grade: row.grade }) === JSON.stringify({ observed: previous.observed, grade: previous.grade })
    ? [] : [{ id: row.id, arm: row.arm, baseline: { observed: previous.observed, grade: previous.grade },
      candidate: { observed: row.observed, grade: row.grade } }];
}) : [];
console.log(JSON.stringify({ actor: manifest.actor, driven_by: 'agent', sourceMode: values['frozen-source'] ? 'frozen-git-candidate' : 'working-tree',
  sourceCandidate: manifest.sourceCandidate, verifiedFiles: manifest.sourceFiles.length + manifest.artifacts.length,
  reportMode: values['candidate-report'] ? 'candidate-comparison' : 'historical-replay', changedRows,
  families: 15, executedRows: report.rows.length, semanticDigest: digest, gradeCounts: counts, liveProviderCalls: 0 }, null, 2));
