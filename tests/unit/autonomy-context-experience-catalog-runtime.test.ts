// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { prepareEmbeddedExperienceCatalog } from '../../openclaw_runtime/src/agents/embedded-agent-runner/experience-catalog-runtime';
import { createEmbeddedSekbRequestObserver, resolveEmbeddedSekbRuntime } from '../../openclaw_runtime/src/agents/embedded-agent-runner/sekb-runtime';
import { computeContextExtraSystemPrompt, finalizeContextOrchestratorTurn, endContextOrchestratorTurn } from '../../openclaw_runtime/src/context-engine/context-orchestrator';
import { beginTurnInjectionBudget, endTurnInjectionBudget } from '../../openclaw_runtime/src/context-engine/turn-injection-budget';
import { listContextFinalSnapshots, recordContextRequestUsage, resetContextFinalSnapshotsForTests } from '../../openclaw_runtime/src/context-engine/context-final-snapshot';
import { projectExperienceCooldown, type ExperienceOpportunity } from '../../openclaw_runtime/src/knowledge/sekb/experience-cooldown';
import { closeOpenClawStateDatabaseForTest } from '../../openclaw_runtime/src/state/openclaw-state-db';
import { closeOpenClawAgentDatabasesForTest } from '../../openclaw_runtime/src/state/openclaw-agent-db';
import { setRuntimeConfigSnapshot, resetConfigRuntimeState } from '../../openclaw_runtime/src/config/io';
import type { OpenClawConfig } from '../../openclaw_runtime/src/config/types.openclaw';
import { mintContextHandle } from '../../openclaw_runtime/src/context-engine/context-folding/expand';
import type { WorkspaceId } from '../../shared/types/identity-scope';
import { retainExperienceOpportunities } from '../../openclaw_runtime/src/knowledge/sekb/experience-cooldown';
import { createKnowledgeStoreCascadeAdapter, executeSessionCascadeDelete } from '../../openclaw_runtime/src/knowledge/sekb/session-cascade-delete';
import { TaskSystemStore } from '../../shared/task-system/store';
import { resolveTaskDomain } from '../../shared/task-system/identity';
import { createTaskRuntimeGuard } from '../../shared/task-system/runtime';
import { saveSessionStore } from '../../openclaw_runtime/src/config/sessions/store';
import { closeSqliteSessionStoreDatabase } from '../../openclaw_runtime/src/config/sessions/store-sqlite';
import { attachModelProviderRequestTransport } from '../../openclaw_runtime/src/agents/provider-request-config';
import { createOpenAICompletionsTransportStreamFn } from '../../openclaw_runtime/src/agents/openai-transport-stream';
import { closeProviderOutboundBudget, resetProviderOutboundBudget } from '../../openclaw_runtime/src/agents/provider-outbound-budget';
import { digestOwnerReadContent } from '../../openclaw_runtime/src/runtime-core/knowledge-owner-read';
import type { Model, UserMessage } from '../../openclaw_runtime/src/llm/types';
import type { ExperienceRequestScope } from '../../shared/knowledge/experience';

