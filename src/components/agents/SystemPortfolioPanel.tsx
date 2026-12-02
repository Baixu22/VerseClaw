import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  ChevronRight,
  CircleAlert,
  Folder,
  RefreshCw,
} from 'lucide-react';
import {
  SettingsBanner,
  SettingsButton,
  SettingsCard,
  SettingsRow,
  SettingsSearchInput,
  SettingsStackRow,
  WorkspaceSettingsSurface,
} from '@/components/settings/primitives';
import { cn } from '@/lib/utils';
import { useSystemPortfolioStore } from '@/stores/system-portfolio';
import { hostApi } from '@/lib/host-api';
import { hostEvents } from '@/lib/host-events';
import type { SystemControlState } from '@shared/types/system-control';
import type { SystemProjectSnapshot } from '@shared/types/system-portfolio';
import type { AutonomySessionScope } from '@shared/types/identity-scope';
import { ProjectConfigurationPanel } from './ProjectConfigurationPanel';
import { SessionCollaborationPanel } from './SessionCollaborationPanel';

export function SystemPortfolioPanel() {
  const { t, i18n } = useTranslation('agents');
  const [search, setSearch] = useSearchParams();
  const filter = search.get('q') ?? '';
  const { entries, loading, unavailable, refresh } = useSystemPortfolioStore();
  const [control, setControl] = useState<SystemControlState | null>(null);
  const [controlBusy, setControlBusy] = useState(false);
  const [controlError, setControlError] = useState(false);
  const [dispatches, setDispatches] = useState<Record<string, string>>({});
  const [collaborationScope, setCollaborationScope] = useState<AutonomySessionScope>();

  useEffect(() => {
    let revision = 0;
    const read = async (invalidate = true) => {
      const token = ++revision;
      if (invalidate) setCollaborationScope(undefined);
      try {
        const result = await hostApi.sessions.collaborationSender();
        if (token === revision) {
          setCollaborationScope((previous) => (
            JSON.stringify(previous) === JSON.stringify(result.source?.scope)
              ? previous
              : result.source?.scope
          ));
        }
      } catch {
        if (token === revision) setCollaborationScope(undefined);
      }
    };
    const navigation = hostEvents.onWorkspaceNavigationChanged(() => { void read(); });
    const reconnect = hostEvents.onGatewayStatus((status) => { if (status.state === 'running') void read(); });
    const sessions = hostEvents.onGatewayNotification((event) => {
      if (event.method?.startsWith('sessions.') || event.method?.startsWith('session.')) void read(false);
    });
    void read();
    return () => {
      revision += 1;
      navigation();
      reconnect();
      sessions();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void refresh();
    void hostApi.workspaces.systemControl()
      .then((state) => { if (!cancelled) setControl(state); })
      .catch(() => { if (!cancelled) setControlError(true); });
    return () => { cancelled = true; };
  }, [refresh]);

  const refreshAll = async () => {
    void refresh();
    try {
      setControl(await hostApi.workspaces.systemControl());
      setControlError(false);
    } catch {
      setControlError(true);
    }
  };

  const pause = async () => {
    if (!control) return;
    setControlBusy(true);
    try {
      setControl(await hostApi.workspaces.setSystemControl({
        paused: !control.paused,
        expectedRevision: control.revision,
        requestId: crypto.randomUUID(),
      }));
      setControlError(false);
    } catch {
      setControlError(true);
    } finally {
      setControlBusy(false);
    }
  };

  const dispatch = async (snapshot: SystemProjectSnapshot) => {
    if (!control || !snapshot.plan?.nextTaskNodeId || !snapshot.coordinator.sessionKey || !snapshot.coordinator.generation) return;
    setDispatches((rows) => ({ ...rows, [snapshot.workspaceId]: 'pending' }));
    try {
      const result = await hostApi.sessions.dispatchSystemProject({
        workspaceId: snapshot.workspaceId,
        sessionKey: snapshot.coordinator.sessionKey,
        expectedSessionGeneration: snapshot.coordinator.generation,
        planId: snapshot.plan.taskNodeId,
        expectedRevision: snapshot.plan.revision,
        expectedChildId: snapshot.plan.nextTaskNodeId,
        expectedPolicyRevision: control.revision,
      });
      setDispatches((rows) => ({ ...rows, [snapshot.workspaceId]: result.status }));
    } catch {
      setDispatches((rows) => ({ ...rows, [snapshot.workspaceId]: 'outcome-unknown' }));
    } finally {
      await refreshAll();
    }
  };

  const projects = Object.values(entries).filter((entry) => (
    entry.profile.name.toLocaleLowerCase().includes(filter.toLocaleLowerCase())
  ));
  const searchParams = new URLSearchParams(window.location.search);
  const isSystemPreview = searchParams.get('mock') === '1' && searchParams.get('systemPreview') === '1';
  const systemStatusKey = !control || controlError
    ? 'controlUnknown'
    : control.paused
      ? 'systemPaused'
      : 'systemRunning';
  const systemDotClass = controlError || !control
    ? 'bg-[var(--sp-text-placeholder)]'
    : control.paused
      ? 'bg-amber-500'
      : 'bg-emerald-500';

  return (
    <WorkspaceSettingsSurface
      title={t('portfolio.title')}
      description={t(isSystemPreview ? 'portfolio.preview' : 'portfolio.readOnly')}
      contentTestId="system-portfolio"
      contentScope="system"
      actions={(
        <SettingsButton onClick={() => void refreshAll()} testId="portfolio-refresh">
          <RefreshCw className={cn(loading && 'animate-spin motion-reduce:animate-none')} aria-hidden="true" />
          {t('portfolio.refresh')}
        </SettingsButton>
      )}
    >
      <section
        className="sp-section"
        data-testid="system-global-control"
        aria-labelledby="system-global-control-title"
      >
        <SettingsCard>
          <SettingsRow
            title={(
              <span
                id="system-global-control-title"
                data-testid="system-global-control-title"
                className="sp-row-title-line"
              >
                <span className={cn('sp-state-dot', systemDotClass)} aria-hidden="true" />
                <span>{t('portfolio.systemControlTitle')}</span>
              </span>
            )}
            description={(
              <span role="status" data-testid="system-control-state">
                {t(`portfolio.${systemStatusKey}`)}
              </span>
            )}
            control={(
              <SettingsButton
                variant={control?.paused ? 'primary' : 'secondary'}
                testId="system-pause"
                disabled={!control || controlBusy}
                onClick={() => void pause()}
              >
                {t(control?.paused ? 'portfolio.resumeSystem' : 'portfolio.pauseSystem')}
              </SettingsButton>
            )}
          />
          {control?.paused ? (
            <SettingsStackRow>
              <p className="text-xs leading-5 text-[var(--sp-text-secondary)]" data-testid="system-in-flight-policy">
                {t('portfolio.inFlightPolicy')}
              </p>
            </SettingsStackRow>
          ) : null}
        </SettingsCard>
      </section>

      {controlError ? (
        <div role="alert">
          <SettingsBanner>{t('portfolio.controlError')}</SettingsBanner>
        </div>
      ) : null}
      {loading && projects.length === 0 ? (
        <p role="status" className="mb-4 text-xs text-[var(--sp-text-secondary)]">{t('portfolio.loading')}</p>
      ) : null}
      {unavailable ? (
        <div role="status">
          <SettingsBanner>{t('portfolio.listUnavailable')}</SettingsBanner>
        </div>
      ) : null}

      {!isSystemPreview ? (
        <div className="mb-8">
          <SessionCollaborationPanel requester={collaborationScope} />
        </div>
      ) : null}

      <section aria-label={t('portfolio.projects')} data-testid="system-projects" className="sp-section">
        <div className="sp-section-head">
          <div className="sp-section-head-text">
            <h2 className="sp-section-title">
              {loading && projects.length === 0
                ? t('portfolio.projects')
                : t('portfolio.projectsCount', { count: projects.length })}
            </h2>
          </div>
          <div className="sp-section-action w-full sm:w-56">
            <SettingsSearchInput
              className="w-full"
              value={filter}
              placeholder={t('portfolio.filter')}
              ariaLabel={t('portfolio.filter')}
              clearLabel={t('common:actions.clear', 'Clear')}
              testId="portfolio-filter"
              onChange={(nextValue) => {
                const next = new URLSearchParams(search);
                if (nextValue) next.set('q', nextValue);
                else next.delete('q');
                setSearch(next, { replace: true });
              }}
            />
          </div>
        </div>

        {!loading && !unavailable && projects.length === 0 ? (
          <SettingsCard>
            <SettingsRow title={t('portfolio.empty')} />
          </SettingsCard>
        ) : null}

        <div className="space-y-4">
          {projects.map(({ profile, snapshot, loading: reading, unavailable: failed }) => {
            const canOpen = !failed && snapshot && ['ready', 'paused'].includes(snapshot.coordinator.state);
            const doneCount = snapshot?.plan ? snapshot.plan.tasks.filter((task) => task.state === 'done').length : 0;
            const totalCount = snapshot?.plan ? snapshot.plan.tasks.length : 0;
            const progressPct = totalCount > 0 ? Math.min(100, Math.round((doneCount / totalCount) * 100)) : 0;
            const observedActiveSlots = snapshot
              ? snapshot.resources.observations.reduce((sum, entry) => sum + entry.activeSlots, 0)
              : 0;
            const coordinatorPillClass = snapshot?.coordinator.state === 'ready'
              ? 'is-ok'
              : snapshot?.coordinator.state === 'paused'
                ? 'is-warn'
                : 'is-idle';

            return (
              <article
                key={profile.id}
                className="sp-card"
                data-testid={`portfolio-project-${profile.id}`}
                data-state={reading ? 'loading' : failed ? 'unavailable' : 'observed'}
              >
                <div className="sp-row">
                  <div className="sp-row-label">
                    <h3 className="m-0 text-[13px] font-medium leading-[1.43] text-[var(--sp-text)]">
                      <span className="sp-row-title-line">
                        <Folder aria-hidden="true" />
                        {canOpen && !isSystemPreview ? (
                          <Link
                            className="sp-inline-link rounded-sm text-[var(--sp-text)] hover:text-[var(--sp-link)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                            data-testid={`portfolio-open-${profile.id}`}
                            to={`/projects/${encodeURIComponent(profile.id)}`}
                          >
                            {profile.name}
                          </Link>
                        ) : (
                          <span>{profile.name}</span>
                        )}
                      </span>
                    </h3>
                    {reading ? (
                      <small role="status">{t('portfolio.loading')}</small>
                    ) : null}
                    {failed ? (
                      <small role="status" className="text-amber-700 dark:text-amber-400">
                        {t(snapshot ? 'portfolio.stale' : 'portfolio.unavailable')}
                      </small>
                    ) : null}
                  </div>
                  {snapshot ? (
                    <div className="sp-row-control">
                      <span
                        className={cn('sp-state-pill', coordinatorPillClass)}
                        title={t('portfolio.coordinator')}
                        data-testid={`portfolio-coordinator-state-${profile.id}`}
                      >
                        <span className="sp-state-dot" aria-hidden="true" />
                        {t(`portfolio.coordinatorState.${snapshot.coordinator.state}`)}
                      </span>
                    </div>
                  ) : null}
                </div>

                {snapshot ? (
                  <>
                    <SettingsStackRow>
                      <div className="flex min-w-0 flex-col justify-between gap-3 sm:flex-row sm:items-start">
                        <div className="min-w-0 flex-1 space-y-1">
                          {snapshot.plan ? (
                            <>
                              <p className="break-words text-[13px] font-medium leading-5 text-[var(--sp-text)]" data-testid={`portfolio-goal-${profile.id}`}>
                                {snapshot.plan.objective}
                              </p>
                              {snapshot.plan.nextAction ? (
                                <p className="break-words text-xs leading-4 text-[var(--sp-text-secondary)]">
                                  {t('portfolio.nextAction')}: {snapshot.plan.nextAction}
                                </p>
                              ) : null}
                            </>
                          ) : (
                            <p className="text-xs leading-4 text-[var(--sp-text-secondary)]">{t('portfolio.noPlan')}</p>
                          )}
                        </div>

                        {!isSystemPreview && snapshot.plan ? (
                          <div className="sp-row-cluster shrink-0">
                            <SettingsButton
                              testId={`portfolio-dispatch-${profile.id}`}
                              disabled={
                                !control
                                || control.paused
                                || reading
                                || failed
                                || snapshot.coordinator.state !== 'ready'
                                || !snapshot.plan.nextTaskNodeId
                                || dispatches[profile.id] === 'pending'
                              }
                              onClick={() => void dispatch(snapshot)}
                            >
                              {t('portfolio.runNext')}
                            </SettingsButton>
                            {dispatches[profile.id] ? (
                              <span role="status" className="text-xs text-[var(--sp-text-secondary)]" data-testid={`portfolio-dispatch-status-${profile.id}`}>
                                {t(`portfolio.dispatchStatus.${dispatches[profile.id]}`)}
                              </span>
                            ) : null}
                          </div>
                        ) : null}
                      </div>

                      {(snapshot.plan || snapshot.resources.activeTaskClaims !== null || (snapshot.resources.pendingEffects ?? 0) > 0 || snapshot.resources.observations.length > 0) ? (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-0.5 text-xs text-[var(--sp-text-secondary)]">
                          {snapshot.plan ? (
                            <span className="inline-flex items-center gap-2">
                              {totalCount > 0 ? (
                                <span aria-hidden="true" className="sp-kpi-bar w-20">
                                  <i
                                    className={cn(
                                      doneCount >= totalCount
                                        ? 'bg-emerald-600 dark:bg-emerald-400'
                                        : 'bg-[var(--sp-text)]',
                                    )}
                                    style={{ width: `${progressPct}%` }}
                                  />
                                </span>
                              ) : null}
                              {isSystemPreview ? (
                                <span className="text-xs text-[var(--sp-text-secondary)]">
                                  {t('portfolio.tasks', { done: doneCount, total: totalCount })}
                                </span>
                              ) : (
                                <Link
                                  className="sp-inline-link rounded-sm text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                  to={`/task-ledger?workspaceId=${encodeURIComponent(profile.id)}&nodeId=${encodeURIComponent(snapshot.plan.taskNodeId)}`}
                                >
                                  {t('portfolio.tasks', { done: doneCount, total: totalCount })}
                                </Link>
                              )}
                            </span>
                          ) : null}
                          {snapshot.resources.activeTaskClaims !== null ? (
                            <span>
                              {t('portfolio.activeClaims')}: <strong className="font-medium tabular-nums text-[var(--sp-text)]">{snapshot.resources.activeTaskClaims}</strong>
                            </span>
                          ) : null}
                          {snapshot.resources.pendingEffects !== null && snapshot.resources.pendingEffects > 0 ? (
                            <span>
                              {t('portfolio.pendingEffects')}: <strong className="font-medium tabular-nums text-amber-700 dark:text-amber-400">{snapshot.resources.pendingEffects}</strong>
                            </span>
                          ) : null}
                          {snapshot.resources.observations.length > 0 ? (
                            <span>
                              {t('portfolio.resources')}: <strong className="font-medium tabular-nums text-[var(--sp-text)]">{observedActiveSlots}</strong>
                            </span>
                          ) : null}
                        </div>
                      ) : null}

                      {snapshot.plan && snapshot.plan.pendingDecisions.length > 0 ? (
                        <div className="mt-1 rounded-[var(--sp-radius-row)] bg-[var(--sp-banner-bg)] px-3 py-2.5 text-xs text-[var(--sp-banner-text)]">
                          <p className="flex items-center gap-1.5 font-medium">
                            <CircleAlert className="size-3.5 shrink-0" aria-hidden="true" />
                            {t('portfolio.decisions')}
                          </p>
                          <ul className="mt-1 list-disc space-y-1 pl-5 leading-5">
                            {snapshot.plan.pendingDecisions.map((decision, index) => (
                              <li key={index} className="break-words">{decision}</li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                    </SettingsStackRow>

                    <details className="group/evidence" data-testid={`portfolio-evidence-${profile.id}`}>
                      <summary className="sp-diag-toggle list-none [&::-webkit-details-marker]:hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                        <span>{t('portfolio.references')}</span>
                        <ChevronRight
                          className="size-3.5 shrink-0 transition-transform duration-150 group-open/evidence:rotate-90"
                          aria-hidden="true"
                        />
                      </summary>
                      <div className="space-y-2.5 px-4 pb-4 pt-1 text-xs text-[var(--sp-text-secondary)]">
                        <p>{t('portfolio.projectScope')}</p>
                        <p>{t('portfolio.observedAt', { time: new Date(snapshot.observedAt).toLocaleString(i18n.language) })}</p>
                        <div className="sp-diag-kv-grid !px-0 !pb-1">
                          <div className="sp-diag-kv">
                            <span>{t('portfolio.activeClaims')}</span>
                            <code>{snapshot.resources.activeTaskClaims ?? t('portfolio.unknown')}</code>
                          </div>
                          <div className="sp-diag-kv">
                            <span>{t('portfolio.pendingEffects')}</span>
                            <code>{snapshot.resources.pendingEffects ?? t('portfolio.unknown')}</code>
                          </div>
                          <div className="sp-diag-kv">
                            <span>{t('portfolio.cost')}</span>
                            <code>{snapshot.resources.costUsd ?? t('portfolio.unknown')}</code>
                          </div>
                          <div className="sp-diag-kv">
                            <span>{t('portfolio.resources')}</span>
                            <code>{snapshot.resources.observations.length ? observedActiveSlots : t('portfolio.unknown')}</code>
                          </div>
                          <div className="sp-diag-kv">
                            <span>{t('portfolio.session')}</span>
                            <code>{snapshot.coordinator.sessionKey ?? t('portfolio.unknown')}</code>
                          </div>
                          <div className="sp-diag-kv">
                            <span>{t('portfolio.generation')}</span>
                            <code>{snapshot.coordinator.generation ?? t('portfolio.unknown')}</code>
                          </div>
                        </div>
                        {snapshot.plan ? (
                          <p className="break-all font-mono text-[11px] text-[var(--sp-text)]">
                            {t('portfolio.task')}: {snapshot.plan.taskNodeId} · {t('portfolio.revision', { revision: snapshot.plan.revision })}
                          </p>
                        ) : null}
                        {snapshot.evidence.map((receipt) => (
                          <p key={receipt.receiptId} className="break-all font-mono text-[11px] text-[var(--sp-text)]">
                            {receipt.taskNodeId} · {receipt.receiptId} · {receipt.candidate} · {receipt.sha256}
                          </p>
                        ))}
                        {snapshot.evidence.length === 0 ? <p>{t('portfolio.noEvidence')}</p> : null}
                        {snapshot.resources.observations.map((entry) => (
                          <p key={entry.id} className="break-all font-mono text-[11px] text-[var(--sp-text)]">
                            {entry.owner} · {entry.id} · {entry.kind}
                          </p>
                        ))}
                      </div>
                    </details>

                    {!isSystemPreview ? (
                      <ProjectConfigurationPanel workspaceId={profile.id} ownerKey={snapshot.ownerKey} />
                    ) : null}
                  </>
                ) : null}
              </article>
            );
          })}
        </div>
      </section>
    </WorkspaceSettingsSurface>
  );
}
