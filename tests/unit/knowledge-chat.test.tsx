import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { KnowledgeChat, type KnowledgeChatContext } from '@/pages/Chat/KnowledgeChat';

const knowledge = vi.hoisted(() => ({
  status: vi.fn(), search: vi.fn(), get: vi.fn(), recordKnowledgeReference: vi.fn(),
  answerFromSourceSet: vi.fn(), createDraft: vi.fn(), createInboxItem: vi.fn(), stewardReview: vi.fn(),
  applyDraft: vi.fn(), applyReviewedChange: vi.fn(),
}));
const relay = vi.hoisted(() => ({ sendToChat: vi.fn(), decideApproval: vi.fn() }));
vi.mock('@/lib/host-api', () => ({ hostApi: { knowledge, sessions: { sendToChat: relay.sendToChat }, permissions: { decideApproval: relay.decideApproval } } }));
vi.mock('react-i18next', async (importOriginal) => ({
  ...await importOriginal<typeof import('react-i18next')>(),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

function Destination() {
  const location = useLocation();
  return <output data-testid="destination">{JSON.stringify({ search: location.search, state: location.state })}</output>;
}
function renderChat(context: KnowledgeChatContext = {}) {
  return render(<MemoryRouter initialEntries={[{ pathname: '/', search: '?knowledge=ask&uiVersion=legacy', state: { knowledgeContext: context } }]}>
    <Routes><Route path="/" element={<KnowledgeChat />} /><Route path="/knowledge" element={<Destination />} /></Routes>
  </MemoryRouter>);
}

describe('Chat knowledge mode', () => {
  it('keeps long histories and persists an acknowledged delivery after approval', async () => {
    const key = 'clawx.knowledge.librarian.checkpoint.v1.[null,null,[]]';
    const messages = Array.from({ length: 32 }, (_, i) => ({
      id: 'saved-' + i, role: i % 2 ? 'assistant' : 'user', content: 'Turn ' + i, createdAt: '2026-11-26T00:00:00Z',
    }));
    localStorage.setItem(key, JSON.stringify({ version: 1, messages }));
    relay.sendToChat.mockResolvedValueOnce({ success: false, approvalRequired: true, approval: { id: 'approval-1' } })
      .mockResolvedValueOnce({ runId: 'confirmed' });
    relay.decideApproval.mockResolvedValue({ success: true });
    renderChat({ homeSessionKey: 'agent:main:main', homeGeneration: 'gen-a' });
    expect(screen.getByText('Turn 0')).toBeVisible();
    const button = screen.getAllByTestId('knowledge-relay-home').at(-1)!;
    fireEvent.click(button);
    await waitFor(() => expect(button).toHaveTextContent('conversation.approve'));
    expect(relay.decideApproval).not.toHaveBeenCalled();
    fireEvent.click(button);
    await waitFor(() => expect(button).toHaveTextContent('conversation.openHome'));
    const [params] = relay.sendToChat.mock.calls[0];
    expect(params).toMatchObject({ key: 'agent:main:main', expectedSessionId: 'gen-a' });
    expect(params.message).toContain('Turn 30\n\nTurn 31');
    expect(relay.sendToChat).toHaveBeenLastCalledWith(params, 'approval-1');
    expect(JSON.parse(localStorage.getItem(key)!).messages[31].mainChatDeliveries[0].runId).toBe('confirmed');
  });
  it('sends the selected open mode and preserves the exact citation pointer on navigation', async () => {
    const original = { schema: 'SourceRef/v2', domain: 'wiki', authorityId: 'memory-wiki', namespaceId: 'fixture', subjectId: 'port.md', revision: '2', sourceDigest: 'sha256:raw', policyEpoch: 'epoch', locator: { coordinateSpace: 'raw-source-utf8-v1', startByte: 0, endByteExclusive: 100, startLine: 1, endLine: 8 } };
    const quote = { ...original, locator: { ...original.locator, startByte: 50, endByteExclusive: 60, startLine: 4, endLine: 4 } };
    knowledge.answerFromSourceSet.mockResolvedValue({ success: true, answerMode: 'open', answer: 'A cited statement.', groundingStatus: 'partial', unknowns: [], suggestedNextActions: [],
      sources: [{ id: 'port', title: 'Port', lookup: 'port.md', excerpt: 'Source', citation: { refId: 'pin', sourceRef: original, revision: '2', contentDigest: 'sha256:chunk' } }],
      claims: [{ kind: 'source', text: 'Statement', citations: [{ sourceId: 'pin', quote: 'Source', sourceRef: quote }], evidenceStatus: { semanticSupport: 'supported' } }],
      retrievalDiagnostics: { resultCount: 1 } });
    renderChat();
    fireEvent.change(screen.getByTestId('knowledge-answer-mode'), { target: { value: 'open' } });
    fireEvent.change(screen.getByTestId('knowledge-librarian-question'), { target: { value: 'Port?' } });
    fireEvent.click(screen.getByTestId('knowledge-librarian-ask'));
    await screen.findByText('A cited statement.');
    expect(knowledge.answerFromSourceSet).toHaveBeenCalledWith(expect.objectContaining({ answerMode: 'open' }));
    fireEvent.click(screen.getByTestId('knowledge-librarian-source'));
    const destination = JSON.parse((await screen.findByTestId('destination')).textContent!);
    expect(destination.state.knowledgeCitation.sourceRef).toEqual(quote);
  });
  beforeEach(() => {
    cleanup();
    vi.resetAllMocks();
    localStorage.clear();
    knowledge.status.mockResolvedValue({ success: true, status: { vaultPath: 'C:/vault' } });
    knowledge.createDraft.mockResolvedValue({ success: true, draft: { id: 'draft-new' } });
    knowledge.recordKnowledgeReference.mockResolvedValue({ success: true });
  });

  it('restores the v1 checkpoint and opens its citation in Library', async () => {
    localStorage.setItem('clawx.knowledge.librarian.checkpoint.v1.[null,null,[]]', JSON.stringify({
      version: 1, updatedAt: '2026-09-14T00:00:00Z', editorTitle: 'Original note', editorSource: '',
      messages: [{ id: 'old-answer', role: 'assistant', content: 'Saved answer', createdAt: '2026-09-14T00:00:00Z',
        citations: [{ lookup: 'wiki/decision.md', title: 'Decision', excerpt: 'Reviewed evidence.' }] }],
    }));
    renderChat({ editorTitle: 'Unfinished draft', editorBody: 'Retain this text.', editorMode: 'edit' });
    expect(await screen.findByTestId('knowledge-librarian-message-assistant')).toHaveTextContent('Saved answer');
    fireEvent.click(screen.getByTestId('knowledge-librarian-citation'));
    const result = JSON.parse((await screen.findByTestId('destination')).textContent!);
    expect(new URLSearchParams(result.search).get('lookup')).toBe('wiki/decision.md');
    expect(new URLSearchParams(result.search).get('uiVersion')).toBe('legacy');
    expect(result.state.knowledgeContext.editorBody).toBe('Retain this text.');
    expect(knowledge.search).not.toHaveBeenCalled();
    expect(knowledge.applyReviewedChange).not.toHaveBeenCalled();
  });

  it('uses selected sources and saves a cited draft only after the explicit action', async () => {
    const refs = [{ id: 'wiki/decision.md', kind: 'wiki' as const, path: 'wiki/decision.md' }];
    knowledge.answerFromSourceSet.mockResolvedValue({
      success: true, answer: 'A source-backed answer.', question: 'What was decided?',
      sources: [{ id: 'wiki/decision.md', lookup: 'wiki/decision.md', title: 'Decision', excerpt: 'Reviewed evidence.' }],
      unknowns: [], suggestedNextActions: [], confidence: 0.8, groundingStatus: 'grounded',
      retrievalDiagnostics: { query: 'What was decided?', corpus: 'wiki', resultCount: 1 },
    });
    renderChat({ sourceRefs: refs, sourceSetId: 'source-set-1', sourceSetTitle: 'Decision sources' });
    fireEvent.change(screen.getByTestId('knowledge-librarian-question'), { target: { value: 'What was decided?' } });
    fireEvent.click(screen.getByTestId('knowledge-librarian-ask'));
    expect(await screen.findByTestId('knowledge-librarian-answer-section')).toHaveTextContent('A source-backed answer.');
    expect(screen.queryByText('80%')).not.toBeInTheDocument();
    expect(knowledge.answerFromSourceSet).toHaveBeenCalledWith({ target: { kind: 'source-set' }, requestId: expect.any(String), question: 'What was decided?', sourceRefs: refs, sourceSetId: 'source-set-1', synthesis: true, history: [], answerMode: 'strict' });
    expect(knowledge.search).not.toHaveBeenCalled();
    expect(knowledge.createDraft).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('knowledge-librarian-save-draft'));
    const result = JSON.parse((await screen.findByTestId('destination')).textContent!);
    expect(new URLSearchParams(result.search).get('id')).toBe('draft-new');
    expect(new URLSearchParams(result.search).get('view')).toBe('review-queue');
    expect(result.state.knowledgeContext.sourceRefs).toEqual(refs);
    expect(knowledge.createDraft).toHaveBeenCalledWith(expect.objectContaining({ sourceIds: ['wiki/decision.md'] }));
    expect(knowledge.applyDraft).not.toHaveBeenCalled();
    expect(knowledge.applyReviewedChange).not.toHaveBeenCalled();
    cleanup();
    renderChat({ sourceRefs: refs, sourceSetId: 'source-set-1' });
    expect(await screen.findByTestId('chat-user-message-bubble')).toHaveTextContent('What was decided?');
    expect(screen.getByTestId('knowledge-librarian-answer-section')).toHaveTextContent('A source-backed answer.');
  });

  it('isolates source sets and records a late reply in its original thread', async () => {
    const legacy = 'clawx.knowledge.librarian.checkpoint.v1';
    localStorage.setItem(legacy, JSON.stringify({ version: 1, messages: [{ id: 'old', role: 'assistant', content: 'Unscoped history', createdAt: '2026-11-26' }] }));
    const a = { sourceSetId: 'a', sourceSetTitle: 'Release', sourceRefs: [{ id: 'a', kind: 'wiki' as const }] };
    const b = { sourceSetId: 'b', sourceSetTitle: 'Support', sourceRefs: [{ id: 'b', kind: 'wiki' as const }] };
    const view = (context: KnowledgeChatContext) => <MemoryRouter><KnowledgeChat context={context} /></MemoryRouter>;
    const rendered = render(view(a));
    let finish!: (result: unknown) => void;
    knowledge.answerFromSourceSet.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    fireEvent.change(screen.getByTestId('knowledge-librarian-question'), { target: { value: 'Only for Release' } });
    fireEvent.click(screen.getByTestId('knowledge-librarian-ask'));
    expect(knowledge.answerFromSourceSet).toHaveBeenCalledWith(expect.objectContaining({ history: [] }));
    rendered.rerender(view(b));
    await act(async () => finish({ success: true, answer: 'Late answer for Release', sources: [], unknowns: [], suggestedNextActions: [], groundingStatus: 'partial', retrievalDiagnostics: { resultCount: 0 } }));
    expect(screen.queryByText('Only for Release')).toBeNull();
    expect(screen.queryByText('Late answer for Release')).toBeNull();
    expect(screen.queryByText('Unscoped history')).toBeNull();
    rendered.rerender(view(a));
    expect(screen.getByTestId('knowledge-librarian-message-user')).toHaveTextContent('Only for Release');
    expect(screen.getByTestId('knowledge-librarian-answer-section')).toHaveTextContent('Late answer for Release');
    expect(localStorage.getItem(legacy)).toContain('Unscoped history');
  });

  it('follows the Host evidence request, failure, retry and bounded follow-up context', async () => {
    let resolveSearch!: (value: unknown) => void;
    knowledge.answerFromSourceSet.mockReturnValueOnce(new Promise((resolve) => { resolveSearch = resolve; }));
    renderChat();
    const page = screen.getByTestId('knowledge-chat-page');
    fireEvent.focus(screen.getByTestId('knowledge-librarian-question'));
    expect(page).toHaveAttribute('data-bot-state', 'listening');
    fireEvent.change(screen.getByTestId('knowledge-librarian-question'), { target: { value: 'Find the decision' } });
    fireEvent.click(screen.getByTestId('knowledge-librarian-ask'));
    expect(page).toHaveAttribute('data-bot-state', 'waiting');
    await act(async () => resolveSearch({ success: true, answer: 'Keep sources.', sources: [{ id: 'decision.md', lookup: 'decision.md', title: 'Decision', excerpt: 'Keep sources.' }], groundingStatus: 'partial', unknowns: [], suggestedNextActions: [], retrievalDiagnostics: { query: 'Find the decision', corpus: 'wiki', resultCount: 1 } }));
    expect(page).toHaveAttribute('data-bot-state', 'finished');
    expect(screen.getByTestId('knowledge-librarian-answer-section').querySelector('.codex-markdown')).not.toBeNull();
    knowledge.answerFromSourceSet.mockRejectedValueOnce(new Error('Search unavailable'));
    fireEvent.change(screen.getByTestId('knowledge-librarian-question'), { target: { value: 'Retry this question' } });
    fireEvent.click(screen.getByTestId('knowledge-librarian-ask'));
    expect(await screen.findByTestId('knowledge-librarian-error')).toHaveTextContent('Search unavailable');
    expect(page).toHaveAttribute('data-bot-state', 'failed');
    knowledge.answerFromSourceSet.mockResolvedValueOnce({ success: true, answer: 'Missing evidence', sources: [], groundingStatus: 'missing_sources', unknowns: ['No sources'], suggestedNextActions: [], retrievalDiagnostics: { query: 'Retry this question', corpus: 'wiki', resultCount: 0 } });
    fireEvent.click(screen.getByTestId('knowledge-librarian-retry'));
    await waitFor(() => expect(page).toHaveAttribute('data-bot-state', 'confused'));
    expect(knowledge.answerFromSourceSet).toHaveBeenLastCalledWith(expect.objectContaining({ question: 'Retry this question', synthesis: true, history: expect.arrayContaining([expect.objectContaining({ role: 'assistant', content: 'Keep sources.' })]) }));
    expect(knowledge.search).not.toHaveBeenCalled();
    expect(knowledge.applyDraft).not.toHaveBeenCalled();
  });

  it('preserves source version evidence and hides unmeasured confidence in excerpt responses', async () => {
    const refs = [{ id: 'wiki/decision.md', kind: 'wiki' as const, path: 'wiki/decision.md' }];
    knowledge.answerFromSourceSet.mockResolvedValueOnce({
      success: true, answer: 'Selected source excerpts.', question: 'What was decided?',
      sources: [{
        id: refs[0].id, lookup: refs[0].path, path: refs[0].path, title: 'Decision', excerpt: 'Review first.',
        citation: { owner: 'memory-wiki', subjectId: refs[0].path, revision: '19', contentDigest: 'sha256:read-range' },
        readRange: { fromLine: 1, toLine: 80, totalLines: 120, truncated: true },
      }],
      unknowns: ['Only lines 1-80 were read.'], suggestedNextActions: [], groundingStatus: 'partial',
      retrievalDiagnostics: { query: 'What was decided?', corpus: 'wiki', resultCount: 1 },
    });
    renderChat({ sourceRefs: refs });
    fireEvent.change(screen.getByTestId('knowledge-librarian-question'), { target: { value: 'What was decided?' } });
    fireEvent.click(screen.getByTestId('knowledge-librarian-ask'));
    expect(await screen.findByTestId('knowledge-librarian-answer-section')).toHaveTextContent('Selected source excerpts.');
    expect(screen.getByTestId('knowledge-librarian-unknowns-section')).toHaveTextContent('Only lines 1-80 were read.');
    expect(screen.queryByText('librarian.confidence')).not.toBeInTheDocument();
    expect(screen.queryByText('NaN%')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('knowledge-librarian-save-draft'));
    await waitFor(() => expect(knowledge.createDraft).toHaveBeenCalledWith(expect.objectContaining({
      sourceRefs: [expect.objectContaining({ revision: '19', contentDigest: 'sha256:read-range' })],
      metadata: expect.objectContaining({ groundingStatus: 'partial' }),
    })));
    expect(knowledge.applyReviewedChange).not.toHaveBeenCalled();
  });

  it('reflects source-set waiting and the actual draft/review phases before opening governed review', async () => {
    let finishAnswer!: (value: unknown) => void;
    let finishDraft!: (value: unknown) => void;
    let finishReview!: (value: unknown) => void;
    const refs = [{ id: 'decision.md', kind: 'wiki' as const }];
    knowledge.answerFromSourceSet.mockReturnValueOnce(new Promise((resolve) => { finishAnswer = resolve; }));
    renderChat({ sourceRefs: refs });
    const page = screen.getByTestId('knowledge-chat-page');
    fireEvent.change(screen.getByTestId('knowledge-librarian-question'), { target: { value: 'Review this decision' } });
    fireEvent.click(screen.getByTestId('knowledge-librarian-ask'));
    expect(page).toHaveAttribute('data-bot-state', 'waiting');
    await act(async () => finishAnswer({ success: true, answer: 'Cited decision.', sources: [{ id: 'decision.md', lookup: 'decision.md', title: 'Decision', excerpt: 'Keep sources.' }], unknowns: [], suggestedNextActions: [], confidence: .8, groundingStatus: 'grounded', retrievalDiagnostics: { query: 'Review this decision', corpus: 'wiki', resultCount: 1 } }));
    expect(page).toHaveAttribute('data-bot-state', 'finished');
    knowledge.createDraft.mockReturnValueOnce(new Promise((resolve) => { finishDraft = resolve; }));
    knowledge.stewardReview.mockReturnValueOnce(new Promise((resolve) => { finishReview = resolve; }));
    fireEvent.click(screen.getByTestId('knowledge-librarian-send-steward'));
    expect(page).toHaveAttribute('data-bot-state', 'writing');
    expect(knowledge.stewardReview).not.toHaveBeenCalled();
    await act(async () => finishDraft({ success: true, draft: { id: 'governed-draft' } }));
    expect(page).toHaveAttribute('data-bot-state', 'working');
    expect(knowledge.stewardReview).toHaveBeenCalledWith({ draftId: 'governed-draft' });
    await act(async () => finishReview({ success: true }));
    const target = JSON.parse((await screen.findByTestId('destination')).textContent!);
    expect(new URLSearchParams(target.search).get('id')).toBe('governed-draft');
    expect(knowledge.applyDraft).not.toHaveBeenCalled();
    expect(knowledge.applyReviewedChange).not.toHaveBeenCalled();
  });
});