const roots: string[] = [];
afterEach(() => { closeOpenClawStateDatabaseForTest(); closeOpenClawAgentDatabasesForTest(); resetConfigRuntimeState(); resetContextFinalSnapshotsForTests(); vi.unstubAllEnvs();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function setup() {
  const root = mkdtempSync('D:/tmp/catalog-dev-'); roots.push(root);
  vi.stubEnv('OPENCLAW_STATE_DIR', root);
  const cfg: OpenClawConfig = { agents: { defaults: { workspace: root } }, runtime: {
    contextFamily: { workingView: { enabled: true } }, contextBlock: { sekb: { enabled: true } },
    memory: { injectPilot: { enabled: true, totalTokenBudget: 1024 } },
  } };
  setRuntimeConfigSnapshot(cfg);
  const runtime = resolveEmbeddedSekbRuntime({ cfg, env: {} })!;
  const id = runtime.distiller.confirm_and_save({ cluster_summary: 'invoice', source_trajectory_ids: [], confidence: 1,
    suggested_principle: { title: 'Verify totals', condition: 'On mismatch', action: 'Sum rows', reason: 'Detect duplicates', task_types: [], context_tags: ['mismatch'] } },
    null, { sessionId: 'session', sourceSystem: 'sekb', drivenBy: 'agent', actor: 'catalog-dev' });
  const principle = runtime.store.get_principle(id);
  runtime.store.update_principle(id, { metadata: { ...principle.metadata, experienceKind: 'procedural', catalogCondition: { phase: 'verify', symptom: 'mismatch' } } });
  const input = { cfg, runtime, sessionId: 'session', sessionKey: 'agent:main:main', workspaceId: 'workspace', workspaceDir: root, provider: 'openai' };
  const options = { arm: 'conditional' as const, checkpointId: 'checkpoint', phase: 'verify', symptoms: ['mismatch'], tokenBudget: 1024 };
  return { input, options, id };
}

describe('production catalog preparation', () => {
  it('rejects conflicting and foreign-owner history before persistence', async () => {
    const { input, options } = setup();
    const source = (await prepareEmbeddedExperienceCatalog({ ...input, options }))!.request!.entries[0].ownerSnapshot.source;
    const policy = { enabled: true, minimumOpportunities: 3, windowOpportunities: 3 };
    const olderCatalog = (await prepareEmbeddedExperienceCatalog({ ...input, options: { ...options, cooldown: { policy, opportunities: [] } } }))!;
    const row: ExperienceOpportunity = { sequence: 0, scope: { taskId: 'task', runId: 'run', sessionId: input.sessionId,
      checkpointId: 'check', attemptId: 'attempt', requestId: 'same-request' }, source,
      applicable: true, offered: true, selected: false, evidenceRefs: ['receipt'] };
    const capture = async (name: string, selected: boolean) => {
      const handles = [];
      for (const kind of ['condition', 'selection'] as const) {
        const file = name + '-' + kind + '.json';
        writeFileSync(join(input.workspaceDir, file), JSON.stringify({ ...row, schema: 'ExperienceOpportunityReceipt/v1', kind, selected }));
        const minted = await mintContextHandle({ owner: 'workspace-file', resourceId: file }, { workspaceRoot: input.workspaceDir,
          requester: { workspaceId: input.workspaceId as WorkspaceId, sessionId: input.sessionId, actor: 'host', depth: 0 } });
        if (!minted.ok) throw Error('Could not mint history'); handles.push(minted.handle);
      }
      return { ...row, selected, receipts: { condition: handles[0], selection: handles[1] } };
    };
    const left = await capture('left', false), right = await capture('right', true);
    const prepare = (opportunities: ExperienceOpportunity[]) => prepareEmbeddedExperienceCatalog({ ...input,
      options: { ...options, cooldown: { policy, opportunities } } });
    await expect(prepare([left, right])).rejects.toThrow('EXPERIENCE_OPPORTUNITY_CONFLICT');
    expect(input.runtime.store.query_trajectories({ task_type: 'experience-cooldown' })).toEqual([]);
    expect((await prepare([]))!.recordOpportunity).toEqual(expect.any(Function));
    await prepare([row]);
    const runId = 'older-preparation', turnId = runId + '-turn';
    try {
      await computeContextExtraSystemPrompt(undefined, input.cfg, { turnId, runId, sessionId: input.sessionId,
        sessionKey: input.sessionKey, deferProjection: true, memoryProviderFactory: () => [], experienceCatalog: olderCatalog.request }, { stages: ['memory'] });
      finalizeContextOrchestratorTurn({ turnId, runId, sessionKey: input.sessionKey, cfg: input.cfg, messages: [] });
      const snapshot = listContextFinalSnapshots(runId)[0];
      olderCatalog.recordOpportunity!({ taskId: 'task', runId, sessionId: input.sessionId,
        checkpointId: 'check', attemptId: 'attempt', requestId: snapshot.snapshotId }, snapshot);
      expect(input.runtime.store.query_trajectories({ task_type: 'experience-opportunity' })).toEqual([]);
      expect(olderCatalog.maintenance.opportunityWrites.at(-1)).toMatchObject({ created: false, status: 'order-unverified' });
      await prepare([left]);
      const repeated = (await prepare([left]))!;
      expect(repeated.maintenance.opportunityWrites.filter(write => write.kind === 'retention')).toEqual([expect.objectContaining({ created: false, writtenBytes: null })]);
      olderCatalog.recordOpportunity!({ taskId: 'task', runId, sessionId: input.sessionId,
        checkpointId: 'check', attemptId: 'attempt', requestId: snapshot.snapshotId }, snapshot);
      expect(input.runtime.store.query_trajectories({ task_type: 'experience-opportunity' })[0].metadata.sequence).toBe(1);
    } finally { endContextOrchestratorTurn(turnId); endTurnInjectionBudget(turnId); }
    await expect(prepare([right])).rejects.toThrow('EXPERIENCE_OPPORTUNITY_CONFLICT');
    expect((await prepare([]))!.history).toHaveLength(3);
    await expect(prepare([{ ...left, source: { ...source, namespaceId: 'sekb:foreign-owner' } }])).rejects.toThrow('EXPERIENCE_OPPORTUNITY_OWNER_MISMATCH');
    const preserved = (await prepare([]))!;
    expect(preserved.history).toHaveLength(3); expect(preserved.recordOpportunity).toEqual(expect.any(Function));
    await expect(prepare([{ ...left, evidenceRefs: ['https://example.test/receipt?token=abc'] }]))
      .rejects.toThrow('EXPERIENCE_OPPORTUNITY_REDACTION_REQUIRED');
    expect((await prepare([]))!.history).toHaveLength(3);
    const next = { ...row, scope: { ...row.scope, requestId: 'concurrent' }, sequence: 2 };
    const concurrent = await Promise.allSettled([prepare([next]), prepare([{ ...next, evidenceRefs: ['different-receipt'] }])]);
    expect(concurrent.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(concurrent.find(result => result.status === 'rejected')).toMatchObject({ reason: expect.objectContaining({ message: 'EXPERIENCE_OPPORTUNITY_HISTORY_CHANGED' }) });
    expect(input.runtime.store.query_trajectories({ task_type: 'experience-cooldown' })).toHaveLength(3);
  });
  it('accumulates guarded HTTP opportunities without external history and recovers after a delivered condition gap', async () => {
    const { input, options, id } = setup();
    const original = input.runtime.store.get_principle(id);
    const policy = { enabled: true, minimumOpportunities: 3, windowOpportunities: 3 };
    const sessionStore = join(input.workspaceDir, 'sessions.json');
    input.cfg.session = { store: sessionStore };
    const configPath = join(input.workspaceDir, 'openclaw.json');
    vi.stubEnv('OPENCLAW_HOME', input.workspaceDir);
    vi.stubEnv('OPENCLAW_CONFIG_PATH', configPath);
    vi.stubEnv('OPENCLAW_RC03_SEAL', '0');
    vi.stubEnv('OPENCLAW_RC02_SHADOW_CENSUS', '0');
    writeFileSync(configPath, JSON.stringify(input.cfg));
    setRuntimeConfigSnapshot(input.cfg);
    const tasks = new TaskSystemStore(resolveTaskDomain(input.workspaceDir));
    const runId = 'automatic-cooldown-http';
    const generated = () => input.runtime.store.query_trajectories({ task_type: 'experience-opportunity' });
    const requests: string[] = [], countsAtArrival: number[] = [];
    const server = createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      requests.push(Buffer.concat(chunks).toString('utf8'));
      countsAtArrival.push(generated().length);
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.write('data: ' + JSON.stringify({ id: 'cooldown-response', object: 'chat.completion.chunk', created: 1,
        model: 'experience-local', choices: [{ index: 0, delta: { role: 'assistant', content: 'Observed.' }, finish_reason: null }] }) + '\n\n');
      response.write('data: ' + JSON.stringify({ id: 'cooldown-response', object: 'chat.completion.chunk', created: 1,
        model: 'experience-local', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] }) + '\n\n');
      response.end('data: [DONE]\n\n');
    });
    const prepare = (phase = options.phase, enabled = true) => prepareEmbeddedExperienceCatalog({ ...input,
      options: { ...options, phase, cooldown: { policy: { ...policy, enabled }, opportunities: [] } } });
    try {
      await saveSessionStore(sessionStore, { [input.sessionKey]: { sessionId: input.sessionId,
        workspaceId: input.workspaceId, updatedAt: Date.now() } });
      const task = tasks.create({ objective: 'Verify invoice totals', target: input.workspaceDir, constraints: [], acceptance: [{
        id: 'automatic-history', description: 'Recover from owner-recorded opportunities',
        verification: { kind: 'owner-receipt', owner: 'experience-catalog' },
      }] }, 'create').task;
      const credential = tasks.claim(task.contract.taskNodeId, input.sessionKey, input.sessionId, 'claim').claim!;
      tasks.beginRun(credential, runId);
      await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
      const address = server.address();
      if (!address || typeof address === 'string') throw Error('No local server port');
      const model = attachModelProviderRequestTransport({ id: 'experience-local', name: 'Local scripted provider', provider: 'openai',
        api: 'openai-completions', baseUrl: 'http://127.0.0.1:' + address.port + '/v1', reasoning: false, input: ['text'],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 100000, maxTokens: 64 } satisfies Model,
        { allowPrivateNetwork: true });
      const send = async (index: number, phase = options.phase, enabled = true, total = 1) => {
        const catalog = (await prepare(phase, enabled))!;
        const turnId = runId + '-' + index;
        beginTurnInjectionBudget({ turnId, total });
        try {
          await computeContextExtraSystemPrompt(undefined, input.cfg, { turnId, runId, sessionId: input.sessionId,
            sessionKey: input.sessionKey, deferProjection: true, memoryProviderFactory: () => [], experienceCatalog: catalog.request }, { stages: ['memory'] });
          const finalized = finalizeContextOrchestratorTurn({ turnId, runId, sessionKey: input.sessionKey,
            cfg: input.cfg, attemptIndex: 0, modelCallIndex: index, messages: [{ role: 'user', content: 'Verify totals.', timestamp: index }] });
          const snapshot = listContextFinalSnapshots(runId).find(item => item.modelCallIndex === index)!;
          expect(snapshot).toBeDefined();
          if (enabled) expect(catalog.recordOpportunity).toEqual(expect.any(Function));
          else expect(catalog.recordOpportunity).toBeUndefined();
          const observeOpportunity = vi.fn((scope: ExperienceRequestScope, actual: typeof snapshot) => catalog.recordOpportunity?.(scope, actual));
          const observer = createEmbeddedSekbRequestObserver({ ...input, runId, turnId, attemptIndex: 0,
            validate: catalog.assertCurrent, observeOpportunity: catalog.recordOpportunity ? observeOpportunity : undefined })!;
          const before = generated().length;
          const stream = await observer.wrap(createOpenAICompletionsTransportStreamFn())(model, {
            systemPrompt: finalized.projection.systemPromptAddition ?? '',
            messages: finalized.messages.filter((message): message is UserMessage => message.role === 'user'),
          }, { apiKey: 'local-fixture-only', maxTokens: 64 });
          const response = await stream.result();
          expect(response.stopReason).toBe('stop');
          expect(countsAtArrival[index]).toBe(before);
          expect(observeOpportunity).toHaveBeenCalledTimes(enabled ? 1 : 0);
          const view = tasks.assertOwner(credential);
          const scope: ExperienceRequestScope = { taskId: task.contract.taskNodeId, runId, sessionId: input.sessionId, requestId: snapshot.snapshotId,
            checkpointId: digestOwnerReadContent(JSON.stringify([view.contract.revision, view.checkpoint])),
            attemptId: digestOwnerReadContent(JSON.stringify([view.claim!.attemptId, snapshot.attemptIndex])) };
          if (enabled) expect(observeOpportunity).toHaveBeenCalledWith(scope, snapshot);
          expect(generated()).toHaveLength(before + (enabled ? 1 : 0));
          return { catalog, snapshot, scope };
        } finally { endContextOrchestratorTurn(turnId); endTurnInjectionBudget(turnId); }
      };
      const first = await send(0);
      const source = first.snapshot.budget.experienceCatalog!.offered[0].source;
      expect(first.catalog.history).toEqual([]);
      expect((await prepare())!.history).toHaveLength(1);
      let last = first;
      for (const index of [1, 2]) last = await send(index);
      for (const snapshot of listContextFinalSnapshots(runId)) {
        expect(snapshot.budget.experienceCatalog!.offered.map(item => item.source)).toEqual([source]);
        expect(snapshot.budget.experienceCatalog!.selected).toEqual([]);
        expect(snapshot.budget.retainedEvidence?.units ?? []).toEqual([]);
      }
      const persisted = generated();
      last.catalog.recordOpportunity!(last.scope, last.snapshot);
      last.catalog.recordOpportunity!(last.scope, last.snapshot);
      expect(generated()).toEqual(persisted);
      expect(input.runtime.store.query_trajectories({ task_type: 'experience-cooldown' })).toEqual([]);
      closeOpenClawStateDatabaseForTest();
      const cooled = (await prepare())!;
      expect(cooled.history).toHaveLength(3);
      expect(cooled.cooldown[0]).toMatchObject({ active: false, track: 'cooled-after-sufficient-opportunities', opportunityCount: 3 });
      expect(cooled.request).toBeUndefined();
      expect(cooled.maintenance.opportunityReads).toHaveLength(6);
      expect(cooled.maintenance.opportunityReads.every(read => read.status === 'read')).toBe(true);
      const history = [...cooled.history].sort((left, right) => left.sequence! - right.sequence!);
      expect(new Set(history.map(row => row.sequence)).size).toBe(3);
      for (const [index, row] of history.entries()) {
        expect(Number.isSafeInteger(row.sequence) && row.sequence! >= 0).toBe(true);
        expect(row).toMatchObject({ scope: { requestId: listContextFinalSnapshots(runId)[index].snapshotId },
          source, applicable: true, offered: true, selected: false });
        expect(row.ownerReceipt).toEqual({ trajectoryId: expect.any(String), checksum: expect.any(String) });
        expect(persisted.some(item => item.trajectory_id === row.ownerReceipt!.trajectoryId)).toBe(true);
      }
      const gap = await send(3, 'migration', true, 1024);
      expect(gap.snapshot.budget.retainedEvidence?.units ?? []).toEqual([]);
      const afterGap = (await prepare('migration'))!;
      expect(afterGap.history).toHaveLength(4);
      expect(afterGap.history.find(row => row.scope.requestId === gap.snapshot.snapshotId)).toMatchObject({
        applicable: false, offered: false, selected: false });
      expect(afterGap.cooldown[0]).toMatchObject({ active: false, recovered: false });
      const recovered = await send(4, options.phase, true, 1024);
      expect(recovered.catalog.cooldown[0]).toMatchObject({ active: true, recovered: true, track: 'recovered-on-reappearing-condition' });
      expect(recovered.snapshot.budget.experienceCatalog!.selected.map(item => item.id)).toEqual([id]);
      const beforeDisabled = generated();
      await send(5, options.phase, false, 1024);
      expect(generated()).toEqual(beforeDisabled);
      const final = (await prepare())!;
      expect(final.history).toHaveLength(5);
      const ordered = [...final.history].sort((left, right) => left.sequence! - right.sequence!);
      expect(ordered.every((row, index) => index === 0 || row.sequence! > ordered[index - 1].sequence!)).toBe(true);
      expect(final.history.find(row => row.scope.requestId === recovered.snapshot.snapshotId)).toMatchObject({
        applicable: true, offered: true, selected: true });
      expect(requests).toHaveLength(6);
      expect(input.runtime.store.get_principle(id)).toEqual(original);
    } finally {
      server.closeAllConnections();
      if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()));
      tasks.close();
      closeSqliteSessionStoreDatabase(sessionStore);
      closeProviderOutboundBudget(); resetProviderOutboundBudget();
    }
  });
  it.each(['empty', 'archived', 'pinned', 'nonprocedural'] as const)('dispatches a %s catalog without managed opportunities or a Task binding', async kind => {
    const { input, options, id } = setup();
    if (kind === 'empty') input.runtime.store.delete_principle(id);
    else if (kind === 'archived') input.runtime.store.archive_principle(id);
    else if (kind === 'pinned') input.runtime.store.update_principle(id, { pinned: true });
    else {
      const principle = input.runtime.store.get_principle(id);
      input.runtime.store.update_principle(id, { metadata: { ...principle.metadata, experienceKind: 'fact' } });
    }
    const runId = 'unmanaged-dispatch-' + kind, turnId = runId + '-turn';
    const sessionStore = join(input.workspaceDir, 'sessions.json');
    input.cfg.session = { store: sessionStore };
    vi.stubEnv('OPENCLAW_HOME', input.workspaceDir);
    vi.stubEnv('OPENCLAW_CONFIG_PATH', join(input.workspaceDir, 'openclaw.json'));
    vi.stubEnv('OPENCLAW_RC03_SEAL', '0');
    vi.stubEnv('OPENCLAW_RC02_SHADOW_CENSUS', '0');
    writeFileSync(join(input.workspaceDir, 'openclaw.json'), JSON.stringify(input.cfg));
    setRuntimeConfigSnapshot(input.cfg);
    const requests: string[] = [];
    const server = createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      requests.push(Buffer.concat(chunks).toString('utf8'));
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.write('data: ' + JSON.stringify({ id: 'unmanaged-response', object: 'chat.completion.chunk', created: 1,
        model: 'experience-local', choices: [{ index: 0, delta: { role: 'assistant', content: 'Observed.' }, finish_reason: 'stop' }] }) + '\n\n');
      response.end('data: [DONE]\n\n');
    });
    try {
      await saveSessionStore(sessionStore, { [input.sessionKey]: { sessionId: input.sessionId, workspaceId: input.workspaceId, updatedAt: Date.now() } });
      expect(createTaskRuntimeGuard(input.workspaceDir, input.sessionKey, input.sessionId, runId)?.credential).toBeNull();
      const catalog = (await prepareEmbeddedExperienceCatalog({ ...input, options: { ...options,
        cooldown: { policy: { enabled: true, minimumOpportunities: 3, windowOpportunities: 3 }, opportunities: [] } } }))!;
      // The final budget leaves no projection, including for pinned and fact entries.
      beginTurnInjectionBudget({ turnId, total: 1 });
      await computeContextExtraSystemPrompt(undefined, input.cfg, { turnId, runId, sessionId: input.sessionId,
        sessionKey: input.sessionKey, deferProjection: true, memoryProviderFactory: () => [], experienceCatalog: catalog.request }, { stages: ['memory'] });
      const finalized = finalizeContextOrchestratorTurn({ turnId, runId, sessionKey: input.sessionKey, cfg: input.cfg,
        messages: [{ role: 'user', content: 'Verify totals.', timestamp: 1 }] });
      expect(listContextFinalSnapshots(runId)[0].budget.retainedEvidence?.units ?? []).toEqual([]);
      const observer = createEmbeddedSekbRequestObserver({ ...input, runId, turnId, attemptIndex: 0,
        validate: catalog.assertCurrent, observeOpportunity: catalog.recordOpportunity })!;
      await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
      const address = server.address();
      if (!address || typeof address === 'string') throw Error('No local server port');
      const model = attachModelProviderRequestTransport({ id: 'experience-local', name: 'Local scripted provider', provider: 'openai',
        api: 'openai-completions', baseUrl: 'http://127.0.0.1:' + address.port + '/v1', reasoning: false, input: ['text'],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 100000, maxTokens: 64 } satisfies Model,
        { allowPrivateNetwork: true });
      const stream = await observer.wrap(createOpenAICompletionsTransportStreamFn())(model, {
        systemPrompt: finalized.projection.systemPromptAddition ?? '',
        messages: finalized.messages.filter((message): message is UserMessage => message.role === 'user'),
      }, { apiKey: 'local-fixture-only', maxTokens: 64 });
      expect((await stream.result()).stopReason).toBe('stop');
      expect(requests).toHaveLength(1);
      expect(catalog.recordOpportunity).toBeUndefined();
      expect(catalog.history).toEqual([]);
      expect(catalog.maintenance.opportunityReads).toEqual([]);
      expect(catalog.maintenance.opportunityWrites).toEqual([]);
      expect(input.runtime.store.query_trajectories({ task_type: 'experience-opportunity' })).toEqual([]);
    } finally {
      server.closeAllConnections();
      if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()));
      endContextOrchestratorTurn(turnId); endTurnInjectionBudget(turnId);
      closeSqliteSessionStoreDatabase(sessionStore);
      closeProviderOutboundBudget(); resetProviderOutboundBudget();
    }
  });
  it('records the remaining source after an earlier unselected source is hard-deleted', async () => {
    const { input, options, id } = setup();
    const original = input.runtime.store.get_principle(id);
    input.runtime.store.update_principle(id, { updated_at: '2026-11-28T00:00:02Z',
      metadata: { ...original.metadata, catalogCondition: { phase: 'migration', symptom: 'mismatch' } } });
    const survivorId = input.runtime.distiller.confirm_and_save({ cluster_summary: 'surviving invoice check', source_trajectory_ids: [], confidence: 1,
      suggested_principle: { title: 'Keep checking totals', condition: 'On mismatch', action: 'Sum rows', reason: 'Verify totals',
        task_types: [], context_tags: ['mismatch'], metadata: { experienceKind: 'procedural', catalogCondition: { phase: 'verify', symptom: 'mismatch' } } } },
      null, { sessionId: input.sessionId, sourceSystem: 'sekb', drivenBy: 'agent', actor: 'catalog-dev' });
    input.runtime.store.update_principle(survivorId, { updated_at: '2026-11-28T00:00:01Z' });
    const cooldown = { policy: { enabled: true, minimumOpportunities: 3, windowOpportunities: 3 }, opportunities: [] };
    const catalog = (await prepareEmbeddedExperienceCatalog({ ...input, options: { ...options, cooldown } }))!;
    expect(catalog.request!.entries.map(entry => entry.principle.principle_id)).toEqual([id, survivorId]);
    expect(catalog.recordOpportunity).toEqual(expect.any(Function));
    const runId = 'deleted-unselected-source', turnId = runId + '-turn';
    beginTurnInjectionBudget({ turnId, total: 4096 });
    try {
      await computeContextExtraSystemPrompt(undefined, input.cfg, { turnId, runId, sessionId: input.sessionId,
        sessionKey: input.sessionKey, deferProjection: true, memoryProviderFactory: () => [], experienceCatalog: catalog.request }, { stages: ['memory'] });
      finalizeContextOrchestratorTurn({ turnId, runId, sessionKey: input.sessionKey, cfg: input.cfg,
        messages: [{ role: 'user', content: 'Verify totals.', timestamp: 1 }] });
      const snapshot = listContextFinalSnapshots(runId)[0];
      expect(snapshot.budget.experienceCatalog!.selected.map(item => item.id)).toEqual([survivorId]);
      const pins = snapshot.budget.retainedEvidence!.units.flatMap(unit => unit.citations.map(item => item.sourceRef));
      expect(pins.map(pin => pin.subjectId)).toEqual([survivorId]);
      input.runtime.store.delete_principle(id);
      await expect(catalog.validate(pins)).resolves.toBeUndefined();
      expect(() => catalog.assertCurrent(pins)).not.toThrow();
      const scope: ExperienceRequestScope = { taskId: 'task', runId, sessionId: input.sessionId,
        checkpointId: options.checkpointId, attemptId: 'attempt', requestId: snapshot.snapshotId };
      expect(() => catalog.recordOpportunity!(scope, snapshot)).not.toThrow();
      const rows = input.runtime.store.query_trajectories({ task_type: 'experience-opportunity' });
      expect(rows).toHaveLength(1);
      expect(rows[0].metadata.opportunity).toMatchObject({ scope, source: pins[0], applicable: true, offered: true, selected: true });
      const next = (await prepareEmbeddedExperienceCatalog({ ...input, options: { ...options, cooldown } }))!;
      expect(next.history).toHaveLength(1);
      expect(next.history[0]).toMatchObject({ scope, source: pins[0],
        ownerReceipt: { trajectoryId: rows[0].trajectory_id } });
    } finally { endContextOrchestratorTurn(turnId); endTurnInjectionBudget(turnId); }
  });
  it('rejects malformed history before writing and deletes retained rows with the session', async () => {
    const { input, options } = setup();
    const source = (await prepareEmbeddedExperienceCatalog({ ...input, options }))!.request!.entries[0].ownerSnapshot.source;
    const scope = { workspaceId: input.workspaceId, sessionId: input.sessionId };
    const row: ExperienceOpportunity = { sequence: 0, scope: { taskId: 'task', runId: 'run', sessionId: input.sessionId, checkpointId: 'check', attemptId: 'attempt', requestId: 'request' },
      source, applicable: true, offered: true, selected: false, evidenceRefs: [] };
    expect(() => retainExperienceOpportunities(input.runtime.store, scope, [row])).toThrow('EXPERIENCE_OPPORTUNITY_INVALID');
    closeOpenClawStateDatabaseForTest();
    expect(retainExperienceOpportunities(input.runtime.store, scope, [])).toEqual([]);
    const rows = retainExperienceOpportunities(input.runtime.store, scope, [{ ...row, evidenceRefs: ['receipt'] }]);
    expect(rows).toHaveLength(1);
    const report = executeSessionCascadeDelete(input.sessionId, createKnowledgeStoreCascadeAdapter(input.runtime.store));
    expect(report.success).toBe(true);
    expect(retainExperienceOpportunities(input.runtime.store, scope, [])).toEqual([]);
  });
  it('does not read or validate opportunity history when cooldown is disabled', async () => {
    const { input, options, id } = setup();
    const disabled = { policy: { enabled: false, minimumOpportunities: 3, windowOpportunities: 3 },
      get opportunities(): never { throw new Error('Disabled cooldown read history'); } };
    const catalog = (await prepareEmbeddedExperienceCatalog({ ...input, options: { ...options, cooldown: disabled } }))!;
    expect(catalog.request!.entries.map(entry => entry.principle.principle_id)).toEqual([id]);
    expect(catalog.cooldown).toEqual([]);
  });
  it.each(['fact', 'preference', 'permission', 'constraint', 'pinned', 'critical'])('keeps %s outside cooldown history', async kind => {
    const { input, options, id } = setup();
    const original = input.runtime.store.get_principle(id);
    input.runtime.store.update_principle(id, { ...(['pinned', 'critical'].includes(kind)
      ? kind === 'pinned' ? { pinned: true } : { criticality: 'critical' as const }
      : { metadata: { ...original.metadata, experienceKind: kind } }) });
    const cooldown = { policy: { enabled: true, minimumOpportunities: 3, windowOpportunities: 3 },
      get opportunities(): never { throw new Error('Unmanaged principle read history'); } };
    const catalog = (await prepareEmbeddedExperienceCatalog({ ...input, options: { ...options, cooldown } }))!;
    expect(catalog.request!.entries.map(entry => entry.principle.principle_id)).toEqual([id]);
    expect(catalog.maintenance.opportunityReads).toEqual([]);
    expect(catalog.cooldown[0]).toMatchObject({ active: true, track: 'not-managed' });
  });
  it.each(['config', 'environment'] as const)('blocks dispatch when the master gate is disabled through %s after validation', async gate => {
    const { input, options } = setup();
    vi.stubEnv('OPENCLAW_SEKB_ENABLED', '');
    const catalog = (await prepareEmbeddedExperienceCatalog({ ...input, options }))!;
    const pins = catalog.request!.entries.map(entry => entry.ownerSnapshot.source);
    await catalog.validate(pins);
    if (gate === 'environment') vi.stubEnv('OPENCLAW_SEKB_ENABLED', '0');
    else setRuntimeConfigSnapshot({ ...input.cfg, runtime: { ...input.cfg.runtime,
      contextBlock: { ...input.cfg.runtime!.contextBlock, sekb: { enabled: false } } } });
    expect(() => catalog.assertCurrent(pins)).toThrow('EXPERIENCE_CATALOG_DISABLED');
  });
  it('uses a fresh admission after the original snapshot expires without changing the frozen pin', async () => {
    const { input, options } = setup();
    const catalog = (await prepareEmbeddedExperienceCatalog({ ...input, options }))!;
    const original = catalog.request!.entries[0].ownerSnapshot;
    const pins = [structuredClone(original.source)];
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(original.context.expiresAt) + 1);
    try {
      expect(() => catalog.assertCurrent(pins)).toThrow('EXPERIENCE_CATALOG_SOURCE_CHANGED');
      await catalog.validate(pins);
      expect(() => catalog.assertCurrent(pins)).not.toThrow();
      expect(catalog.request!.entries[0].ownerSnapshot).toEqual(original);
      clock.mockReturnValue(Date.parse(original.context.expiresAt) + 30_002);
      expect(() => catalog.assertCurrent(pins)).toThrow('EXPERIENCE_CATALOG_SOURCE_CHANGED');
    } finally { clock.mockRestore(); }
  });
  it('validates the final budget-selected source instead of the preliminary catalog', async () => {
    const { input, options, id } = setup();
    input.cfg.runtime!.memory!.injectPilot!.totalTokenBudget = 128;
    setRuntimeConfigSnapshot(input.cfg);
    const large = input.runtime.distiller.confirm_and_save({ cluster_summary: 'large', source_trajectory_ids: [], confidence: 1,
      suggested_principle: { principle_id: 'large', title: 'Large', condition: 'mismatch '.repeat(200), action: 'inspect', reason: 'verify',
        metadata: { catalogCondition: { phase: 'verify', symptom: 'mismatch' } } } }, null,
      { sessionId: 'session', sourceSystem: 'sekb', drivenBy: 'agent', actor: 'catalog-dev' });
    input.runtime.store.update_principle(id, { updated_at: '2026-11-28T00:00:00Z' });
    input.runtime.store.update_principle(large, { updated_at: '2026-11-28T00:00:01Z' });
    const catalog = (await prepareEmbeddedExperienceCatalog({ ...input, options: { ...options, maxItems: 1 } }))!;
    const turnId = 'budget-reselection';
    try {
      const result = await computeContextExtraSystemPrompt(undefined, input.cfg, { turnId, sessionId: input.sessionId,
        sessionKey: input.sessionKey, deferProjection: true, memoryProviderFactory: () => [], experienceCatalog: catalog.request }, { stages: ['memory'] });
      expect(result.experienceCatalog!.selectedIds).toEqual([id]);
      const projection = finalizeContextOrchestratorTurn({ turnId, messages: [], seal: false }).projection;
      const pins = projection.retainedEvidence!.units.flatMap(unit => unit.citations.map(item => item.sourceRef));
      input.runtime.store.archive_principle(large);
      await expect(catalog.validate(pins)).resolves.toBeUndefined();
      expect(() => catalog.assertCurrent(pins)).not.toThrow();
      input.runtime.store.archive_principle(id);
      await expect(catalog.validate(pins)).rejects.toThrow('EXPERIENCE_CATALOG_SOURCE_CHANGED');
      expect(() => catalog.assertCurrent(pins)).toThrow('EXPERIENCE_CATALOG_SOURCE_CHANGED');
    } finally { endContextOrchestratorTurn(turnId); endTurnInjectionBudget(turnId); }
  });
  it('joins whole-request usage to the finalized catalog snapshot without guessing optional tokens', async () => {
    const { input, options } = setup();
    const catalog = await prepareEmbeddedExperienceCatalog({ ...input, options });
    const turnId = 'catalog-usage';
    try {
      await computeContextExtraSystemPrompt(undefined, input.cfg, { turnId, sessionId: input.sessionId, sessionKey: input.sessionKey,
        deferProjection: true, memoryProviderFactory: () => [], experienceCatalog: catalog!.request }, { stages: ['memory'] });
      finalizeContextOrchestratorTurn({ turnId, runId: 'run-usage', messages: [], attemptIndex: 1, modelCallIndex: 2 });
      const receipt = { terminal: 'done' as const, usage: { input: 100, output: 20, cacheRead: 30, cacheWrite: 0, total: 150 },
        costUsd: null, priceVersion: null, toolCallIdHashes: [], endedAt: 100 };
      recordContextRequestUsage('run-usage', 1, 2, 'task-call', receipt);
      recordContextRequestUsage('run-usage', 1, 2, 'task-call', receipt);
      const snapshot = listContextFinalSnapshots('run-usage')[0];
      expect(snapshot.requestUsage).toEqual({ callId: 'task-call', receipt });
      expect(snapshot.budget.experienceCatalog?.actualTokens).toBeNull();
      expect(snapshot.budget.experienceCatalog?.available).toHaveLength(1);
      expect(() => recordContextRequestUsage('run-usage', 1, 2, 'changed', receipt)).toThrow('USAGE_CONFLICT');
    } finally { endContextOrchestratorTurn(turnId); endTurnInjectionBudget(turnId); }
  });
  it.each(['no-experience', 'full-compliant', 'conditional', 'random-matched'] as const)('projects %s through the original owner and retained evidence', async arm => {
    const { input, options, id } = setup();
    const catalog = await prepareEmbeddedExperienceCatalog({ ...input, options: { ...options, arm } });
    expect(catalog).toBeDefined();
    const turnId = 'catalog-' + arm;
    try {
      const result = await computeContextExtraSystemPrompt(undefined, input.cfg, { turnId, sessionId: input.sessionId,
        sessionKey: input.sessionKey, deferProjection: true, memoryProviderFactory: () => [], experienceCatalog: catalog!.request }, { stages: ['memory'] });
      expect(result.experienceCatalog?.selectedIds).toEqual(arm === 'no-experience' ? [] : [id]);
      const projection = finalizeContextOrchestratorTurn({ turnId, messages: [], seal: false }).projection;
      await catalog!.validate(projection.retainedEvidence?.units.flatMap(unit => unit.citations.map(item => item.sourceRef)) ?? []);
      expect(projection.retainedEvidence?.units.flatMap(unit => unit.citations.map(item => item.sourceRef.subjectId)) ?? []).toEqual(arm === 'no-experience' ? [] : [id]);
    } finally { endContextOrchestratorTurn(turnId); endTurnInjectionBudget(turnId); }
  });

  it('rechecks the owner before sending and keeps disabled callers unchanged', async () => {
    const { input, options, id } = setup();
    expect(await prepareEmbeddedExperienceCatalog(input)).toBeUndefined();
    expect(await prepareEmbeddedExperienceCatalog({ ...input, cfg: {}, options })).toBeUndefined();
    const catalog = await prepareEmbeddedExperienceCatalog({ ...input, options });
    const pins = catalog!.request!.entries.map(entry => entry.ownerSnapshot.source);
    expect(() => catalog!.assertCurrent(pins)).not.toThrow();
    input.runtime.store.update_principle(id, { action: 'changed' });
    expect(() => catalog!.assertCurrent(pins)).toThrow('EXPERIENCE_CATALOG_SOURCE_CHANGED');
    await expect(catalog!.validate(pins)).rejects.toThrow('EXPERIENCE_CATALOG_SOURCE_CHANGED');
    expect((await prepareEmbeddedExperienceCatalog({ ...input, options: { ...options, sources: catalog!.request!.entries.map(entry => entry.ownerSnapshot.source) } }))!.request).toBeUndefined();
  });

  it('cools only a procedural projection and measures its fresh recovery read', async () => {
    const { input, options, id } = setup();
    const source = (await prepareEmbeddedExperienceCatalog({ ...input, options }))!.request!.entries[0].ownerSnapshot.source;
    const opportunities: ExperienceOpportunity[] = [0, 1, 2].map(index => ({ sequence: index, scope: { taskId: 'task', runId: 'run', sessionId: 'session', checkpointId: 'checkpoint', attemptId: 'attempt', requestId: String(index) },
      source, applicable: true, offered: true, selected: false, evidenceRefs: ['independent-condition', 'selector-receipt'] }));
    const policy = { enabled: true, minimumOpportunities: 3, windowOpportunities: 3 };
    const project = (rows = opportunities, procedural = true) => projectExperienceCooldown({ source, procedural, currentApplicable: true, policy, opportunities: rows });
    expect(project()).toMatchObject({ active: false, track: 'cooled-after-sufficient-opportunities' });
    expect(project([...opportunities, opportunities[2]])).toEqual(project());
    expect(project(opportunities.map(item => ({ ...item, applicable: false })))).toMatchObject({ active: true, track: 'consecutive-no-opportunity' });
    expect(project(opportunities.map(item => ({ ...item, offered: false })))).toMatchObject({ active: true, track: 'never-offered' });
    expect(project(opportunities.slice(0, 2))).toMatchObject({ active: true, track: 'offered-not-selected' });
    expect(project(opportunities, false).active).toBe(true);
    expect(() => project([...opportunities, { ...opportunities[2], selected: true }])).toThrow('CONFLICT');
    const unverified = await prepareEmbeddedExperienceCatalog({ ...input, options: { ...options, cooldown: { policy, opportunities } } });
    expect(unverified!.request).toBeUndefined();
    expect(unverified!.cooldown[0].unknownOpportunityCount).toBe(3);
    const capture = async (opportunity: ExperienceOpportunity) => {
      const deps = { workspaceRoot: input.workspaceDir, requester: { workspaceId: input.workspaceId as WorkspaceId,
        sessionId: input.sessionId, actor: 'host' as const, depth: 0 as const } };
      const handles = [];
      for (const kind of ['condition', 'selection'] as const) {
        const file = `${opportunity.scope.requestId}-${kind}.json`;
        writeFileSync(join(input.workspaceDir, file), JSON.stringify({ schema: 'ExperienceOpportunityReceipt/v1', kind,
          sequence: opportunity.sequence, scope: opportunity.scope, source: opportunity.source, applicable: opportunity.applicable, offered: opportunity.offered, selected: opportunity.selected }));
        const minted = await mintContextHandle({ owner: 'workspace-file', resourceId: file }, deps);
        if (!minted.ok) throw Error('opportunity fixture unavailable');
        handles.push(minted.handle);
      }
      return { ...opportunity, receipts: { condition: handles[0], selection: handles[1] } };
    };
    const retained = await Promise.all(opportunities.map(capture));
    const cooled = await prepareEmbeddedExperienceCatalog({ ...input, options: { ...options, cooldown: { policy, opportunities: retained } } });
    expect(cooled!.request).toBeUndefined();
    const omitted = await prepareEmbeddedExperienceCatalog({ ...input, options: { ...options, cooldown: { policy, opportunities: retained.slice(0, 2) } } });
    expect(omitted!.request).toBeUndefined();
    closeOpenClawStateDatabaseForTest();
    const reopened = await prepareEmbeddedExperienceCatalog({ ...input, options: { ...options, cooldown: { policy, opportunities: [] } } });
    expect(reopened!.request).toBeUndefined();
    writeFileSync(join(input.workspaceDir, '0-condition.json'), '{}');
    writeFileSync(join(input.workspaceDir, '0-selection.json'), '{}');
    const lostOrder = (await prepareEmbeddedExperienceCatalog({ ...input, options: { ...options, cooldown: { policy, opportunities: [] } } }))!;
    expect(lostOrder.opportunityCapture).toBe('unknown-history-order');
    expect(lostOrder.recordOpportunity).toBeUndefined();
    expect(input.runtime.store.query_trajectories({ task_type: 'experience-opportunity' })).toEqual([]);
    const repaired = await capture(opportunities[0]);
    const repairedCatalog = (await prepareEmbeddedExperienceCatalog({ ...input, options: { ...options, cooldown: { policy, opportunities: [repaired] } } }))!;
    expect(repairedCatalog.opportunityCapture).toBe('ready');
    expect(repairedCatalog.recordOpportunity).toEqual(expect.any(Function));
    const turnId = 'repaired-order', runId = 'repaired-run';
    try {
      await computeContextExtraSystemPrompt(undefined, input.cfg, { turnId, runId, sessionId: input.sessionId,
        sessionKey: input.sessionKey, deferProjection: true, memoryProviderFactory: () => [], experienceCatalog: repairedCatalog.request }, { stages: ['memory'] });
      finalizeContextOrchestratorTurn({ turnId, runId, sessionKey: input.sessionKey, cfg: input.cfg, messages: [] });
      const snapshot = listContextFinalSnapshots(runId)[0];
      repairedCatalog.recordOpportunity!({ taskId: 'task', runId, sessionId: input.sessionId,
        checkpointId: 'checkpoint', attemptId: 'attempt', requestId: snapshot.snapshotId }, snapshot);
      expect(input.runtime.store.query_trajectories({ task_type: 'experience-opportunity' })[0].metadata.sequence).toBe(3);
    } finally { endContextOrchestratorTurn(turnId); endTurnInjectionBudget(turnId); }
    const gap = { ...opportunities[0], sequence: 4, scope: { ...opportunities[0].scope, requestId: 'absent' }, applicable: false, offered: false };
    const recovered = await prepareEmbeddedExperienceCatalog({ ...input, options: { ...options, cooldown: { policy, opportunities: [...retained, await capture(gap)] } } });
    expect(recovered!.request!.entries[0].principle.principle_id).toBe(id);
    expect(recovered!.cooldown[0]).toMatchObject({ recovered: true, actualRecoveryTokens: null });
    expect(recovered!.cooldown[0].readDurationMs).toBeGreaterThanOrEqual(0);
    writeFileSync(join(input.workspaceDir, '0-selection.json'), '{}');
    const stale = await prepareEmbeddedExperienceCatalog({ ...input, options: { ...options, cooldown: { policy, opportunities: retained } } });
    expect(stale!.cooldown[0]).toMatchObject({ active: true, recovered: true });
    expect(stale!.cooldown[0].unknownOpportunityCount).toBe(1);
    input.runtime.store.update_principle(id, { status: 'archived' });
    expect((await prepareEmbeddedExperienceCatalog({ ...input, options }))!.request).toBeUndefined();
  });
});
