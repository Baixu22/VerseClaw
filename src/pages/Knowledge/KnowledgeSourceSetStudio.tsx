import { useMemo } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  FileText,
  Loader2,
  RefreshCw,
  Save,
  Sparkles,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type {
  KnowledgeArtifactType,
  KnowledgeSourceSet,
  KnowledgeSourceSetConflict,
  KnowledgeSourceSetSaveReceipt,
  KnowledgeSourceRef,
} from '@/lib/host-api';
import { cn } from '@/lib/utils';

const QUIET_BUTTON_CLASS = 'h-9 rounded-lg border border-border/60 bg-transparent px-3 text-meta font-medium text-foreground/80 shadow-none transition-colors hover:bg-black/5 hover:text-foreground dark:border-white/10 dark:hover:bg-white/5';

const STUDIO_ARTIFACTS: Array<{ type: KnowledgeArtifactType; labelKey: string }> = [
  { type: 'summary', labelKey: 'studio.summary' },
  { type: 'faq', labelKey: 'studio.faq' },
  { type: 'decision-memo', labelKey: 'studio.decisionMemo' },
  { type: 'troubleshooting-recipe', labelKey: 'studio.troubleshootingRecipe' },
];

export type KnowledgeSourceSetStudioProps = {
  sourceSetTitle: string;
  onSourceSetTitleChange: (value: string) => void;
  currentSourceRefs: KnowledgeSourceRef[];
  sourceSets: KnowledgeSourceSet[];
  selectedSourceSet?: KnowledgeSourceSet | null;
  onSelectSourceSet: (sourceSet: KnowledgeSourceSet) => void;
  onMoveSourceRef?: (index: number, direction: -1 | 1) => void;
  onRemoveSourceRef?: (id: string) => void;
  onClearCurrentSourceSet: () => void;
  onSaveCurrentSourceSet: () => void;
  lastReceipt?: KnowledgeSourceSetSaveReceipt | null;
  saveConflict?: KnowledgeSourceSetConflict | null;
  onAdoptConflictSourceSet?: () => void;
  onResubmitConflictSourceSet?: () => void;
  semanticEnabled: boolean;
  onSemanticEnabledChange: (enabled: boolean) => void;
  busy: boolean;
  running: string | null;
  onCreateArtifact: (artifactType: KnowledgeArtifactType, label: string) => void;
};

