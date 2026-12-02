import { Fragment, type ReactNode } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { filterKnowledgeReviewItems, reviewQueueNeighbours, type KnowledgeReviewItem } from '@/lib/knowledge-review-items';
import { cn } from '@/lib/utils';
import { useKnowledgeWorkspace } from '../use-knowledge-workspace';
import { KnowledgeOverflowMenu, type KnowledgeOverflowMenuItem } from './KnowledgeOverflowMenu';
import { KnowledgePage } from './KnowledgePage';
import { KnowledgePageHeader } from './KnowledgePageHeader';

export interface KnowledgeDetailLayoutProps {
  title: ReactNode;
  /** Gray facts under the title, joined with a middle dot. Falsy entries are skipped. */
  meta?: ReadonlyArray<ReactNode>;
  metaTestId?: string;
  /** The one default-variant Button of this state: the next step. */
  primary?: ReactNode;
  /** At most one ghost Button. */
  secondary?: ReactNode;
  /** Every other action. Items keep the test ids of the buttons they replace. */
  overflow?: ReadonlyArray<KnowledgeOverflowMenuItem>;
  /** Marks the queue items that open this detail. Enables previous / next in the current queue view. */
  isCurrentItem?: (item: KnowledgeReviewItem) => boolean;
  /** Quiet inline rows between the header and the body: warnings and boundary notices. */
  notices?: ReactNode;
  /** 280px property rail. Without it the main column stands alone. */
  aside?: ReactNode;
  children: ReactNode;
  'data-testid'?: string;
  /** Extra `data-*` attributes on the detail root, e.g. `data-triage`. */
  rootAttributes?: Readonly<Record<`data-${string}`, string | undefined>>;
}

const NAV_BUTTON_CLASS = 'h-8 w-8 rounded-[var(--radius-sm)] text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground disabled:opacity-35';

export {
  DETAIL_GHOST_CLASS, DETAIL_LABEL_CLASS, DETAIL_PRIMARY_CLASS, KnowledgeDetailNotice, KnowledgeDetailSection,
  type KnowledgeDetailSectionProps,
} from './KnowledgeDetailSection';

/**
 * Detail template of the review queue (inbox item, review, draft form): the 1040px page column,
 * a 22px title with one gray meta line, one primary action, a "⋯" menu, previous / next in queue
 * order, a ~66ch main column and an optional 280px property rail. Sections are separated by
 * spacing or one hairline; nothing inside is boxed.
 */
export function KnowledgeDetailLayout({
  title, meta = [], metaTestId, primary, secondary, overflow = [], isCurrentItem, notices, aside, children,
  'data-testid': testId, rootAttributes,
}: KnowledgeDetailLayoutProps) {
  const { t, reviewQueueItems, reviewQueueFilter, reviewQueueQuery, openReviewItem } = useKnowledgeWorkspace();
  const facts = meta.filter((fact) => fact !== null && fact !== undefined && fact !== false && fact !== '');
  const { previous, next } = isCurrentItem
    ? reviewQueueNeighbours(filterKnowledgeReviewItems(reviewQueueItems, reviewQueueFilter, reviewQueueQuery), isCurrentItem)
    : { previous: null, next: null };
  const step = (target: KnowledgeReviewItem | null, label: string, Icon: typeof ChevronUp, id: string) => (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className={NAV_BUTTON_CLASS} disabled={!target}
          onClick={() => { if (target) openReviewItem(target); }} aria-label={label} data-testid={id}>
          <Icon className="h-4 w-4" />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
  return (
    <KnowledgePage>
      <article className="flex min-w-0 flex-col" data-testid={testId} {...rootAttributes}>
        <KnowledgePageHeader
          title={<span className="break-words">{title}</span>}
          description={facts.length > 0 ? (
            <span className="inline-flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5" data-testid={metaTestId}>
              {facts.map((fact, index) => (
                <Fragment key={index}>
                  {index > 0 ? <span aria-hidden="true" className="text-muted-foreground/70">·</span> : null}
                  <span className="inline-flex min-w-0 items-center">{fact}</span>
                </Fragment>
              ))}
            </span>
          ) : null}
          actions={(
            <>
              {secondary}
              {primary}
              {overflow.length > 0 ? (
                <KnowledgeOverflowMenu items={overflow} label={t('actions.more')} data-testid="knowledge-detail-more" />
              ) : null}
              {isCurrentItem ? (
                <div className="ml-1.5 flex items-center gap-0.5" role="group" aria-label={t('reviewQueue.navigation')}>
                  {step(previous, t('reviewQueue.previous'), ChevronUp, 'knowledge-review-prev')}
                  {step(next, t('reviewQueue.next'), ChevronDown, 'knowledge-review-next')}
                </div>
              ) : null}
            </>
          )}
        />
        {notices ? <div className="-mt-1 mb-6 grid gap-1.5">{notices}</div> : null}
        <div className={cn('grid min-w-0 gap-x-12 gap-y-10', aside && 'xl:grid-cols-[minmax(0,1fr)_280px]')}>
          <div className="min-w-0 max-w-[66ch] space-y-8 text-[15px]">{children}</div>
          {aside ? <aside className="min-w-0 space-y-6">{aside}</aside> : null}
        </div>
      </article>
    </KnowledgePage>
  );
}
