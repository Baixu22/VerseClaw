// @vitest-environment node
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { Type } from 'typebox';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runWithExperienceRequest, type ExperienceRequestExposure } from '../../openclaw_runtime/src/context-engine/experience-request';
import { buildGuardedModelFetch } from '../../openclaw_runtime/src/agents/provider-transport-fetch';
import { attachModelProviderRequestTransport } from '../../openclaw_runtime/src/agents/provider-request-config';
import { closeProviderOutboundBudget, resetProviderOutboundBudget } from '../../openclaw_runtime/src/agents/provider-outbound-budget';
import { digestOwnerReadContent, type SourceRefV2 } from '../../openclaw_runtime/src/runtime-core/knowledge-owner-read';
import type { Model } from '../../openclaw_runtime/src/llm/types';
import { TaskSystemStore } from '../../shared/task-system/store';
import { resolveTaskDomain } from '../../shared/task-system/identity';
import { createTaskRuntimeGuard, restoreTaskModelContext } from '../../shared/task-system/runtime';
import { createEmbeddedSekbRequestObserver, resolveEmbeddedSekbRuntime } from '../../openclaw_runtime/src/agents/embedded-agent-runner/sekb-runtime';
import { buildEmbeddedExtensionFactories } from '../../openclaw_runtime/src/agents/embedded-agent-runner/extensions';
import { createEmbeddedAgentResourceLoader } from '../../openclaw_runtime/src/agents/embedded-agent-runner/resource-loader';
import { AuthStorage, ModelRegistry, SessionManager, SettingsManager, createAgentSession } from '../../openclaw_runtime/src/agents/sessions';
import { createOpenAICompletionsTransportStreamFn } from '../../openclaw_runtime/src/agents/openai-transport-stream';
import { SekbChatKnowledgeSourceAdapter } from '../../openclaw_runtime/src/context-engine/chat-knowledge-source-adapters';
import { endContextOrchestratorTurn } from '../../openclaw_runtime/src/context-engine/context-orchestrator';
import { computeContextExtraSystemPrompt } from '../../openclaw_runtime/src/context-engine/context-orchestrator';
import { prepareEmbeddedExperienceCatalog } from '../../openclaw_runtime/src/agents/embedded-agent-runner/experience-catalog-runtime';
import { endTurnInjectionBudget } from '../../openclaw_runtime/src/context-engine/turn-injection-budget';
import { listContextFinalSnapshots, resetContextFinalSnapshotsForTests } from '../../openclaw_runtime/src/context-engine/context-final-snapshot';
import { saveSessionStore } from '../../openclaw_runtime/src/config/sessions/store';
import { closeSqliteSessionStoreDatabase } from '../../openclaw_runtime/src/config/sessions/store-sqlite';
import { setRuntimeConfigSnapshot, resetConfigRuntimeState } from '../../openclaw_runtime/src/config/io';
import { closeOpenClawStateDatabaseForTest } from '../../openclaw_runtime/src/state/openclaw-state-db';
import { closeOpenClawAgentDatabasesForTest } from '../../openclaw_runtime/src/state/openclaw-agent-db';
import type { OpenClawConfig } from '../../openclaw_runtime/src/config/types.openclaw';
import frozen from '../../harness/specs/fixtures/autonomy-context-system/experience-selection/frozen-opportunities.json';
import matrix from '../../harness/specs/fixtures/autonomy-context-system/experience-selection/request-matrix.v2.json';
import cooldownMatrix from '../../harness/specs/fixtures/autonomy-context-system/experience-selection/cooldown-matrix.v1.json';
import { mintContextHandle } from '../../openclaw_runtime/src/context-engine/context-folding/expand';
import type { ExperienceOpportunity } from '../../openclaw_runtime/src/knowledge/sekb/experience-cooldown';
import type { WorkspaceId } from '../../shared/types/identity-scope';
import { getPrincipleVersion } from '../../openclaw_runtime/src/knowledge/sekb/types';
import type { ExperienceSelectionArm } from '../../openclaw_runtime/src/knowledge/sekb/experience-block-bridge';

afterEach(() => { closeProviderOutboundBudget(); resetProviderOutboundBudget(); vi.unstubAllEnvs(); });

