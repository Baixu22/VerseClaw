import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import {
  BookOpen,
  Check,
  FileText,
  FolderOpen,
  LayoutGrid,
  Link2,
  Link2Off,
  List,
  MessageSquare,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { WorkspaceProfile } from '@shared/types/workspace';
import type { KnowledgeSourceSet } from '@/lib/host-api';
import { MENU_ITEM_CLASS } from './constants';
import { KnowledgeFilterBar } from './components/KnowledgeFilterBar';
import { KnowledgePage } from './components/KnowledgePage';
import { KnowledgeSegmented } from './components/KnowledgeSegmented';
import { KnowledgeTextMenu } from './components/KnowledgeTextMenu';

export type KnowledgeHubViewMode = 'grid' | 'list';
type HubScopeFilter = 'mine' | 'workspace' | 'all';
type HubTypeFilter = 'all' | 'collections' | 'vault' | 'linked';

const HUB_SCOPE_OPTIONS: HubScopeFilter[] = ['mine', 'workspace', 'all'];
const HUB_TYPE_OPTIONS: HubTypeFilter[] = ['all', 'collections', 'vault', 'linked'];

interface KnowledgeHubCatalogProps {
  ready: boolean;
  busy: boolean;
  searchQuery: string;
  sourceSets: KnowledgeSourceSet[];
  workspaces: WorkspaceProfile[];
  activeWorkspaceId: string | null;
  vaultItemCount: number;
  vaultUpdatedAt?: string | null;
  viewMode: KnowledgeHubViewMode;
  onViewModeChange: (mode: KnowledgeHubViewMode) => void;
  onCreate: (input: { title: string; workspaceId?: string }) => Promise<boolean>;
  onDelete: (sourceSet: KnowledgeSourceSet) => Promise<void>;
  onSetWorkspace: (sourceSet: KnowledgeSourceSet, workspaceId?: string) => Promise<void>;
  onOpen: (sourceSet: KnowledgeSourceSet) => void;
  onOpenVaultWorkspace: () => void;
  onAskBot: (sourceSet: KnowledgeSourceSet) => void;
  onAskVaultBot: () => void;
  onClearSearch?: () => void;
}

function formatLocalizedDate(value: string | null | undefined, language: string): string {
  if (!value) return '-';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '-';
  if (language.startsWith('zh') || language.startsWith('ja')) {
    return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
  }
  return date.toLocaleDateString(language || undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function KnowledgeBookSparkleIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M5.5 7.25C5.5 6.00736 6.50736 5 7.75 5H13.25"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinecap="round"
      />
      <path
        d="M18.5 11.75V16.75C18.5 17.9926 17.4926 19 16.25 19H7.75C6.50736 19 5.5 17.9926 5.5 16.75V7.25"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinecap="round"
      />
      <path
        d="M5.5 15.25H16.25C17.4926 15.25 18.5 16.0895 18.5 17.125"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <path
        d="M9 10.5H13.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        opacity="0.72"
      />
      <path
        d="M17.25 4.25L17.9 6.1L19.75 6.75L17.9 7.4L17.25 9.25L16.6 7.4L14.75 6.75L16.6 6.1L17.25 4.25Z"
        fill="currentColor"
      />
    </svg>
  );
}

function HeroArtwork() {
  return (
    <div
      aria-hidden="true"
      className="knowledge-hub-illustration pointer-events-none hidden shrink-0 select-none items-center justify-end md:flex"
    >
      <svg
        viewBox="0 0 280 124"
        fill="none"
        className="h-[112px] w-[256px] overflow-visible"
      >
        <g transform="translate(38 66)">
          <path
            d="M0 -24 C5 -24 8 -20 12 -21 C16 -22 20 -18 20 -14 C20 -10 24 -7 24 -2 C24 3 20 6 21 10 C22 14 18 18 14 18 C10 18 7 23 2 23 C-3 23 -6 19 -10 20 C-14 21 -18 17 -18 13 C-18 9 -23 6 -23 1 C-23 -4 -19 -7 -20 -11 C-21 -15 -17 -19 -13 -19 C-9 -19 -5 -24 0 -24 Z"
            fill="var(--kb-illus-seal-bg)"
            stroke="var(--kb-illus-book-stroke)"
            strokeWidth="1.1"
            strokeDasharray="2.5 2.5"
          />
          <path
            d="M0 7.2 C0 7.2 -8.2 2.2 -8.2 -2.6 C-8.2 -5.3 -6.1 -7.2 -3.6 -7.2 C-1.9 -7.2 -0.6 -6.3 0 -5.1 C0.6 -6.3 1.9 -7.2 3.6 -7.2 C6.1 -7.2 8.2 -5.3 8.2 -2.6 C8.2 2.2 0 7.2 0 7.2 Z"
            stroke="var(--kb-illus-line)"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>

        <g transform="translate(88 18) rotate(-3)">
          <rect
            x="0"
            y="0"
            width="108"
            height="82"
            rx="7"
            fill="var(--kb-illus-book-bg)"
            stroke="var(--kb-illus-book-stroke)"
            strokeWidth="1"
          />
          <line
            x1="54"
            y1="2"
            x2="54"
            y2="80"
            stroke="var(--kb-illus-book-stroke)"
            strokeWidth="1"
          />
          <rect x="11" y="14" width="16" height="3" rx="1.5" fill="var(--kb-illus-line)" />
          <rect x="11" y="21" width="11" height="2.4" rx="1.2" fill="var(--kb-illus-line-muted)" />
          <rect x="11" y="34" width="33" height="2.6" rx="1.3" fill="var(--kb-illus-line)" />
          <rect x="11" y="41" width="35" height="2.6" rx="1.3" fill="var(--kb-illus-line-muted)" />
          <rect x="11" y="48" width="31" height="2.6" rx="1.3" fill="var(--kb-illus-line-muted)" />
          <rect x="11" y="55" width="35" height="2.6" rx="1.3" fill="var(--kb-illus-line-muted)" />
          <rect x="11" y="62" width="24" height="2.6" rx="1.3" fill="var(--kb-illus-line-muted)" />
          <rect x="64" y="30" width="33" height="2.6" rx="1.3" fill="var(--kb-illus-line)" />
          <rect x="64" y="37" width="35" height="2.6" rx="1.3" fill="var(--kb-illus-line-muted)" />
          <rect x="64" y="44" width="32" height="2.6" rx="1.3" fill="var(--kb-illus-line-muted)" />
          <rect x="64" y="51" width="34" height="2.6" rx="1.3" fill="var(--kb-illus-line-muted)" />
          <rect x="64" y="58" width="22" height="2.6" rx="1.3" fill="var(--kb-illus-line-muted)" />
          <path
            d="M66 71 C70 67 73 74 77 70 C80 67 83 73 87 70 C90 68 93 71 96 69"
            stroke="var(--kb-illus-line)"
            strokeWidth="1.2"
            strokeLinecap="round"
          />
        </g>

        <g transform="translate(242 48)">
          <path
            d="M0 -24 C5 -24 8 -20 12 -21 C16 -22 20 -18 20 -14 C20 -10 24 -7 24 -2 C24 3 20 6 21 10 C22 14 18 18 14 18 C10 18 7 23 2 23 C-3 23 -6 19 -10 20 C-14 21 -18 17 -18 13 C-18 9 -23 6 -23 1 C-23 -4 -19 -7 -20 -11 C-21 -15 -17 -19 -13 -19 C-9 -19 -5 -24 0 -24 Z"
            fill="var(--kb-illus-seal-bg)"
            stroke="var(--kb-illus-book-stroke)"
            strokeWidth="1"
          />
          <circle cx="0" cy="0" r="8.5" stroke="var(--kb-illus-line)" strokeWidth="1.5" />
          <circle cx="-3" cy="-1.6" r="1.1" fill="var(--kb-illus-line)" />
          <circle cx="3" cy="-1.6" r="1.1" fill="var(--kb-illus-line)" />
          <path
            d="M-3.5 2.4 C-2.4 4.2 2.4 4.2 3.5 2.4"
            stroke="var(--kb-illus-line)"
            strokeWidth="1.4"
            strokeLinecap="round"
          />
        </g>

        <g transform="translate(200 90)">
          <path
            d="M0 -22 C4.5 -22 7.5 -18.5 11 -19.5 C14.5 -20.5 18 -17 18 -13 C18 -9 22 -6 22 -1.5 C22 3 18.5 5.5 19.5 9.5 C20.5 13 17 16.5 13 16.5 C9 16.5 6 21 1.5 21 C-3 21 -5.5 17.5 -9.5 18.5 C-13 19.5 -16.5 16 -16.5 12 C-16.5 8 -21 5.5 -21 1 C-21 -3.5 -17.5 -6.5 -18.5 -10 C-19.5 -13.5 -16 -17.5 -12 -17.5 C-8 -17.5 -4.5 -22 0 -22 Z"
            fill="var(--kb-illus-accent-bg)"
            stroke="color-mix(in oklab, var(--kb-illus-accent-fg) 36%, transparent)"
            strokeWidth="1"
          />
          <path
            d="M0 7.5 V-1.5"
            stroke="var(--kb-illus-accent-fg)"
            strokeWidth="1.65"
            strokeLinecap="round"
          />
          <path
            d="M0 1 C-5.5 1 -8.5 -2.2 -8.5 -6.5 C-3.8 -6.5 -0.6 -3.8 0 1 Z"
            stroke="var(--kb-illus-accent-fg)"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <path
            d="M0 -0.5 C5 -0.5 8 -3.5 8 -7.5 C3.5 -7.5 0.6 -4.8 0 -0.5 Z"
            stroke="var(--kb-illus-accent-fg)"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
        </g>
      </svg>
    </div>
  );
}

export function KnowledgeHubCatalog({
  ready,
  busy,
  searchQuery,
  sourceSets,
  workspaces,
  activeWorkspaceId,
  vaultItemCount,
  vaultUpdatedAt,
  viewMode,
  onViewModeChange,
  onCreate,
  onDelete,
  onSetWorkspace,
  onOpen,
  onOpenVaultWorkspace,
  onAskBot,
  onAskVaultBot,
  onClearSearch,
}: KnowledgeHubCatalogProps) {
  const { t, i18n } = useTranslation(['knowledge', 'common']);
  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newWorkspaceId, setNewWorkspaceId] = useState('');
  const [scopeFilter, setScopeFilter] = useState<HubScopeFilter>('mine');
  const [typeFilter, setTypeFilter] = useState<HubTypeFilter>('all');

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const activeWorkspace = useMemo(
    () => workspaces.find((workspace) => workspace.id === activeWorkspaceId) ?? null,
    [activeWorkspaceId, workspaces],
  );

  const filteredSourceSets = useMemo(() => {
    if (typeFilter === 'vault') return [];
    return sourceSets.filter((sourceSet) => {
      const linkedId = typeof sourceSet.metadata?.workspaceId === 'string' ? sourceSet.metadata.workspaceId : null;
      if (scopeFilter === 'workspace' && activeWorkspaceId && linkedId !== activeWorkspaceId) {
        return false;
      }
      if (typeFilter === 'linked' && !linkedId) {
        return false;
      }
      if (!normalizedQuery) return true;
      const linkedName = workspaces.find((ws) => ws.id === linkedId)?.name ?? '';
      return sourceSet.title.toLowerCase().includes(normalizedQuery)
        || linkedName.toLowerCase().includes(normalizedQuery)
        || sourceSet.sourceRefs.some((ref) =>
          (ref.label ?? '').toLowerCase().includes(normalizedQuery)
          || (ref.path ?? '').toLowerCase().includes(normalizedQuery),
        );
    });
  }, [activeWorkspaceId, normalizedQuery, scopeFilter, sourceSets, typeFilter, workspaces]);

  const showVaultCard = useMemo(() => {
    if (typeFilter === 'collections') return false;
    if (typeFilter === 'linked' && !activeWorkspace) return false;
    if (!normalizedQuery) return true;
    const vaultTitle = t('hub.localVaultTitle').toLowerCase();
    const workspaceName = activeWorkspace?.name.toLowerCase() ?? '';
    return vaultTitle.includes(normalizedQuery) || workspaceName.includes(normalizedQuery);
  }, [activeWorkspace, normalizedQuery, t, typeFilter]);

  const hasAnyVisibleCard = filteredSourceSets.length > 0 || showVaultCard;
  const hasActiveFilter = scopeFilter !== 'mine' || typeFilter !== 'all' || normalizedQuery.length > 0;

  const handleCreate = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const title = newTitle.trim();
    if (!title) return;
    const ok = await onCreate({
      title,
      ...(newWorkspaceId ? { workspaceId: newWorkspaceId } : {}),
    });
    if (ok) {
      setNewTitle('');
      setNewWorkspaceId('');
      setCreateOpen(false);
    }
  };

  const language = i18n?.language || 'zh';

  return (
    <KnowledgePage data-testid="knowledge-hub-catalog">
        <section className="flex min-h-[126px] items-center justify-between gap-6 pb-6 pt-2">
          <div className="min-w-0 max-w-[34rem]">
            <h2 className="flex flex-wrap items-center gap-x-2.5 gap-y-1 font-sans text-[28px] font-medium leading-[1.3] tracking-normal text-foreground">
              <span>{t('hub.headlinePrefix')}</span>
              <span className="knowledge-hub-brand-badge inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--radius-sm)]">
                <KnowledgeBookSparkleIcon className="h-5 w-5" />
              </span>
              <span className="text-brand">{t('hub.headlineHighlight')}</span>
            </h2>
            <p className="mt-1.5 font-sans text-[22px] font-normal leading-[1.36] tracking-normal text-foreground/85">
              {t('hub.headlineSub')}
            </p>
          </div>
          <HeroArtwork />
        </section>

        <KnowledgeFilterBar
          left={(
            <>
              <KnowledgeTextMenu
                value={scopeFilter}
                options={HUB_SCOPE_OPTIONS.map((option) => ({
                  value: option,
                  label: t(`hub.scope.${option}`),
                  'data-testid': `knowledge-hub-scope-${option}`,
                }))}
                onChange={setScopeFilter}
                checkClassName="text-brand"
                data-testid="knowledge-hub-scope"
              />
              <KnowledgeTextMenu
                value={typeFilter}
                options={HUB_TYPE_OPTIONS.map((option) => ({
                  value: option,
                  label: t(`hub.typeFilter.${option}`),
                  'data-testid': `knowledge-hub-type-${option}`,
                }))}
                onChange={setTypeFilter}
                checkClassName="text-brand"
                data-testid="knowledge-hub-type-filter"
              />

              {hasActiveFilter ? (
                <button
                  type="button"
                  className="inline-flex h-7 items-center rounded-[var(--radius-sm)] px-2 text-xs text-muted-foreground transition-colors hover:bg-foreground/[0.05] hover:text-foreground"
                  onClick={() => {
                    setScopeFilter('mine');
                    setTypeFilter('all');
                    onClearSearch?.();
                  }}
                  data-testid="knowledge-hub-clear-filter"
                >
                  {t('hub.clearSearch')}
                </button>
              ) : null}
            </>
          )}
          right={(
            <KnowledgeSegmented
              aria-label={t('hub.viewMode')}
              value={viewMode}
              onChange={onViewModeChange}
              options={[
                { value: 'grid', label: t('hub.gridView'), icon: LayoutGrid, 'data-testid': 'knowledge-hub-view-grid' },
                { value: 'list', label: t('hub.listView'), icon: List, 'data-testid': 'knowledge-hub-view-list' },
              ]}
            />
          )}
        />

        <div
          className={cn(
            'grid gap-4',
            viewMode === 'grid' ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1',
          )}
          data-testid="knowledge-hub-grid"
          data-view-mode={viewMode}
        >
          {createOpen ? (
            <form
              onSubmit={handleCreate}
              className={cn(
                'knowledge-hub-card flex flex-col justify-between px-5 py-4',
                viewMode === 'grid' ? 'min-h-[144px]' : 'min-h-[96px]',
              )}
              data-testid="knowledge-hub-create-form"
            >
              <div className="flex items-center gap-3">
                <span className="knowledge-hub-icon-well flex h-11 w-11 shrink-0 items-center justify-center text-brand">
                  <KnowledgeBookSparkleIcon className="h-5 w-5" />
                </span>
                <Input
                  id="knowledge-hub-title"
                  name="title"
                  value={newTitle}
                  onChange={(event) => setNewTitle(event.target.value)}
                  required
                  maxLength={120}
                  placeholder={t('hub.namePlaceholder')}
                  aria-label={t('hub.nameLabel')}
                  autoFocus
                  data-testid="knowledge-hub-name"
                  className="h-9 flex-1 rounded-[var(--radius-md)] border-border/60 bg-material-control text-sm shadow-none"
                />
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <KnowledgeTextMenu
                  value={newWorkspaceId}
                  options={[
                    { value: '', label: t('hub.noWorkspace'), 'data-testid': 'knowledge-hub-workspace-option-none' },
                    ...workspaces.map((workspace) => ({
                      value: workspace.id,
                      label: workspace.name,
                      'data-testid': `knowledge-hub-workspace-option-${workspace.id}`,
                    })),
                  ]}
                  onChange={setNewWorkspaceId}
                  aria-label={t('hub.workspaceLabel')}
                  className="h-8 max-w-[200px] justify-between border border-border/60 bg-material-control px-2.5 text-xs text-foreground"
                  labelClassName="min-w-0 flex-1 truncate text-left"
                  checkClassName="text-brand"
                  data-testid="knowledge-hub-workspace-select"
                />
                <div className="flex items-center gap-1.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-8 rounded-[var(--radius-sm)] px-2.5 text-xs"
                    onClick={() => {
                      setCreateOpen(false);
                      setNewTitle('');
                      setNewWorkspaceId('');
                    }}
                    data-testid="knowledge-hub-create-cancel"
                  >
                    {t('common:actions.cancel')}
                  </Button>
                  <Button
                    type="submit"
                    size="sm"
                    className="h-8 rounded-[var(--radius-sm)] px-3 text-xs"
                    disabled={busy || !newTitle.trim()}
                    data-testid="knowledge-hub-create"
                  >
                    <Plus className="mr-1.5 h-3.5 w-3.5" />
                    {t('hub.create')}
                  </Button>
                </div>
              </div>
            </form>
          ) : (
            <button
              type="button"
              className={cn(
                'knowledge-hub-create-card group flex items-center justify-center gap-2.5 text-muted-foreground hover:text-foreground',
                viewMode === 'grid' ? 'min-h-[144px] flex-col px-5 py-6' : 'min-h-[76px] flex-row px-5 py-4',
              )}
              onClick={() => setCreateOpen(true)}
              data-testid="knowledge-hub-create-open"
            >
              <span className="flex h-9 w-9 items-center justify-center rounded-[var(--radius-md)] border border-border/70 bg-foreground/[0.02] text-foreground/80 transition-colors group-hover:border-border group-hover:bg-foreground/[0.05] group-hover:text-foreground">
                <Plus className="h-4 w-4" />
              </span>
              <span className="text-meta font-normal text-muted-foreground transition-colors group-hover:text-foreground">
                {t('hub.create')}
              </span>
            </button>
          )}

          {filteredSourceSets.map((sourceSet) => {
            const linkedWorkspace = workspaces.find(
              (workspace) => workspace.id === sourceSet.metadata?.workspaceId,
            );
            const formattedDate = formatLocalizedDate(sourceSet.updatedAt, language);
            return (
              <article
                key={sourceSet.id}
                className={cn(
                  'knowledge-hub-card group relative flex flex-col justify-between px-5 py-4',
                  viewMode === 'grid' ? 'min-h-[144px]' : 'min-h-[84px] sm:flex-row sm:items-center',
                )}
                data-testid={`knowledge-hub-card-${sourceSet.id}`}
              >
                <button
                  type="button"
                  className={cn(
                    'flex min-w-0 rounded-[var(--radius-sm)] text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                    viewMode === 'grid' ? 'w-full items-start gap-3.5 pr-16' : 'flex-1 items-center gap-3.5 pr-4',
                  )}
                  onClick={() => onOpen(sourceSet)}
                  data-testid="knowledge-hub-card-open"
                  aria-label={`${t('hub.open')}: ${sourceSet.title}`}
                >
                  <span className="knowledge-hub-icon-well flex h-11 w-11 shrink-0 items-center justify-center text-foreground/90">
                    <KnowledgeBookSparkleIcon className="h-5 w-5" />
                  </span>
                  <span className="min-w-0 flex-1 pt-0.5">
                    <span className="block truncate text-[15px] font-medium leading-snug text-foreground">
                      {sourceSet.title}
                    </span>
                    <span className="mt-1.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                      <FileText className="h-3.5 w-3.5 shrink-0 opacity-75" />
                      <span className="tabular-nums">
                        {t('hub.itemCount', { count: sourceSet.sourceRefs.length })}
                      </span>
                    </span>
                  </span>
                </button>

                <div
                  className={cn(
                    'flex shrink-0 items-center gap-0.5 transition-opacity',
                    viewMode === 'grid'
                      ? 'absolute right-3.5 top-3.5 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100'
                      : 'order-3 ml-2 opacity-70 group-focus-within:opacity-100 group-hover:opacity-100',
                  )}
                >
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 rounded-[var(--radius-sm)] text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"
                        data-testid="knowledge-hub-card-ask"
                        aria-label={t('hub.askBot')}
                        onClick={(event) => {
                          event.stopPropagation();
                          onAskBot(sourceSet);
                        }}
                      >
                        <MessageSquare className="h-3.5 w-3.5" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>{t('hub.askBot')}</TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-7 w-7 rounded-[var(--radius-sm)] text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                        data-testid="knowledge-hub-card-delete"
                        aria-label={t('hub.delete')}
                        onClick={(event) => {
                          event.stopPropagation();
                          void onDelete(sourceSet);
                        }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>{t('hub.delete')}</TooltipContent>
                  </Tooltip>
                </div>

                <div
                  className={cn(
                    'flex items-center justify-between gap-3 text-xs text-muted-foreground',
                    viewMode === 'grid' ? 'mt-5 pt-1' : 'mt-2 sm:mt-0 sm:shrink-0 sm:gap-5',
                  )}
                >
                  <DropdownMenu.Root>
                    <DropdownMenu.Trigger asChild>
                      <button
                        type="button"
                        onClick={(event) => event.stopPropagation()}
                        className={cn(
                          'inline-flex max-w-[180px] items-center gap-1.5 rounded-[var(--radius-sm)] px-1.5 py-1 text-xs transition-colors hover:bg-foreground/[0.05] hover:text-foreground',
                          linkedWorkspace ? 'text-foreground/80' : 'text-muted-foreground',
                        )}
                        data-testid="knowledge-hub-card-link"
                      >
                        {linkedWorkspace ? (
                          <>
                            <FolderOpen className="h-3.5 w-3.5 shrink-0 text-brand/85" />
                            <span className="truncate">{linkedWorkspace.name}</span>
                          </>
                        ) : (
                          <>
                            <Plus className="h-3.5 w-3.5 shrink-0 opacity-75" />
                            <span className="truncate">{t('hub.linkWorkspace')}</span>
                          </>
                        )}
                      </button>
                    </DropdownMenu.Trigger>
                    <DropdownMenu.Portal>
                      <DropdownMenu.Content
                        side="bottom"
                        align="start"
                        sideOffset={4}
                        className="z-[95] min-w-48 rounded-[var(--radius-lg)] border border-border/60 bg-surface-modal p-1 text-foreground shadow-[var(--shadow-xl-spread)]"
                      >
                        {workspaces.length === 0 ? (
                          <DropdownMenu.Item className={MENU_ITEM_CLASS} disabled>
                            <span>{t('hub.noWorkspace')}</span>
                          </DropdownMenu.Item>
                        ) : (
                          workspaces.map((workspace) => {
                            const isLinked = linkedWorkspace?.id === workspace.id;
                            return (
                              <DropdownMenu.Item
                                key={workspace.id}
                                className={cn(MENU_ITEM_CLASS, 'justify-between')}
                                onSelect={() => void onSetWorkspace(sourceSet, workspace.id)}
                              >
                                <span className="flex min-w-0 items-center gap-2">
                                  <Link2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                                  <span className="truncate">{workspace.name}</span>
                                </span>
                                {isLinked ? <Check className="h-3.5 w-3.5 shrink-0 text-brand" /> : null}
                              </DropdownMenu.Item>
                            );
                          })
                        )}
                        {linkedWorkspace ? (
                          <>
                            <DropdownMenu.Separator className="my-1 h-px bg-border" />
                            <DropdownMenu.Item
                              className={MENU_ITEM_CLASS}
                              onSelect={() => void onSetWorkspace(sourceSet, undefined)}
                            >
                              <Link2Off className="h-3.5 w-3.5 text-muted-foreground" />
                              <span>{t('hub.unlinkWorkspace')}</span>
                            </DropdownMenu.Item>
                          </>
                        ) : null}
                      </DropdownMenu.Content>
                    </DropdownMenu.Portal>
                  </DropdownMenu.Root>

                  <span className="shrink-0 tabular-nums text-muted-foreground/80">
                    {t('hub.updatedAt', { date: formattedDate })}
                  </span>
                </div>
              </article>
            );
          })}

          {showVaultCard ? (
            <article
              className={cn(
                'knowledge-hub-card group relative flex flex-col justify-between px-5 py-4',
                viewMode === 'grid' ? 'min-h-[144px]' : 'min-h-[84px] sm:flex-row sm:items-center',
              )}
              data-testid="knowledge-hub-vault-card"
            >
              <button
                type="button"
                className={cn(
                  'flex min-w-0 rounded-[var(--radius-sm)] text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                  viewMode === 'grid' ? 'w-full items-start gap-3.5 pr-10' : 'flex-1 items-center gap-3.5 pr-4',
                )}
                onClick={onOpenVaultWorkspace}
                data-testid="knowledge-hub-vault-open"
                aria-label={`${t('hub.openWorkspace')}: ${t('hub.localVaultTitle')}`}
              >
                <span className="knowledge-hub-icon-well flex h-11 w-11 shrink-0 items-center justify-center text-brand">
                  <BookOpen className="h-5 w-5" />
                </span>
                <span className="min-w-0 flex-1 pt-0.5">
                  <span className="block truncate text-[15px] font-medium leading-snug text-foreground">
                    {t('hub.localVaultTitle')}
                  </span>
                  <span className="mt-1.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                    <FileText className="h-3.5 w-3.5 shrink-0 opacity-75" />
                    <span className="tabular-nums">
                      {ready ? t('hub.itemCount', { count: vaultItemCount }) : t('hub.uninitialized')}
                    </span>
                  </span>
                </span>
              </button>

              <div
                className={cn(
                  'flex shrink-0 items-center gap-0.5 transition-opacity',
                  viewMode === 'grid'
                    ? 'absolute right-3.5 top-3.5 opacity-0 group-focus-within:opacity-100 group-hover:opacity-100'
                    : 'order-3 ml-2 opacity-70 group-focus-within:opacity-100 group-hover:opacity-100',
                )}
              >
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 rounded-[var(--radius-sm)] text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"
                      data-testid="knowledge-hub-vault-ask"
                      aria-label={t('hub.askBot')}
                      onClick={(event) => {
                        event.stopPropagation();
                        onAskVaultBot();
                      }}
                    >
                      <Sparkles className="h-3.5 w-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>{t('hub.askBot')}</TooltipContent>
                </Tooltip>
              </div>

              <div
                className={cn(
                  'flex items-center justify-between gap-3 text-xs text-muted-foreground',
                  viewMode === 'grid' ? 'mt-5 pt-1' : 'mt-2 sm:mt-0 sm:shrink-0 sm:gap-5',
                )}
              >
                <span className="inline-flex max-w-[180px] items-center gap-1.5 px-1.5 py-1 text-xs text-foreground/80">
                  <FolderOpen className="h-3.5 w-3.5 shrink-0 text-brand/85" />
                  <span className="truncate">
                    {activeWorkspace ? activeWorkspace.name : t('hub.openWorkspace')}
                  </span>
                </span>
                <span className="shrink-0 tabular-nums text-muted-foreground/80">
                  {vaultUpdatedAt
                    ? t('hub.updatedAt', { date: formatLocalizedDate(vaultUpdatedAt, language) })
                    : t('hub.openWorkspace')}
                </span>
              </div>
            </article>
          ) : null}
        </div>

        {!hasAnyVisibleCard && hasActiveFilter ? (
          <div className="mt-6 flex items-center justify-between rounded-[var(--radius-lg)] bg-foreground/[0.025] px-4 py-3 text-meta text-muted-foreground">
            <span>{t('hub.emptyFiltered')}</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 text-xs"
              onClick={() => {
                setScopeFilter('mine');
                setTypeFilter('all');
                onClearSearch?.();
              }}
            >
              {t('hub.clearSearch')}
            </Button>
          </div>
        ) : null}
    </KnowledgePage>
  );
}
