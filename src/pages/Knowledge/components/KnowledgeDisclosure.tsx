import { useId, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface KnowledgeDisclosureProps {
  title: ReactNode;
  /** Gray count after the title. */
  count?: ReactNode;
  /** Short gray hint after the count; hidden below the `sm` breakpoint. */
  hint?: ReactNode;
  /** 6px warning dot: the section holds something the user has to decide. */
  attention?: boolean;
  /** Controls at the right of the header row. They stay visible while the section is collapsed. */
  actions?: ReactNode;
  defaultOpen?: boolean;
  /** Opens the section each time this turns true, e.g. when it starts to need action. The user can still collapse it. */
  openWhen?: boolean;
  children: ReactNode;
  className?: string;
  /** Classes for the content wrapper. The hidden state lives on an outer element, so display utilities are safe here. */
  contentClassName?: string;
  toggleTestId?: string;
  'data-testid'?: string;
}

/**
 * Collapsible row of a management page: a 44px header row with chevron, title, count and
 * optional actions, followed by its content. Collapsed content stays mounted but `hidden`,
 * so typed values survive. The chevron swaps without a transform transition; only the row
 * hover colour transitions.
 */
export function KnowledgeDisclosure({
  title, count, hint, attention, actions, defaultOpen, openWhen, children, className, contentClassName,
  toggleTestId, 'data-testid': testId,
}: KnowledgeDisclosureProps) {
  const contentId = useId();
  const signal = Boolean(openWhen);
  const [open, setOpen] = useState(Boolean(defaultOpen) || signal);
  const [lastSignal, setLastSignal] = useState(signal);
  // Derive-on-change: open when the signal rises, never close on its own.
  if (signal !== lastSignal) {
    setLastSignal(signal);
    if (signal) setOpen(true);
  }

  return (
    <section className={className} data-testid={testId} data-state={open ? 'open' : 'closed'}>
      <div className="flex min-w-0 items-center gap-2 pr-3 transition-colors duration-150 hover:bg-foreground/[0.04] motion-reduce:transition-none">
        <h3 className="flex min-w-0 flex-1">
          <button
            type="button"
            className="flex min-h-11 min-w-0 flex-1 items-center gap-2 py-2 pl-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
            aria-expanded={open}
            aria-controls={contentId}
            onClick={() => setOpen((value) => !value)}
            data-testid={toggleTestId}
          >
            <ChevronRight aria-hidden="true" className={cn('h-3.5 w-3.5 shrink-0 text-muted-foreground', open && 'rotate-90')} />
            <span className="min-w-0 truncate text-meta font-[450] text-foreground">{title}</span>
            {attention ? <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-yellow-500" /> : null}
            {count !== undefined && count !== null ? (
              <span className="shrink-0 text-xs font-normal tabular-nums text-muted-foreground">{count}</span>
            ) : null}
            {hint ? <span className="hidden min-w-0 truncate text-xs font-normal text-muted-foreground sm:inline">{hint}</span> : null}
          </button>
        </h3>
        {actions ? <div className="flex shrink-0 items-center gap-1.5">{actions}</div> : null}
      </div>
      <div id={contentId} hidden={!open}>
        <div className={cn('pb-4 pl-10 pr-4', contentClassName)}>{children}</div>
      </div>
    </section>
  );
}
