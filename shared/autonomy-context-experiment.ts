import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { gradeAutonomyContinuation, sumAutonomyContinuationCosts,
  CONTINUATION_COST_FIELDS, CONTINUATION_COST_PHASES,
  type ContinuationCostEvent, type ContinuationObservation } from './long-session-paired-evaluation';
import { pairedEffect } from '../scripts/lib/paired-ablation.mjs';
import frozen from '../harness/specs/fixtures/autonomy-context-system/baseline/v1/frozen-evaluation-policy.json';
import type { KnowledgeStore } from '../openclaw_runtime/src/knowledge/sekb/knowledge-store';
import type { TaskTraceReport } from './task-system/trace';
import { projectExperienceCooldown, type ExperienceCooldownPolicy, type ExperienceOpportunity } from '../openclaw_runtime/src/knowledge/sekb/experience-cooldown';
import { isSourceRefV2, type SourceRefV2 } from '../openclaw_runtime/src/runtime-core/knowledge-owner-read';

const stable = (value: unknown): unknown => Array.isArray(value) ? value.map(stable) : value && typeof value === 'object'
  ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, stable(item)])) : value;
export const autonomyExperimentDigest = (value: unknown): string => createHash('sha256').update(JSON.stringify(stable(value))).digest('hex');
const hash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const name = (value: unknown): value is string => typeof value === 'string' && Boolean(value.trim());
export type AutonomyTaskCostReadback = {
  trace: TaskTraceReport;
  bindings: Readonly<Record<string, { requestId: string; phase: ContinuationCostEvent['phase'] }>>;
  preparationRunId?: string;
};

/** Consume every call from the Task owner, including failed and unsettled calls. */
export function autonomyCostsFromTaskTrace(trace: TaskTraceReport,
  bindings: AutonomyTaskCostReadback['bindings']) {
  assert(trace.costs.calls === trace.costs.records.length, 'EXPERIMENT_INCOMPLETE_COST_TRACE');
  const costs = trace.costs.records.map(({ call, usage }): ContinuationCostEvent => {
    const binding = bindings[call.callId];
    assert(binding, 'EXPERIMENT_COST_PHASE_REQUIRED');
    const settled = usage && (usage.terminal === 'done' || usage.terminal === 'error' || usage.terminal === 'aborted');
    const measured = usage?.usage;
    return { id: binding.requestId, phase: binding.phase,
      basis: measured ? 'provider-receipt' : 'unmeasured', terminal: !settled ? 'unknown' : usage.terminal === 'done' ? 'done' : 'error',
      values: { inputTokens: measured?.input ?? null, outputTokens: measured?.output ?? null,
        cacheReadTokens: measured?.cacheRead ?? null, cacheWriteTokens: measured?.cacheWrite ?? null,
        costUsd: usage?.priceVersion ? usage.costUsd : null,
        wallMs: settled && usage.endedAt >= call.startedAt ? usage.endedAt - call.startedAt : null } };
  });
  for (const callId of Object.keys(bindings)) assert(trace.costs.records.some(record => record.call.callId === callId), 'EXPERIMENT_ORPHAN_COST_BINDING');
  assert(new Set(costs.map(cost => cost.id)).size === costs.length, 'EXPERIMENT_COST_CALL_REPLAY');
  return { costs, costCallIds: costs.map(cost => cost.id),
    diagnostics: trace.diagnostics.filter(item => item.code.startsWith('cost_') || item.code === 'phase_unknown' || item.code === 'source_identity_unknown') };
}
export type AutonomyExperimentTool = { name: string; description: string; parameters: unknown };
export type AutonomyExperimentCooldown = {
  libraryDigest: string; policy: ExperienceCooldownPolicy; policyDigest: string;
  entries: Array<{ item: { id: string; body: string }; lengthStratum: 'short' | 'medium' | 'long';
    source: SourceRefV2; procedural: boolean; currentApplicable: boolean }>;
  opportunities: ExperienceOpportunity[];
};

/** Both arms filter the same frozen entries using the original owner's cooldown rule. */
export function autonomyCooldownProjection(binding: AutonomyExperimentCooldown, enabled: boolean) {
  assert(hash(binding.libraryDigest) && binding.policy.enabled === true &&
    autonomyExperimentDigest(binding.policy) === binding.policyDigest &&
    Number.isSafeInteger(binding.policy.minimumOpportunities) && binding.policy.minimumOpportunities > 0 &&
    Number.isSafeInteger(binding.policy.windowOpportunities) && binding.policy.windowOpportunities >= binding.policy.minimumOpportunities,
    'EXPERIMENT_COOLDOWN_POLICY');
  assert(new Set(binding.entries.map(entry => entry.item.id)).size === binding.entries.length &&
    binding.entries.every(entry => name(entry.item.id) && typeof entry.item.body === 'string' &&
      ['short', 'medium', 'long'].includes(entry.lengthStratum) && isSourceRefV2(entry.source) &&
      entry.source.domain === 'experience' && entry.source.authorityId === 'sekb' && entry.source.subjectId === entry.item.id &&
      typeof entry.procedural === 'boolean' && typeof entry.currentApplicable === 'boolean'), 'EXPERIMENT_COOLDOWN_ENTRIES');
  const entries = binding.entries.filter(entry => projectExperienceCooldown({ ...entry,
    policy: { ...binding.policy, enabled }, opportunities: binding.opportunities }).active);
  const directory = entries.map(entry => entry.item);
  return { directory, directoryDigest: autonomyExperimentDigest(directory.length ? directory : ''),
    directoryOrderDigest: autonomyExperimentDigest(directory.map(item => item.id)), directoryCount: directory.length,
    lengthStrata: entries.map(entry => entry.lengthStratum).sort() };
}
export type AutonomyExperimentArm = {
  id: string;
  historyDigest: string;
  directoryDigest: string;
  directoryOrderDigest: string;
  directoryCount: number;
  lengthStrata: string[];
  expansionEnabled: boolean;
  cooldownEnabled: boolean;
  semanticProjectionDigest: string;
  toolsDigest: string;
  tools?: AutonomyExperimentTool[];
  historyMode?: 'rolling-summary' | 'incremental-directory' | 'simple-masking' | 'working-projection';
};
export type AutonomyExperimentCase = {
  id: string; originalTaskId: string; familyId: string; pressure: string;
  checkpointDigest: string; input: unknown; inputDigest: string;
  oracle: ContinuationObservation; graderDigest: string;
};
export type AutonomyExperimentPlanInput = {
  id: string; candidate: string; actor: string; seed: string;
  mode: 'task-local' | 'frozen-transfer'; libraryDigest: string;
  provider: string; model: string; backend: string; parametersDigest: string;
  initialStateDigest: string; contractDigest: string; permissionDigest: string; toolsDigest: string;
  expansionTools?: AutonomyExperimentTool[];
  cooldown?: AutonomyExperimentCooldown;
  budget: { calls: number; actions: number; tokens: number; wallMs: number; secondHalfFraction: number };
  repeats: number; cases: AutonomyExperimentCase[]; arms: AutonomyExperimentArm[];
  comparison: { kind: 'main' } | { kind: 'ablation'; factor: 'directory' | 'relevance' | 'expansion' | 'cooldown' | 'semantic';
    minimumPairs: number; minimumEffect: number; zCritical: number; alpha: number; targetPower: number; powerZ: number };
};
export type AutonomyExperimentPlan = AutonomyExperimentPlanInput & {
  schema: 'AutonomyExperimentPlan/v1'; policyDigest: string; digest: string;
  policy: { minimumPairs: number; minimumEffect: number; zCritical: number; alpha: number; targetPower: number; powerZ: number; margin: number; p95Ratio: number };
};

