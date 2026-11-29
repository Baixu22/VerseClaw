// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createResponsesProvider } from '../../scripts/lib/rsi-responses-provider.mjs';
import { dispatchPairedAnswers } from '../../scripts/lib/project-rag-paired-dispatch';
import { jsonBytes, sha256 } from '../../scripts/lib/project-rag-corpus.mjs';
import {
  preparePairedAnswerInputs,
  preparePairedAnswersFromRepository,
  verifyPairedAnswerInputs,
  verifyPairedAnswerResults,
} from '../../scripts/lib/project-rag-paired-answers.mjs';
import type { RagPairedAnswerSettings } from '../../scripts/lib/project-rag-paired-answers.mjs';

const candidate = 'a'.repeat(40);
const profile = 'adjacent-structure-v1';
const arms = [profile, profile + '-source-deduplicated-v1'];
const formatByArm: Record<string, string> = { [arms[0]]: 'full-v1', [arms[1]]: 'source-deduplicated-v1' };
const settings = { model: 'ccs-ai/gpt-6.1-sol', expectedResponseModel: 'ccs-ai/gpt-6.1-sol',
  instructions: 'Answer only from the supplied evidence.', maxOutputTokens: 512 } satisfies RagPairedAnswerSettings;
const tempRoots: string[] = [];
type TestPin = { path: string; digest: string };
type TestReceipt = {
  [key: string]: unknown;
  request: TestPin;
  response: TestPin | null;
  answer: TestPin | null;
  status: string;
  completedAt?: number;
};

afterEach(() => {
  for (const root of tempRoots.splice(0)) rmSync(root, { recursive: true, force: true });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function writeBytes(root: string, path: string, bytes: Buffer) {
  const target = join(root, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, bytes, { flag: 'wx' });
  return { path, digest: sha256(bytes) };
}

function writeJson(root: string, path: string, value: unknown) {
  return writeBytes(root, path, jsonBytes(value));
}

function replaceJson(root: string, pin: { path: string }, value: unknown) {
  const bytes = jsonBytes(value);
  writeFileSync(join(root, pin.path), bytes);
  return { path: pin.path, digest: sha256(bytes) };
}

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'g2-paired-answers-'));
  tempRoots.push(root);
  const reportRoot = join(root, 'context-experiment');
  mkdirSync(reportRoot);
  const sourceBytes = Buffer.from('标题：证据来源\r\n状态：已确认 🙂\r\n');
  const sourceRef = { schema: 'SourceRef/v2', domain: 'wiki', authorityId: 'wiki-owner',
    namespaceId: 'rag-test-space', subjectId: 'concepts/source.md', revision: '7',
    sourceDigest: sha256(sourceBytes), policyEpoch: sha256('read-policy-v7'),
    locator: { coordinateSpace: 'raw-source-utf8-v1', startByte: 0, endByteExclusive: sourceBytes.length,
      startLine: 1, endLine: 2 } };
  const queries = ['QA-01-2', 'QA-06-2'];
  const rows: Record<string, unknown>[] = [];
  const profiles = arms.map(arm => ({ arm, packingFormat: formatByArm[arm],
    profile: { version: 'markdown-adjacent-structure-v1', maxPerParent: 2 } }));

  for (const query of queries) {
    const question = query === 'QA-01-2' ? '标题里的状态是什么？' : '原文中的 emoji 是什么？';
    for (const arm of arms) {
      const packingFormat = formatByArm[arm];
      const body = sourceBytes.toString('utf8');
      const messages = [{ role: 'user', content: (arm === arms[0] ? '证据块：\r\n' : '证据：\r\n') + body }];
      const citation = { sourceRef, chunkDigest: sha256(sourceBytes), sourceDigest: sourceRef.sourceDigest,
        retainedBodyChars: sourceBytes.toString('utf8').length, retainedBodyUtf8Bytes: sourceBytes.length };
      const units = messages.map((message, ordinal) => ({ unitId: query + '-' + ordinal,
        projectionDigest: sha256(message.content), retainedChars: message.content.length,
        retainedUtf8Bytes: Buffer.byteLength(message.content), citations: [citation] }));
      const selected = [{ sourceRef, chunkId: query + '-source-1' }];
      const context = { schema: 'PairedAnswerContext/v1', packingFormat, messages, selected,
        retained: { schema: 'RetainedEvidenceManifest/v1', units,
          retainedChars: units.reduce((sum, unit) => sum + unit.retainedChars, 0),
          retainedUtf8Bytes: units.reduce((sum, unit) => sum + unit.retainedUtf8Bytes, 0) } };
      const armDirectory = join(reportRoot, arm);
      mkdirSync(armDirectory, { recursive: true });
      const contextBytes = jsonBytes(context);
      writeFileSync(join(armDirectory, query + '.json'), contextBytes, { flag: 'wx' });
      rows.push({ arm, query, question, split: 'held-out', familyId: query, baselineArm: profile, packingFormat,
        selected, contextDigest: sha256(JSON.stringify(messages)), contextArtifactDigest: sha256(contextBytes),
        retainedChars: context.retained.retainedChars });
    }
  }

  const reportPath = join(reportRoot, 'report.json');
  writeFileSync(reportPath, jsonBytes({ schema: 'RagEvidenceUnitExperiment/v1', driven_by: 'agent',
    sourceDirty: false, candidate, budget: { candidateK: 80, finalK: 6, maxPerParent: 2, dcsChars: 6000 },
    profiles, rows }), { flag: 'wx' });
  const reportDigest = sha256(readFileSync(reportPath));
  const output = join(root, 'prepared');
  const prepared = preparePairedAnswerInputs({ reportPath, reportDigest, output, candidate,
    actor: 'paired-answer-test', settings });
  return { root: output, prepared, reportPath, queries, arms };
}

