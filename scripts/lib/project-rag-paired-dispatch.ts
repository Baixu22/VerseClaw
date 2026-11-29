import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import {
  cancelUnsentProviderSpend, markProviderSpendSent, providerSpendReceiptsForRun, reconcileProviderSpend,
  reserveProviderSpend, type ProviderSpendScope,
} from '../../openclaw_runtime/src/agents/provider-spend-budget';
import { resolveSessionAgentId } from '../../openclaw_runtime/src/agents/agent-scope';
import { resolveConfigPath } from '../../openclaw_runtime/src/config/paths';
import { resolveStorePath } from '../../openclaw_runtime/src/config/sessions/paths';
import { getSessionEntry } from '../../openclaw_runtime/src/config/sessions/store';
import type { OpenClawConfig } from '../../openclaw_runtime/src/config/types.openclaw';
import { getMemoryWikiPage, resolveMemoryWikiConfig } from '../../openclaw_runtime/extensions/memory-wiki/runtime-api';
import {
  evaluateOwnerReadSnapshot, matchOwnerReadPin, normalizeSourceRefV2, type SourceRefV2,
} from '../../openclaw_runtime/src/runtime-core/knowledge-owner-read';
import { resolveProjectIdForWorkspace, type SessionKey, type WorkspaceId } from '../../shared/types/identity-scope';
import { jsonBytes, sha256 } from './project-rag-corpus.mjs';
import {
  readPairedAnswerArtifact, verifyPairedAnswerInputs, verifyPairedAnswerResults,
  type RagArtifactPin, type RagPairedAnswerPlan,
} from './project-rag-paired-answers.mjs';
import {
  createResponsesProvider, type ResponsesProviderResult, type ResponsesReply, type ResponsesRequest,
} from './rsi-responses-provider.mjs';

type Prices = { input: number; output: number; cacheRead: number; cacheWrite: number };
type Slot = RagPairedAnswerPlan['slots'][number];
type DispatchPlan = {
  schema: 'RagPairedAnswerDispatch/v1';
  candidate: string;
  planDigest: string;
  runId: string;
  expiresAt: number;
  ownerConfig: { path: string; digest: string };
  workspaceId: WorkspaceId;
  workspaceDir: string;
  sessionKey: SessionKey;
  sessionId: string;
  providerRef: 'ccs-ai';
  endpoint: string;
  apiKeyEnv: string;
  prices: Prices;
  timeoutMs: number;
  maxTokens: number;
  maxCostUsd: number;
};

function readDispatchPlan(bytes: Buffer, digest: string, candidate: string, planDigest: string): DispatchPlan {
  assert.equal(sha256(bytes), digest, 'Dispatch plan changed');
  const plan = JSON.parse(bytes.toString('utf8')) as DispatchPlan;
  assert(plan.schema === 'RagPairedAnswerDispatch/v1' && plan.candidate === candidate && plan.planDigest === planDigest,
    'Dispatch scope does not match the paired plan');
  assert(Object.keys(plan).every(key => [
    'schema', 'candidate', 'planDigest', 'runId', 'expiresAt', 'ownerConfig', 'workspaceId', 'workspaceDir',
    'sessionKey', 'sessionId', 'providerRef', 'endpoint', 'apiKeyEnv', 'prices', 'timeoutMs', 'maxTokens', 'maxCostUsd',
  ].includes(key)), 'Unexpected dispatch plan field');
  assert(typeof plan.runId === 'string' && /^[a-zA-Z0-9_-]{8,128}$/.test(plan.runId), 'Invalid dispatch run identity');
  assert(plan.providerRef === 'ccs-ai' && typeof plan.endpoint === 'string'
    && typeof plan.apiKeyEnv === 'string' && /^[A-Za-z_][A-Za-z_0-9]*$/.test(plan.apiKeyEnv), 'Invalid Responses authorization');
  assert(plan.ownerConfig && Object.keys(plan.ownerConfig).every(key => key === 'path' || key === 'digest')
    && /^sha256:[0-9a-f]{64}$/.test(plan.ownerConfig.digest)
    && typeof plan.ownerConfig.path === 'string' && isAbsolute(plan.ownerConfig.path)
    && typeof plan.workspaceDir === 'string' && isAbsolute(plan.workspaceDir)
    && [plan.workspaceId, plan.sessionKey, plan.sessionId].every(value => typeof value === 'string' && value.trim()),
  'Missing owner identity');
  assert([plan.expiresAt, plan.timeoutMs, plan.maxTokens].every(value => Number.isSafeInteger(value) && value > 0)
    && plan.timeoutMs <= 2_147_483_647 && Number.isFinite(plan.maxCostUsd) && plan.maxCostUsd > 0, 'Invalid dispatch budget');
  assert(plan.prices && Object.keys(plan.prices).length === 4
    && [plan.prices.input, plan.prices.output, plan.prices.cacheRead, plan.prices.cacheWrite]
    .every(value => Number.isFinite(value) && value >= 0) && plan.prices.input > 0 && plan.prices.output > 0, 'Invalid model quote');
  return plan;
}

