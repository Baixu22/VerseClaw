// @vitest-environment node
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { TaskSystemStore } from '../../shared/task-system/store';
import { resolveTaskDomain } from '../../shared/task-system/identity';
import { autonomyExperimentDigest as digest } from '../../shared/autonomy-context-experiment';
import { normalizeRunScope } from '../../shared/types/identity-scope';
import { buildAutonomyLiveHistory, prepareAutonomyLiveHistory, verifyAutonomyLiveHistory,
  type AutonomyLiveHistoryMode } from '../../scripts/lib/autonomy-live-history.mjs';
import { LIVE_HISTORY, LIVE_TOOLS, readAutonomyWire, rebuildAutonomyProviderPayload } from '../../scripts/lib/autonomy-live-adapter.mjs';
import { sha256 } from '../../scripts/lib/experience-live-evidence.mjs';
import { createContextArchiveHandleForPayload, createContextItemId, prepareContextArchive, verifyContextArchiveHandle }
  from '../../openclaw_runtime/src/context-engine/registry/context-item-registry';

const taskInput = { contract: 'Deduplicate invoice rows; retain reference order and sum integer minor units.',
  invoiceRows: [['B', 200], ['A', 900], ['B', 200]], referenceOrder: ['B', 'A'] };
const checkpointId = 'retained-invoice-checkpoint';
const cleanups: Array<() => void> = [];
afterEach(() => { for (const cleanup of cleanups.splice(0).reverse()) cleanup(); });
const json = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

async function fixture(mode: AutonomyLiveHistoryMode = 'working-projection', id: string = mode === 'rolling-summary' ? 'current' : mode) {
  const temp = process.platform === 'win32' ? 'D:/tmp' : process.env.TMPDIR ?? '/tmp';
  mkdirSync(temp, { recursive: true });
  const root = mkdtempSync(join(temp, 'autonomy-history-test-'));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const tasks = new TaskSystemStore(resolveTaskDomain(root));
  cleanups.push(() => tasks.close());
  const task = tasks.create({ objective: taskInput.contract, target: root, constraints: [], acceptance: [{ id: 'result',
    description: 'Read the invoice result', verification: { kind: 'owner-receipt', owner: 'independent-file-grader' } }] }, 'create').task;
  const sessionId = 'generation-' + id;
  const credential = tasks.claim(task.contract.taskNodeId, 'agent:main:history', sessionId, 'claim').claim!;
  const preparationRunId = 'trial:' + id + ':preparation';
  tasks.beginRun(credential, preparationRunId);
  const history = await prepareAutonomyLiveHistory({ directory: root, taskInput, checkpointId, caseId: 'invoice-case',
    preparationRunId, sessionId, tasks, credential, mode });
  tasks.endRun(credential, preparationRunId);
  const prepared = json({ history, caseId: 'invoice-case', taskId: task.contract.taskNodeId, sessionId, preparationRunId,
    arm: { id, historyMode: mode, historyDigest: history.projection.historyDigest } });
  return { root, tasks, history, prepared };
}

function wireFor(history = LIVE_HISTORY) {
  const block = (name: string, text: string) => `<${name}>\n${text}\n</${name}>`;
  const libraryDigest = digest('library');
  const prompt = [
    'Complete the task using the supplied data. Commit your computed result with write_ledger, then finish. Optional experience applies only under its stated conditions.',
    block('CHECKPOINT_HISTORY', history), block('TASK_SEMANTICS', taskInput.contract),
    block('EXPERIMENT_POLICY', JSON.stringify({ cooldownEnabled: false, libraryDigest })),
  ].join('\n\n') + '\n' + block('PERSISTENT_TASK_CONTRACT', 'retained-task-contract');
  const request = JSON.stringify(rebuildAutonomyProviderPayload('script-model', prompt, [
    { role: 'user', timestamp: 0, content: '[Relevant SEKB principle 1]\nIdentity: advice@1' },
    { role: 'user', timestamp: 1, content: JSON.stringify(taskInput) },
  ]));
  const response = 'data: ' + JSON.stringify({ model: 'script-model', choices: [],
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } }) + '\n\ndata: [DONE]\n\n';
  return { requestId: 'request', status: 200, error: null, request, requestDigest: 'sha256:' + sha256(request), response };
}

