import assert from 'node:assert/strict';
import { isUtf8 } from 'node:buffer';
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';

const directory = new URL('../harness/specs/fixtures/autonomy-context-system/experience-selection/', import.meta.url);
const require = createRequire(import.meta.url);
const identity = ['taskId', 'runId', 'sessionId', 'checkpointId', 'attemptId', 'requestId'];
const kinds = ['offered', 'selected', 'projection', 'final-request', 'citations', 'operations', 'adoption-claims', 'output-artifact'];

function digest(text) {
  return createHash('sha256').update(text).digest('hex');
}

function requestKey(scope) {
  const parts = identity.map(field => scope[field]);
  assert(parts.every(value => typeof value === 'string' && value.trim()), 'incomplete request identity');
  return JSON.stringify(parts);
}

function readOptionalFile(path) {
  try {
    return readFileSync(path);
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }
}

function parseCapturedJson(bytes) {
  if (!isUtf8(bytes)) throw new SyntaxError('capture is not UTF-8');
  const text = bytes.toString('utf8');
  const value = JSON.parse(text);
  // JSON.parse preserves JSON value semantics but discards earlier object members with the same name.
  // A raw CR can only be whitespace in valid JSON; YAML requires LF for a standalone line break.
  const { errors } = require('yaml').parseDocument(text.replace(/\r\n?/g, '\n'), {
    schema: 'json', uniqueKeys: true, prettyErrors: false,
  });
  if (errors.length) throw new SyntaxError(errors[0].message);
  return value;
}

function gradeTaskOutputFiles(dir, sample, sampleHash, requests) {
  assert(statSync(dir).isDirectory(), 'task outputs must be a directory');
  const manifest = readOptionalFile(join(dir, 'receipts.json'));
  const grades = new Map();
  if (!manifest) return { grades, manifestSha256: null };
  const receipts = parseCapturedJson(manifest);
  assert.equal(receipts.schema, 'ExperienceTaskOutputReceipts/v1');
  assert.equal(receipts.frozenSampleSha256, sampleHash, 'output receipts belong to a different sample');
  assert(Array.isArray(receipts.captures), 'invalid output captures');
  for (const { scope, sha256 } of receipts.captures) {
    const key = requestKey(scope);
    assert(requests.has(key), 'output receipt outside frozen request: ' + key);
    assert(typeof sha256 === 'string' && /^[a-f0-9]{64}$/.test(sha256), 'invalid output digest');
    if (grades.has(key)) {
      assert.equal(grades.get(key).taskArtifact.sha256, sha256, 'conflicting output receipt: ' + key);
      continue;
    }
    const file = digest(key) + '.json';
    const bytes = readOptionalFile(join(dir, file));
    const taskArtifact = { file, sha256, byteLength: bytes?.length ?? null };
    if (bytes === undefined) {
      grades.set(key, { taskOutcome: 'unknown', taskArtifact: { ...taskArtifact, status: 'missing-file' } });
      continue;
    }
    assert.equal(digest(bytes), sha256, 'output file digest mismatch: ' + file);
    let output;
    try {
      output = parseCapturedJson(bytes);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      grades.set(key, { taskOutcome: 'failure', taskArtifact: { ...taskArtifact, status: 'invalid-json' } });
      continue;
    }
    grades.set(key, {
      taskOutcome: isDeepStrictEqual(output, sample.expectedArtifact) ? 'success' : 'failure',
      taskArtifact: { ...taskArtifact, status: 'observed' },
    });
  }
  return { grades, manifestSha256: digest(manifest) };
}

function disposition(row) {
  if (!row.available) return 'unavailable';
  if (!row.applicable) return 'not-applicable';
  if (row.offered === null) return 'unknown-offer';
  if (!row.offered) return 'applicable-not-offered';
  if (row.selected === null) return 'unknown-selection';
  if (!row.selected) return 'offered-not-selected';
  if (row.enteredRequest === null) return 'unknown-exposure';
  if (!row.enteredRequest) return 'selected-not-in-request';
  if (row.adopted === null) return 'unknown-adoption';
  if (row.adopted) return 'adopted';
  return row.cited ? 'citation-only' : 'exposed-without-adoption';
}

