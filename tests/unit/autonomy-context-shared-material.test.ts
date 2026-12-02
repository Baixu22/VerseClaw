// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TaskSystemStore } from '../../shared/task-system/store';
import { resolveTaskDomain } from '../../shared/task-system/identity';
import { normalizeAutonomySessionScope, type AutonomySessionScope } from '../../shared/types/identity-scope';
import { emptyMaterialPage, materialReference, type SessionCollaborationMaterial, type SessionCollaborationMaterialInput, type SessionCollaborationMaterialPage } from '../../shared/types/session-collaboration-material';
import { materialToolResult, withMaterialPromptUse } from '../../openclaw_runtime/src/agents/session-collaboration-material-prompt';
import type { StreamFn } from '../../openclaw_runtime/src/agents/runtime/index';

const runId = 'c08-reader-run';
const roots: string[] = [], stores: TaskSystemStore[] = [];
afterEach(() => { for (const store of stores.splice(0)) store.close(); for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'c08-material-')); roots.push(root);
  const store = new TaskSystemStore(resolveTaskDomain(root)); stores.push(store);
  const raw = { workspaceId: 'workspace-c08', projectId: 'workspace-c08', sessionKey: 'agent:main:source', sessionGeneration: 'source-generation' };
  const source = normalizeAutonomySessionScope(raw, raw as AutonomySessionScope);
  const reader = { ...source, sessionKey: 'agent:main:reader' as AutonomySessionScope['sessionKey'], sessionGeneration: 'reader-generation' };
  const task = store.create({ objective: 'Compare the remaining options', target: '.', constraints: ['Do not repeat rejected approach A'],
    acceptance: [{ id: 'proof', description: 'Original owner verifies the result', verification: { kind: 'owner-receipt', owner: 'c08-fixture' } }] }, 'task').task;
  const claim = store.claim(task.contract.taskNodeId, source.sessionKey, source.sessionGeneration, 'claim').claim!;
  const publish = (id: string, summary: string, extra: Partial<SessionCollaborationMaterialInput> = {}) =>
    store.publishSharedMaterial(claim, { id, summary, kind: 'claim', sensitivity: 'internal', evidenceRefs: [], ...extra }, 'source-run', () => source);
  const detail = (material: SessionCollaborationMaterial) => ({ material, ...store.sharedMaterialStatus(material, reader, Date.now()) });
  return { root, store, source, reader, task, claim, publish, detail };
}

async function message(f: ReturnType<typeof fixture>, material: SessionCollaborationMaterial, id: string) {
  const page: SessionCollaborationMaterialPage = { ...emptyMaterialPage({ requester: f.reader }, 'ready'), detail: f.detail(material) };
  const result = await materialToolResult(page, id, { runId });
  return { role: 'toolResult' as const, toolName: 'sessions_list', toolCallId: id, timestamp: 1, isError: false,
    content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }] };
}

async function send(f: ReturnType<typeof fixture>, messages: Parameters<StreamFn>[1]['messages'], materials: SessionCollaborationMaterial[],
  beforeFinal?: () => void) {
  let payload: unknown;
  const response = { role: 'assistant', content: [{ type: 'text', text: 'Inspect original references before continuing' }], stopReason: 'stop' } as
    Awaited<ReturnType<Awaited<ReturnType<StreamFn>>['result']>>;
  const provider: StreamFn = async (model, context, options) => {
    payload = await options?.onPayload?.({ messages: context.messages }, model);
    return { async *[Symbol.asyncIterator]() { yield { type: 'done' as const, reason: 'stop' as const, message: response }; }, async result() { return response; } };
  };
  const read = vi.fn(async (selection: Parameters<Parameters<typeof withMaterialPromptUse>[1]['read']>[0]) => {
    const material = materials.find(value => value.id === selection.ref.id);
    return material ? f.detail(material) : null;
  });
  const record = vi.fn();
  const wrapped = withMaterialPromptUse(provider, { runId, modelCallId: 'reader-call', read, record,
    readFinal: async selections => { beforeFinal?.(); return Promise.all(selections.map(read)); } });
  await (await wrapped({} as Parameters<StreamFn>[0], { messages })).result();
  return { payload, text: JSON.stringify(payload), record, read };
}

