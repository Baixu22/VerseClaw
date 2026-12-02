import { useState } from 'react';
import { useWorkspacesStore } from '@/stores/workspaces';
import './knowledge.css';
import { KnowledgeBotLauncher } from '@/components/knowledge-bot/KnowledgeBotLauncher';
import { KnowledgeBotWindow } from '@/components/knowledge-bot/KnowledgeBotWindow';
import { AlertTriangle } from 'lucide-react';
import { TooltipProvider } from '@/components/ui/tooltip';
import { hostApi } from '@/lib/host-api';
import { KnowledgeReviewQueue } from './KnowledgeReviewQueue';
import { KnowledgeHubCatalog } from './KnowledgeHubCatalog';
import { WorkbenchHeader } from './components/WorkbenchHeader';
import { KnowledgeWorkspaceContext, useKnowledgeWorkspaceController } from './use-knowledge-workspace';
import { KnowledgeLibrary } from './KnowledgeLibrary';
import { KnowledgeInboxDetail } from './KnowledgeInboxDetail';
import { KnowledgeDraftForm } from './KnowledgeDraftForm';
import { KnowledgeReviewDetail } from './KnowledgeReviewDetail';
import { KnowledgeRuntimeLessons } from './KnowledgeRuntimeLessons';
import { KnowledgeGovernance } from './KnowledgeGovernance';
import { KnowledgeUtilityPanel } from './KnowledgeUtilityPanel';
import { KnowledgeStewardConfigDialog } from './KnowledgeStewardConfigDialog';
import { KnowledgeLifecycleSheet } from './KnowledgeLifecycleSheet';
import type { WorkbenchBreadcrumb } from './components/WorkbenchHeader';
import type { WorkbenchTab } from './constants';

export function Knowledge() {
  const workspaceId = useWorkspacesStore(state => state.activeWorkspaceId);
  return <KnowledgeWorkspace key={workspaceId ?? ''} />;
}

