// @vitest-environment node
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { changedSourcePaths, summarizeRequestCase } from '../../scripts/run-experience-request-matrix.mjs';

const digest = (text: string) => 'sha256:' + createHash('sha256').update(text).digest('hex');
function fixture() {
  const sample = { schema: 'ExperienceOpportunitySample/v1', sources: { advice: { principle_id: 'advice', full_content: 'Inspect rows' } },
    expectedArtifact: { answer: 1 }, checkpoints: [{ checkpointId: 'check', inventory: [{ source: 'advice', applicable: true, admission: 'confirmed-readable' }] }] };
  const scenario = { id: 'test-case', checkpoint: 'check', arm: 'conditional', behavior: 'adopt' };
  const sourceRef = { schema: 'SourceRef/v2', domain: 'experience', authorityId: 'sekb', namespaceId: 'namespace',
    subjectId: 'advice', revision: 'a'.repeat(64), sourceDigest: digest('Inspect rows'), policyEpoch: 'policy',
    locator: { startByte: 0, endByteExclusive: 12 } };
  const binding = { label: 'advice', principleId: 'advice', version: sourceRef.revision, sourceDigest: sourceRef.sourceDigest, sourceRef };
  const identity = { taskId: 'task', runId: 'run', sessionId: 'session', sessionKey: 'agent:main:main' };
  const selection = { arm: 'conditional', checkpointId: 'check', available: [{ id: 'advice', version: binding.version, sourceDigest: binding.sourceDigest }],
    selected: [{ id: 'advice', version: binding.version, chars: 12, estimatedTokens: 3, lengthBucket: 'short' }], seed: null, unmatchedPairings: [] };
  const request = JSON.stringify({ messages: [{ role: 'user', content: 'Inspect rows' }] });
  const event = { status: 'accepted', principleId: 'advice', evidence: { ...identity, source: 'runtime', trigger: 'request-exposure',
    request: { requestId: 'request' }, principleVersion: binding.version, sourceDigest: binding.sourceDigest, wireDigest: digest(request) } };
  const raw = { identity, namespaceId: 'namespace', requests: [request], snapshots: [{ ...identity, snapshotId: 'request',
    budget: { experienceCatalog: selection, retainedEvidence: { units: [{ citations: [{ sourceRef: structuredClone(sourceRef) }] }] } } }], events: [event] };
  const artifact = Buffer.from(JSON.stringify(sample.expectedArtifact));
  const capture = { schema: 'ExperienceRequestMatrixCase/v1', identity, namespaceId: 'namespace', scenario, frozenSampleDigest: digest(JSON.stringify(sample)),
    driven_by: 'agent', provider: 'local-scripted-http', actualModelTokens: null, requestId: 'request', selection,
    requestCount: 1, requestDigests: [digest(request)], receipts: [event], sourceBindings: [binding],
    rows: [{ ...binding, applicable: true, available: true, selected: true, enteredRequest: true as boolean | null, cited: false, adopted: false }],
    artifactDigest: digest(artifact.toString('utf8')) as string | null, independentTaskOutcome: 'success', grade: null, transport: 'observed' };
  return { sample, scenario, capture, raw, artifact };
}

