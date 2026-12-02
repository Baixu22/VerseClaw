import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface KnowledgeSurfaceProps {
  /** Rows of the surface; each direct child is separated by a hairline. */
  children: ReactNode;
  /** Optional title row above the rows. */
  title?: ReactNode;
  /** Right side of the title row. */
  actions?: ReactNode;
  className?: string;
  'data-testid'?: string;
}

/**
 * The one raised surface of a management page (`.knowledge-surface`): the
 * catalog card material without a hover change. Never nest a surface or card inside.
 */
export function KnowledgeSurface({ children, title, actions, className, 'data-testid': testId }: KnowledgeSurfaceProps) {
  return (
    <section className={cn('knowledge-surface divide-y divide-[var(--color-border)]', className)} data-testid={testId}>
      {title || actions ? (
        <div className="flex min-w-0 items-center justify-between gap-3 px-4 py-2.5">
          <h3 className="min-w-0 truncate text-meta font-[450] text-foreground">{title}</h3>
          {actions ? <div className="flex shrink-0 items-center gap-1.5">{actions}</div> : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}
