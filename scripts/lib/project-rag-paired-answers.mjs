import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { jsonBytes, sha256 } from './project-rag-corpus.mjs';
import { buildResponsesRequest, parseResponsesReply } from './rsi-responses-provider.mjs';

const MODEL = 'ccs-ai/gpt-6.1-sol';
const PROFILE = 'adjacent-structure-v1';
const FORMATS = ['full-v1', 'source-deduplicated-v1'];
const armName = format => format === 'full-v1' ? PROFILE : `${PROFILE}-${format}`;
const hashJson = value => sha256(JSON.stringify(value));
const validDigest = value => typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value);
const validCandidate = value => typeof value === 'string' && /^[a-f0-9]{40}$/.test(value);

function readPinned(root, pin) {
  assert(pin && typeof pin.path === 'string' && validDigest(pin.digest), 'Missing artifact pin');
  assert(!isAbsolute(pin.path) && !/^[a-z]:/i.test(pin.path), 'Absolute artifact path');
  const file = realpathSync(resolve(root, pin.path)), rel = relative(realpathSync(root), file);
  assert(rel && !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep), 'Artifact escaped package');
  assert(statSync(file).size <= 64 * 1024 * 1024, 'Artifact exceeds read budget');
  const bytes = readFileSync(file);
  assert.equal(sha256(bytes), pin.digest, 'Artifact digest mismatch');
  return JSON.parse(bytes.toString('utf8'));
}

export { readPinned as readPairedAnswerArtifact };

function requestFor(settings, question, messages) {
  assert(Object.keys(settings).every(key => ['model', 'expectedResponseModel', 'instructions', 'maxOutputTokens'].includes(key)),
    'Unexpected generation setting; credentials do not belong in a plan');
  assert.equal(settings.model, MODEL, 'Unexpected paired model');
  assert(typeof settings.expectedResponseModel === 'string' && settings.expectedResponseModel.trim(), 'Missing actual-model contract');
  assert(typeof settings.instructions === 'string' && settings.instructions.trim(), 'Missing instructions');
  assert(Number.isSafeInteger(settings.maxOutputTokens) && settings.maxOutputTokens > 0 && settings.maxOutputTokens <= 8192,
    'Invalid output budget');
  return buildResponsesRequest({ model: settings.model, instructions: settings.instructions,
    input: [{ role: 'user', content: question }, ...messages], maxOutputTokens: settings.maxOutputTokens, tools: [] });
}

function verifyContext(context, row, artifactDigest) {
  assert(validDigest(row.contextArtifactDigest) && artifactDigest === row.contextArtifactDigest, 'Context artifact changed');
  assert(context.packingFormat === row.packingFormat && Array.isArray(context.messages), 'Context format mismatch');
  assert(context.messages.every(m => m.role === 'user' && typeof m.content === 'string'
    && Object.keys(m).every(key => key === 'role' || key === 'content')), 'Invalid DCS messages');
  assert.equal(hashJson(context.messages), row.contextDigest, 'Context digest mismatch');
  assert(Array.isArray(context.selected) && context.selected.length <= 6, 'Invalid selected inventory');
  const units = context.retained?.units;
  assert(context.retained?.schema === 'RetainedEvidenceManifest/v1' && Array.isArray(units)
    && units.length === context.messages.length, 'Missing retained DCS evidence');
  let chars = 0, bytes = 0;
  for (const [index, unit] of units.entries()) {
    const text = context.messages[index].content;
    assert.equal(unit.projectionDigest, sha256(text), 'Projection digest mismatch');
    assert.equal(unit.retainedChars, text.length, 'Retained character mismatch');
    assert.equal(unit.retainedUtf8Bytes, Buffer.byteLength(text), 'Retained byte mismatch');
    assert(unit.citations?.length > 0, 'Missing citations');
    for (const citation of unit.citations) {
      assert(context.selected.some(s => isDeepStrictEqual(s.sourceRef, citation.sourceRef)), 'Retained pin not selected');
      assert(validDigest(citation.chunkDigest) && citation.sourceDigest === citation.sourceRef.sourceDigest, 'Invalid citation digest');
    }
    chars += text.length; bytes += Buffer.byteLength(text);
  }
  assert.equal(chars, context.retained.retainedChars); assert.equal(bytes, context.retained.retainedUtf8Bytes);
  assert.equal(chars, row.retainedChars); assert(chars <= 6000, 'DCS budget exceeded');
}