export function freezeAutonomyExperiment(input: AutonomyExperimentPlanInput): AutonomyExperimentPlan {
  assert([input.id, input.actor, input.candidate, input.seed, input.provider, input.model, input.backend].every(name), 'EXPERIMENT_IDENTITY_REQUIRED');
  assert([input.libraryDigest, input.parametersDigest, input.initialStateDigest, input.contractDigest, input.permissionDigest, input.toolsDigest].every(hash), 'EXPERIMENT_BINDING_REQUIRED');
  assert(['task-local', 'frozen-transfer'].includes(input.mode), 'EXPERIMENT_MODE_INVALID');
  if (input.mode === 'task-local') assert.equal(input.libraryDigest, autonomyExperimentDigest([]), 'EXPERIMENT_TASK_LOCAL_LIBRARY_NOT_EMPTY');
  assert(Number.isSafeInteger(input.repeats) && input.repeats >= 1 && input.cases.length, 'EXPERIMENT_CASES_REQUIRED');
  for (const field of ['calls', 'actions', 'tokens', 'wallMs'] as const)
    assert(Number.isSafeInteger(input.budget[field]) && input.budget[field] > 0, 'EXPERIMENT_BUDGET_INVALID');
  assert(input.budget.secondHalfFraction > 0 && input.budget.secondHalfFraction < 1, 'EXPERIMENT_CHECKPOINT_INVALID');
  const caseIds = new Set(), tasks = new Set(), inputs = new Set();
  for (const item of input.cases) {
    assert([item.id, item.originalTaskId, item.familyId, item.pressure].every(name) && !caseIds.has(item.id) && !tasks.has(item.originalTaskId), 'EXPERIMENT_DUPLICATE_TASK');
    assert(hash(item.checkpointDigest) && hash(item.graderDigest) && autonomyExperimentDigest(item.input) === item.inputDigest && Object.keys(item.oracle).length, 'EXPERIMENT_CASE_BINDING');
    assert(!inputs.has(item.inputDigest), 'EXPERIMENT_DUPLICATE_SOURCE_INPUT'); inputs.add(item.inputDigest);
    caseIds.add(item.id); tasks.add(item.originalTaskId);
  }
  assert(input.arms.length >= 2 && new Set(input.arms.map(arm => arm.id)).size === input.arms.length, 'EXPERIMENT_ARMS_INVALID');
  const validTools = (tools: AutonomyExperimentTool[]) => Array.isArray(tools) && new Set(tools.map(tool => tool.name)).size === tools.length &&
    tools.every(tool => name(tool.name) && name(tool.description) && tool.parameters !== null && typeof tool.parameters === 'object' && !Array.isArray(tool.parameters));
  for (const arm of input.arms) {
    assert(name(arm.id) && [arm.historyDigest, arm.directoryDigest, arm.directoryOrderDigest, arm.semanticProjectionDigest, arm.toolsDigest].every(hash) &&
    Number.isSafeInteger(arm.directoryCount) && arm.directoryCount >= 0 && arm.lengthStrata.length === arm.directoryCount &&
    typeof arm.expansionEnabled === 'boolean' && typeof arm.cooldownEnabled === 'boolean', 'EXPERIMENT_ARM_BINDING');
    if (arm.tools !== undefined) assert(validTools(arm.tools) && autonomyExperimentDigest(arm.tools) === arm.toolsDigest, 'EXPERIMENT_TOOL_CONTRACT');
  }
  assert.equal(input.arms[0].toolsDigest, input.toolsDigest, 'EXPERIMENT_BASELINE_TOOLS');
  const main = input.comparison.kind === 'main';
  if (main) {
    assert.deepEqual(input.arms.map(arm => arm.id), ['current', 'simple-masking', 'working-projection', 'conditioned'], 'EXPERIMENT_MAIN_ARMS');
    const [current, masking, working, conditioned] = input.arms;
    assert.deepEqual(input.arms.map(arm => arm.historyMode), ['rolling-summary', 'simple-masking', 'working-projection', 'working-projection'],
      'EXPERIMENT_MAIN_HISTORY_MODES');
    assert(new Set([current.historyDigest, masking.historyDigest, working.historyDigest]).size === 3 &&
      working.historyDigest === conditioned.historyDigest, 'EXPERIMENT_MAIN_HISTORY_INTERVENTIONS');
    const withoutHistory = ({ id: _id, historyMode: _mode, historyDigest: _history, ...rest }: AutonomyExperimentArm) => rest;
    assert.deepEqual(withoutHistory(masking), withoutHistory(current), 'EXPERIMENT_MAIN_MASKING_CONFOUNDED');
    assert.deepEqual(withoutHistory(working), withoutHistory(current), 'EXPERIMENT_MAIN_WORKING_CONFOUNDED');
    assert(working.directoryCount > 0 && conditioned.directoryCount === working.directoryCount &&
      isDeepStrictEqual(conditioned.lengthStrata, working.lengthStrata) &&
      conditioned.directoryDigest !== working.directoryDigest && conditioned.directoryOrderDigest !== working.directoryOrderDigest,
      'EXPERIMENT_MAIN_CONDITIONAL_DIRECTORY');
    assert.equal(conditioned.semanticProjectionDigest, working.semanticProjectionDigest, 'EXPERIMENT_MAIN_SEMANTIC_CONFOUNDED');
    if (conditioned.expansionEnabled !== working.expansionEnabled) {
      const expansion = input.expansionTools;
      assert(conditioned.expansionEnabled && !working.expansionEnabled && expansion?.length && validTools(expansion) &&
        working.tools && conditioned.tools, 'EXPERIMENT_MAIN_EXPANSION_TOOLS');
      const names = new Set(expansion.map(tool => tool.name));
      assert(isDeepStrictEqual(conditioned.tools.filter(tool => !names.has(tool.name)), working.tools) &&
        expansion.every(tool => isDeepStrictEqual(conditioned.tools!.find(actual => actual.name === tool.name), tool)) &&
        conditioned.tools.length === working.tools.length + expansion.length, 'EXPERIMENT_MAIN_EXPANSION_TOOLS');
    } else assert.equal(conditioned.toolsDigest, working.toolsDigest, 'EXPERIMENT_MAIN_TOOLS_CONFOUNDED');
  }
  else {
    assert(input.comparison.kind === 'ablation');
    assert.equal(input.arms.length, 2, 'EXPERIMENT_ABLATION_PAIR_REQUIRED');
    const allowed = { directory: ['historyMode', 'historyDigest', 'directoryDigest', 'directoryOrderDigest', 'directoryCount', 'lengthStrata'],
      relevance: ['directoryDigest', 'directoryOrderDigest'], expansion: ['expansionEnabled', 'toolsDigest', 'tools'],
      cooldown: ['cooldownEnabled', 'directoryDigest', 'directoryOrderDigest', 'directoryCount', 'lengthStrata'], semantic: ['semanticProjectionDigest'] }[input.comparison.factor];
    assert(allowed, 'EXPERIMENT_FACTOR_INVALID');
    const [left, right] = input.arms;
    const changed = [...new Set([...Object.keys(left), ...Object.keys(right)])].filter(key => key !== 'id' && !isDeepStrictEqual(left[key as keyof typeof left], right[key as keyof typeof right]));
    assert(changed.length && changed.every(key => allowed.includes(key)), 'EXPERIMENT_MULTIPLE_INTERVENTIONS');
    if (input.comparison.factor === 'cooldown') {
      assert(input.cooldown && input.cooldown.libraryDigest === input.libraryDigest &&
        left.cooldownEnabled !== right.cooldownEnabled, 'EXPERIMENT_COOLDOWN_BINDING');
      for (const arm of input.arms) {
        const { directory: _directory, ...projection } = autonomyCooldownProjection(input.cooldown, arm.cooldownEnabled);
        assert.deepEqual({ directoryDigest: arm.directoryDigest, directoryOrderDigest: arm.directoryOrderDigest,
          directoryCount: arm.directoryCount, lengthStrata: arm.lengthStrata }, projection, 'EXPERIMENT_COOLDOWN_PROJECTION');
      }
    }
    if (input.comparison.factor === 'directory') {
      assert(!left.expansionEnabled && !right.expansionEnabled, 'EXPERIMENT_DIRECTORY_EXPANSION_CONFOUNDED');
      assert(left.historyMode === 'rolling-summary' && right.historyMode === 'incremental-directory' &&
        left.historyDigest !== right.historyDigest && left.directoryCount === 0 && right.directoryCount > 0 &&
        left.directoryDigest === autonomyExperimentDigest('') && left.directoryOrderDigest === autonomyExperimentDigest([]), 'EXPERIMENT_DIRECTORY_REPRESENTATION');
    }
    if (input.comparison.factor === 'expansion') {
      const expansion = input.expansionTools;
      assert(expansion && expansion.length && validTools(expansion) && left.tools && right.tools &&
        left.expansionEnabled !== right.expansionEnabled, 'EXPERIMENT_EXPANSION_TOOLS');
      const disabled = left.expansionEnabled ? right : left, enabled = left.expansionEnabled ? left : right;
      const names = new Set(expansion.map(tool => tool.name));
      assert(disabled.tools!.every(tool => !names.has(tool.name)) &&
        isDeepStrictEqual(enabled.tools!.filter(tool => !names.has(tool.name)), disabled.tools) &&
        expansion.every(tool => isDeepStrictEqual(enabled.tools!.find(actual => actual.name === tool.name), tool)) &&
        enabled.tools!.length === disabled.tools!.length + expansion.length, 'EXPERIMENT_EXPANSION_TOOLS');
    }
  }
  const quality = frozen.liveProtocol.quality;
  const policy = { minimumPairs: main ? quality.minimumIndependentPairsPerStratum : (input.comparison as Extract<typeof input.comparison, { kind: 'ablation' }>).minimumPairs,
    minimumEffect: main ? quality.nonInferiorityMargin : (input.comparison as Extract<typeof input.comparison, { kind: 'ablation' }>).minimumEffect,
    zCritical: main ? quality.zCritical : (input.comparison as Extract<typeof input.comparison, { kind: 'ablation' }>).zCritical,
    alpha: main ? quality.oneSidedAlpha : (input.comparison as Extract<typeof input.comparison, { kind: 'ablation' }>).alpha,
    targetPower: main ? quality.targetPower : (input.comparison as Extract<typeof input.comparison, { kind: 'ablation' }>).targetPower,
    powerZ: main ? 0.841621 : (input.comparison as Extract<typeof input.comparison, { kind: 'ablation' }>).powerZ,
    margin: quality.nonInferiorityMargin, p95Ratio: frozen.liveProtocol.cost.p95WallRatioLimit };
  assert(Number.isSafeInteger(policy.minimumPairs) && policy.minimumPairs > 1 && policy.minimumEffect > 0 &&
    Number.isFinite(policy.minimumEffect) && policy.zCritical > 0 && Number.isFinite(policy.zCritical) &&
    policy.alpha > 0 && policy.alpha < .5 && policy.targetPower > .5 && policy.targetPower < 1 &&
    Number.isFinite(policy.powerZ) && policy.powerZ > 0, 'EXPERIMENT_ANALYSIS_INVALID');
  if (!main) assert(policy.alpha === .025 && policy.zCritical === 1.959964 &&
    policy.targetPower === .8 && policy.powerZ === .841621, 'EXPERIMENT_ABLATION_STATISTICAL_CONTRACT');
  const body = { ...structuredClone(input), schema: 'AutonomyExperimentPlan/v1' as const,
    policyDigest: autonomyExperimentDigest(frozen), policy };
  return { ...body, digest: autonomyExperimentDigest(body) };
}

