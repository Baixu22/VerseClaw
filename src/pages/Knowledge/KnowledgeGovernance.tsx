import { History, Loader2, RefreshCw, Wrench, X } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import { DETAIL_GHOST_CLASS, DETAIL_PRIMARY_CLASS } from './components/KnowledgeDetailLayout';
import { KnowledgeOverflowMenu } from './components/KnowledgeOverflowMenu';
import { KnowledgePage } from './components/KnowledgePage';
import { KnowledgePageHeader } from './components/KnowledgePageHeader';
import { KnowledgeSurface } from './components/KnowledgeSurface';
import { useKnowledgeWorkspace } from './use-knowledge-workspace';

type SummaryTone = 'error' | 'warning' | 'neutral';

interface SummaryCell {
  key: string;
  label: string;
  count: number;
  tone: SummaryTone;
  hint: string;
  title?: string;
  srLabel?: string;
  testId?: string;
}

const VALUE_TONE: Record<SummaryTone, string> = {
  error: 'text-red-700 dark:text-red-400',
  warning: 'text-yellow-700 dark:text-yellow-400',
  neutral: 'text-foreground',
};

const ISSUE_DOT: Record<string, string> = {
  error: 'bg-red-500',
  warning: 'bg-yellow-500',
};

const CATEGORY_LABEL: Record<string, string> = {
  contradiction: 'governance.contradictions',
  stale: 'governance.stale',
  dangling: 'governance.dangling',
};

function SummaryRow({ cells }: { cells: SummaryCell[] }) {
  return (
    <div className="grid divide-y divide-[var(--color-border)] sm:grid-cols-3 sm:divide-x sm:divide-y-0">
      {cells.map((cell) => (
        <div key={cell.key} className="min-w-0 px-4 py-3.5" title={cell.title} data-testid={cell.testId}>
          <div className="truncate text-xs text-muted-foreground">{cell.label}</div>
          <div className={cn('mt-1 text-[20px] font-normal leading-7 tabular-nums', cell.count > 0 ? VALUE_TONE[cell.tone] : 'text-muted-foreground')}>
            <span>{cell.count}</span>
            {cell.count > 0 && cell.srLabel ? <span className="sr-only">{cell.srLabel}</span> : null}
          </div>
          <p className="mt-0.5 line-clamp-2 text-xs leading-5 text-muted-foreground">{cell.hint}</p>
        </div>
      ))}
    </div>
  );
}

