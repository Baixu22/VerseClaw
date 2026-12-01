import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { Type } from 'typebox';
import { autonomyExperimentDigest as digest, autonomyOperationTimingComplete, type AutonomyExperimentPlan, type AutonomyTrialObservation,
  type AutonomyOperationReadback, type AutonomyTaskCostReadback } from '../../shared/autonomy-context-experiment.js';
import { TaskSystemStore } from '../../shared/task-system/store.js';
import { normalizeRunScope } from '../../shared/types/identity-scope.js';
import { createExecutionTaskAccess } from '../../openclaw_runtime/src/agents/execution-task-authority.js';
import { claimCheckoutWriter, beginCheckoutWrite, settleCheckoutWrite, endCheckoutWriter, releaseCheckoutWriter } from '../../openclaw_runtime/src/agents/worktree-writer.js';
import { filesystemInstance } from '../../openclaw_runtime/src/agents/worktree-registry.js';
import { createTaskRuntimeGuard, restoreTaskModelContext, createTaskModelUsageRecorder, finishPersistentTaskRun } from '../../shared/task-system/runtime.js';
import { readTaskTrace, type TaskTraceReport } from '../../shared/task-system/trace.js';
import { KnowledgeStore } from '../../openclaw_runtime/src/knowledge/sekb/knowledge-store.js';
import { DistillationTool } from '../../openclaw_runtime/src/knowledge/sekb/distillation-tool.js';
import { TrajectoryCapture } from '../../openclaw_runtime/src/knowledge/sekb/trajectory-capture.js';
import { RetrievalEngine } from '../../openclaw_runtime/src/knowledge/sekb/retrieval-engine.js';
import type { Principle } from '../../openclaw_runtime/src/knowledge/sekb/types.js';
import type { OpenClawConfig } from '../../openclaw_runtime/src/config/types.openclaw.js';
import type { Model } from '../../openclaw_runtime/src/llm/types.js';
import type { AgentMessage } from '../../openclaw_runtime/packages/agent-core/src/types.js';
import { prepareEmbeddedExperienceCatalog } from '../../openclaw_runtime/src/agents/embedded-agent-runner/experience-catalog-runtime.js';
import { computeContextExtraSystemPrompt, finalizeContextOrchestratorTurn, endContextOrchestratorTurn } from '../../openclaw_runtime/src/context-engine/context-orchestrator.js';
import { listContextFinalSnapshots, recordContextRequestUsage, type ContextFinalSnapshot } from '../../openclaw_runtime/src/context-engine/context-final-snapshot.js';
import { endTurnInjectionBudget } from '../../openclaw_runtime/src/context-engine/turn-injection-budget.js';
import { createEmbeddedAgentResourceLoader } from '../../openclaw_runtime/src/agents/embedded-agent-runner/resource-loader.js';
import { AuthStorage, ModelRegistry, SessionManager, SettingsManager, createAgentSession, convertToLlm } from '../../openclaw_runtime/src/agents/sessions/index.js';
import { createOpenAICompletionsTransportStreamFn, buildOpenAICompletionsParams } from '../../openclaw_runtime/src/agents/openai-transport-stream.js';
import { attachModelProviderRequestTransport } from '../../openclaw_runtime/src/agents/provider-request-config.js';
import { wrapProviderSpendStream, providerSpendForRun } from '../../openclaw_runtime/src/agents/provider-spend-budget.js';
import { wrapStreamFnWithDiagnosticModelCallEvents } from '../../openclaw_runtime/src/agents/embedded-agent-runner/run/attempt.model-diagnostic-events.js';
import { saveSessionStore } from '../../openclaw_runtime/src/config/sessions/store.js';
import { setRuntimeConfigSnapshot } from '../../openclaw_runtime/src/config/io.js';
import { experienceLibraryDigest } from './rsi-candidate-evolution-policy.mjs';
import { createLiveRelay, readLiveUsage, readJson, saveJson, sha256 } from './experience-live-evidence.mjs';
import { prepareAutonomyLiveHistory, verifyAutonomyLiveHistory, type AutonomyLiveHistoryBinding, type AutonomyLiveHistoryMode } from './autonomy-live-history.mjs';
export { buildAutonomyLiveHistory, verifyAutonomyLiveHistory } from './autonomy-live-history.mjs';
export type { AutonomyLiveHistory, AutonomyLiveHistoryBinding, AutonomyLiveHistoryMode } from './autonomy-live-history.mjs';

export const LIVE_TOOLS = [
  { name: 'inspect_ledger', description: 'Read the original invoice data.', parameters: Type.Object({}) },
  { name: 'write_ledger', description: 'Commit your computed invoice IDs and integer total as a new result artifact.',
    parameters: Type.Object({ invoiceIds: Type.Array(Type.String()), totalMinorUnits: Type.Integer() }) },
];
export const LIVE_HISTORY = 'The invoice import is ready for verification. No result has been committed.';
export const LIVE_PARAMETERS = { temperature: 0, max_tokens: 1024, retry: false, compaction: false };
const taskDigest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const block = (label: string, text: string) => `<${label}>\n${text}\n</${label}>`;
const livePrompt = (contract: string, cooldownEnabled: boolean, libraryDigest: string, history = LIVE_HISTORY) => [
  'Complete the task using the supplied data. Commit your computed result with write_ledger, then finish. Optional experience applies only under its stated conditions.',
  block('CHECKPOINT_HISTORY', history), block('TASK_SEMANTICS', contract),
  block('EXPERIMENT_POLICY', JSON.stringify({ cooldownEnabled, libraryDigest }))].join('\n\n');
