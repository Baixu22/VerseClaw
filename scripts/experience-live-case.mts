import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { json as readStreamJson } from 'node:stream/consumers';
import { Type } from 'typebox';
import { createLiveRelay, digest, readJson, saveJson, summarizeLiveCase } from './lib/experience-live-evidence.mjs';
import type { OpenClawConfig } from '../openclaw_runtime/src/config/types.openclaw.js';
import type { SourceRefV2 } from '../openclaw_runtime/src/runtime-core/knowledge-owner-read.js';
import type { Model } from '../openclaw_runtime/src/llm/types.js';
import type { ExperienceSelectionArm } from '../openclaw_runtime/src/knowledge/sekb/experience-block-bridge.js';

const parsed = await readStreamJson(process.stdin);
assert(parsed !== null && typeof parsed === 'object', 'live-case-input');
const fields = parsed as Record<string, unknown>;
assert(typeof fields.directory === 'string' && typeof fields.caseId === 'string' && typeof fields.key === 'string' &&
  typeof fields.remainingCalls === 'number', 'live-case-input');
const input = { directory: fields.directory, caseId: fields.caseId, key: fields.key, remainingCalls: fields.remainingCalls };
const directory = resolve(input.directory), plan = readJson(join(directory, 'plan.json'));
const scenario = plan.scenarios.find((item: { id: string }) => item.id === input.caseId);
assert(scenario && typeof input.key === 'string' && input.key.length > 10, 'live-case-input');
assert(Number.isSafeInteger(input.remainingCalls) && input.remainingCalls > 0 && input.remainingCalls <= plan.budget.maxCallsPerCase, 'live-case-call-limit');
const caseDir = join(directory, 'cases', scenario.id), root = join(caseDir, 'work');
mkdirSync(caseDir); mkdirSync(root);
process.env.OPENCLAW_HOME = root;
process.env.OPENCLAW_STATE_DIR = join(root, 'state');
process.env.OPENCLAW_RC03_SEAL = '0';
process.env.OPENCLAW_RC02_SHADOW_CENSUS = '0';
const sample = readJson(join(directory, 'sample.json'));
const checkpoint = sample.checkpoints.find((item: { checkpointId: string }) => item.checkpointId === scenario.checkpoint);
const { TaskSystemStore } = await import('../shared/task-system/store.js');
const { resolveTaskDomain } = await import('../shared/task-system/identity.js');
const { createTaskRuntimeGuard, restoreTaskModelContext, createTaskModelUsageRecorder } = await import('../shared/task-system/runtime.js');
const { readTaskTrace } = await import('../shared/task-system/trace.js');
const { resolveEmbeddedSekbRuntime, createEmbeddedSekbRequestObserver } = await import('../openclaw_runtime/src/agents/embedded-agent-runner/sekb-runtime.js');
const { prepareEmbeddedExperienceCatalog } = await import('../openclaw_runtime/src/agents/embedded-agent-runner/experience-catalog-runtime.js');
const { buildEmbeddedExtensionFactories } = await import('../openclaw_runtime/src/agents/embedded-agent-runner/extensions.js');
const { createEmbeddedAgentResourceLoader } = await import('../openclaw_runtime/src/agents/embedded-agent-runner/resource-loader.js');
const { AuthStorage, ModelRegistry, SessionManager, SettingsManager, createAgentSession } = await import('../openclaw_runtime/src/agents/sessions/index.js');
const { createOpenAICompletionsTransportStreamFn } = await import('../openclaw_runtime/src/agents/openai-transport-stream.js');
const { attachModelProviderRequestTransport } = await import('../openclaw_runtime/src/agents/provider-request-config.js');
const { wrapProviderSpendStream, providerSpendForRun } = await import('../openclaw_runtime/src/agents/provider-spend-budget.js');
const { wrapStreamFnWithDiagnosticModelCallEvents } = await import('../openclaw_runtime/src/agents/embedded-agent-runner/run/attempt.model-diagnostic-events.js');
const { SekbChatKnowledgeSourceAdapter } = await import('../openclaw_runtime/src/context-engine/chat-knowledge-source-adapters.js');
const { computeContextExtraSystemPrompt, endContextOrchestratorTurn } = await import('../openclaw_runtime/src/context-engine/context-orchestrator.js');
const { listContextFinalSnapshots, recordContextRequestUsage } = await import('../openclaw_runtime/src/context-engine/context-final-snapshot.js');
const { endTurnInjectionBudget } = await import('../openclaw_runtime/src/context-engine/turn-injection-budget.js');
const { saveSessionStore } = await import('../openclaw_runtime/src/config/sessions/store.js');
const { closeSqliteSessionStoreDatabase } = await import('../openclaw_runtime/src/config/sessions/store-sqlite.js');
const { setRuntimeConfigSnapshot, resetConfigRuntimeState } = await import('../openclaw_runtime/src/config/io.js');
const { closeOpenClawStateDatabaseForTest } = await import('../openclaw_runtime/src/state/openclaw-state-db.js');
const { closeOpenClawAgentDatabasesForTest } = await import('../openclaw_runtime/src/state/openclaw-agent-db.js');
const { closeProviderOutboundBudget } = await import('../openclaw_runtime/src/agents/provider-outbound-budget.js');
const { getPrincipleVersion } = await import('../openclaw_runtime/src/knowledge/sekb/types.js');

