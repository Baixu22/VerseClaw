import { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw, RadioTower, ShieldCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { SettingsButton, SettingsSection, SettingsStackRow } from '@/components/settings/primitives';
import { hostApi } from '@/lib/host-api';
import { toUserMessage } from '@/lib/error-message';
import { cn } from '@/lib/utils';

type AgentDevWorkbenchSnapshot = {
  evidence: Awaited<ReturnType<typeof hostApi.agentDev.workbenchEvidence>>['evidence'];
  status: Awaited<ReturnType<typeof hostApi.agentDev.status>>;
  trace: Awaited<ReturnType<typeof hostApi.agentDev.traceTimeline>>;
  cost: Awaited<ReturnType<typeof hostApi.agentDev.costReport>>;
  sandbox: Awaited<ReturnType<typeof hostApi.agentDev.skillSandboxReport>>;
  selector: Awaited<ReturnType<typeof hostApi.agentDev.selectorContract>>;
};

function statusTone(ok: boolean): string {
  return ok
    ? 'border-emerald-500/20 text-emerald-700 dark:text-emerald-400'
    : 'border-amber-500/30 text-amber-700 dark:text-amber-400';
}

function decisionTone(status: string | null): string {
  if (status === 'blocked') return 'text-red-700 dark:text-red-400';
  if (status === 'needs-full-gate') return 'text-amber-700 dark:text-amber-400';
  if (status === 'daily-loop-ok') return 'text-emerald-700 dark:text-emerald-400';
  return '';
}

export function AgentDevWorkbenchPanel() {
  const { t, i18n } = useTranslation('settings');
  const [snapshot, setSnapshot] = useState<AgentDevWorkbenchSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [recording, setRecording] = useState(false);

  const loadWorkbench = useCallback(async () => {
    setLoading(true);
    try {
      const [evidence, status, trace, cost, sandbox, selector] = await Promise.all([
        hostApi.agentDev.workbenchEvidence(),
        hostApi.agentDev.status(),
        hostApi.agentDev.traceTimeline({ limit: 25 }),
        hostApi.agentDev.costReport(),
        hostApi.agentDev.skillSandboxReport(),
        hostApi.agentDev.selectorContract(),
      ]);
      setSnapshot({
        evidence: evidence.evidence,
        status,
        trace,
        cost,
        sandbox,
        selector,
      });
    } catch (error) {
      toast.error(t('developer.agentDevWorkbench.loadFailed', { error: toUserMessage(error) || String(error) }));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadWorkbench();
  }, [loadWorkbench]);

  const recordScenario = useCallback(async () => {
    setRecording(true);
    try {
      const result = await hostApi.agentDev.recordScenario({
        slug: 'settings-developer-agent-dev-workbench',
        route: '/settings/developer',
        language: i18n.language,
        theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
        visibleState: {
          panel: 'agent-dev-workbench',
          scenarioCount: snapshot?.evidence.scenarioCount ?? null,
          contractGapCount: (
            (snapshot?.evidence.hostApi.missingFacadeActions.length ?? 0)
            + (snapshot?.evidence.hostApi.missingServiceActions.length ?? 0)
          ),
        },
      });
      toast.success(t('developer.agentDevWorkbench.recorded', { path: result.artifactPath }));
      await loadWorkbench();
    } catch (error) {
      toast.error(t('developer.agentDevWorkbench.recordFailed', { error: toUserMessage(error) || String(error) }));
    } finally {
      setRecording(false);
    }
  }, [i18n.language, loadWorkbench, snapshot, t]);

  const gapCount = useMemo(() => {
    if (!snapshot) return 0;
    return snapshot.evidence.hostApi.missingFacadeActions.length
      + snapshot.evidence.hostApi.missingServiceActions.length;
  }, [snapshot]);

  const artifactEntries = snapshot
    ? Object.entries(snapshot.evidence.artifactStatus) as Array<[keyof AgentDevWorkbenchSnapshot['evidence']['artifactStatus'], boolean]>
    : [];
  const contractEntries = snapshot
    ? Object.entries(snapshot.evidence.contracts) as Array<[keyof AgentDevWorkbenchSnapshot['evidence']['contracts'], boolean]>
    : [];

  return (
    <SettingsSection
      testId="settings-agent-dev-workbench"
      title={t('developer.agentDevWorkbench.title')}
      description={t('developer.agentDevWorkbench.description')}
      action={(
        <div className="sp-row-cluster">
          <SettingsButton
            onClick={() => void loadWorkbench()}
            disabled={loading}
            testId="settings-agent-dev-workbench-refresh"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
            {loading ? t('common:status.loading') : t('common:actions.refresh')}
          </SettingsButton>
          <SettingsButton
            onClick={() => void recordScenario()}
            disabled={recording || !snapshot}
            testId="settings-agent-dev-workbench-record"
          >
            <RadioTower className={cn('h-3.5 w-3.5', recording && 'animate-pulse')} />
            {recording ? t('common:status.running') : t('developer.agentDevWorkbench.record')}
          </SettingsButton>
        </div>
      )}
    >
      <SettingsStackRow>
        <div className="space-y-4">
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            <div className="sp-kpi-card" data-testid="settings-agent-dev-workbench-scenarios">
              <span className="sp-kpi-label uppercase">{t('developer.agentDevWorkbench.scenarios')}</span>
              <span className="sp-kpi-value">{snapshot?.evidence.scenarioCount ?? '-'}</span>
            </div>
            <div className="sp-kpi-card" data-testid="settings-agent-dev-workbench-contract-gaps">
              <span className="sp-kpi-label uppercase">{t('developer.agentDevWorkbench.contractGaps')}</span>
              <span className={cn('sp-kpi-value', gapCount > 0 && 'text-amber-700 dark:text-amber-400')}>
                {snapshot ? gapCount : '-'}
              </span>
            </div>
            <div className="sp-kpi-card" data-testid="settings-agent-dev-workbench-trace-events">
              <span className="sp-kpi-label uppercase">{t('developer.agentDevWorkbench.traceEvents')}</span>
              <span className="sp-kpi-value">{snapshot?.trace.events.length ?? '-'}</span>
            </div>
            <div className="sp-kpi-card" data-testid="settings-agent-dev-workbench-total-tokens">
              <span className="sp-kpi-label uppercase">{t('developer.agentDevWorkbench.totalTokens')}</span>
              <span className="sp-kpi-value">{snapshot?.cost.report.totals.totalTokens ?? '-'}</span>
            </div>
          </div>

          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            <div className="sp-kpi-card" data-testid="settings-agent-dev-workbench-evidence-age">
              <span className="sp-kpi-label uppercase">{t('developer.agentDevWorkbench.evidenceAge')}</span>
              <span className={cn(
                'sp-kpi-value',
                snapshot
                  && snapshot.evidence.evidenceAgeHours != null
                  && (snapshot.evidence.maxEvidenceAgeHours == null || snapshot.evidence.evidenceAgeHours > snapshot.evidence.maxEvidenceAgeHours)
                  && 'text-red-700 dark:text-red-400',
              )}>
                {snapshot
                  ? (snapshot.evidence.evidenceAgeHours == null
                    ? t('developer.agentDevWorkbench.unavailable')
                    : `${snapshot.evidence.evidenceAgeHours.toFixed(1)}h`)
                  : '-'}
              </span>
              {snapshot && snapshot.evidence.maxEvidenceAgeHours != null && (
                <p className="text-tiny text-muted-foreground">
                  {t('developer.agentDevWorkbench.evidenceWindow', { hours: snapshot.evidence.maxEvidenceAgeHours })}
                </p>
              )}
            </div>
            <div className="sp-kpi-card" data-testid="settings-agent-dev-workbench-decision">
              <span className="sp-kpi-label uppercase">{t('developer.agentDevWorkbench.decisionStatus')}</span>
              <span className={cn('sp-kpi-value sp-kpi-value--compact', snapshot && decisionTone(snapshot.evidence.decisionStatus))}>
                {snapshot
                  ? (snapshot.evidence.decisionStatus ?? t('developer.agentDevWorkbench.unavailable'))
                  : '-'}
              </span>
            </div>
            <div className="sp-kpi-card sm:col-span-2" data-testid="settings-agent-dev-workbench-required-gates">
              <span className="sp-kpi-label uppercase">{t('developer.agentDevWorkbench.requiredGates')}</span>
              {snapshot && snapshot.evidence.requiredFullGates.length > 0 ? (
                <ul className="space-y-0.5 text-xs text-muted-foreground">
                  {snapshot.evidence.requiredFullGates.map((command) => (
                    <li key={command} className="truncate font-mono">{command}</li>
                  ))}
                </ul>
              ) : (
                <span className="sp-kpi-value sp-kpi-value--compact">
                  {snapshot ? t('developer.agentDevWorkbench.requiredGatesNone') : '-'}
                </span>
              )}
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="space-y-2">
              <p className="text-xs font-medium text-foreground/80">{t('developer.agentDevWorkbench.contracts')}</p>
              <div className="flex flex-wrap gap-1.5">
                {contractEntries.map(([key, ok]) => (
                  <Badge key={key} variant="outline" className={cn('rounded-full', statusTone(ok))}>
                    <ShieldCheck className="mr-1 h-3 w-3" />
                    {t(`developer.agentDevWorkbench.contractLabels.${key}`)}
                  </Badge>
                ))}
              </div>
            </div>
            <div className="space-y-2">
              <p className="text-xs font-medium text-foreground/80">{t('developer.agentDevWorkbench.artifacts')}</p>
              <div className="flex flex-wrap gap-1.5">
                {artifactEntries.map(([key, ok]) => (
                  <Badge key={key} variant="outline" className={cn('rounded-full', statusTone(ok))}>
                    {t(`developer.agentDevWorkbench.artifactLabels.${key}`)}
                  </Badge>
                ))}
              </div>
            </div>
          </div>

          {snapshot && (
            <div className="grid gap-2.5 text-xs md:grid-cols-3">
              {(['fastPr', 'fullLocal', 'nightlyRelease'] as const).map((gate) => (
                <div key={gate} className="rounded-[var(--radius-md)] border border-[var(--sp-hairline)] bg-[var(--sp-fill-3)] p-3">
                  <p className="mb-1.5 font-medium text-foreground/85">
                    {t(`developer.agentDevWorkbench.gates.${gate}`)}
                  </p>
                  <ul className="space-y-1 text-muted-foreground">
                    {snapshot.evidence.gateCommands[gate].map((command) => (
                      <li key={command} className="truncate font-mono text-[11px]">{command}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}

          {snapshot && (
            <p className="text-tiny text-muted-foreground" data-testid="settings-agent-dev-workbench-diagnostics">
              {t('developer.agentDevWorkbench.diagnostics', {
                mockCalls: snapshot.status.mockReplay.callCount,
                sandboxEffects: snapshot.sandbox.report.effects.length,
                selectorSurfaces: snapshot.selector.requiredSurfaces.length,
              })}
            </p>
          )}
        </div>
      </SettingsStackRow>
    </SettingsSection>
  );
}
