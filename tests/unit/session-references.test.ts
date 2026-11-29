import { describe, expect, it, vi, beforeEach } from 'vitest';
import { collectSessionReferences } from '@/lib/session-reference-input';
import { normalizeSessionReferenceInputs } from '@shared/types/session-reference';
import { prepareChatSessionReferences } from '../../openclaw_runtime/src/gateway/chat-session-references';
const id = '11111111-1111-4111-8111-111111111111';
const key = 'agent:main:source';
describe('session reference input and model read', () => {
  it('binds known IDs to their exact generation and keeps code blocks literal', () => {
    expect(collectSessionReferences(`参考 ${id} 和 ${key}\n\n\`\`\`text\nagent:main:literal\n\`\`\``, [{ key, sessionId: id }]))
      .toEqual([{ reference: key, expectedSessionGeneration: id }]);
  });
  it('recognizes unloaded exact keys and UUIDs without matching prefixes', () => {
    expect(collectSessionReferences(`agent:main:archived ${id} x${id} ${id}x`)).toEqual([{ reference: 'agent:main:archived' }, { reference: id }]);
    expect(normalizeSessionReferenceInputs([{ reference: '../../secret' }, { reference: key, expectedSessionGeneration: {} }])).toEqual([]);
  });
  it('keeps fenced, indented, linked and secret values out of automatic history reads', () => {
    expect(collectSessionReferences(`~~~text\n${key}\n~~~\n    ${key}\n[reference](${key})\nhttps://example.org/${id}\nAPI_KEY="${id}"\n\`console.log("${key}")\``)).toEqual([]);
    expect(collectSessionReferences(`\`${key}\``)).toEqual([{ reference: key }]);
  });
  it('executes the existing history tool and reports only content supplied to the turn', async () => {
    const invoke = vi.fn<NonNullable<Parameters<typeof prepareChatSessionReferences>[1]>>(async () => ({ ok: true as const, status: 200 as const, source: 'core' as const, toolName: 'sessions_history', result: {
      details: { reference: { status: 'archived', sessionKey: key, sessionGeneration: id, title: 'Plan' }, messages: [{ role: 'user', content: 'Remember the accepted boundary.' }], truncated: true },
    } }));
    const result = await prepareChatSessionReferences({ references: [{ reference: key, expectedSessionGeneration: id }], cfg: {}, sessionKey: 'agent:main:current', generation: 'current-generation', runId: 'r1', canRead: true }, invoke);
    expect(invoke.mock.calls[0]?.[0]).toMatchObject({ input: { name: 'sessions_history', sessionKey: 'agent:main:current', expectedSessionGeneration: 'current-generation', args: { includeArchived: true, expectedSessionGeneration: id, limit: 20 } } });
    expect(result.receipts[0]).toMatchObject({ status: 'archived', readStatus: 'read', messageCount: 1, truncated: true });
    expect(result.context).toContain('Remember the accepted boundary.');
  });
  it('does not invoke a tool without read scope or substitute content after denial', async () => {
    const invoke = vi.fn(async () => ({ ok: false as const, status: 403 as const, toolName: 'sessions_history', error: { type: 'tool_call_blocked' as const, message: 'Denied' } }));
    const base = { references: [{ reference: key }], cfg: {}, sessionKey: key, runId: 'r2' };
    expect((await prepareChatSessionReferences({ ...base, canRead: false }, invoke)).context).toBe('');
    expect(invoke).not.toHaveBeenCalled();
    const result = await prepareChatSessionReferences({ ...base, canRead: true }, invoke);
    expect(result.receipts[0].readStatus).toBe('forbidden');
    expect(result.context).toBe('');
  });
});

const state = vi.hoisted(() => ({ store: {} as Record<string, unknown>, archives: [] as unknown[] }));
vi.mock('../../openclaw_runtime/src/config/sessions/store-sqlite', () => ({ loadExistingSqliteSessionStoreReadOnly: () => state.store }));
vi.mock('../../openclaw_runtime/src/config/sessions/paths', () => ({ resolveStorePath: () => 'D:/tmp/session-ref-fixture/sessions.json' }));
vi.mock('../../openclaw_runtime/src/config/sessions/targets', () => ({ resolveAllAgentSessionStoreTargetsSync: () => [{ agentId: 'main', storePath: 'D:/tmp/session-ref-fixture/sessions.json' }] }));
vi.mock('../../openclaw_runtime/src/gateway/session-store-key', () => ({ resolveStoredSessionKeyForAgentStore: ({ sessionKey }: { sessionKey: string }) => sessionKey }));
vi.mock('../../openclaw_runtime/src/gateway/session-archive-index', () => ({ readSessionArchiveIndex: async () => ({ entries: state.archives }), resolveSessionArchiveIndexPath: () => 'archive.json' }));
vi.mock('../../openclaw_runtime/src/gateway/session-utils.fs', () => ({ readRecentSessionMessagesAsync: vi.fn() }));
import { describeSessionReference } from '../../openclaw_runtime/src/gateway/session-reference-read';
describe('owner reference resolution', () => {
  beforeEach(() => { state.store = {}; state.archives = []; });
  it('resolves active, archived and missing without creating data', async () => {
    expect((await describeSessionReference({}, { reference: key })).status).toBe('missing');
    state.store[key] = { sessionId: id, label: 'Active' };
    expect(await describeSessionReference({}, { reference: id })).toMatchObject({ status: 'active', sessionKey: key, title: 'Active' });
    state.archives = [{ sessionKey: key, label: 'Archived', sessionsJsonSnapshot: { sessionId: id }, archivedAt: 7, originalWorkspaceId: 'w' }];
    expect(await describeSessionReference({}, { reference: key })).toMatchObject({ status: 'archived', title: 'Archived', workspaceId: 'w' });
  });
  it('follows confirmed restore lineage but rejects reset and delete/recreate', async () => {
    state.store[key] = { sessionId: 'restored', referenceRestoreLineage: { generation: 'restored', previousGenerations: [id] } };
    expect((await describeSessionReference({}, { reference: id })).sessionGeneration).toBe('restored');
    state.store[key] = { sessionId: 'reset', referenceRestoreLineage: { generation: 'restored', previousGenerations: [id] } };
    expect((await describeSessionReference({}, { reference: key, expectedSessionGeneration: id })).status).toBe('stale');
    expect((await describeSessionReference({}, { reference: id })).status).toBe('missing');
  });
  it('refuses ambiguous physical IDs', async () => {
    state.store[key] = { sessionId: id }; state.store['agent:main:other'] = { sessionId: id };
    expect((await describeSessionReference({}, { reference: id })).status).toBe('ambiguous');
  });
});
