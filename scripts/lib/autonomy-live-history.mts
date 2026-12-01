import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { autonomyExperimentDigest as digest } from '../../shared/autonomy-context-experiment.js';
import type { TaskSystemStore } from '../../shared/task-system/store.js';
import { readTaskTrace, type TaskTraceSnapshot } from '../../shared/task-system/trace.js';
import type { TaskCredential } from '../../shared/task-system/types.js';
import { normalizeAutonomySessionScope, normalizeRunScope } from '../../shared/types/identity-scope.js';
import { SessionManager, type SessionEntry } from '../../openclaw_runtime/src/agents/sessions/session-manager.js';
import type { AgentMessage } from '../../openclaw_runtime/packages/agent-core/src/types.js';
import { buildObservationMaskingProjection } from '../../openclaw_runtime/src/agents/embedded-agent-runner/run/preemptive-compaction.js';
import { BlockStore } from '../../openclaw_runtime/src/context-engine/block-store.js';
import { OPENCLAW_STATE_SCHEMA_SQL } from '../../openclaw_runtime/src/state/openclaw-state-schema.generated.js';
import { createSessionContextUpdateSourceReader, type ContextUpdateAuthority, type ContextUpdateExecution,
  type ContextUpdatePin } from '../../openclaw_runtime/src/context-engine/context-update.js';
import { prepareContextWorkingView } from '../../openclaw_runtime/src/context-engine/context-working-view-projection.js';
import { collectContextCandidate, endContextCandidateCollection, projectContextCandidates } from '../../openclaw_runtime/src/context-engine/context-candidate.js';
import { beginTurnInjectionBudget, endTurnInjectionBudget } from '../../openclaw_runtime/src/context-engine/turn-injection-budget.js';
import { createContextItemId, stableContentHash } from '../../openclaw_runtime/src/context-engine/registry/context-item-registry.js';
import { saveJson } from './experience-live-evidence.mjs';

export type AutonomyLiveHistoryMode = 'rolling-summary' | 'simple-masking' | 'working-projection';
type TaskInput = { contract: string; [key: string]: unknown };
type Checkpoint = {
  id: string; caseId: string; preparationRunId: string;
  inputBytes: string; observationBytes: string; sessionId: string; entries: SessionEntry[];
  pin: ContextUpdatePin; authority: Omit<ContextUpdateAuthority, 'sources'>;
  effectiveFromModelCall: ContextUpdateExecution['effectiveFromModelCall'];
};
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const actor = 'autonomy-checkpoint-preparation';
const modes: AutonomyLiveHistoryMode[] = ['rolling-summary', 'simple-masking', 'working-projection'];

function evaluationAuthority(checkpoint: Pick<Checkpoint, 'id' | 'caseId' | 'sessionId' | 'preparationRunId'>,
  credential: TaskCredential, taskRevision: number): Checkpoint['authority'] {
  credential = { taskNodeId: credential.taskNodeId, sessionKey: credential.sessionKey, generation: credential.generation, epoch: credential.epoch };
  const ownerScope = { ...normalizeRunScope({ runId: checkpoint.preparationRunId, scope: { workspaceId: 'ws-autonomy-live' } }).scope,
    sessionKey: credential.sessionKey, sessionGeneration: credential.generation };
  const scope = normalizeAutonomySessionScope(ownerScope, ownerScope);
  return { scope, sessionId: checkpoint.sessionId, credential: structuredClone(credential), taskRevision,
    permission: { allowed: true, decisionRef: checkpoint.preparationRunId + ':agent-driven-workspace-fixture',
      policyDigest: digest({ evidence: 'agent-driven-evaluation-fixture', credential, taskRevision, scope,
        checkpointId: checkpoint.id, caseId: checkpoint.caseId, workspaceOnly: true, knowledgeWriteback: false }),
      revocationEpoch: String(credential.epoch) } };
}

