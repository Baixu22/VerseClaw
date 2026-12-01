// @vitest-environment node
// R0-2: session hard-delete / emptyArchive must report partial failures
// instead of returning success:true when unlinks or index writes fail.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const state = vi.hoisted(() => ({
  configDir: null as string | null,
  failUnlinkSuffix: null as string | null,
  failWriteSuffix: null as string | null,
}));

// session-files.ts sweeps via node:fs promises, while deleteSession's index
// RMW uses the dynamic node:fs/promises import. Mock both specifiers with the
// same injected failure surfaces.
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    promises: {
      ...actual.promises,
      unlink: async (target: string | URL) => {
        if (state.failUnlinkSuffix && String(target).includes(state.failUnlinkSuffix)) {
          const err: NodeJS.ErrnoException = new Error('EACCES: permission denied, unlink ' + String(target));
          err.code = 'EACCES';
          throw err;
        }
        return actual.promises.unlink(target);
      },
      writeFile: async (target: string | URL, data: unknown, options?: unknown) => {
        if (state.failWriteSuffix && String(target).includes(state.failWriteSuffix)) {
          const err: NodeJS.ErrnoException = new Error('EBUSY: resource busy, open ' + String(target));
          err.code = 'EBUSY';
          throw err;
        }
        return (actual.promises.writeFile as (t: string | URL, d: unknown, o?: unknown) => Promise<void>)(target, data, options);
      },
    },
  };
});

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    writeFile: async (target: string | URL, data: unknown, options?: unknown) => {
      if (state.failWriteSuffix && String(target).includes(state.failWriteSuffix)) {
        const err: NodeJS.ErrnoException = new Error('EBUSY: resource busy, open ' + String(target));
        err.code = 'EBUSY';
        throw err;
      }
      return (actual.writeFile as (t: string | URL, d: unknown, o?: unknown) => Promise<void>)(target, data, options);
    },
  };
});

vi.mock('@electron/utils/paths', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@electron/utils/paths')>();
  return {
    ...actual,
    getOpenClawConfigDir: () => state.configDir as string,
    getDataDir: () => state.configDir as string,
    // This source test exercises C03 cleanup; built SEKB owns a separate DB cache.
    getOpenClawRuntimeDir: () => join(state.configDir as string, 'missing-openclaw-runtime'),
  };
});

vi.mock('@electron/services/session-cascade-delete', () => ({
  runHostSessionDerivativeCascade: vi.fn(async () => ({ success: true, removed: [], errors: [], retryable: false })),
}));

vi.mock('@electron/services/resource-tracker', () => ({
  getResourceTracker: () => ({ unregisterBySession: vi.fn(async () => 0), list: () => ({ resources: [] }) }),
}));

vi.mock('@electron/services/workspaces-api', async (original) => ({
  ...await original<typeof import('@electron/services/workspaces-api')>(),
  createWorkspacesApi: () => ({ list: async () => ({ success: true, profiles: [{ id: 'workspace-a', activeSessionKey: 'agent:main:abc123' }] }) }),
  getPersistedCoordinatorBinding: async () => null,
}));
vi.mock('@electron/services/agent-browser-api', () => ({
  getDefaultAgentBrowserService: () => ({ list: () => [], close: vi.fn() }),
}));

const tempRoots: string[] = [];

async function makeConfigDir(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'clawx-r0-2-sessions-'));
  tempRoots.push(root);
  const sessionsDir = join(root, 'agents', 'main', 'sessions');
  await mkdir(sessionsDir, { recursive: true });
  state.configDir = root;
  process.env.OPENCLAW_STATE_DIR = root;
  process.env.OPENCLAW_CONTEXT_ARCHIVE_DIR = join(root, 'context-archive');
  return sessionsDir;
}

beforeEach(() => {
  vi.clearAllMocks();
  state.failUnlinkSuffix = null;
  state.failWriteSuffix = null;
});

