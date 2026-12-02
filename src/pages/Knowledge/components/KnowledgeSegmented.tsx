import type { ComponentType } from 'react';
import { cn } from '@/lib/utils';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

export interface KnowledgeSegmentedOption<T extends string> {
  value: T;
  /** Visible text in the `label` variant; tooltip and accessible name in the `icon` variant. */
  label: string;
  icon?: ComponentType<{ className?: string }>;
  /** Count shown after the label (`label` variant only). */
  count?: number;
  disabled?: boolean;
  'data-testid'?: string;
}

export interface KnowledgeSegmentedProps<T extends string> {
  value: T;
  options: ReadonlyArray<KnowledgeSegmentedOption<T>>;
  onChange: (value: T) => void;
  /** `icon`: 28x32 icon items with tooltips (needs a TooltipProvider). `label`: text items with optional counts. */
  variant?: 'icon' | 'label';
  'aria-label': string;
  className?: string;
  'data-testid'?: string;
}

const ITEM_CLASS = {
  icon: 'flex h-7 w-8 items-center justify-center rounded-[var(--radius-sm)] transition-colors motion-reduce:transition-none',
  label: 'flex h-7 items-center justify-center gap-1.5 rounded-[var(--radius-sm)] px-2.5 text-xs transition-colors motion-reduce:transition-none',
} as const;

/** Segmented control from the catalog grid/list toggle; the selected item sits raised on `bg-surface-modal`. */
export function KnowledgeSegmented<T extends string>({
  value,
  options,
  onChange,
  variant = 'icon',
  'aria-label': ariaLabel,
  className,
  'data-testid': testId,
}: KnowledgeSegmentedProps<T>) {
  return (
    <div
      className={cn('flex shrink-0 items-center gap-0.5 rounded-[var(--radius-md)] bg-foreground/[0.05] p-0.5 shadow-[var(--shadow-hairline)]', className)}
      role="group"
      aria-label={ariaLabel}
      data-testid={testId}
    >
      {options.map((option) => {
        const selected = option.value === value;
        const Icon = option.icon;
        const item = (
          <button
            key={option.value}
            type="button"
            className={cn(
              ITEM_CLASS[variant],
              selected
                ? 'bg-surface-modal text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground',
            )}
            onClick={() => onChange(option.value)}
            aria-pressed={selected}
            aria-label={variant === 'icon' ? option.label : undefined}
            disabled={option.disabled}
            data-testid={option['data-testid']}
          >
            {Icon ? <Icon className="h-3.5 w-3.5" /> : null}
            {variant === 'label' ? <span>{option.label}</span> : null}
            {variant === 'label' && option.count !== undefined ? <span className="tabular-nums opacity-60">{option.count}</span> : null}
          </button>
        );
        if (variant === 'label') return item;
        return (
          <Tooltip key={option.value}>
            <TooltipTrigger asChild>{item}</TooltipTrigger>
            <TooltipContent>{option.label}</TooltipContent>
          </Tooltip>
        );
      })}
    </div>
  );
}