describe('experience at guarded physical HTTP dispatch', () => {
  const scenarios = [
    { id: 'legacy-loop', checkpoint: 'initial-import', arm: null, behavior: 'adopt' },
    { id: 'legacy-direct', checkpoint: 'initial-import', arm: null, behavior: 'direct' },
    ...(process.env.CLAWX_EXPERIENCE_COOLDOWN_OUTPUT ? cooldownMatrix.scenarios : matrix.scenarios),
  ];
  it.each(scenarios)('joins real session requests and owner receipts, $id', async scenario => {
    const directReply = scenario.behavior === 'direct';
    const catalogEnabled = scenario.arm !== null;
    const cooldownMode = 'cooldownMode' in scenario ? scenario.cooldownMode as string : undefined;
    const checkpoint = frozen.checkpoints.find(item => item.checkpointId === scenario.checkpoint)!;
    const root = mkdtempSync('D:/tmp/experience-request-loop-');
    const runId = 'experience-http-loop', turnId = runId + '-turn';
    const sessionKey = catalogEnabled ? 'agent:main:main' : 'agent:main:experience-http';
    const manager = SessionManager.inMemory(root);
    const sessionId = manager.getSessionId();
    const sessionStore = join(root, 'sessions.json');
    const outputFile = join(root, 'invoices.json');
    vi.stubEnv('OPENCLAW_HOME', root);
    vi.stubEnv('OPENCLAW_STATE_DIR', join(root, 'state'));
    vi.stubEnv('OPENCLAW_RC03_SEAL', '0');
    vi.stubEnv('OPENCLAW_RC02_SHADOW_CENSUS', '0');
    const cfg: OpenClawConfig = { session: { store: sessionStore },
      agents: { defaults: { workspace: root } }, runtime: {
        contextFamily: { workingView: { enabled: true } }, contextBlock: { sekb: { enabled: true } },
        ...(catalogEnabled ? { memory: { injectPilot: { enabled: true, totalTokenBudget: matrix.tokenBudget } } } : {}),
      } };
    const configPath = join(root, 'openclaw.json');
    vi.stubEnv('OPENCLAW_CONFIG_PATH', configPath);
    writeFileSync(configPath, JSON.stringify(scenario.behavior === 'budget'
      ? { ...cfg, runtime: { ...cfg.runtime, contextBlock: { ...cfg.runtime?.contextBlock, injectionBudget: { totalChars: 1 } } } }
      : cfg));
    setRuntimeConfigSnapshot(cfg);
    const tasks = new TaskSystemStore(resolveTaskDomain(root));
    const runtime = resolveEmbeddedSekbRuntime({ cfg, env: {} })!;
    const requests: string[] = [];
    const serverErrors: string[] = [];
    const hookErrors: unknown[] = [];
    const contexts: unknown[] = [];
    const sourceBindings: Array<{ label: string; principleId: string; version: string; sourceDigest: string; sourceRef: SourceRefV2 }> = [];
    const taskOwnerReceipts: Array<{ snapshotId: string; attemptIndex: number; taskId: string; runId: string; sessionId: string;
      revision: number; checkpoint: unknown; attemptId: string }> = [];
    let cooldownCapture: Record<string, unknown> | undefined;
    let chosen: { principleId: string; version: string } | undefined;
    let executionError: string | null = null;
    let revoked = false;
    let session: Awaited<ReturnType<typeof createAgentSession>>['session'] | undefined;
    let principleId = '', version = '';
    const server = createServer(async (request, response) => {
      try {
        const chunks: Buffer[] = [];
        for await (const chunk of request) chunks.push(Buffer.from(chunk));
        requests.push(Buffer.concat(chunks).toString('utf8'));
        const index = requests.length - 1;
        if (scenario.behavior === 'disconnect') { response.destroy(); return; }
        if (index === 0 && catalogEnabled) {
          const payload = JSON.parse(requests[0]) as { messages?: Array<{ content?: unknown }> };
          const body = (payload.messages ?? []).flatMap(message => typeof message.content === 'string' ? [message.content]
            : Array.isArray(message.content) ? message.content.filter(part => part.type === 'text').map(part => String(part.text)) : []).join('\n');
          const identity = /Identity: ([^@\s]+)@([a-f0-9]{64})/.exec(body);
          if (identity) chosen = { principleId: identity[1], version: identity[2] };
        }
        const cite = scenario.behavior === 'cite';
        const call = directReply ? undefined : cite
          ? index === 0 && chosen ? { id: 'cite-invoices', name: 'record_sekb_adoption', args: {
            principleId: chosen.principleId, principleVersion: chosen.version, trigger: 'cited',
          } } : undefined
          : index === 0 ? { id: 'inspect-invoices', name: 'inspect_ledger', args: {} }
          : index === 1 ? { id: 'record-invoices', name: 'record_sekb_adoption', args: {
            principleId: chosen?.principleId ?? principleId, principleVersion: chosen?.version ?? version,
            trigger: 'adopted', operationToolCallId: 'inspect-invoices',
          } } : undefined;
        const applicableCall = catalogEnabled && !chosen && index > 0 ? undefined : call;
        if (index > 2) throw Error('Unexpected model request');
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        response.write('data: ' + JSON.stringify({ id: `request-${index}`, object: 'chat.completion.chunk', created: 1,
          model: 'experience-local', choices: [{ index: 0, delta: applicableCall ? { role: 'assistant', tool_calls: [{
            index: 0, id: applicableCall.id, type: 'function', function: { name: applicableCall.name, arguments: JSON.stringify(applicableCall.args) },
          }] } : { role: 'assistant', content: 'Invoice artifact ready.' }, finish_reason: null }] }) + '\n\n');
        response.write('data: ' + JSON.stringify({ id: `request-${index}`, object: 'chat.completion.chunk', created: 1,
          model: 'experience-local', choices: [{ index: 0, delta: {}, finish_reason: applicableCall ? 'tool_calls' : 'stop' }],
          usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } }) + '\n\n');
        response.end('data: [DONE]\n\n');
      } catch (error) { serverErrors.push(String(error)); response.destroy(); }
    });
    try {
      await saveSessionStore(sessionStore, { [sessionKey]: { sessionId, workspaceId: 'ws-experience', updatedAt: Date.now() } });
      const task = tasks.create({ objective: frozen.taskInput.contract, target: root, constraints: [], acceptance: [{
        id: 'file', description: 'Compare invoice output', verification: { kind: 'owner-receipt', owner: 'independent-file-grader' },
      }] }, 'create').task;
      const credential = tasks.claim(task.contract.taskNodeId, sessionKey, sessionId, 'claim').claim!;
      tasks.beginRun(credential, runId);
      const guard = createTaskRuntimeGuard(root, sessionKey, sessionId, runId);
      const source = frozen.sources['sum-v1'];
      principleId = runtime.distiller.confirm_and_save({ cluster_summary: 'invoice verification', source_trajectory_ids: [], confidence: 1,
        suggested_principle: { title: source.title, condition: source.condition, action: source.action, reason: source.reason,
          task_types: ['chat'], context_tags: ['invoice'] } }, null,
        { sessionId, sourceSystem: 'ui-confirm', drivenBy: 'agent', actor: 'experience-http-test' });
      const read = await new SekbChatKnowledgeSourceAdapter(runtime.store, { cfg,
        identity: { sessionId, agentSessionKey: sessionKey, workspaceId: 'ws-experience', workspaceDir: root, egressProviderRefs: ['openai'] },
      }).resolve({ id: 'invoice', title: source.title, lookup: `sekb:${principleId}`, corpus: 'all' });
      if (read.status !== 'resolved') throw Error('Experience fixture was denied');
      version = read.resolved.ownerSnapshot!.source.revision;
      if (catalogEnabled) {
        runtime.store.delete_principle(principleId);
        for (const label of checkpoint.inventory.map(item => item.source)) {
          if (cooldownMode && label !== cooldownMatrix.source) continue;
          const item = frozen.sources[label as keyof typeof frozen.sources];
          const id = runtime.distiller.confirm_and_save({ cluster_summary: item.title, source_trajectory_ids: [], confidence: 1,
            suggested_principle: { principle_id: item.principle_id, title: item.title, condition: item.condition, action: item.action,
              reason: item.reason, full_content: item.full_content, task_types: [], context_tags: [item.symptom],
              metadata: { experienceKind: cooldownMode && ['fact', 'preference', 'permission', 'constraint'].includes(cooldownMode) ? cooldownMode : 'procedural',
                catalogCondition: { phase: item.phase, symptom: item.symptom } } } }, null,
            { sessionId, sourceSystem: 'sekb', drivenBy: 'agent', actor: matrix.actor });
          // Keep owner ordering independent of wall-clock resolution across repeated runs.
          runtime.store.update_principle(id, { updated_at: `2026-11-27T00:00:${String(sourceBindings.length + 1).padStart(2, '0')}Z` });
          if (cooldownMode === 'pinned') runtime.store.update_principle(id, { pinned: true });
          if (cooldownMode === 'critical') runtime.store.update_principle(id, { criticality: 'critical' });
          const retained = runtime.store.get_principle(id);
          const pinned = await new SekbChatKnowledgeSourceAdapter(runtime.store, { cfg,
            identity: { sessionId, agentSessionKey: sessionKey, workspaceId: 'ws-experience', workspaceDir: root, egressProviderRefs: ['openai'] },
          }).resolve({ id, title: item.title, lookup: `sekb:${id}` });
          if (pinned.status !== 'resolved' || !pinned.resolved.ownerSnapshot) throw Error('Source pin fixture was denied');
          sourceBindings.push({ label, principleId: id, version: getPrincipleVersion(retained), sourceDigest: digestOwnerReadContent(retained.full_content),
            sourceRef: pinned.resolved.ownerSnapshot.source });
        }
      }
      let cooldown: { policy: typeof cooldownMatrix.policy; opportunities: ExperienceOpportunity[] } | undefined;
      if (cooldownMode) {
        const binding = sourceBindings[0];
        const receiptFiles: Record<string, string> = {};
        const captureOpportunity = async (index: number, applicable: boolean, offered: boolean): Promise<ExperienceOpportunity> => {
          const scope = { taskId: task.contract.taskNodeId, runId: 'prior-run', sessionId, checkpointId: 'verify', attemptId: 'prior-attempt', requestId: 'prior-' + index };
          const handles = [];
          for (const kind of ['condition', 'selection'] as const) {
            const file = `opportunity-${index}-${kind}.json`;
            const content = JSON.stringify({ schema: 'ExperienceOpportunityReceipt/v1', kind, sequence: index, scope, source: binding.sourceRef, applicable, offered, selected: false });
            writeFileSync(join(root, file), content); receiptFiles[file] = content;
            const minted = await mintContextHandle({ owner: 'workspace-file', resourceId: file }, { workspaceRoot: root,
              requester: { workspaceId: 'ws-experience' as WorkspaceId, sessionId, actor: 'host', depth: 0 } });
            if (!minted.ok) throw Error('Cannot mint cooldown receipt');
            handles.push(minted.handle);
          }
          return { sequence: index, scope, source: binding.sourceRef, applicable, offered, selected: false, evidenceRefs: ['opportunity-' + index],
            receipts: { condition: handles[0], selection: handles[1] } };
        };
        const history = cooldownMode === 'absent' ? [await captureOpportunity(0, false, false)]
          : cooldownMode === 'never' ? [await captureOpportunity(0, true, false)]
          : await Promise.all([0, 1, 2].slice(0, cooldownMode === 'insufficient' ? 2 : 3).map(index => captureOpportunity(index, true, true)));
        if (['recovered', 'revoked', 'opposite'].includes(cooldownMode)) history.push(await captureOpportunity(3, false, false));
        if (cooldownMode === 'missing') {
          writeFileSync(join(root, 'opportunity-0-selection.json'), '{}'); receiptFiles['opportunity-0-selection.json'] = '{}';
        }
        cooldown = { policy: { ...cooldownMatrix.policy, enabled: cooldownMode !== 'disabled' }, opportunities: history };
        const original = runtime.store.get_principle(binding.principleId);
        if (cooldownMode === 'revoked') runtime.store.archive_principle(binding.principleId);
        cooldownCapture = { schema: 'ExperienceCooldownCapture/v1', mode: cooldownMode, policy: cooldown.policy, history, receiptFiles,
          source: binding.sourceRef, original, before: runtime.store.get_principle(binding.principleId) };
      }
      const catalog = catalogEnabled ? await prepareEmbeddedExperienceCatalog({ cfg, runtime, workspaceDir: root,
        workspaceId: 'ws-experience', sessionId, sessionKey, provider: 'openai', options: {
          arm: scenario.arm as ExperienceSelectionArm, phase: cooldownMode === 'opposite' ? 'migration' : checkpoint.phase, symptoms: checkpoint.symptoms, checkpointId: checkpoint.checkpointId,
          seedInput: matrix.seed, tokenBudget: matrix.tokenBudget,
          ...(cooldown ? { cooldown } : {}),
          ...(['conditional', 'random-matched'].includes(scenario.arm!) ? { maxItems: matrix.smallDirectoryItems } : {}),
        } }) : undefined;
      if (catalogEnabled && !['cooled', 'revoked', 'missing', 'opposite'].includes(cooldownMode ?? '')) expect(catalog?.request, 'Catalog scenario must enter the Memory Pilot session scope').toBeDefined();
      if (cooldownCapture) Object.assign(cooldownCapture, { tracks: catalog!.cooldown, retainedHistory: structuredClone(catalog!.history), maintenance: catalog!.maintenance,
        afterPreparation: runtime.store.get_principle(sourceBindings[0].principleId) });
      const observedSources = cooldown?.policy.enabled ? sourceBindings.filter(binding => {
        const principle = runtime.store.get_principle(binding.principleId);
        return principle.status === 'active' && principle.metadata.experienceKind === 'procedural' && !principle.pinned && principle.criticality !== 'critical';
      }) : [];
      if (catalog) await computeContextExtraSystemPrompt(undefined, cfg, { turnId, sessionId, sessionKey, runId,
        deferProjection: true, memoryProviderFactory: () => [], experienceCatalog: catalog.request }, { stages: ['memory'] });
      const observer = createEmbeddedSekbRequestObserver({ cfg, runtime, workspaceDir: root, sessionId, sessionKey, runId, turnId, attemptIndex: 0,
        validate: catalog?.assertCurrent, observeOpportunity: catalog?.recordOpportunity })!;
      const inspect = { name: 'inspect_ledger', label: 'Inspect ledger', description: 'Verify and write the invoice ledger', parameters: Type.Object({}),
        execute: async () => {
          const invoices = new Map(frozen.taskInput.invoiceRows.map(row => [row[0], row[1]]));
          const invoiceIds = frozen.taskInput.referenceOrder.filter(id => invoices.has(id));
          const result = { invoiceIds, totalMinorUnits: invoiceIds.reduce((total, id) => total + Number(invoices.get(id)), 0) };
          writeFileSync(outputFile, JSON.stringify(result));
          return { content: [{ type: 'text' as const, text: JSON.stringify(result) }], details: { driven_by: 'agent' } };
        } };
      const settings = SettingsManager.inMemory({ retry: { enabled: false }, compaction: { enabled: false } });
      const factories = buildEmbeddedExtensionFactories({ cfg, sessionManager: manager, provider: 'openai', modelId: 'experience-local', model: undefined,
        sessionId, sessionKey, runId, injectionTurnId: turnId, attemptIndex: 0, workspaceDir: root, workspaceId: 'ws-experience',
        sekbRuntime: runtime, chatKnowledgeRefs: catalog ? [] : [read.resolved], experienceRequestExposure: observer.exposures,
        validateExperienceCatalog: catalog?.validate,
        prepareSystemPrompt: text => restoreTaskModelContext(guard, text),
      });
      const loader = createEmbeddedAgentResourceLoader({ cwd: root, agentDir: root, settingsManager: settings, extensionFactories: factories });
      await loader.reload();
      expect(loader.getExtensions().errors).toEqual([]);
      await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
      const address = server.address();
      if (!address || typeof address === 'string') throw Error('No local server port');
      const model = attachModelProviderRequestTransport({ id: 'experience-local', name: 'Local scripted provider', provider: 'openai',
        api: 'openai-completions', baseUrl: `http://127.0.0.1:${address.port}/v1`, reasoning: false, input: ['text'],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 100000, maxTokens: 256 } satisfies Model,
        { allowPrivateNetwork: true });
      const auth = AuthStorage.inMemory({ openai: { type: 'api_key', key: 'local-fixture-only' } });
      ({ session } = await createAgentSession({ cwd: root, agentDir: root, resourceLoader: loader, sessionManager: manager,
        settingsManager: settings, authStorage: auth, modelRegistry: ModelRegistry.inMemory(auth), model,
        tools: ['inspect_ledger', 'record_sekb_adoption'], customTools: [inspect] }));
      session.setBaseSystemPrompt('Execute the local invoice workflow.');
      session.extensionRunner.onError(error => hookErrors.push(error));
      const stream = observer.wrap(createOpenAICompletionsTransportStreamFn());
      session.agent.streamFn = (selected, context, options) => {
        const restored = { ...context, systemPrompt: restoreTaskModelContext(guard, context.systemPrompt ?? '') };
        contexts.push(JSON.parse(JSON.stringify(restored)));
        const snapshot = listContextFinalSnapshots(runId).at(-1);
        if (snapshot) {
          const view = tasks.assertOwner(credential);
          taskOwnerReceipts.push({ snapshotId: snapshot.snapshotId, attemptIndex: snapshot.attemptIndex,
            taskId: view.contract.taskNodeId, runId, sessionId, revision: view.contract.revision,
            checkpoint: structuredClone(view.checkpoint), attemptId: view.claim!.attemptId });
        }
        if (scenario.behavior === 'revoke' && !revoked) {
          const pin = listContextFinalSnapshots(runId).at(-1)?.budget.retainedEvidence?.units[0]?.citations[0]?.sourceRef;
          if (!pin) throw Error('Missing revocation fixture source');
          runtime.store.archive_principle(pin.subjectId);
          revoked = true;
        }
        return stream(selected, restored, { ...options, apiKey: 'local-fixture-only', maxTokens: 256 });
      };
      try { await session.prompt(JSON.stringify(frozen.taskInput)); }
      catch (error) { executionError = String(error); }
      const events = runtime.store.list_adoption_events();
      const generatedOpportunities = runtime.store.query_trajectories({ task_type: 'experience-opportunity' });
      const captureDir = process.env.CLAWX_EXPERIENCE_REQUEST_OUTPUT ? join(process.env.CLAWX_EXPERIENCE_REQUEST_OUTPUT, scenario.id) : null;
      if (captureDir) {
        mkdirSync(process.env.CLAWX_EXPERIENCE_REQUEST_OUTPUT!, { recursive: true });
        mkdirSync(captureDir, { recursive: false });
        writeFileSync(join(captureDir, 'raw.json'), JSON.stringify({
          namespaceId: runtime.store.get_source_namespace_id(),
          identity: { taskId: task.contract.taskNodeId, runId, sessionId, sessionKey },
          requests, contexts, events, snapshots: listContextFinalSnapshots(runId), messages: session.messages, generatedOpportunities, taskOwnerReceipts,
          principles: runtime.store.query_principles({}), hookErrors, executionError,
          ...(cooldownCapture ? { cooldown: cooldownCapture } : {}),
        }, null, 2));
      }
      expect(serverErrors).toEqual([]);
      expect(hookErrors, JSON.stringify(hookErrors)).toEqual([]);
      const failedTransport = ['disconnect', 'revoke'].includes(scenario.behavior);
      if (!failedTransport) expect(executionError).toBeNull();
      const adopted = events.find(event => event.status === 'accepted' && event.evidence.trigger === 'adopted');
      const exposures = events.filter(event => event.evidence.trigger === 'request-exposure');
      if (catalogEnabled) {
        const snapshots = listContextFinalSnapshots(runId);
        const first = snapshots[0];
        expect(first).toBeDefined();
        expect(taskOwnerReceipts.map(({ snapshotId, attemptIndex, taskId, runId, sessionId }) => ({ snapshotId, attemptIndex, taskId, runId, sessionId })))
          .toEqual(snapshots.map(snapshot => ({ snapshotId: snapshot.snapshotId, attemptIndex: snapshot.attemptIndex,
            taskId: task.contract.taskNodeId, runId, sessionId })));
        if (!failedTransport && observedSources.length) {
          expect(generatedOpportunities).toHaveLength(snapshots.length * observedSources.length);
          expect(requests).toHaveLength(snapshots.length);
          const ordered = [...generatedOpportunities].sort((left, right) => Number(left.metadata.sequence) - Number(right.metadata.sequence));
          expect(new Set(ordered.map(row => row.metadata.sequence)).size).toBe(ordered.length);
          for (const [index, row] of ordered.entries()) {
            const opportunity = row.metadata.opportunity as ExperienceOpportunity;
            const snapshot = snapshots.find(item => item.snapshotId === opportunity.scope.requestId);
            expect(snapshot).toBeDefined();
            expect(Number.isSafeInteger(row.metadata.sequence) && Number(row.metadata.sequence) >= 0).toBe(true);
            if (index) expect(Number(row.metadata.sequence)).toBeGreaterThan(Number(ordered[index - 1].metadata.sequence));
            expect(row.metadata).toMatchObject({ sessionId, driven_by: 'agent', actor: 'experience-catalog' });
            const owner = taskOwnerReceipts.find(receipt => receipt.snapshotId === snapshot!.snapshotId)!;
            expect(owner).toBeDefined();
            expect(opportunity.scope).toEqual({ taskId: owner.taskId, runId: owner.runId, sessionId: owner.sessionId,
              requestId: owner.snapshotId, checkpointId: digestOwnerReadContent(JSON.stringify([owner.revision, owner.checkpoint])),
              attemptId: digestOwnerReadContent(JSON.stringify([owner.attemptId, owner.attemptIndex])) });
            const binding = observedSources.find(item => item.principleId === opportunity.source.subjectId)!;
            expect(binding).toBeDefined();
            expect(opportunity.source).toEqual(binding.sourceRef);
            const offered = snapshot!.budget.experienceCatalog?.offered.some(item => item.id === binding.principleId && item.version === binding.version) ?? false;
            const selected = snapshot!.budget.experienceCatalog?.selected.some(item => item.id === binding.principleId && item.version === binding.version) ?? false;
            expect(opportunity).toMatchObject({ applicable: cooldownMode !== 'opposite', offered, selected });
            expect(opportunity.evidenceRefs).toEqual(expect.arrayContaining([snapshot!.snapshotId, snapshot!.budgetDigest]));
          }
          for (const snapshot of snapshots) {
            const rows = generatedOpportunities.filter(row => (row.metadata.opportunity as ExperienceOpportunity).scope.requestId === snapshot.snapshotId);
            expect(rows.map(row => (row.metadata.opportunity as ExperienceOpportunity).source)).toEqual(observedSources.map(binding => binding.sourceRef));
          }
          expect(ordered.map(row => snapshots.findIndex(snapshot => snapshot.snapshotId === (row.metadata.opportunity as ExperienceOpportunity).scope.requestId)))
            .toEqual(snapshots.flatMap((_, index) => observedSources.map(() => index)));
        } else expect(generatedOpportunities).toEqual([]);
        const selection = first.budget.experienceCatalog ?? (cooldownMode ? { available: [], offered: [], selected: [] } : undefined)!;
        const selectedBindings = sourceBindings.filter(binding => selection.selected.some(item => item.id === binding.principleId && item.version === binding.version));
        const artifact = existsSync(outputFile) ? readFileSync(outputFile) : null;
        if (captureDir && artifact) writeFileSync(join(captureDir, 'artifact.json'), artifact, { flag: 'wx' });
        const outcome = artifact ? JSON.stringify(JSON.parse(artifact.toString('utf8'))) === JSON.stringify(frozen.expectedArtifact) ? 'success' : 'failure' : 'unknown';
        const rows = checkpoint.inventory.filter(label => !cooldownMode || label.source === cooldownMatrix.source).map(label => {
          const binding = sourceBindings.find(item => item.label === label.source)!;
          const receipts = events.filter(item => item.status === 'accepted' && item.principleId === binding.principleId &&
            item.evidence.principleVersion === binding.version && item.evidence.request?.requestId === first.snapshotId);
          return { ...binding, applicable: label.applicable,
            available: selection.available.some(item => item.id === binding.principleId && item.version === binding.version),
            offered: selection.offered.some(item => item.id === binding.principleId && item.version === binding.version),
            selected: selectedBindings.includes(binding),
            enteredRequest: scenario.behavior === 'revoke' ? false
              : failedTransport ? null : receipts.some(item => item.evidence.trigger === 'request-exposure'),
            cited: receipts.some(item => item.evidence.trigger === 'cited'), adopted: receipts.some(item => item.evidence.trigger === 'adopted') };
        });
        const grade = adopted && artifact ? runtime.store.record_adoption(adopted.principleId, { ...adopted.evidence,
          trigger: 'outcome', source: 'grader', operation: null, outcomeKind: 'task', outcome,
          observationId: digestOwnerReadContent(artifact.toString('utf8')), actor: 'independent-file-grader' }) : null;
        const report = { schema: 'ExperienceRequestMatrixCase/v2', driven_by: 'agent', actor: matrix.actor,
          namespaceId: runtime.store.get_source_namespace_id(),
          identity: { taskId: task.contract.taskNodeId, runId, sessionId, sessionKey },
          scenario, frozenSampleDigest: digestOwnerReadContent(JSON.stringify(frozen)), sourceBindings, requestId: first.snapshotId,
          selection, rows, requestCount: requests.length, transport: scenario.behavior === 'revoke' ? 'not-sent'
            : scenario.behavior === 'disconnect' ? 'received-without-response-headers' : 'observed',
          independentTaskOutcome: outcome, grade, actualModelTokens: null, provider: 'local-scripted-http',
          tokenUsageSource: 'scripted-provider-fixture', executionError,
          requestDigests: requests.map(digestOwnerReadContent), artifactDigest: artifact ? digestOwnerReadContent(artifact.toString('utf8')) : null,
          receipts: runtime.store.list_adoption_events() };
        if (captureDir) writeFileSync(join(captureDir, 'report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
        expect(rows.filter(item => item.available).map(item => item.label).sort()).toEqual(cooldownMode
          ? ['cooled', 'revoked', 'missing', 'opposite'].includes(cooldownMode) ? [] : [cooldownMatrix.source]
          : checkpoint.inventory.filter(item => item.admission === 'confirmed-readable').map(item => item.source).sort());
        if (scenario.behavior === 'revoke') { expect(revoked).toBe(true); expect(requests).toHaveLength(0); }
        else if (scenario.behavior === 'disconnect') expect(requests.length).toBeGreaterThan(0);
        else {
          expect(exposures).toHaveLength(selectedBindings.length);
          expect(exposures.every(item => item.evidence.wireDigest === digestOwnerReadContent(requests[0]))).toBe(true);
          expect(rows.filter(item => item.enteredRequest).map(item => item.label).sort()).toEqual(selectedBindings.map(item => item.label).sort());
        }
        if (failedTransport) { expect(exposures).toHaveLength(0); expect(outcome).toBe('unknown'); }
        else if (scenario.behavior === 'cite') { expect(rows.filter(item => item.cited)).toHaveLength(1); expect(adopted).toBeUndefined(); }
        else {
          expect(outcome).toBe('success');
          expect(rows.filter(item => item.adopted)).toHaveLength(selectedBindings.length ? 1 : 0);
        }
        if (scenario.behavior === 'budget') {
          expect(selection.offered).toHaveLength(2);
          expect(selection.selected).toEqual([]);
        }
        if (scenario.arm === 'conditional' && !cooldownMode) {
          expect(rows.filter(item => item.selected).every(item => item.applicable)).toBe(true);
          expect(rows.some(item => item.applicable && !item.selected)).toBe(true);
        }
        return;
      }
      expect(requests).toHaveLength(directReply ? 1 : 3);
      expect(exposures).toHaveLength(1);
      expect(exposures[0].evidence.wireDigest).toBe(digestOwnerReadContent(requests[0]));
      expect(listContextFinalSnapshots(runId).map(item => item.budget.retainedEvidence?.units.length ?? 0)).toEqual(directReply ? [1] : [1, 0, 0]);
      if (directReply) {
        expect(adopted).toBeUndefined();
        expect(events.some(event => event.evidence.trigger === 'outcome' && event.evidence.request?.requestId === exposures[0].evidence.request?.requestId)).toBe(true);
        if (captureDir)
          writeFileSync(join(captureDir, 'direct-reply.json'), JSON.stringify({
            schema: 'ExperienceDirectReply/v1', driven_by: 'agent', provider: 'local-scripted-http',
            requestCount: requests.length, requests, receipts: events,
            snapshots: listContextFinalSnapshots(runId), actualModelTokens: null,
          }, null, 2) + '\n');
        return;
      }
      expect(adopted).toBeDefined();
      expect(adopted!.evidence.request?.requestId).toBe(listContextFinalSnapshots(runId)[0].snapshotId);
      const artifact = readFileSync(outputFile);
      expect(JSON.parse(artifact.toString('utf8'))).toEqual(frozen.expectedArtifact);
      const grade = runtime.store.record_adoption(principleId, { ...adopted!.evidence, trigger: 'outcome', source: 'grader',
        operation: null, outcomeKind: 'task', outcome: 'success', observationId: digestOwnerReadContent(artifact.toString('utf8')), actor: 'independent-file-grader' });
      expect(grade.status).toBe('accepted');
      const report = { schema: 'ExperienceRequestLoop/v1', driven_by: 'agent', actor: 'experience-http-test',
        provider: 'local-scripted-http', tokenUsageSource: 'scripted-provider-fixture', actualModelTokens: null,
        requestCount: requests.length, requests, snapshots: listContextFinalSnapshots(runId),
        receipts: runtime.store.list_adoption_events(), artifactSha256: digestOwnerReadContent(artifact.toString('utf8')), grade };
      if (captureDir) {
        writeFileSync(join(captureDir, 'request-loop.json'), JSON.stringify(report, null, 2) + '\n');
      }
    } finally {
      session?.dispose();
      server.closeAllConnections();
      if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()));
      tasks.close();
      closeSqliteSessionStoreDatabase(sessionStore);
      closeOpenClawStateDatabaseForTest();
      closeOpenClawAgentDatabasesForTest();
      resetConfigRuntimeState(); resetContextFinalSnapshotsForTests();
      endContextOrchestratorTurn(turnId); endTurnInjectionBudget(turnId);
      rmSync(root, { recursive: true, force: true });
    }
  });
  it('observes only delivered message text and isolates concurrent requests', async () => {
    const body = 'Confirmed advice: compare invoice totals.';
    const sourceRef = { schema: 'SourceRef/v2' as const, domain: 'experience' as const, authorityId: 'sekb',
      namespaceId: 'fixture', subjectId: 'invoice', revision: 'a'.repeat(64), sourceDigest: digestOwnerReadContent(body), policyEpoch: 'p1' };
    const received: string[] = [];
    const observed: ExperienceRequestExposure[][] = [];
    const atArrival: number[] = [];
    const server = createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      received.push(Buffer.concat(chunks).toString('utf8'));
      atArrival.push(observed.length);
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end('{}');
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw Error('No local server port');
      const url = `http://127.0.0.1:${address.port}/v1/chat/completions`;
      const model = attachModelProviderRequestTransport({ id: 'fixture', provider: 'fixture', api: 'openai-completions', baseUrl: url } as Model,
        { allowPrivateNetwork: true });
      const send = buildGuardedModelFetch(model, 5000);
      const dispatch = (requestId: string, payload: unknown, signal?: AbortSignal, check?: () => void) => runWithExperienceRequest({
        scope: { taskId: 'task', runId: 'run', sessionId: 'session', checkpointId: 'checkpoint', attemptId: 'attempt', requestId },
        projections: [{ text: body, sources: [sourceRef] }], observe: items => observed.push(items),
        check,
      }, async () => {
        const result = await send(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload), signal });
        await result.text();
      });
      await dispatch('message', { messages: [{ role: 'user', content: body }] });
      expect(atArrival).toEqual([0]);
      expect(observed[0]).toEqual([{ scope: expect.objectContaining({ requestId: 'message' }), sourceRef, wireDigest: digestOwnerReadContent(received[0]) }]);
      await dispatch('metadata', { messages: [{ role: 'user', content: body.slice(0, -1) }], metadata: { advice: body }, tools: [{ description: body }] });
      expect(observed[1]).toEqual([]);
      await Promise.all([
        dispatch('concurrent-a', { messages: [{ role: 'user', content: [{ type: 'text', text: body }] }] }),
        dispatch('concurrent-b', { input: [{ role: 'user', content: [{ type: 'input_text', text: body }] }] }),
      ]);
      expect(observed.slice(2).map(items => items[0].scope.requestId).sort()).toEqual(['concurrent-a', 'concurrent-b']);
      const controller = new AbortController();
      controller.abort();
      await expect(dispatch('not-sent', { messages: [{ role: 'user', content: body }] }, controller.signal)).rejects.toThrow();
      expect(received).toHaveLength(4);
      expect(observed).toHaveLength(4);
      await expect(dispatch('revoked-before-send', { messages: [{ role: 'user', content: body }] }, undefined,
        () => { throw Error('EXPERIENCE_REVOKED'); })).rejects.toThrow('EXPERIENCE_REVOKED');
      expect(received).toHaveLength(4);
      expect(observed).toHaveLength(4);
    } finally {
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });
});
