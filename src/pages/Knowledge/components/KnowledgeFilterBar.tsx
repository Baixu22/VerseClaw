import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface KnowledgeFilterBarProps {
  /** Filters on the left: text menus, segmented filters, a clear link. */
  left?: ReactNode;
  /** Controls on the right: view toggle, search field. */
  right?: ReactNode;
  className?: string;
  'data-testid'?: string;
}

/** Filter row between a page header and its content: two slots, no divider line. */
export function KnowledgeFilterBar({ left, right, className, 'data-testid': testId }: KnowledgeFilterBarProps) {
  return (
    <div
      className={cn('flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 pb-5 pt-2', className)}
      data-testid={testId}
    >
      <div className="flex min-w-0 items-center gap-3 text-meta text-muted-foreground">{left}</div>
      {right ? <div className="flex shrink-0 items-center gap-2">{right}</div> : null}
    </div>
  );
}