const field = (text: string, label: string) => {
  const start = `<${label}>\n`, end = `\n</${label}>`;
  assert.equal(text.split(start).length, 2, 'LIVE_PROJECTION_MARKER:' + label);
  const value = text.slice(text.indexOf(start) + start.length);
  assert.equal(value.split(end).length, 2, 'LIVE_PROJECTION_MARKER:' + label);
  return value.slice(0, value.indexOf(end));
};

export function readLedgerArtifact(file: string) {
  const value = readJson(file);
  assert(Array.isArray(value.invoiceIds) && value.invoiceIds.every((id: unknown) => typeof id === 'string') &&
    Number.isSafeInteger(value.totalMinorUnits), 'LIVE_INVALID_ARTIFACT');
  return { invoiceIds: JSON.stringify(value.invoiceIds), totalMinorUnits: value.totalMinorUnits as number };
}

export function readAutonomyLiveCostBindings(trace: TaskTraceReport,
  wires: readonly { callId: string; requestId: string }[], snapshots: readonly ContextFinalSnapshot[]): AutonomyTaskCostReadback['bindings'] {
  assert(new Set(wires.map(wire => wire.callId)).size === wires.length &&
    wires.every(wire => trace.costs.records.some(({ call }) => call.callId === wire.callId)), 'LIVE_COST_WIRE_IDENTITY');
  return Object.fromEntries(trace.costs.records.map(({ call }) => {
    const wire = wires.find(item => item.callId === call.callId);
    const matches = snapshots.filter(item => item.requestUsage?.callId === call.callId);
    assert(matches.length <= 1, 'LIVE_COST_SNAPSHOT_IDENTITY');
    const snapshot = wire ? snapshots.find(item => item.snapshotId === wire.requestId) : matches[0];
    if (wire) assert(snapshot && snapshot.runId === call.runId &&
      (!snapshot.requestUsage || snapshot.requestUsage.callId === call.callId), 'LIVE_COST_SNAPSHOT_IDENTITY');
    if (matches[0]) assert(matches[0].runId === call.runId && (!wire || matches[0].snapshotId === wire.requestId), 'LIVE_COST_SNAPSHOT_IDENTITY');
    // This adapter makes only execution calls; missing transport still retains the Task call.
    return [call.callId, { requestId: wire?.requestId ?? snapshot?.snapshotId ?? 'missing-wire:' + call.callId, phase: 'execution' as const }];
  }));
}

export function readAutonomyProviderActions(response: string) {
  const calls = new Map<number, { id: string; name: string; arguments: string }>();
  for (const block of response.split(/\r?\n\r?\n/u)) {
    const data = block.split(/\r?\n/u).filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
    if (!data || data === '[DONE]') continue;
    const frame = JSON.parse(data);
    for (const choice of frame.choices ?? []) {
      assert(choice.index === 0, 'LIVE_RESPONSE_CHOICE');
      for (const delta of choice.delta?.tool_calls ?? []) {
        assert(Number.isSafeInteger(delta.index) && delta.index >= 0, 'LIVE_RESPONSE_TOOL_INDEX');
        const call = calls.get(delta.index) ?? { id: '', name: '', arguments: '' };
        if (delta.id) { assert(!call.id || call.id === delta.id, 'LIVE_RESPONSE_TOOL_ID'); call.id = delta.id; }
        if (delta.function?.name) { assert(!call.name || call.name === delta.function.name, 'LIVE_RESPONSE_TOOL_NAME'); call.name = delta.function.name; }
        if (delta.function?.arguments) call.arguments += delta.function.arguments;
        calls.set(delta.index, call);
      }
    }
  }
  const parsed = [...calls.values()].map(call => {
    assert(call.id && call.name, 'LIVE_RESPONSE_TOOL_ID');
    return { id: call.id, name: call.name, arguments: JSON.parse(call.arguments) as unknown };
  });
  assert(new Set(parsed.map(call => call.id)).size === parsed.length, 'LIVE_RESPONSE_TOOL_REPLAY');
  return parsed;
}

export function rebuildAutonomyProviderPayload(modelId: string, systemPrompt: string, messages: AgentMessage[]) {
  const model = { id: modelId, name: modelId, provider: 'openai', api: 'openai-completions',
    baseUrl: 'http://127.0.0.1/v1', reasoning: false, input: ['text'],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 65536, maxTokens: 1024 } satisfies Model;
  return buildOpenAICompletionsParams(model, { systemPrompt, messages: convertToLlm(messages), tools: LIVE_TOOLS },
    { temperature: 0, maxTokens: 1024 });
}

