import { cn } from '@/lib/utils';

/** 31px rail row, 13px text. Selected uses the shared selected-state token, hover the quiet 4% wash. */
export const RAIL_ROW_CLASS = 'group flex h-[31px] w-full min-w-0 items-center gap-2 rounded-[var(--radius-sm)] text-left text-[13px] leading-none transition-colors duration-150 motion-reduce:transition-none';
const RAIL_ROW_IDLE = 'text-foreground/85 hover:bg-foreground/[0.04] hover:text-foreground';
const RAIL_ROW_SELECTED = 'bg-black/5 text-foreground dark:bg-white/10';
export const RAIL_FOCUS = 'outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring';
/** 28px ghost icon button used in the rail and the editor toolbar. */
export const RAIL_ICON_BUTTON = 'h-7 w-7 shrink-0 rounded-[var(--radius-sm)] text-muted-foreground hover:bg-foreground/[0.04] hover:text-foreground dark:hover:bg-foreground/[0.04]';

export function railRowClass(selected = false, className?: string): string {
  return cn(RAIL_ROW_CLASS, selected ? RAIL_ROW_SELECTED : RAIL_ROW_IDLE, className);
}

/** Splits the comma- or newline-separated tag field the editor stores in `editorTags`. */
export function splitEditorTags(value: string): string[] {
  return value.split(/\r?\n|[,，]/u).map((item) => item.trim()).filter(Boolean);
}
