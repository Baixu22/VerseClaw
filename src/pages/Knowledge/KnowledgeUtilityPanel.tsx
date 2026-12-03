import { Fragment } from 'react';
import { Loader2, Upload, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';
import { KnowledgeChip } from './components/KnowledgeChip';
import { DETAIL_PRIMARY_CLASS, KnowledgeDetailNotice } from './components/KnowledgeDetailLayout';
import { KnowledgePropertyList } from './components/KnowledgePropertyList';
import { SHEET_ROW_BUTTON_CLASS, SHEET_SECTION_CLASS, SHEET_SECTION_TITLE_CLASS } from './components/knowledge-sheet-styles';
import { getLookup, getTitle } from './knowledge-view-utils';
import { KnowledgeSourceSetStudio } from './KnowledgeSourceSetStudio';
import { KnowledgeMaterialStudio } from './KnowledgeMaterialStudio';
import { okfConceptTitle } from './knowledge-model';
import { useKnowledgeWorkspace } from './use-knowledge-workspace';

const SCROLL_CLASS = 'knowledge-scroll min-h-0 flex-1 overflow-y-auto';
const CHECKBOX_CLASS = 'h-3.5 w-3.5 shrink-0 accent-foreground';

/**
 * Right-hand utility sheet: vault status, OKF import and source tools. Sans header, sections
 * separated by one hairline each, nothing boxed, at most one default button per state.
 */
export function KnowledgeUtilityPanel() {
  const {
    t, status, running, currentSourceRefs, sourceSetTitle, setSourceSetTitle,
    semanticSourceSetEnabled, setSemanticSourceSetEnabled, utilityPanel, setUtilityPanel,
    selectSourceSet, workspaceSourceSets, selectedSourceSetBase, sourceSetReceipt,
    sourceSetConflict, moveSourceInCurrentSet, removeSourceFromCurrentSet,
    adoptConflictSourceSet, resubmitConflictSourceSet, okfPath, okfValidation, selectedOkfConceptIds,
    sourceCounts, warnings, okfConcepts, selectedOkfCount, okfCanImport, okfAllSelected,
    relatedRows, toggleOkfConcept, toggleAllOkfConcepts, importOkfBundle, clearCurrentSourceSet,
    saveCurrentSourceSet, createStudioArtifact, openResult, busy, sourceWorkspace, inboxItems, drafts, delegations,
    refreshGovernance, openReviewItem,
  } = useKnowledgeWorkspace();
  const typeDistribution = Object.entries(okfValidation?.typeDistribution ?? {});

  return (
    <Sheet open={utilityPanel !== null} onOpenChange={(open) => { if (!open) setUtilityPanel(null); }}>
      <SheetContent side="right" className="bottom-0 top-10 flex h-auto w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-lg" data-testid="knowledge-utility-sheet">
        <div className="flex shrink-0 items-start justify-between gap-3 px-5 pb-4 pt-5">
          <div className="min-w-0">
            <SheetTitle className="text-[17px] font-normal leading-6">
              {utilityPanel === 'status' ? t('utility.status.title') : utilityPanel === 'okf' ? t('utility.okf.title') : t('utility.sources.title')}
            </SheetTitle>
            <SheetDescription className="mt-1 text-xs leading-5">
              {utilityPanel === 'status' ? t('utility.status.description') : utilityPanel === 'okf' ? t('utility.okf.description') : t('utility.sources.description')}
            </SheetDescription>
          </div>
          <SheetClose asChild>
            <Button type="button" variant="ghost" size="icon" className="-mr-1.5 -mt-1 h-8 w-8 shrink-0 text-muted-foreground hover:text-foreground" aria-label={t('utility.close')}>
              <X className="h-4 w-4" />
            </Button>
          </SheetClose>
        </div>

        {utilityPanel === 'status' ? (
          <div className={SCROLL_CLASS}>
            <section className={SHEET_SECTION_CLASS} data-testid="knowledge-status-panel">
              <KnowledgePropertyList
                items={[
                  { key: 'vault', label: t('status.vault'), value: <span className="font-mono text-xs" title={status?.vaultPath || undefined}>{status?.vaultPath || '-'}</span> },
                  { key: 'mode', label: t('status.mode'), value: status?.vaultMode || '-' },
                  { key: 'render', label: t('status.render'), value: status?.renderMode || '-' },
                  {
                    key: 'obsidian',
                    label: t('status.obsidian'),
                    value: <span className={status?.obsidianCli?.available ? 'text-foreground' : 'text-muted-foreground'}>{status?.obsidianCli?.available ? t('status.available') : t('status.unavailable')}</span>,
                  },
                  { key: 'native', label: t('status.nativeSources'), value: <span className="tabular-nums">{sourceCounts.native ?? 0}</span> },
                ]}
              />
              {warnings.length > 0 ? (
                <div className="grid gap-1.5">
                  {warnings.map((warning, index) => (
                    <KnowledgeDetailNotice key={`${warning.code ?? 'warning'}:${index}`} tone="warning">{warning.message}</KnowledgeDetailNotice>
                  ))}
                </div>
              ) : null}
            </section>
          </div>
        ) : null}

        {utilityPanel === 'okf' ? (
          okfValidation ? (
            <div className="flex min-h-0 flex-1 flex-col" data-testid="knowledge-okf-panel">
              <div className={SCROLL_CLASS}>
                <section className={SHEET_SECTION_CLASS}>
                  <div className="flex items-center justify-between gap-3">
                    <KnowledgeChip tone={okfValidation.success ? 'neutral' : 'error'} className="text-meta text-foreground/85">
                      {okfValidation.okfVersion ? `OKF ${okfValidation.okfVersion}` : t('okf.badge')}
                    </KnowledgeChip>
                    <span className="shrink-0 text-xs text-muted-foreground">{t('okf.selectedConcepts', { count: selectedOkfCount })}</span>
                  </div>
                  <KnowledgePropertyList
                    items={[
                      { key: 'bundle', label: t('okf.bundlePath'), value: <span className="font-mono text-xs" title={okfPath || undefined}>{okfPath}</span> },
                      { key: 'concepts', label: t('okf.concepts'), value: <span className="tabular-nums">{okfValidation.summary.conceptFiles}</span> },
                      { key: 'valid', label: t('okf.validConcepts'), value: <span className="tabular-nums">{okfValidation.summary.validConcepts}</span> },
                      { key: 'reserved', label: t('okf.reservedFiles'), value: <span className="tabular-nums">{okfValidation.summary.reservedFiles}</span> },
                      { key: 'warnings', label: t('okf.warnings'), value: <span className="tabular-nums">{okfValidation.summary.warnings}</span> },
                      ...(typeDistribution.length > 0 ? [{
                        key: 'types',
                        label: t('okf.typeDistribution'),
                        'data-testid': 'knowledge-okf-type-distribution',
                        value: (
                          <>
                            {typeDistribution.map(([type, count], index) => (
                              <Fragment key={type}>{index > 0 ? ' · ' : null}<span>{type}: {count}</span></Fragment>
                            ))}
                          </>
                        ),
                      }] : []),
                    ]}
                  />
                </section>
                {okfValidation.errors.length > 0 || okfValidation.warnings.length > 0 ? (
                  <section className={SHEET_SECTION_CLASS}>
                    {okfValidation.errors.length > 0 ? (
                      <div className="grid gap-1.5" data-testid="knowledge-okf-errors">
                        <h3 className={SHEET_SECTION_TITLE_CLASS}>{t('okf.errors')}</h3>
                        {okfValidation.errors.slice(0, 6).map((issue, index) => (
                          <KnowledgeDetailNotice key={`${issue.code}:${issue.conceptId ?? issue.filePath ?? index}`} tone="error">{issue.message}</KnowledgeDetailNotice>
                        ))}
                      </div>
                    ) : null}
                    {okfValidation.warnings.length > 0 ? (
                      <div className="grid gap-1.5" data-testid="knowledge-okf-warnings">
                        <h3 className={SHEET_SECTION_TITLE_CLASS}>{t('okf.warnings')}</h3>
                        {okfValidation.warnings.slice(0, 6).map((issue, index) => (
                          <KnowledgeDetailNotice key={`${issue.code}:${issue.conceptId ?? issue.filePath ?? index}`} tone="warning">{issue.message}</KnowledgeDetailNotice>
                        ))}
                      </div>
                    ) : null}
                  </section>
                ) : null}
                {okfConcepts.length > 0 ? (
                  <section className={SHEET_SECTION_CLASS}>
                    <label className="flex w-fit cursor-pointer items-center gap-2.5 text-meta text-foreground/85">
                      <input type="checkbox" className={CHECKBOX_CLASS} checked={okfAllSelected} onChange={toggleAllOkfConcepts} data-testid="knowledge-okf-select-all" />
                      {t('okf.selectAll')}
                    </label>
                    <ul className="divide-y divide-[var(--color-border)]">
                      {okfConcepts.map((concept) => (
                        <li key={concept.conceptId}>
                          <label className="flex min-w-0 cursor-pointer items-start gap-2.5 py-2.5" data-testid="knowledge-okf-concept">
                            <input type="checkbox" className={cn(CHECKBOX_CLASS, 'mt-[3px]')} checked={selectedOkfConceptIds.has(concept.conceptId)} onChange={() => toggleOkfConcept(concept.conceptId)} />
                            <span className="min-w-0 flex-1">
                              <span className="flex min-w-0 items-baseline justify-between gap-3">
                                <span className="min-w-0 truncate text-meta font-[450] text-foreground">{okfConceptTitle(concept)}</span>
                                <span className="shrink-0 text-xs text-muted-foreground">{concept.frontmatter.type}</span>
                              </span>
                              <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                                <span className="font-mono">{concept.conceptId}</span>
                                {concept.frontmatter.resource ? <span> · {concept.frontmatter.resource}</span> : null}
                              </span>
                              {concept.bodyPreview ? <span className="mt-0.5 line-clamp-2 block text-xs leading-5 text-muted-foreground">{concept.bodyPreview}</span> : null}
                              {concept.warnings.length > 0 ? <span className="mt-0.5 block text-xs text-yellow-700 dark:text-yellow-400">{concept.warnings[0].message}</span> : null}
                            </span>
                          </label>
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null}
              </div>
              <div className="flex shrink-0 justify-end border-t border-[var(--color-border)] px-5 py-3">
                <Button type="button" className={cn(DETAIL_PRIMARY_CLASS, 'gap-1.5')} onClick={() => void importOkfBundle()} disabled={busy || !okfCanImport} data-testid="knowledge-okf-import">
                  {running === 'importOkf' ? <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" /> : <Upload className="h-3.5 w-3.5" />}
                  {t('actions.importOkf')}{selectedOkfCount > 0 ? ` (${selectedOkfCount})` : ''}
                </Button>
              </div>
            </div>
          ) : (
            <div className={SCROLL_CLASS}>
              <section className={SHEET_SECTION_CLASS}>
                <p className="text-meta text-muted-foreground">{t('utility.okf.empty')}</p>
              </section>
            </div>
          )
        ) : null}

        {utilityPanel === 'sources' ? (
          <div className={SCROLL_CLASS}>
            <KnowledgeSourceSetStudio
              sourceSetTitle={sourceSetTitle}
              onSourceSetTitleChange={setSourceSetTitle}
              currentSourceRefs={currentSourceRefs}
              sourceSets={workspaceSourceSets}
              selectedSourceSet={selectedSourceSetBase}
              onSelectSourceSet={selectSourceSet}
              onMoveSourceRef={moveSourceInCurrentSet}
              onRemoveSourceRef={removeSourceFromCurrentSet}
              onClearCurrentSourceSet={clearCurrentSourceSet}
              onSaveCurrentSourceSet={() => void saveCurrentSourceSet()}
              lastReceipt={sourceSetReceipt}
              saveConflict={sourceSetConflict}
              onAdoptConflictSourceSet={adoptConflictSourceSet}
              onResubmitConflictSourceSet={resubmitConflictSourceSet}
              semanticEnabled={semanticSourceSetEnabled}
              onSemanticEnabledChange={setSemanticSourceSetEnabled}
              busy={busy}
              running={running}
              onCreateArtifact={(artifactType, label) => void createStudioArtifact(artifactType, label)}
            />
            {sourceWorkspace?.id && (
              <KnowledgeMaterialStudio
                key={sourceWorkspace.id}
                workspaceId={sourceWorkspace.id}
                captures={inboxItems}
                drafts={drafts}
                delegations={delegations}
                onSaved={refreshGovernance}
                onOpen={(kind, id) => {
                  setUtilityPanel(null);
                  openReviewItem({ kind, id, draftId: kind === 'draft' ? id : undefined });
                }}
              />
            )}
            {relatedRows.length > 0 ? (
              <section className={SHEET_SECTION_CLASS}>
                <h3 className={SHEET_SECTION_TITLE_CLASS}>{t('librarian.related')}</h3>
                <ul className="-mx-2 grid">
                  {relatedRows.map((row, index) => (
                    <li key={`${getLookup(row) || index}:related`}>
                      <button type="button" className={cn(SHEET_ROW_BUTTON_CLASS, 'block py-1.5')} onClick={() => { void openResult(row); setUtilityPanel(null); }} data-testid="knowledge-related-row">
                        <span className="block truncate text-meta text-foreground/85">{getTitle(row)}</span>
                        <span className="block truncate font-mono text-2xs text-muted-foreground">{getLookup(row)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