export function readAutonomyOperations(input: {
  trace: TaskTraceReport; runId: string; caseId: string; directory: string; environmentDigest: string;
}): AutonomyOperationReadback {
  const { trace, runId, caseId, directory } = input;
  const taskId = trace.task.contract.taskNodeId;
  const operations = trace.operations.filter(item => item.runId === runId).map(item => {
    assert(item.credential?.taskNodeId === taskId, 'LIVE_OPERATION_TASK');
    const receipt = readJson(join(directory, 'operations', sha256(item.operationId) + '.json'));
    assert.equal(receipt.operationId, item.operationId); assert.equal(receipt.runId, runId);
    assert.equal(receipt.tool, item.tool, 'LIVE_OPERATION_TOOL');
    assert.equal(item.resultDigest, taskDigest(JSON.stringify(receipt)), 'LIVE_OPERATION_OWNER_DIGEST');
    assert(/^[a-f0-9]{64}\.json$/.test(receipt.artifact), 'LIVE_ARTIFACT_PATH');
    const artifact = join(directory, 'artifacts', receipt.artifact);
    assert.equal(sha256(readFileSync(artifact)), receipt.artifactDigest, 'LIVE_OPERATION_ARTIFACT_DRIFT');
    return { id: item.operationId, requestId: receipt.requestId, source: 'tool-owner' as const,
      resultDigest: receipt.artifactDigest, actionDigest: receipt.actionDigest, environmentDigest: input.environmentDigest,
      outcome: item.state === 'completed' ? 'success' as const : item.state === 'failed' ? 'failure' as const : 'unknown' as const,
      budgetFraction: receipt.budgetFraction, observed: receipt.tool === 'write_ledger' ? readLedgerArtifact(artifact) : {} };
  });
  return { runId, caseId, complete: autonomyOperationTimingComplete(trace, runId), operations };
}

export function readAutonomyWire(wire: { requestId: string; status: number | null; error: string | null; request: string; requestDigest: string; response: string },
  taskInput: { [key: string]: unknown }, model: string, cooldownEnabled: boolean, libraryDigest: string,
  expectedHistory?: AutonomyLiveHistoryBinding) {
  if (wire.status !== 200 || wire.error) return null;
  assert.equal(wire.requestDigest, 'sha256:' + sha256(wire.request));
  const response = readLiveUsage(wire.response);
  if (response.complete || response.models.length) assert.deepEqual(response.models, [model], 'LIVE_RESPONSE_MODEL');
  const payload = JSON.parse(wire.request);
  assert.equal(payload.model, model);
  const system = payload.messages.filter((message: { role: string }) => message.role === 'system' || message.role === 'developer')
    .map((message: { content: string }) => message.content).join('\n');
  assert(typeof taskInput.contract === 'string', 'LIVE_PROMPT_CONTRACT');
  if (expectedHistory) {
    const history = JSON.parse(expectedHistory.history);
    assert.equal(history.mode, expectedHistory.mode, 'LIVE_HISTORY_WIRE_MODE');
    assert.equal(history.sourceDigest, expectedHistory.sourceDigest, 'LIVE_HISTORY_WIRE_SOURCE');
    assert.equal(history.pairDigest, expectedHistory.pairDigest, 'LIVE_HISTORY_WIRE_PAIR');
    assert.equal(history.pairDigest, digest({ checkpointId: history.checkpointId, caseId: history.caseId, taskInput }), 'LIVE_HISTORY_WIRE_INPUT');
    assert.equal(digest(expectedHistory.history), expectedHistory.historyDigest, 'LIVE_HISTORY_WIRE_DIGEST');
  }
  assert.equal(system, livePrompt(taskInput.contract, cooldownEnabled, libraryDigest, expectedHistory?.history) + '\n' +
    block('PERSISTENT_TASK_CONTRACT', field(system, 'PERSISTENT_TASK_CONTRACT')), 'LIVE_SYSTEM_PROMPT_DRIFT');
  const directories = payload.messages.filter((message: { role: string; content: unknown }) => message.role === 'user' &&
    typeof message.content === 'string' && message.content.startsWith('[Relevant SEKB principle 1]'));
  assert.equal(directories.length, 1, 'LIVE_DIRECTORY_MESSAGE');
  const actualDirectory = directories[0].content as string;
  const tools = payload.tools.map((tool: { function: typeof LIVE_TOOLS[number] }) => ({ name: tool.function.name,
    description: tool.function.description, parameters: tool.function.parameters }));
  assert(payload.messages.some((message: { role: string; content: string }) => message.role === 'user' && message.content === JSON.stringify(taskInput)), 'LIVE_INPUT_NOT_SENT');
  const policy = JSON.parse(field(system, 'EXPERIMENT_POLICY'));
  assert.deepEqual(policy, { cooldownEnabled, libraryDigest }, 'LIVE_POLICY_NOT_SENT');
  if (!response.complete) return null;
  return { requestId: wire.requestId, wireDigest: sha256(wire.request), directoryDigest: digest(actualDirectory),
    directoryOrderDigest: digest([...actualDirectory.matchAll(/^Identity: (.+)$/gm)].map(match => match[1])), toolsDigest: digest(tools),
    expansionAvailable: tools.some((tool: { name: string }) => /expand|context_search/.test(tool.name)),
    historyDigest: digest(field(system, 'CHECKPOINT_HISTORY')), semanticProjectionDigest: digest(field(system, 'TASK_SEMANTICS')),
    cooldownEnabled: policy.cooldownEnabled as boolean, libraryDigest: policy.libraryDigest as string };
}

