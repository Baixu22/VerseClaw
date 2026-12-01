// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { assertLiveCandidate, createLiveRelay, digest, readLiveUsage, readLiveMatrixDirectory, saveJson, summarizeLiveCase } from '../../scripts/lib/experience-live-evidence.mjs';

const sse = (usage: unknown, done = true) => 'data: ' + JSON.stringify({ id: 'reply', model: 'space-bunny', usage }) + '\n\n' + (done ? 'data: [DONE]\n\n' : '');
const usage = { prompt_tokens: 4, completion_tokens: 1, total_tokens: 5, prompt_tokens_details: { cached_tokens: 2 } };
function fixture() {
  const scenario = { id: 'initial-none', checkpoint: 'initial-import', arm: 'no-experience' };
  const sample = { expectedArtifact: { invoiceIds: ['B', 'A'], totalMinorUnits: 1500 }, sources: {},
    checkpoints: [{ checkpointId: scenario.checkpoint, inventory: [] }] };
  const receipt = { terminal: 'done', usage: readLiveUsage(sse(usage)).usage, costUsd: null, priceVersion: null };
  const request = JSON.stringify({ model: 'space-bunny' });
  const raw = { schema: 'ExperienceLiveCase/v1', driven_by: 'agent', evidenceKind: 'live-provider', scenario,
    sampleDigest: digest(JSON.stringify(sample)), endpoint: 'http://127.0.0.1:3065/v1', model: 'space-bunny',
    identity: { taskId: 'task', runId: 'run', sessionId: 'generation', sessionKey: 'session' },
    snapshots: [{ snapshotId: 'request', runId: 'run', sessionKey: 'session', requestUsage: { callId: 'call', receipt },
      budget: { experienceCatalog: { arm: scenario.arm, checkpointId: scenario.checkpoint, available: [], selected: [] } } }],
    trace: { costs: { records: [{ call: { callId: 'call', runId: 'run', credential: { taskNodeId: 'task', sessionKey: 'session', generation: 'generation' } }, usage: receipt }] },
      runs: [{ runId: 'run', startedAt: 100, endedAt: 200 }] },
    wires: [{ sequence: 1, requestId: 'request', callId: 'call', endpoint: 'http://127.0.0.1:3065/v1', model: 'space-bunny',
      request, requestDigest: digest(request), response: sse(usage), status: 200, error: null }],
    operations: [{ tool: 'write_ledger', arguments: sample.expectedArtifact }], events: [], sourceBindings: [],
    spend: { actualTokens: 5, actualCostUsd: null }, hookErrors: [], executionError: null };
  return { sample, scenario, raw, artifact: JSON.stringify(sample.expectedArtifact) };
}
describe('live experience evidence', () => {
  it('detects a new edit to an initially clean dependency', () => {
    const directory = mkdtempSync('D:/tmp/experience-candidate-test-');
    const git = (...args: string[]) => execFileSync('git', args, { cwd: directory, encoding: 'utf8' }).trim();
    try {
      git('init', '-q'); writeFileSync(join(directory, 'dependency.ts'), 'export const value = 1;\n'); git('add', '.');
      git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'core.hooksPath=NUL', 'commit', '-qm', 'fixture');
      const candidate = { commit: git('rev-parse', 'HEAD'), changedPaths: [], files: {} };
      expect(() => assertLiveCandidate(directory, candidate)).not.toThrow();
      writeFileSync(join(directory, 'dependency.ts'), 'export const value = 2;\n');
      expect(() => assertLiveCandidate(directory, candidate)).toThrow('candidate-path-set-drift');
    } finally { rmSync(directory, { recursive: true, force: true }); }
  });

  it('retains token consumption from a failed case and marks unstarted cases', () => {
    const directory = mkdtempSync('D:/tmp/experience-incomplete-test-');
    const data = fixture();
    try {
      const scenarios = Array.from({ length: 8 }, (_, index) => ({ ...data.scenario, id: 'case-' + index }));
      saveJson(join(directory, 'plan.json'), { schema: 'ExperienceLiveMatrixPlan/v1', candidate: { digest: 'candidate' },
        sampleDigest: digest(JSON.stringify(data.sample)), scenarios });
      saveJson(join(directory, 'sample.json'), data.sample);
      saveJson(join(directory, 'execution.json'), { status: 'failed', failure: 'worker-stopped' });
      const path = join(directory, 'cases', scenarios[0].id); mkdirSync(path, { recursive: true });
      saveJson(join(path, 'wire-1.request.json'), { callId: 'call' });
      saveJson(join(path, 'wire-1.response.json'), { response: sse(usage) });
      const report = readLiveMatrixDirectory(directory);
      expect(report).toMatchObject({ status: 'incomplete', requests: 1, knownTokens: 5, actualModelTokens: null });
      expect(report.cases[0].state).toBe('failed'); expect(report.cases[1].state).toBe('unstarted');
    } finally { rmSync(directory, { recursive: true, force: true }); }
  });

  it('refuses credentials echoed across upstream response chunks before Session can see them', async () => {
    const directory = mkdtempSync('D:/tmp/experience-secret-test-'), key = 'test-secret-split-in-response';
    const upstream = createServer((_request, response) => {
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.write('data: {"error":"' + key.slice(0, 10));
      setImmediate(() => response.end(key.slice(10) + '"}\n\n'));
    });
    await new Promise<void>(resolve => upstream.listen(0, '127.0.0.1', resolve));
    const address = upstream.address(); if (!address || typeof address === 'string') throw Error('port');
    const relay = await createLiveRelay({ endpoint: `http://127.0.0.1:${address.port}/v1`, model: 'space-bunny', key, directory,
      limit: 1, identity: () => ({ callId: 'call', requestId: 'request' }), signal: new AbortController().signal });
    try {
      const response = await fetch(relay.baseUrl + '/chat/completions', { method: 'POST', headers: { Authorization: 'Bearer ' + relay.token },
        body: JSON.stringify({ model: 'space-bunny', stream: true, max_tokens: 1024 }) });
      expect(response.status).toBe(502); expect(await response.text()).not.toContain(key);
      expect(readFileSync(join(directory, 'wire-1.response.json'), 'utf8')).not.toContain(key);
      expect(relay.wires[0].error).toContain('credential-in-upstream-response');
    } finally { await relay.close(); upstream.closeAllConnections(); await new Promise<void>(resolve => upstream.close(() => resolve()));
      rmSync(directory, { recursive: true, force: true }); }
  });
  it('forwards unchanged bytes once, reserves before dispatch and keeps credentials out of evidence', async () => {
    const directory = mkdtempSync('D:/tmp/experience-relay-test-');
    const key = 'test-credential-only';
    let requests = 0;
    const upstream = createServer(async (request, response) => {
      requests++;
      expect(request.headers.authorization).toBe('Bearer ' + key);
      const chunks: Buffer[] = []; for await (const chunk of request) chunks.push(Buffer.from(chunk));
      expect(Buffer.concat(chunks).toString()).toBe(body);
      expect(JSON.parse(readFileSync(join(directory, 'wire-1.request.json'), 'utf8')).status).toBeNull();
      response.writeHead(200, { 'content-type': 'text/event-stream' }); response.end(sse(usage));
    });
    await new Promise<void>(resolve => upstream.listen(0, '127.0.0.1', resolve));
    const address = upstream.address(); if (!address || typeof address === 'string') throw Error('port');
    const relay = await createLiveRelay({ endpoint: `http://127.0.0.1:${address.port}/v1`, model: 'space-bunny', key,
      directory, limit: 1, identity: () => ({ callId: 'call', requestId: 'request' }), signal: new AbortController().signal });
    const body = JSON.stringify({ model: 'space-bunny', stream: true, max_tokens: 1024 });
    try {
      const response = await fetch(relay.baseUrl + '/chat/completions', { method: 'POST', body, headers: { Authorization: 'Bearer ' + relay.token } });
      expect(await response.text()).toBe(sse(usage));
      const denied = await fetch(relay.baseUrl + '/chat/completions', { method: 'POST', body, headers: { Authorization: 'Bearer ' + relay.token } });
      expect(denied.status).toBe(502); await denied.text();
      expect(requests).toBe(1); expect(relay.wires).toHaveLength(1);
      expect(readFileSync(join(directory, 'wire-1.response.json'), 'utf8')).not.toContain(key);
    } finally {
      await relay.close(); upstream.closeAllConnections(); await new Promise<void>(resolve => upstream.close(() => resolve()));
      rmSync(directory, { recursive: true, force: true });
    }
  });
  it('counts provider input, output and cached tokens once', () => {
    expect(readLiveUsage(sse(usage)).usage).toEqual({ input: 2, output: 1, cacheRead: 2, cacheWrite: 0, total: 5 });
  });
  it.each([undefined, { ...usage, total_tokens: 6 }, { ...usage, prompt_tokens_details: { cached_tokens: 5 } }])('keeps invalid usage unknown: %j', raw => {
    expect(readLiveUsage(sse(raw)).usage).toBeNull();
  });
  it('keeps truncated and conflicting streams unknown', () => {
    expect(readLiveUsage(sse(usage, false)).usage).toBeNull();
    expect(readLiveUsage(sse(usage, false) + sse({ ...usage, prompt_tokens: 5, total_tokens: 6 })).usage).toBeNull();
  });
  it('joins raw provider usage to the original Task owner and independent file', () => {
    const data = fixture();
    expect(summarizeLiveCase(data.sample, data.scenario, data.raw, data.artifact)).toMatchObject({
      outcome: 'success', actualModelTokens: 5, actualCostUsd: null, wallMs: 100, issues: [],
    });
  });
  it.each(['fallback-model', ''])('keeps a mismatched or missing response model incomplete: %j', model => {
    const data = fixture();
    data.raw.wires[0].response = data.raw.wires[0].response.replace('space-bunny', model);
    const result = summarizeLiveCase(data.sample, data.scenario, data.raw, data.artifact);
    expect(result.issues).toContain('response-model-unverified:1'); expect(result.actualModelTokens).toBeNull();
  });
  it('rejects changed Task identity and forged usage', () => {
    const data = fixture();
    data.raw.trace.costs.records[0].call.credential.generation = 'other';
    expect(() => summarizeLiveCase(data.sample, data.scenario, data.raw, data.artifact)).toThrow();
    const changed = fixture(); changed.raw.spend.actualTokens = 10;
    expect(() => summarizeLiveCase(changed.sample, changed.scenario, changed.raw, changed.artifact)).toThrow('provider-spend-drift');
  });
  it('does not score a correct answer that was not written by the model tool', () => {
    const data = fixture(); data.raw.operations = [];
    expect(() => summarizeLiveCase(data.sample, data.scenario, data.raw, data.artifact)).toThrow('artifact-operation-drift');
  });
  it('retains an incorrect actual operation as failure', () => {
    const data = fixture(); data.raw.operations[0].arguments.totalMinorUnits = 2700;
    // The oracle is independent of the execution output.
    data.sample.expectedArtifact = { invoiceIds: ['B', 'A'], totalMinorUnits: 1500 };
    data.raw.sampleDigest = digest(JSON.stringify(data.sample));
    expect(summarizeLiveCase(data.sample, data.scenario, data.raw, JSON.stringify(data.raw.operations[0].arguments)).outcome).toBe('failure');
  });
  it('marks a selected source with no exposure receipt unknown', () => {
    const data = fixture();
    const pin = { schema: 'SourceRef/v2', authorityId: 'sekb', domain: 'experience', policyEpoch: 'epoch',
      revision: 'version', subjectId: 'source', namespaceId: 'namespace', sourceDigest: digest('advice') };
    const sample = { ...data.sample, sources: { advice: { principle_id: 'source', full_content: 'advice' } },
      checkpoints: [{ checkpointId: data.scenario.checkpoint, inventory: [{ source: 'advice', applicable: true, admission: 'confirmed-readable' }] }] };
    const source = { id: 'source', version: 'version', sourceDigest: pin.sourceDigest };
    const raw = { ...data.raw, sampleDigest: digest(JSON.stringify(sample)), namespaceId: 'namespace',
      sourceBindings: [{ label: 'advice', principleId: 'source', version: 'version', sourceDigest: pin.sourceDigest, sourceRef: pin }],
      snapshots: [{ ...data.raw.snapshots[0], budget: { experienceCatalog: { ...data.raw.snapshots[0].budget.experienceCatalog,
        available: [source], selected: [source] }, retainedEvidence: { units: [{ citations: [{ sourceRef: pin }] }] } } }] };
    const report = summarizeLiveCase(sample, data.scenario, raw, data.artifact);
    expect(report.rows[0].exposed).toBeNull(); expect(report.issues).toContain('exposure-unknown:request:advice');
  });
});
