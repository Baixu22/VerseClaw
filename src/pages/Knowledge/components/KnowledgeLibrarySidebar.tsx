import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, BookMarked, BookOpen, ChevronRight, CornerDownLeft, Loader2, MessageSquareText, Plus, Search, Settings2, Tags } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { hostApi } from '@/lib/host-api';
import { cn } from '@/lib/utils';
import { MENU_ITEM_CLASS } from '../constants';
import { KNOWLEDGE_TYPES, knowledgeTypeCount, sourceRefFromSearchRow, TYPE_ICONS } from '../knowledge-model';
import { getLookup, getSnippet, getTitle } from '../knowledge-view-utils';
import { useKnowledgeWorkspace } from '../use-knowledge-workspace';
import { KnowledgeIconWell } from './KnowledgeObjectRow';
import { KNOWLEDGE_MENU_CONTENT_CLASS, KnowledgeTextMenu } from './KnowledgeTextMenu';
import { KnowledgeAddResultAction, KnowledgeDocumentRow, KnowledgeGlobalSearchRow, KnowledgeIconAction, KnowledgeRailEmpty, KnowledgeRailTextAction, KnowledgeTypeRow } from './KnowledgeLibraryRows';
import { RAIL_ICON_BUTTON, railRowClass } from './knowledge-rail-styles';

const VAULT_OPTION = '__vault__';

