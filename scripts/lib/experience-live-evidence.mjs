import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { changedSourcePaths } from '../run-experience-request-matrix.mjs';

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export const digest = bytes => 'sha256:' + sha256(bytes);
export const readJson = path => JSON.parse(readFileSync(path, 'utf8'));
export const saveJson = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });

export function assertLiveCandidate(workspace, candidate) {
  assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: workspace, encoding: 'utf8' }).trim(), candidate.commit, 'candidate-head-drift');
  assert.deepEqual(changedSourcePaths(workspace), candidate.changedPaths, 'candidate-path-set-drift');
  for (const [path, expected] of Object.entries(candidate.files)) {
    const file = join(workspace, path);
    assert.equal(existsSync(file) ? sha256(readFileSync(file)) : null, expected, 'candidate-source-drift:' + path);
  }
}

/** Retain missing and conflicting terminal usage instead of converting it to zero. */
export function readLiveUsage(text) {
  const frames = [];
  let done = false;
  for (const block of text.split(/\r?\n\r?\n/u)) {
    const data = block.split(/\r?\n/u).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
    if (!data) continue;
    if (data === '[DONE]') { done = true; continue; }
    try { frames.push(JSON.parse(data)); } catch { return { usage: null, models: [], responseIds: [], complete: false }; }
  }
  const models = [...new Set(frames.map(frame => frame.model).filter(Boolean))];
  const responseIds = [...new Set(frames.map(frame => frame.id).filter(Boolean))];
  const values = frames.filter(frame => frame.usage != null).map(frame => frame.usage);
  const raw = values[0];
  const integer = value => Number.isSafeInteger(value) && value >= 0;
  const valid = done && values.length > 0 && values.every(value => isDeepStrictEqual(value, raw)) &&
    [raw.prompt_tokens, raw.completion_tokens, raw.total_tokens].every(integer) && raw.total_tokens > 0 &&
    raw.prompt_tokens + raw.completion_tokens === raw.total_tokens;
  const cached = raw?.prompt_tokens_details?.cached_tokens ?? 0;
  const usage = valid && integer(cached) && cached <= raw.prompt_tokens ? {
    input: raw.prompt_tokens - cached, output: raw.completion_tokens, cacheRead: cached, cacheWrite: 0, total: raw.total_tokens,
  } : null;
  return { usage, models, responseIds, complete: done };
}