function pairedRows(report) {
  assert(report.schema === 'RagEvidenceUnitExperiment/v1' && report.driven_by === 'agent'
    && report.sourceDirty === false && validCandidate(report.candidate), 'Invalid context experiment');
  assert.deepEqual(report.budget, { candidateK: 80, finalK: 6, maxPerParent: 2, dcsChars: 6000 }, 'Budget drift');
  const rows = report.rows.filter(row => FORMATS.some(format => row.arm === armName(format)));
  const ids = [...new Set(rows.map(row => row.query))];
  assert(ids.length > 0 && ids.length <= 10000 && rows.length === ids.length * 2, 'Incomplete pair inventory');
  for (const format of FORMATS) {
    const profile = report.profiles.find(p => p.arm === armName(format));
    assert(profile?.packingFormat === format && profile.profile.version === 'markdown-adjacent-structure-v1', 'Chunk profile drift');
  }
  assert.deepEqual(report.profiles.find(p => p.arm === PROFILE).profile,
    report.profiles.find(p => p.arm === armName(FORMATS[1])).profile, 'Paired chunk profiles differ');
  return ids.flatMap((id, index) => {
    const pair = FORMATS.map(format => {
      const matching = rows.filter(row => row.query === id && row.arm === armName(format));
      assert.equal(matching.length, 1, 'Duplicate or missing pair');
      const row = matching[0];
      assert(row.packingFormat === format && row.baselineArm === PROFILE && typeof row.question === 'string'
        && row.question.trim() && typeof row.familyId === 'string' && row.familyId.trim(), 'Invalid paired row');
      return row;
    });
    assert.deepEqual(pair.map(r => [r.question, r.familyId, r.split, r.selected])[0],
      pair.map(r => [r.question, r.familyId, r.split, r.selected])[1], 'Paired question or selection changed');
    return index % 2 ? pair.reverse() : pair;
  });
}

/** The CLI and candidate-binding regressions share the same Git admission path. */
export function preparePairedAnswersFromRepository(repository, config, output) {
  const repo = realpathSync(repository);
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8' }).trim();
  const candidate = git('rev-parse', 'HEAD');
  assert.equal(git('status', '--porcelain'), '', 'Preparation requires a clean candidate');
  const reportBytes = readFileSync(config.reportPath);
  assert.equal(sha256(reportBytes), config.reportDigest, 'Context report changed');
  const report = JSON.parse(reportBytes.toString('utf8'));
  assert.equal(report.providerRequests, 0); assert.equal(report.generationRequests, 0);
  git('merge-base', '--is-ancestor', report.candidate, candidate);
  assert(Object.keys(report.sourceDigests).length > 0, 'Missing context source bindings');
  for (const [path, digest] of Object.entries(report.sourceDigests)) {
    const source = realpathSync(resolve(repo, path)), rel = relative(repo, source);
    assert(rel && !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep), 'Context source escaped repository');
    const treeEntry = git('ls-tree', candidate, '--', path);
    assert(/^(100644|100755) blob [a-f0-9]{40}\t/.test(treeEntry) && treeEntry.split('\t')[1] === path,
      `Context source is not a tracked regular blob: ${path}`);
    const committedBytes = execFileSync('git', ['-C', repo, 'show', `${candidate}:${path}`]);
    assert.equal(sha256(committedBytes), digest, `Context source differs from candidate: ${path}`);
    assert.equal(sha256(readFileSync(source)), digest, `Context source changed: ${path}`);
  }
  const result = preparePairedAnswerInputs({ ...config, output: resolve(output), candidate });
  verifyPairedAnswerInputs(resolve(output), result.pin, candidate);
  assert.equal(git('rev-parse', 'HEAD'), candidate);
  assert.equal(git('status', '--porcelain'), '', 'Candidate changed during preparation');
  return result;
}

