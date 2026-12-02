import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface KnowledgePageHeaderProps {
  title: ReactNode;
  description?: ReactNode;
  /** Optional chip row under the title (type, status, triage). */
  chips?: ReactNode;
  /** Right-aligned actions. Keep at most one default-style button here. */
  actions?: ReactNode;
  className?: string;
  'data-testid'?: string;
}

/**
 * Title block of a management page: sans 22px/500 title, meta-size description,
 * optional chips and actions. No illustration; the artwork belongs to the catalog only.
 */
export function KnowledgePageHeader({ title, description, chips, actions, className, 'data-testid': testId }: KnowledgePageHeaderProps) {
  return (
    <header
      className={cn('flex min-w-0 flex-wrap items-start justify-between gap-x-6 gap-y-3 pb-5 pt-2', className)}
      data-testid={testId}
    >
      <div className="min-w-0 flex-1">
        <h2 className="font-sans text-[22px] font-normal leading-[1.3] tracking-normal text-foreground">{title}</h2>
        {description ? <p className="mt-1 text-meta text-muted-foreground">{description}</p> : null}
        {chips ? <div className="mt-2.5 flex flex-wrap items-center gap-1.5">{chips}</div> : null}
      </div>
      {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
    </header>
  );
}