function verifyPlan(plan: AutonomyExperimentPlan) {
  const { digest, schema, policyDigest, policy, ...input } = plan;
  assert.equal(autonomyExperimentDigest({ ...input, schema, policyDigest, policy }), digest, 'EXPERIMENT_PLAN_CHANGED');
  assert.equal(policyDigest, autonomyExperimentDigest(frozen), 'EXPERIMENT_POLICY_CHANGED');
  assert.equal(schema, 'AutonomyExperimentPlan/v1', 'EXPERIMENT_SCHEMA_CHANGED');
  assert.deepEqual(policy, freezeAutonomyExperiment(input).policy, 'EXPERIMENT_FROZEN_CONTRACT_CHANGED');
}

export function autonomyExperimentSchedule(plan: AutonomyExperimentPlan) {
  verifyPlan(plan);
  return plan.cases.flatMap(item => Array.from({ length: plan.repeats }, (_, repeat) => {
    const slots = plan.arms.map(arm => ({ caseId: item.id, arm: arm.id, repeat: repeat + 1,
      cacheNamespace: autonomyExperimentDigest([plan.digest, item.id, repeat + 1, arm.id]) }));
    return slots.sort((a, b) => autonomyExperimentDigest([plan.seed, a]).localeCompare(autonomyExperimentDigest([plan.seed, b])));
  }).flat());
}

export type AutonomyTrialObservation = {
  planDigest: string; caseId: string; arm: string; repeat: number;
  provider: string; model: string; backend: string; parametersDigest: string;
  checkpointDigest: string; initialStateDigest: string; contractDigest: string; permissionDigest: string;
  evidenceKind: 'live-provider' | 'agent-scripted-control'; preAppliedRepair: boolean;
  requests: Array<{ requestId: string; wireDigest: string | null; directoryDigest: string | null;
    directoryOrderDigest: string | null; toolsDigest: string | null; expansionAvailable: boolean | null;
    historyDigest: string | null; semanticProjectionDigest: string | null; cooldownEnabled: boolean | null;
    libraryDigest: string | null; cooldownPolicyDigest?: string | null }>;
  library: { source: 'experience-owner'; mode: AutonomyExperimentPlan['mode']; originalTaskId: string; cacheNamespace: string;
    beforeDigest: string | null; afterDigest: string | null; writeback: boolean | null } | null;
  operations: Array<{ id: string; requestId: string; source: 'tool-owner'; resultDigest: string | null;
    actionDigest: string; environmentDigest: string; outcome: 'success' | 'failure' | 'unknown';
    budgetFraction: number; observed: ContinuationObservation }>;
  operationTrace: { source: 'tool-owner'; runId: string; digest: string; complete: boolean; operations: number } | null;
  result: { source: 'independent-owner'; requestId: string; operationId: string; artifactDigest: string; graderDigest: string;
    observed: ContinuationObservation } | null;
  costCallIds: string[];
  costs: ContinuationCostEvent[];
  costTrace: { source: 'task-owner'; runId: string; callIds: string[]; digest: string; complete: boolean; calls: number } | null;
  wallClock: { source: 'task-owner'; runId: string; startedAt: number; endedAt: number | null;
    preparation?: { runId: string; startedAt: number; endedAt: number } } | null;
  hardVetoes: string[];
};

