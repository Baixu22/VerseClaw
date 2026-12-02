import { Fragment, useState, type ReactNode } from 'react';
import { Check, ChevronRight, FileSearch, Loader2, RefreshCw, Search, Sparkles, Upload, X, type LucideIcon } from 'lucide-react';
import { QuietListSkeleton } from '@/components/loading/PageLoadingSkeletons';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import type { KnowledgeRuntimeLineage } from '@shared/host-api/contract';
import { cn } from '@/lib/utils';
import { DETAIL_GHOST_CLASS, DETAIL_PRIMARY_CLASS } from './components/KnowledgeDetailLayout';
import { KnowledgeDisclosure } from './components/KnowledgeDisclosure';
import { KnowledgePage } from './components/KnowledgePage';
import { KnowledgePageHeader } from './components/KnowledgePageHeader';
import { KnowledgePropertyList } from './components/KnowledgePropertyList';
import { KnowledgeSurface } from './components/KnowledgeSurface';
import { KnowledgeTextMenu } from './components/KnowledgeTextMenu';
import { SECONDARY_BUTTON_CLASS, SHEET_FIELD_CLASS as FIELD_CLASS } from './components/knowledge-sheet-styles';
import { runtimePrincipleField } from './knowledge-model';
import { useKnowledgeWorkspace } from './use-knowledge-workspace';

const OUTCOMES = ['success', 'partial', 'failure'] as const;
const OUTCOME_LABEL: Record<string, string> = {
  success: 'runtime.outcomeSuccess',
  partial: 'runtime.outcomePartial',
  failure: 'runtime.outcomeFailure',
};
const ATTRIBUTION_KEYS = ['uiExposures', 'contextExposures', 'citations', 'adoptions', 'operationalOutcomes', 'taskGrades', 'unknownOperationalOutcomes'] as const;
const REVIEW_FIELDS = ['condition', 'action', 'reason', 'task_types', 'context_tags', 'criticality'] as const;
const ROWS_CLASS = 'divide-y divide-[var(--color-border)]';
const BLOCK_CLASS = 'grid gap-3 px-4 py-4';
const BLOCK_TITLE_CLASS = 'text-meta font-[450] text-foreground';
const HINT_CLASS = 'text-xs leading-5 text-muted-foreground';
const PRE_CLASS = 'max-h-60 overflow-auto whitespace-pre-wrap break-words font-mono text-xs leading-5 text-muted-foreground';
const ROW_TITLE_CLASS = 'min-w-0 text-meta font-[450] text-foreground';

/** Gray facts joined with a middle dot; falsy entries are skipped. */
function Meta({ items, className, 'data-testid': testId }: { items: ReadonlyArray<ReactNode>; className?: string; 'data-testid'?: string }) {
  const facts = items.filter((item) => item !== null && item !== undefined && item !== false && item !== '');
  if (facts.length === 0) return null;
  return (
    <p className={cn('flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-xs leading-5 text-muted-foreground', className)} data-testid={testId}>
      {facts.map((fact, index) => (
        <Fragment key={index}>
          {index > 0 ? <span aria-hidden="true">·</span> : null}
          <span className="min-w-0 break-all">{fact}</span>
        </Fragment>
      ))}
    </p>
  );
}

/** Lineage as gray meta facts: "Session s-1 · Mission m-1 · Trace t-1". */
function lineageFacts(lineage: KnowledgeRuntimeLineage | undefined, t: (key: string) => string): ReactNode[] {
  if (!lineage) return [];
  const fields: Array<[string, string | undefined]> = [
    ['runtime.lineageSession', lineage.sessionId],
    ['runtime.lineageMission', lineage.missionId],
    ['runtime.lineageTick', lineage.missionTick !== undefined ? String(lineage.missionTick) : undefined],
    ['runtime.lineageLoop', lineage.loopRunId],
    ['runtime.lineageTrace', lineage.traceId],
    ['runtime.lineageLedger', lineage.taskLedgerRootId],
  ];
  return fields.filter(([, value]) => Boolean(value)).map(([key, value]) => (
    <Fragment key={key}>{t(key)} <span className="font-mono">{value}</span></Fragment>
  ));
}

function Field({ id, label, children }: { id?: string; label: string; children: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-1.5">
      <label htmlFor={id} className="text-xs text-muted-foreground">{label}</label>
      {children}
    </div>
  );
}