export function KnowledgeGovernance({ onOpenLifecycle }: { onOpenLifecycle?: () => void } = {}) {
  const {
    t,
    sourceSets,
    governanceRunning,
    governanceIssues,
    setGovernanceIssues,
    governanceAuditReport,
    governanceReportUnavailable,
    governanceAuditScope,
    setGovernanceAuditScope,
    loadLatestGovernanceReport,
    handoffGovernanceIssue,
    delegations,
    delegationToolEffects,
    governanceContradictions,
    governanceStale,
    governanceDangling,
    governanceQualityMetrics,
    governanceLastChecked,
    qualityMetricCards,
    runGovernanceChecks,
    runLint,
    runCompile,
    dismissGovernanceIssue,
  } = useKnowledgeWorkspace();

  const healthCells: SummaryCell[] = [
    { key: 'contradictions', label: t('governance.contradictions'), count: governanceContradictions, tone: 'error', hint: t('governance.summaryHints.contradictions') },
    { key: 'stale', label: t('governance.stale'), count: governanceStale, tone: 'warning', hint: t('governance.summaryHints.stale') },
    { key: 'dangling', label: t('governance.dangling'), count: governanceDangling, tone: 'warning', hint: t('governance.summaryHints.dangling') },
  ];
  const metricCells: SummaryCell[] = qualityMetricCards.map(({ kind, count, severity, affectedIds, label, hint }) => ({
    key: kind,
    label,
    count,
    tone: severity === 'error' ? 'error' : severity === 'warning' ? 'warning' : 'neutral',
    hint,
    title: affectedIds.length > 0 ? `${t('governance.qualityMetrics.affected', { count: affectedIds.length })}: ${affectedIds.join(', ')}` : undefined,
    srLabel: t(`governance.qualityMetrics.severity.${severity}`),
    testId: `knowledge-quality-metric-${kind}`,
  }));
  const lastChecked = governanceLastChecked ? new Date(governanceLastChecked).toLocaleString() : null;

  return (
    <KnowledgePage>
      <div className="flex min-w-0 flex-col" data-testid="knowledge-governance">
        <KnowledgePageHeader
          title={t('governance.title')}
          description={t('governance.description')}
          actions={(
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1.5">
                <Label htmlFor="knowledge-health-audit-scope" className="text-xs text-muted-foreground">
                  {t('governance.healthAudit.scopeLabel')}
                </Label>
                <select
                  id="knowledge-health-audit-scope"
                  value={governanceAuditScope}
                  onChange={(event) => setGovernanceAuditScope(event.target.value)}
                  className="h-8 max-w-52 rounded-[var(--radius-md)] border border-border/60 bg-surface-input px-2 text-xs text-foreground outline-none"
                  data-testid="knowledge-health-audit-scope"
                >
                  <option value="project">{t('governance.healthAudit.projectScope')}</option>
                  {sourceSets.map((sourceSet) => (
                    <option key={sourceSet.id} value={sourceSet.id}>{sourceSet.title}</option>
                  ))}
                </select>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 gap-1.5 rounded-[var(--radius-md)] border-border/60 px-3 text-xs font-[450] text-foreground/80 shadow-none hover:bg-black/5 hover:text-foreground dark:hover:bg-white/5"
                onClick={() => void loadLatestGovernanceReport()}
                disabled={governanceRunning}
                data-testid="knowledge-governance-load-latest"
              >
                <History className="h-3.5 w-3.5" />
                {t('governance.healthAudit.loadLatest')}
              </Button>
              <Button
                type="button"
                className={cn(DETAIL_PRIMARY_CLASS, 'gap-1.5')}
                onClick={() => void runGovernanceChecks()}
                disabled={governanceRunning}
                data-testid="knowledge-governance-run"
              >
                {governanceRunning ? <Loader2 className="h-3.5 w-3.5 animate-spin motion-reduce:animate-none" /> : null}
                {t('governance.runHealthCheck')}
              </Button>
              <KnowledgeOverflowMenu
                label={t('actions.more')}
                data-testid="knowledge-governance-more"
                items={[
                  { key: 'lint', label: t('governance.runLint'), icon: Wrench, onSelect: () => void runLint(), disabled: governanceRunning, 'data-testid': 'knowledge-governance-lint' },
                  { key: 'compile', label: t('governance.runCompile'), icon: RefreshCw, onSelect: () => void runCompile(), disabled: governanceRunning, 'data-testid': 'knowledge-governance-compile' },
                ]}
              />
            </div>
          )}
        />

        {governanceReportUnavailable && !governanceAuditReport ? (
          <div className="mb-4 rounded-[var(--radius-md)] border border-border/60 bg-surface-input px-3 py-2 text-xs text-muted-foreground" role="status" data-testid="knowledge-health-audit-no-report">
            {t('governance.healthAudit.noPreviousReport')}
          </div>
        ) : null}

        {governanceAuditReport ? (
          <KnowledgeSurface className="mb-6 overflow-hidden" data-testid="knowledge-health-audit-report">
            <div className="space-y-3 p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h4 className="text-meta font-[450] text-foreground">{t('governance.healthAudit.title')}</h4>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {t('governance.healthAudit.runAt', { time: new Date(governanceAuditReport.runAt).toLocaleString() })}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="outline" data-testid="knowledge-health-audit-status">
                    {t(`governance.healthAudit.status.${governanceAuditReport.status ?? 'unavailable'}`)}
                  </Badge>
                  {governanceAuditReport.sourceMode ? (
                    <Badge variant="outline">{t(`governance.healthAudit.sourceMode.${governanceAuditReport.sourceMode}`)}</Badge>
                  ) : null}
                </div>
              </div>
              {governanceAuditReport.reportPersisted === false ? (
                <p className="text-xs text-yellow-700 dark:text-yellow-400">{t('governance.healthAudit.reportNotSaved')}</p>
              ) : null}
              {governanceAuditReport.coverage ? (
                <div className="text-xs text-muted-foreground" data-testid="knowledge-health-audit-coverage">
                  {t('governance.healthAudit.coverage', {
                    documents: governanceAuditReport.coverage.inspectedDocuments,
                    drafts: governanceAuditReport.coverage.inspectedDrafts,
                    inbox: governanceAuditReport.coverage.inspectedInboxItems,
                    skipped: governanceAuditReport.coverage.skippedItems,
                  })}
                  {governanceAuditReport.coverage.limited ? (
                    <span className="ml-2 text-yellow-700 dark:text-yellow-400">{t('governance.healthAudit.limited')}</span>
                  ) : null}
                </div>
              ) : null}
              {governanceAuditReport.coverage?.criteria ? (
                <details className="text-xs text-muted-foreground" data-testid="knowledge-health-audit-criteria">
                  <summary className="cursor-pointer font-[450]">{t('governance.healthAudit.criteriaTitle')}</summary>
                  <ul className="mt-2 list-inside list-disc space-y-1">
                    <li>{t('governance.healthAudit.criteria.exactDuplicateDigest')}</li>
                    {governanceAuditReport.coverage.criteria.conditionAwareNoAutoMerge ? (
                      <li>{t('governance.healthAudit.criteria.conditionAwareNoAutoMerge')}</li>
                    ) : null}
                    <li>{t('governance.healthAudit.criteria.nearDuplicateMethod')}</li>
                    <li>{t('governance.healthAudit.criteria.nearDuplicateThreshold', { threshold: governanceAuditReport.coverage.criteria.nearDuplicateThreshold })}</li>
                    <li>{t('governance.healthAudit.criteria.staleDays', { days: governanceAuditReport.coverage.criteria.staleDaysThreshold })}</li>
                    <li>{t('governance.healthAudit.criteria.indexHealthRetrievalOnly')}</li>
                  </ul>
                </details>
              ) : null}
              {(governanceAuditReport.checks ?? []).length > 0 ? (
                <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                  {(governanceAuditReport.checks ?? []).map((check) => (
                    <div key={check.check} className="rounded-[var(--radius-md)] border border-border/50 bg-surface-input p-3" data-testid={`knowledge-health-check-${check.check}`}>
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-[450] text-foreground">{t(`governance.healthAudit.checks.${check.check}`)}</span>
                        <span className="text-2xs text-muted-foreground">{t(`governance.healthAudit.checkStatus.${check.status}`)}</span>
                      </div>
                      <div className="mt-2 text-lg font-normal tabular-nums text-foreground">
                        {check.issueCount === null ? '—' : check.issueCount}
                      </div>
                      {check.error ? <p className="mt-1 text-2xs text-muted-foreground">{check.error}</p> : null}
                    </div>
                  ))}
                </div>
              ) : null}
              {governanceAuditReport.indexHealth ? (
                <div className="rounded-[var(--radius-md)] border border-border/50 bg-surface-input px-3 py-2" data-testid="knowledge-health-audit-index-status">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-[450] text-foreground">{t('governance.healthAudit.indexHealth')}</span>
                    <span className="text-2xs text-muted-foreground">
                      {t(`governance.healthAudit.indexStatus.${governanceAuditReport.indexHealth.status}`)}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">{governanceAuditReport.indexHealth.summary}</p>
                  <p className="mt-1 text-2xs text-muted-foreground">{t('governance.healthAudit.indexNote')}</p>
                </div>
              ) : null}
            </div>
          </KnowledgeSurface>
        ) : null}

        <KnowledgeSurface
          className="overflow-hidden"
          title={t('governance.qualityMetrics.title')}
          actions={(
            <span className="text-xs text-muted-foreground">
              {governanceQualityMetrics ? t('governance.qualityMetrics.sourceAudit') : t('governance.qualityMetrics.pendingAudit')}
              {lastChecked ? <span> · {t('governance.lastCheck', { time: lastChecked })}</span> : null}
            </span>
          )}
          data-testid="knowledge-quality-metrics"
        >
          <SummaryRow cells={healthCells} />
          <SummaryRow cells={metricCells.slice(0, 3)} />
          <SummaryRow cells={metricCells.slice(3)} />
        </KnowledgeSurface>

        {delegationToolEffects.length > 0 ? (
          <KnowledgeSurface
            className="mt-6 overflow-hidden"
            title={t('governance.delegations.title')}
            actions={(
              <span className="text-xs text-muted-foreground" data-testid="knowledge-delegation-count">
                {t('governance.delegations.activeCount', { count: delegations.length })}
              </span>
            )}
            data-testid="knowledge-delegation-matrix"
          >
            <div className="grid gap-2 p-4 md:grid-cols-2">
              {delegationToolEffects.map((entry) => (
                <div key={entry.action} className="rounded-[var(--radius-md)] bg-surface-input p-3 text-xs" data-testid={`knowledge-delegation-action-${entry.action}`}>
                  <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                    <span className="font-[450] text-foreground">{t(`governance.delegations.actions.${entry.action}`)}</span>
                    <span className="break-all font-mono text-2xs text-muted-foreground">{entry.hostRoute}</span>
                  </div>
                  <p className="mt-1 text-muted-foreground">
                    {entry.requiresDelegation
                      ? t('governance.delegations.required')
                      : entry.delegatable
                        ? t('governance.delegations.optional')
                        : t('governance.delegations.explicitOnly')}
                  </p>
                  <div className="mt-1 text-muted-foreground">
                    {t('governance.delegations.sideEffectsLabel')}: {entry.sideEffects
                      .map((sideEffect) => t(`governance.delegations.sideEffects.${sideEffect}`))
                      .join(' · ')}
                  </div>
                </div>
              ))}
            </div>
          </KnowledgeSurface>
        ) : null}

        {governanceIssues.length > 0 ? (
          <KnowledgeSurface
            className="mt-6 overflow-hidden"
            title={<>{t('governance.suggestions')}<span className="ml-1.5 text-xs tabular-nums text-muted-foreground">{governanceIssues.length}</span></>}
            actions={(
              <Button type="button" variant="ghost" size="sm" className={cn(DETAIL_GHOST_CLASS, '-mr-2')} onClick={() => setGovernanceIssues([])} data-testid="knowledge-governance-dismiss-all">
                {t('governance.dismissAll')}
              </Button>
            )}
            data-testid="knowledge-governance-findings"
          >
            {governanceIssues.map((issue) => {
              const pages: number = issue.affectedPageIds?.length ?? 0;
              const category = CATEGORY_LABEL[issue.category] ? t(CATEGORY_LABEL[issue.category]) : issue.category;
              return (
                <div
                  key={issue.id}
                  className="group flex min-w-0 items-start gap-3 px-4 py-3 transition-colors duration-150 hover:bg-foreground/[0.04] motion-reduce:transition-none"
                  data-testid={`governance-action-${issue.id}`}
                >
                  <span aria-hidden="true" className={cn('mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full', ISSUE_DOT[issue.severity] ?? 'bg-transparent')} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-meta font-[450] text-foreground">{issue.title}</div>
                    {issue.kind ? (
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {t(`governance.healthAudit.issueKinds.${issue.kind}`)}
                        {issue.similarityScore !== undefined ? ` · ${t('governance.healthAudit.similarityScore', { score: issue.similarityScore.toFixed(2) })}` : null}
                        {issue.requiresVerification ? ` · ${t('governance.healthAudit.reviewRequired')}` : null}
                      </p>
                    ) : issue.description ? (
                      <p className="mt-0.5 line-clamp-2 text-xs leading-5 text-muted-foreground">{issue.description}</p>
                    ) : null}
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {[category, pages > 0 ? t('governance.affectedPages', { count: pages }) : null].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {issue.handoff ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7 rounded-[var(--radius-sm)] px-2 text-2xs font-[450] shadow-none"
                        onClick={() => handoffGovernanceIssue(issue, onOpenLifecycle)}
                        data-testid={`governance-handoff-${issue.id}`}
                      >
                        {t(`governance.healthAudit.handoff.${issue.handoff.recommendedFlow}`)}
                      </Button>
                    ) : null}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 shrink-0 text-muted-foreground opacity-0 transition-opacity duration-150 hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100 group-focus-within:opacity-100 motion-reduce:transition-none"
                      onClick={() => dismissGovernanceIssue(issue.id)}
                      aria-label={t('governance.dismissIssue')}
                      data-testid={`governance-dismiss-${issue.id}`}
                    >
                      <X className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </KnowledgeSurface>
        ) : !governanceRunning ? (
          <p className="mt-6 text-meta text-muted-foreground" data-testid="knowledge-governance-empty">{t('governance.allClearHint')}</p>
        ) : null}
      </div>
    </KnowledgePage>
  );
}