export function KnowledgeSourceSetStudio({
  sourceSetTitle,
  onSourceSetTitleChange,
  currentSourceRefs,
  sourceSets,
  selectedSourceSet = null,
  onSelectSourceSet,
  onMoveSourceRef,
  onRemoveSourceRef,
  onClearCurrentSourceSet,
  onSaveCurrentSourceSet,
  lastReceipt = null,
  saveConflict = null,
  onAdoptConflictSourceSet,
  onResubmitConflictSourceSet,
  semanticEnabled,
  onSemanticEnabledChange,
  busy,
  running,
  onCreateArtifact,
}: KnowledgeSourceSetStudioProps) {
  const { t } = useTranslation('knowledge');

  const pendingPreview = useMemo(() => {
    if (!selectedSourceSet) return null;
    const baseIds = selectedSourceSet.sourceRefs.map((ref) => ref.id);
    const nextIds = currentSourceRefs.map((ref) => ref.id);
    const baseSet = new Set(baseIds);
    const nextSet = new Set(nextIds);
    const addedCount = nextIds.filter((id) => !baseSet.has(id)).length;
    const removedCount = baseIds.filter((id) => !nextSet.has(id)).length;
    const sharedBase = baseIds.filter((id) => nextSet.has(id));
    const sharedNext = nextIds.filter((id) => baseSet.has(id));
    const reordered = sharedBase.length > 1
      && sharedBase.length === sharedNext.length
      && sharedBase.some((id, index) => sharedNext[index] !== id);
    const normalizedTitle = sourceSetTitle.trim() || t('sourceSet.defaultTitle');
    const titleChanged = normalizedTitle !== selectedSourceSet.title;
    if (addedCount === 0 && removedCount === 0 && !reordered && !titleChanged) return null;
    return { addedCount, removedCount, reordered, titleChanged };
  }, [currentSourceRefs, selectedSourceSet, sourceSetTitle, t]);

  const receiptLabel = lastReceipt
    ? lastReceipt.status === 'replayed'
      ? t('sourceSet.receiptReplayed', { revision: lastReceipt.revision })
      : lastReceipt.status === 'updated'
        ? t('sourceSet.receiptUpdated', { revision: lastReceipt.revision })
        : t('sourceSet.receiptCreated', { revision: lastReceipt.revision })
    : null;

  return (
    <>
      <section className="space-y-3" data-testid="knowledge-source-set-panel">
        <div className="flex items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-semibold">{t('sourceSet.title')}</h3>
              {selectedSourceSet?.revision ? (
                <span className="rounded bg-black/5 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground dark:bg-white/10" data-testid="knowledge-source-set-revision">
                  {t('sourceSet.revisionLabel', { revision: selectedSourceSet.revision })}
                </span>
              ) : null}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{t('sourceSet.count', { count: currentSourceRefs.length })}</p>
          </div>
          <Button type="button" variant="ghost" className="h-8 rounded-md px-2 text-xs" onClick={onClearCurrentSourceSet} disabled={currentSourceRefs.length === 0} data-testid="knowledge-source-set-clear">
            {t('sourceSet.clear')}
          </Button>
        </div>
        <Input value={sourceSetTitle} onChange={(event) => onSourceSetTitleChange(event.target.value)} placeholder={t('sourceSet.titlePlaceholder')} className="h-9 bg-surface-input text-sm shadow-none" data-testid="knowledge-source-set-title" />
        {currentSourceRefs.length === 0 ? (
          <p className="rounded-lg border border-dashed border-black/10 p-3 text-xs leading-5 text-muted-foreground dark:border-white/10">{t('sourceSet.empty')}</p>
        ) : (
          <div className="space-y-1.5">
            {currentSourceRefs.map((ref, index) => (
              <div key={ref.id} className="flex items-center justify-between gap-2 rounded-md bg-black/5 px-2.5 py-2 text-xs dark:bg-white/10" data-testid="knowledge-source-set-ref">
                <div className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{ref.label || ref.id}</span>
                  <span className="block truncate font-mono text-[10px] text-muted-foreground">{ref.path || ref.id}</span>
                </div>
                {(onMoveSourceRef || onRemoveSourceRef) ? (
                  <div className="flex shrink-0 items-center gap-0.5">
                    {onMoveSourceRef ? (
                      <>
                        <button
                          type="button"
                          className="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-black/10 hover:text-foreground disabled:opacity-35 dark:hover:bg-white/10"
                          onClick={() => onMoveSourceRef(index, -1)}
                          disabled={busy || index === 0}
                          title={t('sourceSet.moveUp')}
                          aria-label={t('sourceSet.moveUp')}
                          data-testid="knowledge-source-set-move-up"
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          className="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-black/10 hover:text-foreground disabled:opacity-35 dark:hover:bg-white/10"
                          onClick={() => onMoveSourceRef(index, 1)}
                          disabled={busy || index === currentSourceRefs.length - 1}
                          title={t('sourceSet.moveDown')}
                          aria-label={t('sourceSet.moveDown')}
                          data-testid="knowledge-source-set-move-down"
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                      </>
                    ) : null}
                    {onRemoveSourceRef ? (
                      <button
                        type="button"
                        className="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-black/10 hover:text-foreground disabled:opacity-35 dark:hover:bg-white/10"
                        onClick={() => onRemoveSourceRef(ref.id)}
                        disabled={busy}
                        title={t('sourceSet.removeRef')}
                        aria-label={t('sourceSet.removeRef')}
                        data-testid="knowledge-source-set-remove"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
        )}
        {pendingPreview ? (
          <div className="rounded-md border border-border/60 bg-black/[0.02] px-2.5 py-2 text-[11px] dark:border-white/10 dark:bg-white/[0.03]" data-testid="knowledge-source-set-preview">
            <span className="block font-medium text-foreground/85">{t('sourceSet.previewHeading')}</span>
            <div className="mt-1 flex flex-wrap gap-2 text-muted-foreground">
              {pendingPreview.addedCount > 0 ? <span className="text-emerald-700 dark:text-emerald-400">{t('sourceSet.previewAdded', { count: pendingPreview.addedCount })}</span> : null}
              {pendingPreview.removedCount > 0 ? <span className="text-amber-700 dark:text-amber-400">{t('sourceSet.previewRemoved', { count: pendingPreview.removedCount })}</span> : null}
              {pendingPreview.reordered ? <span>{t('sourceSet.previewReordered')}</span> : null}
              {pendingPreview.titleChanged ? <span>{t('sourceSet.previewTitleChanged')}</span> : null}
            </div>
          </div>
        ) : null}
        <Button type="button" variant="outline" className={cn(QUIET_BUTTON_CLASS, 'w-full')} onClick={onSaveCurrentSourceSet} disabled={busy || currentSourceRefs.length === 0} data-testid="knowledge-source-set-save">
          {running === 'sourceSetSave' ? <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin motion-reduce:animate-none" /> : <Save className="mr-2 h-3.5 w-3.5" />}
          {t('sourceSet.save')}
        </Button>
        {lastReceipt && receiptLabel ? (
          <div className="flex items-start gap-2 rounded-md border border-emerald-700/25 bg-emerald-700/5 px-2.5 py-2 text-[11px] dark:border-emerald-400/25 dark:bg-emerald-400/10" data-testid="knowledge-source-set-receipt">
            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700 dark:text-emerald-400" />
            <div className="min-w-0 flex-1 space-y-0.5">
              <span className="block font-medium text-emerald-700 dark:text-emerald-400">{receiptLabel}</span>
              <span className="block truncate font-mono text-[10px] text-muted-foreground">
                {t('sourceSet.receiptDigest', { digest: lastReceipt.contentDigest.replace(/^sha256:/u, '').slice(0, 12) })}
              </span>
            </div>
          </div>
        ) : null}
        {saveConflict ? (
          <div className="space-y-2 rounded-md border border-amber-700/35 bg-amber-700/5 p-2.5 text-xs dark:border-amber-400/35 dark:bg-amber-400/10" data-testid="knowledge-source-set-conflict">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700 dark:text-amber-400" />
              <span className="font-medium text-amber-700 dark:text-amber-400">
                {saveConflict.kind === 'revision_conflict'
                  ? t('sourceSet.conflictRevisionTitle', {
                      expected: saveConflict.expectedRevision ?? '?',
                      current: saveConflict.currentRevision ?? '?',
                    })
                  : t('sourceSet.conflictIdempotencyTitle')}
              </span>
            </div>
            {saveConflict.diff ? (
              <div className="space-y-1 text-[11px] text-foreground/85" data-testid="knowledge-source-set-conflict-diff">
                {saveConflict.diff.added.length > 0 ? (
                  <p>{t('sourceSet.conflictAdded', { items: saveConflict.diff.added.map((ref) => ref.label || ref.id).join(', ') })}</p>
                ) : null}
                {saveConflict.diff.removed.length > 0 ? (
                  <p>{t('sourceSet.conflictRemoved', { items: saveConflict.diff.removed.map((ref) => ref.label || ref.id).join(', ') })}</p>
                ) : null}
                {saveConflict.diff.titleChanged ? (
                  <p>{t('sourceSet.conflictTitleChanged', {
                    previous: saveConflict.diff.previousTitle ?? '',
                    next: saveConflict.diff.nextTitle,
                  })}</p>
                ) : null}
                {saveConflict.diff.reordered ? (
                  <p>{t('sourceSet.conflictReordered', {
                    previous: saveConflict.diff.previousOrder.join(' → '),
                    next: saveConflict.diff.nextOrder.join(' → '),
                  })}</p>
                ) : null}
              </div>
            ) : null}
            {saveConflict.kind === 'revision_conflict' && saveConflict.currentRevision ? (
              <div className="flex flex-wrap gap-1.5">
                {onAdoptConflictSourceSet ? (
                  <Button type="button" variant="outline" className="h-7 rounded-md px-2 text-[11px] shadow-none" onClick={onAdoptConflictSourceSet} disabled={busy} data-testid="knowledge-source-set-conflict-adopt">
                    {t('sourceSet.conflictAdopt', { current: saveConflict.currentRevision })}
                  </Button>
                ) : null}
                {onResubmitConflictSourceSet ? (
                  <Button type="button" variant="outline" className="h-7 rounded-md px-2 text-[11px] shadow-none" onClick={onResubmitConflictSourceSet} disabled={busy} data-testid="knowledge-source-set-conflict-resubmit">
                    <RefreshCw className="mr-1 h-3 w-3" />
                    {t('sourceSet.conflictResubmit', { current: saveConflict.currentRevision })}
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
        <div className="flex items-center justify-between gap-3">
          <button type="button" className="inline-flex items-center gap-2 rounded-md px-2 py-1 text-xs font-medium transition-colors hover:bg-black/5 dark:hover:bg-white/5" onClick={() => onSemanticEnabledChange(!semanticEnabled)} aria-pressed={semanticEnabled} data-testid="knowledge-source-set-semantic-toggle">
            <span className={cn('flex h-4 w-7 items-center rounded-full border transition-colors', semanticEnabled ? 'border-primary/40 bg-primary/20' : 'border-border/60 bg-black/5 dark:bg-white/10')}>
              <span className={cn('ml-0.5 h-3 w-3 rounded-full bg-background shadow-sm transition-transform', semanticEnabled && 'translate-x-3')} />
            </span>
            {t('sourceSet.semanticToggle')}
          </button>
        </div>
        <p className="text-[11px] leading-4 text-muted-foreground">{t('sourceSet.answerBoundary')}</p>
      </section>

      {sourceSets.length > 0 ? (
        <section className="space-y-2 border-t border-border/60 pt-4">
          <h3 className="text-sm font-semibold">{t('sourceSet.savedSets')}</h3>
          <div className="grid gap-1.5">
            {sourceSets.map((sourceSet) => (
              <button key={sourceSet.id} type="button" className="flex w-full items-center justify-between gap-3 rounded-md border border-border/60 px-3 py-2 text-left text-xs transition-colors hover:bg-black/5 dark:hover:bg-white/5" onClick={() => onSelectSourceSet(sourceSet)} data-testid="knowledge-source-set-saved">
                <span className="min-w-0 flex-1 truncate font-medium">{sourceSet.title}</span>
                <span className="flex shrink-0 items-center gap-1.5 tabular-nums text-muted-foreground">
                  {sourceSet.revision ? <span className="font-mono text-[10px]">{t('sourceSet.revisionLabel', { revision: sourceSet.revision })}</span> : null}
                  <span>{sourceSet.sourceRefs.length}</span>
                </span>
              </button>
            ))}
          </div>
        </section>
      ) : null}

      <section className="space-y-3 border-t border-border/60 pt-4" data-testid="knowledge-studio-actions">
        <div className="flex items-center gap-2"><Sparkles className="h-4 w-4 text-muted-foreground" /><h3 className="text-sm font-semibold">{t('studio.title')}</h3></div>
        <div className="grid grid-cols-2 gap-2">
          {STUDIO_ARTIFACTS.map((artifact) => {
            const label = t(artifact.labelKey);
            return (
              <Button key={artifact.type} type="button" variant="outline" className="h-9 rounded-md px-2 text-xs shadow-none" onClick={() => onCreateArtifact(artifact.type, label)} disabled={busy || currentSourceRefs.length === 0} data-testid={`knowledge-studio-artifact-${artifact.type}`}>
                {running === `studio:${artifact.type}` ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin motion-reduce:animate-none" /> : <FileText className="mr-1.5 h-3.5 w-3.5" />}
                <span className="truncate">{label}</span>
              </Button>
            );
          })}
        </div>
      </section>
    </>
  );
}
