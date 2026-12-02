import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** `neutral` is plain text. The other tones add a status dot; use them only for states that need the user's action. */
export type KnowledgeChipTone = 'neutral' | 'success' | 'warning' | 'error';

// 6px status dots in the STATUS COLOURS of globals.css (`bg-{green|yellow|red}-500`, no dark variant). Never blue.
const DOT_CLASS: Record<Exclude<KnowledgeChipTone, 'neutral'>, string> = {
  success: 'bg-green-500',
  warning: 'bg-yellow-500',
  error: 'bg-red-500',
};

export interface KnowledgeChipProps {
  children: ReactNode;
  tone?: KnowledgeChipTone;
  title?: string;
  className?: string;
  'data-testid'?: string;
}

/** Quiet status text for type, status and triage labels: no fill, no border, optional status dot. */
export function KnowledgeChip({ children, tone = 'neutral', title, className, 'data-testid': testId }: KnowledgeChipProps) {
  return (
    <span
      className={cn('inline-flex min-w-0 max-w-full items-center gap-1.5 text-xs text-muted-foreground', className)}
      title={title}
      data-testid={testId}
    >
      {tone !== 'neutral' ? (
        <span aria-hidden="true" className={cn('h-1.5 w-1.5 shrink-0 rounded-full', DOT_CLASS[tone])} />
      ) : null}
      <span className="truncate">{children}</span>
    </span>
  );
}