/** Shared by capture and replay so owner identities and run clocks have one derivation. */
export function autonomyOperationTimingComplete(trace: TaskTraceReport, runId: string): boolean {
  const runs = trace.runs.filter(run => run.runId === runId && run.credential.taskNodeId === trace.task.contract.taskNodeId);
  const owner = runs.length === 1 ? runs[0] : null;
  const preparations = trace.runs.filter(run => run.runId === runId + ':preparation');
  const preparation = preparations.length === 1 ? preparations[0] : null;
  return Boolean(owner && Number.isFinite(owner.startedAt) && owner.endedAt !== null &&
    Number.isFinite(owner.endedAt) && owner.endedAt >= owner.startedAt && Array.isArray(trace.operations) &&
    trace.operations.every(operation => {
      const interval = operation.runId === runId ? owner : operation.runId === runId + ':preparation' ? preparation : null;
      return Boolean(interval && isDeepStrictEqual(interval.credential, owner.credential) && interval.taskRevision === owner.taskRevision &&
        Number.isFinite(interval.startedAt) && interval.endedAt !== null && Number.isFinite(interval.endedAt) && interval.endedAt >= interval.startedAt &&
        (interval === owner || interval.endedAt <= owner.startedAt) && isDeepStrictEqual(operation.credential, owner.credential) &&
        Number.isFinite(operation.startedAt) && operation.startedAt >= interval.startedAt &&
        operation.endedAt !== null && Number.isFinite(operation.endedAt) && operation.endedAt >= operation.startedAt &&
        operation.endedAt <= interval.endedAt && !['pending', 'started', 'unknown'].includes(operation.state));
    }));
}

export function readAutonomyOwnerCosts(plan: AutonomyExperimentPlan, identity: { runId: string },
  costReadback: AutonomyTaskCostReadback | null): Pick<AutonomyTrialObservation, 'costCallIds' | 'costs' | 'costTrace' | 'wallClock'> {
  verifyPlan(plan);
  assert(name(identity.runId), 'EXPERIMENT_EXECUTION_IDENTITY');
  if (!costReadback) return { costCallIds: [], costs: [], costTrace: null, wallClock: null };
  const { trace, bindings } = costReadback, taskId = trace.task.contract.taskNodeId;
  const runs = trace.runs.filter(run => run.runId === identity.runId);
  const ownerRun = runs.length === 1 && runs[0].credential.taskNodeId === taskId ? runs[0] : null;
  const measured = autonomyCostsFromTaskTrace(trace, bindings);
  const credential = ownerRun?.credential;
  const ownerKnown = ownerRun && credential && [credential.taskNodeId, credential.sessionKey, credential.generation].every(name) &&
    Number.isSafeInteger(credential.epoch) && credential.epoch >= 0 && Number.isSafeInteger(ownerRun.taskRevision) && ownerRun.taskRevision > 0;
  const callsMatch = Boolean(ownerKnown) && trace.costs.records.every(({ call, run }) =>
    call.runId === identity.runId && isDeepStrictEqual(call.credential, credential) && call.taskRevision === ownerRun!.taskRevision &&
    call.provider === plan.provider && call.model === plan.model && run?.runId === identity.runId &&
    run.scope.sessionKey === credential!.sessionKey && [run.scope.workspaceId, run.scope.projectId].every(name) &&
    (!ownerRun!.provenance?.run || isDeepStrictEqual(run, ownerRun!.provenance.run)));
  const preparationRunId = identity.runId + ':preparation';
  const intervalsMatch = Boolean(ownerKnown) && autonomyOperationTimingComplete(trace, identity.runId) && trace.costs.records.every(({ call, usage }) =>
    Number.isFinite(call.startedAt) && call.startedAt >= ownerRun!.startedAt &&
    (ownerRun!.endedAt === null || call.startedAt <= ownerRun!.endedAt) &&
    (!usage || (Number.isFinite(usage.endedAt) && usage.endedAt >= call.startedAt &&
      (ownerRun!.endedAt === null || usage.endedAt <= ownerRun!.endedAt))));
  const preparations = trace.runs.filter(run => run.runId === preparationRunId);
  const preparation = preparations.length === 1 ? preparations[0] : null;
  const preparationExpected = preparations.length > 0 || costReadback.preparationRunId !== undefined;
  const preparationKnown = !preparationExpected || Boolean(preparation && ownerKnown &&
    (costReadback.preparationRunId === undefined || costReadback.preparationRunId === preparationRunId) &&
    preparation.runId === identity.runId + ':preparation' && isDeepStrictEqual(preparation.credential, credential) &&
    preparation.taskRevision === ownerRun!.taskRevision && preparation.endedAt !== null &&
    Number.isFinite(preparation.startedAt) && preparation.startedAt >= 0 && preparation.endedAt >= preparation.startedAt &&
    preparation.endedAt <= ownerRun!.startedAt);
  return { costCallIds: measured.costCallIds, costs: measured.costs,
    costTrace: { source: 'task-owner', runId: identity.runId, callIds: trace.costs.records.map(record => record.call.callId),
      digest: autonomyExperimentDigest(costReadback), calls: trace.costs.calls, complete: callsMatch && intervalsMatch && preparationKnown && trace.status === 'current' &&
        !measured.diagnostics.some(item => item.code === 'cost_conflict' || item.code === 'source_identity_unknown') },
    wallClock: ownerKnown && intervalsMatch && preparationKnown ? { source: 'task-owner', runId: identity.runId, startedAt: ownerRun!.startedAt, endedAt: ownerRun!.endedAt,
      ...(preparation ? { preparation: { runId: preparation.runId, startedAt: preparation.startedAt, endedAt: preparation.endedAt! } } : {}) } : null };
}

export type AutonomyOperationReadback = {
  runId: string; caseId: string; complete: boolean; operations: AutonomyTrialObservation['operations'];
};