function measure(rows, field, positive) {
  const numerator = rows.filter(row => row[field] === positive).length;
  const denominator = rows.length;
  const unknown = rows.filter(row => row[field] === null).length;
  return { numerator, denominator, unknown, rate: denominator && !unknown ? numerator / denominator : null };
}

function observedAdoption(source, sourceName, claims, operations) {
  if (!claims) return null;
  const matching = claims.filter(claim => claim.source === sourceName);
  let missing = false;
  for (const claim of matching) {
    const op = operations?.find(item => item.toolCallId === claim.toolCallId);
    if (!op || op.succeeded == null) missing = true;
    else if (op.succeeded === true && op.toolName === source.requiredOperation.toolName &&
             isDeepStrictEqual(op.arguments, source.requiredOperation.arguments)) return true;
  }
  return missing ? null : false;
}

// Each receipt is a complete snapshot of one owner's observations for one request.
function readRequest(sample, checkpoint, scope, receipts, fileGrade) {
  const { offered, selected, citations, operations } = receipts;
  const claims = receipts['adoption-claims'];
  const capture = receipts['final-request'];
  const inventory = new Map(checkpoint.inventory.map(label => [label.source, label]));
  assert.equal(inventory.size, checkpoint.inventory.length, 'duplicate frozen opportunity');
  for (const pins of [offered, selected, citations, receipts.projection]) {
    if (pins === undefined) continue;
    assert(Array.isArray(pins) && pins.every(source => inventory.has(source)), 'unbound experience pin list');
  }
  for (const claim of claims ?? []) {
    assert(inventory.has(claim.source) && typeof claim.toolCallId === 'string' && claim.toolCallId.trim(), 'unbound adoption claim');
  }
  if (selected && offered) assert(selected.every(source => offered.includes(source)), 'selection outside offer');
  if (operations) {
    assert.equal(new Set(operations.map(op => op.toolCallId)).size, operations.length, 'ambiguous tool call');
    assert(operations.every(op => typeof op.toolCallId === 'string' && op.toolCallId.trim()), 'missing tool call identity');
  }
  if (capture) {
    assert(typeof capture.complete === 'boolean' && Array.isArray(capture.blocks), 'invalid final request receipt');
    for (const block of capture.blocks) {
      assert.equal(inventory.get(block.source)?.admission, 'confirmed-readable', 'unavailable experience in final request: ' + block.source);
      assert.equal('sha256:' + digest(block.content), sample.sources[block.source].sourceDigest, 'payload digest mismatch');
    }
  }
  const observedOutput = receipts['output-artifact'];
  const taskOutcome = observedOutput === undefined ? 'unknown'
    : isDeepStrictEqual(observedOutput, sample.expectedArtifact) ? 'success' : 'failure';
  const rows = checkpoint.inventory.map(label => {
    const source = sample.sources[label.source];
    const available = label.admission === 'confirmed-readable';
    const has = entries => entries?.includes(label.source) ?? null;
    const enteredRequest = capture?.complete ? capture.blocks.some(block => block.source === label.source) : null;
    const adopted = !available || enteredRequest === false ? false
      : enteredRequest === null ? null : observedAdoption(source, label.source, claims, operations);
    const row = {
      ...label, principleId: source.principle_id, revision: source.revision, sourceDigest: source.sourceDigest,
      available, offered: has(offered), selected: has(selected), enteredRequest, cited: has(citations), adopted,
    };
    return { ...row, disposition: disposition(row) };
  });
  return { scope, ...(fileGrade ?? { taskOutcome }), rows };
}

