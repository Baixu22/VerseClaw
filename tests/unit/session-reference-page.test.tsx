import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ resolve: vi.fn(), restore: vi.fn(), activate: vi.fn(), load: vi.fn() }));
vi.mock('@/lib/host-api', () => ({ hostApi: { sessions: { resolveReference: mocks.resolve, restore: mocks.restore } } }));
vi.mock('@/lib/workspace-session', () => ({ activateWorkspaceScopedSession: mocks.activate, saveCurrentWorkspaceSessionView: vi.fn() }));
vi.mock('@/stores/chat', () => ({ useChatStore: Object.assign((selector: (state: unknown) => unknown) => selector({ sessions: [] }), { getState: () => ({ loadSessions: mocks.load }) }) }));
vi.mock('@/components/assistant-render/AssistantMarkdown', () => ({ AssistantMarkdown: ({ text }: { text: string }) => <p>{text}</p> }));
import { SessionReferencePage } from '@/pages/Chat/SessionReferencePage';
const key = 'agent:main:archive';
const show = () => render(<MemoryRouter initialEntries={[`/?session=${key}&generation=old`]}><SessionReferencePage><p>Active transcript</p></SessionReferencePage></MemoryRouter>);
describe('session reference destination', () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.activate.mockResolvedValue(true); mocks.load.mockResolvedValue(undefined); });
  it('shows archived history and retains the page on a failed restore', async () => {
    mocks.resolve.mockResolvedValue({ success: true, reference: { reference: key, sessionKey: key, sessionGeneration: 'old', status: 'archived', title: 'Archived design' }, messages: [{ role: 'user', content: 'Original question' }, { role: 'assistant', content: 'Original reply' }, { role: 'tool', content: 'Internal result' }, { role: 'assistant', content: '' }] });
    mocks.restore.mockResolvedValue({ success: false });
    show();
    await screen.findByText('Archived design');
    expect(screen.getByText('Original question')).toBeInTheDocument();
    expect(screen.getByTestId('chat-user-message-bubble')).toHaveTextContent('Original question');
    expect(screen.getByText('Original reply')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.queryByText('Internal result')).toBeNull();
    expect(screen.queryByText('Active transcript')).toBeNull();
    fireEvent.click(screen.getByTestId('session-reference-restore'));
    await screen.findByRole('alert');
    expect(mocks.restore).toHaveBeenCalledWith({ id: key, expectedSessionGeneration: 'old' });
    expect(mocks.activate).not.toHaveBeenCalled();
  });
  it('shows an empty preview when the archive contains no displayable turns', async () => {
    mocks.resolve.mockResolvedValue({ success: true, reference: { reference: key, sessionKey: key, status: 'archived', title: 'Empty archive' }, messages: [{ role: 'tool', content: 'Internal result' }] });
    show();
    await screen.findByText('Empty archive');
    expect(screen.getByTestId('session-reference-history')).toHaveTextContent('sessionReference.empty');
    expect(screen.queryByRole('list')).toBeNull();
  });
  it('starts with two recent messages and expands earlier history on demand', async () => {
    mocks.resolve.mockResolvedValue({ success: true, reference: { reference: key, sessionKey: key, status: 'archived', title: 'Compact archive' }, messages: [
      { role: 'user', content: 'Earlier question' }, { role: 'assistant', content: 'Earlier answer' },
      { role: 'user', content: 'Latest question' }, { role: 'assistant', content: 'Latest answer' },
    ] });
    show();
    await screen.findByText('Compact archive');
    expect(screen.queryByText('Earlier question')).toBeNull();
    expect(screen.getByText('Latest answer')).toBeInTheDocument();
    const toggle = screen.getByTestId('session-reference-history-toggle');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(screen.getByText('Earlier question')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(4);
    fireEvent.click(toggle);
    expect(screen.queryByText('Earlier question')).toBeNull();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });
  it('opens only a confirmed active target and renders missing separately', async () => {
    mocks.resolve.mockResolvedValue({ success: true, reference: { reference: key, sessionKey: key, status: 'active', sessionGeneration: 'new' } });
    const view = show();
    await screen.findByText('Active transcript');
    expect(mocks.activate).toHaveBeenCalledWith(null, key, expect.any(Function));
    view.unmount();
    mocks.resolve.mockResolvedValue({ success: true, reference: { reference: key, status: 'missing' } });
    show();
    await waitFor(() => expect(screen.getByTestId('session-reference-page')).toHaveAttribute('data-state', 'missing'));
    expect(screen.queryByTestId('session-reference-restore')).toBeNull();
    expect(screen.queryByTestId('session-reference-history')).toBeNull();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('sessionReference.missing');
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });
});
