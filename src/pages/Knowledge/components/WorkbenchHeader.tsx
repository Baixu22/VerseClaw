import { cn } from '@/lib/utils';
import { useTranslation } from 'react-i18next';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { ArrowLeft, BookOpen, Check, ChevronRight, Database, Ellipsis, FilePlus2, FileSearch, FolderPlus, History, Loader2, Plus, RefreshCw, Search, ShieldCheck, Wrench, X } from 'lucide-react';
import type { KnowledgeStatusResult } from '@/lib/host-api';
import type { KnowledgeReviewItem } from '@/lib/knowledge-review-items';
import { MENU_ITEM_CLASS, PRIMARY_WORKBENCH_TABS, TAB_ICONS, type WorkbenchTab } from '../constants';

type KnowledgeWarnings = NonNullable<KnowledgeStatusResult['status']>['warnings'];

/** "Root › current" trail after the tabs, for detail and management pages. */
export interface WorkbenchBreadcrumb {
  rootLabel: string;
  onRoot: () => void;
  rootTestId: string;
  current: string;
}

interface WorkbenchHeaderProps {
  workbenchTab: WorkbenchTab;
  setWorkbenchTab: (tab: WorkbenchTab) => void;
  onLibraryTabClick?: () => void;
  activeCollectionTitle?: string | null;
  onBackToCatalog?: () => void;
  breadcrumb?: WorkbenchBreadcrumb | null;
  /** Opens the page lifecycle sheet; without it the menu item only switches to the review tab. */
  onOpenLifecycle?: () => void;
  showHeaderSearch?: boolean;
  searchQuery?: string;
  onSearchQueryChange?: (value: string) => void;
  onSearchSubmit?: () => void;
  searching?: boolean;
  onCreateNote?: () => void;
  onOpenSourceTools?: () => void;
  reviewQueueItems: KnowledgeReviewItem[];
  ready: boolean;
  statusLabel: string;
  warnings: NonNullable<KnowledgeWarnings>;
  setUtilityPanel: (panel: 'status' | 'okf' | 'sources' | null) => void;
  busy: boolean;
  initializing: boolean;
  refreshing?: boolean;
  validatingOkf: boolean;
  onInitialize: () => void;
  onPickAndIngest: (mode: 'files' | 'folder') => void;
  onValidateOkf: () => void;
  onOpenVault: () => void;
  onRefreshStatus: () => void;
  onConfigure: () => void;
}

