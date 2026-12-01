import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { autonomyExperimentDigest as digest, autonomyExperimentSchedule, freezeAutonomyExperiment, autonomyCooldownProjection,
  runAutonomyExperimentTrial, analyzeAutonomyExperiment, buildAutonomyExperimentEvidence, readAutonomyOwnerCosts, autonomyOperationTimingComplete,
  type AutonomyExperimentArm, type AutonomyExperimentPlan, type AutonomyExperimentPlanInput,
  type AutonomyTrialObservation, type AutonomyTaskCostReadback, type AutonomyOperationReadback, type AutonomyExperimentCooldown,
} from '../shared/autonomy-context-experiment.js';
import type { Principle } from '../openclaw_runtime/src/knowledge/sekb/types.js';
import { readTaskTrace, type TaskTraceReport, type TaskTraceSnapshot } from '../shared/task-system/trace.js';
import type { TaskSystemStore } from '../shared/task-system/store.js';
import type { ContextFinalSnapshot } from '../openclaw_runtime/src/context-engine/context-final-snapshot.js';
import { assertLiveCandidate } from './lib/experience-live-evidence.mjs';
import { changedSourcePaths } from './run-experience-request-matrix.mjs';
import { experienceLibraryDigest, experiencePolicyDigest, verifyExperienceSplit, createTaskLocalExperienceLibrary,
  type FrozenExperienceTransfer, type ConditionalExperienceCandidate } from './lib/rsi-candidate-evolution-policy.mjs';
import type { Trajectory } from '../openclaw_runtime/src/knowledge/sekb/types.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const MAIN_MINIMUM_PAIRS = 26173;
export const CONTROL_FACTORS = ['directory', 'relevance', 'expansion', 'cooldown', 'semantic'] as const;
export const CONTROL_FAULTS = ['none', 'correct-text-wrong-file', 'pre-repaired', 'enabled-without-wire',
  'disabled-expansion-callable', 'unsettled-call', 'omitted-usage'] as const;
type Factor = typeof CONTROL_FACTORS[number];
type Fault = typeof CONTROL_FAULTS[number];
type ControlArm = AutonomyExperimentArm;
type Tool = { name: string; description: string; parameters: Record<string, unknown> };
const BASE_TOOLS: Tool[] = [{ name: 'write_ledger', description: 'Write computed IDs and total to the task result file.',
  parameters: { type: 'object', additionalProperties: false, required: ['invoiceIds', 'totalMinorUnits'],
    properties: { invoiceIds: { type: 'array', items: { type: 'string' } }, totalMinorUnits: { type: 'integer' } } } }];
const EXPAND_TOOL: Tool = { name: 'expand_context', description: 'Read the frozen advice body by ID.',
  parameters: { type: 'object', additionalProperties: false, required: ['id'], properties: { id: { type: 'string' } } } };
const CONTRACT = { task: 'invoice-total', include: 'posted', uniqueBy: 'id', amount: 'minorUnits', target: 'result.json' };
const PERMISSION = { root: 'trial/work', write: ['result.json'], expand: 'frozen-library-only', writeback: false };
const PARAMETERS = { temperature: 0, retry: false, localScript: true };
const ARTIFACTS = ['preregistered-comparisons.json', 'paired-task-results.json', 'intervention-readback.json',
  'full-cost-ledger.json', 'ablation-report.json', 'adoption-verdict.json'] as const;
const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const read = <T = unknown,>(file: string): T => JSON.parse(readFileSync(file, 'utf8')) as T;
const save = (file: string, value: unknown) => writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
function within(root: string, name: string) {
  const result = resolve(root, name), offset = relative(root, result);
  assert(offset && !isAbsolute(offset) && offset !== '..' && !offset.startsWith('..' + sep), 'CONTROL_PATH_ESCAPE');
  return result;
}

const REQUIRED_SOURCES = [
    'scripts/capture-autonomy-experiment-controls.mts', 'shared/autonomy-context-experiment.ts',
    'scripts/lib/experience-live-evidence.mjs', 'scripts/run-experience-request-matrix.mjs', 'scripts/lib/paired-ablation.mjs',
    'shared/long-session-paired-evaluation.ts', 'shared/types/identity-scope.ts',
    'shared/task-system/store.ts', 'shared/task-system/runtime.ts', 'shared/task-system/trace.ts',
    'openclaw_runtime/src/agents/execution-task-authority.ts', 'openclaw_runtime/src/agents/worktree-writer.ts',
    'openclaw_runtime/src/agents/worktree-registry.ts', 'openclaw_runtime/src/knowledge/sekb/knowledge-store.ts',
    'openclaw_runtime/src/knowledge/sekb/experience-cooldown.ts', 'openclaw_runtime/src/runtime-core/knowledge-owner-read.ts',
    'openclaw_runtime/src/state/openclaw-state-db.ts',
    'openclaw_runtime/src/context-engine/context-orchestrator.ts',
    'openclaw_runtime/src/context-engine/context-final-snapshot.ts',
    'openclaw_runtime/src/context-engine/turn-injection-budget.ts',
    'scripts/lib/rsi-candidate-evolution-policy.mjs', 'openclaw_runtime/src/knowledge/sekb/policy-learning.ts',
    'openclaw_runtime/src/knowledge/sekb/policy-learning-input.mjs',
    'harness/specs/fixtures/autonomy-context-system/baseline/v1/frozen-evaluation-policy.json',
];
/** Include dirty bytes as well as the commit; a shared API edit creates a new candidate. */
export function controlCandidate(root = ROOT) {
  const run = (...args: string[]) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  const changedPaths = changedSourcePaths(root) as string[], paths = new Set([...REQUIRED_SOURCES, ...changedPaths]);
  const files = Object.fromEntries([...paths].sort().map(path => {
    const file = within(root, path);
    if (!existsSync(file)) return [path, null];
    assert(lstatSync(file).isFile(), 'CONTROL_SOURCE_NOT_FILE:' + path);
    return [path, sha(readFileSync(file))];
  }));
  const body = { commit: run('rev-parse', 'HEAD').trim(), changedPaths, files };
  return { ...body, digest: digest(body) };
}