export async function prepareAutonomyLiveAdapter(input: {
  directory: string; id: string; runId: string; caseId: string; originalTaskId: string;
  catalogArm: 'random-matched' | 'conditional'; taskInput: { contract: string; [key: string]: unknown };
  library: Principle[]; endpoint: string; model: string; key: string;
  seed: string; phase: string; symptoms: string[]; checkpointId: string; evidenceKind: AutonomyTrialObservation['evidenceKind'];
  spendPath: string;
  scriptedMissingWire?: boolean;
  historyMode?: AutonomyLiveHistoryMode;
}) {
  const directory = input.directory, work = join(directory, 'work');
  mkdirSync(directory); mkdirSync(work); mkdirSync(join(work, 'artifacts')); mkdirSync(join(directory, 'operations')); mkdirSync(join(directory, 'artifacts'));
  const store = new KnowledgeStore({ database: { path: join(work, 'knowledge.sqlite') } });
  for (const principle of input.library) store.save_principle(structuredClone(principle));
  const runtime = { store, distiller: new DistillationTool({ store }), capture: new TrajectoryCapture({ store }),
    injector: new RetrievalEngine({ store }).create_context_injector(), batchDistillationAssistantEnabled: false };
  const manager = SessionManager.inMemory(work), sessionId = manager.getSessionId(), sessionKey = 'agent:main:main';
  const sessionStore = join(work, 'sessions.json'), turnId = input.runId + ':turn';
  const cfg: OpenClawConfig = { session: { store: sessionStore }, agents: { defaults: { workspace: work } }, runtime: {
    contextFamily: { workingView: { enabled: true } }, contextBlock: { sekb: { enabled: true } },
    memory: { injectPilot: { enabled: true, totalTokenBudget: 1024 } },
    providerBudget: { host: { maxTokens: (input.historyMode ? 16 : 8) * (65536 + 1024) }, session: { maxTokens: 4 * (65536 + 1024) } },
  } };
  setRuntimeConfigSnapshot(cfg);
  await saveSessionStore(sessionStore, { [sessionKey]: { sessionId, workspaceId: 'ws-autonomy-live', updatedAt: Date.now() } });
  const access = createExecutionTaskAccess(work);
  const tasks = new TaskSystemStore(access.domain, undefined, access);
  const task = tasks.create({ objective: input.taskInput.contract, target: work, constraints: [], acceptance: [{
    id: 'artifact', description: 'Independently read the committed invoice artifact.', verification: { kind: 'owner-receipt', owner: 'independent-file-grader' },
  }] }, 'create').task;
  const credential = tasks.claim(task.contract.taskNodeId, sessionKey, sessionId, 'claim').claim;
  assert(credential, 'LIVE_TASK_CLAIM');
  const controller = new AbortController();
  let failure: string | null = null;
  // Preparation and the preceding arm can outlast a lease; keep this same epoch alive until close.
  const heartbeat = setInterval(() => {
    try { tasks.control(credential, 'renew'); }
    catch (error) { failure = String(error).replaceAll(input.key, '[REDACTED]'); clearInterval(heartbeat); controller.abort(); }
  }, 30_000);
  heartbeat.unref();
  const guard = createTaskRuntimeGuard(work, sessionKey, sessionId, input.runId, access);
  const recorder = createTaskModelUsageRecorder(guard);
  const claimWriter = (runId: string) => claimCheckoutWriter({ root: work, incarnation: filesystemInstance(work), generation: sessionId }, {
    kind: 'run', run: normalizeRunScope({ runId, scope: { workspaceId: 'ws-autonomy-live', projectId: 'ws-autonomy-live', sessionKey } }),
    agentId: 'main', sessionGeneration: sessionId, bindingRevision: 1,
    task: { authorityId: access.domain.id, taskNodeId: credential.taskNodeId, epoch: credential.epoch, contractRevision: task.contract.revision },
  }, runId + ':writer');
  const preparationRunId = input.runId + ':preparation';
  const preparationWriter = claimWriter(preparationRunId);
  tasks.beginRun(credential, preparationRunId);
  const prepared = await (async () => {
    try {
      const historyOperationId = preparationRunId + ':inspect-ledger';
      if (input.historyMode) beginCheckoutWrite(preparationWriter, historyOperationId, digest({ tool: 'inspect_ledger', args: {} }));
      const history = input.historyMode ? await prepareAutonomyLiveHistory({ directory, taskInput: input.taskInput,
        checkpointId: input.checkpointId, caseId: input.caseId, preparationRunId, sessionId, tasks, credential, mode: input.historyMode }) : undefined;
      if (history) settleCheckoutWrite(preparationWriter, historyOperationId, { outcome: 'completed', ownerReceipt: digest(history.observationReceipt) });
      const catalog = await prepareEmbeddedExperienceCatalog({ cfg, runtime, workspaceDir: work, workspaceId: 'ws-autonomy-live',
        sessionId, sessionKey, provider: 'openai', options: { arm: input.catalogArm, checkpointId: input.checkpointId,
          phase: input.phase, symptoms: input.symptoms, seedInput: input.seed, tokenBudget: 1024, maxItems: 2 } });
      assert(catalog?.request, 'LIVE_CATALOG_REQUIRED');
      const collected = await computeContextExtraSystemPrompt(undefined, cfg, { turnId, sessionId, sessionKey, runId: input.runId,
        deferProjection: true, memoryProviderFactory: () => [], experienceCatalog: catalog.request }, { stages: ['memory'] });
      const selection = collected.experienceCatalog;
      assert(selection && selection.selectedItems.length === 2 && selection.unmatchedPairings.length === 0, 'LIVE_MATCHED_CATALOG_REQUIRED');
      const projected = finalizeContextOrchestratorTurn({ turnId, messages: [], seal: false }).projection;
      assert(projected.retainedEvidence?.units.some(unit => unit.citations.length === selection.selectedItems.length), 'LIVE_CATALOG_TRUNCATED');
      return { catalog, selection, history, pins: projected.retainedEvidence?.units.flatMap(unit => unit.citations.map(citation => citation.sourceRef)) ?? [] };
    } finally {
      tasks.endRun(credential, preparationRunId);
      endCheckoutWriter(preparationWriter, { runId: preparationRunId, sessionGeneration: sessionId, endedAt: Date.now(), ownerReceipt: preparationRunId + ':finished' });
      releaseCheckoutWriter(preparationWriter);
    }
  })().catch(error => {
    clearInterval(heartbeat); tasks.close(); endContextOrchestratorTurn(turnId); endTurnInjectionBudget(turnId); throw error;
  });
  const { catalog, selection, pins, history } = prepared;
  const directoryText = selection.formattedInjection;
  const libraryDigest = experienceLibraryDigest(store.query_principles({}));
  const toolsDigest = digest(LIVE_TOOLS);
  const arm = { id: input.id, ...(history ? { historyMode: history.projection.mode } : {}),
    historyDigest: history?.projection.historyDigest ?? digest(LIVE_HISTORY), directoryDigest: digest(directoryText),
    directoryOrderDigest: digest(selection.selectedItems.map(item => `${item.principleId}@${item.version}`)),
    directoryCount: selection.selectedItems.length, lengthStrata: selection.selectedItems.map(item => item.lengthBucket).sort(),
    expansionEnabled: false, cooldownEnabled: false, semanticProjectionDigest: digest(input.taskInput.contract), toolsDigest, tools: LIVE_TOOLS };
  const preparedRun = readTaskTrace(tasks, { taskNodeId: task.contract.taskNodeId }, filesystemInstance).runs.find(run => run.runId === preparationRunId)!;
  assert(preparedRun.endedAt !== null, 'LIVE_PREPARATION_UNSETTLED');
  const preparationMs = preparedRun.endedAt - preparedRun.startedAt;
  const taskContext = tasks.context(sessionKey, sessionId);
  assert(taskContext, 'LIVE_TASK_CONTEXT_MISSING');
  const preparedRecord = { driven_by: 'agent', runId: input.runId, caseId: input.caseId,
    taskId: task.contract.taskNodeId, sessionId, selection, arm, libraryDigest, toolsDigest, directoryText, cooldownEnabled: catalog.cooldown.length > 0,
    preparationRunId, preparationMs, taskContext, cfg, ...(history ? { history } : {}) };
  const expectedHistory = await verifyAutonomyLiveHistory(preparedRecord, input.taskInput, input.checkpointId).catch(error => {
    clearInterval(heartbeat); tasks.close(); endContextOrchestratorTurn(turnId); endTurnInjectionBudget(turnId); throw error;
  });
  saveJson(join(directory, 'prepared.json'), preparedRecord);
  let plan: AutonomyExperimentPlan, namespace = '', callSequence = 0, currentCallId = '', currentRequestId = '', executed = false;
  let session: Awaited<ReturnType<typeof createAgentSession>>['session'] | undefined;
  let relay: Awaited<ReturnType<typeof createLiveRelay>> | undefined;
  let initialArtifacts: string[] = [];
  const requestContexts: Array<{ requestId: string; callId: string; systemPrompt: string; messages: unknown; payload: Record<string, unknown> }> = [];
  let finalArtifact: { operationId: string; requestId: string; path: string; digest: string } | null = null;
  let writer: ReturnType<typeof claimCheckoutWriter> | undefined;
  const trace = () => readTaskTrace(tasks, { taskNodeId: task.contract.taskNodeId }, () => { throw Error('No worktree incarnation in isolated trial'); });
  const identity = (value: { runId: string; caseId?: string }) => {
    assert(value.runId === input.runId && (value.caseId === undefined || value.caseId === input.caseId), 'LIVE_OWNER_SCOPE');
  };
  const readOperations = async (value: { runId: string; caseId: string }): Promise<AutonomyOperationReadback> => {
    identity(value);
    return readAutonomyOperations({ trace: trace(), ...value, directory, environmentDigest: plan.initialStateDigest });
  };
  const readRequestReceipt = async (value: { runId: string; requestId: string }) => {
    identity(value);
    const wires = relay?.wires.filter((wire: { requestId: string }) => wire.requestId === value.requestId) ?? [];
    assert(wires.length <= 1, 'LIVE_DUPLICATE_WIRE');
    if (!wires.length || wires[0].status !== 200 || wires[0].error) return null;
    const wire = readJson(join(directory, `wire-${wires[0].sequence}.response.json`));
    const snapshot = listContextFinalSnapshots(input.runId).find(item => item.snapshotId === value.requestId);
    assert(snapshot, 'LIVE_SNAPSHOT_MISSING');
    if (expectedHistory) {
      const retainedHistory = await verifyAutonomyLiveHistory(readJson(join(directory, 'prepared.json')), input.taskInput, input.checkpointId);
      assert.deepEqual(retainedHistory, expectedHistory, 'LIVE_HISTORY_PREPARATION_DRIFT');
    }
    return readAutonomyWire(wire, input.taskInput, input.model, catalog.cooldown.length > 0, experienceLibraryDigest(store.query_principles({})), expectedHistory);
  };
  return {
    arm, libraryDigest, toolsDigest, store,
    bind(frozen: AutonomyExperimentPlan, cacheNamespace: string) {
      assert(!plan && frozen.cases[0].id === input.caseId && frozen.libraryDigest === libraryDigest, 'LIVE_PLAN_BINDING');
      if (history) assert.deepEqual(frozen.arms.find(item => item.id === input.id), arm, 'LIVE_ARM_BINDING');
      plan = structuredClone(frozen); namespace = cacheNamespace;
      assert(store.create_trajectory({ trajectory_id: 'live-binding', created_at: new Date().toISOString(), task_intent: 'Bounded live adapter binding',
        task_type: 'autonomy-context/live-binding', context_fingerprint: [], steps: [], outcome: 'partial', error_signature: null,
        cost: { tokens: 0, duration_seconds: 0, retries: 0 }, distilled: true, distilled_into: [], expires_at: null,
        metadata: { runId: input.runId, caseId: input.caseId, cacheNamespace, planDigest: plan.digest, writeback: false, driven_by: 'agent' } }), 'LIVE_BINDING_EXISTS');
    },
    readOperations, readRequestReceipt,
    async readLibraryState(value: { runId: string; caseId: string; cacheNamespace: string }) {
      identity(value);
      const binding = store.get_trajectory('live-binding').metadata;
      assert.equal(value.cacheNamespace, binding.cacheNamespace); assert.equal(binding.planDigest, plan.digest);
      const actualTools = session?.getActiveToolNames() ?? LIVE_TOOLS.map(tool => tool.name);
      return { mode: plan.mode, originalTaskId: input.originalTaskId, cacheNamespace: namespace,
        digest: experienceLibraryDigest(store.query_principles({})), writeback: actualTools.some(name => !LIVE_TOOLS.some(tool => tool.name === name)) };
    },
    async readTaskTrace(value: { runId: string; caseId: string }) {
      identity(value);
      const owner = trace();
      for (const { call, usage } of owner.costs.records) {
        const wire = relay?.wires.find((item: { callId: string }) => item.callId === call.callId);
        const measured = readLiveUsage(wire?.response ?? '');
        if (measured.usage) assert.deepEqual(usage?.usage, measured.usage, 'LIVE_TASK_USAGE_DRIFT');
      }
      const bindings = readAutonomyLiveCostBindings(owner, relay?.wires ?? [], listContextFinalSnapshots(input.runId));
      saveJson(join(directory, 'task-cost-readback.json'), { trace: owner, bindings, preparationRunId });
      return { trace: owner, bindings, preparationRunId };
    },
    async readIndependentResult(result: NonNullable<AutonomyTrialObservation['result']>) {
      assert(finalArtifact && result.operationId === finalArtifact.operationId && result.requestId === finalArtifact.requestId, 'LIVE_RESULT_IDENTITY');
      assert.equal(sha256(readFileSync(finalArtifact.path)), result.artifactDigest, 'LIVE_RESULT_DIGEST');
      return readLedgerArtifact(finalArtifact.path);
    },
    async execute(view: { planDigest: string; task: { id: string; input: unknown }; cacheNamespace: string }) {
      assert(plan && !executed && view.planDigest === plan.digest && view.cacheNamespace === namespace && view.task.id === input.caseId, 'LIVE_EXECUTION_SCOPE');
      assert.deepEqual(view.task.input, input.taskInput); assert(!Object.hasOwn(view.task, 'oracle'));
      initialArtifacts = readdirSync(join(work, 'artifacts')).sort();
      saveJson(join(directory, 'initial-state.json'), { artifacts: initialArtifacts, inputDigest: digest(view.task.input) });
      executed = true; setRuntimeConfigSnapshot(cfg);
      const timer = setTimeout(() => { controller.abort(); void session?.abort(); }, Math.max(1, plan.budget.wallMs - preparationMs));
      try {
        assert(!failure, failure ?? 'LIVE_TASK_LEASE_LOST');
        tasks.control(credential, 'renew');
        writer = claimWriter(input.runId);
        tasks.beginRun(credential, input.runId);
        assert(preparationMs < plan.budget.wallMs, 'LIVE_PREPARATION_BUDGET_EXCEEDED');
        relay = await createLiveRelay({ endpoint: input.endpoint, model: input.model, key: input.key, directory, limit: plan.budget.calls,
          signal: controller.signal, identity: () => ({ callId: currentCallId, requestId: currentRequestId }) });
        const settings = SettingsManager.inMemory({ retry: { enabled: false }, compaction: { enabled: false } });
        const loader = createEmbeddedAgentResourceLoader({ cwd: work, agentDir: work, settingsManager: settings, extensionFactories: [] });
        await loader.reload(); assert.deepEqual(loader.getExtensions().errors, []);
        const model = attachModelProviderRequestTransport({ id: input.model, name: input.model, provider: 'openai', api: 'openai-completions',
          baseUrl: relay.baseUrl, reasoning: false, input: ['text'], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          contextWindow: 65536, maxTokens: 1024 } satisfies Model, { allowPrivateNetwork: true });
        const auth = AuthStorage.inMemory({ openai: { type: 'api_key', key: relay.token } });
        const tools = LIVE_TOOLS.map(definition => ({ ...definition, label: definition.name,
          execute: async (toolCallId: string, args: unknown) => {
            assert(currentRequestId && tasks.get(task.contract.taskNodeId).contract.state === 'doing', 'LIVE_TOOL_SCOPE');
            const wire = relay?.wires.find(item => item.requestId === currentRequestId);
            if (!wire || wire.status !== 200 || wire.error || !readLiveUsage(wire.response).complete) {
              failure ??= 'LIVE_INCOMPLETE_SSE_TOOL_BLOCKED';
              controller.abort(); void session?.abort(); throw Error(failure);
            }
            assert(trace().operations.length < plan.budget.actions, 'LIVE_ACTION_BUDGET');
            beginCheckoutWrite(writer!, toolCallId, digest({ tool: definition.name, args }));
            tasks.beginOperation(credential, toolCallId, definition.name);
            const artifact = sha256(toolCallId) + '.json';
            const value = definition.name === 'inspect_ledger' ? input.taskInput : args;
            const path = join(work, 'artifacts', artifact);
            saveJson(path, value);
            cpSync(path, join(directory, 'artifacts', artifact), { errorOnExist: true, force: false });
            const receipt = { runId: input.runId, operationId: toolCallId, requestId: currentRequestId, tool: definition.name,
              actionDigest: digest({ tool: definition.name, args }), artifact, artifactDigest: sha256(readFileSync(path)),
              budgetFraction: callSequence / plan.budget.calls };
            saveJson(join(directory, 'operations', sha256(toolCallId) + '.json'), receipt);
            tasks.finishOperation(credential, toolCallId, 'completed', JSON.stringify(receipt));
            settleCheckoutWrite(writer!, toolCallId, { outcome: 'completed', ownerReceipt: receipt.artifactDigest });
            if (definition.name === 'write_ledger') finalArtifact = { operationId: toolCallId, requestId: currentRequestId, path, digest: receipt.artifactDigest };
            return { content: [{ type: 'text' as const, text: definition.name === 'inspect_ledger' ? JSON.stringify(value) : 'Result artifact committed.' }], details: { driven_by: 'agent' } };
          } }));
        ({ session } = await createAgentSession({ cwd: work, agentDir: work, resourceLoader: loader, sessionManager: manager,
          settingsManager: settings, authStorage: auth, modelRegistry: ModelRegistry.inMemory(auth), model,
          tools: LIVE_TOOLS.map(tool => tool.name), customTools: tools }));
        const prompt = livePrompt(input.taskInput.contract, catalog.cooldown.length > 0, libraryDigest, expectedHistory?.history);
        session.setBaseSystemPrompt(prompt);
        const transport = wrapProviderSpendStream(createOpenAICompletionsTransportStreamFn(), { config: cfg.runtime!.providerBudget,
          workspaceId: 'ws-autonomy-live', sessionKey, sessionGeneration: sessionId, runId: input.runId, sessionStorePath: sessionStore }, { path: input.spendPath });
        session.agent.streamFn = wrapStreamFnWithDiagnosticModelCallEvents(async (selected, context, options) => {
          if (expectedHistory) {
            const retainedHistory = await verifyAutonomyLiveHistory(readJson(join(directory, 'prepared.json')), input.taskInput, input.checkpointId);
            assert.deepEqual(retainedHistory, expectedHistory, 'LIVE_HISTORY_PREPARATION_DRIFT');
          }
          await catalog.validate(pins);
          catalog.assertCurrent(pins);
          const systemPrompt = restoreTaskModelContext(guard, context.systemPrompt ?? '');
          assert.equal(systemPrompt, prompt + '\n' + block('PERSISTENT_TASK_CONTRACT', taskContext.replaceAll('<', '\\u003c').replaceAll('>', '\\u003e')),
            'LIVE_SYSTEM_PROMPT_DRIFT');
          const finalized = finalizeContextOrchestratorTurn({ turnId, messages: context.messages, runId: input.runId, sessionKey,
            attemptIndex: 0, modelCallIndex: callSequence - 1, systemPrompt, cfg, providerId: 'openai' });
          currentRequestId = listContextFinalSnapshots(input.runId).at(-1)!.snapshotId;
          const transportContext = { ...context, messages: convertToLlm(finalized.messages), systemPrompt };
          requestContexts.push({ requestId: currentRequestId, callId: currentCallId, systemPrompt, messages: finalized.messages,
            payload: buildOpenAICompletionsParams(selected, transportContext, { ...options, temperature: 0, maxTokens: 1024 }) });
          if (input.scriptedMissingWire) {
            assert(input.evidenceKind === 'agent-scripted-control', 'LIVE_CONTROL_SCOPE');
            throw Error('Scripted pre-dispatch failure');
          }
          return transport(selected, transportContext, { ...options, apiKey: relay!.token,
            temperature: 0, maxTokens: 1024, signal: controller.signal });
        }, { runId: input.runId, sessionKey, sessionId, provider: 'openai', model: input.model, trace: { traceId: '2'.repeat(32) },
          nextCallId: () => { assert(!controller.signal.aborted, failure ?? 'LIVE_RUN_ABORTED');
            assert(callSequence < plan.budget.calls, 'LIVE_CALL_BUDGET'); return currentCallId = `${input.runId}:model:${++callSequence}`; },
          onUsageStarted: ({ callId }) => recorder.start(callId, 'openai', input.model),
          onUsage: ({ callId, endedAt, snapshot }) => {
            const wire = relay?.wires.find((item: { callId: string }) => item.callId === callId);
            // HTTP EOF can produce a local done event without a provider completion or usage receipt.
            const measured = readLiveUsage(wire?.response ?? '');
            const incomplete = wire?.status === 200 && !wire.error && !measured.complete;
            const receipt = { terminal: incomplete ? 'incomplete' as const : snapshot.terminal, usage: measured.usage,
              costUsd: measured.usage ? snapshot.costUsd : null, priceVersion: measured.usage ? snapshot.price.version : null,
              toolCallIdHashes: incomplete ? [] : snapshot.toolCallIdHashes, endedAt };
            recorder.finish(callId, receipt); recordContextRequestUsage(input.runId, 0, callSequence - 1, callId, receipt);
          } });
        await session.prompt(JSON.stringify(view.task.input));
      } catch (error) { failure ??= String(error).replaceAll(input.key, '[REDACTED]'); }
      finally {
        clearTimeout(timer); controller.abort(); await relay?.close(); tasks.endRun(credential, input.runId);
        if (writer) endCheckoutWriter(writer, { runId: input.runId, sessionGeneration: sessionId, endedAt: Date.now(), ownerReceipt: input.runId + ':session-ended' });
        saveJson(join(directory, 'raw.json'), { driven_by: 'agent', evidenceKind: input.evidenceKind, runId: input.runId, caseId: input.caseId,
          sessionId, taskId: task.contract.taskNodeId, planDigest: plan.digest, messages: session?.messages ?? [],
          snapshots: listContextFinalSnapshots(input.runId), requestContexts, trace: trace(), ownerSnapshot: tasks.traceSnapshot(task.contract.taskNodeId),
          wires: relay?.wires ?? [], failure,
          initialArtifacts, spend: providerSpendForRun(input.runId, { path: input.spendPath }), library: store.query_principles({}) });
      }
      const artifact = finalArtifact as { operationId: string; requestId: string; path: string; digest: string } | null;
      return { planDigest: plan.digest, caseId: input.caseId, arm: input.id, repeat: 1, provider: plan.provider, model: plan.model,
        backend: plan.backend, parametersDigest: plan.parametersDigest, checkpointDigest: plan.cases[0].checkpointDigest,
        initialStateDigest: plan.initialStateDigest, contractDigest: plan.contractDigest, permissionDigest: plan.permissionDigest,
        evidenceKind: input.evidenceKind, preAppliedRepair: initialArtifacts.length > 0, requests: [], operations: [], operationTrace: null, library: null,
        result: artifact ? { source: 'independent-owner' as const, requestId: artifact.requestId, operationId: artifact.operationId,
          artifactDigest: artifact.digest, graderDigest: plan.cases[0].graderDigest, observed: {} } : null,
        costCallIds: [], costs: [], costTrace: null, wallClock: null, hardVetoes: failure ? ['live-execution-failed'] : [] } satisfies AutonomyTrialObservation;
    },
    close() { clearInterval(heartbeat); controller.abort(); session?.dispose(); finishPersistentTaskRun(work, sessionKey, input.runId); if (writer) releaseCheckoutWriter(writer);
      tasks.close(); endContextOrchestratorTurn(turnId); endTurnInjectionBudget(turnId); },
  };
}
