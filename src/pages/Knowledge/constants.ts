
import { Layers, ListTodo, Inbox, Edit3, ShieldCheck, History, Database } from 'lucide-react';

export type WorkbenchTab = 'library' | 'review-queue' | 'inbox' | 'drafts' | 'review' | 'runtime' | 'governance';

export const PRIMARY_WORKBENCH_TABS = ['library', 'review-queue'] as const;

export const MENU_ITEM_CLASS = 'flex h-8 cursor-default select-none items-center gap-2 rounded-[var(--radius-sm)] px-2.5 text-sm outline-none transition-colors data-[disabled]:opacity-40 data-[highlighted]:bg-foreground/[0.08] data-[highlighted]:text-foreground motion-reduce:transition-none';

export const TAB_ICONS: Record<WorkbenchTab, React.ComponentType<{ className?: string }>> = {
  library: Layers,
  'review-queue': ListTodo,
  inbox: Inbox,
  drafts: Edit3,
  review: ShieldCheck,
  runtime: History,
  governance: Database,
};