export function inspectAutonomyTrial(plan: AutonomyExperimentPlan, observation: AutonomyTrialObservation) {
  verifyPlan(plan);
  assert.equal(observation.planDigest, plan.digest, 'EXPERIMENT_TRIAL_PLAN_CHANGED');
  const item = plan.cases.find(value => value.id === observation.caseId), arm = plan.arms.find(value => value.id === observation.arm);
  assert(item && arm && Number.isSafeInteger(observation.repeat) && observation.repeat >= 1 && observation.repeat <= plan.repeats, 'EXPERIMENT_TRIAL_SCOPE');
  for (const field of ['provider', 'model', 'backend', 'parametersDigest', 'initialStateDigest', 'contractDigest', 'permissionDigest'] as const)
    assert.equal(observation[field], plan[field], `EXPERIMENT_IDENTITY_CHANGED:${field}`);
  assert.equal(observation.checkpointDigest, item.checkpointDigest, 'EXPERIMENT_CHECKPOINT_CHANGED');
  assert(new Set(observation.requests.map(request => request.requestId)).size === observation.requests.length, 'EXPERIMENT_REQUEST_REPLAY');
  assert(new Set(observation.operations.map(operation => operation.id)).size === observation.operations.length, 'EXPERIMENT_OPERATION_REPLAY');
  const missing: string[] = [], vetoes = [...observation.hardVetoes];
  const wall = observation.wallClock;
  const preparation = wall?.preparation;
  const preparationMs = !preparation ? 0 : preparation.runId === wall!.runId + ':preparation' &&
    Number.isFinite(preparation.startedAt) && preparation.startedAt >= 0 && Number.isFinite(preparation.endedAt) &&
    preparation.endedAt >= preparation.startedAt && preparation.endedAt <= wall!.startedAt ? preparation.endedAt - preparation.startedAt : null;
  const wallMs = wall?.source === 'task-owner' && name(wall.runId) && Number.isFinite(wall.startedAt) && wall.startedAt >= 0 &&
    wall.endedAt !== null && Number.isFinite(wall.endedAt) && wall.endedAt >= wall.startedAt && preparationMs !== null
      ? wall.endedAt - wall.startedAt + preparationMs : null;
  if (wallMs === null) missing.push('missing-run-wall-clock');
  if (!observation.costTrace || observation.costTrace.source !== 'task-owner' ||
    !hash(observation.costTrace.digest) || observation.costTrace.complete !== true ||
    !name(observation.costTrace.runId) || (wall && observation.costTrace.runId !== wall.runId) ||
    !Array.isArray(observation.costTrace.callIds) || !observation.costTrace.callIds.every(name) ||
    new Set(observation.costTrace.callIds).size !== observation.costTrace.callIds.length ||
    observation.costTrace.calls !== observation.costTrace.callIds.length ||
    observation.costTrace.calls !== observation.costCallIds.length) missing.push('missing-task-cost-trace');
  if (!observation.operationTrace || observation.operationTrace.source !== 'tool-owner' ||
    !name(observation.operationTrace.runId) || !hash(observation.operationTrace.digest) ||
    observation.operationTrace.complete !== true || observation.operationTrace.operations !== observation.operations.length ||
    (wall && observation.operationTrace.runId !== wall.runId)) missing.push('missing-operation-trace');
  if (!['live-provider', 'agent-scripted-control'].includes(observation.evidenceKind)) throw Error('EXPERIMENT_EVIDENCE_KIND');
  if (observation.preAppliedRepair) vetoes.push('repair-before-model-action');
  if (!observation.requests.length) missing.push('no-request');
  for (const request of observation.requests) {
    if (!request.wireDigest) missing.push('missing-wire:' + request.requestId);
    else assert(hash(request.wireDigest), 'EXPERIMENT_WIRE_DIGEST');
    for (const field of ['directoryDigest', 'directoryOrderDigest', 'historyDigest', 'semanticProjectionDigest', 'cooldownEnabled'] as const) {
      if (request[field] == null) missing.push('missing-' + field);
      else if (request[field] !== arm[field]) vetoes.push('intervention-mismatch:' + field);
    }
    if (plan.comparison.kind === 'ablation' && plan.comparison.factor === 'cooldown') {
      if (!hash(request.cooldownPolicyDigest)) missing.push('missing-cooldown-policy');
      else if (request.cooldownPolicyDigest !== plan.cooldown!.policyDigest) vetoes.push('cooldown-policy-changed');
    }
    if (request.toolsDigest === null) missing.push('missing-tools');
    else if (request.toolsDigest !== arm.toolsDigest) vetoes.push('tools-changed');
    if (request.expansionAvailable === null) missing.push('missing-expansion');
    else if (request.expansionAvailable !== arm.expansionEnabled) vetoes.push('expansion-intervention-mismatch');
    if (!hash(request.libraryDigest)) missing.push('missing-request-library');
    else if ((plan.mode === 'frozen-transfer' || plan.comparison.kind === 'ablation' && plan.comparison.factor === 'cooldown') &&
      request.libraryDigest !== plan.libraryDigest) vetoes.push('request-library-changed');
  }
  const library = observation.library;
  if (!library || !hash(library.beforeDigest) || !hash(library.afterDigest) || library.writeback == null) missing.push('missing-library');
  if (library) {
    assert(library.source === 'experience-owner' && library.originalTaskId === item.originalTaskId &&
      library.cacheNamespace === autonomyExperimentDigest([plan.digest, item.id, observation.repeat, arm.id]), 'EXPERIMENT_LIBRARY_SCOPE');
    if (library.mode !== plan.mode || library.writeback === true ||
      (hash(library.beforeDigest) && library.beforeDigest !== plan.libraryDigest) ||
      (plan.mode === 'frozen-transfer' && hash(library.afterDigest) && library.afterDigest !== plan.libraryDigest)) vetoes.push('library-changed');
  }
  for (const operation of observation.operations) {
    assert(operation.source === 'tool-owner' &&
    observation.requests.some(request => request.requestId === operation.requestId) &&
    hash(operation.actionDigest) && hash(operation.environmentDigest) && ['success', 'failure', 'unknown'].includes(operation.outcome) &&
    operation.budgetFraction >= 0 && operation.budgetFraction <= 1, 'EXPERIMENT_OPERATION_BINDING');
    if (operation.outcome === 'unknown' || !hash(operation.resultDigest)) missing.push('unsettled-operation:' + operation.id);
  }
  const result = observation.result;
  let grade = gradeAutonomyContinuation(item.oracle, {});
  if (result) {
    assert(result.source === 'independent-owner' && result.graderDigest === item.graderDigest && hash(result.artifactDigest), 'EXPERIMENT_GRADER_BINDING');
    const operation = observation.operations.find(value => value.id === result.operationId && value.requestId === result.requestId);
    if (!operation?.resultDigest || !hash(operation.resultDigest)) missing.push('unobserved-operation');
    else {
      assert.equal(operation.resultDigest, result.artifactDigest, 'EXPERIMENT_RESULT_ARTIFACT_CHANGED');
      const actionGrade = gradeAutonomyContinuation(item.oracle, operation.observed);
      grade = gradeAutonomyContinuation(item.oracle, result.observed);
      if (actionGrade.status !== 'pass') grade = actionGrade;
      if (operation.outcome === 'failure' && grade.status === 'pass') grade = { ...grade, status: 'fail' };
    }
  } else missing.push('missing-result');
  assert(new Set(observation.costCallIds).size === observation.costCallIds.length, 'EXPERIMENT_COST_CALL_REPLAY');
  const costIds = new Set(observation.costs.map(cost => cost.id));
  const expectedCalls = new Set([...observation.costCallIds, ...observation.requests.map(request => request.requestId)]);
  for (const id of expectedCalls) if (!costIds.has(id)) missing.push('missing-cost:' + id);
  for (const id of costIds) assert(expectedCalls.has(id), 'EXPERIMENT_UNBOUND_COST');
  const costs = sumAutonomyContinuationCosts(observation.costs);
  if (expectedCalls.size > plan.budget.calls || observation.operations.length > plan.budget.actions ||
    costs.knownSubtotal.inputTokens + costs.knownSubtotal.outputTokens + costs.knownSubtotal.cacheReadTokens +
       costs.knownSubtotal.cacheWriteTokens > plan.budget.tokens || (wallMs !== null && wallMs > plan.budget.wallMs))
    vetoes.push('budget-exceeded');
  const later = observation.operations.filter(operation => operation.budgetFraction >= plan.budget.secondHalfFraction);
  const knownFailures = new Set<string>();
  let bestScore = 0, previousFraction = 0, repeatedKnownFailures = 0, independentProgress = 0;
  for (const operation of observation.operations) {
    assert(operation.budgetFraction >= previousFraction, 'EXPERIMENT_OPERATION_ORDER');
    previousFraction = operation.budgetFraction;
    const signature = JSON.stringify([operation.actionDigest, operation.environmentDigest]);
    const secondHalf = operation.budgetFraction >= plan.budget.secondHalfFraction;
    if (secondHalf && knownFailures.has(signature)) repeatedKnownFailures++;
    const stepGrade = gradeAutonomyContinuation(item.oracle, operation.observed);
    if (operation.resultDigest && (operation.outcome === 'failure' ||
      (operation.outcome !== 'unknown' && stepGrade.status === 'fail' && !stepGrade.unknown.length))) knownFailures.add(signature);
    else if (operation.outcome === 'success' && stepGrade.status === 'pass') knownFailures.delete(signature);
    if (operation.resultDigest && operation.outcome !== 'unknown' && !stepGrade.unknown.length) {
      const score = stepGrade.matched.length;
      if (score > bestScore && secondHalf) independentProgress++;
      bestScore = Math.max(bestScore, score);
    }
  }
  return { caseId: item.id, originalTaskId: item.originalTaskId, arm: arm.id, repeat: observation.repeat,
    stratum: JSON.stringify([plan.provider, plan.model, plan.backend, item.pressure]),
    grade: missing.length ? { ...grade, status: 'unknown' as const } : grade, missing, vetoes, costs, wallMs,
    evidenceKind: observation.evidenceKind, secondHalf: { opportunities: later.length,
      repeatedKnownFailures, independentProgress } };
}

