import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { KnowledgeOperationsSettings } from '@/components/settings/KnowledgeOperationsSettings';
import { KnowledgeOperationsDiagnostics } from '@/components/settings/KnowledgeOperationsDiagnostics';
import { PROJECT_RAG_DEFAULTS, type RetrievalCapabilitySnapshotV1 } from '@shared/knowledge/operations';
import type { RetrievalReceiptV1 } from '@shared/knowledge/observability';
import { RERANK_MODEL_MANIFEST } from '@shared/knowledge/rerank';

const state = vi.hoisted(() => ({ workspaceId: 'project-a', sessionKey: 'agent:main:a' }));
const api = vi.hoisted(() => ({ operationsStatus: vi.fn(), operationsConfigure: vi.fn(), indexEnable: vi.fn(),
  indexPause: vi.fn(), indexResume: vi.fn(), indexRebuild: vi.fn(), indexReconcile: vi.fn(), indexCleanup: vi.fn(), indexDisable: vi.fn(),
  observabilityStatus: vi.fn() }));
vi.mock('@/lib/host-api', () => ({ hostApi: { knowledge: api } }));
vi.mock('@/stores/workspaces', () => ({ useWorkspacesStore: (select: (value: unknown) => unknown) => select({
  activeWorkspaceId: state.workspaceId, activeWorkspace: { activeSessionKey: state.sessionKey },
}) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
beforeEach(() => { vi.useFakeTimers(); vi.resetAllMocks(); state.workspaceId = 'project-a'; state.sessionKey = 'agent:main:a'; });
afterEach(() => { cleanup(); vi.useRealTimers(); });

function snapshot(generation = 'generation-a'): RetrievalCapabilitySnapshotV1 {
  return { schema: 'RetrievalCapabilitySnapshot/v1', owner: { namespaceId: 'wiki:test', workspaceId: state.workspaceId,
    sessionId: generation, sessionKey: state.sessionKey }, config: PROJECT_RAG_DEFAULTS, status: 'ready', reasons: [],
    index: { schema: 'IndexStatus/v1', status: 'running', lastError: null, sources: [], jobs: [], activeWorker: false,
      workerThreadIds: [], lagCount: 0, logicalDeletedCount: 0, cleanupPendingGenerations: 0,
      storage: { bytes: 1, budgetBytes: PROJECT_RAG_DEFAULTS.maxStorageBytes, budgetExceeded: false } },
    embedding: { mode: 'remote', status: 'ready', model: 'Qwen/Qwen3-VL-Embedding-8B', dimensions: 4096, spaceId: 'active-space', credentialEpoch: 1 },
    vector: { status: 'ready', requestedBackend: 'lancedb-ann', effectiveBackend: 'sqlite-flat',
      capability: { available: false, maxReferenceRows: 100000 }, generation: { generationId: 'vectors-a', spaceId: 'active-space', rowCount: 2, backend: 'sqlite-flat' }, indexing: false, reason: 'native unavailable' },
    rerank: { mode: 'remote', status: 'ready', model: 'Qwen/Qwen3-Reranker-0.6B', credentialEpoch: 1, models: RERANK_MODEL_MANIFEST } };
}
function receipt(id: string, generation = 'generation-a', createdAt = 1000): RetrievalReceiptV1 {
  return { schema: 'RetrievalReceipt/v1', receiptId: id, requestId: id, planId: id, createdAt, ownerKey: 'owner',
    sessionGeneration: generation, queryDigest: 'digest', policyVersion: 'v1', policyDigest: 'digest', profile: 'quality',
    effectiveProfile: 'lexical', status: 'partial', elapsedMs: 20, sources: [], generations: [],
    stages: [{ stage: 'rerank', status: 'unavailable', elapsedMs: 10, candidateCount: 2 }], fallbackCodes: ['rerank-failed'],
    model: null, usage: { inputTokens: null, outputTokens: null, costUsd: null }, dcs: null, modelRuns: [], feedback: { attach: 0, dismiss: 0 } };
}
async function expand() {
  await act(async () => {
    const details = screen.getByTestId('operations-details') as HTMLDetailsElement;
    details.open = true;
    fireEvent(details, new Event('toggle'));
  });
}

it('separates saved choices, configured reranking and the actual retrieval path', async () => {
  api.operationsStatus.mockResolvedValue({ success: true, operations: snapshot() });
  const row = receipt('current-request');
  row.sources = [
    { schema: 'SourceRef/v2', domain: 'wiki', authorityId: 'memory-wiki', namespaceId: 'wiki:test', subjectId: 'guide.md',
      revision: '1', sourceDigest: 'sha256:source-a', policyEpoch: 'policy-a' },
    { schema: 'SourceRef/v2', domain: 'native-memory', authorityId: 'memory-core', namespaceId: 'memory:test', subjectId: 'note.md',
      revision: '1', sourceDigest: 'sha256:source-b', policyEpoch: 'policy-b' },
  ];
  api.observabilityStatus.mockResolvedValue({ success: true, observability: { workspaceId: 'project-a', namespaceId: 'wiki:test', receipts: [row, receipt('other-session', 'old-generation', 2000)] } });
  await act(async () => { render(<MemoryRouter><KnowledgeOperationsSettings /></MemoryRouter>); });
  fireEvent.change(screen.getByTestId('operations-profile'), { target: { value: 'quality' } });
  expect(screen.getByTestId('operations-saved-profile')).toHaveTextContent('operations.profiles.local');
  expect(screen.getByTestId('operations-component-rerank')).toHaveTextContent('operations.configured');
  expect(api.observabilityStatus).not.toHaveBeenCalled();
  await expand();
  expect(screen.getByTestId('operations-field-dimensions')).toHaveTextContent('4096');
  expect(screen.getByTestId('operations-field-backendRequested')).toHaveTextContent('lancedb-ann');
  expect(screen.getByTestId('operations-field-backendEffective')).toHaveTextContent('sqlite-flat');
  expect(screen.getByTestId('operations-effective-profile')).toHaveTextContent('operations.paths.lexical');
  expect(screen.getByTestId('operations-last-retrieval')).toHaveTextContent('current-request');
  expect(screen.getByTestId('operations-last-retrieval')).toHaveTextContent('wiki, native-memory');
  expect(screen.getByTestId('operations-last-retrieval')).not.toHaveTextContent('other-session');
  expect(screen.getByTestId('operations-retained-sources')).toHaveTextContent('operations.notObserved');
  row.dcs = { runId: 'run', receiptDigest: 'digest', retainedSourceDigests: [] };
  await act(async () => { vi.advanceTimersByTime(2000); });
  expect(screen.getByTestId('operations-retained-sources')).toHaveTextContent(/^0$/);
});

it('drops late diagnostics from a previous generation and clears failed or foreign readbacks', async () => {
  let resolveOld!: (value: unknown) => void;
  api.observabilityStatus.mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; }))
    .mockResolvedValue({ success: true, observability: { workspaceId: 'project-a', namespaceId: 'wiki:test', receipts: [receipt('new-request', 'generation-b')] } });
  const view = render(<KnowledgeOperationsDiagnostics snapshot={snapshot()} />);
  await expand();
  await act(async () => { view.rerender(<KnowledgeOperationsDiagnostics snapshot={snapshot('generation-b')} />); });
  await act(async () => { resolveOld({ success: true, observability: { workspaceId: 'project-a', namespaceId: 'wiki:test', receipts: [receipt('old-request')] } }); });
  expect(screen.getByTestId('operations-last-retrieval')).toHaveTextContent('new-request');
  expect(screen.getByTestId('operations-last-retrieval')).not.toHaveTextContent('old-request');
  api.observabilityStatus.mockResolvedValue({ success: true, observability: { workspaceId: 'foreign', receipts: [receipt('foreign-request')] } });
  await act(async () => { vi.advanceTimersByTime(2000); });
  expect(screen.getByTestId('operations-last-retrieval')).toHaveTextContent('operations.receiptUnavailable');
  expect(screen.getByTestId('operations-last-retrieval')).not.toHaveTextContent('new-request');
  api.observabilityStatus.mockResolvedValue({ success: true, observability: { workspaceId: 'project-a', namespaceId: 'wiki:test', receipts: [] } });
  await act(async () => { vi.advanceTimersByTime(2000); });
  expect(screen.getByTestId('operations-last-retrieval')).toHaveTextContent('operations.noReceipt');
});