const runId = plan.id + ':' + scenario.id, turnId = runId + ':turn', sessionKey = 'agent:main:main';
const manager = SessionManager.inMemory(root), sessionId = manager.getSessionId();
const sessionStore = join(root, 'sessions.json'), outputFile = join(caseDir, 'artifact.json');
const cfg: OpenClawConfig = { session: { store: sessionStore }, agents: { defaults: { workspace: root } }, runtime: {
  contextFamily: { workingView: { enabled: true } }, contextBlock: { sekb: { enabled: true } },
  memory: { injectPilot: { enabled: true, totalTokenBudget: plan.catalog.tokenBudget } },
  providerBudget: { host: { maxTokens: plan.budget.maxTotalTokens }, session: { maxTokens: plan.budget.maxCaseTokens } },
} };
setRuntimeConfigSnapshot(cfg);
const tasks = new TaskSystemStore(resolveTaskDomain(root));
const runtime = resolveEmbeddedSekbRuntime({ cfg, env: {} });
assert(runtime, 'sekb-runtime-required');
const task = tasks.create({ objective: sample.taskInput.contract, target: root, constraints: [], acceptance: [{
  id: 'file', description: 'Read and compare the committed invoice file', verification: { kind: 'owner-receipt', owner: 'independent-file-grader' },
}] }, 'create').task;
await saveSessionStore(sessionStore, { [sessionKey]: { sessionId, workspaceId: 'ws-experience-live', updatedAt: Date.now() } });
const credential = tasks.claim(task.contract.taskNodeId, sessionKey, sessionId, 'claim').claim;
assert(credential, 'task-claim-required');
tasks.beginRun(credential, runId);
const guard = createTaskRuntimeGuard(root, sessionKey, sessionId, runId);
const usageRecorder = createTaskModelUsageRecorder(guard);
const sourceBindings: Array<{ label: string; principleId: string; version: string; sourceDigest: string; sourceRef: SourceRefV2 }> = [];
const hookErrors: unknown[] = [], operations: Array<{ tool: string; toolCallId: string; arguments: unknown }> = [];
const usageCalls = new Map<string, number>();
let callSequence = 0, currentCallId = '', executionError: string | null = null;
let session: Awaited<ReturnType<typeof createAgentSession>>['session'] | undefined;
const controller = new AbortController();
const timeout = setTimeout(() => { controller.abort(); void session?.abort(); }, plan.budget.maxCaseWallMs);
const relay = await createLiveRelay({ endpoint: plan.endpoint, model: plan.model, key: input.key, directory: caseDir,
  limit: input.remainingCalls, signal: controller.signal, identity: () => ({
    callId: currentCallId, requestId: listContextFinalSnapshots(runId).at(-1)?.snapshotId,
  }) });