function observationMessages(operationId: string, body: string, checkpointId: string, timestamp: number):
  [Extract<AgentMessage, { role: 'assistant' }>, Extract<AgentMessage, { role: 'toolResult' }>] {
  return [{ role: 'assistant', api: 'openai-completions', provider: 'agent-driven', model: actor,
    timestamp, stopReason: 'toolUse', content: [{ type: 'toolCall', id: operationId, name: 'inspect_ledger', arguments: {} }],
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } },
  { role: 'toolResult', toolCallId: operationId, toolName: 'inspect_ledger', timestamp, isError: false,
    content: [{ type: 'text', text: body }], details: { driven_by: 'agent', actor, checkpointId } }];
}

function sourceReader(checkpoint: Checkpoint) {
  const entries = checkpoint.entries;
  return createSessionContextUpdateSourceReader({ getSessionId: () => checkpoint.sessionId,
    getEntry: id => entries.find(entry => entry.id === id), getBranch: () => entries, isPersisted: () => false });
}

// A deterministic extractive fold: retain object fields and bound each observed array to its first item.
function summarize(value: unknown): unknown {
  if (Array.isArray(value)) return { count: value.length, first: value.length ? summarize(value[0]) : null };
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([key, child]) => [key, summarize(child)]));
  return typeof value === 'string' && value.length > 512 ? value.slice(0, 512) : value;
}

function checkpointSource(checkpoint: Checkpoint, taskInput: TaskInput, checkpointId: string) {
  assert.equal(checkpoint.id, checkpointId, 'LIVE_HISTORY_CHECKPOINT');
  assert.deepEqual(JSON.parse(checkpoint.inputBytes), taskInput, 'LIVE_HISTORY_INPUT_BYTES');
  assert.equal(checkpoint.observationBytes, JSON.stringify(taskInput), 'LIVE_HISTORY_OBSERVATION_BYTES');
  assert.equal(checkpoint.entries.length, 2, 'LIVE_HISTORY_SOURCE_ENTRIES');
  const [call, result] = checkpoint.entries;
  assert(call?.type === 'message' && result?.type === 'message', 'LIVE_HISTORY_SOURCE_ENTRIES');
  assert(call.message.role === 'assistant' && result.message.role === 'toolResult', 'LIVE_HISTORY_SOURCE_MESSAGES');
  assert.equal(call.parentId, null, 'LIVE_HISTORY_SOURCE_BRANCH');
  assert.equal(result.parentId, call.id, 'LIVE_HISTORY_SOURCE_BRANCH');
  assert.notEqual(result.id, call.id, 'LIVE_HISTORY_SOURCE_BRANCH');
  const operationId = checkpoint.preparationRunId + ':inspect-ledger';
  assert.deepEqual([call.message, result.message],
    observationMessages(operationId, checkpoint.observationBytes, checkpointId, call.message.timestamp), 'LIVE_HISTORY_SOURCE_MESSAGES');
  const source = sourceReader(checkpoint)([checkpoint.pin])[0]!;
  assert.equal(checkpoint.pin.itemId, createContextItemId(checkpoint.sessionId, 'observation', call.id), 'LIVE_HISTORY_SOURCE_ID');
  assert.equal(checkpoint.pin.revision, source.revision, 'LIVE_HISTORY_SOURCE_REVISION');
  assert.equal(checkpoint.pin.digest, stableContentHash(source.content), 'LIVE_HISTORY_SOURCE_DIGEST');
  assert.equal(checkpoint.pin.offset, 0, 'LIVE_HISTORY_SOURCE_RANGE');
  assert.equal(checkpoint.pin.length, source.content.length, 'LIVE_HISTORY_SOURCE_RANGE');
  assert.equal(checkpoint.authority.sessionId, checkpoint.sessionId, 'LIVE_HISTORY_SOURCE_SESSION');
  assert.deepEqual(checkpoint.authority, evaluationAuthority(checkpoint, checkpoint.authority.credential, checkpoint.authority.taskRevision),
    'LIVE_HISTORY_EVALUATION_PERMISSION');
  assert.deepEqual(checkpoint.effectiveFromModelCall, {
    run: normalizeRunScope({ runId: checkpoint.preparationRunId, scope: checkpoint.authority.scope }),
    callId: checkpoint.preparationRunId + ':projection-only', modelCallIndex: 0 }, 'LIVE_HISTORY_PROJECTION_CALL');
  const pairDigest = digest({ checkpointId, caseId: checkpoint.caseId, taskInput });
  const canonical = observationMessages('checkpoint:' + pairDigest + ':inspect-ledger', checkpoint.observationBytes, checkpointId, 0);
  return { source, canonical, pairDigest };
}