afterEach(async () => {
  state.configDir = null;
  delete process.env.OPENCLAW_CONTEXT_ARCHIVE_DIR;
  delete process.env.OPENCLAW_STATE_DIR;
  await Promise.all(tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('R0-2 sessions.delete partial failures', () => {
  it('returns partial with remainingPaths and keeps the index entry when an artefact unlink fails', async () => {
    const sessionsDir = await makeConfigDir();
    await writeFile(join(sessionsDir, 'sessions.json'), JSON.stringify({ 'agent:main:abc123': 'abc123.jsonl' }), 'utf8');
    await writeFile(join(sessionsDir, 'abc123.jsonl'), '{}', 'utf8');
    await writeFile(join(sessionsDir, 'abc123.jsonl.reset.bak'), '{}', 'utf8');
    state.failUnlinkSuffix = 'abc123.jsonl.reset.bak';

    const { createSessionsApi } = await import('@electron/services/sessions-api');
    const api = createSessionsApi();
    const result = await api.delete({ sessionKey: 'agent:main:abc123' } as never);

    expect(result.success).toBe(false);
    expect(result.partial).toBe(true);
    expect(result.remainingPaths?.some((path) => path.includes('abc123.jsonl.reset.bak'))).toBe(true);
    expect(result.error).toContain('Failed to unlink');

    // The entry must stay so the user can retry instead of seeing a fake success.
    const indexAfter = JSON.parse(await readFile(join(sessionsDir, 'sessions.json'), 'utf8')) as Record<string, unknown>;
    expect(indexAfter['agent:main:abc123']).toBe('abc123.jsonl');
  });

  it('returns partial when sessions.json read-modify-write fails after files were removed', async () => {
    const sessionsDir = await makeConfigDir();
    await writeFile(join(sessionsDir, 'sessions.json'), JSON.stringify({ 'agent:main:abc123': 'abc123.jsonl' }), 'utf8');
    await writeFile(join(sessionsDir, 'abc123.jsonl'), '{}', 'utf8');
    state.failWriteSuffix = 'sessions.json';

    const { createSessionsApi } = await import('@electron/services/sessions-api');
    const api = createSessionsApi();
    const result = await api.delete({ sessionKey: 'agent:main:abc123' } as never);

    expect(result.success).toBe(false);
    expect(result.partial).toBe(true);
    expect(result.error).toContain('sessions.json');
  });

  it('reports success only when every artefact and the index update succeed', async () => {
    const sessionsDir = await makeConfigDir();
    await writeFile(join(sessionsDir, 'sessions.json'), JSON.stringify({ 'agent:main:abc123': 'abc123.jsonl' }), 'utf8');
    await writeFile(join(sessionsDir, 'abc123.jsonl'), '{}', 'utf8');

    const { createSessionsApi } = await import('@electron/services/sessions-api');
    const api = createSessionsApi();
    const result = await api.delete({ sessionKey: 'agent:main:abc123' } as never);

    expect(result.success).toBe(true);
    const indexAfter = JSON.parse(await readFile(join(sessionsDir, 'sessions.json'), 'utf8')) as Record<string, unknown>;
    expect(indexAfter['agent:main:abc123']).toBeUndefined();
  });

  it('succeeds without a legacy sessions.json instead of failing the committed delete', async () => {
    // The runtime keeps sessions in its own store, so this agent has no mirror
    // index at all. The Gateway delete is authoritative: the local sweep must
    // report success and must not fabricate an empty sessions.json.
    await makeConfigDir();
    const sessionsDir = join(state.configDir as string, 'agents', 'main', 'sessions');

    const { createSessionsApi } = await import('@electron/services/sessions-api');
    const gatewayManager = { rpc: vi.fn(async (_method, params) => ({ ok: true, key: params.key, deleted: true,
      sessionId: 'abc123', operationId: params.operationId, journalState: 'runtime_committed' })) };
    const terminalManager = { listAll: () => [], countForSession: () => 0,
      reclaimForSession: vi.fn(async () => ({ attempted: 0, reclaimed: 0, kept: 0 })) };
    const result = await createSessionsApi({ gatewayManager: gatewayManager as never, terminalManager: terminalManager as never }).delete({ sessionKey: 'agent:main:abc123' } as never);

    expect(result.success, JSON.stringify(result)).toBe(true);
    expect(gatewayManager.rpc).toHaveBeenCalledWith('sessions.delete', expect.objectContaining({ key: 'agent:main:abc123', deleteTranscript: true }));
    await expect(access(join(sessionsDir, 'sessions.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('retries the real context cascade from a committed Runtime receipt without a legacy index', async () => {
    await makeConfigDir();
    const { openOpenClawStateDatabase, closeOpenClawStateDatabase } = await import('../../openclaw_runtime/src/state/openclaw-state-db');
    const { BlockStore } = await import('../../openclaw_runtime/src/context-engine/block-store');
    const { runHostSessionDerivativeCascade } = await import('@electron/services/session-cascade-delete');
    const actualCascade = await vi.importActual<typeof import('@electron/services/session-cascade-delete')>('@electron/services/session-cascade-delete');
    const { findSessionDeleteGateBySession } = await import('@electron/services/session-delete-gate');
    const { createSessionsApi } = await import('@electron/services/sessions-api');
    const { db } = openOpenClawStateDatabase({ env: { ...process.env, OPENCLAW_STATE_DIR: state.configDir! } });
    const store = new BlockStore(db);
    const key = 'agent:main:abc123';
    const scope = { workspaceId: 'workspace-a', projectId: 'workspace-a', sessionKey: key, sessionGeneration: 'abc123' } as import('../../shared/types/identity-scope').AutonomySessionScope;
    const identity = { scope, sessionId: 'abc123', credential: { taskNodeId: 'task-a' as import('../../shared/types/identity-scope').TaskId, sessionKey: scope.sessionKey, generation: 'abc123', epoch: 1 }, taskRevision: 1 };
    const execution: import('../../openclaw_runtime/src/context-engine/context-update').ContextUpdateExecution = {
      ...identity, sessionId: 'abc123', role: 'implementer',
      effectiveFromModelCall: { run: { runId: 'run-a' as import('../../shared/types/identity-scope').ScopedRunId['runId'], scope }, callId: 'next', modelCallIndex: 1 },
      readAuthority: () => ({ ...identity, sessionId: 'abc123', sources: [], permission: { allowed: true, decisionRef: 'd', policyDigest: 'p', revocationEpoch: 'r' } }),
    };
    const view = store.readContextUpdateView(identity);
    expect(await store.applyContextUpdate({ operationId: 'note-a', baseRevision: view.revision, baseDigest: view.digest, operation: 'note_replace', content: 'private note to delete' }, execution)).toMatchObject({ accepted: true });
    const archiveDir = join(process.env.OPENCLAW_CONTEXT_ARCHIVE_DIR!, 'abc123');
    await mkdir(archiveDir, { recursive: true });
    await writeFile(join(archiveDir, 'final.context-archive.json'), 'private archived payload');
    await writeFile(join(archiveDir, 'first.context-archive.json.pending'), 'private pending payload');
    vi.mocked(runHostSessionDerivativeCascade).mockImplementation(actualCascade.runHostSessionDerivativeCascade);
    const gateway = { rpc: vi.fn(async (_method: string, params: { operationId: string }) => ({ ok: true, key, deleted: true, sessionId: 'abc123', operationId: params.operationId, journalState: 'runtime_committed' })) };
    const terminalManager = { listAll: () => [], countForSession: () => 0, reclaimForSession: async () => ({ attempted: 0, reclaimed: 0, kept: 0 }) };
    const api = createSessionsApi({ gatewayManager: gateway as never, terminalManager: terminalManager as never });
    try {
      db.exec("CREATE TRIGGER refuse_context_delete BEFORE DELETE ON context_projection_heads BEGIN SELECT RAISE(ABORT, 'injected_context_delete_failure'); END");
      const first = await api.delete({ id: key });
      expect(first).toMatchObject({ success: false, retryable: true, recoveryRequired: true });
      const gate = await findSessionDeleteGateBySession(key);
      expect(gate?.runtimeReceipt?.sessionId).toBe('abc123');
      expect(gate?.localSweepCommitted).not.toBe(true);
      expect(store.readContextUpdateView(identity).revision).toBe(1);
      db.exec('DROP TRIGGER refuse_context_delete');
      const retried = await api.delete({ id: key, resumeOperationId: gate!.operationId });
      expect(retried).toMatchObject({ success: true, operationId: gate!.operationId });
      for (const table of ['context_projection_heads', 'context_projection_revisions', 'context_projection_cleanup', 'context_blocks']) {
        expect(db.prepare(`SELECT count(*) AS count FROM ${table}`).get()).toMatchObject({ count: 0 });
      }
      await expect(access(archiveDir)).rejects.toMatchObject({ code: 'ENOENT' });
      expect(await findSessionDeleteGateBySession(key)).toBeUndefined();
      expect(gateway.rpc.mock.calls.map(([, payload]) => payload.operationId)).toEqual([gate!.operationId, gate!.operationId]);
      const generationViews = [];
      for (const generation of ['old-generation', 'fresh-generation']) {
        const nextIdentity = { ...identity, sessionId: generation, scope: { ...scope, sessionGeneration: generation }, credential: { ...identity.credential, generation } };
        const nextExecution = { ...execution, ...nextIdentity, effectiveFromModelCall: { ...execution.effectiveFromModelCall, run: { ...execution.effectiveFromModelCall.run, scope: nextIdentity.scope } },
          readAuthority: () => ({ ...nextIdentity, sessionId: generation, sources: [], permission: execution.readAuthority([]).permission }) };
        const base = store.readContextUpdateView(nextIdentity);
        expect(await store.applyContextUpdate({ operationId: generation, baseRevision: base.revision, baseDigest: base.digest, operation: 'note_replace', content: `retain ${generation}` }, nextExecution)).toMatchObject({ accepted: true });
        const directory = join(process.env.OPENCLAW_CONTEXT_ARCHIVE_DIR!, generation);
        await mkdir(directory, { recursive: true });
        await writeFile(join(directory, 'snapshot.context-archive.json'), generation);
        generationViews.push({ identity: nextIdentity, view: store.readContextUpdateView(nextIdentity), directory });
      }
      const sessionsDir = join(state.configDir!, 'agents', 'main', 'sessions');
      const { replaceSqliteSessionStore, closeSqliteSessionStoreDatabase } = await import('../../openclaw_runtime/src/config/sessions/store-sqlite');
      const sessionStorePath = join(sessionsDir, 'sessions.json');
      replaceSqliteSessionStore(sessionStorePath, { [key]: { sessionId: 'fresh-generation', updatedAt: 1 } });
      const legacyBlock = { block_id: 'legacy-key-note', session_id: key, block_type: 'notes' as const, source_system: 'agent-notes' as const,
        mutability: 'agent_writable' as const, summary: 'legacy', full_content: 'fresh legacy owner', entities: [], valid_at: new Date(),
        compression_depth: 0 as const, entity_extraction_status: 'empty' as const, presence: { always_on: false } };
      expect(await store.upsert(legacyBlock, { write_origin: 'context_write' })).toMatchObject({ accepted: true });
      const journalDir = join(state.configDir!, 'dcs-experience-journal');
      await mkdir(journalDir, { recursive: true });
      const journal = join(journalDir, 'legacy-owner.json');
      await writeFile(journal, JSON.stringify({ sessionId: key, note: 'fresh legacy owner' }));
      const transcriptDirectory = join(sessionsDir, 'topics');
      await mkdir(transcriptDirectory, { recursive: true });
      const transcriptPath = join(transcriptDirectory, 'old-generation-topic-42.archived.jsonl');
      await writeFile(transcriptPath, '{}');
      await writeFile(join(sessionsDir, 'sessions.archives.json'), JSON.stringify({ version: 1, entries: [{ sessionKey: key, agentId: 'main', transcriptPath, sessionsJsonSnapshot: { sessionId: 'old-generation' } }] }));
      db.exec("CREATE TRIGGER refuse_archive_projection BEFORE DELETE ON context_projection_heads WHEN OLD.session_id='old-generation' BEGIN SELECT RAISE(ABORT, 'injected_archive_projection_failure'); END");
      const archiveFailure = await api.permanentDelete({ id: key });
      expect(archiveFailure).toMatchObject({ success: false });
      expect(store.readContextUpdateView(generationViews[0].identity)).toEqual(generationViews[0].view);
      expect(await store.query({ requester_session_id: 'old-generation', session_id: 'old-generation', block_types: ['notes'] })).toHaveLength(1);
      expect(await store.enumerateBySession(key)).toHaveLength(1);
      db.exec('DROP TRIGGER refuse_archive_projection');
      const removedArchive = await api.permanentDelete({ id: key });
      expect(removedArchive).toMatchObject({ success: true });
      expect(store.readContextUpdateView(generationViews[0].identity).revision).toBe(0);
      expect(store.readContextUpdateView(generationViews[1].identity)).toEqual(generationViews[1].view);
      await expect(access(generationViews[0].directory)).rejects.toMatchObject({ code: 'ENOENT' });
      expect(await readFile(join(generationViews[1].directory, 'snapshot.context-archive.json'), 'utf8')).toBe('fresh-generation');
      const remainingGenerations = db.prepare('SELECT DISTINCT session_id FROM context_projection_cleanup').all();
      expect(remainingGenerations).toEqual([{ session_id: 'fresh-generation' }]);
      expect(await store.enumerateBySession(key)).toHaveLength(1);
      expect(await readFile(journal, 'utf8')).toContain('fresh legacy owner');
      replaceSqliteSessionStore(sessionStorePath, {});
      await writeFile(transcriptPath, '{}');
      await writeFile(join(sessionsDir, 'sessions.archives.json'), JSON.stringify({ version: 1, entries: [{ sessionKey: key, agentId: 'main', transcriptPath, sessionsJsonSnapshot: { sessionId: 'old-generation' } }] }));
      const legacyDeleted = await api.permanentDelete({ id: key });
      expect(legacyDeleted).toMatchObject({ success: true });
      expect(await store.enumerateBySession(key)).toHaveLength(0);
      await expect(access(journal)).rejects.toMatchObject({ code: 'ENOENT' });
      closeSqliteSessionStoreDatabase(sessionStorePath);
      if (process.env.CLAWX_C03_OUTPUT) {
        await mkdir(process.env.CLAWX_C03_OUTPUT, { recursive: true });
        await writeFile(join(process.env.CLAWX_C03_OUTPUT, 'runtime-delete-cascade.json'), JSON.stringify({ driven_by: 'agent', runtimeReceipt: 'fixture', observations: [{ first, retried, residualRows: 0, archiveDirectoryAbsent: true }, { removedArchive, remainingGenerations, freshGenerationPreserved: true, legacyLiveOwnerPreserved: true, legacyDeleted }] }, null, 2));
      }
    } finally {
      vi.mocked(runHostSessionDerivativeCascade).mockResolvedValue({ success: true, removed: [], errors: [], retryable: false });
      closeOpenClawStateDatabase();
    }
  });

  it('keeps an unverified missing local store as a failure', async () => {
    const sessionsDir = await makeConfigDir();
    const { createSessionsApi } = await import('@electron/services/sessions-api');
    const result = await createSessionsApi().delete({ id: 'agent:main:abc123' });
    expect(result).toMatchObject({ success: false, error: expect.stringContaining('Could not read sessions.json') });
    await expect(access(join(sessionsDir, 'sessions.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('retries the same runtime operation until its terminal owner confirms cleanup', async () => {
    await makeConfigDir();
    const { createSessionsApi } = await import('@electron/services/sessions-api');
    const { findSessionDeleteGateBySession } = await import('@electron/services/session-delete-gate');
    const gatewayManager = { rpc: vi.fn(async (_method, params) => ({ ok: true, key: params.key, deleted: true,
      sessionId: 'abc123', operationId: params.operationId, journalState: 'runtime_committed' })) };
    const terminalManager = { listAll: () => [{ sessionKey: 'agent:main:abc123', workspaceId: 'workspace-a', expectedSessionId: 'abc123' }],
      countForSession: () => 1, reclaimForSession: vi.fn(async () => ({ attempted: 1, reclaimed: 0, kept: 0, failed: 1 })) };
    const api = createSessionsApi({ gatewayManager: gatewayManager as never, terminalManager: terminalManager as never });
    expect(await api.delete({ id: 'agent:main:abc123' })).toMatchObject({ success: false,
      resourceReclamation: { recoveryRequired: true, owners: expect.arrayContaining([expect.objectContaining({ kind: 'terminal', outcome: 'failed' })]) } });
    expect((await findSessionDeleteGateBySession('agent:main:abc123'))?.terminalClosed).not.toBe(true);
    const firstOperation = gatewayManager.rpc.mock.calls[0][1].operationId;
    terminalManager.reclaimForSession.mockResolvedValue({ attempted: 1, reclaimed: 1, kept: 0, failed: 0 });
    expect(await api.delete({ id: 'agent:main:abc123' })).toMatchObject({ success: true });
    expect(gatewayManager.rpc.mock.calls[1][1].operationId).toBe(firstOperation);
    expect(await findSessionDeleteGateBySession('agent:main:abc123')).toBeUndefined();
  });

  it('removes runtime .jsonl.deleted.<timestamp> transcripts during hard delete', async () => {
    const sessionsDir = await makeConfigDir();
    await writeFile(join(sessionsDir, 'sessions.json'), JSON.stringify({ 'agent:main:abc123': 'abc123.jsonl' }), 'utf8');
    await writeFile(join(sessionsDir, 'abc123.jsonl'), '{}', 'utf8');
    const deletedPath = join(sessionsDir, 'abc123.jsonl.deleted.2026-08-22T00-00-00.000Z');
    await writeFile(deletedPath, '{}', 'utf8');

    const { createSessionsApi } = await import('@electron/services/sessions-api');
    const result = await createSessionsApi().delete({ sessionKey: 'agent:main:abc123' } as never);

    expect(result.success).toBe(true);
    await expect(access(deletedPath)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

describe('R0-2 context archive cleanup (#101)', () => {
  it('permanentDelete removes the context archive and retains the archive index on partial failure', async () => {
    const sessionsDir = await makeConfigDir();
    const archiveRoot = process.env.OPENCLAW_CONTEXT_ARCHIVE_DIR as string;
    const archiveSessionDir = join(archiveRoot, 'arch1');
    await mkdir(archiveSessionDir, { recursive: true });
    await writeFile(join(sessionsDir, 'sessions.archives.json'), JSON.stringify({
      version: 1,
      entries: [{
        sessionKey: 'agent:main:arch1',
        agentId: 'main',
        transcriptPath: join(sessionsDir, 'arch1.archived.jsonl'),
      }],
    }), 'utf8');
    await writeFile(join(sessionsDir, 'arch1.archived.jsonl'), '{}', 'utf8');
    const contextArchive = join(archiveSessionDir, 'snapshot.context-archive.json');
    await writeFile(contextArchive, '{}', 'utf8');
    state.failUnlinkSuffix = 'snapshot.context-archive.json';

    const { createSessionsApi } = await import('@electron/services/sessions-api');
    const result = await createSessionsApi().permanentDelete({ sessionKey: 'agent:main:arch1' } as never) as {
      success: boolean;
      remainingPaths?: string[];
    };

    expect(result.success).toBe(false);
    expect(result.remainingPaths?.some((entry) => entry.endsWith('snapshot.context-archive.json'))).toBe(true);
    const indexAfter = JSON.parse(await readFile(join(sessionsDir, 'sessions.archives.json'), 'utf8')) as { entries: Array<{ sessionKey: string }> };
    expect(indexAfter.entries.map((entry) => entry.sessionKey)).toContain('agent:main:arch1');
  });

  it('emptyArchive removes the context archive when all derivatives are deletable', async () => {
    const sessionsDir = await makeConfigDir();
    const archiveRoot = process.env.OPENCLAW_CONTEXT_ARCHIVE_DIR as string;
    const archiveSessionDir = join(archiveRoot, 'arch2');
    await mkdir(archiveSessionDir, { recursive: true });
    await writeFile(join(sessionsDir, 'sessions.archives.json'), JSON.stringify({
      version: 1,
      entries: [{
        sessionKey: 'agent:main:arch2',
        agentId: 'main',
        transcriptPath: join(sessionsDir, 'arch2.archived.jsonl'),
      }],
    }), 'utf8');
    await writeFile(join(sessionsDir, 'arch2.archived.jsonl'), '{}', 'utf8');
    const contextArchive = join(archiveSessionDir, 'snapshot.context-archive.json');
    await writeFile(contextArchive, '{}', 'utf8');

    const { createSessionsApi } = await import('@electron/services/sessions-api');
    const result = await createSessionsApi().emptyArchive({ agentId: 'main' } as never);

    expect(result.success).toBe(true);
    await expect(access(contextArchive)).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

describe('R0-2 sessions.emptyArchive failures', () => {
  it('does not report success when an archived file could not be removed', async () => {
    const sessionsDir = await makeConfigDir();
    await writeFile(join(sessionsDir, 'sessions.archives.json'), JSON.stringify({
      version: 1,
      entries: [{
        sessionKey: 'agent:main:arch1',
        agentId: 'main',
        transcriptPath: join(sessionsDir, 'arch1.archived.jsonl'),
      }],
    }), 'utf8');
    await writeFile(join(sessionsDir, 'arch1.archived.jsonl'), '{}', 'utf8');
    await writeFile(join(sessionsDir, 'arch1.deleted.jsonl'), '{}', 'utf8');
    state.failUnlinkSuffix = 'arch1.deleted.jsonl';

    const { createSessionsApi } = await import('@electron/services/sessions-api');
    const api = createSessionsApi();
    const result = await api.emptyArchive({ agentId: 'main' });

    expect(result.success).toBe(false);
    expect(result.error).toContain('could not be removed');
  });
});