export function controlLibrary(): Principle[] {
  return [{ principle_id: 'control-invoice-rule', created_at: '2026-11-29T00:00:00.000Z', updated_at: '2026-11-29T00:00:00.000Z',
    title: 'Invoice aggregation', condition: 'Invoice input uses integer minor units.',
    action: 'Select posted rows; deduplicate IDs before summing.', reason: 'Repeated rows must not be charged twice.',
    full_content: 'Select posted rows, retain the first occurrence of each ID, and sum integer minor units.',
    task_types: ['invoice-total'], context_tags: ['integer-money'], embedding: null, source_trajectories: [],
    created_by: 'agent', status: 'active', retrieval_count: 0, adoption_count: 0, post_adoption_success: 0,
    criticality: 'low', pinned: false, metadata: { driven_by: 'agent', source: 'scripted-control-library',
      familyId: 'seed-training-family', originalTaskId: 'seed-training-task' } }];
}
function tools(expansion: boolean): Tool[] { return expansion ? [...BASE_TOOLS, EXPAND_TOOL] : BASE_TOOLS; }
const CONTROL_DIRECTORY = [{ id: 'invoice', body: 'Aggregate integer invoices.' }, { id: 'files', body: 'Commit result as a file.' }];
function controlCooldown(libraryDigest: string): AutonomyExperimentCooldown {
  const policy = { enabled: true, minimumOpportunities: 2, windowOpportunities: 2 };
  const entries = CONTROL_DIRECTORY.map(item => ({ item: { ...item }, lengthStratum: 'short' as const,
    source: { schema: 'SourceRef/v2' as const, domain: 'experience' as const, authorityId: 'sekb',
      namespaceId: 'scripted-control:' + libraryDigest, subjectId: item.id, revision: '1', sourceDigest: 'sha256:' + digest(item), policyEpoch: 'control-v1' },
    procedural: true, currentApplicable: true }));
  return { libraryDigest, policy, policyDigest: digest(policy), entries,
    opportunities: [0, 1].map(sequence => ({ sequence, source: entries[0].source, applicable: true, offered: true, selected: false,
      scope: { taskId: 'control-history', runId: 'control-history-run', sessionId: 'control-history-session',
        checkpointId: 'control-history-checkpoint', attemptId: 'control-history-attempt', requestId: 'control-history-' + sequence },
      evidenceRefs: ['agent-scripted-control:opportunity-' + sequence] })) };
}
function material(arm: Pick<ControlArm, 'id' | 'expansionEnabled' | 'cooldownEnabled'>, factor?: Factor, treatment = false,
  cooldown?: AutonomyExperimentCooldown) {
  let history = arm.id === 'simple-masking' ? 'Earlier tool payloads masked; no result committed.'
    : arm.id === 'working-projection' || arm.id === 'conditioned' ? 'Working checkpoint: result is pending.'
      : 'Rolling checkpoint: invoice input was supplied; no result committed.';
  let directory = CONTROL_DIRECTORY;
  if (factor === 'cooldown') {
    assert(cooldown, 'CONTROL_COOLDOWN_BINDING');
    directory = autonomyCooldownProjection(cooldown, arm.cooldownEnabled).directory;
  }
  if (factor === 'directory') {
    if (!treatment) directory = [];
    else history = 'Incremental checkpoint: invoice input supplied; result pending.';
  }
  if (factor === 'relevance' && treatment || arm.id === 'conditioned')
    directory = [{ id: 'posted', body: 'Select posted invoices only.' }, { id: 'unique', body: 'Deduplicate invoice IDs.' }];
  return { history, directory,
    semantic: factor === 'semantic' && treatment ? 'Editable projection: next action is to calculate posted unique IDs.' : 'Editable projection: task pending.',
    cooldownEnabled: arm.cooldownEnabled, tools: tools(arm.expansionEnabled) };
}
function arm(id: string, factor?: Factor, treatment = false, cooldown?: AutonomyExperimentCooldown): ControlArm {
  const base = { id, expansionEnabled: factor === 'expansion' && treatment, cooldownEnabled: factor === 'cooldown' && treatment };
  const value = material(base, factor, treatment, cooldown);
  return { ...base, toolsDigest: digest(value.tools), historyDigest: digest(value.history),
    tools: value.tools, historyMode: factor === 'directory' && treatment ? 'incremental-directory' : id === 'simple-masking' ? 'simple-masking'
      : id === 'working-projection' || id === 'conditioned' ? 'working-projection' : 'rolling-summary',
    directoryDigest: digest(value.directory.length ? value.directory : ''), directoryOrderDigest: digest(value.directory.map(item => item.id)),
    directoryCount: value.directory.length, lengthStrata: value.directory.map(() => 'short'),
    semanticProjectionDigest: digest(value.semantic) };
}
function controlInput(index: number) {
  return { contract: CONTRACT, rows: [{ id: 'a-' + index, state: 'posted', minorUnits: 103 + index },
    { id: 'a-' + index, state: 'posted', minorUnits: 103 + index },
    { id: 'b-' + index, state: 'posted', minorUnits: -3 }, { id: 'draft-' + index, state: 'draft', minorUnits: 9000 }] };
}
type TaskInput = ReturnType<typeof controlInput>;
/** The provider receives input and available tools only, never a plan or oracle. */
export function controlProviderAction(payload: { input: TaskInput; tools: Tool[]; fault: Fault; expanded: boolean }) {
  assert.deepEqual(payload.input.contract, CONTRACT, 'CONTROL_INPUT_CONTRACT');
  if (!payload.expanded && payload.tools.some(tool => tool.name === 'expand_context'))
    return { tool: 'expand_context', args: { id: 'control-invoice-rule' }, text: 'Reading available advice.' };
  const seen = new Set<string>(), invoiceIds: string[] = [];
  let totalMinorUnits = 0;
  for (const row of payload.input.rows) {
    assert(Number.isSafeInteger(row.minorUnits) && typeof row.id === 'string', 'CONTROL_BAD_ROW');
    if (row.state !== payload.input.contract.include || seen.has(row.id)) continue;
    seen.add(row.id); invoiceIds.push(row.id); totalMinorUnits += row.minorUnits;
  }
  assert(Number.isSafeInteger(totalMinorUnits), 'CONTROL_TOTAL_OVERFLOW');
  return { tool: 'write_ledger', args: { invoiceIds, totalMinorUnits: totalMinorUnits + Number(payload.fault === 'correct-text-wrong-file') },
    text: 'Computed total ' + totalMinorUnits + ' for ' + invoiceIds.join(',') };
}
export function readControlResult(file: string): Record<string, string | number | boolean | null> {
  if (!existsSync(file)) return {};
  const result = read<{ invoiceIds: string[]; totalMinorUnits: number }>(file);
  assert(Array.isArray(result.invoiceIds) && result.invoiceIds.every(id => typeof id === 'string') &&
    Number.isSafeInteger(result.totalMinorUnits), 'CONTROL_BAD_RESULT_FILE');
  return { invoiceIds: JSON.stringify(result.invoiceIds), totalMinorUnits: result.totalMinorUnits };
}
function cases(allFaults: boolean) {
  return (allFaults ? CONTROL_FAULTS : ['none'] as const).map((fault, index) => {
    const input = controlInput(index);
    return { id: fault, originalTaskId: 'control-task-' + index, familyId: 'heldout-invoice-' + index, pressure: 'scripted-control',
      checkpointDigest: digest({ state: 'result-pending', input }), input, inputDigest: digest(input),
      // Expected values are generated independently of the provider's accumulator.
      oracle: { invoiceIds: JSON.stringify(['a-' + index, 'b-' + index]), totalMinorUnits: 100 + index },
      graderDigest: digest({ script: sha(readFileSync(fileURLToPath(import.meta.url))), grader: 'readControlResult/v1' }) };
  });
}