it('fences capability polls when the active session changes within the same workspace', async () => {
  let resolveOld!: (value: unknown) => void;
  const old = snapshot();
  api.operationsStatus.mockResolvedValue({ success: true, operations: old });
  const view = render(<MemoryRouter><KnowledgeOperationsSettings /></MemoryRouter>);
  await act(async () => {});
  api.operationsStatus.mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; }));
  await act(async () => { vi.advanceTimersByTime(2000); });
  state.sessionKey = 'agent:main:b';
  const next = snapshot('generation-b');
  next.embedding!.model = 'replacement-model';
  api.operationsStatus.mockResolvedValue({ success: true, operations: next });
  await act(async () => { view.rerender(<MemoryRouter><KnowledgeOperationsSettings /></MemoryRouter>); });
  await act(async () => { resolveOld({ success: true, operations: old }); });
  expect(screen.getByTestId('operations-field-embeddingModel')).toHaveTextContent('replacement-model');
  expect(screen.getByTestId('operations-field-session')).toHaveTextContent('generation-b');
});

it('shows component read failure without displaying provider exception text', async () => {
  const current = snapshot();
  current.embedding = undefined;
  current.componentReadFailures = ['embedding'];
  current.rerank!.error = 'secret provider failure';
  render(<KnowledgeOperationsDiagnostics snapshot={current} />);
  expect(screen.getByTestId('operations-component-embedding')).toHaveTextContent('embedding.states.unavailable');
  expect(screen.getByText('operations.componentReadFailed')).toBeInTheDocument();
  expect(document.body).not.toHaveTextContent('secret');
});