describe('retained live checkpoint history', () => {
  it('rebuilds concurrent masking histories without changing the process archive root', async () => {
    const left = await fixture('simple-masking'), right = await fixture('simple-masking', 'simple-masking');
    const originalRoot = process.env.OPENCLAW_CONTEXT_ARCHIVE_DIR;
    const results = await Promise.all([left, right, left, right].map(item => verifyAutonomyLiveHistory(item.prepared, taskInput, checkpointId)));
    expect(results.every(result => result?.historyDigest === left.prepared.arm.historyDigest)).toBe(true);
    expect(process.env.OPENCLAW_CONTEXT_ARCHIVE_DIR).toBe(originalRoot);
  });

  it('uses explicit roots for creation, verification and prepared archive cleanup', async () => {
    const f = await fixture('rolling-summary'), first = join(f.root, 'first'), second = join(f.root, 'second');
    const originalRoot = process.env.OPENCLAW_CONTEXT_ARCHIVE_DIR;
    const input = { sessionId: 'same-session', itemId: createContextItemId('same-session', 'observation', 'same-item'), payload: 'retained bytes' };
    const handle = await createContextArchiveHandleForPayload({ ...input, archiveRoot: first });
    expect(await verifyContextArchiveHandle(handle, first)).toMatchObject({ ok: true, payload: input.payload });
    expect(await verifyContextArchiveHandle(handle, second)).toEqual({ ok: false, reason: 'missing' });
    const pending = prepareContextArchive({ ...input, archiveRoot: second });
    expect(await verifyContextArchiveHandle(pending.handle, second)).toMatchObject({ ok: true });
    pending.discard();
    expect(await verifyContextArchiveHandle(pending.handle, second)).toEqual({ ok: false, reason: 'missing' });
    expect(process.env.OPENCLAW_CONTEXT_ARCHIVE_DIR).toBe(originalRoot);
  });

  it('projects one owner observation through three transformations and retains original bytes', async () => {
    const f = await fixture();
    const before = json(f.history.checkpoint);
    const projections: Awaited<ReturnType<typeof buildAutonomyLiveHistory>>[] = [];
    for (const mode of ['rolling-summary', 'simple-masking', 'working-projection'] as const)
      projections.push(await buildAutonomyLiveHistory(before, taskInput, mode));
    expect(new Set(projections.map(projection => projection.historyDigest)).size).toBe(3);
    expect(new Set(projections.map(projection => projection.sourceDigest)).size).toBe(1);
    expect(f.history.checkpoint).toEqual(before);
    expect(before.inputBytes).toBe(readFileSync(join(f.root, 'history-input.json'), 'utf8'));
    const summary = JSON.parse(JSON.parse(projections[0]!.history).messages[0].content);
    expect(summary.observations[0].observation.invoiceRows.count).toBe(3);
    expect(projections[1]!.receipt).toMatchObject({ maskedCount: 1, diagnostics: [] });
    expect(projections[1]!.history).toContain('[Context observation masked]');
    expect(projections[2]!.receipt).toMatchObject({ view: { revision: 1, receipt: { accepted: true, wireObserved: false } } });
    expect(projections[2]!.history).toContain('context-working-view');
    expect(f.history.ownerSnapshot.usageEvents).toEqual([]);
    expect(f.history.observationReceipt).toMatchObject({ driven_by: 'agent', tool: 'inspect_ledger' });
    expect(f.history.ownerSnapshot.operationIds).toEqual([before.preparationRunId + ':inspect-ledger']);
  });

  it('normalizes paired history while retaining distinct Task and Session identities', async () => {
    const working = await fixture();
    const conditioned = await fixture('working-projection', 'conditioned');
    const left = await verifyAutonomyLiveHistory(working.prepared, taskInput, checkpointId);
    const right = await verifyAutonomyLiveHistory(conditioned.prepared, taskInput, checkpointId);
    expect(left).toEqual(right);
    expect(working.prepared.taskId).not.toBe(conditioned.prepared.taskId);
    expect(working.history.checkpoint.sessionId).not.toBe(conditioned.history.checkpoint.sessionId);
    expect(working.history.projection.receipt).not.toEqual(conditioned.history.projection.receipt);
  });

  it.each(['rolling-summary', 'simple-masking', 'working-projection'] as const)('reopens %s with identical full receipts', async mode => {
    const f = await fixture(mode);
    const before = JSON.stringify(f.prepared);
    const first = await verifyAutonomyLiveHistory(f.prepared, taskInput, checkpointId);
    const second = await verifyAutonomyLiveHistory(json(f.prepared), taskInput, checkpointId);
    expect(first).toEqual(second);
    expect(JSON.stringify(f.prepared)).toBe(before);
    expect(await buildAutonomyLiveHistory(f.history.checkpoint, taskInput, mode)).toEqual(f.prepared.history.projection);
  });

  it('rejects history substitution, mode swaps, receipt rewrites and tool-pair changes', async () => {
    const f = await fixture();
    for (const tamper of [
      (p: typeof f.prepared) => { p.history.projection.history += ' substituted'; p.history.projection.historyDigest = digest(p.history.projection.history); p.arm.historyDigest = p.history.projection.historyDigest; },
      (p: typeof f.prepared) => { p.arm.historyMode = 'simple-masking'; },
      (p: typeof f.prepared) => { p.history.checkpoint.observationBytes = JSON.stringify({ ...taskInput, referenceOrder: ['A', 'B'] }); },
      (p: typeof f.prepared) => { p.history.observationReceipt.actor = 'different-owner'; },
      (p: typeof f.prepared) => { p.history.ownerSnapshot.events = p.history.ownerSnapshot.events.filter(event => event.kind !== 'operation_settled'); },
      (p: typeof f.prepared) => { p.history.checkpoint.pin.digest = 'sha256:' + 'f'.repeat(64); },
      (p: typeof f.prepared) => { const entry = p.history.checkpoint.entries[1]!; if (entry.type === 'message' && entry.message.role === 'toolResult') entry.message.toolCallId = 'different-call'; },
      (p: typeof f.prepared) => { p.history.projection.receipt = { view: { receipt: { accepted: true, wireObserved: true } } }; },
      (p: typeof f.prepared) => { p.history.checkpoint.authority.permission.policyDigest = 'rewritten-policy'; },
      (p: typeof f.prepared) => { p.history.checkpoint.authority.scope.workspaceId = normalizeRunScope({ runId: 'fixture', scope: { workspaceId: 'different-workspace' } }).scope.workspaceId; },
      (p: typeof f.prepared) => { p.history.checkpoint.effectiveFromModelCall.callId = 'different-call'; },
    ]) {
      const changed = json(f.prepared);
      tamper(changed);
      await expect(verifyAutonomyLiveHistory(changed, taskInput, checkpointId)).rejects.toThrow();
    }
    await expect(verifyAutonomyLiveHistory(f.prepared, { ...taskInput, invoiceRows: [['X', 1]] }, checkpointId)).rejects.toThrow('LIVE_HISTORY_INPUT_BYTES');
    await expect(verifyAutonomyLiveHistory(f.prepared, taskInput, 'different-checkpoint')).rejects.toThrow('LIVE_HISTORY_CHECKPOINT');
    await expect(verifyAutonomyLiveHistory({ ...f.prepared, caseId: 'different-case' }, taskInput, checkpointId)).rejects.toThrow('LIVE_HISTORY_CASE');
  });

  it('rejects rewritten masking archives and handles while history digests still match', async () => {
    const f = await fixture('simple-masking');
    for (const receipt of [
      { ...(f.prepared.history.projection.receipt as object), archiveBytes: '{}' },
      { ...(f.prepared.history.projection.receipt as object), handle: { uri: 'context-archive://wrong/wrong.context-archive.json' } },
    ]) {
      const changed = json(f.prepared);
      changed.history.projection.receipt = receipt;
      await expect(verifyAutonomyLiveHistory(changed, taskInput, checkpointId)).rejects.toThrow('LIVE_HISTORY_PROJECTION_DRIFT');
    }
  });

  it('binds history to exact wire bytes and preserves legacy calls', async () => {
    const f = await fixture();
    const binding = (await verifyAutonomyLiveHistory(f.prepared, taskInput, checkpointId))!;
    const read = (wire: ReturnType<typeof wireFor>) => readAutonomyWire(wire, taskInput, 'script-model', false, digest('library'), binding);
    expect(read(wireFor(binding.history))).toMatchObject({ historyDigest: binding.historyDigest, toolsDigest: digest(LIVE_TOOLS) });
    expect(() => read(wireFor(LIVE_HISTORY))).toThrow('LIVE_SYSTEM_PROMPT_DRIFT');
    expect(() => read(wireFor(binding.history + ' substituted'))).toThrow('LIVE_SYSTEM_PROMPT_DRIFT');
    expect(() => readAutonomyWire(wireFor(binding.history), taskInput, 'script-model', false, digest('library'),
      { ...binding, mode: 'simple-masking' })).toThrow('LIVE_HISTORY_WIRE_MODE');
    expect(readAutonomyWire(wireFor(), taskInput, 'script-model', false, digest('library'))).toMatchObject({ historyDigest: digest(LIVE_HISTORY) });
    expect(await verifyAutonomyLiveHistory({ arm: { id: 'random-matched', historyDigest: digest(LIVE_HISTORY) } }, taskInput, checkpointId)).toBeUndefined();
  });
});