function repositoryFixture() {
  const f = fixture(), repository = join(dirname(f.root), 'repository');
  mkdirSync(repository);
  const hooks = join(repository, '.git', 'empty-hooks');
  const git = (...args: string[]) => execFileSync('git', ['-C', repository,
    '-c', `core.hooksPath=${hooks}`, '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' }).trim();
  git('init', '--quiet');
  git('config', 'user.name', 'Paired input fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  git('config', 'core.autocrlf', 'false');
  git('config', 'core.symlinks', 'false');
  const source = 'tracked source\n';
  writeFileSync(join(repository, 'input.txt'), source);
  writeFileSync(join(repository, '.gitignore'), 'ignored.txt\n');
  git('add', 'input.txt', '.gitignore'); git('commit', '--quiet', '-m', 'source fixture');
  const contextCandidate = git('rev-parse', 'HEAD');
  const configFor = (sourceDigests: Record<string, string> = { 'input.txt': sha256(source) }) => {
    const report = JSON.parse(readFileSync(f.reportPath, 'utf8'));
    Object.assign(report, { candidate: contextCandidate, sourceDigests, providerRequests: 0, generationRequests: 0 });
    writeFileSync(f.reportPath, jsonBytes(report));
    return { reportPath: f.reportPath, reportDigest: sha256(readFileSync(f.reportPath)), actor: 'repository-test', settings };
  };
  return { ...f, repository, git, source, contextCandidate, configFor, output: join(dirname(f.root), 'repository-prepared') };
}

function rawPayload(id: string, text: string, overrides: Record<string, unknown> = {}) {
  return { id, model: settings.expectedResponseModel, status: 'completed',
    output: [{ type: 'message', content: [{ type: 'output_text', text }] }],
    usage: { input_tokens: 12, output_tokens: 4, total_tokens: 16 }, ...overrides };
}

async function scriptedRun(f: ReturnType<typeof fixture>, options: {
  responseId?: (index: number) => string;
  actualModel?: string;
  omitUsageAt?: number;
} = {}) {
  const captures: Array<{ requestBytes: string; responseBytes: string }> = [];
  let index = 0;
  const provider = createResponsesProvider({ endpoint: 'https://provider.example/v1/responses',
    model: settings.model, apiKey: 'scripted-provider-token', timeoutMs: 1000,
    maxOutputTokens: settings.maxOutputTokens, tools: [],
    transport: async (_url, init) => {
      const slotIndex = index++, requestBytes = String(init.body);
      const payload = rawPayload(options.responseId?.(slotIndex) ?? ('response-' + slotIndex),
        '答案-' + slotIndex, { model: options.actualModel ?? settings.expectedResponseModel,
          ...(options.omitUsageAt === slotIndex ? { usage: undefined } : {}) });
      const responseBytes = JSON.stringify(payload);
      captures.push({ requestBytes, responseBytes });
      return new Response(responseBytes, { status: 200, headers: { 'content-type': 'application/json' } });
    } });
  const receiptPins: Array<{ path: string; digest: string }> = [];
  for (const [slotIndex, slot] of f.prepared.plan.slots.entries()) {
    const request = JSON.parse(readFileSync(join(f.root, slot.request.path), 'utf8'));
    const result = await provider({ instructions: request.instructions, input: request.input });
    const captured = captures[slotIndex];
    const requestPin = writeBytes(f.root, 'actual/requests/' + slot.slotId + '.json', Buffer.from(captured.requestBytes));
    const responsePin = writeBytes(f.root, 'actual/responses/' + slot.slotId + '.json', Buffer.from(captured.responseBytes));
    const answerPin = writeJson(f.root, 'actual/answers/' + slot.slotId + '.json',
      { text: result.response.text, textDigest: sha256(result.response.text) });
    const startedAt = Date.now();
    const receipt = { slotId: slot.slotId, candidate, planDigest: f.prepared.pin.digest,
      requestDigest: slot.requestDigest, inputDigest: slot.inputDigest, startedAt, completedAt: startedAt,
      clientRequestId: 'scripted-' + slot.slotId, status: result.response.status,
      request: requestPin, response: responsePin, answer: answerPin };
    receiptPins.push(writeJson(f.root, 'receipts/' + slot.slotId + '.json', receipt));
  }
  const manifest = { schema: 'RagPairedAnswerResults/v1', driven_by: 'agent', candidate,
    plan: f.prepared.pin, providerEvidence: 'scripted-provider', receipts: receiptPins };
  const manifestPin = writeJson(f.root, 'results.json', manifest);
  return { manifest, manifestPin, captures, provider };
}

function repinReceipt(f: ReturnType<typeof fixture>, run: Awaited<ReturnType<typeof scriptedRun>>,
  index: number, change: (receipt: TestReceipt) => void) {
  const receiptPin = run.manifest.receipts[index];
  const path = join(f.root, receiptPin.path);
  const receipt = JSON.parse(readFileSync(path, 'utf8')) as TestReceipt;
  change(receipt);
  run.manifest.receipts[index] = replaceJson(f.root, receiptPin, receipt);
  run.manifestPin = replaceJson(f.root, run.manifestPin, run.manifest);
}

describe('paired Project RAG answer freeze and readback', () => {
  it('freezes interleaved two-question requests without dispatching fetch', () => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const f = fixture();

    expect(f.prepared.plan.slots.map(slot => [slot.queryId, slot.arm])).toEqual([
      ['QA-01-2', arms[0]], ['QA-01-2', arms[1]], ['QA-06-2', arms[1]], ['QA-06-2', arms[0]],
    ]);
    expect(fetch).not.toHaveBeenCalled();
    expect(verifyPairedAnswerInputs(f.root, f.prepared.pin, candidate)).toEqual(f.prepared.plan);

    for (const slot of f.prepared.plan.slots) {
      const request = JSON.parse(readFileSync(join(f.root, slot.request.path), 'utf8'));
      expect(request.model).toBe(settings.model);
      expect(request.input[0]).toEqual({ role: 'user', content: slot.queryId === 'QA-01-2'
        ? '标题里的状态是什么？' : '原文中的 emoji 是什么？' });
      expect(request.input.at(-1).content).toContain('🙂');
      expect(request.input.at(-1).content).toContain('\r\n');
      expect(slot.inputDigest).toBe(sha256(JSON.stringify(request.input)));
      expect(slot.requestDigest).toBe(sha256(JSON.stringify(request)));
    }
  });

  it('captures the actual Responses-provider wire body and raw reply for readback', async () => {
    const f = fixture(), run = await scriptedRun(f);
    expect(run.captures).toHaveLength(4);
    for (const [index, slot] of f.prepared.plan.slots.entries()) {
      expect(JSON.parse(run.captures[index].requestBytes)).toEqual(
        JSON.parse(readFileSync(join(f.root, slot.request.path), 'utf8')));
      expect(JSON.parse(run.captures[index].responseBytes).model).toBe(settings.expectedResponseModel);
      expect(run.captures[index].requestBytes).not.toContain('scripted-provider-token');
    }
    const result = verifyPairedAnswerResults(f.root, run.manifestPin, f.prepared.pin, candidate);
    expect(result.status).toBe('complete');
    expect(result.rows).toHaveLength(4);
  });

  it('denies an unbound dispatch plan before invoking the provider', async () => {
    const f = fixture();
    const send = vi.fn();
    vi.stubGlobal('fetch', send);
    const approved = writeJson(f.root, 'approval.json', {
      schema: 'RagPairedAnswerDispatch/v1', candidate, planDigest: sha256('different plan'),
    });
    await expect(dispatchPairedAnswers({
      repository: f.root, directory: f.root, planDigest: f.prepared.pin.digest, candidate,
      dispatchPath: join(f.root, approved.path), dispatchDigest: approved.digest,
    })).rejects.toThrow('Dispatch scope does not match the paired plan');
    expect(send).not.toHaveBeenCalled();
  });

  it('calls the admission hook before transport and records the original response body', async () => {
    const raw = JSON.stringify(rawPayload('transport-1', '答案'));
    const transport = vi.fn(async (_url: string, _init: RequestInit) => new Response(raw));
    const beforeSend = vi.fn();
    const onResponseBody = vi.fn();
    const send = createResponsesProvider({ endpoint: 'https://provider.example/v1/responses',
      model: settings.model, apiKey: 'fixture', timeoutMs: 1000, maxOutputTokens: settings.maxOutputTokens,
      transport, beforeSend, onResponseBody });
    beforeSend.mockRejectedValueOnce(new Error('scope withdrawn'));
    await expect(send({ instructions: settings.instructions, input: 'question' })).rejects.toThrow();
    expect(transport).not.toHaveBeenCalled();
    await send({ instructions: settings.instructions, input: 'question', clientRequestId: 'request-2' });
    const [, init] = transport.mock.calls[0];
    expect(init.body).toBe(beforeSend.mock.calls[1][0].body);
    expect(new Headers(init.headers).get('x-client-request-id')).toBe('request-2');
    expect(onResponseBody).toHaveBeenCalledExactlyOnceWith(raw);
  });

  it('requires spend-owner verification for any live manifest', async () => {
    const f = fixture(), run = await scriptedRun(f);
    const relabelled = replaceJson(f.root, run.manifestPin, { ...run.manifest, providerEvidence: 'live-provider' });
    expect(() => verifyPairedAnswerResults(f.root, relabelled, f.prepared.pin, candidate))
      .toThrow('Live evidence requires a bound dispatcher receipt');
  });

  it('rejects an altered actual request after its receipt pin is refreshed', async () => {
    const f = fixture(), run = await scriptedRun(f);
    repinReceipt(f, run, 0, receipt => {
      const actual = JSON.parse(readFileSync(join(f.root, receipt.request.path), 'utf8'));
      actual.max_output_tokens += 1;
      receipt.request = writeJson(f.root, 'tampered/actual-request.json', actual);
    });
    expect(() => verifyPairedAnswerResults(f.root, run.manifestPin, f.prepared.pin, candidate))
      .toThrow('Actual request changed');
  });

  it('rejects duplicate input keys in actual wire bytes even when JSON parsing restores the expected object', async () => {
    const f = fixture(), run = await scriptedRun(f);
    repinReceipt(f, run, 0, receipt => {
      const wire = readFileSync(join(f.root, receipt.request.path), 'utf8');
      const duplicate = wire.replace('"input":', '"input":[{"role":"user","content":"substituted"}],"input":');
      expect(JSON.parse(duplicate)).toEqual(JSON.parse(wire));
      receipt.request = writeBytes(f.root, 'tampered/duplicate-input.json', Buffer.from(duplicate));
    });
    expect(() => verifyPairedAnswerResults(f.root, run.manifestPin, f.prepared.pin, candidate)).toThrow('Actual request changed');
  });

  it('rejects model drift and a repinned answer changed after the response', async () => {
    const modelFixture = fixture(), drift = await scriptedRun(modelFixture, { actualModel: 'other-model' });
    expect(() => verifyPairedAnswerResults(modelFixture.root, drift.manifestPin, modelFixture.prepared.pin, candidate))
      .toThrow('Actual response model changed');

    const answerFixture = fixture(), run = await scriptedRun(answerFixture);
    repinReceipt(answerFixture, run, 0, receipt => {
      if (!receipt.answer) throw new Error('Fixture answer is missing');
      const answer = JSON.parse(readFileSync(join(answerFixture.root, receipt.answer.path), 'utf8'));
      answer.text = '篡改后的答案'; answer.textDigest = sha256(answer.text);
      receipt.answer = writeJson(answerFixture.root, 'tampered/answer.json', answer);
    });
    expect(() => verifyPairedAnswerResults(answerFixture.root, run.manifestPin, answerFixture.prepared.pin, candidate))
      .toThrow('Answer differs from provider response');
  });

  it('keeps unknown requests and missing usage partial', async () => {
    const unknownFixture = fixture(), unknown = await scriptedRun(unknownFixture);
    repinReceipt(unknownFixture, unknown, 0, receipt => {
      receipt.status = 'unknown'; receipt.response = null; receipt.answer = null; delete receipt.completedAt;
    });
    const unknownReadback = verifyPairedAnswerResults(unknownFixture.root, unknown.manifestPin,
      unknownFixture.prepared.pin, candidate);
    expect(unknownReadback.status).toBe('partial');
    expect(unknownReadback.rows[0]).toMatchObject({ status: 'unknown', usage: null });

    const usageFixture = fixture(), missing = await scriptedRun(usageFixture, { omitUsageAt: 1 });
    const usageReadback = verifyPairedAnswerResults(usageFixture.root, missing.manifestPin,
      usageFixture.prepared.pin, candidate);
    expect(usageReadback.status).toBe('partial');
    expect(usageReadback.rows[1].usage).toBeNull();
  });

  it('rejects missing and duplicate slot receipts', async () => {
    const missingFixture = fixture(), missing = await scriptedRun(missingFixture);
    missing.manifest.receipts.pop();
    missing.manifestPin = replaceJson(missingFixture.root, missing.manifestPin, missing.manifest);
    expect(() => verifyPairedAnswerResults(missingFixture.root, missing.manifestPin,
      missingFixture.prepared.pin, candidate)).toThrow('Incomplete result inventory');

    const duplicateFixture = fixture(), duplicate = await scriptedRun(duplicateFixture);
    duplicate.manifest.receipts[1] = duplicate.manifest.receipts[0];
    duplicate.manifestPin = replaceJson(duplicateFixture.root, duplicate.manifestPin, duplicate.manifest);
    expect(() => verifyPairedAnswerResults(duplicateFixture.root, duplicate.manifestPin,
      duplicateFixture.prepared.pin, candidate)).toThrow('Duplicate or unknown result');
  });

  it('rejects a provider response id reused across slots', async () => {
    const f = fixture(), run = await scriptedRun(f, { responseId: () => 'reused-response-id' });
    expect(() => verifyPairedAnswerResults(f.root, run.manifestPin, f.prepared.pin, candidate)).toThrow();
  });

  it('rejects a scripted package relabelled as live without dispatcher evidence', async () => {
    const f = fixture(), run = await scriptedRun(f);
    run.manifest.providerEvidence = 'live-provider';
    run.manifestPin = replaceJson(f.root, run.manifestPin, run.manifest);
    expect(() => verifyPairedAnswerResults(f.root, run.manifestPin, f.prepared.pin, candidate))
      .toThrow('bound dispatcher receipt');
  });

  it('rejects paired inputs replaced together with their result-level digest declarations', () => {
    const f = fixture();
    const slot = f.prepared.plan.slots[0];
    const request = JSON.parse(readFileSync(join(f.root, slot.request.path), 'utf8'));
    request.input[1].content = '替换后的证据';
    slot.request = replaceJson(f.root, slot.request, request);
    slot.inputDigest = sha256(JSON.stringify(request.input));
    slot.requestDigest = sha256(JSON.stringify(request));
    const newPin = replaceJson(f.root, f.prepared.pin, f.prepared.plan);
    expect(() => verifyPairedAnswerInputs(f.root, newPin, candidate)).toThrow('Request differs from DCS input');
  });

  it('rejects an artifact path outside the frozen package', () => {
    const f = fixture();
    f.prepared.plan.slots[0].request = { path: '../context-experiment/report.json',
      digest: sha256(readFileSync(f.reportPath)) };
    const pin = replaceJson(f.root, f.prepared.pin, f.prepared.plan);
    expect(() => verifyPairedAnswerInputs(f.root, pin, candidate)).toThrow('escaped package');
  });

  it('rejects source pins substituted in both context files while their message text stays unchanged', () => {
    const f = fixture();
    for (const arm of arms) {
      const path = join(dirname(f.reportPath), arm, 'QA-01-2.json');
      const context = JSON.parse(readFileSync(path, 'utf8'));
      context.selected[0].sourceRef.namespaceId = 'substituted-owner';
      context.retained.units[0].citations[0].sourceRef.namespaceId = 'substituted-owner';
      writeFileSync(path, jsonBytes(context));
    }
    expect(() => preparePairedAnswerInputs({ reportPath: f.reportPath, reportDigest: sha256(readFileSync(f.reportPath)),
      output: join(dirname(f.root), 'substituted'), candidate, actor: 'test', settings })).toThrow('Context artifact changed');
  });
});

