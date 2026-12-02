import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

// Leaf parts of the detail template. They do not read the workspace context, so small views
// such as the source change section can use them without the page controller.

/** Button weights for CJK-safe labels: 450, never 500. */
export const DETAIL_PRIMARY_CLASS = 'font-[450]';
export const DETAIL_GHOST_CLASS = 'font-[450] text-muted-foreground hover:text-foreground';
/** Small gray label above a value or a field, as in the stacked property list. */
export const DETAIL_LABEL_CLASS = 'text-xs text-muted-foreground';

export interface KnowledgeDetailSectionProps {
  title?: ReactNode;
  /** Right side of the title row: quiet facts such as a confidence value. */
  facts?: ReactNode;
  /** Draw the one hairline above this section. */
  divided?: boolean;
  children: ReactNode;
  className?: string;
  'data-testid'?: string;
}

/** Unboxed section of a detail page: a 13px title row and its content. */
export function KnowledgeDetailSection({ title, facts, divided, children, className, 'data-testid': testId }: KnowledgeDetailSectionProps) {
  return (
    <section className={cn(divided && 'border-t border-[var(--color-border)] pt-7', className)} data-testid={testId}>
      {title || facts ? (
        <div className="mb-2.5 flex min-w-0 flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          {title ? <h3 className="text-meta font-[450] text-foreground">{title}</h3> : <span />}
          {facts ? <div className="flex flex-wrap items-center gap-x-2 text-xs tabular-nums text-muted-foreground">{facts}</div> : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}

/** One quiet inline notice row. `warning` uses the status text colour; a tinted panel is only for blocking states. */
export function KnowledgeDetailNotice({ tone = 'neutral', children, 'data-testid': testId }: {
  tone?: 'neutral' | 'warning' | 'error';
  children: ReactNode;
  'data-testid'?: string;
}) {
  return (
    <p
      className={cn(
        'flex min-w-0 items-start gap-2 text-xs leading-5',
        tone === 'neutral' && 'text-muted-foreground',
        tone === 'warning' && 'text-yellow-700 dark:text-yellow-400',
        tone === 'error' && 'text-red-700 dark:text-red-400',
      )}
      data-testid={testId}
    >
      {tone !== 'neutral' ? (
        <span aria-hidden="true" className={cn('mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full', tone === 'warning' ? 'bg-yellow-500' : 'bg-red-500')} />
      ) : null}
      <span className="min-w-0 break-words">{children}</span>
    </p>
  );
}
