// @vitest-environment node
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { prepareEmbeddedExperienceCatalog } from '../../openclaw_runtime/src/agents/embedded-agent-runner/experience-catalog-runtime';
import { resolveEmbeddedSekbRuntime } from '../../openclaw_runtime/src/agents/embedded-agent-runner/sekb-runtime';
import { computeContextExtraSystemPrompt, finalizeContextOrchestratorTurn, endContextOrchestratorTurn } from '../../openclaw_runtime/src/context-engine/context-orchestrator';
import { endTurnInjectionBudget } from '../../openclaw_runtime/src/context-engine/turn-injection-budget';
import { listContextFinalSnapshots, recordContextRequestUsage, resetContextFinalSnapshotsForTests } from '../../openclaw_runtime/src/context-engine/context-final-snapshot';
import { projectExperienceCooldown, type ExperienceOpportunity } from '../../openclaw_runtime/src/knowledge/sekb/experience-cooldown';
import { closeOpenClawStateDatabaseForTest } from '../../openclaw_runtime/src/state/openclaw-state-db';
import { closeOpenClawAgentDatabasesForTest } from '../../openclaw_runtime/src/state/openclaw-agent-db';
import { setRuntimeConfigSnapshot, resetConfigRuntimeState } from '../../openclaw_runtime/src/config/io';
import type { OpenClawConfig } from '../../openclaw_runtime/src/config/types.openclaw';
import { mintContextHandle } from '../../openclaw_runtime/src/context-engine/context-folding/expand';
import type { WorkspaceId } from '../../shared/types/identity-scope';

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
    const opportunities: ExperienceOpportunity[] = [0, 1, 2].map(index => ({ scope: { taskId: 'task', runId: 'run', sessionId: 'session', checkpointId: 'checkpoint', attemptId: 'attempt', requestId: String(index) },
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
    expect(unverified!.request!.entries).toHaveLength(1);
    expect(unverified!.cooldown[0].unknownOpportunityCount).toBe(3);
    const capture = async (opportunity: ExperienceOpportunity) => {
      const deps = { workspaceRoot: input.workspaceDir, requester: { workspaceId: input.workspaceId as WorkspaceId,
        sessionId: input.sessionId, actor: 'host' as const, depth: 0 as const } };
      const handles = [];
      for (const kind of ['condition', 'selection'] as const) {
        const file = `${opportunity.scope.requestId}-${kind}.json`;
        writeFileSync(join(input.workspaceDir, file), JSON.stringify({ schema: 'ExperienceOpportunityReceipt/v1', kind,
          scope: opportunity.scope, source: opportunity.source, applicable: opportunity.applicable, offered: opportunity.offered, selected: opportunity.selected }));
        const minted = await mintContextHandle({ owner: 'workspace-file', resourceId: file }, deps);
        if (!minted.ok) throw Error('opportunity fixture unavailable');
        handles.push(minted.handle);
      }
      return { ...opportunity, receipts: { condition: handles[0], selection: handles[1] } };
    };
    const retained = await Promise.all(opportunities.map(capture));
    const cooled = await prepareEmbeddedExperienceCatalog({ ...input, options: { ...options, cooldown: { policy, opportunities: retained } } });
    expect(cooled!.request).toBeUndefined();
    const gap = { ...opportunities[0], scope: { ...opportunities[0].scope, requestId: 'absent' }, applicable: false, offered: false };
    const recovered = await prepareEmbeddedExperienceCatalog({ ...input, options: { ...options, cooldown: { policy, opportunities: [...retained, await capture(gap)] } } });
    expect(recovered!.request!.entries[0].principle.principle_id).toBe(id);
    expect(recovered!.cooldown[0]).toMatchObject({ recovered: true, actualRecoveryTokens: null });
    expect(recovered!.cooldown[0].readDurationMs).toBeGreaterThanOrEqual(0);
    writeFileSync(join(input.workspaceDir, '0-selection.json'), '{}');
    const stale = await prepareEmbeddedExperienceCatalog({ ...input, options: { ...options, cooldown: { policy, opportunities: retained } } });
    expect(stale!.request!.entries).toHaveLength(1);
    expect(stale!.cooldown[0].unknownOpportunityCount).toBe(1);
    input.runtime.store.update_principle(id, { status: 'archived' });
    expect((await prepareEmbeddedExperienceCatalog({ ...input, options }))!.request).toBeUndefined();
  });
});
