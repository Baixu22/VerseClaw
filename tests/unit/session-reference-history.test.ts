// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { describeSessionReference, readSessionReferenceMessages } from '../../openclaw_runtime/src/gateway/session-reference-read';
import { createSessionsHistoryTool } from '../../openclaw_runtime/src/agents/tools/sessions-history-tool';
import { __testing as sessionResolutionTesting } from '../../openclaw_runtime/src/agents/tools/sessions-resolution';
import { replaceSqliteSessionStore, resolveSqliteSessionStoreDatabasePath } from '../../openclaw_runtime/src/config/sessions/store-sqlite';
import { closeOpenClawAgentDatabasesForTest } from '../../openclaw_runtime/src/state/openclaw-agent-db';
import type { OpenClawConfig } from '../../openclaw_runtime/src/config/types.openclaw';

const key = 'agent:main:referenced';
const id = '22222222-2222-4222-8222-222222222222';
describe('session references read owner transcripts', () => {
  let dir: string;
  let store: string;
  let config: OpenClawConfig;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'session-reference-history-'));
    store = path.join(dir, 'sessions.json');
    config = { session: { store }, tools: { sessions: { visibility: 'agent' } } };
    replaceSqliteSessionStore(store, { [key]: { sessionId: id, updatedAt: 1, label: 'History title' } });
    fs.writeFileSync(path.join(dir, id + '.jsonl'), [
      { type: 'session', version: 3, id, timestamp: '2026-11-29T01:00:00Z', cwd: dir },
      { type: 'message', id: 'message-one', parentId: null, message: { role: 'user', content: 'Keep the current draft.' } },
      { type: 'message', id: 'message-two', parentId: 'message-one', message: { role: 'assistant', content: 'Restore the original reading position.' } },
    ].map(row => JSON.stringify(row)).join('\n') + '\n');
  });
  afterEach(() => { closeOpenClawAgentDatabasesForTest(); fs.rmSync(dir, { recursive: true, force: true }); });
  it('reads the actual transcript and rejects a stale generation', async () => {
    const result = await readSessionReferenceMessages(config, { reference: key, expectedSessionGeneration: id });
    expect(result.reference.status).toBe('active');
    expect(result.messages).toHaveLength(2);
    expect(JSON.stringify(result.messages)).toContain('Keep the current draft.');
    expect((await readSessionReferenceMessages(config, { reference: key, expectedSessionGeneration: 'old' })).reference.status).toBe('stale');
  });
  it('reads archived messages with the existing tool while honoring self-only visibility', async () => {
    const archived = path.join(dir, id + '.archived.jsonl');
    fs.renameSync(path.join(dir, id + '.jsonl'), archived);
    replaceSqliteSessionStore(store, {});
    fs.writeFileSync(path.join(dir, 'sessions.archives.json'), JSON.stringify({ version: 1, entries: [{ sessionKey: key, agentId: 'main',
      label: 'Archived history', transcriptPath: archived, archivedAt: 1, originalWorkspaceId: null, originalFolderId: null,
      sessionsJsonSnapshot: { sessionId: id, updatedAt: 1 } }] }));
    const tool = createSessionsHistoryTool({ config, agentSessionKey: 'agent:main:requester' });
    const result = await tool.execute!('reference-read', { sessionKey: key, includeArchived: true, expectedSessionGeneration: id, limit: 20 });
    expect(result.details).toMatchObject({ reference: { status: 'archived' }, messages: expect.any(Array) });
    expect(JSON.stringify(result.details)).toContain('Restore the original reading position.');
    config.tools!.sessions!.visibility = 'self';
    const denied = await createSessionsHistoryTool({ config, agentSessionKey: 'agent:main:requester' }).execute!('reference-denied', { sessionKey: key, includeArchived: true });
    expect(denied.details).toMatchObject({ status: 'forbidden' });
    expect(JSON.stringify(denied)).not.toContain('Keep the current draft.');
  });
  it('does not create a database when resolving an absent owner', async () => {
    const otherStore = path.join(dir, 'missing', 'sessions.json');
    const result = await describeSessionReference({ session: { store: otherStore } }, { reference: key });
    expect(result.status).toBe('missing');
    expect(fs.existsSync(resolveSqliteSessionStoreDatabasePath(otherStore))).toBe(false);
  });
  it('keeps the active history owner and its imported CLI messages', async () => {
    const callGateway = vi.fn(async () => ({ messages: [{ role: 'assistant', content: 'Imported CLI reply' }], truncated: true }));
    const tool = createSessionsHistoryTool({ config, agentSessionKey: 'agent:main:requester', callGateway: callGateway as never });
    const result = await tool.execute!('active-reference', { sessionKey: key, includeArchived: true, expectedSessionGeneration: id });
    expect(callGateway).toHaveBeenCalledWith({ method: 'chat.history', params: { sessionKey: key, limit: undefined } });
    expect(result.details).toMatchObject({ truncated: true, messages: [{ content: 'Imported CLI reply' }] });
  });
  it('does not reveal missing or stale identities to a sandboxed caller outside its tree', async () => {
    sessionResolutionTesting.setDepsForTest({ callGateway: vi.fn(async () => ({ sessions: [] })) as never });
    try {
      const tool = createSessionsHistoryTool({ config, agentSessionKey: 'agent:main:requester', sandboxed: true });
      const missing = await tool.execute!('hidden-missing', { sessionKey: '55555555-5555-4555-8555-555555555555', includeArchived: true });
      const stale = await tool.execute!('hidden-stale', { sessionKey: key, includeArchived: true, expectedSessionGeneration: 'older' });
      const outside = await tool.execute!('hidden-existing', { sessionKey: id, includeArchived: true });
      expect(missing.details).toEqual({ status: 'forbidden' });
      expect(stale.details).toEqual({ status: 'forbidden' });
      expect(outside).toEqual(missing);
    } finally { sessionResolutionTesting.setDepsForTest(); }
  });
  it('recovers legacy archive identity and reports truncation before tool filtering', async () => {
    const archived = path.join(dir, id + '.archived.jsonl');
    const records = [{ type: 'session', version: 3, id }, ...Array.from({ length: 30 }, (_, index) => ({ type: 'message', id: 'turn-' + index,
      parentId: index ? 'turn-' + (index - 1) : null, message: { role: index % 2 ? 'toolResult' : 'user', content: 'Record ' + index } }))];
    fs.writeFileSync(archived, records.map(row => JSON.stringify(row)).join('\n') + '\n');
    replaceSqliteSessionStore(store, {});
    fs.writeFileSync(path.join(dir, 'sessions.archives.json'), JSON.stringify({ version: 1, entries: [{ sessionKey: key, agentId: 'main', label: 'Legacy archive',
      transcriptPath: archived, archivedAt: 1, originalWorkspaceId: null, originalFolderId: null, sessionsJsonSnapshot: {} }] }));
    expect(await describeSessionReference(config, { reference: key })).toMatchObject({ status: 'archived', sessionGeneration: id });
    const result = await createSessionsHistoryTool({ config, agentSessionKey: 'agent:main:requester' }).execute!('bounded-reference', { sessionKey: key, includeArchived: true, limit: 20 });
    expect(result.details).toMatchObject({ truncated: true, reference: { status: 'archived' } });
    expect((result.details as { messages: unknown[] }).messages.length).toBeLessThan(20);
  });
});
