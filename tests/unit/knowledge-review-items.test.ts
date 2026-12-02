// @vitest-environment node
import { expect, it } from 'vitest';
import {
  filterKnowledgeReviewItems, plainSummaryText, projectKnowledgeReviewItems, reviewQueueNeighbours, stripTitleHeading,
} from '@/lib/knowledge-review-items';

it('shows Markdown bodies as plain text and does not repeat a heading equal to the title', () => {
  const items = projectKnowledgeReviewItems({ inboxItems: [], proposals: [], drafts: [{
    id: 'release', title: '桌面端发布清单', status: 'draft', updatedAt: '2026-12-01T00:00:00Z',
    body: '# 桌面端发布清单\n\n- 先**冻结** `main` 分支\n- 参见 [发布文档](https://example.invalid/release)\n\n> 由 *Steward* 生成',
  }] });
  expect(items[0].summary).toBe('先冻结 main 分支 参见 发布文档 由 Steward 生成');
  expect(plainSummaryText('## Context\n1. keep snake_case_names\n| a | b |\n|---|---|\n| 1 | 2 |').replace(/\s+/g, ' ').trim())
    .toBe('Context keep snake_case_names a b 1 2');
});

it('projects distinct source identities and resolves proposal titles without mutating source DTOs', () => {
  const inboxItems = [{ id: 'same', title: 'Candidate', body: 'Source\ncontext', status: 'pending' as const, updatedAt: '2026-09-10T00:00:00Z' }];
  const drafts = [{ id: 'same', title: 'Reviewed draft', body: 'Draft body', status: 'steward_reviewed' as const, updatedAt: '2026-09-11T00:00:00Z' }];
  const proposals = [{ id: 'same', draftId: 'same', reason: 'Preserve the citation', status: 'proposed' as const, updatedAt: '2026-09-12T00:00:00Z' }];
  const before = JSON.stringify({ inboxItems, drafts, proposals });
  const items = projectKnowledgeReviewItems({ inboxItems, drafts, proposals });
  expect(items.map((item) => item.key)).toEqual(['proposal:same', 'draft:same', 'inbox:same']);
  expect(items[0]).toMatchObject({ title: 'Reviewed draft', draftId: 'same', status: 'proposed' });
  expect(items[2].summary).toBe('Source context');
  expect(JSON.stringify({ inboxItems, drafts, proposals })).toBe(before);
});

it('keeps a draftless proposal identifiable and orders unknown dates deterministically', () => {
  const items = projectKnowledgeReviewItems({ inboxItems: [], drafts: [], proposals: [
    { id: 'b', reason: '', status: 'approved', updatedAt: '' },
    { id: 'a', reason: 'Archive outdated page', status: 'proposed', updatedAt: 'invalid' },
  ] });
  expect(items.map((item) => item.id)).toEqual(['a', 'b']);
  expect(items[1]).toMatchObject({ title: 'b', kind: 'proposal' });
  expect(items[1].draftId).toBeUndefined();
});

it('filters a queue view and steps over items that open the same detail', () => {
  const items = projectKnowledgeReviewItems({
    inboxItems: [{ id: 'i1', title: 'Inbox lead', body: 'alpha', status: 'pending', updatedAt: '2026-12-01T00:00:03Z' }],
    drafts: [{ id: 'd1', title: 'Release draft', body: 'beta', status: 'draft', updatedAt: '2026-12-01T00:00:02Z' }],
    proposals: [{ id: 'p1', draftId: 'd1', reason: 'Ship it', status: 'proposed', updatedAt: '2026-12-01T00:00:01Z' }],
  });
  expect(items.map((item) => item.key)).toEqual(['inbox:i1', 'draft:d1', 'proposal:p1']);
  expect(filterKnowledgeReviewItems(items, 'draft', '').map((item) => item.key)).toEqual(['draft:d1']);
  expect(filterKnowledgeReviewItems(items, 'all', ' RELEASE ').map((item) => item.key)).toEqual(['draft:d1', 'proposal:p1']);
  // A draft and its proposal open the same review detail, so "next" from it skips its twin.
  const isReviewOfD1 = (item: (typeof items)[number]) => (item.kind === 'draft' && item.id === 'd1') || (item.kind === 'proposal' && item.id === 'p1');
  expect(reviewQueueNeighbours(items, isReviewOfD1)).toEqual({ previous: items[0], next: null });
  expect(reviewQueueNeighbours(items, (item) => item.key === 'inbox:i1')).toEqual({ previous: null, next: items[1] });
  expect(reviewQueueNeighbours(items, () => false)).toEqual({ previous: null, next: null });
});

it('drops a leading heading only when it repeats the title', () => {
  expect(stripTitleHeading('# Release plan\n\nShip on Friday.', 'Release plan')).toBe('Ship on Friday.');
  expect(stripTitleHeading('# Other\nBody', 'Release plan')).toBe('# Other\nBody');
  expect(stripTitleHeading('Body only', 'Release plan')).toBe('Body only');
});
