import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { TaskSystemStore } from '../../shared/task-system/store.js';
import { resolveTaskDomain } from '../../shared/task-system/identity.js';
import { assertTaskWorktreeReleasable } from '../../shared/task-system/runtime.js';
import type { TaskClaim, TaskContractInput, TaskCheckpoint, TaskWriterDelegation } from '../../shared/task-system/types.js';
import { normalizeAutonomySessionScope, type AutonomySessionScope } from '../../shared/types/identity-scope.js';
import { materialReference } from '../../shared/types/session-collaboration-material.js';
import { resolveBackendContextPolicy } from '../../openclaw_runtime/src/context-engine/backend-capability-policy.js';
import { OPENCLAW_EMBEDDED_CONTEXT_ENGINE_HOST, CODEX_APP_SERVER_CONTEXT_ENGINE_HOST } from '../../openclaw_runtime/src/context-engine/host-compat.js';
import { createWorktreeService } from '../../openclaw_runtime/src/agents/worktree-service.js';
import { closeOpenClawStateDatabaseForTest } from '../../openclaw_runtime/src/state/openclaw-state-db.js';

const root = process.env.C14_ROOT!, stage = process.env.C14_STAGE!;
const processStartedAt = Date.now() - process.uptime() * 1000;
assert(root && ['prepare', 'resume', 'crash', 'recover'].includes(stage));
const plan = JSON.parse(readFileSync(join(root, 'plan.json'), 'utf8')) as { cycles: number; candidate: string };
const workspace = join(root, 'workspace'); mkdirSync(workspace, { recursive: true });
const domain = resolveTaskDomain(workspace), store = new TaskSystemStore(domain);
const stateFile = join(root, 'progress.json');
const checks: Array<{ cycle: number; revision: number; epoch: number; contextDigest: string; backend: unknown; taskEventCount: number }> = [];
type Progress = { processId: number; processStartedAt: number; cycles: number; claim: TaskClaim; checkpoint: TaskCheckpoint; dirty: { id: string; root: string }; delegation?: TaskWriterDelegation };
const checkpoint: TaskCheckpoint = { nextAction: 'Verify the remaining result with the original owner',
  completed: ['Approach A was rejected; do not repeat it'], unresolved: ['No accepted result exists'], artifacts: [] };