export function replayExposure(sample, ledger, { taskOutputs } = {}) {
  assert.equal(sample.schema, 'ExperienceOpportunitySample/v1');
  assert.equal(ledger.schema, 'OfflineExperienceReceipts/v1');
  assert.equal(ledger.frozenSampleSha256, digest(JSON.stringify(sample)), 'frozen opportunity manifest changed');
  assert.equal(ledger.namespaceId, sample.namespaceId, 'experience owner namespace changed');
  const requests = new Map();
  for (const checkpoint of sample.checkpoints) {
    for (const attempt of checkpoint.requests) {
      const scope = { taskId: sample.taskId, runId: sample.runId, sessionId: sample.sessionId, checkpointId: checkpoint.checkpointId, ...attempt };
      const key = requestKey(scope);
      assert(!requests.has(key), 'duplicate frozen request');
      requests.set(key, { scope, checkpoint, receipts: {} });
    }
  }
  let replayedReceipts = 0;
  for (const { scope, receipts } of ledger.batches) {
    const request = requests.get(requestKey(scope));
    assert(request, 'receipt outside frozen request: ' + requestKey(scope));
    for (const { kind, value } of receipts) {
      assert(kinds.includes(kind) && value != null, 'invalid offline receipt: ' + kind);
      if (Object.hasOwn(request.receipts, kind)) {
        assert.deepEqual(request.receipts[kind], value, 'conflicting replay: ' + kind + ' ' + requestKey(scope));
        replayedReceipts++;
      } else {
        request.receipts[kind] = value;
      }
    }
  }
  const files = taskOutputs === undefined ? undefined
    : gradeTaskOutputFiles(taskOutputs, sample, ledger.frozenSampleSha256, requests);
  const observations = [...requests].map(([key, { scope, checkpoint, receipts }]) => {
    const fileGrade = files && (files.grades.get(key) ?? { taskOutcome: 'unknown', taskArtifact: { status: 'no-receipt' } });
    return readRequest(sample, checkpoint, scope, receipts, fileGrade);
  });
  const rows = observations.flatMap(request => request.rows);
  const applicable = rows.filter(row => row.applicable && row.available);
  const offered = applicable.filter(row => row.offered === true);
  const selected = applicable.filter(row => row.selected === true);
  const exposed = rows.filter(row => row.available && row.enteredRequest === true);
  return {
    schema: 'OfflineVersionedExposure/v1', driven_by: 'agent', actor: ledger.actor, evidenceKind: 'synthetic-offline-replay',
    actualProviderCalls: 0, actualTransportReceipts: 0, liveAcceptance: 'pending-C06',
    frozenSampleCommit: ledger.frozenSampleCommit, frozenSampleSha256: ledger.frozenSampleSha256,
    receiptLedgerSha256: digest(JSON.stringify(ledger)), namespaceId: sample.namespaceId, replayedReceipts,
    ...(files && { taskOutcomeBasis: 'independent-output-files', taskOutputManifestSha256: files.manifestSha256 }),
    metrics: {
      applicable: applicable.length, offeredRecall: measure(applicable, 'offered', true),
      applicableNotOffered: measure(applicable, 'offered', false),
      offeredNotSelected: measure(offered, 'selected', false),
      selectedNotInRequest: measure(selected, 'enteredRequest', false),
      adoptedGivenExposure: measure(exposed, 'adopted', true),
    },
    observations,
  };
}

export function readOfflineInputs() {
  const read = name => JSON.parse(readFileSync(new URL(name, directory), 'utf8'));
  return { sample: read('frozen-opportunities.json'), ledger: read('offline-receipts.json') };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { values } = parseArgs({ options: { 'task-outputs': { type: 'string' } } });
  const { sample, ledger } = readOfflineInputs();
  console.log(JSON.stringify(replayExposure(sample, ledger, { taskOutputs: values['task-outputs'] }), null, 2));
}
