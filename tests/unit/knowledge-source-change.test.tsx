import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { KnowledgeDraft, KnowledgeInboxItem } from '@/lib/host-api';
import { KnowledgeSourceChange } from '@/pages/Knowledge/KnowledgeSourceChange';

const listInboxItems = vi.hoisted(() => vi.fn());
vi.mock('@/lib/host-api', () => ({ hostApi: { knowledge: { listInboxItems } } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const item: KnowledgeInboxItem = {
  id: 'update', status: 'pending', kind: 'file', type: 'source-note', title: 'Release', body: 'Signed release v2.',
  createdBy: 'agent', createdAt: '', updatedAt: '', sourceIds: ['file-1'], sourceRefs: [], tags: [], workspaceId: 'project',
  metadata: { sourceTransition: 'updated', sourceId: 'file-1', sourceDigest: 'two', previousDigest: 'one' },
};

it('compares the exact preceding capture and opens the related draft', async () => {
  listInboxItems.mockResolvedValue({ success: true, items: [
    { ...item, body: 'Different source', metadata: { sourceId: 'file-2', sourceDigest: 'one' } },
    { ...item, body: 'Signed release v1.', metadata: { sourceId: 'file-1', sourceDigest: 'one' } },
  ] });
  const onOpenDraft = vi.fn();
  render(<KnowledgeSourceChange item={item} drafts={[{ ...item, id: 'draft', title: 'Runbook', status: 'applied' } as KnowledgeDraft]} onOpenDraft={onOpenDraft} />);
  expect(await screen.findByText('Signed release v1.')).toBeVisible();
  expect(screen.getByText('Signed release v2.')).toBeVisible();
  expect(screen.queryByText('Different source')).toBeNull();
  expect(listInboxItems).toHaveBeenCalledWith({ status: 'all', workspaceId: 'project', limit: 100 });
  fireEvent.click(screen.getByText('Runbook'));
  expect(onOpenDraft).toHaveBeenCalledWith('draft');
});

it('shows an explicit missing snapshot and avoids reading withdrawn content', async () => {
  listInboxItems.mockResolvedValue({ success: true, items: [] });
  const shown = render(<KnowledgeSourceChange item={item} drafts={[]} onOpenDraft={vi.fn()} />);
  expect(await screen.findByText('libraryFlow.snapshotMissing')).toBeVisible();
  shown.rerender(<KnowledgeSourceChange item={{ ...item, metadata: { ...item.metadata, sourceTransition: 'withdrawn' } }} drafts={[]} onOpenDraft={vi.fn()} />);
  expect(screen.getByText('libraryFlow.transition.withdrawn')).toBeVisible();
  expect(screen.queryByText('Signed release v2.')).toBeNull();
  expect(listInboxItems).toHaveBeenCalledTimes(1);
});