/** File-only preparation primitive; candidate admission belongs to preparePairedAnswersFromRepository. */
export function preparePairedAnswerInputs({ reportPath, reportDigest, output, candidate, actor, settings }) {
  assert(validCandidate(candidate) && typeof actor === 'string' && actor.trim(), 'Missing generation candidate or actor');
  const reportBytes = readFileSync(reportPath);
  assert(validDigest(reportDigest) && sha256(reportBytes) === reportDigest, 'Context report changed');
  const report = JSON.parse(reportBytes.toString('utf8')), rows = pairedRows(report);
  const sourceRoot = dirname(resolve(reportPath));
  const prepared = rows.map((row, index) => {
    assert(/^[a-zA-Z0-9_-]+$/.test(row.query), 'Invalid query filename');
    const path = join(sourceRoot, row.arm, `${row.query}.json`), bytes = readFileSync(path), context = JSON.parse(bytes.toString('utf8'));
    verifyContext(context, row, sha256(bytes));
    return { row, bytes, context, request: requestFor(settings, row.question, context.messages), slotId: String(index).padStart(5, '0') };
  });
  for (let i = 0; i < prepared.length; i += 2)
    assert.deepEqual(prepared[i].context.selected, prepared[i + 1].context.selected, 'Ranked source pins changed');
  assert(!existsSync(output), 'Output already exists');
  mkdirSync(output, { recursive: false });
  mkdirSync(join(output, 'contexts')); mkdirSync(join(output, 'requests'));
  const put = (path, bytes) => { writeFileSync(join(output, path), bytes, { flag: 'wx' }); return { path, digest: sha256(bytes) }; };
  const reportPin = put('context-report.json', reportBytes);
  const slots = prepared.map(({ row, bytes, context, request, slotId }) => ({ slotId, queryId: row.query,
    arm: row.arm, packingFormat: row.packingFormat, contextDigest: hashJson(context.messages),
    context: put(`contexts/${slotId}.json`, bytes), request: put(`requests/${slotId}.json`, jsonBytes(request)),
    inputDigest: hashJson(request.input), requestDigest: hashJson(request) }));
  const plan = { schema: 'RagPairedAnswerPlan/v1', actor, driven_by: 'agent', candidate,
    contextCandidate: report.candidate, contextReport: reportPin, createdAt: Date.now(),
    purpose: 'historical-adaptation-answer-diagnostic', executionProvenance: 'offline-dcs-replay',
    state: 'prepared-not-dispatched', settings, slots };
  const pin = put('plan.json', jsonBytes(plan));
  return { plan, pin };
}

export function verifyPairedAnswerInputs(directory, pin, expectedCandidate) {
  const plan = readPinned(directory, pin);
  assert(plan.schema === 'RagPairedAnswerPlan/v1' && plan.driven_by === 'agent' && plan.candidate === expectedCandidate
    && validCandidate(expectedCandidate) && plan.executionProvenance === 'offline-dcs-replay'
    && plan.state === 'prepared-not-dispatched' && plan.purpose === 'historical-adaptation-answer-diagnostic'
    && Number.isSafeInteger(plan.createdAt) && plan.createdAt > 0 && plan.createdAt <= Date.now(), 'Paired plan identity mismatch');
  const report = readPinned(directory, plan.contextReport), rows = pairedRows(report);
  assert.equal(plan.contextCandidate, report.candidate, 'Context candidate changed');
  assert(plan.slots.length === rows.length && new Set(plan.slots.map(s => s.slotId)).size === rows.length, 'Slot inventory mismatch');
  const contexts = [];
  for (const [index, row] of rows.entries()) {
    const slot = plan.slots[index];
    assert(slot.queryId === row.query && slot.arm === row.arm && slot.packingFormat === row.packingFormat
      && slot.slotId === String(index).padStart(5, '0'), 'Slot order or arm changed');
    const context = readPinned(directory, slot.context), request = readPinned(directory, slot.request);
    verifyContext(context, row, slot.context.digest);
    assert.equal(hashJson(context.messages), slot.contextDigest, 'Frozen context mismatch');
    assert.deepEqual(request, requestFor(plan.settings, row.question, context.messages), 'Request differs from DCS input');
    assert.equal(hashJson(request.input), slot.inputDigest, 'Input digest mismatch');
    assert.equal(hashJson(request), slot.requestDigest, 'Request digest mismatch');
    contexts.push(context);
  }
  for (let i = 0; i < contexts.length; i += 2)
    assert.deepEqual(contexts[i].selected, contexts[i + 1].selected, 'Paired source pins changed');
  return plan;
}