/**
 * Runtime lessons: a gray summary line, one surface of collapsible sections (sections that need
 * action open themselves) and the retrieve / capture / distill / shadow tools behind "Advanced tools".
 * At most one default button is visible: Suggest while runs wait, Confirm while a suggestion waits.
 */
export function KnowledgeRuntimeLessons() {
  const {
    t, running, runtimeLessons, runtimeLessonsLoading, runtimeSkeletonVisible, runtimeSuggestions,
    selectedRuntimeSuggestionIndex, setSelectedRuntimeSuggestionIndex, runtimeSessionId,
    setRuntimeSessionId, runtimeRejectReason, setRuntimeRejectReason, runtimeConfirmResult,
    runtimeRetrieveIntent, setRuntimeRetrieveIntent, runtimeRetrieveType, setRuntimeRetrieveType,
    runtimeCaptureIntent, setRuntimeCaptureIntent, runtimeCaptureType, setRuntimeCaptureType,
    runtimeCaptureOutcome, setRuntimeCaptureOutcome, runtimeCaptureError, setRuntimeCaptureError,
    runtimeCaptureResult, runtimeDistillResult, runtimeShadowKey, setRuntimeShadowKey,
    runtimeShadowResult, runtimeRetrieveTags, setRuntimeRetrieveTags, runtimeRetrieveResult,
    selectedRuntimeSuggestion, refreshRuntimeLessons, requestRuntimeSuggestions,
    confirmRuntimeSuggestion, rejectRuntimeSuggestion, retrieveRuntimePrinciples,
    captureRuntimeTrajectory, runBatchDistill, runShadowEvaluationExport, busy,
  } = useKnowledgeWorkspace();
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const lessons = runtimeLessons?.available ? runtimeLessons : null;
  const awaitingConfirm = runtimeSuggestions.length > 0 && selectedRuntimeSuggestion !== null;
  const suggestPrimary = (lessons?.undistilled.length ?? 0) > 0 && !awaitingConfirm;
  const spin = (key: string, Icon: LucideIcon) => (
    running === key ? <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" /> : <Icon className="h-3.5 w-3.5" />
  );
  const attribution = lessons?.attribution;

  const summary = lessons ? (
    <span className="inline-flex flex-wrap items-center gap-x-1.5">
      <span data-testid="knowledge-runtime-summary">
        {t('runtime.summary', {
          trajectories: lessons.counts.trajectories,
          undistilled: lessons.counts.undistilledTrajectories,
          principles: lessons.counts.activePrinciples,
        })}
      </span>
      <span aria-hidden="true">·</span>
      <span>{t('runtime.reviewOnlyBadge')}</span>
    </span>
  ) : t('runtime.subtitle');

  const chips = attribution ? (
    <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground" data-testid="knowledge-runtime-attribution">
      <span>{t('runtime.attributionLabel')}</span>
      {ATTRIBUTION_KEYS.map((key, index) => (
        <Fragment key={key}>
          {index > 0 ? <span aria-hidden="true">·</span> : null}
          <span data-testid={`knowledge-runtime-${key}`}>
            {t(`runtime.attribution.${key}`)} <span className="tabular-nums text-foreground/80">{attribution[key]}</span>
          </span>
        </Fragment>
      ))}
    </span>
  ) : null;

  const refresh = (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="h-8 w-8 text-muted-foreground hover:text-foreground"
          onClick={() => void refreshRuntimeLessons()}
          disabled={runtimeLessonsLoading}
          aria-label={t('runtime.refresh')}
          data-testid="knowledge-runtime-refresh"
        >
          {runtimeLessonsLoading ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" /> : <RefreshCw className="h-4 w-4" />}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{t('runtime.refresh')}</TooltipContent>
    </Tooltip>
  );

  return (
    <KnowledgePage>
      <div className="flex min-w-0 flex-col" data-testid="knowledge-runtime-lessons">
        <KnowledgePageHeader title={t('runtime.title')} description={summary} chips={chips} actions={refresh} />

        {runtimeLessonsLoading && !runtimeLessons && runtimeSkeletonVisible ? <QuietListSkeleton rows={3} /> : null}
        {!runtimeLessonsLoading && runtimeLessons && !runtimeLessons.available ? (
          <p className="py-10 text-meta text-muted-foreground">{t('runtime.unavailable')}</p>
        ) : null}

        {lessons ? (
          <>
            <KnowledgeSurface className="overflow-hidden">
              <KnowledgeDisclosure
                title={t('runtime.undistilledTitle')}
                count={lessons.undistilled.length}
                openWhen={lessons.undistilled.length > 0}
                toggleTestId="knowledge-runtime-undistilled-toggle"
                data-testid="knowledge-runtime-undistilled"
                actions={(
                  <Button
                    type="button"
                    size="sm"
                    variant={suggestPrimary ? 'default' : 'ghost'}
                    className={suggestPrimary ? cn(DETAIL_PRIMARY_CLASS, 'gap-1.5') : SECONDARY_BUTTON_CLASS}
                    onClick={() => void requestRuntimeSuggestions()}
                    disabled={busy || lessons.undistilled.length === 0}
                    data-testid="knowledge-runtime-suggest"
                  >
                    {spin('runtimeSuggest', Sparkles)}
                    {t(running === 'runtimeSuggest' ? 'runtime.suggesting' : 'runtime.requestSuggestions')}
                  </Button>
                )}
              >
                {lessons.undistilled.length === 0 ? (
                  <p className="text-meta text-muted-foreground">{t('runtime.emptyUndistilled')}</p>
                ) : (
                  <ul className={ROWS_CLASS}>
                    {lessons.undistilled.map((entry) => (
                      <li key={entry.trajectory_id} className="py-2.5 first:pt-0.5 last:pb-0">
                        <div className="flex min-w-0 items-baseline justify-between gap-3">
                          <span className={ROW_TITLE_CLASS}>{entry.task_intent}</span>
                          <span className="shrink-0 text-xs text-muted-foreground">{OUTCOME_LABEL[entry.outcome] ? t(OUTCOME_LABEL[entry.outcome]) : entry.outcome}</span>
                        </div>
                        <Meta
                          className="mt-0.5"
                          items={[`${t('runtime.taskType')}: ${entry.task_type}`, ...entry.context_fingerprint, <span key="id" className="font-mono">{entry.trajectory_id}</span>]}
                        />
                        {entry.lineage ? <Meta items={lineageFacts(entry.lineage, t)} data-testid={`knowledge-runtime-lineage-${entry.trajectory_id}`} /> : null}
                        {entry.error_signature ? (
                          <p className="break-words text-xs leading-5 text-red-700 dark:text-red-400">{t('runtime.errorSignature')}: {entry.error_signature}</p>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
              </KnowledgeDisclosure>

              <KnowledgeDisclosure
                title={t('runtime.principlesTitle')}
                count={lessons.activePrinciples.length}
                toggleTestId="knowledge-runtime-principles-toggle"
                data-testid="knowledge-runtime-principles"
              >
                <p className={HINT_CLASS} data-testid="knowledge-adoption-diagnostic">{t('runtime.adoptionDiagnostic')}</p>
                {lessons.activePrinciples.length === 0 ? (
                  <p className="mt-2 text-meta text-muted-foreground">{t('runtime.emptyPrinciples')}</p>
                ) : (
                  <ul className={cn(ROWS_CLASS, 'mt-1')}>
                    {lessons.activePrinciples.map((principle) => (
                      <li key={principle.principle_id} className="py-2.5 last:pb-0">
                        <div className="flex min-w-0 items-baseline justify-between gap-3">
                          <span className={ROW_TITLE_CLASS}>{principle.title}</span>
                          <span className="shrink-0 text-xs text-muted-foreground">{principle.criticality}</span>
                        </div>
                        <Meta
                          className="mt-0.5"
                          items={[
                            ...principle.task_types,
                            ...principle.context_tags,
                            `${t('runtime.retrievals')}: ${principle.retrieval_count}`,
                            `${t('runtime.adoptions')}: ${principle.adoption_count}`,
                          ]}
                        />
                        <Meta
                          items={[
                            <span key="id" className="font-mono">{principle.principle_id}</span>,
                            (principle.source_trajectories?.length ?? 0) > 0 ? `${t('runtime.sourceTrajectories')}: ${principle.source_trajectories?.join(', ')}` : null,
                          ]}
                        />
                        {principle.lineage ? (
                          <Meta items={lineageFacts(principle.lineage, t)} data-testid={`knowledge-runtime-principle-lineage-${principle.principle_id}`} />
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
              </KnowledgeDisclosure>

              <KnowledgeDisclosure title={t('runtime.indexTitle')} toggleTestId="knowledge-runtime-index-toggle" data-testid="knowledge-runtime-index">
                <pre className={PRE_CLASS}>{lessons.indexPreview || t('runtime.emptyIndex')}</pre>
              </KnowledgeDisclosure>

              <KnowledgeDisclosure
                title={t('runtime.suggestionsTitle')}
                count={runtimeSuggestions.length}
                attention={awaitingConfirm}
                openWhen={runtimeSuggestions.length > 0}
                toggleTestId="knowledge-runtime-suggestions-toggle"
                data-testid="knowledge-runtime-suggestions"
              >
                <p className={HINT_CLASS}>{t('runtime.reviewBoundary')}</p>
                {runtimeSuggestions.length > 0 ? (
                  <ul className={cn(ROWS_CLASS, 'mt-1')} data-testid="knowledge-runtime-suggestion-list">
                    {runtimeSuggestions.map((suggestion, index) => {
                      const selected = index === selectedRuntimeSuggestionIndex;
                      const title = runtimePrincipleField(suggestion, 'title') || suggestion.cluster_summary || t('runtime.untitledSuggestion');
                      return (
                        <li key={`${suggestion.source_trajectory_ids.join(':')}:${index}`}>
                          <button
                            type="button"
                            className="flex w-full min-w-0 items-start gap-2 rounded-[var(--radius-sm)] py-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                            aria-expanded={selected}
                            onClick={() => setSelectedRuntimeSuggestionIndex(index)}
                            data-testid={`knowledge-runtime-suggestion-${index}`}
                          >
                            <ChevronRight aria-hidden="true" className={cn('mt-[3px] h-3.5 w-3.5 shrink-0 text-muted-foreground', selected && 'rotate-90')} />
                            <span className="min-w-0 flex-1">
                              <span className={cn(ROW_TITLE_CLASS, 'block')}>{title}</span>
                              {suggestion.cluster_summary && suggestion.cluster_summary !== title ? (
                                <span className="mt-0.5 line-clamp-2 block text-xs leading-5 text-muted-foreground">{suggestion.cluster_summary}</span>
                              ) : null}
                            </span>
                            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{t('runtime.confidence')} {Math.round(suggestion.confidence * 100)}%</span>
                          </button>
                          {selected ? (
                            <div className="grid gap-4 pb-4 pl-[22px]" data-testid="knowledge-runtime-suggestion-review">
                              <div className="grid gap-0.5">
                                {suggestion.source_trajectory_ids.map((id) => {
                                  const source = lessons.undistilled.find((entry) => entry.trajectory_id === id);
                                  return (
                                    <Meta
                                      key={id}
                                      items={[<span key="id" className="font-mono">{id}</span>, ...lineageFacts(source?.lineage, t)]}
                                      data-testid={`knowledge-runtime-review-lineage-${id}`}
                                    />
                                  );
                                })}
                              </div>
                              <KnowledgePropertyList
                                layout="stacked"
                                items={REVIEW_FIELDS.flatMap((field) => {
                                  const value = runtimePrincipleField(suggestion, field);
                                  return value ? [{ key: field, label: t(`runtime.fields.${field}`), value }] : [];
                                })}
                              />
                              <div className="grid gap-3 sm:grid-cols-2">
                                <Field id="runtime-session-id" label={t('runtime.sessionId')}>
                                  <Input id="runtime-session-id" className={FIELD_CLASS} value={runtimeSessionId} onChange={(event) => setRuntimeSessionId(event.target.value)} placeholder={t('runtime.sessionPlaceholder')} data-testid="knowledge-runtime-session-id" />
                                </Field>
                                <Field id="runtime-reject-reason" label={t('runtime.rejectReason')}>
                                  <Input id="runtime-reject-reason" className={FIELD_CLASS} value={runtimeRejectReason} onChange={(event) => setRuntimeRejectReason(event.target.value)} placeholder={t('runtime.rejectPlaceholder')} data-testid="knowledge-runtime-reject-reason" />
                                </Field>
                              </div>
                              <div className="flex flex-wrap items-center gap-2">
                                <Button type="button" className={cn(DETAIL_PRIMARY_CLASS, 'gap-1.5')} onClick={() => void confirmRuntimeSuggestion()} disabled={busy || !runtimeSessionId.trim()} data-testid="knowledge-runtime-confirm">
                                  {spin('runtimeConfirm', Check)}
                                  {t(running === 'runtimeConfirm' ? 'runtime.confirming' : 'runtime.confirm')}
                                </Button>
                                <Button type="button" variant="ghost" className={cn(DETAIL_GHOST_CLASS, 'gap-1.5')} onClick={() => void rejectRuntimeSuggestion()} disabled={busy} data-testid="knowledge-runtime-reject">
                                  {spin('runtimeReject', X)}
                                  {t(running === 'runtimeReject' ? 'runtime.rejecting' : 'runtime.reject')}
                                </Button>
                              </div>
                            </div>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="mt-2 text-meta text-muted-foreground">{t('runtime.noSuggestions')}</p>
                )}
                {runtimeConfirmResult?.principleId ? (
                  <div className="mt-3 grid gap-0.5 text-xs leading-5" data-testid="knowledge-runtime-confirm-result">
                    <p className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-foreground/85">
                      <Check aria-hidden="true" className="h-3.5 w-3.5 text-muted-foreground" />
                      <span>{t('runtime.confirmResult')}:</span>
                      <span className="font-mono">{runtimeConfirmResult.principleId}</span>
                      {runtimeConfirmResult.dcsWrite ? (
                        <span
                          className={runtimeConfirmResult.dcsWrite === 'persisted' ? 'text-muted-foreground' : 'text-yellow-700 dark:text-yellow-400'}
                          data-testid="knowledge-runtime-confirm-dcs-write"
                        >
                          · {t('runtime.dcsWriteLabel')}: {runtimeConfirmResult.dcsWrite}
                        </span>
                      ) : null}
                    </p>
                    {runtimeConfirmResult.provenance ? (
                      <p className="text-muted-foreground" data-testid="knowledge-runtime-confirm-provenance">
                        {t('runtime.confirmProvenance', {
                          sessionId: runtimeConfirmResult.provenance.sessionId,
                          trajectories: runtimeConfirmResult.provenance.sourceTrajectoryIds.join(', '),
                        })}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </KnowledgeDisclosure>
            </KnowledgeSurface>
            <div className="mt-6">
              <button
                type="button"
                className="-ml-2 inline-flex h-8 max-w-full items-center gap-1.5 rounded-[var(--radius-sm)] px-2 text-meta text-muted-foreground transition-colors duration-150 hover:bg-foreground/[0.04] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
                aria-expanded={advancedOpen}
                aria-controls="knowledge-runtime-advanced-panel"
                onClick={() => setAdvancedOpen((open) => !open)}
                data-testid="knowledge-runtime-advanced"
              >
                <ChevronRight aria-hidden="true" className={cn('h-3.5 w-3.5 shrink-0', advancedOpen && 'rotate-90')} />
                <span className="shrink-0">{t('runtime.advanced')}</span>
                <span className="hidden truncate text-xs sm:inline">· {t('runtime.advancedHint')}</span>
              </button>
              <div id="knowledge-runtime-advanced-panel" hidden={!advancedOpen}>
                <KnowledgeSurface className="mt-2 overflow-hidden" data-testid="knowledge-runtime-advanced-tools">
                  <section className={BLOCK_CLASS} aria-labelledby="runtime-retrieve-title">
                    <div>
                      <h3 id="runtime-retrieve-title" className={BLOCK_TITLE_CLASS}>{t('runtime.retrieveTitle')}</h3>
                      <p className={cn(HINT_CLASS, 'mt-0.5')}>{t('runtime.retrieveDescription')}</p>
                    </div>
                    <div className="grid gap-3 lg:grid-cols-3">
                      <Field id="runtime-retrieve-intent" label={t('runtime.taskIntent')}>
                        <Input id="runtime-retrieve-intent" className={FIELD_CLASS} value={runtimeRetrieveIntent} onChange={(event) => setRuntimeRetrieveIntent(event.target.value)} placeholder={t('runtime.taskIntentPlaceholder')} data-testid="knowledge-runtime-retrieve-intent" />
                      </Field>
                      <Field id="runtime-retrieve-type" label={t('runtime.taskType')}>
                        <Input id="runtime-retrieve-type" className={FIELD_CLASS} value={runtimeRetrieveType} onChange={(event) => setRuntimeRetrieveType(event.target.value)} placeholder={t('runtime.taskTypePlaceholder')} data-testid="knowledge-runtime-retrieve-type" />
                      </Field>
                      <Field id="runtime-retrieve-tags" label={t('runtime.contextTags')}>
                        <Input id="runtime-retrieve-tags" className={FIELD_CLASS} value={runtimeRetrieveTags} onChange={(event) => setRuntimeRetrieveTags(event.target.value)} placeholder={t('runtime.contextTagsPlaceholder')} data-testid="knowledge-runtime-retrieve-tags" />
                      </Field>
                    </div>
                    <div>
                      <Button type="button" variant="ghost" className={SECONDARY_BUTTON_CLASS} onClick={() => void retrieveRuntimePrinciples()} disabled={busy || !runtimeRetrieveIntent.trim() || !runtimeRetrieveType.trim()} data-testid="knowledge-runtime-retrieve">
                        {spin('runtimeRetrieve', Search)}
                        {t(running === 'runtimeRetrieve' ? 'runtime.retrieving' : 'runtime.retrieve')}
                      </Button>
                    </div>
                    {runtimeRetrieveResult ? (
                      <div className="grid gap-4 lg:grid-cols-2" data-testid="knowledge-runtime-retrieve-result">
                        {runtimeRetrieveResult.principles.length > 0 ? (
                          <ul className={ROWS_CLASS}>
                            {runtimeRetrieveResult.principles.map((principle) => (
                              <li key={principle.principle_id} className="py-2 first:pt-0">
                                <div className={ROW_TITLE_CLASS}>{principle.title}</div>
                                <p className={cn(HINT_CLASS, 'mt-0.5')}>{principle.action}</p>
                              </li>
                            ))}
                          </ul>
                        ) : <p className="text-meta text-muted-foreground">{t('runtime.noRetrieved')}</p>}
                        <div className="min-w-0">
                          <div className="text-xs text-muted-foreground">{t('runtime.advisoryTitle')}</div>
                          <pre className={cn(PRE_CLASS, 'mt-1 max-h-48 text-foreground/80')} data-testid="knowledge-runtime-injection">{runtimeRetrieveResult.injection || t('runtime.emptyAdvisory')}</pre>
                        </div>
                      </div>
                    ) : null}
                  </section>
                  <section className={BLOCK_CLASS} aria-labelledby="runtime-capture-title">
                    <div>
                      <h3 id="runtime-capture-title" className={BLOCK_TITLE_CLASS}>{t('runtime.captureTitle')}</h3>
                      <p className={cn(HINT_CLASS, 'mt-0.5')}>{t('runtime.captureDescription')}</p>
                    </div>
                    <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
                      <Field id="runtime-capture-intent" label={t('runtime.taskIntent')}>
                        <Input id="runtime-capture-intent" className={FIELD_CLASS} value={runtimeCaptureIntent} onChange={(event) => setRuntimeCaptureIntent(event.target.value)} placeholder={t('runtime.taskIntentPlaceholder')} data-testid="knowledge-runtime-capture-intent" />
                      </Field>
                      <Field id="runtime-capture-type" label={t('runtime.taskType')}>
                        <Input id="runtime-capture-type" className={FIELD_CLASS} value={runtimeCaptureType} onChange={(event) => setRuntimeCaptureType(event.target.value)} placeholder={t('runtime.taskTypePlaceholder')} data-testid="knowledge-runtime-capture-type" />
                      </Field>
                      <div className="grid min-w-0 gap-1.5">
                        <span className="text-xs text-muted-foreground">{t('runtime.outcome')}</span>
                        <KnowledgeTextMenu
                          value={runtimeCaptureOutcome}
                          onChange={setRuntimeCaptureOutcome}
                          aria-label={t('runtime.outcome')}
                          className="-ml-1.5 h-9 w-fit"
                          options={OUTCOMES.map((value) => ({ value, label: t(OUTCOME_LABEL[value]), 'data-testid': `knowledge-runtime-capture-outcome-${value}` }))}
                          data-testid="knowledge-runtime-capture-outcome"
                        />
                      </div>
                    </div>
                    {runtimeCaptureOutcome === 'failure' ? (
                      <Field id="runtime-capture-error" label={t('runtime.rawError')}>
                        <Input id="runtime-capture-error" className={FIELD_CLASS} value={runtimeCaptureError} onChange={(event) => setRuntimeCaptureError(event.target.value)} placeholder={t('runtime.rawErrorPlaceholder')} data-testid="knowledge-runtime-capture-error" />
                      </Field>
                    ) : null}
                    <div>
                      <Button type="button" variant="ghost" className={SECONDARY_BUTTON_CLASS} onClick={() => void captureRuntimeTrajectory()} disabled={busy || !runtimeCaptureIntent.trim() || !runtimeCaptureType.trim()} data-testid="knowledge-runtime-capture">
                        {spin('runtimeCapture', Upload)}
                        {t(running === 'runtimeCapture' ? 'runtime.capturing' : 'runtime.capture')}
                      </Button>
                    </div>
                    {runtimeCaptureResult ? (
                      <p className={cn('text-xs', runtimeCaptureResult.success ? 'text-muted-foreground' : 'text-red-700 dark:text-red-400')} data-testid="knowledge-runtime-capture-result">
                        {runtimeCaptureResult.success ? t('runtime.captureSuccess') : t('runtime.captureFailed')}
                      </p>
                    ) : null}
                  </section>
                  <section className={BLOCK_CLASS} aria-labelledby="runtime-distill-title">
                    <div>
                      <h3 id="runtime-distill-title" className={BLOCK_TITLE_CLASS}>{t('runtime.distillTitle')}</h3>
                      <p className={cn(HINT_CLASS, 'mt-0.5')}>{t('runtime.distillDescription')}</p>
                    </div>
                    <div>
                      <Button type="button" variant="ghost" className={SECONDARY_BUTTON_CLASS} onClick={() => void runBatchDistill()} disabled={busy} data-testid="knowledge-runtime-distill">
                        {spin('runtimeDistill', Sparkles)}
                        {t(running === 'runtimeDistill' ? 'runtime.distilling' : 'runtime.distill')}
                      </Button>
                    </div>
                    {runtimeDistillResult ? (
                      <p className="text-xs text-muted-foreground" data-testid="knowledge-runtime-distill-result">
                        {t('runtime.distillResult', { count: runtimeDistillResult.suggestions.length })}
                      </p>
                    ) : null}
                  </section>
                  <section className={BLOCK_CLASS} aria-labelledby="runtime-shadow-title">
                    <div>
                      <h3 id="runtime-shadow-title" className={BLOCK_TITLE_CLASS}>{t('runtime.shadowTitle')}</h3>
                      <p className={cn(HINT_CLASS, 'mt-0.5')}>{t('runtime.shadowDescription')}</p>
                    </div>
                    <div className="max-w-md">
                      <Field id="runtime-shadow-key" label={t('runtime.shadowKey')}>
                        <Input id="runtime-shadow-key" className={FIELD_CLASS} value={runtimeShadowKey} onChange={(event) => setRuntimeShadowKey(event.target.value)} placeholder={t('runtime.shadowKeyPlaceholder')} data-testid="knowledge-runtime-shadow-key" />
                      </Field>
                    </div>
                    <div>
                      <Button type="button" variant="ghost" className={SECONDARY_BUTTON_CLASS} onClick={() => void runShadowEvaluationExport()} disabled={busy || !runtimeShadowKey.trim()} data-testid="knowledge-runtime-shadow-report">
                        {spin('runtimeShadow', FileSearch)}
                        {t(running === 'runtimeShadow' ? 'runtime.shadowRunning' : 'runtime.shadowReport')}
                      </Button>
                    </div>
                    {runtimeShadowResult ? (
                      <pre className={PRE_CLASS} data-testid="knowledge-runtime-shadow-result">{JSON.stringify(runtimeShadowResult, null, 2)}</pre>
                    ) : null}
                  </section>
                </KnowledgeSurface>
              </div>
            </div>
          </>
        ) : null}
      </div>
    </KnowledgePage>
  );
}