const spendScope = (plan: DispatchPlan): ProviderSpendScope => ({
  workspaceId: plan.workspaceId, projectId: resolveProjectIdForWorkspace(plan.workspaceId),
  sessionKey: plan.sessionKey, sessionGeneration: plan.sessionId,
});
const requestId = (planDigest: string, slotId: string) => sha256(JSON.stringify([planDigest, slotId]));
const spendDigest = (dispatchDigest: string, requestDigest: string) => sha256(JSON.stringify([dispatchDigest, requestDigest]));
const costMicros = (usd: number) => Math.ceil(usd * 1_000_000);

function reservation(body: string, request: ResponsesRequest, prices: Prices) {
  const input = Buffer.byteLength(body), output = request.max_output_tokens;
  return { reservedTokens: input + output,
    reservedCostUsd: (input * Math.max(prices.input, prices.cacheRead, prices.cacheWrite) + output * prices.output) / 1_000_000 };
}

function meteredUsage(reply: ResponsesReply | null, raw: unknown, prices: Prices) {
  const usage = reply?.usage;
  if (!usage) return { tokens: null, costUsd: null };
  const details = (raw as { usage?: { input_tokens_details?: Record<string, unknown> } })?.usage?.input_tokens_details;
  const cached = details?.cached_tokens ?? (prices.cacheRead === prices.input ? 0 : undefined);
  const written = details?.cache_write_tokens ?? (prices.cacheWrite === 0 ? 0 : undefined);
  if (typeof cached !== 'number' || typeof written !== 'number'
    || ![cached, written].every(value => Number.isSafeInteger(value) && value >= 0)
    || cached + written > usage.inputTokens) return { tokens: usage.totalTokens, costUsd: null };
  const costUsd = ((usage.inputTokens - cached - written) * prices.input + cached * prices.cacheRead
    + written * prices.cacheWrite + usage.outputTokens * prices.output) / 1_000_000;
  return { tokens: usage.totalTokens, costUsd };
}