/** Forward identical body bytes; the credential is attached only to the owner-supplied endpoint. */
export async function createLiveRelay({ endpoint, model, key, directory, limit, identity, signal }) {
  const target = new URL(endpoint);
  assert(target.protocol === 'http:' && target.hostname === '127.0.0.1' && target.pathname === '/v1' &&
    !target.username && !target.password && !target.search && !target.hash, 'loopback-v1-endpoint-required');
  assert(Number.isSafeInteger(limit) && limit > 0 && limit <= 4, 'live-call-limit');
  const wires = [], active = new Set(), token = randomUUID();
  const server = createServer((request, response) => {
    const operation = (async () => {
      let wire;
      const controller = new AbortController();
      response.on('close', () => { if (!response.writableFinished) controller.abort(); });
      try {
        assert(request.method === 'POST' && request.url === '/v1/chat/completions', 'unexpected-live-route');
        assert(request.headers.authorization === 'Bearer ' + token, 'relay-authorization-required');
        assert(wires.length < limit && active.size === 0, 'live-call-limit');
        const chunks = [];
        let size = 0;
        for await (const chunk of request) { size += chunk.length; assert(size <= 65536, 'live-input-bound'); chunks.push(chunk); }
        const body = Buffer.concat(chunks).toString('utf8'), payload = JSON.parse(body);
        assert(payload.model === model && payload.stream === true && payload.max_tokens === 1024, 'live-model-or-budget-drift');
        assert(!body.includes(key), 'credential-in-payload');
        const scope = identity();
        assert(scope.callId && scope.requestId, 'live-request-owner-required');
        assert(!wires.some(row => row.callId === scope.callId), 'live-automatic-retry-refused');
        wire = { ...scope, sequence: wires.length + 1, endpoint, model, request: body, requestDigest: digest(body),
          startedAt: Date.now(), endedAt: null, status: null, response: '', error: null };
        wires.push(wire);
        saveJson(join(directory, `wire-${wire.sequence}.request.json`), wire);
        const upstream = await fetch(endpoint + '/chat/completions', { method: 'POST', redirect: 'error',
          headers: { Authorization: 'Bearer ' + key, 'content-type': 'application/json' }, body,
          signal: AbortSignal.any([signal, controller.signal, AbortSignal.timeout(120000)]) });
        wire.status = upstream.status;
        const received = [];
        let responseSize = 0;
        try {
          for await (const chunk of upstream.body) {
            responseSize += chunk.length;
            assert(responseSize <= 2 * 1024 * 1024, 'live-response-bound');
            received.push(Buffer.from(chunk));
          }
        } finally { wire.response = Buffer.concat(received).toString('utf8').replaceAll(key, '[REDACTED]'); }
        // Buffer this bounded diagnostic response so an echoed credential split across
        // chunks cannot reach Session, tools or persistence before it is detected.
        assert(!Buffer.concat(received).toString('utf8').includes(key), 'credential-in-upstream-response');
        response.writeHead(upstream.status, { 'content-type': upstream.headers.get('content-type') ?? 'application/octet-stream' });
        response.write(wire.response);
      } catch (error) {
        const message = String(error).replaceAll(key, '[REDACTED]');
        if (wire) wire.error = message;
        if (!response.headersSent) response.writeHead(502, { 'content-type': 'application/json' });
        response.write(JSON.stringify({ error: { message: 'Live request stopped; inspect retained transport receipt.' } }));
      } finally {
        if (wire) { wire.endedAt = Date.now(); saveJson(join(directory, `wire-${wire.sequence}.response.json`), wire); }
        response.end();
      }
    })();
    active.add(operation);
    void operation.finally(() => active.delete(operation));
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  return { baseUrl: `http://127.0.0.1:${server.address().port}/v1`, wires, token,
    async close() { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await Promise.allSettled([...active]); } };
}

export function summarizeLiveCase(sample, scenario, raw, artifact) {
  assert.equal(raw.schema, 'ExperienceLiveCase/v1');
  assert.equal(raw.driven_by, 'agent');
  assert.equal(raw.evidenceKind, 'live-provider');
  assert.deepEqual(raw.scenario, scenario);
  assert.equal(raw.sampleDigest, digest(JSON.stringify(sample)));
  const first = raw.snapshots[0];
  assert(first, 'final-snapshot-missing');
  const selection = first.budget.experienceCatalog;
  assert.equal(selection.arm, scenario.arm);
  assert.equal(selection.checkpointId, scenario.checkpoint);
  const records = raw.trace.costs.records;
  const issues = [];
  const callIds = new Set(records.map(row => row.call.callId));
  assert.equal(callIds.size, records.length, 'duplicate-task-call');
  const usageRows = raw.wires.map(wire => {
    assert.equal(wire.endpoint, raw.endpoint);
    assert.equal(wire.model, raw.model);
    assert.equal(wire.requestDigest, digest(wire.request));
    const payload = JSON.parse(wire.request);
    assert.equal(payload.model, raw.model);
    const snapshot = raw.snapshots.find(row => row.snapshotId === wire.requestId);
    const owner = records.find(row => row.call.callId === wire.callId);
    assert(snapshot && owner, 'wire-owner-missing');
    assert.equal(snapshot.runId, raw.identity.runId);
    assert.equal(snapshot.sessionKey, raw.identity.sessionKey);
    assert.equal(owner.call.runId, raw.identity.runId);
    assert.equal(owner.call.credential.taskNodeId, raw.identity.taskId);
    assert.equal(owner.call.credential.sessionKey, raw.identity.sessionKey);
    assert.equal(owner.call.credential.generation, raw.identity.sessionId);
    assert.equal(snapshot.requestUsage?.callId, wire.callId);
    assert.deepEqual(snapshot.requestUsage?.receipt, owner.usage, 'snapshot-usage-drift');
    const result = readLiveUsage(wire.response);
    if (result.models.length !== 1 || result.models[0] !== raw.model) issues.push('response-model-unverified:' + wire.sequence);
    if (wire.status !== 200 || wire.error || !result.usage || owner.usage?.terminal !== 'done') issues.push('incomplete-wire:' + wire.sequence);
    if (result.usage) assert.deepEqual(owner.usage?.usage, result.usage, 'raw-task-usage-drift');
    return { sequence: wire.sequence, requestId: wire.requestId, callId: wire.callId, ...result };
  });
  for (const row of records) if (!raw.wires.some(wire => wire.callId === row.call.callId)) issues.push('call-without-wire:' + row.call.callId);
  if (!raw.wires.length) issues.push('no-live-request');
  assert(raw.wires.length <= 4, 'live-call-budget-exceeded');
  const accepted = raw.events.filter(event => event.status === 'accepted');
  const checkpoint = sample.checkpoints.find(item => item.checkpointId === scenario.checkpoint);
  const rows = checkpoint.inventory.map(annotation => {
    const source = sample.sources[annotation.source];
    const bindings = raw.sourceBindings.filter(item => item.label === annotation.source);
    assert.equal(bindings.length, 1);
    const binding = bindings[0];
    assert.equal(binding.principleId, source.principle_id);
    assert.equal(binding.sourceDigest, digest(source.full_content));
    const pin = binding.sourceRef;
    assert(pin?.schema === 'SourceRef/v2' && pin.authorityId === 'sekb' && pin.domain === 'experience' && pin.policyEpoch?.trim());
    assert.equal(pin.revision, binding.version); assert.equal(pin.sourceDigest, binding.sourceDigest);
    assert.equal(pin.subjectId, binding.principleId); assert.equal(pin.namespaceId, raw.namespaceId);
    const receipts = accepted.filter(event => event.principleId === binding.principleId && event.evidence.principleVersion === binding.version);
    for (const receipt of receipts) {
      assert.equal(receipt.evidence.sourceDigest, binding.sourceDigest);
      for (const [key, value] of Object.entries(raw.identity)) assert.equal(receipt.evidence[key], value);
      const wire = raw.wires.find(item => item.requestId === receipt.evidence.request?.requestId);
      assert(wire, 'receipt-wire-missing');
      if (receipt.evidence.trigger === 'request-exposure') {
        assert.equal(receipt.evidence.wireDigest, wire.requestDigest);
        const units = raw.snapshots.find(item => item.snapshotId === wire.requestId)?.budget.retainedEvidence?.units ?? [];
        assert(units.some(unit => unit.citations.some(citation => isDeepStrictEqual(citation.sourceRef, pin))), 'exposure-pin-not-retained');
      }
      if (receipt.evidence.trigger === 'adopted') assert(receipts.some(item => item.evidence.trigger === 'operation' &&
        item.evidence.operation?.toolCallId === receipt.evidence.operation?.toolCallId && item.evidence.operation?.observed &&
        item.evidence.operation?.succeeded), 'adoption-operation-missing');
    }
    const available = selection.available.some(item => item.id === binding.principleId && item.version === binding.version);
    assert.equal(available, annotation.admission === 'confirmed-readable');
    const selected = selection.selected.some(item => item.id === binding.principleId && item.version === binding.version);
    const exposed = receipts.some(item => item.evidence.trigger === 'request-exposure');
    for (const snapshot of raw.snapshots) {
      const retained = (snapshot.budget.retainedEvidence?.units ?? []).some(unit =>
        unit.citations.some(citation => isDeepStrictEqual(citation.sourceRef, pin)));
      if (retained && !receipts.some(item => item.evidence.trigger === 'request-exposure' &&
        item.evidence.request?.requestId === snapshot.snapshotId)) issues.push('exposure-unknown:' + snapshot.snapshotId + ':' + binding.label);
    }
    if (selected && !exposed && !issues.some(issue => issue.endsWith(':' + binding.label))) issues.push('exposure-unknown:' + first.snapshotId + ':' + binding.label);
    return { label: binding.label, version: binding.version, applicable: annotation.applicable, available, selected,
      exposed: exposed ? true : selected ? null : false,
      adopted: receipts.some(item => item.evidence.trigger === 'adopted'), cited: receipts.some(item => item.evidence.trigger === 'cited') };
  });
  const lastWrite = raw.operations.filter(item => item.tool === 'write_ledger').at(-1);
  if (artifact) assert(lastWrite && isDeepStrictEqual(JSON.parse(artifact), lastWrite.arguments), 'artifact-operation-drift');
  const outcome = artifact ? isDeepStrictEqual(JSON.parse(artifact), sample.expectedArtifact) ? 'success' : 'failure' : 'missing';
  const knownTokens = usageRows.reduce((sum, row) => sum + (row.usage?.total ?? 0), 0);
  const actualModelTokens = usageRows.length && usageRows.every(row => row.usage) && !issues.length ? knownTokens : null;
  if (actualModelTokens !== null) assert.equal(raw.spend.actualTokens, actualModelTokens, 'provider-spend-drift');
  assert.equal(raw.spend.actualCostUsd, null, 'unpriced-model-cost');
  const runs = raw.trace.runs.filter(run => run.runId === raw.identity.runId);
  assert.equal(runs.length, 1, 'owner-run-coverage');
  const wallMs = runs[0].endedAt === null ? null : runs[0].endedAt - runs[0].startedAt;
  if (wallMs === null || raw.hookErrors.length || raw.executionError) issues.push('execution-incomplete');
  return { id: scenario.id, arm: scenario.arm, checkpoint: scenario.checkpoint, outcome, issues,
    requestCount: raw.wires.length, knownTokens, actualModelTokens, actualCostUsd: null, wallMs,
    artifactDigest: artifact ? digest(artifact) : null, selection, rows, usageRows };
}

/** A stopped run remains replayable; absent or unreadable cases retain explicit state. */
export function readLiveMatrixDirectory(directory) {
  const plan = readJson(join(directory, 'plan.json')), sample = readJson(join(directory, 'sample.json'));
  assert.equal(plan.schema, 'ExperienceLiveMatrixPlan/v1');
  assert.equal(plan.sampleDigest, digest(JSON.stringify(sample)));
  assert.equal(plan.scenarios.length, 8);
  assert.equal(new Set(plan.scenarios.map(item => item.id)).size, 8);
  const execution = existsSync(join(directory, 'execution.json')) ? readJson(join(directory, 'execution.json')) : { status: 'completed', failure: null };
  const cases = plan.scenarios.map(scenario => {
    assert(/^[a-z][a-z0-9-]+$/u.test(scenario.id), 'invalid-live-scenario-id');
    const path = join(directory, 'cases', scenario.id);
    const rawPath = join(path, 'raw.json');
    const incomplete = reason => {
      const requests = existsSync(path) ? readdirSync(path).filter(name => /^wire-\d+\.request\.json$/u.test(name)) : [];
      let knownTokens = 0, unknownUsageRequests = 0;
      for (const file of requests) {
        const responsePath = join(path, file.replace('.request.', '.response.'));
        const usage = existsSync(responsePath) ? readLiveUsage(readJson(responsePath).response).usage : null;
        if (usage) knownTokens += usage.total; else unknownUsageRequests++;
      }
      return { id: scenario.id, arm: scenario.arm, checkpoint: scenario.checkpoint,
        state: existsSync(path) ? 'failed' : 'unstarted', outcome: 'missing', issues: [reason], requestCount: requests.length,
        knownTokens, unknownUsageRequests, actualModelTokens: null };
    };
    if (!existsSync(rawPath)) return incomplete('case-evidence-missing');
    try {
    const raw = readJson(rawPath);
    const result = summarizeLiveCase(sample, scenario, raw,
      existsSync(join(path, 'artifact.json')) ? readFileSync(join(path, 'artifact.json'), 'utf8') : null);
    if (existsSync(join(path, 'report.json'))) assert.deepEqual(readJson(join(path, 'report.json')), result, 'case-report-drift');
    for (const wire of raw.wires) {
      assert.deepEqual(readJson(join(path, `wire-${wire.sequence}.response.json`)), wire, 'transport-receipt-drift');
      const before = readJson(join(path, `wire-${wire.sequence}.request.json`));
      assert.deepEqual(before, { ...wire, endedAt: null, status: null, response: '', error: null }, 'dispatch-receipt-drift');
    }
    return result;
    } catch (error) { return incomplete('case-readback-failed:' + String(error)); }
  });
  const complete = execution.status === 'completed' && cases.every(item => !item.issues.length && item.actualModelTokens !== null);
  return { schema: 'ExperienceLiveMatrixReport/v1', driven_by: 'agent', actor: plan.actor, evidenceKind: 'live-provider',
    planDigest: digest(JSON.stringify(plan)), candidateDigest: plan.candidate.digest, endpoint: plan.endpoint, requestedModel: plan.model,
    status: complete ? 'captured' : 'incomplete', requests: cases.reduce((sum, item) => sum + item.requestCount, 0),
    actualModelTokens: complete ? cases.reduce((sum, item) => sum + item.actualModelTokens, 0) : null,
    knownTokens: cases.reduce((sum, item) => sum + item.knownTokens, 0), actualCostUsd: null,
    taskSuccesses: cases.filter(item => item.outcome === 'success').length, cases,
    mainExperiment: { verdict: 'EVIDENCE_INSUFFICIENT', split: sample.split, independentTasks: 1,
      requiredIndependentPairsPerStratum: 26173, priceEvidence: 'missing' } };
}