export function WorkbenchHeader({
  workbenchTab,
  setWorkbenchTab,
  onLibraryTabClick,
  activeCollectionTitle,
  onBackToCatalog,
  breadcrumb,
  onOpenLifecycle,
  showHeaderSearch = false,
  searchQuery = '',
  onSearchQueryChange,
  onSearchSubmit,
  searching = false,
  onCreateNote,
  onOpenSourceTools,
  reviewQueueItems,
  ready,
  statusLabel,
  warnings,
  setUtilityPanel,
  busy,
  initializing,
  refreshing = false,
  validatingOkf,
  onInitialize,
  onPickAndIngest,
  onValidateOkf,
  onOpenVault,
  onRefreshStatus,
  onConfigure,
}: WorkbenchHeaderProps) {
  const { t } = useTranslation(['knowledge', 'common']);
  return (
    <header
      className={cn(
        'shrink-0 bg-material-canvas px-3 md:px-5',
        showHeaderSearch ? 'border-b border-transparent' : 'border-b border-border/40',
      )}
    >
      <div className="flex min-w-0 items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <nav className="flex h-12 min-w-0 items-center gap-1 overflow-x-auto" data-testid="knowledge-workbench-tabs" aria-label={t('tabs.navigation')}>
            {PRIMARY_WORKBENCH_TABS.map((tab) => {
              const TabIcon = TAB_ICONS[tab];
              const isActive = workbenchTab === tab
                || (tab === 'review-queue' && ['inbox', 'drafts', 'review'].includes(workbenchTab))
                || (tab === 'library' && ['governance', 'runtime'].includes(workbenchTab));
              const count = tab === 'review-queue' ? reviewQueueItems.length : 0;
              return (
                <button
                  key={tab}
                  type="button"
                  className={cn(
                    'flex h-8 shrink-0 items-center gap-2 rounded-[var(--radius-sm)] border px-2.5 text-meta font-[450] transition-colors motion-reduce:transition-none',
                    isActive
                      ? 'border-foreground/15 bg-black/5 text-foreground dark:bg-white/10'
                      : 'border-transparent text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/5',
                  )}
                  onClick={() => {
                    if (tab === 'library' && onLibraryTabClick) {
                      onLibraryTabClick();
                    } else {
                      setWorkbenchTab(tab);
                    }
                  }}
                  data-testid={`knowledge-tab-${tab}`}
                  aria-current={isActive ? 'page' : undefined}
                >
                  <TabIcon className="h-3.5 w-3.5" />
                  {t(tab === 'library' ? 'tabs.library' : 'tabs.reviewQueue')}
                  {count > 0 ? (
                    <span className="rounded-full bg-foreground/[0.07] px-1.5 py-0.5 text-2xs tabular-nums leading-none text-foreground/75">
                      {count}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>
          {workbenchTab === 'library' && activeCollectionTitle && onBackToCatalog ? (
            <div className="hidden min-w-0 items-center gap-1 text-xs text-muted-foreground sm:flex">
              <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-50" aria-hidden="true" />
              <button
                type="button"
                onClick={onBackToCatalog}
                data-testid="knowledge-back-to-catalog"
                className="inline-flex h-7 shrink-0 items-center gap-1 rounded-[var(--radius-sm)] px-2 text-xs text-muted-foreground transition-colors hover:bg-black/5 hover:text-foreground dark:hover:bg-white/5"
              >
                <ArrowLeft className="h-3 w-3" />
                <span>{t('hub.backToCatalog')}</span>
              </button>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-40" aria-hidden="true" />
              <span className="max-w-48 truncate font-[450] text-foreground" data-testid="knowledge-active-collection-title">
                {activeCollectionTitle}
              </span>
            </div>
          ) : null}
          {breadcrumb ? (
            <nav className="hidden min-w-0 items-center gap-1 text-xs text-muted-foreground sm:flex" aria-label={t('tabs.breadcrumb')} data-testid="knowledge-breadcrumb">
              <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-50" aria-hidden="true" />
              <button
                type="button"
                onClick={breadcrumb.onRoot}
                data-testid={breadcrumb.rootTestId}
                className="inline-flex h-7 shrink-0 items-center rounded-[var(--radius-sm)] px-2 text-xs text-muted-foreground transition-colors hover:bg-black/5 hover:text-foreground dark:hover:bg-white/5 motion-reduce:transition-none"
              >
                {breadcrumb.rootLabel}
              </button>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-40" aria-hidden="true" />
              <span className="max-w-64 truncate text-foreground" aria-current="page" data-testid="knowledge-breadcrumb-current">
                {breadcrumb.current}
              </span>
            </nav>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {showHeaderSearch ? (
            <>
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 shrink-0 rounded-lg text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/5"
                    onClick={onRefreshStatus}
                    disabled={busy}
                    data-testid="knowledge-hub-refresh"
                    aria-label={t('common:actions.refresh')}
                  >
                    <RefreshCw className={cn('h-3.5 w-3.5', refreshing && 'animate-spin motion-reduce:animate-none')} />
                  </Button>
                </TooltipTrigger>
                <TooltipContent>{t('common:actions.refresh')}</TooltipContent>
              </Tooltip>
              <div className="relative w-44 sm:w-56 md:w-64">
                <Input
                  value={searchQuery}
                  onChange={(event) => onSearchQueryChange?.(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.nativeEvent.isComposing && !busy) {
                      onSearchSubmit?.();
                    }
                  }}
                  placeholder={t('hub.searchPlaceholder')}
                  aria-label={t('libraryFlow.testSearch')}
                  data-testid="knowledge-search-input"
                  className="h-8 rounded-lg border-border/60 bg-material-control pl-3 pr-8 text-xs shadow-none"
                />
                {searchQuery ? (
                  <button
                    type="button"
                    onClick={() => onSearchQueryChange?.('')}
                    aria-label={t('hub.clearSearch')}
                    className="absolute right-7 top-1 flex h-6 w-6 items-center justify-center rounded text-muted-foreground/70 hover:text-foreground"
                  >
                    <X className="h-3 w-3" />
                  </button>
                ) : null}
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="absolute right-0.5 top-0.5 h-7 w-7 rounded-md text-muted-foreground hover:text-foreground disabled:opacity-60"
                      onClick={() => onSearchSubmit?.()}
                      disabled={busy || !searchQuery.trim()}
                      data-testid="knowledge-search-submit"
                      aria-label={t('search.button')}
                    >
                      {searching ? <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" /> : <Search className="h-3.5 w-3.5" />}
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{t('search.button')}</TooltipContent>
                </Tooltip>
              </div>
              {onOpenSourceTools ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 shrink-0 rounded-lg text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/5"
                      onClick={onOpenSourceTools}
                      data-testid="knowledge-source-tools"
                      aria-label={t('workspace.sourceTools')}
                    >
                      <BookOpen className="h-3.5 w-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{t('workspace.sourceTools')}</TooltipContent>
                </Tooltip>
              ) : null}
              {onCreateNote ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 shrink-0 rounded-lg text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/5"
                      onClick={onCreateNote}
                      data-testid="knowledge-new-note"
                      aria-label={t('workspace.newNote')}
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{t('workspace.newNote')}</TooltipContent>
                </Tooltip>
              ) : null}
            </>
          ) : null}
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                className={cn(
                  'knowledge-press relative flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/5',
                  !ready && 'text-amber-700 dark:text-amber-400',
                )}
                onClick={() => setUtilityPanel('status')}
                data-testid="knowledge-status-trigger"
                aria-label={statusLabel}
              >
                <Database className="h-4 w-4" />
                {(warnings.length > 0 || !ready) && (
                  <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-amber-500" />
                )}
              </button>
            </TooltipTrigger>
            <TooltipContent>{statusLabel}</TooltipContent>
          </Tooltip>
          {!ready ? (
            <Button type="button" size="sm" className="h-8 rounded-lg px-2.5 text-xs" onClick={onInitialize} disabled={busy} data-testid="knowledge-init-trigger">
              {initializing ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin motion-reduce:animate-none" /> : <Check className="mr-1.5 h-3.5 w-3.5" />}
              {t('actions.init')}
            </Button>
          ) : null}

          <DropdownMenu.Root>
            <Tooltip>
              <TooltipTrigger asChild>
                <DropdownMenu.Trigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-8 w-8 rounded-lg text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/5"
                    aria-label={t('actions.more')}
                    data-testid="knowledge-more-actions"
                  >
                    <Ellipsis className="h-4 w-4" />
                  </Button>
                </DropdownMenu.Trigger>
              </TooltipTrigger>
              <TooltipContent>{t('actions.more')}</TooltipContent>
            </Tooltip>
            <DropdownMenu.Portal>
              <DropdownMenu.Content
                align="end"
                sideOffset={6}
                className="z-[95] min-w-64 overflow-hidden rounded-[var(--radius-lg)] border border-border/60 bg-surface-modal p-1.5 text-foreground shadow-[var(--shadow-xl-spread)] outline-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 motion-reduce:animate-none"
              >
                <DropdownMenu.Label className="px-2.5 py-1.5 text-2xs font-normal uppercase text-muted-foreground">
                  {t('actions.content')}
                </DropdownMenu.Label>
                <DropdownMenu.Item className={MENU_ITEM_CLASS} disabled={busy} onSelect={() => onPickAndIngest('files')}>
                  <FilePlus2 className="h-4 w-4 text-muted-foreground" />
                  {t('actions.importFiles')}
                </DropdownMenu.Item>
                <DropdownMenu.Item className={MENU_ITEM_CLASS} disabled={busy} onSelect={() => onPickAndIngest('folder')}>
                  <FolderPlus className="h-4 w-4 text-muted-foreground" />
                  {t('actions.importFolder')}
                </DropdownMenu.Item>
                <DropdownMenu.Item className={MENU_ITEM_CLASS} disabled={busy} onSelect={onValidateOkf} data-testid="knowledge-okf-validate">
                  {validatingOkf ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" /> : <FileSearch className="h-4 w-4 text-muted-foreground" />}
                  {t('actions.validateOkf')}
                </DropdownMenu.Item>
                <DropdownMenu.Item className={MENU_ITEM_CLASS} disabled={busy} onSelect={onOpenVault}>
                  <BookOpen className="h-4 w-4 text-muted-foreground" />
                  {t('actions.openVault')}
                </DropdownMenu.Item>
                <DropdownMenu.Separator className="my-1 h-px bg-border" />
                <DropdownMenu.Label className="px-2.5 py-1.5 text-2xs font-normal uppercase text-muted-foreground">
                  {t('actions.maintenance')}
                </DropdownMenu.Label>
                <DropdownMenu.Item className={MENU_ITEM_CLASS} disabled={busy} onSelect={onRefreshStatus}>
                  <RefreshCw className="h-4 w-4 text-muted-foreground" />
                  {t('common:actions.refresh')}
                </DropdownMenu.Item>
                <DropdownMenu.Item className={MENU_ITEM_CLASS} disabled={busy} onSelect={onConfigure}>
                  <Wrench className="h-4 w-4 text-muted-foreground" />
                  {t('actions.configure')}
                </DropdownMenu.Item>
                <DropdownMenu.Item className={MENU_ITEM_CLASS} disabled={busy} onSelect={onInitialize}>
                  <Check className="h-4 w-4 text-muted-foreground" />
                  {t('actions.init')}
                </DropdownMenu.Item>
                <DropdownMenu.Item className={MENU_ITEM_CLASS} onSelect={() => setWorkbenchTab('runtime')} data-testid="knowledge-tab-runtime">
                  <History className="h-4 w-4 text-muted-foreground" />
                  {t('tabs.runtime')}
                </DropdownMenu.Item>
                <DropdownMenu.Item className={MENU_ITEM_CLASS} onSelect={() => (onOpenLifecycle ? onOpenLifecycle() : setWorkbenchTab('review'))} data-testid="knowledge-tab-review">
                  <ShieldCheck className="h-4 w-4 text-muted-foreground" />
                  {t('lifecycle.title')}
                </DropdownMenu.Item>
                <DropdownMenu.Item className={MENU_ITEM_CLASS} onSelect={() => setWorkbenchTab('governance')} data-testid="knowledge-tab-governance">
                  <ShieldCheck className="h-4 w-4 text-muted-foreground" />
                  {t('governance.openAudit')}
                </DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </div>
    </header>
  );
}