/** A caller must archive the actual transport request and raw reply, not its summary. */
export function verifyPairedAnswerResults(directory, manifestPin, expectedPlanPin, expectedCandidate, dispatch) {
  const plan = verifyPairedAnswerInputs(directory, expectedPlanPin, expectedCandidate);
  const manifest = readPinned(directory, manifestPin);
  assert(manifest.schema === 'RagPairedAnswerResults/v1' && manifest.driven_by === 'agent'
    && manifest.candidate === expectedCandidate && isDeepStrictEqual(manifest.plan, expectedPlanPin), 'Answer manifest identity mismatch');
  const live = manifest.providerEvidence === 'live-provider';
  if (live) {
    assert(dispatch && isDeepStrictEqual(manifest.dispatch, dispatch.pin) && manifest.runId === dispatch.runId,
      'Live evidence requires a bound dispatcher receipt');
  } else {
    assert.equal(manifest.providerEvidence, 'scripted-provider', 'Invalid provider evidence');
    assert(!dispatch, 'A live dispatch cannot use scripted results');
  }
  assert(Array.isArray(manifest.receipts)
    && (live ? manifest.receipts.length <= plan.slots.length : manifest.receipts.length === plan.slots.length),
  'Incomplete result inventory');
  const seen = new Set(), responseIds = new Set(), clientRequestIds = new Set(), rows = [];
  for (const [index, pin] of manifest.receipts.entries()) {
    const receipt = readPinned(directory, pin), slot = plan.slots.find(s => s.slotId === receipt.slotId);
    assert(slot && !seen.has(slot.slotId), 'Duplicate or unknown result'); seen.add(slot.slotId);
    if (live) assert.equal(slot.slotId, plan.slots[index].slotId, 'Live result order changed');
    assert(receipt.candidate === expectedCandidate && receipt.planDigest === expectedPlanPin.digest
      && receipt.requestDigest === slot.requestDigest && receipt.inputDigest === slot.inputDigest,
    'Answer request identity mismatch');
    assert(Number.isSafeInteger(receipt.startedAt) && receipt.startedAt >= plan.createdAt, 'Request predates freeze');
    assert(receipt.startedAt <= Date.now(), 'Request start is in the future');
    assert(typeof receipt.clientRequestId === 'string' && receipt.clientRequestId.trim(), 'Missing request id');
    assert(!clientRequestIds.has(receipt.clientRequestId), 'Request id reused'); clientRequestIds.add(receipt.clientRequestId);
    // The shared transport sends JSON.stringify(body); bind those exact bytes.
    // Parsing alone would erase duplicate JSON keys before the comparison.
    assert.equal(receipt.request?.digest, slot.requestDigest, 'Actual request changed: wire bytes');
    const actualRequest = readPinned(directory, receipt.request);
    assert.equal(hashJson(actualRequest), slot.requestDigest, 'Actual request changed');
    assert.equal(hashJson(actualRequest.input), slot.inputDigest, 'Actual input changed');
    if (receipt.status === 'unknown' || receipt.status === 'started') {
      assert(receipt.response == null && receipt.answer == null, 'Unknown request claimed response evidence');
      if (live) dispatch.verify(receipt, slot, null, null);
      rows.push({ slotId: slot.slotId, status: 'unknown', usage: null, actualModel: null });
      continue;
    }
    const raw = readPinned(directory, receipt.response), response = parseResponsesReply(raw);
    assert(!responseIds.has(response.id), 'Provider response id reused'); responseIds.add(response.id);
    assert.equal(response.model, plan.settings.expectedResponseModel, 'Actual response model changed');
    assert.equal(response.status, receipt.status, 'Response status changed');
    assert(Number.isSafeInteger(receipt.completedAt) && receipt.completedAt >= receipt.startedAt, 'Invalid completion time');
    assert(receipt.completedAt <= Date.now(), 'Request completion is in the future');
    const answer = readPinned(directory, receipt.answer);
    assert(answer.text === response.text && answer.textDigest === sha256(response.text), 'Answer differs from provider response');
    if (live) dispatch.verify(receipt, slot, response, raw);
    rows.push({ slotId: slot.slotId, status: response.status, actualModel: response.model,
      usage: response.usage, complete: response.status === 'completed' && response.text.trim().length > 0 && !response.functionCalls.length });
  }
  if (live) {
    for (const slot of plan.slots.slice(rows.length)) {
      dispatch.verify(null, slot, null, null);
      rows.push({ slotId: slot.slotId, status: 'not-dispatched', usage: null, actualModel: null });
    }
  }
  return { schema: 'RagPairedAnswerReadback/v1', driven_by: 'agent', candidate: expectedCandidate,
    planDigest: expectedPlanPin.digest, providerEvidence: manifest.providerEvidence, rows,
    status: rows.every(r => r.complete && r.usage) ? 'complete' : 'partial', promotion: false };
}
