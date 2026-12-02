import type { KnowledgeChangeProposal, KnowledgeDraft, KnowledgeInboxItem } from '@/lib/host-api';

export type KnowledgeReviewKind = 'inbox' | 'draft' | 'proposal';
export type KnowledgeReviewItem = {
  key: string;
  kind: KnowledgeReviewKind;
  id: string;
  title: string;
  summary: string;
  status: KnowledgeInboxItem['status'] | KnowledgeDraft['status'] | KnowledgeChangeProposal['status'];
  updatedAt: string;
  draftId?: string;
};

/** Reduce a Markdown body to the plain text a one-line summary should show. */
export function plainSummaryText(markdown: string, title = ''): string {
  const plain = markdown
    .replace(/```[^\n]*\n([\s\S]*?)```/g, '$1')
    .replace(/^ {0,3}#{1,6}\s+/gm, '')
    .replace(/^ {0,3}>\s?/gm, '')
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/gm, '')
    .replace(/^ {0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/gm, '')
    .replace(/^\s*\|?(?:\s*:?-+:?\s*\|)+\s*:?-*:?\s*\|?\s*$/gm, '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|[^\w*])[*_]([^*_\n]+)[*_](?=[^\w*]|$)/gm, '$1$2')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/\|/g, ' ');
  const lines = plain.split(/\r?\n/);
  const first = lines.findIndex((line) => line.trim().length > 0);
  // The title is shown next to the summary; do not repeat a leading heading that equals it.
  if (first >= 0 && title.trim() && lines[first].trim() === title.trim()) lines.splice(first, 1);
  return lines.join(' ');
}

export function projectKnowledgeReviewItems({ inboxItems, drafts, proposals }: {
  inboxItems: readonly Pick<KnowledgeInboxItem, 'id' | 'title' | 'body' | 'status' | 'updatedAt'>[];
  drafts: readonly Pick<KnowledgeDraft, 'id' | 'title' | 'body' | 'status' | 'updatedAt'>[];
  proposals: readonly Pick<KnowledgeChangeProposal, 'id' | 'draftId' | 'reason' | 'status' | 'updatedAt'>[];
}): KnowledgeReviewItem[] {
  const titles = new Map(drafts.map((draft) => [draft.id, draft.title]));
  const summarize = (text: string, title = '') => plainSummaryText(text, title).replace(/\s+/g, ' ').trim().slice(0, 180);
  const items: KnowledgeReviewItem[] = [
    ...inboxItems.map((item) => ({ ...item, key: `inbox:${item.id}`, kind: 'inbox' as const, summary: summarize(item.body, item.title) })),
    ...drafts.map((item) => ({ ...item, key: `draft:${item.id}`, kind: 'draft' as const, summary: summarize(item.body, item.title) })),
    ...proposals.map((item) => ({
      ...item, key: `proposal:${item.id}`, kind: 'proposal' as const,
      title: (item.draftId ? titles.get(item.draftId) : undefined) || item.reason || item.id,
      summary: summarize(item.reason),
    })),
  ];
  return items.sort((left, right) => (
    (Date.parse(right.updatedAt) || 0) - (Date.parse(left.updatedAt) || 0)
    || left.key.localeCompare(right.key)
  ));
}

export type KnowledgeReviewFilter = KnowledgeReviewKind | 'all';

/** Drop a leading Markdown heading that repeats the title already shown above the body. */
export function stripTitleHeading(markdown: string, title: string): string {
  const match = /^\s*#{1,6}[ \t]+(.+?)[ \t#]*(?:\r?\n|$)/.exec(markdown);
  if (!match || !title.trim() || match[1].trim() !== title.trim()) return markdown;
  return markdown.slice(match[0].length).replace(/^\s*\r?\n/, '');
}

/** One queue view in queue order: the kind filter plus a case-insensitive match on title and summary. */
export function filterKnowledgeReviewItems(
  items: readonly KnowledgeReviewItem[],
  filter: KnowledgeReviewFilter,
  query: string,
): KnowledgeReviewItem[] {
  const needle = query.trim().toLocaleLowerCase();
  return items.filter((item) => (filter === 'all' || item.kind === filter)
    && (!needle || `${item.title} ${item.summary}`.toLocaleLowerCase().includes(needle)));
}

/**
 * Previous and next item around the open detail in a queue view. Several items can open the
 * same detail (a draft and its proposal); they count as one position, so stepping never lands
 * on the detail that is already open. Returns nulls when the open detail is not in the view.
 */
export function reviewQueueNeighbours(
  items: readonly KnowledgeReviewItem[],
  isCurrent: (item: KnowledgeReviewItem) => boolean,
): { previous: KnowledgeReviewItem | null; next: KnowledgeReviewItem | null } {
  const first = items.findIndex(isCurrent);
  if (first < 0) return { previous: null, next: null };
  return {
    previous: first > 0 ? items[first - 1] : null,
    next: items.slice(first + 1).find((item) => !isCurrent(item)) ?? null,
  };
}
