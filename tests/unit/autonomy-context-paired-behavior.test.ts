// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { freezeAutonomyExperiment, autonomyExperimentSchedule, autonomyExperimentDigest as digest,
  inspectAutonomyTrial, runAutonomyExperimentTrial, analyzeAutonomyExperiment,
  autonomyCostsFromTaskTrace, buildAutonomyExperimentEvidence, readAutonomyOwnerCosts, autonomyOperationTimingComplete, autonomyCooldownProjection,
  type AutonomyTrialObservation, type AutonomyExperimentPlanInput, type AutonomyTaskCostReadback, type AutonomyExperimentCooldown } from '../../shared/autonomy-context-experiment';
import { KnowledgeStore } from '../../openclaw_runtime/src/knowledge/sekb/knowledge-store';
import { closeOpenClawStateDatabaseForTest } from '../../openclaw_runtime/src/state/openclaw-state-db';
import type { TaskTraceReport } from '../../shared/task-system/trace';

const roots: string[] = [];
afterEach(() => { closeOpenClawStateDatabaseForTest(); for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
function input(): AutonomyExperimentPlanInput {
  const arm = { historyDigest: digest('rolling-summary'), directoryDigest: digest('catalog'), directoryOrderDigest: digest('order'),
    directoryCount: 2, lengthStrata: ['short', 'long'], expansionEnabled: false, cooldownEnabled: false, semanticProjectionDigest: digest('semantics'), toolsDigest: digest('tools') };
  return { id: 'dev-plan', candidate: 'a'.repeat(40), actor: 'developer', seed: 'frozen-seed', mode: 'frozen-transfer', libraryDigest: digest('library'),
    provider: 'fixture', model: 'script', backend: 'embedded', parametersDigest: digest('parameters'), initialStateDigest: digest('state'),
    contractDigest: digest('contract'), permissionDigest: digest('permission'), toolsDigest: digest('tools'),
    budget: { calls: 8, actions: 8, tokens: 1000, wallMs: 10000, secondHalfFraction: .5 }, repeats: 1,
    cases: ['a', 'b'].map(id => ({ id, originalTaskId: 'original-' + id, familyId: 'family-' + id, pressure: 'normal',
      checkpointDigest: digest('checkpoint-' + id), input: { id }, inputDigest: digest({ id }), oracle: { completed: true }, graderDigest: digest('grader') })),
    arms: [{ ...structuredClone(arm), id: 'baseline' }, { ...structuredClone(arm), id: 'treatment', directoryDigest: digest('conditional-catalog') }],
    comparison: { kind: 'ablation', factor: 'relevance', minimumPairs: 2, minimumEffect: .1, zCritical: 1.959964, alpha: .025, targetPower: .8, powerZ: .841621 } };
}
function observation(plan = freezeAutonomyExperiment(input()), arm = 'baseline', caseId = 'a', repeat = 1): AutonomyTrialObservation {
  const selected = plan.arms.find(item => item.id === arm)!;
  const runId = `trial:${caseId}:${arm}:${repeat}`, requestId = caseId === 'a' && arm === 'baseline' && repeat === 1 ? 'request' : `${runId}:request`;
  return { planDigest: plan.digest, caseId, arm, repeat, provider: plan.provider, model: plan.model, backend: plan.backend,
    parametersDigest: plan.parametersDigest, checkpointDigest: plan.cases.find(item => item.id === caseId)!.checkpointDigest,
    initialStateDigest: plan.initialStateDigest, contractDigest: plan.contractDigest, permissionDigest: plan.permissionDigest,
    evidenceKind: 'agent-scripted-control', preAppliedRepair: false,
    requests: [{ requestId, wireDigest: digest('wire'), directoryDigest: selected.directoryDigest,
      directoryOrderDigest: selected.directoryOrderDigest, toolsDigest: selected.toolsDigest, expansionAvailable: selected.expansionEnabled,
      historyDigest: selected.historyDigest, semanticProjectionDigest: selected.semanticProjectionDigest, cooldownEnabled: selected.cooldownEnabled,
      libraryDigest: plan.libraryDigest, ...(plan.cooldown ? { cooldownPolicyDigest: plan.cooldown.policyDigest } : {}) }],
    library: { source: 'experience-owner', mode: plan.mode,
      originalTaskId: plan.cases.find(item => item.id === caseId)!.originalTaskId,
      cacheNamespace: digest([plan.digest, caseId, repeat, arm]), beforeDigest: plan.libraryDigest, afterDigest: plan.libraryDigest, writeback: false },
    operations: [{ id: 'operation', requestId, source: 'tool-owner', resultDigest: digest('artifact'),
      actionDigest: digest('inspect'), environmentDigest: digest('environment'), outcome: 'success', budgetFraction: .75, observed: { completed: true } }],
    operationTrace: { source: 'tool-owner', runId, digest: digest('operation-trace'), complete: true, operations: 1 },
    result: { source: 'independent-owner', requestId, operationId: 'operation', artifactDigest: digest('artifact'), graderDigest: digest('grader'), observed: { completed: true } },
    costCallIds: [requestId], costs: [{ id: requestId, phase: 'execution', basis: 'fixture', terminal: 'done',
      values: { inputTokens: 100, outputTokens: 20, cacheReadTokens: 0, cacheWriteTokens: 0, costUsd: null, wallMs: 50 } }],
    costTrace: { source: 'task-owner', runId, callIds: [`${runId}:call`], digest: digest('cost-trace'), complete: true, calls: 1 },
    wallClock: { source: 'task-owner', runId, startedAt: 0, endedAt: 50 }, hardVetoes: [] };
}

function taskCostReadback(runId: string, ids = ['request']): AutonomyTaskCostReadback {
  const credential = { taskNodeId: 'owner-task', sessionKey: 'owner-session', generation: 'generation-1', epoch: 1 };
  const run = { runId, scope: { workspaceId: 'workspace', projectId: 'project', sessionKey: credential.sessionKey } };
  return { trace: { status: 'current', task: { contract: { taskNodeId: 'owner-task' } },
    runs: [{ runId, credential, taskRevision: 1, startedAt: 0, endedAt: 50 }], operations: [], diagnostics: [], costs: { calls: ids.length,
    records: ids.map(callId => ({ call: { callId, runId, credential: { ...credential }, taskRevision: 1, provider: 'fixture', model: 'script', startedAt: 0 }, run, usage: { terminal: 'done', endedAt: 1,
      usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, total: 2 }, costUsd: .01, priceVersion: 'fixture' } })) } } as unknown as TaskTraceReport,
    bindings: Object.fromEntries(ids.map(id => [id, { requestId: id, phase: 'execution' as const }])) };
}

function operationReader(plan: ReturnType<typeof freezeAutonomyExperiment>) {
  return async ({ runId, caseId }: { runId: string; caseId: string }) => ({ runId, caseId, complete: true,
    operations: observation(plan, 'baseline', caseId).operations });
}
function cooldownInput(): AutonomyExperimentPlanInput {
  const definition = input(), policy = { enabled: true, minimumOpportunities: 2, windowOpportunities: 2 };
  const entries = ['cooled', 'kept-long', 'kept-medium'].map((id, index): AutonomyExperimentCooldown['entries'][number] => ({
    item: { id, body: id.repeat(index === 1 ? 30 : index === 2 ? 12 : 1) },
    lengthStratum: index === 1 ? 'long' : index === 2 ? 'medium' : 'short', procedural: index !== 2, currentApplicable: true,
    source: { schema: 'SourceRef/v2', domain: 'experience', authorityId: 'sekb', namespaceId: 'frozen-owner',
      subjectId: id, revision: '1', sourceDigest: 'sha256:' + digest(id), policyEpoch: '1' } }));
  definition.cooldown = { libraryDigest: definition.libraryDigest, policy, policyDigest: digest(policy), entries,
    opportunities: [0, 1].map(sequence => ({ sequence, source: entries[0].source, applicable: true, offered: true, selected: false,
      scope: { taskId: 'earlier-task', runId: 'earlier-run', sessionId: 'earlier-session', checkpointId: 'earlier-checkpoint',
        attemptId: 'earlier-attempt', requestId: 'earlier-request-' + sequence }, evidenceRefs: ['owner:' + sequence] })) };
  if (definition.comparison.kind === 'ablation') definition.comparison.factor = 'cooldown';
  definition.arms = definition.arms.map((arm, index) => {
    const { directory: _directory, ...projection } = autonomyCooldownProjection(definition.cooldown!, Boolean(index));
    return { ...arm, ...projection, cooldownEnabled: Boolean(index) };
  });
  return definition;
}

describe('paired behavior development instrument', () => {
  it.each(['outside', 'unsettled', 'foreign-owner', 'wrong-revision', 'overlap', 'missing-run'] as const)(
    'validates preparation operations against their own owner interval and rejects %s', kind => {
      const plan = freezeAutonomyExperiment(input()), readback = taskCostReadback('prepared-run');
      const execution = readback.trace.runs[0];
      execution.startedAt = 100; execution.endedAt = 150;
      readback.trace.costs.records[0].call.startedAt = 101;
      readback.trace.costs.records[0].usage!.endedAt = 102;
      const preparation = { ...structuredClone(execution), runId: 'prepared-run:preparation', startedAt: 0, endedAt: 80 };
      readback.trace.runs.push(preparation);
      const operation = { operationId: 'prepare-inspect', tool: 'inspect_ledger', state: 'completed', runId: preparation.runId,
        credential: { ...execution.credential }, startedAt: 10, endedAt: 20 as number | null, resultDigest: digest('source'), effectReceiptIds: [] };
      readback.trace.operations.push(operation);
      expect(autonomyOperationTimingComplete(readback.trace, execution.runId)).toBe(true);
      expect(readAutonomyOwnerCosts(plan, { runId: execution.runId }, readback).wallClock?.preparation).toMatchObject({ startedAt: 0, endedAt: 80 });
      if (kind === 'outside') operation.startedAt = -1;
      if (kind === 'unsettled') operation.endedAt = null;
      if (kind === 'foreign-owner') preparation.credential.epoch++;
      if (kind === 'wrong-revision') preparation.taskRevision++;
      if (kind === 'overlap') preparation.endedAt = 101;
      if (kind === 'missing-run') readback.trace.runs.pop();
      expect(autonomyOperationTimingComplete(readback.trace, execution.runId)).toBe(false);
      expect(readAutonomyOwnerCosts(plan, { runId: execution.runId }, readback).wallClock).toBeNull();
    });

  it.each(['late', 'early', 'unsettled', 'unknown', 'foreign-run', 'foreign-owner'] as const)(
    'retains charges but refuses complete timing for %s tool operations', kind => {
      const plan = freezeAutonomyExperiment(input()), readback = taskCostReadback('operation-run');
      const operation = { operationId: 'write', tool: 'write_ledger', state: 'completed', runId: 'operation-run',
        credential: { ...readback.trace.runs[0].credential }, startedAt: 1, endedAt: 49 as number | null,
        resultDigest: digest('artifact'), effectReceiptIds: [] };
      readback.trace.operations.push(operation);
      expect(autonomyOperationTimingComplete(readback.trace, 'operation-run')).toBe(true);
      if (kind === 'late') operation.endedAt = 100;
      if (kind === 'early') operation.startedAt = -1;
      if (kind === 'unsettled') operation.endedAt = null;
      if (kind === 'unknown') operation.state = 'unknown';
      if (kind === 'foreign-run') operation.runId = 'other-run';
      if (kind === 'foreign-owner') operation.credential.epoch++;
      expect(autonomyOperationTimingComplete(readback.trace, 'operation-run')).toBe(false);
      const result = readAutonomyOwnerCosts(plan, { runId: 'operation-run' }, readback);
      expect(result.wallClock).toBeNull(); expect(result.costTrace!.complete).toBe(false);
      expect(result.costs[0].values.costUsd).toBe(.01);
    });
  it('charges owner-recorded catalog preparation to elapsed budgets and preserves missing timing', () => {
    const definition = input(); definition.budget.wallMs = 100;
    const plan = freezeAutonomyExperiment(definition), row = observation(plan);
    row.wallClock = { source: 'task-owner', runId: row.wallClock!.runId, startedAt: 100, endedAt: 150,
      preparation: { runId: row.wallClock!.runId + ':preparation', startedAt: 0, endedAt: 80 } };
    expect(inspectAutonomyTrial(plan, row).wallMs).toBe(130);
    expect(inspectAutonomyTrial(plan, row).vetoes).toContain('budget-exceeded');
    const readback = taskCostReadback('owned'); readback.preparationRunId = 'owned:preparation';
    expect(readAutonomyOwnerCosts(plan, { runId: 'owned' }, readback).wallClock).toBeNull();
    readback.trace.runs[0].startedAt = 100; readback.trace.runs[0].endedAt = 150;
    readback.trace.costs.records[0].call.startedAt = 100; readback.trace.costs.records[0].usage!.endedAt = 101;
    readback.trace.runs.push({ ...structuredClone(readback.trace.runs[0]), runId: 'owned:preparation', startedAt: 0, endedAt: 80 });
    const derived = readAutonomyOwnerCosts(plan, { runId: 'owned' }, readback);
    expect(derived.wallClock?.preparation).toEqual({ runId: 'owned:preparation', startedAt: 0, endedAt: 80 });
    expect(derived.costTrace?.complete).toBe(true);
    delete readback.preparationRunId;
    expect(readAutonomyOwnerCosts(plan, { runId: 'owned' }, readback).wallClock?.preparation).toEqual(derived.wallClock!.preparation);
    readback.trace.costs.records[0].usage!.endedAt = 151;
    const earlyEnd = readAutonomyOwnerCosts(plan, { runId: 'owned' }, readback);
    expect(earlyEnd.costTrace!.complete).toBe(false); expect(earlyEnd.wallClock).toBeNull();
  });
  it('rejects the same source input relabelled as another independent task', () => {
    const definition = input();
    definition.cases[1] = { ...definition.cases[0], id: 'relabeled', originalTaskId: 'another', familyId: 'renamed' };
    expect(() => freezeAutonomyExperiment(definition)).toThrow('DUPLICATE_SOURCE_INPUT');
  });
  it.each(['run', 'request', 'call'] as const)('rejects cross-trial %s identity reuse in analysis and export', kind => {
    const plan = freezeAutonomyExperiment(input()), first = observation(plan), second = observation(plan, 'treatment');
    if (kind === 'run') {
      second.wallClock!.runId = first.wallClock!.runId; second.operationTrace!.runId = first.operationTrace!.runId;
      second.costTrace!.runId = first.costTrace!.runId;
    } else if (kind === 'request') {
      second.requests[0].requestId = first.requests[0].requestId; second.operations[0].requestId = first.requests[0].requestId;
      second.result!.requestId = first.requests[0].requestId; second.costCallIds[0] = first.costCallIds[0]; second.costs[0].id = first.costs[0].id;
    } else second.costTrace!.callIds = [...first.costTrace!.callIds];
    const expected = { run: 'EXPERIMENT_SHARED_RUN', request: 'EXPERIMENT_SHARED_REQUEST', call: 'EXPERIMENT_SHARED_COST_CALL' }[kind];
    expect(() => analyzeAutonomyExperiment(plan, [first, second])).toThrow(expected);
    expect(() => buildAutonomyExperimentEvidence(plan, [first, second])).toThrow(expected);
  });

  it.each(['run', 'task', 'session', 'generation', 'epoch', 'revision', 'provider', 'model', 'source', 'scope', 'diagnostic'] as const)(
    'keeps owner charges but refuses complete evidence for mismatched %s', kind => {
      const plan = freezeAutonomyExperiment(input()), readback = taskCostReadback('owner-run');
      const record = readback.trace.costs.records[0];
      if (kind === 'run') record.call.runId = 'other-run';
      if (kind === 'task') record.call.credential.taskNodeId = 'other-task' as typeof record.call.credential.taskNodeId;
      if (kind === 'session') record.call.credential.sessionKey = 'other-session' as typeof record.call.credential.sessionKey;
      if (kind === 'generation') record.call.credential.generation = 'other-generation';
      if (kind === 'epoch') record.call.credential.epoch++;
      if (kind === 'revision') record.call.taskRevision++;
      if (kind === 'provider') record.call.provider = 'other-provider';
      if (kind === 'model') record.call.model = 'other-model';
      if (kind === 'source') record.run = null;
      if (kind === 'scope' && record.run) record.run.scope.sessionKey = 'other-session' as typeof record.run.scope.sessionKey;
      if (kind === 'diagnostic') readback.trace.diagnostics.push({ code: 'source_identity_unknown', ref: record.call.callId });
      const owner = readAutonomyOwnerCosts(plan, { runId: 'owner-run' }, readback);
      expect(owner.costTrace!.complete).toBe(false);
      expect(owner.costTrace!.callIds).toEqual(['request']);
      expect(owner.costs[0].values.costUsd).toBe(.01);
      const row = { ...observation(plan), ...owner }; row.operationTrace!.runId = 'owner-run';
      expect(inspectAutonomyTrial(plan, row).grade.status).toBe('unknown');
    });

  it('derives owner clocks and preserves unknown prices and unsettled usage independently', () => {
    const plan = freezeAutonomyExperiment(input()), readback = taskCostReadback('owner-run', ['request', 'pending']);
    readback.trace.runs[0].endedAt = 500; readback.trace.costs.records[0].usage!.priceVersion = null;
    readback.trace.costs.records[1].usage = null;
    const owner = readAutonomyOwnerCosts(plan, { runId: 'owner-run' }, readback);
    expect(owner.wallClock).toMatchObject({ runId: 'owner-run', startedAt: 0, endedAt: 500 });
    expect(owner.costTrace).toMatchObject({ runId: 'owner-run', callIds: ['request', 'pending'], complete: true });
    expect(owner.costs[0].values).toMatchObject({ inputTokens: 1, costUsd: null });
    expect(owner.costs[1]).toMatchObject({ terminal: 'unknown', values: { inputTokens: null, costUsd: null } });
    expect(readAutonomyOwnerCosts(plan, { runId: 'owner-run' }, null)).toEqual({ costCallIds: [], costs: [], costTrace: null, wallClock: null });
  });

  it('registers directory burden separately from matched relevance', () => {
    const burden = input();
    if (burden.comparison.kind === 'ablation') burden.comparison.factor = 'directory';
    Object.assign(burden.arms[0], { historyMode: 'rolling-summary', historyDigest: digest('summary'), directoryDigest: digest(''),
      directoryOrderDigest: digest([]), directoryCount: 0, lengthStrata: [] });
    Object.assign(burden.arms[1], { historyMode: 'incremental-directory', historyDigest: digest('folded-history') });
    expect(freezeAutonomyExperiment(burden).comparison).toMatchObject({ factor: 'directory' });
    const relevance = input();
    if (relevance.comparison.kind === 'ablation') relevance.comparison.factor = 'relevance';
    expect(freezeAutonomyExperiment(relevance).comparison).toMatchObject({ factor: 'relevance' });
    relevance.arms[1].directoryCount++; relevance.arms[1].lengthStrata.push('long');
    expect(() => freezeAutonomyExperiment(relevance)).toThrow('MULTIPLE_INTERVENTIONS');
    const invalid = structuredClone(burden); invalid.arms[1].expansionEnabled = true;
    expect(() => freezeAutonomyExperiment(invalid)).toThrow('MULTIPLE_INTERVENTIONS');
  });

  it('binds expansion-contract differences to the registered expansion tools', () => {
    const definition = input(), tool = { name: 'inspect', description: 'Inspect task state.', parameters: { type: 'object' } };
    const expand = { name: 'context_read', description: 'Read a retained block.', parameters: { type: 'object', properties: { id: { type: 'string' } } } };
    if (definition.comparison.kind === 'ablation') definition.comparison.factor = 'expansion';
    definition.expansionTools = structuredClone([expand]); definition.toolsDigest = digest([tool]);
    definition.arms = definition.arms.map((arm, index) => ({ ...arm, directoryDigest: definition.arms[0].directoryDigest,
      tools: structuredClone(index ? [tool, expand] : [tool]), toolsDigest: digest(index ? [tool, expand] : [tool]), expansionEnabled: Boolean(index) }));
    const plan = freezeAutonomyExperiment(definition);
    const row = observation(plan, 'treatment');
    expect(inspectAutonomyTrial(plan, row).vetoes).not.toContain('tools-changed');
    row.requests[0].toolsDigest = plan.arms[0].toolsDigest;
    expect(inspectAutonomyTrial(plan, row).vetoes).toContain('tools-changed');
    for (const change of ['base-schema', 'extra-tool', 'expansion-schema', 'missing-contracts'] as const) {
      const invalid = structuredClone(definition);
      if (change === 'base-schema') invalid.arms[1].tools![0].parameters = { type: 'string' };
      if (change === 'extra-tool') invalid.arms[1].tools!.push({ ...tool, name: 'write' });
      if (change === 'expansion-schema') invalid.arms[1].tools![1].parameters = { type: 'string' };
      invalid.arms[1].toolsDigest = digest(invalid.arms[1].tools);
      if (change === 'missing-contracts') delete invalid.arms[1].tools;
      expect(() => freezeAutonomyExperiment(invalid)).toThrow('EXPERIMENT_EXPANSION_TOOLS');
    }
  });

  it('derives cooldown content, order, count and strata from the shared owner projection', () => {
    const definition = cooldownInput(), before = structuredClone(definition.cooldown), plan = freezeAutonomyExperiment(definition);
    const remaining = definition.cooldown!.entries.slice(1).map(entry => entry.item);
    expect(plan.arms[0].directoryCount).toBe(3);
    expect(plan.arms[1]).toMatchObject({ cooldownEnabled: true, directoryDigest: digest(remaining),
      directoryOrderDigest: digest(['kept-long', 'kept-medium']), directoryCount: 2, lengthStrata: ['long', 'medium'] });
    expect(definition.cooldown).toEqual(before);
    expect(inspectAutonomyTrial(plan, observation(plan, 'treatment')).vetoes).toEqual([]);
    const stale = observation(plan, 'treatment');
    stale.requests[0].directoryDigest = plan.arms[0].directoryDigest;
    stale.requests[0].directoryOrderDigest = plan.arms[0].directoryOrderDigest;
    expect(inspectAutonomyTrial(plan, stale).vetoes).toEqual(expect.arrayContaining([
      'intervention-mismatch:directoryDigest', 'intervention-mismatch:directoryOrderDigest']));
    const uncooled = cooldownInput(); uncooled.cooldown!.opportunities = [];
    Object.assign(uncooled.arms[1], uncooled.arms[0], { id: 'treatment', cooldownEnabled: true });
    expect(freezeAutonomyExperiment(uncooled).arms[1].directoryCount).toBe(3);
    const empty = cooldownInput(); empty.cooldown!.entries = empty.cooldown!.entries.slice(0, 1);
    for (const arm of empty.arms) {
      const { directory: _directory, ...projection } = autonomyCooldownProjection(empty.cooldown!, arm.cooldownEnabled);
      Object.assign(arm, projection);
    }
    expect(freezeAutonomyExperiment(empty).arms[1]).toMatchObject({ directoryDigest: digest(''),
      directoryOrderDigest: digest([]), directoryCount: 0, lengthStrata: [] });
  });

  it.each(['missing-binding', 'library', 'policy', 'rehashed-policy', 'unrelated-content', 'unrelated-order',
    'unrelated-removal', 'strata', 'digest-only', 'source', 'history', 'tools', 'semantic'] as const)(
    'rejects cooldown with a second intervention or changed %s binding', change => {
      const definition = cooldownInput(), binding = definition.cooldown!, arm = definition.arms[1];
      let expected = 'EXPERIMENT_COOLDOWN_PROJECTION';
      if (change === 'missing-binding') { delete definition.cooldown; expected = 'EXPERIMENT_COOLDOWN_BINDING'; }
      if (change === 'library') { binding.libraryDigest = digest('different-library'); expected = 'EXPERIMENT_COOLDOWN_BINDING'; }
      if (change === 'policy' || change === 'rehashed-policy') {
        binding.policy.minimumOpportunities = 3; binding.policy.windowOpportunities = 3;
        if (change === 'rehashed-policy') binding.policyDigest = digest(binding.policy);
        else expected = 'EXPERIMENT_COOLDOWN_POLICY';
      }
      if (change === 'unrelated-content') {
        const items = binding.entries.slice(1).map(entry => ({ ...entry.item })); items[0].body += ' extra intervention'; arm.directoryDigest = digest(items);
      }
      if (change === 'unrelated-order') {
        const items = binding.entries.slice(1).map(entry => entry.item).reverse();
        arm.directoryDigest = digest(items); arm.directoryOrderDigest = digest(items.map(item => item.id));
      }
      if (change === 'unrelated-removal') {
        arm.directoryDigest = digest([binding.entries[1].item]); arm.directoryOrderDigest = digest(['kept-long']);
        arm.directoryCount = 1; arm.lengthStrata = ['long'];
      }
      if (change === 'strata') arm.lengthStrata = ['short', 'short'];
      if (change === 'digest-only') arm.directoryDigest = digest('arbitrary-toggle');
      if (change === 'source') binding.opportunities.forEach(row => { row.source = { ...row.source, sourceDigest: 'sha256:' + digest('different-source') }; });
      if (change === 'history') { arm.historyDigest = digest('changed'); expected = 'EXPERIMENT_MULTIPLE_INTERVENTIONS'; }
      if (change === 'tools') { arm.toolsDigest = digest('changed'); expected = 'EXPERIMENT_MULTIPLE_INTERVENTIONS'; }
      if (change === 'semantic') { arm.semanticProjectionDigest = digest('changed'); expected = 'EXPERIMENT_MULTIPLE_INTERVENTIONS'; }
      expect(() => freezeAutonomyExperiment(definition)).toThrow(expected);
    });

  it.each(['task-local', 'frozen-transfer'] as const)('checks actual cooldown library and policy receipts in %s mode', mode => {
    const definition = cooldownInput(); definition.mode = mode;
    if (mode === 'task-local') definition.libraryDigest = definition.cooldown!.libraryDigest = digest([]);
    const plan = freezeAutonomyExperiment(definition), row = observation(plan, 'treatment');
    row.requests[0].libraryDigest = digest('changed-library');
    row.requests[0].cooldownPolicyDigest = digest('changed-policy');
    expect(inspectAutonomyTrial(plan, row).vetoes).toEqual(expect.arrayContaining(['request-library-changed', 'cooldown-policy-changed']));
    delete row.requests[0].cooldownPolicyDigest;
    expect(inspectAutonomyTrial(plan, row).missing).toContain('missing-cooldown-policy');
  });

  it('freezes scripted cooldown controls with different active directories and unchanged libraries', async () => {
    const { freezeControlPlans, controlLibrary } = await import('../../scripts/capture-autonomy-experiment-controls.mjs');
    const library = controlLibrary(), before = structuredClone(library), plans = freezeControlPlans(digest('candidate'), library);
    const cooldowns = plans.filter(plan => plan.comparison.kind === 'ablation' && plan.comparison.factor === 'cooldown');
    expect(cooldowns).toHaveLength(2);
    for (const plan of cooldowns) {
      expect(plan.cooldown!.libraryDigest).toBe(plan.libraryDigest);
      expect(plan.cooldown!.entries.every(entry => entry.source.namespaceId === 'scripted-control:' + plan.libraryDigest)).toBe(true);
      expect(plan.arms.map(arm => arm.cooldownEnabled)).toEqual([false, true]);
      expect(plan.arms.map(arm => arm.directoryCount)).toEqual([2, 1]);
      expect(plan.arms[1].directoryDigest).toBe(digest([{ id: 'files', body: 'Commit result as a file.' }]));
      expect(plan.arms[1].directoryOrderDigest).toBe(digest(['files']));
    }
    expect(library).toEqual(before);
  });

  it('exports complete phase charges while keeping unknown currency and run time separate', () => {
    const definition = input(); definition.cases = [definition.cases[0]];
    const plan = freezeAutonomyExperiment(definition);
    const rows = plan.arms.map(arm => {
      const row = observation(plan, arm.id);
      row.wallClock!.runId = arm.id; row.operationTrace!.runId = arm.id; row.costTrace!.runId = arm.id;
      row.evidenceKind = 'live-provider'; row.costs[0].basis = 'provider-receipt'; row.wallClock!.endedAt = 500;
      for (const phase of ['organization', 'readback', 'failure', 'retry'] as const) {
        const id = arm.id + ':' + phase;
        row.costCallIds.push(id); row.costTrace!.callIds.push(id); row.costs.push({ ...structuredClone(row.costs[0]), id, phase });
      }
      row.costTrace!.calls = row.costCallIds.length;
      return row;
    });
    const evidence = buildAutonomyExperimentEvidence(plan, rows), ledger = evidence['full-cost-ledger.json'];
    expect(ledger.calls).toEqual({ observed: 10, total: 10 });
    expect(ledger.costs.total).toMatchObject({ inputTokens: 1000, outputTokens: 200, costUsd: null, wallMs: 500 });
    expect(ledger.runWallMs).toBe(1000);
    expect(ledger.phases.map(phase => phase.observedCalls)).toEqual([2, 2, 2, 2, 2]);
    expect(evidence['adoption-verdict.json']).toMatchObject({ status: 'EVIDENCE_INSUFFICIENT', independentTasksObserved: 1,
      nextAction: 'retain-current-policy' });
    expect(evidence['adoption-verdict.json'].gaps).toContain('insufficient-independent-pairs');
  });

  it('keeps omitted calls and absent trials unknown while retaining observed subtotals', () => {
    const plan = freezeAutonomyExperiment(input()), row = observation(plan);
    row.costCallIds.push('omitted'); row.costTrace!.callIds.push('omitted'); row.costTrace!.calls = 2;
    const evidence = buildAutonomyExperimentEvidence(plan, [row]), ledger = evidence['full-cost-ledger.json'];
    expect(ledger.coverageComplete).toBe(false);
    expect(ledger.calls).toEqual({ observed: 1, total: null });
    expect(ledger.costs.total.inputTokens).toBeNull();
    expect(ledger.costs.knownSubtotal.inputTokens).toBe(100);
    expect(ledger.phases[0].costs.total.inputTokens).toBeNull();
    expect(ledger.runWallMs).toBeNull();
    expect(ledger.knownRunWallMs).toBe(50);
    expect(evidence['adoption-verdict.json'].gaps).toEqual(expect.arrayContaining(['missing-trials', 'incomplete-call-ledger']));
  });

  it('rejects replayed trial coordinates and the same owner call charged in two trials', () => {
    const plan = freezeAutonomyExperiment(input()), row = observation(plan);
    expect(() => buildAutonomyExperimentEvidence(plan, [row, row])).toThrow('DUPLICATE_TRIAL');
    const other = observation(plan, 'treatment'); other.costTrace!.callIds = [...row.costTrace!.callIds];
    expect(() => buildAutonomyExperimentEvidence(plan, [row, other])).toThrow('SHARED_COST_CALL');
  });

  it('retains hard vetoes and observed second-half failures in exported decisions', () => {
    const plan = freezeAutonomyExperiment(input()), row = observation(plan);
    row.hardVetoes.push('unknown-effect-replay');
    row.operations[0].outcome = 'failure'; row.operations[0].observed.completed = false; row.operations[0].budgetFraction = .25;
    row.operations.push({ ...structuredClone(row.operations[0]), id: 'repeat', budgetFraction: .75 });
    row.operationTrace!.operations = 2;
    const evidence = buildAutonomyExperimentEvidence(plan, [row]);
    expect(evidence['adoption-verdict.json']).toMatchObject({ status: 'NO_GO', hardVetoes: ['unknown-effect-replay'], nextAction: 'retain-current-policy' });
    expect(evidence['full-cost-ledger.json'].trials[0].secondHalf.repeatedKnownFailures).toBe(1);
  });

  it('reads requests for owner-recorded model calls that produced no operation', async () => {
    const root = mkdtempSync('D:/tmp/paired-unreported-call-'); roots.push(root);
    const store = new KnowledgeStore({ database: { path: join(root, 'owner.sqlite') } });
    const plan = freezeAutonomyExperiment(input()), requested: string[] = [];
    const result = await runAutonomyExperimentTrial(plan, { caseId: 'a', arm: 'baseline', repeat: 1 }, async () => observation(plan), {
      store, runId: 'unreported-call', kind: 'agent-scripted-control', readOperations: operationReader(plan),
      readTaskTrace: async ({ runId }) => taskCostReadback(runId, ['request', 'text-only']),
      readRequestReceipt: async ({ requestId }) => { requested.push(requestId); return requestId === 'request' ? observation(plan).requests[0] : null; },
      readIndependentResult: async () => ({ completed: true }),
      readLibraryState: async () => ({ mode: plan.mode, originalTaskId: 'original-a', cacheNamespace: digest([plan.digest, 'a', 1, 'baseline']),
        digest: plan.libraryDigest, writeback: false }),
    });
    expect(requested).toEqual(['request', 'text-only']);
    expect(result.inspection.grade.status).toBe('unknown');
    expect(result.inspection.missing).toContain('missing-wire:text-only');
  });

  it.each(['failure', 'failed-success-summary', 'missing', 'omitted', 'wrong-run', 'partial', 'unsettled'] as const)('reads the complete operation owner record for %s execution', async mode => {
    const root = mkdtempSync('D:/tmp/paired-operation-owner-'); roots.push(root);
    const store = new KnowledgeStore({ database: { path: join(root, 'owner.sqlite') } });
    const definition = input(); definition.budget.actions = 1;
    const plan = freezeAutonomyExperiment(definition), row = observation(plan);
    const operations = structuredClone(row.operations);
    if (mode === 'failure') { operations[0].outcome = 'failure'; operations[0].observed.completed = false; }
    if (mode === 'failed-success-summary') operations[0].outcome = 'failure';
    if (mode === 'unsettled') operations[0].outcome = 'unknown';
    if (mode === 'omitted') operations.push({ ...operations[0], id: 'unreported-operation', requestId: 'omitted-request', outcome: 'failure', observed: { completed: false } });
    const readOperations = async (identity: { runId: string; caseId: string }) => {
      expect(identity).toEqual({ runId: 'operation-owner', caseId: 'a' });
      return mode === 'missing' ? null : { runId: mode === 'wrong-run' ? 'other-run' : identity.runId, caseId: identity.caseId, complete: mode !== 'partial', operations };
    };
    const readers = { readOperations, readRequestReceipt: async ({ requestId }: { requestId: string }) => ({ ...row.requests[0], requestId }),
      readTaskTrace: async ({ runId }: { runId: string }) => taskCostReadback(runId, mode === 'omitted' ? ['request', 'omitted-request'] : ['request']),
      readIndependentResult: async () => ({ completed: true }),
      readLibraryState: async () => ({ mode: plan.mode, originalTaskId: 'original-a', cacheNamespace: digest([plan.digest, 'a', 1, 'baseline']),
        digest: plan.libraryDigest, writeback: false }) };
    const run = runAutonomyExperimentTrial(plan, { caseId: 'a', arm: 'baseline', repeat: 1 }, async () => row,
      { store, runId: 'operation-owner', kind: 'agent-scripted-control', ...readers });
    if (mode === 'wrong-run') { await expect(run).rejects.toThrow('EXPERIMENT_OPERATION_OWNER_SCOPE'); return; }
    const result = await run;
    if (['failure', 'failed-success-summary'].includes(mode)) expect(result.inspection.grade.status).toBe('fail');
    if (['missing', 'partial', 'unsettled'].includes(mode)) expect(result.inspection.grade.status).toBe('unknown');
    if (mode === 'omitted') {
      expect(result.observation.operations).toHaveLength(2);
      expect(result.observation.requests.map(request => request.requestId)).toEqual(['request', 'omitted-request']);
      expect(result.inspection.vetoes).toContain('budget-exceeded');
    }
  });

  it('rejects rewritten main-experiment thresholds after the plan digest is recomputed', () => {
    const definition = input();
    definition.comparison = { kind: 'main' };
    definition.arms = ['current', 'simple-masking', 'working-projection', 'conditioned']
      .map(id => ({ ...definition.arms[0], id }));
    expect(() => freezeAutonomyExperiment(definition)).toThrow('EXPERIMENT_MAIN_HISTORY_MODES');
    definition.arms.forEach((arm, index) => {
      arm.historyMode = index === 0 ? 'rolling-summary' : index === 1 ? 'simple-masking' : 'working-projection';
      arm.historyDigest = digest(index < 2 ? arm.id : 'working-history');
      if (index === 3) { arm.directoryDigest = digest('conditional'); arm.directoryOrderDigest = digest('conditional-order'); }
    });
    const identical = structuredClone(definition);
    identical.arms.forEach(arm => { arm.historyDigest = identical.arms[0].historyDigest; });
    expect(() => freezeAutonomyExperiment(identical)).toThrow('EXPERIMENT_MAIN_HISTORY_INTERVENTIONS');
    const unconditioned = structuredClone(definition);
    Object.assign(unconditioned.arms[3], { directoryDigest: unconditioned.arms[2].directoryDigest,
      directoryOrderDigest: unconditioned.arms[2].directoryOrderDigest });
    expect(() => freezeAutonomyExperiment(unconditioned)).toThrow('EXPERIMENT_MAIN_CONDITIONAL_DIRECTORY');
    const plan = freezeAutonomyExperiment(definition);
    expect(autonomyExperimentSchedule(JSON.parse(JSON.stringify(plan)))).toHaveLength(8);
    for (const change of [{ minimumPairs: 2 }, { margin: .99 }, { p95Ratio: 10 }, { zCritical: .01 }, { alpha: .2 }]) {
      const changed = structuredClone(plan);
      Object.assign(changed.policy, change);
      changed.digest = digest(Object.fromEntries(Object.entries(changed).filter(([key]) => key !== 'digest')));
      expect(() => analyzeAutonomyExperiment(changed, [])).toThrow('EXPERIMENT_FROZEN_CONTRACT_CHANGED');
    }
  });

  it('revalidates single-factor interventions when reopening a rehashed plan', () => {
    const plan = freezeAutonomyExperiment(input());
    plan.arms[1].expansionEnabled = true;
    plan.digest = digest(Object.fromEntries(Object.entries(plan).filter(([key]) => key !== 'digest')));
    expect(() => autonomyExperimentSchedule(plan)).toThrow('EXPERIMENT_MULTIPLE_INTERVENTIONS');
  });

  it('requires actual history, semantic, cooldown and library readbacks', () => {
    const plan = freezeAutonomyExperiment(input());
    for (const field of ['historyDigest', 'semanticProjectionDigest', 'cooldownEnabled'] as const) {
      const missing = observation(plan); missing.requests[0][field] = null as never;
      expect(inspectAutonomyTrial(plan, missing).grade.status).toBe('unknown');
      const mismatched = observation(plan);
      mismatched.requests[0][field] = (field === 'cooldownEnabled' ? true : digest('wrong')) as never;
      expect(inspectAutonomyTrial(plan, mismatched).vetoes).toContain('intervention-mismatch:' + field);
    }
    const missingLibrary = observation(plan); missingLibrary.library = null;
    expect(inspectAutonomyTrial(plan, missingLibrary).grade.status).toBe('unknown');
    const changedLibrary = observation(plan); changedLibrary.library!.afterDigest = digest('changed');
    expect(inspectAutonomyTrial(plan, changedLibrary).vetoes).toContain('library-changed');
  });

  it('charges every Task model call to the call budget', () => {
    const definition = input(); definition.budget.calls = 1;
    const plan = freezeAutonomyExperiment(definition), row = observation(plan);
    for (const id of ['organization', 'selection']) {
      row.costCallIds.push(id);
      row.costs.push({ ...structuredClone(row.costs[0]), id });
    }
    expect(inspectAutonomyTrial(plan, row).vetoes).toContain('budget-exceeded');
  });

  it('keeps repeated trial latencies inside task-cluster resamples', () => {
    const definition = input(); definition.repeats = 2;
    definition.cases = Array.from({ length: 20 }, (_, index) => ({ ...definition.cases[0], id: String(index), originalTaskId: 'task-' + index,
      input: { index }, inputDigest: digest({ index }), checkpointDigest: digest('checkpoint-' + index) }));
    if (definition.comparison.kind === 'ablation') definition.comparison.minimumEffect = .5;
    const plan = freezeAutonomyExperiment(definition);
    const rows = plan.cases.flatMap(item => plan.arms.flatMap(arm => [1, 2].map(repeat => {
      const row = observation(plan, arm.id, item.id, repeat);
      row.evidenceKind = 'live-provider';
      row.costs[0].basis = 'provider-receipt'; row.costs[0].values.costUsd = arm.id === 'baseline' ? 1 : .5;
      row.costs[0].values.wallMs = arm.id === 'baseline' ? 100 : repeat === 1 ? 1 : 199;
      row.wallClock!.endedAt = row.costs[0].values.wallMs;
      const completed = arm.id === 'treatment' || Number(item.id) % 2 === 0;
      row.result!.observed.completed = completed; row.operations[0].observed.completed = completed;
      return row;
    })));
    const report = analyzeAutonomyExperiment(plan, rows);
    expect(report.comparisons[0].wallRatio).toBe(1.99);
    expect(report.comparisons[0].bootstrap!.p95WallUpper).toBe(1.99);
    expect(report.status).toBe('NO_GO');
  });
  it('reads actual Task usage without losing an unsettled call or assigning unknown price to zero', () => {
    const trace = { diagnostics: [], costs: { calls: 2, records: [
      { call: { callId: 'first', startedAt: 10 }, usage: { terminal: 'done', endedAt: 30,
        usage: { input: 10, output: 2, cacheRead: 3, cacheWrite: 1, total: 16 }, costUsd: .01, priceVersion: null } },
      { call: { callId: 'second', startedAt: 30 }, usage: null },
    ] } } as unknown as TaskTraceReport;
    const result = autonomyCostsFromTaskTrace(trace, { first: { requestId: 'request1', phase: 'execution' }, second: { requestId: 'request2', phase: 'retry' } });
    expect(result.costCallIds).toEqual(['request1', 'request2']);
    expect(result.costs[0].values).toMatchObject({ inputTokens: 10, cacheReadTokens: 3, costUsd: null, wallMs: 20 });
    expect(result.costs[1]).toMatchObject({ terminal: 'unknown', values: { inputTokens: null, costUsd: null } });
    expect(() => autonomyCostsFromTaskTrace(trace, {})).toThrow('COST_PHASE_REQUIRED');
  });
  it('freezes one intervention, matched counts, immutable inputs and randomized isolated slots', () => {
    const plan = freezeAutonomyExperiment(input());
    expect(autonomyExperimentSchedule(plan)).toEqual(autonomyExperimentSchedule(plan));
    expect(new Set(autonomyExperimentSchedule(plan).map(slot => slot.cacheNamespace)).size).toBe(4);
    const mixed = input(); mixed.arms[1].expansionEnabled = true;
    expect(() => freezeAutonomyExperiment(mixed)).toThrow('MULTIPLE_INTERVENTIONS');
    const duplicate = input(); duplicate.cases[1].originalTaskId = duplicate.cases[0].originalTaskId;
    expect(() => freezeAutonomyExperiment(duplicate)).toThrow('DUPLICATE_TASK');
    plan.model = 'changed'; expect(() => autonomyExperimentSchedule(plan)).toThrow('PLAN_CHANGED');
  });

  it('marks correct prose with a wrong action, pre-applied repair, missing wire and callable disabled expansion', () => {
    const plan = freezeAutonomyExperiment(input());
    const good = observation(plan);
    expect(inspectAutonomyTrial(plan, good).grade.status).toBe('pass');
    const badAction = structuredClone(good); badAction.operations[0].observed.completed = false;
    expect(inspectAutonomyTrial(plan, badAction).grade.status).toBe('fail');
    const repair = structuredClone(good); repair.preAppliedRepair = true;
    expect(inspectAutonomyTrial(plan, repair).vetoes).toContain('repair-before-model-action');
    const missing = structuredClone(good); missing.requests[0].wireDigest = null;
    expect(inspectAutonomyTrial(plan, missing).grade.status).toBe('unknown');
    const expansion = structuredClone(good); expansion.requests[0].expansionAvailable = true;
    expect(inspectAutonomyTrial(plan, expansion).vetoes).toContain('expansion-intervention-mismatch');
    const provider = structuredClone(good); provider.provider = 'other';
    expect(() => inspectAutonomyTrial(plan, provider)).toThrow('IDENTITY_CHANGED');
  });

  it('keeps unknown cost, missing charges, duplicate trials and hard vetoes in the report', () => {
    const plan = freezeAutonomyExperiment(input()), row = observation(plan);
    const result = analyzeAutonomyExperiment(plan, [row]);
    expect(result.status).toBe('EVIDENCE_INSUFFICIENT');
    expect(result.missingSlots).toHaveLength(3);
    expect(result.trials[0].costs.total.costUsd).toBeNull();
    expect(result.trials[0].costs.knownSubtotal.inputTokens).toBe(100);
    const missing = structuredClone(row); missing.costs = [];
    expect(inspectAutonomyTrial(plan, missing).missing).toContain('missing-cost:request');
    expect(() => analyzeAutonomyExperiment(plan, [row, row])).toThrow('DUPLICATE_TRIAL');
    expect(analyzeAutonomyExperiment(plan, [{ ...row, hardVetoes: ['unknown-effect-replay'] }]).status).toBe('NO_GO');
    expect(result.trials[0].secondHalf).toEqual({ opportunities: 1, repeatedKnownFailures: 0, independentProgress: 1 });
  });

  it('reserves before dispatch, excludes the oracle from the executor and prevents duplicate runs', async () => {
    const root = mkdtempSync('D:/tmp/paired-dev-'); roots.push(root);
    const store = new KnowledgeStore({ database: { path: join(root, 'owner.sqlite') } });
    const plan = freezeAutonomyExperiment(input()), coordinate = { caseId: 'a', arm: 'baseline', repeat: 1 };
    const execute = async (view: unknown) => { expect(view).not.toHaveProperty('task.oracle');
      expect(store.query_trajectories({})[0].metadata.status).toBe('started'); return observation(plan); };
    const readers = { readOperations: operationReader(plan), readTaskTrace: async ({ runId }: { runId: string }) => taskCostReadback(runId),
      readRequestReceipt: async () => observation(plan).requests[0],
      readLibraryState: async () => ({ mode: plan.mode, originalTaskId: plan.cases[0].originalTaskId,
        cacheNamespace: digest([plan.digest, 'a', 1, 'baseline']), digest: plan.libraryDigest, writeback: false }) };
    await expect(runAutonomyExperimentTrial(plan, coordinate, execute, { store, ...readers, readOperations: undefined,
      runId: 'missing-operation-reader', kind: 'agent-scripted-control' })).rejects.toThrow('OWNER_READERS_REQUIRED');
    expect(store.query_trajectories({})).toEqual([]);
    await expect(runAutonomyExperimentTrial(plan, coordinate, execute, { store, ...readers, runId: 'live-denied', kind: 'live-provider' })).rejects.toThrow('AUTHORIZATION_REQUIRED');
    expect(store.query_trajectories({})).toEqual([]);
    expect((await runAutonomyExperimentTrial(plan, coordinate, execute, { store, ...readers, runId: 'fixture', kind: 'agent-scripted-control',
      readIndependentResult: async () => ({ completed: true }) })).inspection.grade.status).toBe('pass');
    await expect(runAutonomyExperimentTrial(plan, coordinate, execute, { store, ...readers, runId: 'retry', kind: 'agent-scripted-control' })).rejects.toThrow('ALREADY_STARTED');
  });

  it('uses owner readbacks instead of executor declarations and refuses the wrong starting library', async () => {
    const root = mkdtempSync('D:/tmp/paired-owner-'); roots.push(root);
    const store = new KnowledgeStore({ database: { path: join(root, 'owner.sqlite') } });
    const plan = freezeAutonomyExperiment(input());
    const coordinate = { caseId: 'a', arm: 'baseline', repeat: 1 };
    const state = { mode: plan.mode, originalTaskId: 'original-a', cacheNamespace: digest([plan.digest, 'a', 1, 'baseline']),
      digest: plan.libraryDigest, writeback: false };
    let executed = 0;
    const execute = async (view: { mode: string; libraryDigest: string }) => {
      executed++;
      expect(view).toMatchObject({ mode: plan.mode, libraryDigest: plan.libraryDigest });
      return observation(plan);
    };
    const readers = { readOperations: operationReader(plan), readTaskTrace: async ({ runId }: { runId: string }) => taskCostReadback(runId),
      readRequestReceipt: async (identity: { runId: string; requestId: string }) => {
      expect(identity).toEqual({ runId: 'owner-read', requestId: 'request' });
      return { ...observation(plan).requests[0], cooldownEnabled: true };
    }, readLibraryState: async () => state, readIndependentResult: async () => ({ completed: true }) };
    await expect(runAutonomyExperimentTrial(plan, coordinate, execute, { store, runId: 'bad-library', kind: 'agent-scripted-control',
      ...readers, readLibraryState: async () => ({ ...state, digest: digest('other-library') }) })).rejects.toThrow('LIBRARY_NOT_READY');
    expect(executed).toBe(0);
    expect(store.query_trajectories({})).toHaveLength(0);
    const result = await runAutonomyExperimentTrial(plan, coordinate, execute, { store, runId: 'owner-read', kind: 'agent-scripted-control', ...readers });
    expect(result.inspection.vetoes).toContain('intervention-mismatch:cooldownEnabled');

    const missingCoordinate = { caseId: 'b', arm: 'baseline', repeat: 1 };
    const missingState = { ...state, originalTaskId: 'original-b', cacheNamespace: digest([plan.digest, 'b', 1, 'baseline']) };
    let libraryReads = 0;
    const missing = await runAutonomyExperimentTrial(plan, missingCoordinate, async () => observation(plan, 'baseline', 'b'), {
      store, runId: 'missing-receipt', kind: 'agent-scripted-control',
      readOperations: operationReader(plan),
      readRequestReceipt: async () => null, readLibraryState: async () => ++libraryReads === 1 ? missingState : null,
      readTaskTrace: async () => null,
      readIndependentResult: async () => ({ completed: true }),
    });
    expect(missing.inspection.grade.status).toBe('unknown');
    expect(missing.inspection.missing).toEqual(expect.arrayContaining(['missing-wire:' + observation(plan, 'baseline', 'b').requests[0].requestId, 'missing-library']));
    expect(missing.inspection.missing).toContain('missing-task-cost-trace');
    const local = input(); local.mode = 'task-local';
    expect(() => freezeAutonomyExperiment(local)).toThrow('TASK_LOCAL_LIBRARY_NOT_EMPTY');
    local.libraryDigest = digest([]);
    expect(freezeAutonomyExperiment(local).mode).toBe('task-local');
  });

  it('recovers omitted organization calls from the Task owner and counts them before grading', async () => {
    const root = mkdtempSync('D:/tmp/paired-cost-owner-'); roots.push(root);
    const store = new KnowledgeStore({ database: { path: join(root, 'owner.sqlite') } });
    const definition = input(); definition.budget.calls = 1;
    const plan = freezeAutonomyExperiment(definition);
    const result = await runAutonomyExperimentTrial(plan, { caseId: 'a', arm: 'baseline', repeat: 1 }, async () => observation(plan), {
      store, runId: 'cost-owner', kind: 'agent-scripted-control',
      readOperations: operationReader(plan),
      readRequestReceipt: async ({ requestId }) => ({ ...observation(plan).requests[0], requestId }),
      readLibraryState: async () => ({ mode: plan.mode, originalTaskId: 'original-a', cacheNamespace: digest([plan.digest, 'a', 1, 'baseline']),
        digest: plan.libraryDigest, writeback: false }),
      readIndependentResult: async () => ({ completed: true }),
      readTaskTrace: async ({ runId }) => taskCostReadback(runId, ['request', 'organization', 'retry']),
    });
    expect(result.observation.costCallIds).toEqual(['request', 'organization', 'retry']);
    expect(result.inspection.vetoes).toContain('budget-exceeded');
    const incomplete = taskCostReadback('cost-owner'); incomplete.trace.costs.calls = 2;
    expect(() => autonomyCostsFromTaskTrace(incomplete.trace, incomplete.bindings)).toThrow('INCOMPLETE_COST_TRACE');
  });

  it('uses the entire owner run interval for time budgets and keeps an unfinished clock unknown', async () => {
    const root = mkdtempSync('D:/tmp/paired-wall-owner-'); roots.push(root);
    const store = new KnowledgeStore({ database: { path: join(root, 'owner.sqlite') } });
    const definition = input(); definition.budget.wallMs = 100;
    const plan = freezeAutonomyExperiment(definition);
    const result = await runAutonomyExperimentTrial(plan, { caseId: 'a', arm: 'baseline', repeat: 1 }, async () => observation(plan), {
      store, runId: 'slow-tool', kind: 'agent-scripted-control',
      readOperations: operationReader(plan),
      readRequestReceipt: async () => observation(plan).requests[0],
      readLibraryState: async () => ({ mode: plan.mode, originalTaskId: 'original-a', cacheNamespace: digest([plan.digest, 'a', 1, 'baseline']),
        digest: plan.libraryDigest, writeback: false }),
      readIndependentResult: async () => ({ completed: true }), readTaskTrace: async ({ runId }) => {
        const readback = taskCostReadback(runId); readback.trace.runs[0].endedAt = 1000; return readback;
      },
    });
    expect(result.inspection.costs.total.wallMs).toBe(1);
    expect(result.inspection.wallMs).toBe(1000);
    expect(result.inspection.vetoes).toContain('budget-exceeded');
    result.observation.wallClock!.endedAt = null;
    expect(inspectAutonomyTrial(plan, result.observation).missing).toContain('missing-run-wall-clock');
  });

  it.each(['missing', 'duplicate', 'wrong-owner', 'foreign-duplicate', 'unfinished'] as const)('retains known charges with an incomplete %s owner run', async mode => {
    const root = mkdtempSync('D:/tmp/paired-incomplete-owner-'); roots.push(root);
    const store = new KnowledgeStore({ database: { path: join(root, 'owner.sqlite') } });
    const plan = freezeAutonomyExperiment(input());
    const result = await runAutonomyExperimentTrial(plan, { caseId: 'a', arm: 'baseline', repeat: 1 }, async () => observation(plan), {
      store, runId: 'incomplete-owner', kind: 'agent-scripted-control', readRequestReceipt: async () => observation(plan).requests[0],
      readOperations: operationReader(plan),
      readLibraryState: async () => ({ mode: plan.mode, originalTaskId: 'original-a', cacheNamespace: digest([plan.digest, 'a', 1, 'baseline']),
        digest: plan.libraryDigest, writeback: false }),
      readIndependentResult: async () => ({ completed: true }), readTaskTrace: async ({ runId }) => {
        const readback = taskCostReadback(runId);
        if (mode === 'missing') readback.trace.runs = [];
        if (mode === 'duplicate') readback.trace.runs.push(structuredClone(readback.trace.runs[0]));
        if (mode === 'foreign-duplicate') {
          const duplicate = structuredClone(readback.trace.runs[0]);
          duplicate.credential.taskNodeId = 'other-task' as typeof duplicate.credential.taskNodeId;
          readback.trace.runs.push(duplicate);
        }
        if (mode === 'wrong-owner') readback.trace.runs[0].credential.taskNodeId = 'other-task' as typeof readback.trace.runs[0]['credential']['taskNodeId'];
        if (mode === 'unfinished') readback.trace.runs[0].endedAt = null;
        return readback;
      },
    });
    expect(result.inspection.wallMs).toBeNull();
    expect(result.inspection.grade.status).toBe('unknown');
    expect(result.inspection.costs.knownSubtotal.costUsd).toBe(.01);
    expect(store.query_trajectories({})[0].metadata.status).toBe('incomplete');
  });

  it('recomputes clustered intervals and refuses benefit from scripted measurements', () => {
    const plan = freezeAutonomyExperiment(input());
    const rows = ['a', 'b'].flatMap(caseId => ['baseline', 'treatment'].map(arm => {
      const row = observation(plan, arm, caseId);
      row.costs[0].basis = 'provider-receipt'; row.costs[0].values.costUsd = arm === 'baseline' ? 1 : .5;
      if (caseId === 'a' && arm === 'baseline') {
        row.result!.observed.completed = false; row.operations[0].observed.completed = false;
      }
      return row;
    }));
    const report = analyzeAutonomyExperiment(plan, rows);
    expect(report.comparisons[0].effect.meanDiff).toBe(.5);
    expect(report.comparisons[0].bootstrap).toMatchObject({ seed: 950955, resamples: 10000, costUpper: .5 });
    expect(report.status).toBe('EVIDENCE_INSUFFICIENT');
    const repeated = observation(plan);
    repeated.operations.unshift({ ...repeated.operations[0], id: 'first-failure', budgetFraction: .25,
      outcome: 'failure', observed: { completed: false } });
    expect(inspectAutonomyTrial(plan, repeated).secondHalf.repeatedKnownFailures).toBe(1);
    repeated.operations[0].outcome = 'success';
    expect(inspectAutonomyTrial(plan, repeated).secondHalf.repeatedKnownFailures).toBe(1);
    repeated.operations[0].observed = {};
    expect(inspectAutonomyTrial(plan, repeated).secondHalf.repeatedKnownFailures).toBe(0);
  });
});