describe('C08 original material context consumer', () => {
  it('retains negative claims, applicability and conflict references without completing the task', async () => {
    const f = fixture();
    const a = f.publish('option-a', 'Approach A was excluded after the failure');
    const b = f.publish('option-b', 'Approach B still needs evidence');
    const conflict = f.publish('disagreement', 'These two claims require reconciliation', {
      kind: 'conflict', conflictsWith: [materialReference(a), materialReference(b)], applicability: ['Only for this task revision'],
    });
    const result = await send(f, [await message(f, conflict, 'conflict-read')], [conflict]);
    expect(result.text).toContain(conflict.summary);
    expect(result.text).toContain('Only for this task revision');
    expect(result.text).toContain('conflictsWith');
    expect(result.text).toContain(a.contentDigest);
    expect(result.text).toContain(b.contentDigest);
    expect(result.record.mock.calls[0][0]).toMatchObject([{ phase: 'prompt-used', ref: materialReference(conflict) }, { phase: 'outcome' }]);
    expect(f.store.get(f.task.contract.taskNodeId)).toMatchObject({ contract: { state: 'doing' }, claim: { epoch: f.claim.epoch } });
  });

  it('projects conflict state and both-owner references without reusing a disputed assertion', async () => {
    const f = fixture();
    const a = f.publish('claim-a', 'PRIVATE disputed assertion A');
    const b = f.publish('claim-b', 'PRIVATE disputed assertion B');
    const conflict = f.publish('conflict', 'Check both sources', { kind: 'conflict', conflictsWith: [materialReference(a), materialReference(b)] });
    const result = await send(f, [await message(f, a, 'read-a')], [a]);
    expect(result.text).toContain('conflict');
    expect(result.text).toContain(conflict.contentDigest);
    expect(result.text).not.toContain('PRIVATE');
    expect(result.record).not.toHaveBeenCalled();
  });

  it('removes revoked body at the final batch while preserving the source status', async () => {
    const f = fixture();
    const material = f.publish('late-revoked', 'PRIVATE body must be removed');
    const result = await send(f, [await message(f, material, 'late-read')], [material], () => {
      f.store.revokeSharedMaterial(f.claim, materialReference(material), 'Withdrawn', 'source-run', () => f.source);
    });
    expect(result.text).toContain('revoked');
    expect(result.text).not.toContain(material.summary);
    expect(result.record).not.toHaveBeenCalled();
  });

  it('preserves supersession links and refuses a missing owner without falling back to stored text', async () => {
    const f = fixture();
    const old = f.publish('old-claim', 'PRIVATE obsolete claim');
    const oldMessage = await message(f, old, 'old-selection');
    const current = f.publish('current-claim', 'Current unverified claim', { supersedes: materialReference(old) });
    const replaced = await send(f, [oldMessage, await message(f, current, 'current-selection')], [old, current]);
    expect(replaced.text).toContain('superseded');
    expect(replaced.text).toContain('supersedes');
    expect(replaced.text).toContain(current.summary);
    expect(replaced.text).not.toContain(old.summary);
    expect(replaced.record.mock.calls[0][0]).toMatchObject([{ ref: materialReference(current) }, { ref: materialReference(current) }]);
    const missing = await send(f, [oldMessage], []);
    expect(missing.text).toContain('unavailable');
    expect(missing.record).not.toHaveBeenCalled();
  });

  it('rejects conflicting references for the same tool ID and deduplicates an identical delivery', async () => {
    const f = fixture(), a = f.publish('same-title-a', 'PRIVATE choice A'), b = f.publish('same-title-b', 'PRIVATE choice B');
    const first = await message(f, a, 'duplicate-id'), second = await message(f, b, 'duplicate-id');
    const denied = await send(f, [first, second], [a, b]);
    expect(denied.text).toContain('ambiguous-material-selection');
    expect(denied.text).not.toContain('PRIVATE');
    expect(denied.read).not.toHaveBeenCalled();
    const combined = { ...first, content: [{ type: 'text' as const, text: JSON.stringify([
      JSON.parse(first.content[0].text), JSON.parse(second.content[0].text),
    ]) }] };
    const sameBlock = await send(f, [combined], [a, b]);
    expect(sameBlock.text).toContain('ambiguous-material-selection');
    expect(sameBlock.read).not.toHaveBeenCalled();
    const repeated = await send(f, [first, first], [a]);
    expect(repeated.text.split(a.summary)).toHaveLength(2);
    expect(repeated.record.mock.calls[0][0]).toHaveLength(2);
  });

  it.each(['generation', 'workspace'] as const)('refuses material from a changed %s', async change => {
    const f = fixture(), material = f.publish('scope-check', 'PRIVATE wrong scope');
    const selected = await message(f, material, 'scoped');
    const changed = change === 'generation' ? { ...material, sourceGeneration: 'other-generation' }
      : { ...material, sourceRun: { ...material.sourceRun, scope: { ...material.sourceRun.scope, workspaceId: 'other' as never } } };
    const result = await send(f, [selected], [changed]);
    expect(result.text).not.toContain('PRIVATE');
    expect(result.record).not.toHaveBeenCalled();
  });

  it('revalidates a new conflict at the final batch and preserves its relation or omission count', async () => {
    const f = fixture(), a = f.publish('final-a', 'PRIVATE assertion A'), b = f.publish('final-b', 'PRIVATE assertion B');
    const selected = await message(f, a, 'selected-before-conflict');
    const result = await send(f, [selected], [a], () => {
      f.publish('late-conflict', 'Resolve both assertions', { kind: 'conflict', conflictsWith: [materialReference(a), materialReference(b)] });
    });
    expect(result.text).toContain('conflict');
    expect(result.text).toMatch(/related|omittedRelated/);
    expect(result.text).not.toContain('PRIVATE');
    expect(result.record).not.toHaveBeenCalled();
  });
});
