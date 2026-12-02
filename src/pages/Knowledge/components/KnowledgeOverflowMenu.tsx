import type { ComponentType, ReactNode } from 'react';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Ellipsis } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { MENU_ITEM_CLASS } from '../constants';
import { KNOWLEDGE_MENU_CONTENT_CLASS } from './KnowledgeTextMenu';

export interface KnowledgeOverflowMenuItem {
  key: string;
  label: ReactNode;
  icon?: ComponentType<{ className?: string }>;
  onSelect: () => void;
  disabled?: boolean;
  destructive?: boolean;
  /** Keep the `data-testid` of the button this item replaces. */
  'data-testid'?: string;
}

export interface KnowledgeOverflowMenuProps {
  items: ReadonlyArray<KnowledgeOverflowMenuItem>;
  /** Accessible name and tooltip of the trigger. */
  label: string;
  align?: 'start' | 'center' | 'end';
  disabled?: boolean;
  className?: string;
  'data-testid'?: string;
}

/** "⋯" icon button with a Radix menu for secondary actions; styled like `KnowledgeTextMenu`. Needs a TooltipProvider. */
export function KnowledgeOverflowMenu({ items, label, align = 'end', disabled, className, 'data-testid': testId }: KnowledgeOverflowMenuProps) {
  return (
    <DropdownMenu.Root>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenu.Trigger asChild>
            <button
              type="button"
              className={cn(
                'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--radius-sm)] text-muted-foreground transition-colors hover:bg-foreground/[0.05] hover:text-foreground disabled:opacity-40 motion-reduce:transition-none',
                className,
              )}
              disabled={disabled}
              aria-label={label}
              data-testid={testId}
            >
              <Ellipsis className="h-4 w-4" />
            </button>
          </DropdownMenu.Trigger>
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
      <DropdownMenu.Portal>
        <DropdownMenu.Content side="bottom" align={align} sideOffset={4} className={KNOWLEDGE_MENU_CONTENT_CLASS}>
          {items.map((item) => {
            const Icon = item.icon;
            return (
              <DropdownMenu.Item
                key={item.key}
                className={cn(MENU_ITEM_CLASS, item.destructive && 'text-red-700 dark:text-red-400')}
                disabled={item.disabled}
                onSelect={item.onSelect}
                data-testid={item['data-testid']}
              >
                {Icon ? <Icon className="h-4 w-4 text-muted-foreground" /> : null}
                <span>{item.label}</span>
              </DropdownMenu.Item>
            );
          })}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
