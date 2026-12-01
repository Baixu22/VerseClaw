// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { registerMemoryWikiGatewayMethods } from '../../openclaw_runtime/extensions/memory-wiki/src/gateway';
import { resolveMemoryWikiConfig } from '../../openclaw_runtime/extensions/memory-wiki/src/config';
import type { RetrievalCapabilitySnapshotV1 } from '@shared/knowledge/operations';

type Api = Parameters<typeof registerMemoryWikiGatewayMethods>[0]['api'];
type Handler = Parameters<Api['registerGatewayMethod']>[1];
function fixture(profile: 'local' | 'quality' = 'quality', readableSource = true) {
  const handlers = new Map<string, Handler>();
  const embedding = { status: vi.fn(() => ({ mode: 'remote', status: 'ready', spaceId: 'current-space', dimensions: 4096, credentialEpoch: 1 })) };
  const vector = { status: vi.fn(() => ({ status: 'ready', generation: { spaceId: 'current-space', generationId: 'current-generation', rowCount: 2 },
    requestedBackend: 'sqlite-flat', effectiveBackend: 'sqlite-flat', capability: { available: true, maxReferenceRows: 100000 }, indexing: false, reason: null })) };
  const rerank = { status: vi.fn(() => ({ mode: 'remote', status: 'ready', credentialEpoch: 1, models: [] })) };
  registerMemoryWikiGatewayMethods({
    api: { registerGatewayMethod: (name: string, handler: Handler) => { handlers.set(name, handler); } } as unknown as Api,
    config: resolveMemoryWikiConfig({ vault: { path: 'D:/agent-built-operations-vault' }, retrieval: { profile } }),
    projection: { status: () => ({ schema: 'IndexStatus/v1', status: 'running', sources: readableSource ? [{ eligible: true, activeGeneration: 'source-generation' }] : [],
      jobs: [], lagCount: 0, storage: { bytes: 100, budgetExceeded: false } }) } as never,
    embedding: embedding as never, vector: vector as never, rerank: rerank as never,
  });
  return { embedding, vector, rerank, read: async () => {
    const respond = vi.fn();
    await handlers.get('wiki.operations.status')!({ params: { readIdentity: { workspaceId: 'workspace', sessionId: 'generation', agentSessionKey: 'agent:main:session' } },
      client: { connect: { client: { mode: 'backend' } } }, respond } as never);
    expect(respond).toHaveBeenCalledWith(true, expect.any(Object));
    return respond.mock.calls[0][1] as RetrievalCapabilitySnapshotV1;
  } };
}

describe('operations capability readback', () => {
  it('requires an active vector generation for the current embedding space', async () => {
    const f = fixture();
    expect((await f.read()).status).toBe('ready');
    f.vector.status.mockReturnValue({ ...f.vector.status(), generation: null } as never);
    expect(await f.read()).toMatchObject({ status: 'degraded', reasons: expect.arrayContaining(['vector-generation-unavailable']) });
  });

  it('rejects mixed embedding spaces sampled during a provider change', async () => {
    const f = fixture();
    f.vector.status.mockReturnValue({ ...f.vector.status(), generation: { spaceId: 'old-space', generationId: 'old', rowCount: 2 } });
    expect(await f.read()).toMatchObject({ status: 'degraded', reasons: expect.arrayContaining(['embedding-space-mismatch']) });
  });

  it('keeps an active empty generation available in its matching space', async () => {
    const f = fixture();
    f.vector.status.mockReturnValue({ ...f.vector.status(), generation: { spaceId: 'current-space', generationId: 'empty', rowCount: 0 } });
    expect(await f.read()).toMatchObject({ status: 'ready', reasons: [] });
  });

  it.each(['embedding', 'vector', 'rerank'] as const)('identifies a failed %s status read without returning the exception', async component => {
    const f = fixture();
    f[component].status.mockImplementation(() => { throw Error('provider secret must stay private'); });
    const snapshot = await f.read();
    expect(snapshot).toMatchObject({ status: 'degraded', componentReadFailures: [component] });
    expect(JSON.stringify(snapshot)).not.toContain('secret');
    expect(snapshot.owner).toMatchObject({ workspaceId: 'workspace', sessionId: 'generation', sessionKey: 'agent:main:session' });
  });

  it('keeps local retrieval ready while optional component status reads fail', async () => {
    const f = fixture('local');
    f.embedding.status.mockImplementation(() => { throw Error('embedding provider secret'); });
    f.vector.status.mockImplementation(() => { throw Error('vector backend secret'); });
    f.rerank.status.mockImplementation(() => { throw Error('optional provider unavailable'); });
    const snapshot = await f.read();
    expect(snapshot).toMatchObject({ status: 'ready', reasons: [], componentReadFailures: ['embedding', 'vector', 'rerank'] });
    expect(JSON.stringify(snapshot)).not.toContain('secret');
  });

  it('reports an empty owner library as enabled without inventing an active capability', async () => {
    const snapshot = await fixture('quality', false).read();
    expect(snapshot).toMatchObject({
      status: 'enabled',
      reasons: [],
      index: { status: 'running', sources: [], lagCount: 0 },
    });
  });
});