function currentOwner(plan: DispatchPlan, model: string) {
  assert.equal(realpathSync(resolveConfigPath()), realpathSync(plan.ownerConfig.path), 'Active owner config changed');
  const bytes = readFileSync(plan.ownerConfig.path);
  assert.equal(sha256(bytes), plan.ownerConfig.digest, 'Owner config changed');
  const cfg = JSON.parse(bytes.toString('utf8')) as OpenClawConfig;
  const agentId = resolveSessionAgentId({ config: cfg, sessionKey: plan.sessionKey });
  const session = getSessionEntry({ agentId, sessionKey: plan.sessionKey, storePath: resolveStorePath(cfg.session?.store, { agentId }) });
  const workspaceDir = realpathSync(plan.workspaceDir);
  assert(session?.sessionId === plan.sessionId && session.workspaceId === plan.workspaceId
    && session.workspaceDir && realpathSync(session.workspaceDir) === workspaceDir, 'Current owner session changed');
  const provider = cfg.models?.providers?.[plan.providerRef];
  const quoted = provider?.models.find(row => row.id === model || `${plan.providerRef}/${row.id}` === model);
  assert(provider && quoted && (quoted.api ?? provider.api) === 'openai-responses'
    && new URL(provider.baseUrl.replace(/\/+$/, '') + '/responses').href === new URL(plan.endpoint).href,
  'Current provider or endpoint changed');
  assert.deepEqual(quoted.cost, plan.prices, 'Current model quote changed');
  const plugin = cfg.plugins?.entries?.['memory-wiki'];
  assert(cfg.plugins?.enabled !== false && plugin?.enabled === true && !cfg.plugins?.deny?.includes('memory-wiki')
    && (!cfg.plugins?.allow?.length || cfg.plugins.allow.includes('memory-wiki')), 'Wiki owner unavailable');
  const wiki = resolveMemoryWikiConfig(plugin.config ?? {});
  realpathSync(wiki.vault.path);
  return { cfg, wiki, identity: {
    workspaceDir, workspaceId: plan.workspaceId, agentSessionKey: plan.sessionKey, sessionId: plan.sessionId,
    egressProviderRefs: [plan.providerRef],
  } };
}

async function revalidateEvidence(directory: string, slot: Slot, plan: DispatchPlan, model: string, signal: AbortSignal) {
  const owner = currentOwner(plan, model);
  const context = readPairedAnswerArtifact<{
    retained: { units: Array<{ citations: Array<{ sourceRef: SourceRefV2 }> }> };
  }>(directory, slot.context);
  const pins = new Map(context.retained.units.flatMap(unit =>
    unit.citations.map(citation => [JSON.stringify(citation.sourceRef), citation.sourceRef] as const)));
  for (const ref of pins.values()) {
    signal.throwIfAborted();
    const pin = normalizeSourceRefV2(ref);
    assert(pin?.domain === 'wiki', 'Frozen evidence has no supported Wiki owner');
    const page = await getMemoryWikiPage({ config: owner.wiki, appConfig: owner.cfg, lookup: pin.subjectId,
      sourceRef: pin, readIdentity: owner.identity, searchCorpus: 'wiki', lineCount: Number.MAX_SAFE_INTEGER, signal });
    const snapshot = page?.ownerSnapshot;
    assert(snapshot && !matchOwnerReadPin(snapshot, pin)
      && !evaluateOwnerReadSnapshot(snapshot, snapshot.context, { stage: 'prompt', providerRef: plan.providerRef, signal }),
    'Evidence owner, version, or egress changed');
  }
  signal.throwIfAborted();
  return currentOwner(plan, model);
}