describe('experience matrix disk readback', () => {
  it('freezes staged, unstaged and untracked changes relative to HEAD', () => {
    const directory = mkdtempSync('D:/tmp/matrix-git-');
    const git = (...args: string[]) => execFileSync('git.exe', args, { cwd: directory, encoding: 'utf8', windowsHide: true });
    try {
      mkdirSync(join(directory, 'no-hooks'));
      git('init', '-q');
      writeFileSync(join(directory, 'tracked.ts'), 'original');
      git('add', 'tracked.ts');
      git('-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', '-c', 'commit.gpgsign=false',
        '-c', 'core.hooksPath=' + join(directory, 'no-hooks'), 'commit', '-qm', 'fixture');
      writeFileSync(join(directory, 'tracked.ts'), 'staged');
      writeFileSync(join(directory, 'added.ts'), 'staged new file');
      git('add', 'tracked.ts', 'added.ts');
      writeFileSync(join(directory, 'untracked.ts'), 'new');
      expect(changedSourcePaths(directory)).toEqual(['added.ts', 'tracked.ts', 'untracked.ts']);
      writeFileSync(join(directory, 'tracked.ts'), 'unstaged');
      expect(changedSourcePaths(directory)).toContain('tracked.ts');
    } finally { rmSync(directory, { recursive: true, force: true }); }
  });
  it('recomputes exposure and independent file grading without treating scripted usage as actual tokens', () => {
    const f = fixture();
    const report = summarizeRequestCase(f.sample, f.scenario, f.capture, f.raw, f.artifact);
    expect(report.requestExposure).toEqual({ numerator: 1, denominator: 1, unknown: 0, rate: 1 });
    expect(report.adoption.numerator).toBe(0);
    expect(report.outcome).toBe('success');
  });
  it('keeps received requests without response receipts unknown', () => {
    const f = fixture();
    f.scenario.behavior = 'disconnect';
    f.raw.events = []; f.capture.receipts = []; f.capture.rows[0].enteredRequest = null;
    f.capture.artifactDigest = null; f.capture.independentTaskOutcome = 'unknown';
    f.capture.transport = 'received-without-response-headers';
    const report = summarizeRequestCase(f.sample, f.scenario, f.capture, f.raw, null);
    expect(report.requestExposure).toEqual({ numerator: 0, denominator: 1, unknown: 1, rate: null });
    expect(report.outcome).toBe('unknown');
  });
  it('separates an offered catalog entry from the final selection', () => {
    const f = fixture();
    f.capture.schema = 'ExperienceRequestMatrixCase/v2';
    Object.assign(f.capture.selection, { offered: [{ ...f.capture.selection.selected[0], source: f.capture.sourceBindings[0].sourceRef }] });
    f.capture.selection.selected = [];
    f.raw.snapshots[0].budget.retainedEvidence.units = [];
    f.raw.events = []; f.capture.receipts = [];
    Object.assign(f.capture.rows[0], { offered: true, selected: false, enteredRequest: false });
    const report = summarizeRequestCase(f.sample, f.scenario, f.capture, f.raw, f.artifact);
    expect(report.offeredNotSelected).toEqual({ numerator: 1, denominator: 1, unknown: 0, rate: 1 });
    expect(report.selectedNotEnteredRequest).toMatchObject({ denominator: 0 });
  });
  it('counts a guarded pre-send rejection as known non-exposure', () => {
    const f = fixture();
    f.capture.schema = 'ExperienceRequestMatrixCase/v2';
    Object.assign(f.capture.selection, { offered: [{ ...f.capture.selection.selected[0], source: f.capture.sourceBindings[0].sourceRef }] });
    f.scenario.behavior = 'revoke';
    f.raw.requests = []; f.capture.requestCount = 0; f.capture.requestDigests = [];
    f.raw.events = []; f.capture.receipts = [];
    Object.assign(f.raw, { messages: [{ role: 'assistant', errorMessage: 'EXPERIENCE_CATALOG_SOURCE_CHANGED' }] });
    Object.assign(f.capture.rows[0], { offered: true, enteredRequest: false });
    f.capture.artifactDigest = null; f.capture.independentTaskOutcome = 'unknown';
    f.capture.transport = 'not-sent';
    const report = summarizeRequestCase(f.sample, f.scenario, f.capture, f.raw, null);
    expect(report.selectedNotEnteredRequest).toEqual({ numerator: 1, denominator: 1, unknown: 0, rate: 1 });
    expect(report.requestExposure).toEqual({ numerator: 0, denominator: 1, unknown: 0, rate: 0 });
    Reflect.deleteProperty(f.raw, 'messages');
    expect(() => summarizeRequestCase(f.sample, f.scenario, f.capture, f.raw, null)).toThrow('missing-send-rejection');
  });
  it.each(['wire', 'source', 'artifact', 'rows'] as const)('rejects changed %s evidence', field => {
    const f = fixture();
    if (field === 'wire') f.raw.requests[0] = '{}';
    if (field === 'source') f.capture.sourceBindings[0].sourceDigest = digest('changed');
    if (field === 'artifact') f.artifact = Buffer.from('{"answer":0}');
    if (field === 'rows') f.capture.rows[0].adopted = true;
    expect(() => summarizeRequestCase(f.sample, f.scenario, f.capture, f.raw, f.artifact)).toThrow();
  });
  it.each(['missing-digest', 'wrong-digest', 'wrong-pin', 'missing-policy'] as const)('rejects %s before counting exposure', defect => {
    const f = fixture();
    if (defect === 'missing-digest') Reflect.deleteProperty(f.raw.events[0].evidence, 'sourceDigest');
    if (defect === 'wrong-digest') f.raw.events[0].evidence.sourceDigest = digest('another-body');
    if (defect === 'wrong-pin') f.raw.snapshots[0].budget.retainedEvidence.units[0].citations[0].sourceRef.policyEpoch = 'other-policy';
    if (defect === 'missing-policy') {
      Reflect.deleteProperty(f.capture.sourceBindings[0].sourceRef, 'policyEpoch');
      Reflect.deleteProperty(f.raw.snapshots[0].budget.retainedEvidence.units[0].citations[0].sourceRef, 'policyEpoch');
    }
    expect(() => summarizeRequestCase(f.sample, f.scenario, f.capture, f.raw, f.artifact)).toThrow();
  });
});
