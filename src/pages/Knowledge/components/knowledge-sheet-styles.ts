/** Section of a Knowledge side sheet: separated from the one above by a single hairline, nothing boxed inside. */
export const SHEET_SECTION_CLASS = 'grid gap-3 border-t border-[var(--color-border)] px-5 py-5';
/** 13px section title at weight 450 (CJK-safe). */
export const SHEET_SECTION_TITLE_CLASS = 'text-meta font-[450] text-foreground';
/** 36px text field on the 4.5% foreground tint shared by the Knowledge forms. */
export const SHEET_FIELD_CLASS = 'h-9 rounded-[var(--radius-md)] border-0 bg-foreground/[0.045] px-3 text-meta shadow-none placeholder:text-muted-foreground/65 focus-visible:bg-surface-modal focus-visible:ring-1 focus-visible:ring-foreground/20 focus-visible:ring-offset-0';
/** Quiet row button in a sheet list (saved sets, related pages). */
export const SHEET_ROW_BUTTON_CLASS = 'flex w-full min-w-0 items-center justify-between gap-3 rounded-[var(--radius-sm)] px-2 text-left transition-colors duration-150 hover:bg-foreground/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring motion-reduce:transition-none';
/** Secondary action: transparent with a hairline ring, so it never competes with the one default button. */
export const SECONDARY_BUTTON_CLASS = 'gap-1.5 font-[450] text-foreground/85 shadow-[var(--shadow-hairline)] hover:text-foreground';