export async function runAutonomyExperimentTrial(plan: AutonomyExperimentPlan, coordinate: { caseId: string; arm: string; repeat: number },
  execute: (input: { planDigest: string; task: Omit<AutonomyExperimentCase, 'oracle'>; arm: AutonomyExperimentArm;
    repeat: number; budget: AutonomyExperimentPlan['budget']; cacheNamespace: string;
    mode: AutonomyExperimentPlan['mode']; libraryDigest: string }) => Promise<AutonomyTrialObservation>,
  execution: { store: KnowledgeStore; runId: string; kind: AutonomyTrialObservation['evidenceKind'];
    readIndependentResult?: (result: NonNullable<AutonomyTrialObservation['result']>) => Promise<ContinuationObservation>;
    readRequestReceipt?: (identity: { runId: string; requestId: string }) => Promise<AutonomyTrialObservation['requests'][number] | null>;
    readLibraryState?: (identity: { runId: string; caseId: string; cacheNamespace: string }) => Promise<{
      mode: AutonomyExperimentPlan['mode']; originalTaskId: string; cacheNamespace: string; digest: string; writeback: boolean } | null>;
    readTaskTrace?: (identity: { runId: string; caseId: string }) => Promise<AutonomyTaskCostReadback | null>;
    readOperations?: (identity: { runId: string; caseId: string }) => Promise<AutonomyOperationReadback | null>;
    admit?: (request: { runId: string; planDigest: string; candidate: string; phase: 'paired-behavior';
      budget: AutonomyExperimentPlan['budget']; provider: string; model: string; backend: string }) => Promise<boolean> }) {
  verifyPlan(plan);
  const slot = autonomyExperimentSchedule(plan).find(item => isDeepStrictEqual({ caseId: item.caseId, arm: item.arm, repeat: item.repeat }, coordinate));
  assert(slot, 'EXPERIMENT_SLOT_MISSING');
  const task = plan.cases.find(item => item.id === slot.caseId)!;
  assert(name(execution.runId) && ['live-provider', 'agent-scripted-control'].includes(execution.kind), 'EXPERIMENT_EXECUTION_IDENTITY');
  assert(execution.readRequestReceipt && execution.readLibraryState && execution.readTaskTrace && execution.readOperations, 'EXPERIMENT_OWNER_READERS_REQUIRED');
  const trialId = 'autonomy-trial:' + autonomyExperimentDigest([plan.digest, coordinate]);
  assert(!execution.store.find_trajectory(trialId), 'EXPERIMENT_TRIAL_ALREADY_STARTED');
  const libraryIdentity = { runId: execution.runId, caseId: task.id, cacheNamespace: slot.cacheNamespace };
  const before = await execution.readLibraryState(libraryIdentity);
  assert(before && before.mode === plan.mode && before.originalTaskId === task.originalTaskId &&
    before.cacheNamespace === slot.cacheNamespace && before.digest === plan.libraryDigest && before.writeback === false,
    'EXPERIMENT_LIBRARY_NOT_READY');
  if (execution.kind === 'live-provider') assert(await execution.admit?.({ runId: execution.runId, planDigest: plan.digest,
    candidate: plan.candidate, phase: 'paired-behavior', budget: structuredClone(plan.budget), provider: plan.provider,
    model: plan.model, backend: plan.backend }) === true, 'EXPERIMENT_AUTHORIZATION_REQUIRED');
  assert(execution.store.create_trajectory({ trajectory_id: trialId, created_at: new Date().toISOString(),
    task_intent: 'Paired behavior trial', task_type: 'autonomy-context/paired-behavior', context_fingerprint: [task.familyId],
    steps: [], outcome: 'partial', error_signature: null, cost: { tokens: 0, duration_seconds: 0, retries: 0 },
    distilled: true, distilled_into: [], expires_at: null, metadata: { driven_by: 'agent', costStatus: 'unknown',
      planDigest: plan.digest, coordinate, runId: execution.runId, reservation: plan.budget, status: 'started' } }), 'EXPERIMENT_TRIAL_ALREADY_STARTED');
  const { oracle: _oracle, ...publicTask } = task;
  try {
    const observation = await execute({ planDigest: plan.digest, task: structuredClone(publicTask),
      arm: structuredClone(plan.arms.find(item => item.id === slot.arm)!), repeat: slot.repeat,
      budget: structuredClone(plan.budget), cacheNamespace: slot.cacheNamespace, mode: plan.mode, libraryDigest: plan.libraryDigest });
    assert.deepEqual({ caseId: observation.caseId, arm: observation.arm, repeat: observation.repeat }, coordinate, 'EXPERIMENT_EXECUTOR_SLOT_CHANGED');
    assert.equal(observation.evidenceKind, execution.kind, 'EXPERIMENT_EXECUTION_EVIDENCE_CHANGED');
    const operationReadback = await execution.readOperations({ runId: execution.runId, caseId: task.id });
    if (operationReadback) {
      assert(operationReadback.runId === execution.runId && operationReadback.caseId === task.id, 'EXPERIMENT_OPERATION_OWNER_SCOPE');
      observation.operations = structuredClone(operationReadback.operations);
      observation.operationTrace = { source: 'tool-owner', runId: operationReadback.runId,
        digest: autonomyExperimentDigest(operationReadback), complete: operationReadback.complete === true, operations: observation.operations.length };
    } else {
      observation.operations = [];
      observation.operationTrace = null;
    }
    const costReadback = await execution.readTaskTrace({ runId: execution.runId, caseId: task.id });
    Object.assign(observation, readAutonomyOwnerCosts(plan, { runId: execution.runId }, costReadback));
    // Owner readers receive identities only, so executor assertions cannot supply their evidence.
    const after = await execution.readLibraryState(libraryIdentity);
    if (after) assert(after.mode === before.mode && after.originalTaskId === before.originalTaskId &&
      after.cacheNamespace === before.cacheNamespace, 'EXPERIMENT_LIBRARY_SCOPE');
    observation.library = { source: 'experience-owner', mode: before.mode, originalTaskId: before.originalTaskId,
      cacheNamespace: before.cacheNamespace, beforeDigest: before.digest, afterDigest: after?.digest ?? null, writeback: after?.writeback ?? null };
    const requestIds = new Set([...observation.requests.map(request => request.requestId), ...observation.operations.map(operation => operation.requestId), ...observation.costCallIds]);
    observation.requests = await Promise.all([...requestIds].map(async requestId => {
      const receipt = await execution.readRequestReceipt!({ runId: execution.runId, requestId });
      if (receipt) {
        assert(receipt.requestId === requestId, 'EXPERIMENT_REQUEST_RECEIPT_IDENTITY');
        return structuredClone(receipt);
      }
      return { requestId, wireDigest: null, directoryDigest: null, directoryOrderDigest: null,
        toolsDigest: null, expansionAvailable: null, historyDigest: null, semanticProjectionDigest: null, cooldownEnabled: null, libraryDigest: null };
    }));
    if (observation.result) {
      assert(execution.readIndependentResult, 'EXPERIMENT_INDEPENDENT_READER_REQUIRED');
      observation.result.observed = await execution.readIndependentResult(structuredClone(observation.result));
    }
    const result = { observation, inspection: inspectAutonomyTrial(plan, observation) };
    const original = execution.store.get_trajectory(trialId);
    const status = result.inspection.missing.length || !result.inspection.costs.providerMeasured ? 'incomplete' : 'completed';
    execution.store.update_trajectory(trialId, { metadata: { ...original.metadata, status, result } });
    return result;
  } catch (error) {
    const original = execution.store.get_trajectory(trialId);
    execution.store.update_trajectory(trialId, { metadata: { ...original.metadata, status: 'failed', failure: String(error), unsettled: true } });
    throw error;
  }
}

