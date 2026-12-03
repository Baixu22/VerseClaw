// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { TaskSystemStore } from '../../shared/task-system/store';
import { resolveTaskDomain } from '../../shared/task-system/identity';
import { readTaskTrace, type TaskModelCall, type TaskModelUsage } from '../../shared/task-system/trace';
import { filesystemInstance } from '../../openclaw_runtime/src/agents/worktree-registry';
import { normalizeTaskContextObservation, type TaskContextObservation } from '../../shared/task-system/context-observation';
import { projectTaskContextObservation, type ContextFinalSnapshot } from '../../openclaw_runtime/src/context-engine/context-final-snapshot';

const hash = 'a'.repeat(64);
function observation(call: TaskModelCall): TaskContextObservation {
  return { schema: 1, callId: call.callId, requestId: 'request-1', runId: call.runId,
    sessionKey: call.credential.sessionKey, attemptIndex: call.attemptIndex ?? 0, modelCallIndex: 0,
    projectionDigest: hash, budgetDigest: hash, wireDigests: [], backend: null,
    budget: { unit: 'characters', limit: 1000, requested: 700, applied: 400, remaining: 600 },
    workingView: { operationId: 'edit-1', revision: 2, digest: hash, taskNodeId: call.credential.taskNodeId,
      taskRevision: call.taskRevision, generation: call.credential.generation, epoch: call.credential.epoch,
      pins: [{ itemId: 'source-1', revision: '1', digest: hash }], omittedPins: 0 },
    sources: [{ sourceId: 'source-1', reason: 'budget-truncate', requestedChars: 700, appliedChars: 400 }], omittedSources: 0 };
}

describe('Task context observation', () => {
  it('retains original call identity after handoff and deduplicates replay without inventing cost', () => {
    const root = mkdtempSync(join(tmpdir(), 'task-context-observation-'));
    let store = new TaskSystemStore(resolveTaskDomain(root));
    try {
      const task = store.create({ objective: 'Retain context identity', target: 'result.txt', constraints: [],
        acceptance: [{ id: 'owner', description: 'Owner accepts result', verification: { kind: 'owner-receipt', owner: 'fixture' } }] }, 'create').task;
      const claim = store.claim(task.contract.taskNodeId, 'agent:main:original', 'generation-1', 'claim').claim!;
      const call = store.beginModelCall(claim, { callId: 'call-1', runId: 'run-1', provider: 'local-scripted', model: 'fixture', attemptIndex: 0 });
      const context = observation(call);
      context.sources.push({ sourceId: 'compass-ssp', reason: 'retired', requestedChars: 0, appliedChars: 0 });
      store.recordModelContext(claim, call.callId, context);
      const pending = readTaskTrace(store, { taskNodeId: task.contract.taskNodeId }, filesystemInstance);
      expect(pending.costs.records[0].context).toEqual(context);
      expect(pending.costs.records[0].usage).toBeNull();
      store.handoff(claim, 'agent:main:next', 'generation-2');
      const usage: TaskModelUsage = { terminal: 'done', usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, total: 15 },
        costUsd: null, priceVersion: null, toolCallIdHashes: [], endedAt: call.startedAt + 1 };
      store.recordModelContext(claim, call.callId, context);
      store.recordModelContext(claim, call.callId, context);
      expect(store.recordModelUsage(claim, call.callId, usage)).toBe(true);
      expect(store.recordModelUsage(claim, call.callId, usage)).toBe(true);
      store.close(); store = new TaskSystemStore(resolveTaskDomain(root));
      const trace = readTaskTrace(store, { taskNodeId: task.contract.taskNodeId }, filesystemInstance);
      expect(trace.costs).toMatchObject({ calls: 1, totalTokens: 15, totalUsd: null });
      expect(trace.costs.records[0].context).toEqual(context);
      expect(trace.costs.records[0].call.credential).toMatchObject({ generation: 'generation-1', epoch: claim.epoch });
      expect(trace.task.claim).toMatchObject({ generation: 'generation-2' });
      expect(() => store.recordModelContext(claim, call.callId, { ...context, workingView: { ...context.workingView!, epoch: claim.epoch + 1 } })).toThrow('TASK_CONTEXT_OWNER_MISMATCH');
      expect(() => store.recordModelContext(claim, call.callId, { ...context, projectionDigest: 'b'.repeat(64) })).toThrow('TASK_CONTEXT_PROJECTION_CONFLICT');
      for (const patch of [{ callId: 'other-call' }, { sessionKey: 'agent:main:next' }, { runId: 'other-run' }, { attemptIndex: 1 }]) {
        expect(() => normalizeTaskContextObservation({ ...context, ...patch }, call)).toThrow('TASK_CONTEXT_CALL_MISMATCH');
      }
    } finally { store.close(); rmSync(root, { recursive: true, force: true }); }
  });

  it('projects bounded metadata without prompt or source body and keeps wire unknown', () => {
    const snapshot = { snapshotId: 'request-1', sessionKey: 'agent:main:original', runId: 'run-1', attemptIndex: 0, modelCallIndex: 1,
      providerRequestDigest: hash, budgetDigest: hash,
      budget: { total: 1000, charsRequested: 700, charsApplied: 400, remaining: 600 },
      lineage: Array.from({ length: 40 }, (_, index) => ({ sourceId: `source-${index}`, reason: 'applied', charsRequested: 20, charsApplied: 20, text: 'private body' })),
      messages: ['private prompt'], backend: { kind: 'opaque', compactionOwner: 'unknown' },
    } as unknown as ContextFinalSnapshot;
    const projected = projectTaskContextObservation(snapshot, 'call-1')!;
    expect(projected.sources).toHaveLength(32);
    expect(projected.omittedSources).toBe(8);
    expect(projected.wireDigests).toEqual([]);
    expect(projected.backend).toEqual({ kind: 'opaque', compactionOwner: 'unknown' });
    expect(JSON.stringify(projected)).not.toContain('private');

    const retired = projectTaskContextObservation({
      ...snapshot,
      lineage: [{ sourceId: 'compass-ssp', reason: 'retired', charsRequested: 0, charsApplied: 0 }],
    } as unknown as ContextFinalSnapshot, 'call-1')!;
    expect(retired.sources).toEqual([
      { sourceId: 'compass-ssp', reason: 'retired', requestedChars: 0, appliedChars: 0 },
    ]);
  });
});
