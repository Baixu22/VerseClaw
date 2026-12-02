import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface KnowledgePageProps {
  children: ReactNode;
  /** Extra classes for the scrolling outer canvas. */
  className?: string;
  /** Extra classes for the centered 1040px column. */
  contentClassName?: string;
  'data-testid'?: string;
}

/**
 * Single-layer Knowledge page: a scrolling `bg-material-canvas` canvas with the
 * content in a centered 1040px column, as on the catalog home page.
 */
export function KnowledgePage({ children, className, contentClassName, 'data-testid': testId }: KnowledgePageProps) {
  return (
    <div
      className={cn('knowledge-scroll flex h-full min-h-0 flex-col overflow-y-auto bg-material-canvas', className)}
      data-testid={testId}
    >
      <div className={cn('mx-auto flex w-full max-w-[1040px] flex-1 flex-col px-6 pb-28 pt-8 sm:px-10', contentClassName)}>
        {children}
      </div>
    </div>
  );
}