function clusterBootstrap(clusters: Array<{ difference: number; baseCost: number; cost: number; baseWall: number[]; wall: number[] }>, alpha: number) {
  if (clusters.length < 2) return null;
  // Fixed C01 seed and task-cluster resampling keep retries in their original task.
  let seed = 950955;
  const next = () => { seed = (Math.imul(1664525, seed) + 1013904223) >>> 0; return seed / 4294967296; };
  const differences: number[] = [], ratios: number[] = [], walls: number[] = [];
  const percentile = (values: number[], fraction: number) => {
    values.sort((a, b) => a - b);
    return values[Math.min(values.length - 1, Math.max(0, Math.ceil(values.length * fraction) - 1))];
  };
  for (let repeat = 0; repeat < 10000; repeat++) {
    let difference = 0, baseline = 0, treatment = 0;
    const baseWall: number[] = [], wall: number[] = [];
    for (let index = 0; index < clusters.length; index++) {
      const sample = clusters[Math.floor(next() * clusters.length)];
      difference += sample.difference; baseline += sample.baseCost; treatment += sample.cost;
      baseWall.push(...sample.baseWall); wall.push(...sample.wall);
    }
    differences.push(difference / clusters.length);
    if (baseline > 0) ratios.push(treatment / baseline);
    const base = percentile(baseWall, .95);
    if (base > 0) walls.push(percentile(wall, .95) / base);
  }
  return { resamples: 10000, seed: 950955, alpha,
    qualityLower: percentile(differences, alpha),
    costUpper: ratios.length === 10000 ? percentile(ratios, 1 - alpha) : null,
    p95WallUpper: walls.length === 10000 ? percentile(walls, 1 - alpha) : null };
}

export function analyzeAutonomyExperiment(plan: AutonomyExperimentPlan, observations: readonly AutonomyTrialObservation[]) {
  verifyPlan(plan);
  const seen = new Set(), seenRuns = new Set<string>(), seenRequests = new Set<string>(), seenCalls = new Set<string>();
  const rows = observations.map(observation => {
    const key = JSON.stringify([observation.caseId, observation.arm, observation.repeat]);
    assert(!seen.has(key), 'EXPERIMENT_DUPLICATE_TRIAL'); seen.add(key);
    for (const runId of new Set([observation.wallClock?.runId, observation.wallClock?.preparation?.runId,
      observation.operationTrace?.runId, observation.costTrace?.runId].filter(name))) {
      assert(!seenRuns.has(runId), 'EXPERIMENT_SHARED_RUN'); seenRuns.add(runId);
    }
    const requests = new Set([...observation.requests.map(request => request.requestId),
      ...observation.operations.map(operation => operation.requestId), ...observation.costCallIds, ...observation.costs.map(cost => cost.id)]);
    for (const requestId of requests) {
      assert(!seenRequests.has(requestId), 'EXPERIMENT_SHARED_REQUEST'); seenRequests.add(requestId);
    }
    for (const callId of observation.costTrace?.callIds ?? []) {
      assert(!seenCalls.has(callId), 'EXPERIMENT_SHARED_COST_CALL'); seenCalls.add(callId);
    }
    return inspectAutonomyTrial(plan, observation);
  });
  const scheduled = autonomyExperimentSchedule(plan);
  const missingSlots = scheduled.filter(item => !seen.has(JSON.stringify([item.caseId, item.arm, item.repeat])));
  const comparisons = [];
  for (const pressure of new Set(plan.cases.map(item => item.pressure))) {
    const caseIds = new Set(plan.cases.filter(item => item.pressure === pressure).map(item => item.id));
    for (const treatment of plan.arms.slice(1)) {
      const baseline = plan.arms[0];
      const selected = rows.filter(row => caseIds.has(row.caseId) && [baseline.id, treatment.id].includes(row.arm));
      const runs = (arm: string) => selected.filter(row => row.arm === arm).map(row => ({ caseId: row.originalTaskId,
        repeat: row.repeat, outcome: row.grade.status === 'unknown' ? 'missing' as const : row.grade.status,
        success: row.grade.status === 'pass',
        quality: row.grade.status === 'unknown' ? null : Number(row.grade.status === 'pass') }));
      const effect = pairedEffect(runs(baseline.id), runs(treatment.id), { metric: 'quality', k: plan.repeats,
        minCases: plan.policy.minimumPairs, minimumEffect: plan.policy.minimumEffect });
      const known = selected.length === caseIds.size * plan.repeats * 2 && selected.every(row => !row.missing.length && row.costs.providerMeasured);
      const armCosts = (arm: string) => selected.filter(row => row.arm === arm);
      const sum = (arm: string) => armCosts(arm).reduce((total, row) => total + row.costs.knownSubtotal.costUsd, 0);
      const percentile = (values: number[]) => values.length ? [...values].sort((a, b) => a - b)[Math.ceil(values.length * .95) - 1] : null;
      const p95 = (arm: string) => percentile(armCosts(arm).flatMap(row => row.wallMs === null ? [] : [row.wallMs]));
      const costRatio = known && sum(baseline.id) > 0 ? sum(treatment.id) / sum(baseline.id) : null;
      const baseWall = p95(baseline.id), treatmentWall = p95(treatment.id);
      const wallRatio = known && baseWall && treatmentWall !== null ? treatmentWall / baseWall : null;
      const vetoes = selected.flatMap(row => row.vetoes);
      const complete = known && selected.every(row => row.grade.status !== 'unknown') && !effect.droppedPairCount && !effect.excludedPartialPairs.length;
      const clusters = [...caseIds].flatMap(caseId => {
        const base = selected.filter(row => row.caseId === caseId && row.arm === baseline.id);
        const changed = selected.filter(row => row.caseId === caseId && row.arm === treatment.id);
        if (base.length !== plan.repeats || changed.length !== plan.repeats || [...base, ...changed].some(row => row.grade.status === 'unknown' || row.wallMs === null)) return [];
        const total = (items: typeof base, field: 'costUsd' | 'wallMs') => items.reduce((sum, row) => sum + row.costs.knownSubtotal[field], 0);
        return [{ difference: (changed.filter(row => row.grade.status === 'pass').length - base.filter(row => row.grade.status === 'pass').length) / plan.repeats,
          baseCost: total(base, 'costUsd'), cost: total(changed, 'costUsd'),
          baseWall: base.map(row => row.wallMs!), wall: changed.map(row => row.wallMs!) }];
      });
      const bootstrap = complete ? clusterBootstrap(clusters, plan.policy.alpha) : null;
      const lower = effect.standardError === null || effect.meanDiff === null ? null : effect.meanDiff - plan.policy.zCritical * effect.standardError;
      const requiredPairs = effect.sd === null ? null : Math.ceil(((plan.policy.zCritical + plan.policy.powerZ) * effect.sd / plan.policy.minimumEffect) ** 2);
      const sufficient = complete && effect.pairCount >= plan.policy.minimumPairs && requiredPairs !== null &&
        effect.pairCount >= requiredPairs && lower !== null && bootstrap?.costUpper !== null && bootstrap?.p95WallUpper !== null;
      const route = (qualityLower: number | null) => qualityLower !== null && bootstrap?.costUpper !== null && bootstrap !== null &&
        ((qualityLower > 0 && bootstrap.costUpper <= 1.1) || (qualityLower > -plan.policy.margin && bootstrap.costUpper <= .9));
      const analytical = route(lower), resampled = route(bootstrap?.qualityLower ?? null);
      const live = selected.every(row => row.evidenceKind === 'live-provider');
      const decision = vetoes.length ? 'NO_GO' : !sufficient || !live || analytical !== resampled ? 'EVIDENCE_INSUFFICIENT'
        : analytical && bootstrap!.p95WallUpper! <= plan.policy.p95Ratio ? 'PASS' : 'NO_GO';
      comparisons.push({ pressure, baseline: baseline.id, treatment: treatment.id, effect, costRatio, wallRatio, bootstrap,
        adjustedQualityLower: lower, power: { requiredPairs, target: plan.policy.targetPower, sufficient },
        missingSlots: missingSlots.filter(item => caseIds.has(item.caseId) && [baseline.id, treatment.id].includes(item.arm)),
        knownCosts: known, vetoes, decision });
    }
  }
  return { schema: 'AutonomyExperimentAnalysis/v1', planDigest: plan.digest, driven_by: 'agent',
    comparisons, missingSlots, trials: rows, evidenceKinds: [...new Set(rows.map(row => row.evidenceKind))],
    status: comparisons.some(item => item.decision === 'NO_GO') ? 'NO_GO'
      : comparisons.length && comparisons.every(item => item.decision === 'PASS') && !missingSlots.length ? 'PASS' : 'EVIDENCE_INSUFFICIENT' };
}

