import { useMemo } from 'react';
import { FileText, Inbox, Search, ShieldCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Input } from '@/components/ui/input';
import { filterKnowledgeReviewItems, type KnowledgeReviewItem } from '@/lib/knowledge-review-items';
import { KnowledgeChip } from './components/KnowledgeChip';
import { KnowledgeFilterBar } from './components/KnowledgeFilterBar';
import { KnowledgeObjectRow } from './components/KnowledgeObjectRow';
import { KnowledgePage } from './components/KnowledgePage';
import { KnowledgePageHeader } from './components/KnowledgePageHeader';
import { KnowledgeSegmented } from './components/KnowledgeSegmented';
import { KnowledgeSurface } from './components/KnowledgeSurface';
import { inboxTriage } from './knowledge-model';
import { useKnowledgeWorkspace } from './use-knowledge-workspace';

export type { KnowledgeReviewFilter } from '@/lib/knowledge-review-items';

const ICONS = { inbox: Inbox, draft: FileText, proposal: ShieldCheck };
const FILTERS = ['all', 'inbox', 'draft', 'proposal'] as const;
const RELATIVE_STEPS: Array<[number, number, Intl.RelativeTimeFormatUnit]> = [
  [3_600_000, 60_000, 'minute'],
  [86_400_000, 3_600_000, 'hour'],
  [2_629_800_000, 86_400_000, 'day'],
  [31_557_600_000, 2_629_800_000, 'month'],
  [Number.POSITIVE_INFINITY, 31_557_600_000, 'year'],
];

/** "3 days ago" in the UI language; empty for unknown dates. */
function formatReviewTime(value: string, locale?: string): string {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return '';
  const delta = time - Date.now();
  const [, divisor, unit] = RELATIVE_STEPS.find(([limit]) => Math.abs(delta) < limit) ?? RELATIVE_STEPS[RELATIVE_STEPS.length - 1];
  try {
    return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(Math.round(delta / divisor), unit);
  } catch {
    return new Date(time).toLocaleDateString();
  }
}

/** Review queue: one canvas, one surface, one row per inbox item, draft or proposal. */
export function KnowledgeReviewQueue() {
  const { i18n } = useTranslation();
  const {
    t, reviewQueueItems: items, reviewQueueFilter: filter, reviewQueueQuery: query, setReviewQueueFilter,
    setReviewQueueQuery, openReviewItem, inboxItems,
  } = useKnowledgeWorkspace();
  const triageById = useMemo(() => new Map(inboxItems.map((item) => [item.id, inboxTriage(item).action])), [inboxItems]);
  const visible = filterKnowledgeReviewItems(items, filter, query);
  const locale = i18n?.language;

  const row = (item: KnowledgeReviewItem) => {
    const Icon = ICONS[item.kind];
    const triage = item.kind === 'inbox' ? triageById.get(item.id) : undefined;
    return (
      <KnowledgeObjectRow
        key={item.key}
        size="row"
        icon={<Icon className="h-4 w-4" />}
        iconClassName="text-foreground/70"
        title={item.title}
        description={item.summary || undefined}
        meta={[
          t(`reviewQueue.kinds.${item.kind}`),
          item.kind === 'draft' && item.status === 'draft' ? null : t(`reviewQueue.status.${item.status}`),
          triage ? (
            <KnowledgeChip tone={triage === 'needs-decision' ? 'warning' : 'neutral'} data-testid="knowledge-review-triage">
              {t(`inbox.triage.actions.${triage}`)}
            </KnowledgeChip>
          ) : null,
          formatReviewTime(item.updatedAt, locale),
        ]}
        onOpen={() => openReviewItem(item)}
        openTestId="knowledge-review-item"
        openAttributes={{ 'data-item-key': item.key, 'data-triage': triage }}
        className="px-4 py-3 transition-colors duration-150 hover:bg-foreground/[0.04] motion-reduce:transition-none"
      />
    );
  };

  return (
    <KnowledgePage data-testid="knowledge-review-queue">
      <KnowledgePageHeader title={t('tabs.reviewQueue')} description={t('reviewQueue.description')} />
      <KnowledgeFilterBar
        left={(
          <KnowledgeSegmented
            variant="label"
            value={filter}
            onChange={setReviewQueueFilter}
            aria-label={t('reviewQueue.filterLabel')}
            options={FILTERS.map((kind) => ({
              value: kind,
              label: t(`reviewQueue.filters.${kind}`),
              count: kind === 'all' ? items.length : items.filter((item) => item.kind === kind).length,
              'data-testid': `knowledge-review-filter-${kind}`,
            }))}
          />
        )}
        right={(
          <div className="relative w-56 sm:w-64">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground/70" aria-hidden="true" />
            <Input
              value={query}
              onChange={(event) => setReviewQueueQuery(event.target.value)}
              placeholder={t('reviewQueue.search')}
              aria-label={t('reviewQueue.search')}
              className="h-8 w-full rounded-[var(--radius-md)] border-0 bg-foreground/[0.045] pl-8 pr-3 text-xs shadow-none placeholder:text-muted-foreground/65 focus-visible:bg-surface-modal focus-visible:ring-1 focus-visible:ring-foreground/20 focus-visible:ring-offset-0"
              data-testid="knowledge-review-search"
            />
          </div>
        )}
      />
      {visible.length === 0 ? (
        <p className="py-20 text-center text-meta text-muted-foreground" data-testid="knowledge-review-empty">{t('reviewQueue.empty')}</p>
      ) : (
        <KnowledgeSurface className="overflow-hidden">{visible.map(row)}</KnowledgeSurface>
      )}
    </KnowledgePage>
  );
}