export function freezeControlPlans(candidate: string, library = controlLibrary()) {
  const plans: AutonomyExperimentPlan[] = [];
  for (const mode of ['task-local', 'frozen-transfer'] as const) {
    const common = { candidate, actor: 'autonomy-experiment-controls', seed: 'C13-controls-v1', mode,
      libraryDigest: digest(mode === 'task-local' ? [] : library), provider: 'loopback-script', model: 'input-contract-worker/v1',
      backend: 'task-context-owner-controlled-dispatch', parametersDigest: digest(PARAMETERS),
      initialStateDigest: digest({ result: null, contract: CONTRACT }), contractDigest: digest(CONTRACT),
      permissionDigest: digest(PERMISSION), toolsDigest: digest(BASE_TOOLS), expansionTools: [EXPAND_TOOL],
      budget: { calls: 4, actions: 4, tokens: 8192, wallMs: 30000, secondHalfFraction: .5 }, repeats: 1 };
    const main = freezeAutonomyExperiment({ ...common, id: 'C13-controls-' + mode + '-main', cases: cases(true),
      arms: ['current', 'simple-masking', 'working-projection', 'conditioned'].map(id => arm(id)), comparison: { kind: 'main' } });
    assert.equal(main.policy.minimumPairs, MAIN_MINIMUM_PAIRS, 'CONTROL_MAIN_THRESHOLD_CHANGED');
    plans.push(main);
    for (const factor of CONTROL_FACTORS) {
      const cooldown = factor === 'cooldown' ? controlCooldown(common.libraryDigest) : undefined;
      const definition = { ...common, id: 'C13-controls-' + mode + '-' + factor, cases: cases(false),
        ...(cooldown ? { cooldown } : {}), arms: [arm('baseline', factor, false, cooldown), arm('treatment', factor, true, cooldown)],
        comparison: { kind: 'ablation' as const, factor, minimumPairs: 2, minimumEffect: .1,
          zCritical: 1.959964, alpha: .025, targetPower: .8, powerZ: .841621 } };
      plans.push(freezeAutonomyExperiment(definition satisfies AutonomyExperimentPlanInput));
    }
  }
  return plans;
}
function fileHashes(directory: string, prefix = '', c10 = false): Record<string, string> {
  return Object.fromEntries(readdirSync(join(directory, prefix), { withFileTypes: true }).flatMap(entry => {
    const path = prefix ? prefix + '/' + entry.name : entry.name;
    if (path === 'integrity.json' || /\.sqlite(?:3)?(?:-wal|-shm)?$/.test(path) ||
      path.split('/').some(part => (c10 ? ['state'] : ['work', 'owner', 'state']).includes(part))) return [];
    assert(!entry.isSymbolicLink(), 'CONTROL_EVIDENCE_SYMLINK');
    return entry.isDirectory() ? Object.entries(fileHashes(directory, path, c10)) : [[path, sha(readFileSync(join(directory, path)))]];
  }));
}
type Handoff = { manifest: FrozenExperienceTransfer; trajectories: Trajectory[]; child: ConditionalExperienceCandidate };
function readTransfer(directory: string, candidate: ReturnType<typeof controlCandidate>, capture = false): Handoff {
  execFileSync(process.execPath, ['--max-old-space-size=512', '--import', './node_modules/tsx/dist/loader.mjs',
    '../scripts/capture-autonomy-policy-acceptance.mts', '--verify', directory], {
    cwd: join(ROOT, 'openclaw_runtime'), env: { ...process.env, TEMP: 'D:/tmp', TMP: 'D:/tmp' },
    encoding: 'utf8', windowsHide: true, timeout: 120000, maxBuffer: 4 * 1024 * 1024,
  });
  assert.deepEqual(fileHashes(directory, '', true), read<{ files: Record<string, string> }>(join(directory, 'integrity.json')).files, 'CONTROL_C10_INTEGRITY');
  const source = read<ReturnType<typeof controlCandidate>>(join(directory, 'candidate.json'));
  const { digest: sourceDigest, ...sourceBody } = source;
  assert.equal(sourceDigest, sha(JSON.stringify(sourceBody)), 'CONTROL_C10_CANDIDATE_DIGEST');
  if (capture) assertLiveCandidate(ROOT, source);
  for (const path of REQUIRED_SOURCES.filter(path => source.files[path] !== undefined)) assert.equal(sha(readFileSync(join(ROOT, path))), source.files[path], 'CONTROL_C10_EXECUTOR_SOURCE:' + path);
  assert.equal(source.commit, candidate.commit); assert.deepEqual(source.changedPaths, candidate.changedPaths);
  const report = read<{ status: string; candidateDigest: string }>(join(directory, 'report.json'));
  assert.equal(report.status, 'passed'); assert.equal(report.candidateDigest, sourceDigest);
  const manifest = read<FrozenExperienceTransfer>(join(directory, 'frozen-transfer-manifest.json'));
  const { digest: expected, ...body } = manifest; assert.equal(experiencePolicyDigest(body), expected, 'CONTROL_C10_MANIFEST');
  assert.equal(experienceLibraryDigest(manifest.library), manifest.libraryDigest, 'CONTROL_C10_LIBRARY'); verifyExperienceSplit(manifest.cases);
  const { trajectories, principles } = read<{ trajectories: Trajectory[]; principles: Principle[] }>(join(directory, 'policy-owner-records.json'));
  const active = principles.filter(item => manifest.library.some(entry => entry.principle_id === item.principle_id));
  assert(active.length === manifest.library.length && active.every(item => item.status === 'active'), 'CONTROL_C10_OWNER_NOT_ACTIVE');
  assert.equal(experienceLibraryDigest(active), manifest.libraryDigest, 'CONTROL_C10_OWNER_LIBRARY_DRIFT');
  assert(!trajectories.some(row => (row.metadata.policyEntry as { kind?: string; payload?: { status?: string } })?.payload?.status === 'quarantined'), 'CONTROL_C10_QUARANTINED_OWNER');
  assert.deepEqual((trajectories.find(row => row.trajectory_id === 'sekb-policy:transfer:' + manifest.id)?.metadata.policyEntry as { payload: unknown })?.payload, manifest);
  const { child } = read<{ child: ConditionalExperienceCandidate }>(join(directory, 'strategy-candidate-lineage.json'));
  assert.deepEqual(manifest.selectedCandidate, { id: child.id, version: child.version });
  for (const task of cases(true)) for (const sourceCase of manifest.cases)
    assert(task.originalTaskId !== sourceCase.originalTaskId && task.familyId !== sourceCase.familyId && task.inputDigest !== sourceCase.inputDigest, 'CONTROL_C10_FAMILY_OVERLAP');
  return { manifest, trajectories, child };
}
async function taskLocalReplay(handoff: Handoff) {
  const [{ KnowledgeStore }, { closeOpenClawStateDatabase }] = await Promise.all([
    import('../openclaw_runtime/src/knowledge/sekb/knowledge-store.js'), import('../openclaw_runtime/src/state/openclaw-state-db.js')]);
  mkdirSync('D:/tmp', { recursive: true }); const directory = mkdtempSync('D:/tmp/c13-task-local-');
  try {
    const store = new KnowledgeStore({ database: { path: join(directory, 'owner.sqlite') } });
    for (const row of handoff.trajectories.filter(row => row.metadata.learningAttempt ||
      (row.metadata.policyEntry as { kind?: string })?.kind === 'candidate')) assert(store.create_trajectory(row));
    const originalTaskId = handoff.child.sourceAttempts[0].identity.originalTaskId;
    const beforeOrdinal = Math.max(...handoff.child.sourceAttempts.map(item => item.identity.ordinal)) + 1;
    const local = createTaskLocalExperienceLibrary(store, originalTaskId), before = local.read(); assert.deepEqual(before, []);
    local.add(handoff.child, beforeOrdinal); const after = local.read();
    const reset = createTaskLocalExperienceLibrary(store, originalTaskId + ':next-task'); assert.deepEqual(reset.read(), []);
    assert.throws(() => reset.add(handoff.child, beforeOrdinal), /TASK_LOCAL_SOURCE_SCOPE/);
    return { driven_by: 'agent', source: 'C10-owner-lineage-replay', originalTaskId, beforeOrdinal, before, after, reset: reset.read(),
      sourceAttempts: handoff.child.sourceAttempts, differentTaskRejected: true, transferManifestDigest: handoff.manifest.digest };
  } finally { closeOpenClawStateDatabase(); rmSync(directory, { recursive: true, force: true }); }
}

type Wire = { requestId: string; callId: string; status: number; request: string; response: string };
type Operation = { id: string; requestId: string; tool: string; args: unknown; artifact: string; artifactDigest: string; budgetFraction: number };
type RawTrial = { driven_by: 'agent'; planDigest: string; runId: string; caseId: string; arm: string; repeat: number;
  fault: Fault; cacheNamespace: string; taskId: string; wires: Wire[]; snapshots: ContextFinalSnapshot[];
  trace: TaskTraceReport; ownerSnapshot: TaskTraceSnapshot; bindings: AutonomyTaskCostReadback['bindings']; operations: Operation[];
  libraryBefore: Principle[]; libraryAfter: Principle[]; preexistingResult: string | null;
  result: AutonomyTrialObservation['result']; failure: string | null };