/** Knowledge workbench shell: header, error banner, view switch, bot and overlay mounts. */
function KnowledgeWorkspace() {
  const controller = useKnowledgeWorkspaceController();
  const {
    t, loading, running, error, query, setQuery, sourceWorkspace, availableWorkspaces, sourceSets,
    libraryView, setLibraryView, hubViewMode, setHubViewMode, workbenchTab, setWorkbenchTab,
    setUtilityPanel,
    assistantOpen, assistantActivity, setAssistantActivity, assistantPresent, assistantContext,
    capturePassage, openKnowledgeAssistant, askBotForSourceSet, closeAssistant, afterAssistantClose,
    warnings, ready, statusLabel, reviewQueueItems, refreshStatus,
    refreshGovernance, runAction, pickAndIngest, validateOkfBundle, searchWiki,
    createCatalogSourceSet, deleteCatalogSourceSet, setCatalogSourceSetWorkspace, openResult,
    createEditorNote, openCatalogSourceSet, openVaultWorkspace, busy, vaultItemCount,
    vaultUpdatedAt, showCatalogHeaderSearch, activeCollectionTitle, selectedInboxItem, selectedDraft,
    selectedProposal, draftTitle,
  } = controller;
  const [lifecycleOpen, setLifecycleOpen] = useState(false);
  // Deferred so a menu that triggers it has closed and returned focus before the sheet takes it.
  const openLifecycle = () => { window.setTimeout(() => setLifecycleOpen(true), 0); };
  const reviewCrumb = (current: string): WorkbenchBreadcrumb => ({
    rootLabel: t('tabs.reviewQueue'), onRoot: () => setWorkbenchTab('review-queue'), rootTestId: 'knowledge-review-back', current,
  });
  const libraryCrumb = (current: string): WorkbenchBreadcrumb => ({
    rootLabel: t('tabs.library'), onRoot: () => { setLibraryView('catalog'); setWorkbenchTab('library'); }, rootTestId: 'knowledge-back-to-catalog', current,
  });
  const breadcrumbs: Partial<Record<WorkbenchTab, () => WorkbenchBreadcrumb>> = {
    inbox: () => reviewCrumb(selectedInboxItem?.title ?? t('inbox.noSelection')),
    review: () => reviewCrumb(selectedDraft?.title ?? (selectedProposal ? selectedProposal.reason || selectedProposal.id : t('review.emptyTitle'))),
    drafts: () => reviewCrumb(draftTitle.trim() || t('draft.newDraft')),
    governance: () => libraryCrumb(t('tabs.governance')),
    runtime: () => libraryCrumb(t('tabs.runtime')),
  };
  const breadcrumb = breadcrumbs[workbenchTab]?.() ?? null;

  return (
    <KnowledgeWorkspaceContext.Provider value={controller}>
      <div
        data-testid="knowledge-page" data-workspace={sourceWorkspace?.id ?? ''}
        className="-m-5 flex h-[calc(100%+2.5rem)] min-h-0 flex-col overflow-hidden bg-surface-sidebar"
      >
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-tl-[var(--radius-2xl)] bg-material-canvas shadow-[var(--shadow-hairline)]">
        <h1 className="sr-only">{t('title')}</h1>
        <TooltipProvider delayDuration={250}>
        <WorkbenchHeader
          workbenchTab={workbenchTab}
          setWorkbenchTab={setWorkbenchTab}
          onLibraryTabClick={() => {
            if (workbenchTab === 'library') {
              setLibraryView('catalog');
            } else {
              setWorkbenchTab('library');
            }
          }}
          activeCollectionTitle={activeCollectionTitle}
          onBackToCatalog={() => setLibraryView('catalog')}
          breadcrumb={breadcrumb}
          onOpenLifecycle={() => { setWorkbenchTab('review'); openLifecycle(); }}
          showHeaderSearch={showCatalogHeaderSearch}
          searchQuery={query}
          onSearchQueryChange={setQuery}
          onSearchSubmit={() => { void searchWiki(); }}
          searching={running === 'search'}
          onCreateNote={createEditorNote}
          onOpenSourceTools={() => setUtilityPanel('sources')}
          reviewQueueItems={reviewQueueItems}
          ready={ready}
          statusLabel={statusLabel}
          warnings={warnings}
          setUtilityPanel={setUtilityPanel}
          busy={busy}
          initializing={running === 'init'}
          refreshing={loading}
          validatingOkf={running === 'validateOkf'}
          onInitialize={() => { void runAction('init', () => hostApi.knowledge.init()); }}
          onPickAndIngest={(mode) => { void pickAndIngest(mode); }}
          onValidateOkf={() => { void validateOkfBundle(); }}
          onOpenVault={() => { void runAction('openVault', () => hostApi.knowledge.openVault()); }}
          onRefreshStatus={() => { void refreshStatus(); void refreshGovernance(); }}
          onConfigure={() => { void runAction('configure', () => hostApi.knowledge.configure()); }}
        />

        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {error && (
            <div role="alert" data-testid="knowledge-error" className="flex items-center gap-2 border-b border-red-500/20 bg-red-500/5 px-5 py-2 text-meta text-red-700 dark:text-red-400">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              {error}
            </div>
          )}

          <div
            key={workbenchTab === 'library' ? `${workbenchTab}:${libraryView}` : workbenchTab}
            className="knowledge-enter min-h-0 flex-1 bg-material-canvas"
          >
              {workbenchTab === 'review-queue' && <KnowledgeReviewQueue />}
              {workbenchTab === 'library' && libraryView === 'catalog' && (
                <KnowledgeHubCatalog
                  ready={ready}
                  busy={busy}
                  searchQuery={query}
                  sourceSets={sourceSets}
                  workspaces={availableWorkspaces}
                  activeWorkspaceId={sourceWorkspace?.id ?? null}
                  vaultItemCount={vaultItemCount}
                  vaultUpdatedAt={vaultUpdatedAt}
                  viewMode={hubViewMode}
                  onViewModeChange={setHubViewMode}
                  onCreate={createCatalogSourceSet}
                  onDelete={deleteCatalogSourceSet}
                  onSetWorkspace={setCatalogSourceSetWorkspace}
                  onOpen={openCatalogSourceSet}
                  onOpenVaultWorkspace={openVaultWorkspace}
                  onAskBot={askBotForSourceSet}
                  onAskVaultBot={() => openKnowledgeAssistant(false)}
                  onClearSearch={() => setQuery('')}
                />
              )}
              {workbenchTab === 'library' && libraryView === 'workspace' && <KnowledgeLibrary />}
              {workbenchTab === 'inbox' && <KnowledgeInboxDetail />}
              {workbenchTab === 'drafts' && <KnowledgeDraftForm />}
              {workbenchTab === 'review' && <KnowledgeReviewDetail onOpenLifecycle={openLifecycle} />}
              {workbenchTab === 'runtime' && <KnowledgeRuntimeLessons />}
              {workbenchTab === 'governance' && <KnowledgeGovernance onOpenLifecycle={openLifecycle} />}
            </div>
        </div>

        <KnowledgeBotLauncher hidden={assistantPresent} activity={assistantActivity} onCaptureSelection={capturePassage} onOpen={() => openKnowledgeAssistant()} />
        {assistantContext && <KnowledgeBotWindow open={assistantOpen} context={assistantContext} onActivityChange={setAssistantActivity}
          onClose={closeAssistant}
          onAfterClose={afterAssistantClose}
          onOpenCitation={(citation) => { closeAssistant(); void openResult({ title: citation.title, pagePath: citation.lookup, sourceRef: citation.sourceRef }); }} />}

        <KnowledgeUtilityPanel />

        <KnowledgeLifecycleSheet open={lifecycleOpen} onOpenChange={setLifecycleOpen} />

        {/* Area 5 §3.5 — Configure Steward modal: variant list + active selection */}
        <KnowledgeStewardConfigDialog />
        </TooltipProvider>
        </div>
      </div>
    </KnowledgeWorkspaceContext.Provider>
  );
}

export default Knowledge;