function normalizeMessages(messages: AgentMessage[], checkpoint: Checkpoint, canonical: AgentMessage[], pairDigest: string) {
  const pair = structuredClone(messages);
  assert.equal(pair.length, 2, 'LIVE_HISTORY_PROJECTED_PAIRS');
  assert(pair[0]?.role === 'assistant' && pair[1]?.role === 'toolResult', 'LIVE_HISTORY_PROJECTED_PAIRS');
  const expected = observationMessages(checkpoint.preparationRunId + ':inspect-ledger', checkpoint.observationBytes, checkpoint.id, pair[0].timestamp);
  assert.deepEqual(pair[0], expected[0], 'LIVE_HISTORY_PROJECTED_CALL');
  const content = pair[1].content;
  const normalized = structuredClone(canonical);
  assert(normalized[1]?.role === 'toolResult', 'LIVE_HISTORY_PROJECTED_PAIRS');
  normalized[1].content = content;
  normalized[1].details = pair[1].details;
  // Only owner-generated item/session references change. Raw source bytes and receipts keep their identities.
  return { messages: normalized, itemId: createContextItemId('checkpoint-' + pairDigest, 'observation', 'inspect-ledger'),
    sourceDigest: stableContentHash(JSON.stringify(canonical)) };
}

/** Rebuild through the original projection owners; only disposable archive scratch is written. */
export async function buildAutonomyLiveHistory(checkpoint: Checkpoint, taskInput: TaskInput, mode: AutonomyLiveHistoryMode) {
  checkpoint = structuredClone(checkpoint); taskInput = structuredClone(taskInput);
  assert(modes.includes(mode), 'LIVE_HISTORY_MODE');
  const { source, canonical, pairDigest } = checkpointSource(checkpoint, taskInput, checkpoint.id);
  const original = structuredClone(source.messages!);
  const summary = JSON.stringify({ type: 'rolling-summary', observations: original.flatMap(message =>
    message.role === 'toolResult' ? [{ tool: message.toolName, isError: message.isError,
      observation: summarize(JSON.parse(checkpoint.observationBytes)) }] : []) });
  let messages: AgentMessage[];
  let receipt: unknown = null;
  if (mode === 'rolling-summary') {
    messages = [{ role: 'user', timestamp: 0, content: summary }];
  } else if (mode === 'simple-masking') {
    const tempRoot = process.platform === 'win32' ? 'D:/tmp' : process.env.TMPDIR ?? '/tmp';
    mkdirSync(tempRoot, { recursive: true });
    const scratch = mkdtempSync(join(tempRoot, 'autonomy-live-history-'));
    try {
      const masked = await buildObservationMaskingProjection({ enabled: true, messages: original,
        sessionId: checkpoint.sessionId, minChars: 1, preserveNewestObservationCount: 0, archiveRoot: scratch });
      assert.equal(masked.maskedCount, 1, 'LIVE_HISTORY_MASK_NOT_APPLIED');
      assert.deepEqual(masked.diagnostics, [], 'LIVE_HISTORY_MASK_DIAGNOSTICS');
      const handle = masked.archiveHandles[0]!;
      const location = new URL(handle.uri);
      const archiveBytes = readFileSync(join(scratch, decodeURIComponent(location.hostname), decodeURIComponent(location.pathname.slice(1))), 'utf8');
      const archive = JSON.parse(archiveBytes);
      const observation = original[1]!;
      assert(observation.role === 'toolResult', 'LIVE_HISTORY_SOURCE_MESSAGES');
      assert.deepEqual(archive.payload, observation.content, 'LIVE_HISTORY_MASK_ARCHIVE');
      const normalized = normalizeMessages(masked.messages, checkpoint, canonical, pairDigest);
      const result = normalized.messages[1]!;
      assert(result.role === 'toolResult' && result.content[0]?.type === 'text', 'LIVE_HISTORY_MASK_CONTENT');
      result.content[0].text = result.content[0].text
        .replace(createContextItemId(checkpoint.sessionId, 'observation', checkpoint.preparationRunId + ':inspect-ledger'), normalized.itemId)
        .replace(handle.uri, 'context-archive://checkpoint-' + pairDigest + '/inspect-ledger-' + handle.checksum.slice(7, 23) + '.context-archive.json');
      messages = normalized.messages;
      receipt = { maskedCount: masked.maskedCount, diagnostics: masked.diagnostics, handle, archiveBytes, messages: masked.messages };
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  } else {
    const db = new DatabaseSync(':memory:');
    const turnId = checkpoint.preparationRunId + ':history-projection';
    try {
      db.exec(OPENCLAW_STATE_SCHEMA_SQL);
      const store = new BlockStore(db);
      const execution: ContextUpdateExecution = { ...checkpoint.authority, role: 'implementer',
        effectiveFromModelCall: checkpoint.effectiveFromModelCall,
        readAuthority: pins => ({ ...checkpoint.authority, sources: sourceReader(checkpoint)(pins) }) };
      const initial = store.readContextUpdateView(execution);
      const update = await store.applyContextUpdate({ operation: 'condense',
        operationId: checkpoint.preparationRunId + ':working-view', baseRevision: initial.revision, baseDigest: initial.digest,
        pins: [checkpoint.pin], content: summary }, execution);
      assert(update.accepted, 'LIVE_HISTORY_UPDATE_REJECTED:' + JSON.stringify(update));
      const working = await prepareContextWorkingView({ store, execution, messages: original });
      assert(working, 'LIVE_HISTORY_WORKING_VIEW_MISSING');
      const ledger = beginTurnInjectionBudget({ turnId, total: 100_000 });
      collectContextCandidate(turnId, working.candidate);
      const projected = projectContextCandidates({ turnId, ledger, messages: original });
      assert(projected.projection.messageReplacement?.workingView, 'LIVE_HISTORY_WORKING_VIEW_NOT_APPLIED');
      const normalized = normalizeMessages(projected.messages, checkpoint, canonical, pairDigest);
      const result = normalized.messages[1]!;
      assert(result.role === 'toolResult' && result.content[0]?.type === 'text', 'LIVE_HISTORY_WORKING_CONTENT');
      const content = JSON.parse(result.content[0].text);
      assert.equal(content.itemId, checkpoint.pin.itemId);
      assert.equal(content.sourceDigest, checkpoint.pin.digest);
      result.content[0].text = JSON.stringify({ ...content, itemId: normalized.itemId, sourceDigest: normalized.sourceDigest });
      messages = normalized.messages;
      receipt = { view: store.readContextUpdateView(execution), binding: working.binding, messages: projected.messages };
    } finally { endContextCandidateCollection(turnId); endTurnInjectionBudget(turnId); db.close(); }
  }
  const sourceDigest = stableContentHash(JSON.stringify(canonical));
  const history = JSON.stringify({ schema: 'AutonomyLiveHistory/v1', checkpointId: checkpoint.id, caseId: checkpoint.caseId,
    pairDigest, sourceDigest, identityNormalization: 'checkpoint-relative; original identities retained in owner receipts', mode, messages });
  return { mode, pairDigest, sourceDigest, history, historyDigest: digest(history), receipt: JSON.parse(JSON.stringify(receipt)) as unknown };
}

export type AutonomyLiveHistory = {
  schema: 'AutonomyLiveHistoryPreparation/v1'; driven_by: 'agent'; actor: string; checkpoint: Checkpoint;
  ownerSnapshot: TaskTraceSnapshot; observationReceipt: { driven_by: 'agent'; actor: string; runId: string;
    operationId: string; tool: string; checkpointId: string; inputDigest: string; observationDigest: string; sourceDigest: string };
  projection: Awaited<ReturnType<typeof buildAutonomyLiveHistory>>;
};
export type AutonomyLiveHistoryBinding = Pick<AutonomyLiveHistory['projection'], 'mode' | 'history' | 'historyDigest' | 'sourceDigest' | 'pairDigest'>;

export async function prepareAutonomyLiveHistory(input: { directory: string; taskInput: TaskInput; checkpointId: string; caseId: string;
  preparationRunId: string; sessionId: string; tasks: TaskSystemStore; credential: TaskCredential; mode: AutonomyLiveHistoryMode }) {
  input = { ...input, taskInput: structuredClone(input.taskInput), credential: structuredClone(input.credential) };
  assert.equal(input.sessionId, input.credential.generation, 'LIVE_HISTORY_GENERATION');
  const manager = SessionManager.inMemory(input.directory);
  const operationId = input.preparationRunId + ':inspect-ledger';
  saveJson(join(input.directory, 'history-input.json'), input.taskInput);
  // Read the retained input through the same inspect semantics as the live tool, without dispatching a model.
  input.tasks.beginOperation(input.credential, operationId, 'inspect_ledger');
  const inputBytes = readFileSync(join(input.directory, 'history-input.json'), 'utf8');
  const observationBytes = JSON.stringify(JSON.parse(inputBytes));
  const messages = observationMessages(operationId, observationBytes, input.checkpointId, Date.now());
  for (const message of messages) manager.appendMessage(message);
  const entries = structuredClone(manager.getBranch());
  const provisional: ContextUpdatePin = { itemId: createContextItemId(manager.getSessionId(), 'observation', entries[0]!.id),
    revision: 'pending', digest: stableContentHash('pending'), offset: 0, length: 1 };
  const source = createSessionContextUpdateSourceReader(manager)([provisional])[0]!;
  const task = input.tasks.get(input.credential.taskNodeId);
  const checkpointIdentity = { id: input.checkpointId, caseId: input.caseId, preparationRunId: input.preparationRunId, sessionId: manager.getSessionId() };
  const authority = evaluationAuthority(checkpointIdentity, input.credential, task.contract.revision);
  const checkpoint: Checkpoint = { ...checkpointIdentity,
    inputBytes, observationBytes, sessionId: manager.getSessionId(), entries,
    pin: { ...provisional, revision: source.revision, digest: stableContentHash(source.content), length: source.content.length },
    authority,
    effectiveFromModelCall: { run: normalizeRunScope({ runId: input.preparationRunId, scope: authority.scope }),
      callId: input.preparationRunId + ':projection-only', modelCallIndex: 0 } };
  const observationReceipt = { driven_by: 'agent' as const, actor, runId: input.preparationRunId, operationId,
    tool: 'inspect_ledger', checkpointId: input.checkpointId, inputDigest: hash(inputBytes),
    observationDigest: hash(observationBytes), sourceDigest: checkpoint.pin.digest };
  input.tasks.finishOperation(input.credential, operationId, 'completed', JSON.stringify(observationReceipt));
  saveJson(join(input.directory, 'history-source.json'), { source, entries, observationReceipt });
  const history: AutonomyLiveHistory = { schema: 'AutonomyLiveHistoryPreparation/v1', driven_by: 'agent', actor, checkpoint,
    ownerSnapshot: input.tasks.traceSnapshot(input.credential.taskNodeId), observationReceipt,
    projection: await buildAutonomyLiveHistory(checkpoint, input.taskInput, input.mode) };
  return history;
}

/** Rebuild from retained original owners, then bind the selected mode and exact provider-visible bytes. */
export async function verifyAutonomyLiveHistory(prepared: { history?: AutonomyLiveHistory;
  arm: { id: string; historyMode?: string; historyDigest: string }; caseId?: string; taskId?: string; sessionId?: string; preparationRunId?: string },
taskInput: TaskInput, checkpointId: string): Promise<AutonomyLiveHistoryBinding | undefined> {
  prepared = { ...prepared, arm: { ...prepared.arm }, ...(prepared.history ? { history: structuredClone(prepared.history) } : {}) };
  taskInput = structuredClone(taskInput);
  const history = prepared.history;
  if (!history) { assert.equal(prepared.arm.historyMode, undefined, 'LIVE_HISTORY_MISSING'); return undefined; }
  assert.equal(history.schema, 'AutonomyLiveHistoryPreparation/v1');
  assert.equal(history.driven_by, 'agent'); assert.equal(history.actor, actor);
  const checkpoint = history.checkpoint;
  checkpointSource(checkpoint, taskInput, checkpointId);
  const mode = prepared.arm.historyMode as AutonomyLiveHistoryMode;
  assert(modes.includes(mode), 'LIVE_HISTORY_MODE');
  const armModes: Record<string, AutonomyLiveHistoryMode> = { current: 'rolling-summary', 'simple-masking': 'simple-masking',
    'working-projection': 'working-projection', conditioned: 'working-projection' };
  assert.equal(mode, armModes[prepared.arm.id], 'LIVE_HISTORY_ARM_MODE');
  assert.equal(mode, history.projection.mode, 'LIVE_HISTORY_MODE');
  if (prepared.caseId !== undefined) assert.equal(prepared.caseId, checkpoint.caseId, 'LIVE_HISTORY_CASE');
  if (prepared.preparationRunId !== undefined) assert.equal(prepared.preparationRunId, checkpoint.preparationRunId, 'LIVE_HISTORY_RUN');
  const snapshot = history.ownerSnapshot, taskId = checkpoint.authority.credential.taskNodeId;
  if (prepared.taskId !== undefined) assert.equal(prepared.taskId, taskId, 'LIVE_HISTORY_TASK');
  if (prepared.sessionId !== undefined) assert.equal(prepared.sessionId, checkpoint.authority.credential.generation, 'LIVE_HISTORY_GENERATION');
  assert.equal(snapshot.task.contract.taskNodeId, taskId, 'LIVE_HISTORY_TASK');
  assert.equal(snapshot.task.contract.objective, taskInput.contract, 'LIVE_HISTORY_CONTRACT');
  assert.equal(snapshot.task.contract.revision, checkpoint.authority.taskRevision, 'LIVE_HISTORY_TASK_REVISION');
  const claim = snapshot.task.claim;
  assert(claim && claim.state === 'active', 'LIVE_HISTORY_TASK_CLAIM');
  for (const key of ['taskNodeId', 'sessionKey', 'generation', 'epoch'] as const)
    assert.equal(claim[key], checkpoint.authority.credential[key], 'LIVE_HISTORY_TASK_CLAIM');
  const trace = readTaskTrace({ traceSnapshot: () => snapshot, domain: { id: 'history-replay' }, now: () => 0,
    assertCompletionEvidenceCurrent: () => { throw Error('LIVE_HISTORY_UNEXPECTED_COMPLETION'); } } as unknown as TaskSystemStore,
  { taskNodeId: taskId }, () => { throw Error('LIVE_HISTORY_UNEXPECTED_ARTIFACT'); });
  const receipt = history.observationReceipt;
  assert.deepEqual(receipt, { driven_by: 'agent', actor, runId: checkpoint.preparationRunId,
    operationId: checkpoint.preparationRunId + ':inspect-ledger', tool: 'inspect_ledger', checkpointId,
    inputDigest: hash(checkpoint.inputBytes), observationDigest: hash(checkpoint.observationBytes), sourceDigest: checkpoint.pin.digest },
  'LIVE_HISTORY_INSPECT_RECEIPT');
  const operations = trace.operations.filter(operation => operation.operationId === receipt.operationId);
  assert.equal(operations.length, 1, 'LIVE_HISTORY_INSPECT_OWNER');
  const operation = operations[0]!;
  assert.equal(operation.runId, receipt.runId, 'LIVE_HISTORY_INSPECT_RUN');
  assert.equal(operation.tool, 'inspect_ledger', 'LIVE_HISTORY_INSPECT_TOOL');
  assert.equal(operation.state, 'completed', 'LIVE_HISTORY_INSPECT_UNSETTLED');
  assert.deepEqual(operation.credential, checkpoint.authority.credential, 'LIVE_HISTORY_INSPECT_CREDENTIAL');
  assert.equal(operation.resultDigest, hash(JSON.stringify(JSON.stringify(receipt))), 'LIVE_HISTORY_INSPECT_OWNER_DIGEST');
  const rebuilt = await buildAutonomyLiveHistory(checkpoint, taskInput, mode);
  assert.deepEqual(history.projection, rebuilt, 'LIVE_HISTORY_PROJECTION_DRIFT');
  assert.equal(prepared.arm.historyDigest, rebuilt.historyDigest, 'LIVE_HISTORY_ARM_DIGEST');
  const { history: text, historyDigest, sourceDigest, pairDigest } = rebuilt;
  return { mode, history: text, historyDigest, sourceDigest, pairDigest };
}