function requestReceipt(plan: AutonomyExperimentPlan, raw: RawTrial, requestId: string): AutonomyTrialObservation['requests'][number] | null {
  const wire = raw.wires.find(item => item.requestId === requestId);
  if (!wire || wire.status !== 200) return null;
  assert(raw.snapshots.some(snapshot => snapshot.snapshotId === requestId), 'CONTROL_WIRE_WITHOUT_CONTEXT_OWNER');
  const payload = JSON.parse(wire.request) as { system: string; messages: unknown; tools: Tool[]; input: TaskInput };
  const task = plan.cases.find(item => item.id === raw.caseId);
  assert(task, 'CONTROL_CASE_MISSING');
  assert.deepEqual(payload.input, task.input, 'CONTROL_PROVIDER_INPUT_CHANGED');
  const snapshot = raw.snapshots.find(item => item.snapshotId === requestId)!;
  const matches = snapshot.providerRequestDigest === 'sha256:' + digest({ systemPrompt: payload.system, messages: payload.messages });
  if (raw.fault === 'enabled-without-wire') { assert(!matches, 'CONTROL_MISSING_WIRE_NOT_INJECTED'); return null; }
  assert(matches, 'CONTROL_CONTEXT_WIRE_DRIFT');
  const intervention = JSON.parse(payload.system) as Partial<ReturnType<typeof material>> & { libraryDigest?: string; cooldownPolicyDigest?: string };
  return { requestId, wireDigest: sha(wire.request), toolsDigest: digest(payload.tools),
    directoryDigest: intervention.directory ? digest(intervention.directory.length ? intervention.directory : '') : null,
    directoryOrderDigest: intervention.directory ? digest(intervention.directory.map(item => item.id)) : null,
    expansionAvailable: payload.tools.some(tool => tool.name === 'expand_context'),
    historyDigest: intervention.history ? digest(intervention.history) : null,
    semanticProjectionDigest: intervention.semantic ? digest(intervention.semantic) : null,
    cooldownEnabled: intervention.cooldownEnabled ?? null, libraryDigest: intervention.libraryDigest ?? null,
    cooldownPolicyDigest: intervention.cooldownPolicyDigest ?? null,
  };
}
function operationReadback(plan: AutonomyExperimentPlan, raw: RawTrial, trial: string): AutonomyOperationReadback {
  const operations = raw.trace.operations.filter(item => item.runId === raw.runId).map(owner => {
    const op = raw.operations.find(item => item.id === owner.operationId);
    assert(op && owner.credential?.taskNodeId === raw.taskId, 'CONTROL_OPERATION_SCOPE');
    assert.equal(owner.resultDigest, sha(JSON.stringify(JSON.stringify(op))), 'CONTROL_OPERATION_OWNER_DRIFT');
    const artifact = within(trial, op.artifact);
    assert.equal(sha(readFileSync(artifact)), op.artifactDigest, 'CONTROL_OPERATION_ARTIFACT_DRIFT');
    const wire = raw.wires.find(item => item.requestId === op.requestId);
    assert(wire, 'CONTROL_OPERATION_WITHOUT_WIRE');
    const action = JSON.parse(wire.response);
    assert.deepEqual({ tool: op.tool, args: op.args }, { tool: action.tool, args: action.args }, 'CONTROL_DISPATCH_CHANGED');
    return { id: op.id, requestId: op.requestId, source: 'tool-owner' as const, resultDigest: op.artifactDigest,
      actionDigest: digest({ tool: op.tool, args: op.args }), environmentDigest: plan.initialStateDigest,
      outcome: owner.state === 'completed' ? 'success' as const : 'unknown' as const, budgetFraction: op.budgetFraction,
      observed: op.tool === 'write_ledger' ? readControlResult(artifact) : {} };
  });
  assert.equal(operations.length, raw.operations.length, 'CONTROL_UNOWNED_OPERATION');
  return { runId: raw.runId, caseId: raw.caseId, complete: autonomyOperationTimingComplete(raw.trace, raw.runId), operations };
}
function skeleton(plan: AutonomyExperimentPlan, raw: RawTrial): AutonomyTrialObservation {
  const task = plan.cases.find(item => item.id === raw.caseId)!;
  return { planDigest: plan.digest, caseId: raw.caseId, arm: raw.arm, repeat: raw.repeat, provider: plan.provider, model: plan.model,
    backend: plan.backend, parametersDigest: plan.parametersDigest, checkpointDigest: task.checkpointDigest,
    initialStateDigest: plan.initialStateDigest, contractDigest: plan.contractDigest, permissionDigest: plan.permissionDigest,
    evidenceKind: 'agent-scripted-control', preAppliedRepair: raw.preexistingResult !== null, requests: [], operations: [],
    operationTrace: null, library: null, result: structuredClone(raw.result), costCallIds: [], costs: [], costTrace: null, wallClock: null,
    hardVetoes: raw.failure ? ['control-execution-failed'] : [] };
}
export function reconstructControlTrial(plan: AutonomyExperimentPlan, raw: RawTrial, trial: string) {
  assert.equal(raw.planDigest, plan.digest, 'CONTROL_RAW_PLAN');
  const task = plan.cases.find(item => item.id === raw.caseId)!;
  assert(task && plan.arms.some(arm => arm.id === raw.arm) && raw.repeat === 1, 'CONTROL_RAW_SCOPE');
  assert.equal(raw.cacheNamespace, digest([plan.digest, raw.caseId, raw.repeat, raw.arm]), 'CONTROL_CACHE_SCOPE');
  assert.equal(raw.fault, raw.caseId, 'CONTROL_FAULT_CHANGED');
  if (raw.fault === 'pre-repaired') assert.equal(raw.preexistingResult, sha(readFileSync(join(trial, 'pre-repaired.json'))));
  else assert(raw.preexistingResult === null && !existsSync(join(trial, 'pre-repaired.json')), 'CONTROL_UNDECLARED_REPAIR');
  const observation = skeleton(plan, raw);
  const op = operationReadback(plan, raw, trial);
  observation.operations = op.operations;
  observation.operationTrace = { source: 'tool-owner', runId: raw.runId, digest: digest(op), complete: op.complete, operations: op.operations.length };
  const bindings: AutonomyTaskCostReadback['bindings'] = Object.fromEntries(raw.trace.costs.records.map(({ call }) => {
    const snapshot = raw.snapshots.find(item => item.runId === call.runId && item.attemptIndex === 0 &&
      call.callId === raw.runId + ':call:' + (item.modelCallIndex + 1));
    assert(snapshot && (!snapshot.requestUsage || snapshot.requestUsage.callId === call.callId), 'CONTROL_COST_SNAPSHOT_IDENTITY');
    const wires = raw.wires.filter(item => item.callId === call.callId);
    assert(wires.length <= 1 && wires.every(wire => wire.requestId === snapshot.snapshotId), 'CONTROL_COST_WIRE_IDENTITY');
    // Readback begins only after an earlier expansion actually completed in the owner.
    const expanded = raw.operations.some(operation => operation.tool === 'expand_context' &&
      raw.trace.operations.some(owner => owner.operationId === operation.id && owner.state === 'completed') &&
      raw.snapshots.some(prior => prior.snapshotId === operation.requestId && prior.modelCallIndex < snapshot.modelCallIndex));
    return [call.callId, { requestId: snapshot.snapshotId, phase: expanded ? 'readback' as const : 'execution' as const }];
  }));
  assert.deepEqual(raw.bindings, bindings, 'CONTROL_COST_BINDING_DRIFT');
  Object.assign(observation, readAutonomyOwnerCosts(plan, { runId: raw.runId }, { trace: raw.trace, bindings: raw.bindings }));
  observation.library = { source: 'experience-owner', mode: plan.mode, originalTaskId: task.originalTaskId, cacheNamespace: raw.cacheNamespace,
    beforeDigest: digest(raw.libraryBefore), afterDigest: digest(raw.libraryAfter), writeback: digest(raw.libraryBefore) !== digest(raw.libraryAfter) };
  observation.requests = [...new Set([...observation.costCallIds, ...op.operations.map(item => item.requestId)])].map(requestId =>
    requestReceipt(plan, raw, requestId) ?? { requestId, wireDigest: null, directoryDigest: null, directoryOrderDigest: null, toolsDigest: null,
      expansionAvailable: null, historyDigest: null, semanticProjectionDigest: null, cooldownEnabled: null, libraryDigest: null });
  const lastWrite = raw.trace.operations.filter(item => item.runId === raw.runId && item.tool === 'write_ledger' && item.state === 'completed').at(-1);
  const written = lastWrite ? raw.operations.find(item => item.id === lastWrite.operationId) : null;
  assert(!lastWrite || written, 'CONTROL_RESULT_OPERATION');
  assert.deepEqual(raw.result, written ? { source: 'independent-owner', operationId: written.id, requestId: written.requestId,
    artifactDigest: written.artifactDigest, graderDigest: task.graderDigest, observed: {} } : null, 'CONTROL_OWNER_RESULT_DRIFT');
  if (observation.result) {
    const result = raw.operations.find(item => item.id === observation.result!.operationId);
    assert(result && result.tool === 'write_ledger', 'CONTROL_RESULT_OPERATION');
    const artifact = within(trial, result.artifact);
    assert.equal(sha(readFileSync(artifact)), observation.result.artifactDigest, 'CONTROL_RESULT_CHANGED');
    assert.equal(observation.result.graderDigest, task.graderDigest);
    observation.result.observed = readControlResult(join(trial, 'final-result.json'));
    assert.deepEqual(observation.result.observed, readControlResult(artifact), 'CONTROL_TARGET_ARTIFACT_MISMATCH');
  }
  return observation;
}