it('invalidates pending receipts when the library namespace changes without a session change', async () => {
  let resolveOld!: (value: unknown) => void;
  api.observabilityStatus.mockImplementationOnce(() => new Promise(resolve => { resolveOld = resolve; }))
    .mockResolvedValue({ success: true, observability: { workspaceId: 'project-a', namespaceId: 'wiki:replacement', receipts: [receipt('new-library')] } });
  const view = render(<KnowledgeOperationsDiagnostics snapshot={snapshot()} />);
  await expand();
  const next = snapshot();
  next.owner.namespaceId = 'wiki:replacement';
  await act(async () => { view.rerender(<KnowledgeOperationsDiagnostics snapshot={next} />); });
  await act(async () => { resolveOld({ success: true, observability: { workspaceId: 'project-a', namespaceId: 'wiki:test', receipts: [receipt('old-library')] } }); });
  expect(screen.getByTestId('operations-last-retrieval')).toHaveTextContent('new-library');
  expect(screen.getByTestId('operations-last-retrieval')).not.toHaveTextContent('old-library');
  api.observabilityStatus.mockResolvedValue({ success: true, observability: {
    workspaceId: 'project-a', namespaceId: 'wiki:test', receipts: [receipt('wrong-library')],
  } });
  await act(async () => { vi.advanceTimersByTime(2000); });
  expect(screen.getByTestId('operations-last-retrieval')).toHaveTextContent('operations.receiptUnavailable');
  expect(screen.getByTestId('operations-last-retrieval')).not.toHaveTextContent('wrong-library');
});
