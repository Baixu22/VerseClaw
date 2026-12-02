import type { ReactNode } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Check, ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { MENU_ITEM_CLASS } from '../constants';

/** Popover surface shared by the Knowledge text and overflow menus. */
export const KNOWLEDGE_MENU_CONTENT_CLASS = 'z-[95] min-w-44 rounded-[var(--radius-lg)] border border-border/60 bg-surface-modal p-1 text-foreground shadow-[var(--shadow-xl-spread)]';

export interface KnowledgeTextMenuOption<T extends string> {
  value: T;
  label: ReactNode;
  disabled?: boolean;
  'data-testid'?: string;
}

export interface KnowledgeTextMenuProps<T extends string> {
  value: T;
  options: ReadonlyArray<KnowledgeTextMenuOption<T>>;
  onChange: (value: T) => void;
  /** Trigger text. Defaults to the label of the selected option. */
  label?: ReactNode;
  'aria-label'?: string;
  'data-testid'?: string;
  align?: 'start' | 'center' | 'end';
  disabled?: boolean;
  className?: string;
  /** Colour of the check on the selected item. Grey by default. */
  checkClassName?: string;
  /** Extra classes for the trigger label, e.g. `min-w-0 truncate` for long names. */
  labelClassName?: string;
}

/**
 * Text trigger with a chevron that opens a Radix menu, like the catalog's
 * scope filter. Use it in place of native `<select>` elements.
 */
export function KnowledgeTextMenu<T extends string>({
  value,
  options,
  onChange,
  label,
  'aria-label': ariaLabel,
  'data-testid': testId,
  align = 'start',
  disabled,
  className,
  checkClassName = 'text-muted-foreground',
  labelClassName,
}: KnowledgeTextMenuProps<T>) {
  const selected = options.find((option) => option.value === value);
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          className={cn(
            'inline-flex h-8 items-center gap-1.5 rounded-[var(--radius-sm)] px-1.5 text-meta font-normal text-foreground/80 transition-colors hover:bg-foreground/[0.05] hover:text-foreground motion-reduce:transition-none',
            className,
          )}
          disabled={disabled}
          aria-label={ariaLabel}
          data-testid={testId}
        >
          <span className={labelClassName}>{label ?? selected?.label}</span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-70" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content side="bottom" align={align} sideOffset={4} className={KNOWLEDGE_MENU_CONTENT_CLASS}>
          {options.map((option) => (
            <DropdownMenu.Item
              key={option.value}
              className={cn(MENU_ITEM_CLASS, 'justify-between')}
              disabled={option.disabled}
              onSelect={() => onChange(option.value)}
              data-testid={option['data-testid']}
            >
              <span>{option.label}</span>
              {option.value === value ? <Check className={cn('h-3.5 w-3.5', checkClassName)} /> : null}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