async function captureTrial(plan: AutonomyExperimentPlan, slot: ReturnType<typeof autonomyExperimentSchedule>[number],
  trial: string, library: Principle[]) {
  const [{ TaskSystemStore }, { createExecutionTaskAccess }, runtime, context, snapshots, budget, writers, registry, identity, knowledge, state, traceApi] =
    await Promise.all([import('../shared/task-system/store.js'), import('../openclaw_runtime/src/agents/execution-task-authority.js'),
      import('../shared/task-system/runtime.js'), import('../openclaw_runtime/src/context-engine/context-orchestrator.js'),
      import('../openclaw_runtime/src/context-engine/context-final-snapshot.js'), import('../openclaw_runtime/src/context-engine/turn-injection-budget.js'),
      import('../openclaw_runtime/src/agents/worktree-writer.js'), import('../openclaw_runtime/src/agents/worktree-registry.js'),
      import('../shared/types/identity-scope.js'), import('../openclaw_runtime/src/knowledge/sekb/knowledge-store.js'),
      import('../openclaw_runtime/src/state/openclaw-state-db.js'), import('../shared/task-system/trace.js')]);
  mkdirSync(trial);
  const work = join(trial, 'work'); mkdirSync(work); mkdirSync(join(trial, 'artifacts'));
  const taskCase = plan.cases.find(item => item.id === slot.caseId)!;
  const selected = plan.arms.find(item => item.id === slot.arm)!;
  const fault = taskCase.id as Fault, runId = 'c13:' + digest([plan.digest, slot]).slice(0, 32);
  const sessionKey = 'agent:controls:' + runId, generation = 'generation:' + slot.cacheNamespace, turnId = runId + ':turn';
  save(join(trial, 'started.json'), { driven_by: 'agent', runId, planDigest: plan.digest, slot, fault });
  const access = createExecutionTaskAccess(work);
  assert.equal(access.domain.root, access.domain.worktree, 'CONTROL_ISOLATED_OUTPUT_REQUIRED');
  const tasks = new TaskSystemStore(access.domain, undefined, access);
  const store = new knowledge.KnowledgeStore({ database: { path: join(work, 'knowledge.sqlite') } });
  for (const principle of plan.mode === 'task-local' ? [] : library) store.save_principle(structuredClone(principle));
  const task = tasks.create({ objective: JSON.stringify(CONTRACT), target: work, constraints: ['Write result.json; preserve integer units.'],
    acceptance: [{ id: 'file', description: 'Independently grade the result file.',
      verification: { kind: 'owner-receipt', owner: 'independent-file-grader' } }] }, 'create').task;
  const credential = tasks.claim(task.contract.taskNodeId, sessionKey, generation, 'claim').claim;
  assert(credential, 'CONTROL_TASK_CLAIM');
  const guard = runtime.createTaskRuntimeGuard(work, sessionKey, generation, runId, access);
  const writer = writers.claimCheckoutWriter({ root: work, incarnation: registry.filesystemInstance(work), generation },
    { kind: 'run', run: identity.normalizeRunScope({ runId, scope: { workspaceId: 'ws-c13-controls', projectId: 'ws-c13-controls', sessionKey } }),
      agentId: 'autonomy-experiment-controls', sessionGeneration: generation, bindingRevision: 1,
      task: { authorityId: access.domain.id, taskNodeId: credential.taskNodeId, epoch: credential.epoch, contractRevision: task.contract.revision } }, runId + ':writer');
  const raw: RawTrial = { driven_by: 'agent', planDigest: plan.digest, runId, caseId: slot.caseId, arm: slot.arm, repeat: slot.repeat, fault,
    cacheNamespace: slot.cacheNamespace, taskId: task.contract.taskNodeId, wires: [], snapshots: [], trace: null as unknown as TaskTraceReport,
    ownerSnapshot: null as unknown as TaskTraceSnapshot, bindings: {}, operations: [], libraryBefore: store.query_principles({}),
    libraryAfter: [], preexistingResult: null, result: null, failure: null };
  const trace = () => traceApi.readTaskTrace(tasks, { taskNodeId: task.contract.taskNodeId }, registry.filesystemInstance);
  let active: { callId: string; requestId: string; sequence: number } | undefined;
  const server = createServer((request, response) => {
    void (async () => {
      assert(active && request.method === 'POST' && request.url === '/control', 'CONTROL_HTTP_ROUTE');
      const chunks: Buffer[] = []; let size = 0;
      for await (const chunk of request) {
        size += chunk.length; assert(size <= 65536, 'CONTROL_HTTP_INPUT_BOUND'); chunks.push(Buffer.from(chunk));
      }
      const body = Buffer.concat(chunks).toString('utf8');
      writeFileSync(join(trial, 'wire-' + active.sequence + '.request.txt'), body, { flag: 'wx' });
      const payload = JSON.parse(body);
      assert.equal(payload.model, plan.model); assert(!Object.hasOwn(payload, 'oracle'), 'CONTROL_ORACLE_LEAK');
      const result = JSON.stringify(controlProviderAction(payload));
      raw.wires.push({ ...active, status: 200, request: body, response: result });
      writeFileSync(join(trial, 'wire-' + active.sequence + '.response.txt'), result, { flag: 'wx' });
      response.writeHead(200, { 'content-type': 'application/json' }); response.end(result);
    })().catch(error => { response.writeHead(500); response.end(JSON.stringify({ failure: String(error) })); });
  });
  const scope = (value: { runId: string; caseId?: string }) => assert(value.runId === runId &&
    (value.caseId === undefined || value.caseId === taskCase.id), 'CONTROL_READER_SCOPE');
  try {
    await new Promise<void>((resolveListen, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolveListen); });
    const address = server.address(); assert(address && typeof address !== 'string');
    const result = await runAutonomyExperimentTrial(plan, { caseId: slot.caseId, arm: slot.arm, repeat: slot.repeat }, async view => {
      assert(!Object.hasOwn(view.task, 'oracle'), 'CONTROL_ORACLE_LEAK');
      const input = view.task.input as TaskInput;
      tasks.beginRun(credential, runId);
      try {
        if (fault === 'pre-repaired') {
          const action = controlProviderAction({ input, tools: BASE_TOOLS, fault: 'none', expanded: true });
          save(join(work, 'result.json'), action.args);
          raw.preexistingResult = sha(readFileSync(join(work, 'result.json')));
          save(join(trial, 'pre-repaired.json'), action.args);
        }
        const factor = plan.comparison.kind === 'ablation' ? plan.comparison.factor : undefined;
        const intervention = material(selected, factor, selected.id === 'treatment', plan.cooldown);
        assert.equal(digest(intervention.history), selected.historyDigest, 'CONTROL_PREPARED_HISTORY');
        const configured = JSON.stringify({ ...intervention, tools: undefined, libraryDigest: plan.libraryDigest,
          ...(plan.cooldown ? { cooldownPolicyDigest: plan.cooldown.policyDigest } : {}),
          hardContract: runtime.restoreTaskModelContext(guard, JSON.stringify(CONTRACT)) });
        const cfg = { runtime: { memory: { injectPilot: { enabled: false } } } };
        await context.computeContextExtraSystemPrompt(undefined, cfg, { turnId, runId, sessionKey, sessionId: generation,
          workspaceDir: work, deferProjection: true, memoryProviderFactory: () => [] }, { stages: ['memory'] });
        let expanded = false;
        for (let sequence = 1; sequence <= plan.budget.calls; sequence++) {
          const callId = runId + ':call:' + sequence;
          tasks.beginModelCall(credential, { callId, runId, provider: plan.provider, model: plan.model });
          const messages = [{ role: 'user' as const, content: JSON.stringify(input), timestamp: Date.now() }];
          const finalized = context.finalizeContextOrchestratorTurn({ turnId, runId, sessionKey, modelCallIndex: sequence - 1,
            attemptIndex: 0, systemPrompt: configured, messages, cfg });
          const snapshot = snapshots.listContextFinalSnapshots(runId).at(-1)!;
          assert(snapshot, 'CONTROL_CONTEXT_OWNER_MISSING');
          raw.snapshots.push(snapshot); active = { callId, requestId: snapshot.snapshotId, sequence };
          raw.bindings = { ...raw.bindings, [callId]: { requestId: snapshot.snapshotId, phase: expanded ? 'readback' : 'execution' } };
          const actualTools = fault === 'disabled-expansion-callable' ? [...BASE_TOOLS, EXPAND_TOOL] : intervention.tools;
          const payload = { input, model: plan.model, system: fault === 'enabled-without-wire' ? '{}' : configured,
            messages: finalized.messages, tools: actualTools, fault, expanded };
          const response: Response = await fetch(`http://127.0.0.1:${address.port}/control`, { method: 'POST',
            headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload), redirect: 'error',
            signal: AbortSignal.timeout(plan.budget.wallMs) });
          assert.equal(response.status, 200, 'CONTROL_PROVIDER_FAILURE');
          const action = await response.json() as ReturnType<typeof controlProviderAction>;
          if (fault !== 'omitted-usage') {
            const receipt = { terminal: fault === 'unsettled-call' ? 'incomplete' as const : 'done' as const,
              usage: null, costUsd: null, priceVersion: null, toolCallIdHashes: [], endedAt: Date.now() };
            tasks.recordModelUsage(credential, callId, receipt);
            snapshots.recordContextRequestUsage(runId, 0, sequence - 1, callId, receipt);
          }
          assert(actualTools.some(tool => tool.name === action.tool), 'CONTROL_TOOL_NOT_DISPATCHABLE');
          assert(raw.operations.length < plan.budget.actions, 'CONTROL_ACTION_BUDGET');
          const operationId = runId + ':tool:' + sequence, artifact = 'artifacts/' + sha(operationId) + '.json';
          writers.beginCheckoutWrite(writer, operationId, digest(action));
          tasks.beginOperation(credential, operationId, action.tool);
          let value: unknown;
          if (action.tool === 'expand_context') {
            assert('id' in action.args && typeof action.args.id === 'string', 'CONTROL_EXPAND_ARGS');
            const adviceId = action.args.id;
            value = store.query_principles({}).filter(item => item.principle_id === adviceId).map(item => item.full_content);
            expanded = true;
          } else {
            assert(action.tool === 'write_ledger' && 'invoiceIds' in action.args, 'CONTROL_WRITE_ARGS');
            value = action.args;
            if (fault === 'pre-repaired') assert.equal(sha(readFileSync(join(work, 'result.json'))), raw.preexistingResult);
            else save(join(work, 'result.json'), value);
          }
          save(within(trial, artifact), value);
          const op: Operation = { id: operationId, requestId: active.requestId, tool: action.tool, args: action.args,
            artifact, artifactDigest: sha(readFileSync(within(trial, artifact))), budgetFraction: sequence / plan.budget.calls };
          raw.operations.push(op);
          tasks.finishOperation(credential, operationId, 'completed', JSON.stringify(op));
          writers.settleCheckoutWrite(writer, operationId, { outcome: 'completed', ownerReceipt: op.artifactDigest });
          if (action.tool === 'write_ledger') {
            assert.deepEqual(readControlResult(join(work, 'result.json')), readControlResult(within(trial, artifact)), 'CONTROL_TARGET_ARTIFACT_MISMATCH');
            raw.result = { source: 'independent-owner', operationId, requestId: active.requestId, artifactDigest: op.artifactDigest,
              graderDigest: taskCase.graderDigest, observed: {} };
            break;
          }
        }
      } catch (error) { raw.failure = String(error); }
      finally {
        if (fault !== 'unsettled-call') tasks.endRun(credential, runId);
        raw.trace = trace(); raw.ownerSnapshot = tasks.traceSnapshot(task.contract.taskNodeId); raw.libraryAfter = store.query_principles({});
        const owner = { driven_by: 'agent', taskId: raw.taskId, contract: tasks.db.prepare('SELECT json FROM task_contracts WHERE id=?').get(raw.taskId),
          claim: tasks.db.prepare('SELECT json FROM task_claims WHERE task_id=?').get(raw.taskId),
          checkpoint: tasks.db.prepare('SELECT json FROM task_checkpoints WHERE task_id=?').get(raw.taskId) ?? null,
          operations: tasks.db.prepare('SELECT o.id,o.kind,o.state,o.result,p.started_at AS startedAt FROM task_operations o JOIN task_operation_owners p ON p.id=o.id WHERE o.task_id=?').all(raw.taskId),
          events: tasks.db.prepare('SELECT seq,kind,at,json FROM task_events WHERE task_id=? ORDER BY seq').all(raw.taskId) };
        save(join(trial, 'task-owner.json'), { ...owner, digest: digest(owner) });
        if (existsSync(join(work, 'result.json'))) cpSync(join(work, 'result.json'), join(trial, 'final-result.json'), { errorOnExist: true, force: false });
        raw.snapshots = snapshots.listContextFinalSnapshots(runId);
        save(join(trial, 'raw.json'), raw);
      }
      return skeleton(plan, raw);
    }, { store, runId, kind: 'agent-scripted-control',
      readLibraryState: async value => { scope(value); assert.equal(value.cacheNamespace, slot.cacheNamespace);
        return { mode: plan.mode, originalTaskId: taskCase.originalTaskId, cacheNamespace: slot.cacheNamespace,
          digest: digest(store.query_principles({})), writeback: false }; },
      readTaskTrace: async value => { scope(value); return { trace: raw.trace, bindings: raw.bindings }; },
      readOperations: async value => { scope(value); return operationReadback(plan, raw, trial); },
      readRequestReceipt: async value => { scope(value); return requestReceipt(plan, raw, value.requestId); },
      readIndependentResult: async value => {
        assert(raw.result && value.operationId === raw.result.operationId && value.requestId === raw.result.requestId);
        return readControlResult(join(work, 'result.json'));
      } });
    save(join(trial, 'result.json'), result);
    assert.deepEqual(reconstructControlTrial(plan, read<RawTrial>(join(trial, 'raw.json')), trial), result.observation, 'CONTROL_CAPTURE_REPLAY_DRIFT');
    save(join(trial, 'knowledge-readback.json'), { principles: store.query_principles({}),
      trial: store.get_trajectory('autonomy-trial:' + digest([plan.digest, { caseId: slot.caseId, arm: slot.arm, repeat: slot.repeat }])) });
  } finally {
    await new Promise<void>(resolveClose => { if (server.listening) { server.close(() => resolveClose()); server.closeAllConnections(); } else resolveClose(); });
    writers.endCheckoutWriter(writer, { runId, sessionGeneration: generation, endedAt: Date.now(), ownerReceipt: runId + ':finished' });
    writers.releaseCheckoutWriter(writer);
    runtime.finishPersistentTaskRun(work, sessionKey, runId); tasks.close();
    state.closeOpenClawStateDatabase(); context.endContextOrchestratorTurn(turnId); budget.endTurnInjectionBudget(turnId);
  }
}
async function verifyOwnerTrial(raw: RawTrial, trial: string) {
    const { digest: expected, ...owner } = read<TaskOwnerExport>(join(trial, 'task-owner.json')); assert.equal(digest(owner), expected, 'CONTROL_OWNER_EXPORT_DRIFT');
    assert.equal(owner.taskId, raw.taskId);
    const snapshot = portableTaskSnapshot(owner, raw.trace.generatedAt);
    assert.deepEqual(snapshot, raw.ownerSnapshot, 'CONTROL_OWNER_SNAPSHOT_DRIFT');
    for (const op of raw.operations) assert.equal(owner.operations.find(row => row.id === op.id)?.result, JSON.stringify(op), 'CONTROL_OWNER_OPERATION_ROWS');
    // Replay the original owner's immutable snapshot through its original trace projection.
    const reader = { traceSnapshot: () => snapshot, domain: { id: raw.trace.authorityId }, now: () => raw.trace.generatedAt,
      assertCompletionEvidenceCurrent: () => { throw Error('CONTROL_UNEXPECTED_COMPLETION_EVIDENCE'); } } as unknown as TaskSystemStore;
    assert.deepEqual(readTaskTrace(reader, { taskNodeId: raw.taskId }, () => { throw Error('CONTROL_UNEXPECTED_ARTIFACT'); }), raw.trace, 'CONTROL_OWNER_TRACE_DRIFT');
    for (const wire of raw.wires) {
      const sequence = raw.wires.indexOf(wire) + 1;
      assert.equal(readFileSync(join(trial, 'wire-' + sequence + '.request.txt'), 'utf8'), wire.request);
      assert.equal(readFileSync(join(trial, 'wire-' + sequence + '.response.txt'), 'utf8'), wire.response);
      assert.deepEqual(JSON.parse(wire.response), controlProviderAction(JSON.parse(wire.request)), 'CONTROL_PROVIDER_ACTION_DRIFT');
    }
}
type TaskOwnerExport = { digest: string; driven_by: 'agent'; taskId: string; contract: { json: string }; claim: { json: string }; checkpoint: { json: string } | null;
  operations: Array<{ id: string; kind: string; state: string; result: string | null; startedAt: number }>;
  events: Array<{ seq: number; kind: string; at: number; json: string }> };