describe('paired answer CLI repository admission', () => {
  it('binds tracked source bytes while distinguishing the context and generation commits', () => {
    const f = repositoryFixture(), config = f.configFor();
    writeFileSync(join(f.repository, 'notes.md'), 'evidence-only descendant');
    f.git('add', 'notes.md'); f.git('commit', '--quiet', '-m', 'descendant fixture');
    const result = preparePairedAnswersFromRepository(f.repository, config, f.output);
    expect(result.plan.candidate).toBe(f.git('rev-parse', 'HEAD'));
    expect(result.plan.contextCandidate).toBe(f.contextCandidate);
    expect(result.plan.candidate).not.toBe(result.plan.contextCandidate);
    expect(result.plan.slots).toHaveLength(4);
    expect(verifyPairedAnswerInputs(f.output, result.pin, result.plan.candidate)).toEqual(result.plan);
  });

  it.each(['ignored.txt', 'untracked.txt'])('rejects %s as a candidate source', name => {
    const f = repositoryFixture();
    writeFileSync(join(f.repository, name), 'not a candidate blob');
    const config = f.configFor({ [name]: sha256('not a candidate blob') });
    expect(() => preparePairedAnswersFromRepository(f.repository, config, f.output))
      .toThrow(name === 'ignored.txt' ? 'not a tracked regular blob' : 'clean candidate');
  });

  it('rejects Git symlink mode even when Windows stores its target as a regular file', () => {
    const f = repositoryFixture(), target = 'input.txt';
    writeFileSync(join(f.repository, 'source-link'), target);
    const blob = f.git('hash-object', '-w', 'source-link');
    f.git('update-index', '--add', '--cacheinfo', `120000,${blob},source-link`);
    f.git('commit', '--quiet', '-m', 'symlink fixture');
    expect(f.git('status', '--porcelain')).toBe('');
    expect(() => preparePairedAnswersFromRepository(f.repository, f.configFor({ 'source-link': sha256(target) }), f.output))
      .toThrow('not a tracked regular blob');
  });

  it('rejects source paths escaping the repository', () => {
    const f = repositoryFixture();
    writeFileSync(join(dirname(f.repository), 'outside.txt'), f.source);
    expect(() => preparePairedAnswersFromRepository(f.repository,
      f.configFor({ '../outside.txt': sha256(f.source) }), f.output)).toThrow('escaped repository');
  });

  it('rejects a report whose pinned bytes changed before source checks', () => {
    const f = repositoryFixture(), config = f.configFor();
    writeFileSync(f.reportPath, readFileSync(f.reportPath, 'utf8') + ' ');
    expect(() => preparePairedAnswersFromRepository(f.repository, config, f.output)).toThrow('Context report changed');
  });

  it('rejects source digests that do not match the candidate blob', () => {
    const f = repositoryFixture();
    expect(() => preparePairedAnswersFromRepository(f.repository, f.configFor({ 'input.txt': sha256('other source') }), f.output))
      .toThrow('differs from candidate');
  });
});