/** One new dispatch per frozen paired input, using the product spend ledger before every send. */
export async function dispatchPairedAnswers(input: {
  repository: string; directory: string; planDigest: string; candidate: string;
  dispatchPath: string; dispatchDigest: string;
}) {
  const planPin = { path: 'plan.json', digest: input.planDigest };
  const plan = verifyPairedAnswerInputs(input.directory, planPin, input.candidate);
  const approvedBytes = readFileSync(input.dispatchPath);
  const approved = readDispatchPlan(approvedBytes, input.dispatchDigest, input.candidate, input.planDigest);
  const checkCandidate = () => {
    const git = (...args: string[]) => execFileSync('git', ['-C', input.repository, ...args], { encoding: 'utf8' }).trim();
    assert(git('rev-parse', 'HEAD') === plan.candidate && !git('status', '--porcelain'), 'Dispatch requires its clean candidate');
    assert(Date.now() < approved.expiresAt && sha256(readFileSync(input.dispatchPath)) === input.dispatchDigest,
      'Dispatch authority expired or changed');
  };
  checkCandidate();
  currentOwner(approved, plan.settings.model);
  const apiKey = process.env[approved.apiKeyEnv];
  assert(apiKey && apiKey.trim(), 'Approved provider credential unavailable');
  const receipts: RagArtifactPin[] = [], responseIds = new Set<string>();
  mkdirSync(join(input.directory, 'dispatch'));
  const put = (path: string, bytes: Buffer) => {
    writeFileSync(join(input.directory, path), bytes, { flag: 'wx' });
    return { path, digest: sha256(bytes) };
  };
  const dispatch = put('dispatch/plan.json', approvedBytes);
  let stopReason = 'complete';
  for (const slot of plan.slots) {
    const request = readPairedAnswerArtifact<ResponsesRequest>(input.directory, slot.request);
    const clientRequestId = requestId(planPin.digest, slot.slotId);
    const prefix = `dispatch/${slot.slotId}`;
    const identity = { slotId: slot.slotId, candidate: plan.candidate, planDigest: planPin.digest, clientRequestId,
      requestDigest: slot.requestDigest, inputDigest: slot.inputDigest };
    const call: {
      sent?: { spend: ReturnType<typeof reserveProviderSpend>; request: RagArtifactPin; startedAt: number;
        reserved: ReturnType<typeof reservation> };
      response?: RagArtifactPin;
    } = {};
    const send = createResponsesProvider({ endpoint: approved.endpoint, model: plan.settings.model, apiKey,
      timeoutMs: Math.max(1, Math.min(approved.timeoutMs, approved.expiresAt - Date.now())),
      maxOutputTokens: plan.settings.maxOutputTokens, tools: [],
      beforeSend: async wire => {
        checkCandidate();
        assert.equal(wire.url, new URL(approved.endpoint).href, 'Wire endpoint changed');
        assert.equal(sha256(wire.body), slot.requestDigest, 'Actual wire request differs from frozen request');
        const owner = await revalidateEvidence(input.directory, slot, approved, plan.settings.model, wire.signal);
        checkCandidate();
        wire.signal.throwIfAborted();
        const reserved = reservation(wire.body, request, approved.prices);
        const spend = reserveProviderSpend({ ...reserved, callId: clientRequestId, runId: approved.runId,
          provider: approved.providerRef, model: plan.settings.model, requestDigest: spendDigest(dispatch.digest, slot.requestDigest),
          scope: spendScope(approved), config: owner.cfg.runtime?.providerBudget ?? {},
          runBudget: { maxTokens: approved.maxTokens, maxCostUsd: approved.maxCostUsd } });
        try {
          const actual = put(prefix + '.request.json', Buffer.from(wire.body));
          const startedAt = Date.now();
          put(prefix + '.started.json', jsonBytes({ ...identity, startedAt, request: actual, status: 'started' }));
          assert(startedAt < approved.expiresAt, 'Dispatch authority expired');
          wire.signal.throwIfAborted();
          markProviderSpendSent(spend);
          call.sent = { spend, request: actual, startedAt, reserved };
        } catch (error) {
          cancelUnsentProviderSpend(spend);
          throw error;
        }
      },
      onResponseBody: raw => { call.response = put(prefix + '.response.json', Buffer.from(raw)); },
    });
    let result: ResponsesProviderResult;
    try {
      result = await send({ instructions: request.instructions, input: request.input, clientRequestId });
      assert(call.sent && call.response && result.response.model === plan.settings.expectedResponseModel
        && !responseIds.has(result.response.id), 'Invalid provider response identity');
    } catch {
      const { sent } = call;
      if (sent) {
        reconcileProviderSpend(sent.spend, { tokens: null, costUsd: null, evidenceRef: sent.request.digest });
        receipts.push(put(prefix + '.receipt.json', jsonBytes({ ...identity, status: 'unknown',
          request: sent.request, startedAt: sent.startedAt, response: null, answer: null })));
      }
      stopReason = sent ? 'unknown-request' : 'admission-rejected';
      break;
    }
    const { sent, response: responsePin } = call;
    responseIds.add(result.response.id);
    const usage = meteredUsage(result.response, result.rawResponse, approved.prices);
    reconcileProviderSpend(sent.spend, { ...usage, evidenceRef: responsePin.digest });
    const { text, status, functionCalls } = result.response;
    const answer = put(prefix + '.answer.json', jsonBytes({ text, textDigest: sha256(text) }));
    receipts.push(put(prefix + '.receipt.json', jsonBytes({ ...identity, status, request: sent.request,
      startedAt: sent.startedAt, completedAt: Date.now(), response: responsePin, answer })));
    if (usage.tokens === null || usage.costUsd === null
      || usage.tokens > sent.reserved.reservedTokens || costMicros(usage.costUsd) > costMicros(sent.reserved.reservedCostUsd)
      || status !== 'completed' || !text.trim() || functionCalls.length !== 0) {
      stopReason = 'provider-result-unqualified';
      break;
    }
  }
  const manifest = put('dispatch/results.json', jsonBytes({ schema: 'RagPairedAnswerResults/v1',
    driven_by: 'agent', candidate: plan.candidate, plan: planPin, dispatch, runId: approved.runId,
    providerEvidence: 'live-provider', receipts }));
  return { manifest, dispatch, runId: approved.runId, attemptedSlots: receipts.length, stopReason };
}