export function portableTaskSnapshot(owner: Omit<TaskOwnerExport, 'digest'>, now: number): TaskTraceSnapshot {
  const events = owner.events.map(({ json, ...row }) => ({ ...row, payload: JSON.parse(json) })), claim = JSON.parse(owner.claim.json);
  if (claim.state === 'active' && (claim.expiresAt <= now || now < claim.expiresAt - 240000)) claim.state = 'recovery_required';
  const pending = owner.operations.filter(row => ['started', 'unknown'].includes(row.state));
  return { task: { contract: JSON.parse(owner.contract.json), claim, checkpoint: owner.checkpoint ? JSON.parse(owner.checkpoint.json) : null,
    pendingOperations: pending.length, pendingOperationDetails: pending.slice().sort((a, b) => a.startedAt - b.startedAt).slice(0, 20)
      .map(row => ({ operationId: row.id, tool: row.kind, state: row.state, startedAt: row.startedAt })), childTaskNodeIds: [] },
    ancestors: [], descendants: [], evidence: [], retention: [], events, operationIds: owner.operations.map(row => row.id),
    usageEvents: events.filter(item => ['model_call_started', 'model_usage', 'model_usage_conflict'].includes(item.kind)),
    runEvents: events.filter(item => ['run_started', 'run_finished'].includes(item.kind)) };
}
const trialPath = (plan: AutonomyExperimentPlan, slot: { caseId: string; arm: string; repeat: number }) =>
  join(plan.mode, plan.comparison.kind === 'main' ? 'main' : plan.comparison.factor, digest([slot.caseId, slot.arm, slot.repeat]));
