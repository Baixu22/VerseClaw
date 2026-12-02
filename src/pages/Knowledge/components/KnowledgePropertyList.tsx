import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

export interface KnowledgePropertyItem {
  key?: string;
  label: ReactNode;
  value: ReactNode;
  'data-testid'?: string;
}

export interface KnowledgePropertyListProps {
  items: ReadonlyArray<KnowledgePropertyItem>;
  /** `inline`: label left, value right. `stacked`: label above value, for the 280px property rail. */
  layout?: 'inline' | 'stacked';
  className?: string;
  'data-testid'?: string;
}

/** Property rows rendered as a `dl`. */
export function KnowledgePropertyList({ items, layout = 'inline', className, 'data-testid': testId }: KnowledgePropertyListProps) {
  const inline = layout === 'inline';
  return (
    <dl className={cn('grid text-meta', inline ? 'gap-2' : 'gap-3.5', className)} data-testid={testId}>
      {items.map((item, index) => (
        <div
          key={item.key ?? index}
          className={inline ? 'flex min-w-0 items-baseline justify-between gap-4' : 'grid min-w-0 gap-0.5'}
          data-testid={item['data-testid']}
        >
          <dt className={cn('text-muted-foreground', inline ? 'shrink-0' : 'text-xs')}>{item.label}</dt>
          <dd className={cn('min-w-0 text-foreground', inline ? 'truncate text-right' : 'break-words')}>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}
