import { useTranslation } from 'react-i18next';
import type { ResearchResultV1 } from '@shared/knowledge/research';

export function KnowledgeResearchProgress({ result, onCancel }: { result: ResearchResultV1; onCancel: () => void }) {
  const { t } = useTranslation('knowledge');
  const reason = (value: string) => t(`research.gapReasons.${value}`, { defaultValue: value });
  const sourceLabel = (id: string) => {
    const source = result.evidence.find(row => row.id === id);
    return source?.title && source.lookup && source.title !== source.lookup
      ? `${source.title} · ${source.lookup}`
      : source?.lookup || source?.title || id;
  };
  const sourceList = (ids: string[]) => ids.length ? ids.map(sourceLabel).join(', ') : t('research.none');
  return <div className="mx-2 mb-2 rounded-xl border border-border bg-surface-input p-3 text-xs" data-testid="chat-research-progress" data-phase={result.phase} role="status" aria-live="polite">
    <div className="flex items-center justify-between gap-2">
      <span className="font-medium" data-testid="chat-research-status">{t(`research.status.${result.status}`)}</span>
      {result.phase !== 'finished' && <button type="button" onClick={onCancel} className="rounded px-2 py-1 hover:bg-black/5 dark:hover:bg-white/5" data-testid="chat-research-cancel">{t('research.cancel')}</button>}
    </div>
    <p className="mt-1 text-muted-foreground" data-testid="chat-research-counts">{t('research.progress', {
      round: result.usage.rounds, maxRounds: result.plan.budget.maxRounds,
      queries: result.usage.queries, maxQueries: result.plan.budget.maxQueries,
    })}</p>
    {result.stopReason && <p className="mt-1 text-muted-foreground">{t(`research.stop.${result.stopReason}`)}</p>}
    {result.steps.length > 0 && <details className="mt-2" data-testid="chat-research-steps" aria-live="off" open>
      <summary className="cursor-pointer font-medium">{t('research.steps', { count: result.steps.length })}</summary>
      <ol className="mt-2 space-y-2">
        {result.steps.map((step, index) => {
          const trace = step.trace;
          const origin = trace?.origin ?? 'unknown';
          const route = trace?.retrieval?.route === 'wiki.retrieve' ? 'retrieve' : 'search';
          return <li key={`${step.round}-${index}`} className="rounded-lg border border-border/70 p-2" data-testid="chat-research-step">
            <p className="break-words font-medium">{step.query}</p>
            <p className="mt-1 text-muted-foreground">{t('research.stepMeta', {
              round: step.round,
              origin: t(`research.origins.${origin}`, { defaultValue: origin }),
              status: t(`research.stepStatus.${step.status}`),
            })}</p>
            {trace && <>
              {trace.parentRound !== undefined && <p className="mt-1">{t('research.parentRound', { round: trace.parentRound })}</p>}
              {trace.parentSourceId && <p className="mt-1">{t('research.parentSource')}: {sourceLabel(trace.parentSourceId)}</p>}
              <p className="mt-1">{t('research.newSources')}: {sourceList(trace.newSourceIds)}</p>
              {trace.retrieval && <div className="mt-1 text-muted-foreground">
                <p>{t('research.retrievalPath')}: {t(`research.routes.${route}`)}
                  {' · '}{t(`research.retrievalStatus.${trace.retrieval.status}`)}
                  {trace.retrieval.effectiveProfile && <> · {t(`research.profiles.${trace.retrieval.effectiveProfile}`, { defaultValue: trace.retrieval.effectiveProfile })}</>}</p>
                {trace.retrieval.planId && <p>{t('research.retrievalPlan')}: {trace.retrieval.planId}</p>}
                {trace.retrieval.lanes && <p>{t('research.lanes')}: {trace.retrieval.lanes.map(lane =>
                  `${t(`research.laneNames.${lane.lane}`)} (${t(`research.laneStatus.${lane.status}`)}, ${lane.candidateCount})`,
                ).join(', ')}</p>}
                {trace.retrieval.generations && trace.retrieval.generations.length > 0 && <details className="mt-1" aria-live="off">
                  <summary className="cursor-pointer">{t('research.generations', { count: trace.retrieval.generations.length })}</summary>
                  {trace.retrieval.generations.map((generation, generationIndex) => <p key={`${generation.namespaceId}-${generation.lane}-${generationIndex}`} className="break-all">
                    {generation.namespaceId} · {t(`research.laneNames.${generation.lane}`)} · {generation.generation}
                  </p>)}
                </details>}
                {(trace.retrieval.receiptId || trace.retrieval.receiptStatus) && <p className="break-all">{t('research.retrievalReceipt')}:
                  {trace.retrieval.receiptStatus && <> {t(`research.receiptStatus.${trace.retrieval.receiptStatus}`)}</>}
                  {trace.retrieval.receiptId && <> · {trace.retrieval.receiptId}</>}
                </p>}
                {trace.retrieval.fallbackReasons && trace.retrieval.fallbackReasons.length > 0 &&
                  <p>{t('research.fallbacks')}: {trace.retrieval.fallbackReasons.map(reason).join(', ')}</p>}
              </div>}
              {trace.gapsBefore.length > 0 && <div className="mt-1 text-muted-foreground">
                <span>{t('research.gapsBefore')}:</span>
                {trace.gapsBefore.map((gap, gapIndex) => <p key={`${gap.question}-${gapIndex}`}>{gap.question}: {reason(gap.reason)}</p>)}
              </div>}
              {trace.supportVerdicts.length > 0 && <div className="mt-1 text-muted-foreground">
                <span>{t('research.supportVerdicts')}:</span>
                {trace.supportVerdicts.map((verdict, verdictIndex) => <p key={`${verdict.sourceId}-${verdictIndex}`}>
                  {verdict.question} · {sourceLabel(verdict.sourceId)} · {t(`research.verdicts.${verdict.status}`)} · {verdict.runId}
                </p>)}
              </div>}
              {trace.dcsManifestTurnIds.length > 0 && <>
                <p className="mt-1 break-all text-muted-foreground">{t('research.dcsManifests')}: {trace.dcsManifestTurnIds.join(', ')}</p>
                <p className="text-muted-foreground">{t('research.dcsRetained')}: {sourceList(trace.dcsRetainedSourceIds)}</p>
              </>}
              {trace.stopReason && <p className="mt-1 text-muted-foreground">{t('research.stepStop')}: {t(`research.stop.${trace.stopReason}`)}</p>}
            </>}
          </li>;
        })}
      </ol>
    </details>}
    {result.conflicts.length > 0 && <div className="mt-2 text-amber-700 dark:text-amber-400" data-testid="chat-research-conflicts">
      <span className="font-medium">{t('research.conflicts')}</span>
      {result.conflicts.map((conflict, index) => <p key={index} className="mt-1">{conflict.description}</p>)}
    </div>}
    {result.inferences.length > 0 && <div className="mt-2" data-testid="chat-research-inferences">
      <span className="font-medium">{t('research.inferences')}</span>
      {result.inferences.map((inference, index) => <p key={index} className="mt-1 text-muted-foreground">{inference}</p>)}
    </div>}
    {result.gaps.length > 0 && <details className="mt-2" data-testid="chat-research-gaps" open={result.phase === 'finished'}>
      <summary className="cursor-pointer font-medium">{t('research.gaps', { count: result.gaps.length })}</summary>
      {result.gaps.map((gap, index) => <p key={index} className="mt-1 text-muted-foreground">{gap.question}: {reason(gap.reason)}</p>)}
    </details>}
  </div>;
}