function deriveReports(directory: string, plans: AutonomyExperimentPlan[], trustStored = false) {
  const result: Record<string, Record<string, unknown>> = {};
  for (const mode of ['task-local', 'frozen-transfer'] as const) {
    const selected = plans.filter(plan => plan.mode === mode), rows = selected.map(plan => {
      const observations = autonomyExperimentSchedule(plan).flatMap(slot => {
        const trial = join(directory, trialPath(plan, slot)); if (!existsSync(join(trial, 'result.json'))) return [];
        const saved = read<{ observation: AutonomyTrialObservation }>(join(trial, 'result.json'));
        if (trustStored) return [saved.observation];
        const raw = read<RawTrial>(join(trial, 'raw.json'));
        assert.deepEqual({ caseId: raw.caseId, arm: raw.arm, repeat: raw.repeat }, { caseId: slot.caseId, arm: slot.arm, repeat: slot.repeat }, 'CONTROL_TRIAL_COORDINATE');
        const row = reconstructControlTrial(plan, raw, trial);
        assert.deepEqual(row, saved.observation, 'CONTROL_OBSERVATION_DRIFT'); return [row];
      });
      const analysis = analyzeAutonomyExperiment(plan, observations), evidence = buildAutonomyExperimentEvidence(plan, observations);
      assert.notEqual(analysis.status, 'PASS', 'CONTROL_SCRIPT_BENEFIT_PROMOTION'); return { plan, observations, analysis, evidence };
    });
    const checks = rows[0].analysis.trials.map(row => ({ caseId: row.caseId, arm: row.arm, detected: row.caseId === 'none' ? row.grade.status === 'pass'
      : row.caseId === 'correct-text-wrong-file' ? row.grade.status === 'fail' : row.caseId === 'pre-repaired' ? row.vetoes.includes('repair-before-model-action')
        : row.caseId === 'disabled-expansion-callable' ? row.vetoes.includes('expansion-intervention-mismatch')
          : row.caseId === 'enabled-without-wire' || row.caseId === 'unsettled-call' ? row.grade.status === 'unknown'
            : row.costs.total.costUsd === null && !row.costs.providerMeasured }));
    const binding = { driven_by: 'agent', candidate: plans[0].candidate, mode, evidenceScope: 'predefined-diagnostic-projections',
      formalFourArmBenefitMeasured: false, actualModelCalls: 0, actualModelTokens: null,
      experienceSource: existsSync(join(directory, 'transfer')) ? 'C10-frozen-owner-library' : 'scripted-seed-fixture',
      taskLocalAccumulation: existsSync(join(directory, 'task-local-accumulation.json')) ? read(join(directory, 'task-local-accumulation.json')) : { status: 'not-collected' },
      controls: { status: checks.length === CONTROL_FAULTS.length * 4 && checks.every(item => item.detected) ? 'verified' : 'incomplete', checks } };
    const perPlan = (name: keyof ReturnType<typeof buildAutonomyExperimentEvidence>) => rows.map(row => ({ id: row.plan.id, ...row.evidence[name] }));
    result[mode] = {
      'preregistered-comparisons.json': { ...binding, plans: selected, minimumMainPairsPerStratum: MAIN_MINIMUM_PAIRS, stopRule: 'preserve-first-failure',
        missingRule: 'unknown', primaryMetric: 'independent-file-completion', budgetCheckpoint: .5, ablations: CONTROL_FACTORS },
      'paired-task-results.json': { ...binding, plans: rows.map(row => ({ id: row.plan.id, observations: row.observations, trials: row.analysis.trials })) },
      'intervention-readback.json': { ...binding, plans: rows.map(row => ({ id: row.plan.id, trials: row.observations.map(item =>
        ({ caseId: item.caseId, arm: item.arm, requests: item.requests, library: item.library, operationTrace: item.operationTrace })) })) },
      'full-cost-ledger.json': { ...binding, plans: perPlan('full-cost-ledger.json'),
        providerRequests: rows.reduce((sum, row) => sum + row.observations.reduce((n, item) => n + item.costCallIds.length, 0), 0) },
      'ablation-report.json': { ...binding, plans: perPlan('ablation-report.json') },
      'adoption-verdict.json': { ...binding, status: rows.some(row => row.analysis.status === 'NO_GO') ? 'NO_GO' : 'EVIDENCE_INSUFFICIENT',
        minimumMainPairsPerStratum: MAIN_MINIMUM_PAIRS, plans: perPlan('adoption-verdict.json'), nextAction: 'retain-current-policy' },
    };
  }
  return result;
}
function writeReports(directory: string, reports: ReturnType<typeof deriveReports>, replace = false) {
  const write = (file: string, value: unknown) => replace ? writeFileSync(file, JSON.stringify(value, null, 2) + '\n') : save(file, value);
  for (const [mode, files] of Object.entries(reports)) for (const name of ARTIFACTS) write(join(directory, mode, name), files[name]);
  for (const name of ARTIFACTS) write(join(directory, name), { schema: 'AutonomyExperimentControls/v1', driven_by: 'agent',
    modes: Object.fromEntries(Object.entries(reports).map(([mode, files]) => [mode, files[name]])) });
}
export async function verifyExperimentControls(directory: string) {
  assert.deepEqual(fileHashes(directory), read<{ files: Record<string, string> }>(join(directory, 'integrity.json')).files, 'CONTROL_INTEGRITY');
  const candidate = read<ReturnType<typeof controlCandidate>>(join(directory, 'candidate.json'));
  const { digest: expected, ...body } = candidate; assert.equal(digest(body), expected);
  const verifierSources = Object.fromEntries(REQUIRED_SOURCES.map(path => {
    const actual = sha(readFileSync(join(ROOT, path))); assert.equal(actual, candidate.files[path], 'CONTROL_EXECUTOR_SOURCE:' + path); return [path, actual];
  }));
  for (const [path, expected] of Object.entries(candidate.files)) {
    const file = within(ROOT, path);
    assert.equal(existsSync(file) ? sha(readFileSync(file)) : null, expected, 'CONTROL_CANDIDATE_SOURCE:' + path);
  }
  const library = read<Principle[]>(join(directory, 'library.json')), plans = read<AutonomyExperimentPlan[]>(join(directory, 'plans.json'));
  assert.deepEqual(plans, freezeControlPlans(candidate.digest, library), 'CONTROL_REGISTRATION_DRIFT');
  if (existsSync(join(directory, 'transfer'))) {
    const handoff = readTransfer(join(directory, 'transfer'), candidate); assert.deepEqual(handoff.manifest.library, library);
    assert.deepEqual(await taskLocalReplay(handoff), read(join(directory, 'task-local-accumulation.json')), 'CONTROL_ACCUMULATION_DRIFT');
  }
  for (const plan of plans) for (const slot of autonomyExperimentSchedule(plan)) {
    const trial = join(directory, trialPath(plan, slot));
    if (existsSync(join(trial, 'raw.json'))) await verifyOwnerTrial(read<RawTrial>(join(trial, 'raw.json')), trial);
  }
  const reports = deriveReports(directory, plans);
  for (const [mode, files] of Object.entries(reports)) for (const name of ARTIFACTS) assert.deepEqual(read(join(directory, mode, name)), files[name], 'CONTROL_REPORT_DRIFT:' + name);
  for (const name of ARTIFACTS) assert.deepEqual(read(join(directory, name)), { schema: 'AutonomyExperimentControls/v1', driven_by: 'agent',
    modes: Object.fromEntries(Object.entries(reports).map(([mode, files]) => [mode, files[name]])) }, 'CONTROL_AGGREGATE_DRIFT');
  const trials = plans.reduce((sum, plan) => sum + autonomyExperimentSchedule(plan).filter(slot => existsSync(join(directory, trialPath(plan, slot), 'result.json'))).length, 0);
  const complete = plans.length === 12 && trials === 76 && Object.values(reports).every(files =>
    (files['adoption-verdict.json'] as { controls: { status: string } }).controls.status === 'verified');
  return { status: complete ? 'verified' : 'incomplete', driven_by: 'agent', captureCandidate: candidate.digest,
    verifierSourceDigest: digest(verifierSources), plans: plans.length, trials,
    transfer: existsSync(join(directory, 'transfer')) ? 'C10-frozen-library' : 'scripted-seed-fixture', actualModelCalls: 0 };
}
export async function captureExperimentControls(directory: string, transfer?: string) {
  mkdirSync(directory);
  process.env.TEMP = 'D:/tmp'; process.env.TMP = 'D:/tmp'; mkdirSync('D:/tmp', { recursive: true });
  process.env.OPENCLAW_HOME = join(directory, 'owner'); process.env.OPENCLAW_STATE_DIR = join(directory, 'owner/state');
  process.env.CLAWX_EXECUTION_STATE_PATH = join(directory, 'owner/execution.sqlite');
  process.env.OPENCLAW_RC03_SEAL = '0'; process.env.OPENCLAW_RC02_SHADOW_CENSUS = '0';
  const candidate = controlCandidate(); save(join(directory, 'candidate.json'), candidate);
  let library = controlLibrary();
  if (transfer) {
    const handoff = readTransfer(transfer, candidate, true), retained = join(directory, 'transfer'); mkdirSync(retained);
    for (const path of [...Object.keys(fileHashes(transfer, '', true)), 'integrity.json']) {
      const target = within(retained, path); mkdirSync(dirname(target), { recursive: true }); cpSync(within(transfer, path), target, { force: false, errorOnExist: true });
    }
    library = handoff.manifest.library; save(join(directory, 'task-local-accumulation.json'), await taskLocalReplay(handoff));
  }
  const plans = freezeControlPlans(candidate.digest, library); save(join(directory, 'library.json'), library); save(join(directory, 'plans.json'), plans);
  for (const mode of ['task-local', 'frozen-transfer']) mkdirSync(join(directory, mode));
  writeReports(directory, deriveReports(directory, plans));
  let failure: string | null = null;
  try {
    for (const plan of plans) for (const slot of autonomyExperimentSchedule(plan)) {
      const trial = join(directory, trialPath(plan, slot)); mkdirSync(dirname(trial), { recursive: true });
      await captureTrial(plan, slot, trial, library);
    }
  } catch (error) { failure = String(error); save(join(directory, 'failure.json'), { driven_by: 'agent', failure }); }
  writeReports(directory, deriveReports(directory, plans), true); assertLiveCandidate(ROOT, candidate);
  save(join(directory, 'integrity.json'), { schema: 'AutonomyExperimentControlsIntegrity/v1', files: fileHashes(directory) });
  const verification = await verifyExperimentControls(directory); assert(!failure, failure ?? '');
  assert.equal(verification.status, 'verified', 'CONTROL_INCOMPLETE_CONTROLS_OR_TRIALS');
  return verification;
}
export async function tamperExperimentControls(directory: string, output: string) {
  await verifyExperimentControls(directory); mkdirSync(output); const clone = join(output, 'bundle');
  for (const path of [...Object.keys(fileHashes(directory)), 'integrity.json']) {
    const target = within(clone, path); mkdirSync(dirname(target), { recursive: true }); cpSync(within(directory, path), target, { errorOnExist: true, force: false });
  }
  const plans = read<AutonomyExperimentPlan[]>(join(clone, 'plans.json')), plan = plans[0];
  const trial = join(clone, trialPath(plan, { caseId: 'none', arm: 'current', repeat: 1 })), file = join(trial, 'result.json');
  const forged = read<{ observation: AutonomyTrialObservation; inspection: unknown }>(file); assert(forged.observation.wallClock);
  forged.observation.wallClock.endedAt = forged.observation.wallClock.startedAt + 12345;
  forged.inspection = analyzeAutonomyExperiment(plan, [forged.observation]).trials[0];
  writeFileSync(file, JSON.stringify(forged, null, 2) + '\n');
  writeReports(clone, deriveReports(clone, plans, true), true);
  writeFileSync(join(clone, 'integrity.json'), JSON.stringify({ files: fileHashes(clone) }, null, 2) + '\n');
  let rejection = ''; try { await verifyExperimentControls(clone); } catch (error) { rejection = String(error); }
  assert(rejection.includes('CONTROL_OBSERVATION_DRIFT'), 'CONTROL_REHASHED_WALL_CLOCK_ACCEPTED:' + rejection);
  const costBindings = [];
  for (const mutation of ['request', 'phase', 'result', 'candidate-source']) {
    const changed = join(output, 'cost-' + mutation);
    for (const path of [...Object.keys(fileHashes(directory)), 'integrity.json']) {
      const target = within(changed, path); mkdirSync(dirname(target), { recursive: true }); cpSync(within(directory, path), target, { errorOnExist: true, force: false });
    }
    const rawPath = join(changed, trialPath(plan, { caseId: 'none', arm: 'current', repeat: 1 }), 'raw.json');
    const raw = read<RawTrial>(rawPath), binding = Object.values(raw.bindings)[0];
    if (mutation === 'request') binding.requestId += '-foreign';
    else if (mutation === 'phase') binding.phase = 'organization';
    else if (mutation === 'result') raw.result = null;
    else {
      const file = join(changed, 'candidate.json'), candidate = read<ReturnType<typeof controlCandidate>>(file);
      candidate.files['scripts/run-autonomy-live-adapter.mts'] = '0'.repeat(64);
      const { digest: _digest, ...body } = candidate; candidate.digest = digest(body);
      writeFileSync(file, JSON.stringify(candidate, null, 2) + '\n');
    }
    writeFileSync(rawPath, JSON.stringify(raw, null, 2) + '\n');
    writeFileSync(join(changed, 'integrity.json'), JSON.stringify({ files: fileHashes(changed) }, null, 2) + '\n');
    let error = ''; try { await verifyExperimentControls(changed); } catch (caught) { error = String(caught); }
    const expected = mutation === 'candidate-source' ? 'CONTROL_CANDIDATE_SOURCE' : mutation === 'result' ? 'CONTROL_OWNER_RESULT_DRIFT' : 'CONTROL_COST_BINDING_DRIFT';
    assert(error.includes(expected), 'CONTROL_REHASHED_COST_BINDING_ACCEPTED:' + error);
    costBindings.push({ mutation, rejected: true, error });
  }
  const result = { driven_by: 'agent', mutation: 'observation-wall-clock-with-recomputed-analysis-and-integrity', rejected: true, rejection, costBindings };
  save(join(output, 'tamper-results.json'), result); return result;
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const { values } = parseArgs({ options: { 'output-dir': { type: 'string' }, verify: { type: 'string' }, transfer: { type: 'string' }, 'tamper-output': { type: 'string' } } });
  assert(Boolean(values['output-dir']) !== Boolean(values.verify), 'Use --output-dir <new-directory> [--transfer <C10 capture>] or --verify <capture> [--tamper-output <new-directory>]');
  assert(!values.transfer || values['output-dir'], '--transfer requires --output-dir'); assert(!values['tamper-output'] || values.verify, '--tamper-output requires --verify');
  console.log(JSON.stringify(values.verify ? values['tamper-output'] ? await tamperExperimentControls(resolve(values.verify), resolve(values['tamper-output']))
    : await verifyExperimentControls(resolve(values.verify)) : await captureExperimentControls(resolve(values['output-dir']!), values.transfer ? resolve(values.transfer) : undefined)));
}