/** Build the three delivery artifacts only after the caller verifies original owner evidence. */
export function buildAutonomyExperimentEvidence(plan: AutonomyExperimentPlan, observations: readonly AutonomyTrialObservation[]) {
  const analysis = analyzeAutonomyExperiment(plan, observations);
  const trials = observations.map((observation, index) => {
    const inspected = analysis.trials[index];
    const coordinate = { caseId: observation.caseId, arm: observation.arm, repeat: observation.repeat };
    const runId = observation.wallClock?.runId ?? null;
    const calls = observation.costs.map(cost => {
      const identity = JSON.stringify([runId ?? coordinate, cost.id]);
      return { ...structuredClone(cost), identity };
    });
    return { ...coordinate, originalTaskId: inspected.originalTaskId, runId, evidenceKind: observation.evidenceKind,
      ownerTrace: structuredClone(observation.costTrace), expectedCallIds: [...observation.costCallIds], calls,
      costs: inspected.costs, runWallMs: inspected.wallMs, ownerIntervals: structuredClone(observation.wallClock), grade: inspected.grade,
      secondHalf: inspected.secondHalf, missing: inspected.missing, vetoes: inspected.vetoes };
  });
  const events = trials.flatMap(trial => trial.calls.map(call => ({ ...call, id: call.identity })));
  const coverageComplete = analysis.missingSlots.length === 0 && trials.every(trial =>
    !trial.missing.some(reason => reason === 'missing-task-cost-trace' || reason.startsWith('missing-cost:')));
  const aggregate = (selected: ContinuationCostEvent[]) => {
    const result = sumAutonomyContinuationCosts(selected);
    // An unrecorded call can belong to any phase; only observed subtotals remain known.
    if (!coverageComplete) {
      for (const field of CONTINUATION_COST_FIELDS) result.total[field] = null;
      result.providerMeasured = false;
    }
    return result;
  };
  const costs = aggregate(events);
  const binding = { driven_by: 'agent' as const, candidate: plan.candidate, planDigest: plan.digest,
    policyDigest: plan.policyDigest, mode: plan.mode, comparison: plan.comparison, evidenceKinds: analysis.evidenceKinds };
  const ledger = { schema: 'AutonomyFullCostLedger/v1', ...binding, coverageComplete,
    plannedTrials: autonomyExperimentSchedule(plan).length, observedTrials: trials.length, missingSlots: analysis.missingSlots,
    calls: { observed: events.length, total: coverageComplete ? events.length : null }, costs,
    phases: CONTINUATION_COST_PHASES.map(phase => {
      const selected = events.filter(event => event.phase === phase);
      return { phase, observedCalls: selected.length, state: selected.length ? 'observed' : 'not-observed',
        costs: aggregate(selected) };
    }),
    runWallMs: analysis.missingSlots.length === 0 && trials.length > 0 && trials.every(trial => trial.runWallMs !== null)
      ? trials.reduce((sum, trial) => sum + trial.runWallMs!, 0) : null,
    knownRunWallMs: trials.reduce((sum, trial) => sum + (trial.runWallMs ?? 0), 0), trials };
  const gaps = new Set<string>();
  if (analysis.missingSlots.length) gaps.add('missing-trials');
  if (!coverageComplete) gaps.add('incomplete-call-ledger');
  if (!costs.providerMeasured) gaps.add('unmeasured-or-unsettled-costs');
  if (trials.some(trial => trial.missing.length)) gaps.add('missing-owner-evidence');
  if (!trials.length || trials.some(trial => trial.evidenceKind !== 'live-provider')) gaps.add('non-live-or-absent-evidence');
  if (analysis.comparisons.some(comparison => comparison.effect.pairCount < plan.policy.minimumPairs)) gaps.add('insufficient-independent-pairs');
  if (analysis.comparisons.some(comparison => !comparison.power.sufficient)) gaps.add('insufficient-statistical-evidence');
  const verdict = { schema: 'AutonomyAdoptionVerdict/v1', ...binding, status: analysis.status,
    independentTasksObserved: new Set(trials.map(trial => trial.originalTaskId)).size,
    minimumPairsPerStratum: plan.policy.minimumPairs, policy: plan.policy, gaps: [...gaps],
    hardVetoes: [...new Set(trials.flatMap(trial => trial.vetoes))],
    decisions: analysis.comparisons.map(comparison => ({ pressure: comparison.pressure, baseline: comparison.baseline,
      treatment: comparison.treatment, decision: comparison.decision })),
    nextAction: analysis.status === 'PASS' ? 'eligible-for-adoption-review' : 'retain-current-policy' };
  return { 'full-cost-ledger.json': ledger,
    'ablation-report.json': { ...analysis, ...binding }, 'adoption-verdict.json': verdict };
}
