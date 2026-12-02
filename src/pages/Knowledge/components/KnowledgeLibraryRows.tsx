import type { ComponentType, ReactNode } from 'react';
import { CornerDownLeft, FileText, Loader2, Plus, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import { RAIL_FOCUS, RAIL_ICON_BUTTON, railRowClass } from './knowledge-rail-styles';
/** Ghost icon button with a tooltip that doubles as its accessible name. */
export function KnowledgeIconAction({ label, icon: Icon, onClick, disabled, className, 'data-testid': testId }: {
  label: string;
  icon: ComponentType<{ className?: string }>;
  onClick: () => void;
  disabled?: boolean;
  className?: string;
  'data-testid'?: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className={cn(RAIL_ICON_BUTTON, className)} onClick={onClick} disabled={disabled} aria-label={label} data-testid={testId}>
          <Icon className="h-3.5 w-3.5" />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/** Document line: icon, title, optional muted detail; the whole row opens the document. */
export function KnowledgeDocumentRow({ title, detail, detailClassName, tooltip, selected, onOpen, openTestId, action }: {
  title: string;
  detail?: ReactNode;
  detailClassName?: string;
  tooltip?: string;
  selected?: boolean;
  onOpen: () => void;
  openTestId: string;
  action?: ReactNode;
}) {
  return (
    <div className={railRowClass(selected, 'gap-0 pr-1')} data-testid="knowledge-document-row">
      <button type="button" className={cn('flex h-full min-w-0 flex-1 items-center gap-2 rounded-[var(--radius-sm)] pl-2 pr-1 text-left', RAIL_FOCUS)} onClick={onOpen} title={tooltip} data-testid={openTestId}>
        <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className={cn('min-w-0 truncate', detail ? 'max-w-[72%] shrink-0' : 'flex-1')}>{title}</span>
        {detail ? <span className={cn('min-w-0 flex-1 truncate text-xs text-muted-foreground', detailClassName)}>{detail}</span> : null}
      </button>
      {action}
    </div>
  );
}

/** Hover action that adds a search result to the current source set. */
export function KnowledgeAddResultAction({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button type="button" variant="ghost" size="icon" className={cn(RAIL_ICON_BUTTON, 'opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100 motion-reduce:transition-none')} onClick={onClick} disabled={disabled} aria-label={label} data-testid="knowledge-source-set-add-result">
          <Plus className="h-3.5 w-3.5" />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/** Knowledge-type line of the main vault: icon, type label and its page count. */
export function KnowledgeTypeRow({ label, count, icon: Icon, onSelect, 'data-testid': testId }: {
  label: string;
  count: number;
  icon: ComponentType<{ className?: string }>;
  onSelect: () => void;
  'data-testid'?: string;
}) {
  return (
    <button type="button" className={railRowClass(false, cn('px-2', RAIL_FOCUS))} onClick={onSelect} data-testid={testId}>
      <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <span className={cn('shrink-0 text-xs tabular-nums', count > 0 ? 'text-muted-foreground' : 'text-muted-foreground/70')}>{count}</span>
    </button>
  );
}

/** Spotlight-style row offering the whole-vault search for the typed text. */
export function KnowledgeGlobalSearchRow({ label, running, disabled, onSearch }: { label: string; running: boolean; disabled: boolean; onSearch: () => void }) {
  return (
    <button type="button" className={railRowClass(false, cn('px-2 text-muted-foreground', RAIL_FOCUS))} onClick={onSearch} disabled={disabled} data-testid="knowledge-search-global">
      {running ? <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin motion-reduce:animate-none" /> : <Search className="h-3.5 w-3.5 shrink-0" />}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <CornerDownLeft className="h-3 w-3 shrink-0 opacity-70" aria-hidden="true" />
    </button>
  );
}

/** Quiet empty state: one muted sentence and an optional quiet text action. */
export function KnowledgeRailEmpty({ text, children }: { text: string; children?: ReactNode }) {
  return (
    <div className="px-2 pb-1 pt-2">
      <p className="text-xs leading-5 text-muted-foreground">{text}</p>
      {children}
    </div>
  );
}

/** Text action for empty states, e.g. "New note". */
export function KnowledgeRailTextAction({ icon, label, onClick, disabled, 'data-testid': testId }: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  'data-testid'?: string;
}) {
  return (
    <button type="button" className={cn('-ml-1.5 mt-1 inline-flex h-7 items-center gap-1.5 rounded-[var(--radius-sm)] px-1.5 text-xs text-foreground/80 transition-colors duration-150 hover:bg-foreground/[0.04] hover:text-foreground disabled:opacity-40 motion-reduce:transition-none', RAIL_FOCUS)} onClick={onClick} disabled={disabled} data-testid={testId}>
      {icon}
      {label}
    </button>
  );
}
