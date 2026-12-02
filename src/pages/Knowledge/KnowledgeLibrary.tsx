import { useMemo, useRef, useState, type UIEvent } from 'react';
import { Code2, FileInput, FilePlus2, Layers, Loader2, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import type { SourceRefV2 } from '@shared/knowledge/owner-read-contract';
import { Button } from '@/components/ui/button';
import { errorMessageFrom } from '@/lib/user-error';
import { cn } from '@/lib/utils';
import { asRecord } from './knowledge-view-utils';
import { KnowledgeCitationRevision } from './KnowledgeCitationRevision';
import { sourceRefFromSearchRow } from './knowledge-model';
import { composeMarkdownTitle, markdownTitle, splitMarkdownTitle } from './knowledge-editor-title';
import { extractDocumentOutline, parseLiveMarkdownBlocks } from './knowledge-live-markdown';
import { KnowledgeIconAction } from './components/KnowledgeLibraryRows';
import { KnowledgeLibrarySidebar } from './components/KnowledgeLibrarySidebar';
import { KnowledgeTextMenu } from './components/KnowledgeTextMenu';
import { KnowledgeLiveCanvas } from './KnowledgeLiveCanvas';
import { useKnowledgeWorkspace } from './use-knowledge-workspace';

/**
 * Single-canvas live Markdown document studio:
 * - Eliminates the rigid three-mode (Edit / Preview / Split) split and form-bar segmentation.
 * - Opens directly into an Obsidian-inspired Live Preview paper column (68ch) with a quiet
 *   `</> Source` escape hatch, collapsible document drawer, quick header document switcher,
 *   floating selection toolbar, and a whisper-quiet right margin outline.
 */
export function KnowledgeLibrary() {
  const {
    t,
    running,
    setError,
    selectedPage,
    sourceWorkspace,
    selectedRow,
    editorTitle,
    editorBody,
    setEditorTitle,
    setEditorBody,
    editorSource,
    setUtilityPanel,
    editorElement,
    previewElement,
    selectedProvenance,
    selectedPageBody,
    openReviewItem,
    refreshGovernance,
    sendEditorToReview,
    useSelectedResultInDraft,
    currentSourceRefs,
    currentSourceSetId,
    openResult,
    createEditorNote,
    openKnowledgeAssistant,
    busy,
  } = useKnowledgeWorkspace();

  const [sourceMode, setSourceMode] = useState(false);
  const collectionKey = currentSourceSetId ?? 'vault';
  const defaultDrawerOpen = !currentSourceSetId || currentSourceRefs.length === 0;
  const [drawerPref, setDrawerPref] = useState<{ key: string; open: boolean }>({
    key: collectionKey,
    open: defaultDrawerOpen,
  });
  const sidebarOpen = drawerPref.key === collectionKey ? drawerPref.open : defaultDrawerOpen;
  const toggleSidebar = () => setDrawerPref({ key: collectionKey, open: !sidebarOpen });

  const docPaneRef = useRef<HTMLDivElement | null>(null);
  const [scrollState, setScrollState] = useState({ key: '', scrolled: false });
  const scrollKey = `${sourceMode ? 'source' : 'live'}:${editorSource}`;
  const scrolled = scrollState.key === scrollKey && scrollState.scrolled;
  const onScroll = (event: UIEvent<HTMLDivElement>) =>
    setScrollState({ key: scrollKey, scrolled: event.currentTarget.scrollTop > 4 });

  const citedSource = asRecord(selectedPage)?.sourceRef as SourceRefV2 | undefined;
  const citedRangeLabel = citedSource?.locator
    ? t('librarian.evidence.rawRange', {
        from: citedSource.locator.startLine,
        to: citedSource.locator.endLine,
      })
    : null;
  const path = editorSource || t('workspace.localDraft');

  const markdownParts = useMemo(() => splitMarkdownTitle(editorBody), [editorBody]);
  const heading = markdownParts.hasHeading ? markdownParts.title : editorBody.trim() ? editorTitle.trim() : '';
  const bodyAfterTitle = markdownParts.after;

  const parsedBody = useMemo(() => parseLiveMarkdownBlocks(bodyAfterTitle), [bodyAfterTitle]);
  const outlineItems = useMemo(() => extractDocumentOutline(heading, parsedBody), [heading, parsedBody]);

  const updateTitle = (nextTitle: string) => {
    setEditorTitle(nextTitle);
    setEditorBody(composeMarkdownTitle(markdownParts, { title: nextTitle }));
  };

  const updateBodyAfterTitle = (nextAfter: string) => {
    const effectiveTitle = markdownParts.hasHeading ? markdownParts.title : heading;
    setEditorBody(
      composeMarkdownTitle(markdownParts, {
        title: effectiveTitle,
        after: nextAfter,
      }),
    );
  };

  const updateFullMarkdown = (nextMarkdown: string) => {
    setEditorBody(nextMarkdown);
    const extracted = markdownTitle(nextMarkdown);
    if (extracted) setEditorTitle(extracted);
  };

  const docOptions = useMemo(
    () =>
      currentSourceRefs.map((ref) => {
        const lookup = ref.path || ref.id;
        return {
          value: lookup,
          label: ref.label || ref.path || ref.id,
          'data-testid': `knowledge-doc-option-${lookup}`,
        };
      }),
    [currentSourceRefs],
  );

  const activeDocOption = docOptions.find((opt) => opt.value === editorSource);
  const scrollToOutlineItem = (blockIndex: number | 'title') => {
    const pane = docPaneRef.current;
    if (!pane) return;
    const targetId = blockIndex === 'title' ? 'knowledge-outline-title' : `knowledge-outline-block-${blockIndex}`;
    const el = pane.querySelector<HTMLElement>(`#${CSS.escape(targetId)}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const revision =
    selectedRow && selectedRow.sourceRef ? (
      <KnowledgeCitationRevision
        key={JSON.stringify(selectedRow.sourceRef)}
        source={sourceRefFromSearchRow(selectedRow)!}
        workspaceId={sourceWorkspace?.id}
        onSaved={(id) => {
          void refreshGovernance()
            .then(() => openReviewItem({ kind: 'draft', id }))
            .catch((err) => setError(errorMessageFrom(err)));
        }}
      />
    ) : null;

  const showOutline =
    !sourceMode &&
    (outlineItems.length >= 2 || Boolean(selectedProvenance?.references.length));

  return (
    <div
      className={cn(
        'knowledge-library grid h-full min-h-0',
        sidebarOpen ? 'knowledge-library--with-rail' : 'knowledge-library--immersive',
      )}
      data-sidebar-open={sidebarOpen ? 'true' : 'false'}
      data-testid="knowledge-library"
    >
      {sidebarOpen ? <KnowledgeLibrarySidebar /> : null}

      <section className="flex min-h-0 min-w-0 flex-col" data-testid="knowledge-markdown-workspace">
        {/* Single calm contextual strip — no Edit/Preview/Split segmented bar */}
        <div
          className={cn(
            'flex h-11 shrink-0 items-center justify-between gap-3 border-b px-4 transition-colors duration-150 motion-reduce:transition-none md:px-6',
            scrolled ? 'border-[var(--color-border)]' : 'border-transparent',
          )}
          data-testid="knowledge-editor-toolbar"
        >
          <div className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-muted-foreground">
            <button
              type="button"
              onClick={toggleSidebar}
              aria-expanded={sidebarOpen}
              aria-label={sidebarOpen ? t('workspace.hideSidebar') : t('workspace.showSidebar')}
              data-testid="knowledge-sidebar-toggle"
              className={cn(
                'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-[var(--radius-sm)] px-2 text-xs transition-colors duration-150 motion-reduce:transition-none',
                sidebarOpen
                  ? 'bg-black/5 text-foreground dark:bg-white/10'
                  : 'text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/5',
              )}
            >
              {sidebarOpen ? (
                <PanelLeftClose className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <PanelLeftOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              )}
              <span className="hidden sm:inline">{t('workspace.documents')}</span>
              {!sidebarOpen && currentSourceRefs.length > 0 ? (
                <span className="rounded-full bg-black/[0.06] px-1.5 py-0.5 text-[10.5px] tabular-nums leading-none text-foreground/75 dark:bg-white/10">
                  {currentSourceRefs.length}
                </span>
              ) : null}
            </button>

            <span className="text-border" aria-hidden="true">/</span>

            {docOptions.length > 0 ? (
              <KnowledgeTextMenu
                value={activeDocOption ? activeDocOption.value : ''}
                options={docOptions}
                label={activeDocOption?.label || heading || path}
                onChange={(lookup) => {
                  const ref = currentSourceRefs.find((item) => (item.path || item.id) === lookup);
                  if (ref) {
                    void openResult({
                      title: ref.label || ref.id,
                      pagePath: lookup,
                      sourceRef: ref.sourceRef,
                    });
                  }
                }}
                data-testid="knowledge-doc-switcher"
                labelClassName="max-w-52 truncate"
                className="h-7 px-1.5 text-xs font-[450] text-foreground"
              />
            ) : null}

            <span
              className={cn(
                'min-w-0 truncate font-mono text-[11.5px] text-muted-foreground/85',
                docOptions.length > 0 && 'hidden lg:inline',
              )}
              title={
                selectedProvenance
                  ? `${path} · ${t('provenance.references', { count: selectedProvenance.references.length })}`
                  : path
              }
              data-testid="knowledge-editor-path"
            >
              {path}
            </span>
            <span className="text-muted-foreground/50" aria-hidden="true">·</span>
            <span className="shrink-0 tabular-nums text-muted-foreground/80">
              {editorBody.length} {t('workspace.characters')}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-0.5">
            {!sidebarOpen ? (
              <KnowledgeIconAction
                label={t('workspace.newNote')}
                icon={FilePlus2}
                onClick={createEditorNote}
                data-testid="knowledge-toolbar-new-note"
              />
            ) : null}
            <KnowledgeIconAction
              label={t('search.useInDraft')}
              icon={FileInput}
              onClick={useSelectedResultInDraft}
              disabled={!selectedRow || !selectedPageBody.trim()}
              data-testid="knowledge-use-result-draft"
            />
            <KnowledgeIconAction
              label={t('workspace.sourceTools')}
              icon={Layers}
              onClick={() => setUtilityPanel('sources')}
              data-testid="knowledge-source-tools"
            />

            <button
              type="button"
              aria-pressed={sourceMode}
              onClick={() => setSourceMode((prev) => !prev)}
              data-testid="knowledge-editor-source-toggle"
              className={cn(
                'ml-1 inline-flex h-7 items-center gap-1.5 rounded-[var(--radius-sm)] px-2 text-xs transition-colors duration-150 motion-reduce:transition-none',
                sourceMode
                  ? 'bg-black/5 font-[450] text-foreground dark:bg-white/10'
                  : 'text-muted-foreground hover:bg-black/5 hover:text-foreground dark:hover:bg-white/5',
              )}
            >
              <Code2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>{t('workspace.sourceModeShort')}</span>
            </button>

            <Button
              type="button"
              className="ml-2 h-8 rounded-[var(--radius-md)] px-3 text-xs font-[450] shadow-none"
              onClick={() => void sendEditorToReview()}
              disabled={busy || !editorBody.trim()}
              data-testid="knowledge-editor-save-draft"
            >
              {running === 'editorDraft' ? (
                <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin motion-reduce:animate-none" />
              ) : null}
              {t('workspace.submitReview')}
            </Button>
          </div>
        </div>

        {/* Single scrollable canvas + optional whisper-quiet right outline rail */}
        <div ref={docPaneRef} className="knowledge-doc-pane min-h-0 flex-1 overflow-y-auto" onScroll={onScroll}>
          <div className={cn('knowledge-studio-stage', showOutline && !sidebarOpen && 'knowledge-studio-stage--with-outline')}>
            <div className="knowledge-doc-column">
              <KnowledgeLiveCanvas
                t={t}
                documentKey={editorSource || '__draft__'}
                sourceMode={sourceMode}
                heading={heading}
                titlePlaceholder={t('workspace.untitled')}
                before={markdownParts.before}
                body={bodyAfterTitle}
                fullMarkdown={editorBody}
                citedRangeLabel={citedRangeLabel}
                onTitleChange={updateTitle}
                onBodyChange={updateBodyAfterTitle}
                onFullMarkdownChange={updateFullMarkdown}
                onAskSelection={(passage) => openKnowledgeAssistant(false, passage)}
                editorElementRef={editorElement}
                previewElementRef={previewElement}
              />
              {revision}
            </div>

            {showOutline && !sidebarOpen ? (
              <aside
                aria-label={t('workspace.outline')}
                data-testid="knowledge-doc-outline"
                className="knowledge-doc-outline hidden xl:flex"
              >
                <div className="text-[11px] font-[450] text-muted-foreground/75">{t('workspace.outline')}</div>
                <nav className="mt-2 flex flex-col gap-1">
                  {outlineItems.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => scrollToOutlineItem(item.blockIndex)}
                      className={cn(
                        'truncate rounded-[var(--radius-xs)] py-0.5 text-left text-xs transition-colors hover:text-foreground',
                        item.level === 1 && 'font-[450] text-foreground/85',
                        item.level === 2 && 'pl-2 text-muted-foreground',
                        item.level === 3 && 'pl-4 text-muted-foreground/80',
                      )}
                      title={item.text}
                    >
                      {item.text}
                    </button>
                  ))}
                </nav>
                {selectedProvenance && selectedProvenance.references.length > 0 ? (
                  <div className="mt-4 border-t border-[var(--color-border)] pt-2.5 text-[11px] text-muted-foreground">
                    {t('provenance.references', { count: selectedProvenance.references.length })}
                  </div>
                ) : null}
              </aside>
            ) : null}
          </div>
        </div>
      </section>
    </div>
  );
}
