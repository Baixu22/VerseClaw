import { Fragment, type ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** `card`: 44px icon well and 15px title. `row`: 32px icon well and 13px title. Titles use weight 450, never 500 (CJK labels). */
export type KnowledgeObjectSize = 'card' | 'row';

export interface KnowledgeIconWellProps {
  size?: KnowledgeObjectSize;
  className?: string;
  children: ReactNode;
}

/** Recessed icon block of the catalog cards (`.knowledge-hub-icon-well`). */
export function KnowledgeIconWell({ size = 'card', className, children }: KnowledgeIconWellProps) {
  return (
    <span
      className={cn(
        'knowledge-hub-icon-well flex shrink-0 items-center justify-center',
        size === 'card' ? 'h-11 w-11' : 'h-8 w-8',
        className,
      )}
    >
      {children}
    </span>
  );
}

export interface KnowledgeObjectRowProps {
  icon: ReactNode;
  /** Icon colour, e.g. `text-brand` for the vault or `text-foreground/90` for collections. */
  iconClassName?: string;
  title: ReactNode;
  /** Optional one-line plain summary between the title and the meta line. */
  description?: ReactNode;
  /** Secondary facts joined with a middle dot; empty entries are skipped. */
  meta?: ReadonlyArray<ReactNode>;
  /** Actions that appear on hover or keyboard focus. */
  actions?: ReactNode;
  size?: KnowledgeObjectSize;
  /** Makes the icon and text area a button. */
  onOpen?: () => void;
  openLabel?: string;
  openTestId?: string;
  /** Extra `data-*` attributes for the open button, e.g. an item key that tests select on. */
  openAttributes?: Readonly<Record<`data-${string}`, string | undefined>>;
  className?: string;
  'data-testid'?: string;
}

/** Object line in the catalog card style: icon well, title, `·`-separated meta and hover actions. */
export function KnowledgeObjectRow({
  icon,
  iconClassName,
  title,
  description,
  meta = [],
  actions,
  size = 'row',
  onOpen,
  openLabel,
  openTestId,
  openAttributes,
  className,
  'data-testid': testId,
}: KnowledgeObjectRowProps) {
  const card = size === 'card';
  const facts = meta.filter((fact) => fact !== null && fact !== undefined && fact !== false && fact !== '');
  const content = (
    <>
      <KnowledgeIconWell size={size} className={iconClassName}>{icon}</KnowledgeIconWell>
      <span className="min-w-0 flex-1">
        <span className={cn('block truncate font-[450] leading-snug text-foreground', card ? 'text-[15px]' : 'text-[13px]')}>
          {title}
        </span>
        {description ? (
          <span className={cn('block truncate text-xs leading-5 text-foreground/70', card ? 'mt-1' : 'mt-0.5')}>{description}</span>
        ) : null}
        {facts.length > 0 ? (
          <span className={cn('flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground', card ? 'mt-1.5' : 'mt-0.5')}>
            {facts.map((fact, index) => (
              <Fragment key={index}>
                {index > 0 ? <span aria-hidden="true">·</span> : null}
                <span className="truncate">{fact}</span>
              </Fragment>
            ))}
          </span>
        ) : null}
      </span>
    </>
  );
  const contentClass = cn('flex min-w-0 flex-1 items-center text-left', card ? 'gap-3.5' : 'gap-2.5');
  return (
    <div className={cn('group relative flex min-w-0 items-center gap-2', card ? 'px-5 py-4' : 'px-3 py-2', className)} data-testid={testId}>
      {onOpen ? (
        <button
          type="button"
          className={cn(contentClass, 'rounded-[var(--radius-sm)] outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background')}
          onClick={onOpen}
          aria-label={openLabel}
          data-testid={openTestId}
          {...openAttributes}
        >
          {content}
        </button>
      ) : (
        <div className={contentClass}>{content}</div>
      )}
      {actions ? (
        <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 motion-reduce:transition-none">
          {actions}
        </div>
      ) : null}
    </div>
  );
}