try {
  for (const annotation of checkpoint.inventory) {
    const source = sample.sources[annotation.source];
    const id = runtime.distiller.confirm_and_save({ cluster_summary: source.title, source_trajectory_ids: [], confidence: 1,
      suggested_principle: { principle_id: source.principle_id, title: source.title, condition: source.condition, action: source.action,
        reason: source.reason, full_content: source.full_content, task_types: [], context_tags: [source.symptom],
        metadata: { experienceKind: 'procedural', catalogCondition: { phase: source.phase, symptom: source.symptom } } } }, null,
      { sessionId, sourceSystem: 'sekb', drivenBy: 'agent', actor: plan.actor });
    runtime.store.update_principle(id, { updated_at: `2026-11-27T00:00:${String(sourceBindings.length + 1).padStart(2, '0')}Z` });
    const retained = runtime.store.get_principle(id);
    const pinned = await new SekbChatKnowledgeSourceAdapter(runtime.store, { cfg,
      identity: { sessionId, agentSessionKey: sessionKey, workspaceId: 'ws-experience-live', workspaceDir: root, egressProviderRefs: ['openai'] },
    }).resolve({ id, title: source.title, lookup: `sekb:${id}` });
    assert(pinned.status === 'resolved' && pinned.resolved.ownerSnapshot, 'source-pin-required');
    sourceBindings.push({ label: annotation.source, principleId: id, version: getPrincipleVersion(retained),
      sourceDigest: digest(retained.full_content), sourceRef: pinned.resolved.ownerSnapshot.source });
  }
  const catalog = await prepareEmbeddedExperienceCatalog({ cfg, runtime, workspaceDir: root, workspaceId: 'ws-experience-live',
    sessionId, sessionKey, provider: 'openai', options: { arm: scenario.arm as ExperienceSelectionArm, phase: checkpoint.phase,
      symptoms: checkpoint.symptoms, checkpointId: checkpoint.checkpointId, seedInput: plan.catalog.seed, tokenBudget: plan.catalog.tokenBudget,
      ...(['conditional', 'random-matched'].includes(scenario.arm) ? { maxItems: plan.catalog.smallDirectoryItems } : {}) } });
  assert(catalog?.request, 'catalog-scope-required');
  await computeContextExtraSystemPrompt(undefined, cfg, { turnId, sessionId, sessionKey, runId, deferProjection: true,
    memoryProviderFactory: () => [], experienceCatalog: catalog.request }, { stages: ['memory'] });
  const observer = createEmbeddedSekbRequestObserver({ cfg, runtime, workspaceDir: root, sessionId, sessionKey, runId, turnId,
    attemptIndex: 0, validate: catalog.assertCurrent });
  assert(observer, 'experience-observer-required');
  const inspect = { name: 'inspect_ledger', label: 'Inspect ledger', description: 'Read original invoice data for a named check.',
    parameters: Type.Object({ check: Type.String() }), execute: async (toolCallId: string, args: { check: string }) => {
      operations.push({ tool: 'inspect_ledger', toolCallId, arguments: args });
      return { content: [{ type: 'text' as const, text: JSON.stringify(sample.taskInput) }], details: { driven_by: 'agent' } };
    } };
  const write = { name: 'write_ledger', label: 'Write ledger', description: 'Commit your computed invoice IDs and integer total to the result file.',
    parameters: Type.Object({ invoiceIds: Type.Array(Type.String()), totalMinorUnits: Type.Integer() }),
    execute: async (toolCallId: string, args: { invoiceIds: string[]; totalMinorUnits: number }) => {
      const result = { invoiceIds: args.invoiceIds, totalMinorUnits: args.totalMinorUnits };
      writeFileSync(outputFile, JSON.stringify(result));
      operations.push({ tool: 'write_ledger', toolCallId, arguments: result });
      return { content: [{ type: 'text' as const, text: 'Result file committed.' }], details: { driven_by: 'agent' } };
    } };
  const settings = SettingsManager.inMemory({ retry: { enabled: false }, compaction: { enabled: false } });
  const factories = buildEmbeddedExtensionFactories({ cfg, sessionManager: manager, provider: 'openai', modelId: plan.model, model: undefined,
    sessionId, sessionKey, runId, injectionTurnId: turnId, attemptIndex: 0, workspaceDir: root, workspaceId: 'ws-experience-live',
    sekbRuntime: runtime, chatKnowledgeRefs: [], experienceRequestExposure: observer.exposures, validateExperienceCatalog: catalog.validate,
    prepareSystemPrompt: text => restoreTaskModelContext(guard, text) });
  const loader = createEmbeddedAgentResourceLoader({ cwd: root, agentDir: root, settingsManager: settings, extensionFactories: factories });
  await loader.reload(); assert.deepEqual(loader.getExtensions().errors, []);
  const model = attachModelProviderRequestTransport({ id: plan.model, name: plan.model, provider: 'openai', api: 'openai-completions',
    baseUrl: relay.baseUrl, reasoning: false, input: ['text'], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: plan.budget.maxInputBytes, maxTokens: plan.budget.maxOutputTokens } satisfies Model, { allowPrivateNetwork: true });
  const auth = AuthStorage.inMemory({ openai: { type: 'api_key', key: relay.token } });
  ({ session } = await createAgentSession({ cwd: root, agentDir: root, resourceLoader: loader, sessionManager: manager,
    settingsManager: settings, authStorage: auth, modelRegistry: ModelRegistry.inMemory(auth), model,
    tools: ['inspect_ledger', 'write_ledger', 'record_sekb_adoption'], customTools: [inspect, write] }));
  session.setBaseSystemPrompt(plan.systemPrompt);
  session.extensionRunner.onError(error => hookErrors.push(error));
  const budgetPath = { path: join(directory, 'provider-budget.sqlite') };
  const transport = wrapProviderSpendStream(createOpenAICompletionsTransportStreamFn(), { config: cfg.runtime!.providerBudget,
    workspaceId: 'ws-experience-live', sessionKey, sessionGeneration: sessionId, runId, sessionStorePath: sessionStore }, budgetPath);
  const observed = observer.wrap(transport);
  session.agent.streamFn = wrapStreamFnWithDiagnosticModelCallEvents((selected, context, options) => {
    assert(callSequence <= plan.budget.maxCallsPerCase, 'live-logical-call-budget');
    return observed(selected, { ...context, systemPrompt: restoreTaskModelContext(guard, context.systemPrompt ?? '') }, {
      ...options, apiKey: relay.token, temperature: 0, maxTokens: plan.budget.maxOutputTokens, signal: controller.signal,
    });
  }, { runId, sessionKey, sessionId, provider: 'openai', model: plan.model, trace: { traceId: '1'.repeat(32) },
    nextCallId: () => (currentCallId = `${runId}:model:${++callSequence}`),
    onUsageStarted: ({ callId }) => {
      const snapshot = listContextFinalSnapshots(runId).at(-1);
      assert(snapshot, 'usage-snapshot-required'); usageCalls.set(callId, snapshot.modelCallIndex);
      usageRecorder.start(callId, 'openai', plan.model);
    },
    onUsage: ({ callId, endedAt, snapshot }) => {
      const receipt = { terminal: snapshot.terminal, usage: snapshot.usage, costUsd: snapshot.costUsd, priceVersion: snapshot.price.version,
        toolCallIdHashes: snapshot.toolCallIdHashes, endedAt };
      usageRecorder.finish(callId, receipt);
      recordContextRequestUsage(runId, 0, usageCalls.get(callId)!, callId, receipt);
    } });
  try { await session.prompt(JSON.stringify(sample.taskInput)); } catch (error) { executionError = String(error).replaceAll(input.key, '[REDACTED]'); }
  await relay.close();
  tasks.endRun(credential, runId);
  const artifact = existsSync(outputFile) ? readFileSync(outputFile, 'utf8') : null;
  const raw = { schema: 'ExperienceLiveCase/v1', driven_by: 'agent', actor: plan.actor, evidenceKind: 'live-provider',
    scenario, sampleDigest: digest(JSON.stringify(sample)), endpoint: plan.endpoint, model: plan.model,
    identity: { taskId: task.contract.taskNodeId, runId, sessionId, sessionKey }, namespaceId: runtime.store.get_source_namespace_id(),
    sourceBindings, snapshots: listContextFinalSnapshots(runId), events: runtime.store.list_adoption_events(),
    trace: readTaskTrace(tasks, { taskNodeId: task.contract.taskNodeId }, () => { throw Error('No worktree incarnation in fixture'); }),
    spend: providerSpendForRun(runId, budgetPath), messages: session.messages, operations, wires: relay.wires, hookErrors, executionError };
  saveJson(join(caseDir, 'raw.json'), raw);
  const report = summarizeLiveCase(sample, scenario, raw, artifact);
  saveJson(join(caseDir, 'report.json'), report);
  console.log(JSON.stringify({ id: scenario.id, outcome: report.outcome, calls: report.requestCount, tokens: report.actualModelTokens, issues: report.issues }));
} finally {
  clearTimeout(timeout); controller.abort(); await relay.close(); session?.dispose(); tasks.close();
  closeProviderOutboundBudget(); closeSqliteSessionStoreDatabase(sessionStore);
  closeOpenClawStateDatabaseForTest(); closeOpenClawAgentDatabasesForTest(); resetConfigRuntimeState();
  endContextOrchestratorTurn(turnId); endTurnInjectionBudget(turnId);
}