function formatDate(value: string | null | undefined, language: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  if (language.startsWith('zh') || language.startsWith('ja')) return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
  return date.toLocaleDateString(language || undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function includes(needle: string, ...values: Array<string | undefined>): boolean {
  return values.some((value) => Boolean(value?.toLowerCase().includes(needle)));
}

/** Editor rail on the canvas: knowledge-base block, local filter plus whole-vault search, and one list. */
export function KnowledgeLibrarySidebar() {
  const { i18n } = useTranslation();
  const language = i18n?.language || 'zh';
  const {
    t, running, busy, ready, query, setQuery, searchResult, rows, editorSource, pageCounts, currentSourceRefs,
    currentSourceSetId, sourceSetTitle, workspaceSourceSets, selectSourceSet, clearCurrentSourceSet, setUtilityPanel,
    openKnowledgeAssistant, inboxItems, openReviewItem, searchWiki, addSourceToCurrentSet, openResult, createEditorNote,
    runAction, vaultItemCount, vaultUpdatedAt, librarySearchActive, librarySearchTerm, showLibraryDocuments,
  } = useKnowledgeWorkspace();

  const needle = query.trim().toLowerCase();
  const inSet = currentSourceSetId !== null || currentSourceRefs.length > 0;
  const currentSet = workspaceSourceSets.find((set) => set.id === currentSourceSetId) ?? null;
  const baseTitle = inSet ? (sourceSetTitle.trim() || t('sourceSet.defaultTitle')) : t('hub.localVaultTitle');
  const updated = formatDate(inSet ? currentSet?.updatedAt : vaultUpdatedAt, language);
  const baseMeta = [
    inSet || ready ? t('hub.itemCount', { count: inSet ? currentSourceRefs.length : vaultItemCount }) : t('hub.uninitialized'),
    updated ? t('hub.updatedAt', { date: updated }) : null,
  ];
  const baseOptions = [
    { value: VAULT_OPTION, label: t('hub.localVaultTitle'), 'data-testid': 'knowledge-library-set-option-vault' },
    ...workspaceSourceSets.map((set) => ({ value: set.id, label: set.title, 'data-testid': `knowledge-library-set-option-${set.id}` })),
  ];
  const switchBase = (value: string) => {
    const set = workspaceSourceSets.find((item) => item.id === value);
    if (value !== VAULT_OPTION && !set) return;
    if (set) selectSourceSet(set); else clearCurrentSourceSet();
    showLibraryDocuments();
  };

  const searching = running === 'search';
  // Right after a search the input holds the searched term, so the results stay whole until the text changes.
  const refining = librarySearchActive && needle !== '' && needle !== librarySearchTerm.toLowerCase();
  const resultRows = refining ? rows.filter((row) => includes(needle, getTitle(row), getLookup(row), getSnippet(row))) : rows;
  const refRows = needle ? currentSourceRefs.filter((ref) => includes(needle, ref.label, ref.path, ref.id)) : currentSourceRefs;
  const typeRows = needle ? KNOWLEDGE_TYPES.filter((type) => includes(needle, t(`types.${type}`))) : KNOWLEDGE_TYPES;
  const visibleCount = librarySearchActive ? resultRows.length : inSet ? refRows.length : ready ? typeRows.length : 0;
  const sourceCount = librarySearchActive ? rows.length : inSet ? currentSourceRefs.length : ready ? KNOWLEDGE_TYPES.length : 0;
  const offerGlobalSearch = needle !== '' && (!librarySearchActive || refining);
  const pendingChanges = inboxItems.filter((item) => item.status === 'pending' && item.metadata?.sourceTransition);
  const emptyAction = ready
    ? <KnowledgeRailTextAction icon={<Plus className="h-3.5 w-3.5" />} label={t('workspace.newNote')} onClick={createEditorNote} data-testid="knowledge-empty-new-note" />
    : <KnowledgeRailTextAction icon={running === 'init' ? <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" /> : <Plus className="h-3.5 w-3.5" />}
      label={t('actions.init')} onClick={() => void runAction('init', () => hostApi.knowledge.init())} disabled={busy} data-testid="knowledge-empty-init" />;

  return (
    <aside className="knowledge-vault flex min-h-0 min-w-0 flex-col" data-testid="knowledge-vault-sidebar">
      <div className="relative shrink-0 px-1.5 pt-2.5">
        <div className="flex min-w-0 items-center gap-2.5 px-2 py-1.5">
          <KnowledgeIconWell size="row" className="text-foreground/80">
            {inSet ? <BookMarked className="h-4 w-4" /> : <BookOpen className="h-4 w-4" />}
          </KnowledgeIconWell>
          <div className="min-w-0 flex-1">
            <div className={cn('flex h-6 min-w-0 items-center', currentSourceRefs.length > 0 ? 'pr-[60px]' : 'pr-8')}>
              <KnowledgeTextMenu value={currentSourceSetId ?? (inSet ? '' : VAULT_OPTION)} options={baseOptions} onChange={switchBase} label={baseTitle}
                data-testid="knowledge-library-set" labelClassName="min-w-0 truncate"
                className="h-6 min-w-0 max-w-full px-0 text-[13px] font-[450] text-foreground hover:bg-transparent focus-visible:underline focus-visible:underline-offset-4 focus-visible:outline-none" />
            </div>
            <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              {baseMeta.filter(Boolean).map((fact, index) => (
                <span key={index} className={cn('min-w-0', index === 0 ? 'shrink-0 tabular-nums' : 'truncate')}>{index > 0 ? `· ${fact}` : fact}</span>
              ))}
            </p>
          </div>
        </div>
        <div className="absolute right-3.5 top-[17px] flex items-center gap-0.5">
          <KnowledgeIconAction label={t('libraryFlow.manage')} icon={Settings2} onClick={() => setUtilityPanel('sources')} data-testid="knowledge-library-manage" />
          {currentSourceRefs.length > 0 ? <KnowledgeIconAction label={t('libraryFlow.ask')} icon={MessageSquareText} onClick={() => openKnowledgeAssistant(true)} data-testid="knowledge-library-ask-set" /> : null}
        </div>
      </div>
      <div className="shrink-0 px-3 pb-1.5 pt-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
          <Input value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && !busy) void searchWiki(); }}
            placeholder={t('libraryFlow.filterPlaceholder')} aria-label={t('libraryFlow.testSearch')} data-testid="knowledge-search-input"
            className="h-8 rounded-[var(--radius-md)] border-0 bg-foreground/[0.05] pl-8 pr-9 text-meta shadow-none placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-offset-0" />
          <Tooltip>
            <TooltipTrigger asChild>
              <Button type="button" variant="ghost" size="icon" className={cn(RAIL_ICON_BUTTON, 'absolute right-0.5 top-0.5')} onClick={() => void searchWiki()} disabled={busy || !query.trim()} data-testid="knowledge-search-submit" aria-label={t('libraryFlow.searchAll')}>
                {searching ? <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" /> : <CornerDownLeft className="h-3.5 w-3.5" />}
              </Button>
            </TooltipTrigger>
            <TooltipContent>{t('libraryFlow.searchAll')}</TooltipContent>
          </Tooltip>
        </div>
      </div>
      {inboxItems.some((item) => item.metadata?.sourceTransition) ? (
        <details className="group/updates shrink-0 px-1.5" data-testid="knowledge-source-updates">
          <summary className={railRowClass(false, 'cursor-pointer list-none px-2 text-muted-foreground [&::-webkit-details-marker]:hidden')}>
            {pendingChanges.length > 0 ? <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-yellow-500" aria-hidden="true" /> : null}
            <span className="min-w-0 flex-1 truncate">{t('libraryFlow.changes')}</span>
            <span className="shrink-0 text-xs tabular-nums">{pendingChanges.length}</span>
            <ChevronRight className="h-3.5 w-3.5 shrink-0 group-open/updates:rotate-90" aria-hidden="true" />
          </summary>
          {pendingChanges.map((item) => (
            <button key={item.id} type="button" className={railRowClass(false, 'pl-6 pr-2')} onClick={() => openReviewItem({ kind: 'inbox', id: item.id })}>
              <span className="min-w-0 flex-1 truncate">{t('libraryFlow.transition.' + item.metadata?.sourceTransition)} · {item.title}</span>
            </button>
          ))}
        </details>
      ) : null}
      <div className="flex h-8 shrink-0 items-center gap-1 pl-3 pr-2.5">
        {librarySearchActive ? (
          <button type="button" className="-ml-1.5 inline-flex h-7 min-w-0 items-center gap-1 rounded-[var(--radius-sm)] px-1.5 text-xs text-muted-foreground transition-colors duration-150 hover:bg-foreground/[0.04] hover:text-foreground motion-reduce:transition-none" onClick={showLibraryDocuments} data-testid="knowledge-library-back">
            <ArrowLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{t('libraryFlow.backToDocuments')}</span>
          </button>
        ) : (
          <span className="truncate text-xs text-muted-foreground">{inSet ? t('workspace.documents') : t('workspace.types')}</span>
        )}
        {(librarySearchActive || inSet) && sourceCount > 0 ? (
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{needle && visibleCount !== sourceCount ? `${visibleCount}/${sourceCount}` : sourceCount}</span>
        ) : null}
        <span className="ml-auto flex shrink-0 items-center">
          <DropdownMenu.Root>
            <Tooltip>
              <TooltipTrigger asChild>
                <DropdownMenu.Trigger asChild>
                  <Button type="button" variant="ghost" size="icon" className={RAIL_ICON_BUTTON} data-testid="knowledge-type-menu" aria-label={t('workspace.browseTypes')}>
                    <Tags className="h-3.5 w-3.5" />
                  </Button>
                </DropdownMenu.Trigger>
              </TooltipTrigger>
              <TooltipContent>{t('workspace.browseTypes')}</TooltipContent>
            </Tooltip>
            <DropdownMenu.Portal>
              <DropdownMenu.Content align="end" sideOffset={4} className={cn(KNOWLEDGE_MENU_CONTENT_CLASS, 'min-w-56')}>
                {KNOWLEDGE_TYPES.map((type) => {
                  const TypeIcon = TYPE_ICONS[type];
                  return (
                    <DropdownMenu.Item key={type} className={MENU_ITEM_CLASS} onSelect={() => void searchWiki(t(`types.${type}`))}>
                      <TypeIcon className="h-4 w-4 text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate">{t(`types.${type}`)}</span>
                      <span className="tabular-nums text-muted-foreground">{knowledgeTypeCount(pageCounts, type)}</span>
                    </DropdownMenu.Item>
                  );
                })}
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
          <KnowledgeIconAction label={t('workspace.newNote')} icon={Plus} onClick={createEditorNote} data-testid="knowledge-new-note" />
        </span>
      </div>
      <div className="knowledge-scroll min-h-0 flex-1 overflow-y-auto px-1.5 pb-4 [scrollbar-gutter:auto]">
        {librarySearchActive && searchResult?.profileFallback ? <p className="px-2 py-1 text-xs text-muted-foreground" role="status">{t('libraryFlow.partialSearch')}</p> : null}
        <div className="space-y-px" data-testid="knowledge-document-list">
          {librarySearchActive ? resultRows.map((row, index) => {
            const lookup = getLookup(row);
            return (
              <KnowledgeDocumentRow key={`${lookup || index}:result`} title={getTitle(row)} detail={lookup || t('workspace.localDraft')} detailClassName="font-mono text-[11px]"
                tooltip={[getTitle(row), lookup, getSnippet(row)].filter(Boolean).join('\n')} selected={Boolean(lookup) && lookup === editorSource}
                onOpen={() => void openResult(row)} openTestId="knowledge-search-result"
                action={<KnowledgeAddResultAction label={t('sourceSet.addResult')} onClick={() => addSourceToCurrentSet(sourceRefFromSearchRow(row))} disabled={!lookup} />} />
            );
          }) : inSet ? refRows.map((ref) => {
            const lookup = ref.path || ref.id;
            const revision = ref.sourceRef?.revision || ref.revision;
            return (
              <KnowledgeDocumentRow key={ref.id} title={ref.label || ref.path || ref.id} detail={revision} detailClassName="ml-auto flex-none tabular-nums"
                tooltip={`${lookup} · ${revision || t('libraryFlow.currentVersion')}`} selected={lookup === editorSource}
                onOpen={() => void openResult({ title: ref.label || ref.id, pagePath: lookup, sourceRef: ref.sourceRef })} openTestId="knowledge-library-document" />
            );
          }) : ready ? typeRows.map((type) => (
            <KnowledgeTypeRow key={type} label={t(`types.${type}`)} count={knowledgeTypeCount(pageCounts, type)} icon={TYPE_ICONS[type]}
              onSelect={() => void searchWiki(t(`types.${type}`))} data-testid={`knowledge-library-type-${type}`} />
          )) : null}
          {!ready && !librarySearchActive && !inSet ? <KnowledgeRailEmpty text={t('workspace.emptyDocuments')}>{emptyAction}</KnowledgeRailEmpty> : null}
          {inSet && !librarySearchActive && currentSourceRefs.length === 0 ? <KnowledgeRailEmpty text={t('libraryFlow.emptySet')}>{emptyAction}</KnowledgeRailEmpty> : null}
          {librarySearchActive && rows.length === 0 ? <KnowledgeRailEmpty text={t('search.empty')}>{emptyAction}</KnowledgeRailEmpty> : null}
          {needle && sourceCount > 0 && visibleCount === 0 ? <KnowledgeRailEmpty text={t('libraryFlow.noMatches')} /> : null}
          {offerGlobalSearch ? (
            <KnowledgeGlobalSearchRow label={t('libraryFlow.searchAllFor', { query: query.trim() })} running={searching} disabled={busy} onSearch={() => void searchWiki()} />
          ) : null}
        </div>
      </div>
    </aside>
  );
}