/** A live manifest has to agree with the original spend owner on every attempted slot. */
export function verifyLivePairedAnswerResults(directory: string, manifest: RagArtifactPin, planPin: RagArtifactPin,
  candidate: string, dispatchDigest: string) {
  const pin = { path: 'dispatch/plan.json', digest: dispatchDigest };
  const approved = readDispatchPlan(readFileSync(join(directory, pin.path)), pin.digest, candidate, planPin.digest);
  const plan = verifyPairedAnswerInputs(directory, planPin, candidate);
  const rows = new Map(providerSpendReceiptsForRun(approved.runId).map(row => [row.callId, row]));
  let qualified = true;
  const result = verifyPairedAnswerResults(directory, manifest, planPin, candidate, {
    pin, runId: approved.runId,
    verify(receipt, slot, response, raw) {
      const callId = requestId(planPin.digest, slot.slotId), row = rows.get(callId);
      if (!receipt) { assert(!row, 'Dispatched slot is missing from the manifest'); return; }
      assert(row && ['settled', 'unknown'].includes(row.state) && receipt.clientRequestId === callId
        && row.requestDigest === spendDigest(pin.digest, slot.requestDigest)
        && row.provider === approved.providerRef && row.model === plan.settings.model
        && row.scopeJson === JSON.stringify(spendScope(approved)) && receipt.startedAt < approved.expiresAt,
      'Result does not match its spend-owner dispatch');
      const request = readPairedAnswerArtifact<ResponsesRequest>(directory, slot.request);
      const reserved = reservation(JSON.stringify(request), request, approved.prices);
      const usage = meteredUsage(response, raw, approved.prices);
      assert(row.reservedTokens === reserved.reservedTokens && row.reservedCostMicros === costMicros(reserved.reservedCostUsd)
        && row.evidenceRef === (receipt.response ?? receipt.request).digest
        && row.tokens === usage.tokens && row.costMicros === (usage.costUsd === null ? null : costMicros(usage.costUsd)),
      'Usage or reservation does not match the spend-owner receipt');
      if (row.state !== 'settled' || usage.tokens === null || usage.costUsd === null
        || usage.tokens > reserved.reservedTokens || costMicros(usage.costUsd) > costMicros(reserved.reservedCostUsd)) qualified = false;
      rows.delete(callId);
    },
  });
  assert.equal(rows.size, 0, 'Unaccounted provider spend in the dispatch run');
  return { ...result, dispatch: pin, runId: approved.runId,
    status: qualified && result.status === 'complete' ? 'complete' : 'partial' };
}
