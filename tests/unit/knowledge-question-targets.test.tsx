import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { KnowledgeChat, type KnowledgeChatContext } from '@/pages/Chat/KnowledgeChat';
import { editorSelection, readingChoices } from '@/pages/Knowledge/knowledge-question-targets';
import { conversationKey, knowledgeHistory, readConversation, updateConversation } from '@/pages/Knowledge/knowledge-conversations';
import { parseLibrarianCheckpoint } from '@/pages/Knowledge/knowledge-view-utils';
import corpus from '../fixtures/knowledge-bot-baseline/corpus.json';
import { OverlayPortalProvider } from '@/components/ui/overlay-portal';

const host = vi.hoisted(() => ({ answerFromSourceSet: vi.fn(), operationsStatus: vi.fn(), status: vi.fn() }));
vi.mock('@/lib/host-api', () => ({ hostApi: { knowledge: host } }));
vi.mock('@/lib/host-events', () => ({ hostEvents: { onKnowledgeAnswerProgress: () => () => {} } }));
vi.mock('react-i18next', async real => ({ ...await real<typeof import('react-i18next')>(), useTranslation: () => ({ t: (key: string) => key }) }));
const portal = document.createElement('div');
portal.id = 'knowledge-test-overlay';
beforeEach(() => { document.body.appendChild(portal); });
afterEach(() => { cleanup(); portal.remove(); localStorage.clear(); sessionStorage.clear(); vi.clearAllMocks(); });
const shell = (context: KnowledgeChatContext) => <OverlayPortalProvider container={portal}>
  <MemoryRouter><KnowledgeChat context={context} /></MemoryRouter>
</OverlayPortalProvider>;

it('asks once when a page and saved set are available and sends the selected page', async () => {
  const task = corpus.cases.find(item => item.id === 'page-en')!;
  const page = corpus.sources.find(item => item.id === task.page)!;
  host.operationsStatus.mockResolvedValue({ success: false });
  host.status.mockResolvedValue({ success: true });
  host.answerFromSourceSet.mockResolvedValue({ success: true, answer: 'Retry count: 0', sources: [], unknowns: [], suggestedNextActions: [], groundingStatus: 'partial', retrievalDiagnostics: {} });
  render(shell({ editorSource: page.id, editorTitle: page.title, editorBody: page.body, selectedPage: { revision: '7' },
    selectedRow: { pagePath: page.id }, sourceSetId: 'other', sourceSetTitle: 'Support', sourceRefs: [{ id: task.search[0] }] }));
  expect(screen.queryByTestId('knowledge-librarian-ask')).toBeNull();
  fireEvent.keyDown(screen.getByTestId('knowledge-question-scope'), { key: 'ArrowDown' });
  const scopeMenu = await screen.findByTestId('knowledge-question-scope-menu');
  fireEvent.click(within(scopeMenu).getByTestId('knowledge-question-scope-option-page'));
  expect(screen.queryByTestId('knowledge-question-scope-menu')).toBeNull();
  fireEvent.change(screen.getByTestId('knowledge-librarian-question'), { target: { value: task.query } });
  fireEvent.click(screen.getByTestId('knowledge-librarian-ask'));
  expect(await screen.findByTestId('knowledge-librarian-answer-section')).toHaveTextContent('Retry count: 0');
  const payload = host.answerFromSourceSet.mock.calls[0][0];
  expect(payload).toMatchObject({ target: { kind: 'page' }, sourceRefs: [{ id: page.id, revision: '7' }] });
  expect(payload).not.toHaveProperty('sourceSetId');
});