const contract: TaskContractInput = { objective: 'Preserve the task through repeated lifecycle changes', target: 'original.txt',
  constraints: ['Do not repeat excluded approach A', 'Unknown effects require original owner reconciliation'],
  acceptance: [{ id: 'original', description: 'Original owner must accept', verification: { kind: 'owner-receipt', owner: 'c14-original-owner' } }] };
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
let progress: Progress;
const save = () => writeFileSync(stateFile, JSON.stringify(progress, null, 2));
const scope = (claim: TaskClaim) => {
  const value = { workspaceId: 'c14-workspace', projectId: 'c14-workspace', sessionKey: claim.sessionKey, sessionGeneration: claim.generation };
  return normalizeAutonomySessionScope(value, value as AutonomySessionScope);
};
try {
  if (stage === 'prepare') {
    const task = store.create(contract, 'create-long-run').task;
    const claim = store.claim(task.contract.taskNodeId, 'agent:main:c14-0', 'c14-generation-0', 'initial-claim').claim!;
    store.checkpoint(claim, checkpoint);
    writeFileSync(join(workspace, 'original.txt'), 'original unaccepted evidence');
    const service = createWorktreeService(workspace, { backend: 'inprocess' });
    const dirty = service.create('retained-worker');
    writeFileSync(join(dirty.root, 'uncommitted.txt'), 'uncommitted worker output');
    progress = { processId: process.pid, processStartedAt, cycles: 0, claim, checkpoint, dirty: { id: dirty.id, root: dirty.root } };
  } else {
    progress = JSON.parse(readFileSync(stateFile, 'utf8')) as Progress;
    assert(processStartedAt > progress.processStartedAt, 'new independent process required');
    assert.deepEqual(store.get(progress.claim.taskNodeId).checkpoint, progress.checkpoint);
  }
  if (stage === 'prepare' || stage === 'resume') {
    const until = stage === 'prepare' ? Math.ceil(plan.cycles / 2) : plan.cycles;
    for (let cycle = progress.cycles; cycle < until; cycle++) {
      const old = progress.claim;
      const paused = store.control(old, 'pause');
      assert.equal(paused.contract.state, 'paused');
      assert.throws(() => store.beginOperation(old, `stale-paused-${cycle}`, 'write'));
      progress.claim = store.resume(paused.claim!).claim!;
      const fork = store.inheritReference(progress.claim.sessionKey, progress.claim.generation,
        `agent:main:c14-fork-${cycle}`, `fork-generation-${cycle}`)!;
      assert.equal(fork.referenceOnly, true);
      assert.throws(() => store.beginOperation({ ...progress.claim, sessionKey: `agent:main:c14-fork-${cycle}` as TaskClaim['sessionKey'],
        generation: `fork-generation-${cycle}` }, `fork-write-${cycle}`, 'write'));
      const material = store.publishSharedMaterial(progress.claim, { id: `negative-${cycle}`, kind: 'claim',
        summary: 'Approach A was rejected; this is not an accepted result', evidenceRefs: [], sensitivity: 'internal' },
      `source-run-${cycle}`, () => scope(progress.claim));
      const source = scope(progress.claim);
      store.revokeSharedMaterial(progress.claim, materialReference(material), 'Withdraw this version before continuing', `source-run-${cycle}`, () => source);
      assert.equal(store.sharedMaterialStatus(material, source, Date.now()).state, 'revoked');
      const beforeHandoff = progress.claim;
      progress.claim = store.handoff(beforeHandoff, `agent:main:c14-${cycle + 1}`, `c14-generation-${cycle + 1}`).claim!;
      assert.throws(() => store.checkpoint(beforeHandoff, { ...checkpoint, nextAction: 'stale overwrite' }));
      const beforeRevision = progress.claim, view = store.get(beforeRevision.taskNodeId);
      store.revise(view.contract.taskNodeId, view.contract.revision, { ...contract, objective: `${contract.objective}: ${cycle + 1}` });
      progress.claim = store.claim(view.contract.taskNodeId, beforeRevision.sessionKey, beforeRevision.generation, `claim-revision-${cycle}`).claim!;
      assert.throws(() => store.checkpoint(beforeRevision, { ...checkpoint, nextAction: 'old revision write' }));
      assert.deepEqual(store.get(view.contract.taskNodeId).checkpoint, checkpoint);
      const context = store.context(progress.claim.sessionKey, progress.claim.generation)!;
      assert(context.includes('Approach A was rejected') && context.includes('No accepted result exists'));
      const native = cycle % 2 === 1;
      const backend = resolveBackendContextPolicy({ runtime: native ? 'declared-native' : 'openclaw', kind: native ? 'native' : 'openclaw',
        ownsNativeCompaction: native, hostCapabilities: native ? CODEX_APP_SERVER_CONTEXT_ENGINE_HOST.capabilities : OPENCLAW_EMBEDDED_CONTEXT_ENGINE_HOST.capabilities,
        provider: 'local-scripted', model: `fixture-${cycle}`, capabilityGeneration: `capability-${cycle}`, generationState: 'effective',
        workingViewEnabled: true, baseContextTokens: 65536, projectionStatus: 'projected', wireObserved: false, usageObserved: false });
      assert.equal(backend.compactionOwner, native ? 'native-backend' : 'host');
      assert.equal(backend.receipt.appliedOnWire, null);
      assert.equal(backend.receipt.costUsd, null);
      checks.push({ cycle, revision: store.get(view.contract.taskNodeId).contract.revision, epoch: progress.claim.epoch,
        contextDigest: digest(context), backend, taskEventCount: store.history(view.contract.taskNodeId, 0, 500).length });
      progress.cycles = cycle + 1;
    }
  } else if (stage === 'crash') {
    progress.delegation = store.prepareWriterDelegation(progress.claim, { delegationId: 'interrupted-delegation',
      childSessionKey: 'agent:main:c14-child', childGeneration: 'c14-child-generation', childWorktree: workspace,
      childRunId: 'interrupted-child-run', mode: 'writer' });
    store.recordDelegationDispatch('agent:main:c14-child', 'interrupted-child-run', 'dispatched');
    store.beginOperation(progress.delegation.child, 'interrupted-write', 'write');
    writeFileSync(join(workspace, 'interrupted.txt'), 'write completed; acknowledgement missing');
    progress.processId = process.pid; progress.processStartedAt = processStartedAt; save();
    writeFileSync(join(root, 'crash-boundary.json'), JSON.stringify({ processId: process.pid, processStartedAt, candidate: plan.candidate,
      task: store.get(progress.claim.taskNodeId), effectSha256: digest(readFileSync(join(workspace, 'interrupted.txt'), 'utf8')) }, null, 2));
    process.exit(17);
  } else {
    assert(progress.delegation);
    const child = progress.delegation.child;
    const interrupted = store.get(child.taskNodeId);
    assert.equal(interrupted.pendingOperations, 1);
    assert.equal(interrupted.pendingOperationDetails?.[0]?.state, 'started');
    store.finishOperation(child, 'interrupted-write', 'unknown', 'process ended before the owner received an acknowledgement');
    const returned = store.returnDelegatedWriter(child.sessionKey, { runId: progress.delegation.childRunId,
      endedAt: Date.now(), outcome: 'error', parentGeneration: progress.claim.generation });
    assert.equal(returned?.phase, 'recovery_required');
    assert.throws(() => store.beginOperation(progress.claim, 'old-parent-write', 'write'));
    assert.equal(store.control(child, 'cancel').contract.state, 'cancelling');
    assert.equal(store.get(child.taskNodeId).pendingOperationDetails?.[0]?.state, 'unknown');
    assert.throws(() => assertTaskWorktreeReleasable(workspace));
    const service = createWorktreeService(workspace, { backend: 'inprocess' });
    assert.throws(() => service.cleanup(progress.dirty.id));
    assert.equal(readFileSync(join(progress.dirty.root, 'uncommitted.txt'), 'utf8'), 'uncommitted worker output');
    assert.equal(readFileSync(join(workspace, 'original.txt'), 'utf8'), 'original unaccepted evidence');
    assert.equal(readFileSync(join(workspace, 'interrupted.txt'), 'utf8'), 'write completed; acknowledgement missing');
  }
  progress.processId = process.pid; progress.processStartedAt = processStartedAt; save();
  const events = store.history(progress.claim.taskNodeId, 0, 500);
  writeFileSync(join(root, `${stage}.json`), JSON.stringify({ schema: 'AutonomyLongRunControlStage/v1', candidate: plan.candidate,
    driven_by: 'agent', actor: 'c14-original-owner-control', processId: process.pid, processStartedAt, stage, completedCycles: progress.cycles,
    checks, task: store.get(progress.claim.taskNodeId), events, eventPreviewMayBeTruncated: events.length === 500,
    database: domain.database, databaseBytes: statSync(domain.database).size, maxRssKiB: process.resourceUsage().maxRSS,
    status: 'controls-passed' }, null, 2));
} finally { store.close(); closeOpenClawStateDatabaseForTest(); }