it('shows available reading scopes in the global overlay and preserves the selected target', async () => {
  const task = corpus.cases.find(item => item.id === 'page-en')!;
  const page = corpus.sources.find(item => item.id === task.page)!;
  host.operationsStatus.mockResolvedValue({ success: false });
  host.status.mockResolvedValue({ success: true });
  host.answerFromSourceSet.mockResolvedValue({ success: true, answer: 'Project answer', sources: [], unknowns: [], suggestedNextActions: [], groundingStatus: 'grounded' });
  render(shell({
    editorSource: page.id,
    editorTitle: page.title,
    editorBody: page.body,
    selectedRow: { pagePath: page.id },
    selectedPage: { revision: '7' },
    sourceSetId: 'support',
    sourceSetTitle: 'Support',
    sourceRefs: [{ id: task.search[0] }],
  }));
  fireEvent.keyDown(screen.getByTestId('knowledge-question-scope'), { key: 'ArrowDown' });
  const scopeMenu = await screen.findByTestId('knowledge-question-scope-menu');
  const options = within(scopeMenu).getAllByRole('option');
  expect(options.map(option => option.textContent)).toEqual([
    'questionTarget.page · Release handbook',
    'questionTarget.source-set · Support',
    'questionTarget.project',
  ]);
  const projectScope = within(scopeMenu).getByTestId('knowledge-question-scope-option-project');
  expect(portal).toContainElement(projectScope);
  fireEvent.click(projectScope);
  expect(screen.queryByTestId('knowledge-question-scope-menu')).toBeNull();
  fireEvent.change(screen.getByTestId('knowledge-librarian-question'), { target: { value: task.query } });
  fireEvent.click(screen.getByTestId('knowledge-librarian-ask'));
  await waitFor(() => expect(host.answerFromSourceSet).toHaveBeenCalled());
  expect(host.answerFromSourceSet.mock.calls.at(-1)?.[0].target).toEqual({ kind: 'project' });
});

it('keeps an unsaved passage local to its conversation and out of history', () => {
  const task = corpus.cases.find(item => item.id === 'selection-zh')!;
  const editor = document.createElement('textarea');
  editor.value = '前言\n' + task.selection + '\n后记';
  editor.setSelectionRange(3, 3 + task.selection!.length);
  const text = editorSelection(editor, null);
  expect(text).toBe(task.selection);
  const context: KnowledgeChatContext = { target: { kind: 'selection', text }, scopeInstance: 'visit-1' };
  const key = conversationKey('project-A', context);
  expect(key).not.toContain(text);
  updateConversation(key, () => ({ version: 1, updatedAt: '', editorTitle: '', editorSource: '', messages: [{ id: 'm', role: 'user', createdAt: '', content: text }] }));
  expect(parseLibrarianCheckpoint(readConversation(key))?.messages[0].content).toBe(text);
  expect(localStorage.length).toBe(0);
  expect(knowledgeHistory('project-A')).toEqual([]);
  expect(conversationKey('project-B', context)).not.toBe(key);
  updateConversation(key, () => null);
});

it('carries the source for a selected passage on a saved legacy page', () => {
  const selection = { kind: 'selection' as const, text: 'Unsaved 701 ms' };
  const [choice] = readingChoices({ target: selection, editorSource: 'zh/chat.md', editorBody: selection.text,
    selectedPage: { page: { content: 'Saved 650 ms' } } });
  expect(choice).toMatchObject({ refs: [{ id: 'zh/chat.md' }], target: { ...selection, displayedText: 'Saved 650 ms' } });
  expect(readingChoices({ target: selection, editorBody: selection.text })[0]).toEqual({ refs: [], target: selection });
});

it('restores a durable page with its pin and preserves historical project keys', () => {
  const ref = { id: 'manual', path: 'manual', revision: '7', label: 'Handbook' };
  const context: KnowledgeChatContext = { target: { kind: 'page' }, sourceRefs: [ref] };
  const key = conversationKey('A', context);
  updateConversation(key, () => ({ version: 1, updatedAt: '', editorTitle: 'Handbook', editorSource: ref.path, sourceRefs: [ref],
    messages: [{ id: 'q', role: 'user', createdAt: '', content: 'Which edition?' }] }));
  const restored = knowledgeHistory('A')[0];
  expect(restored.key).toBe(key);
  expect(readingChoices(restored.context)[0]).toMatchObject({ target: { kind: 'page' }, refs: [ref] });
  expect(conversationKey('A', { ...context, sourceRefs: [{ ...ref, revision: '8' }] })).not.toBe(key);
  expect(conversationKey('A', { target: { kind: 'project' } })).toBe('clawx.knowledge.librarian.checkpoint.v1.["A",null,[]]');
});
