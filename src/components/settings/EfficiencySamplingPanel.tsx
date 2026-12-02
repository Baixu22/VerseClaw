import { useCallback, useEffect, useState } from 'react';
import { Activity, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import {
  SettingsButton,
  SettingsRow,
  SettingsSection,
  SettingsStackRow,
  SettingsSwitch,
} from '@/components/settings/primitives';
import { hostApi } from '@/lib/host-api';
import { toUserMessage } from '@/lib/error-message';
import { cn } from '@/lib/utils';
import type { RuntimeEfficiencyState } from '@shared/host-api/contract';

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const exponent = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** exponent;
  return `${exponent === 0 || value >= 10 ? Math.round(value) : value.toFixed(1)} ${units[exponent]}`;
}

/**
 * P2 #161: user-visible runtime efficiency sampling control.
 *
 * Reads only through host-api. The readout fails closed: before the first real
 * sample it shows an explicit "not sampled" state rather than a healthy-looking
 * zero, and it never estimates or interpolates a value.
 */
export function EfficiencySamplingPanel() {
  const { t } = useTranslation('settings');
  const [state, setState] = useState<RuntimeEfficiencyState | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    setLoadError(false);
    try {
      setState(await hostApi.efficiency.getState());
    } catch (error) {
      setState(null);
      setLoadError(true);
      toast.error(toUserMessage(error) || t('developer.efficiencySampling.loadFailed'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const toggle = useCallback(
    async (enabled: boolean) => {
      setSaving(true);
      try {
        setState(await hostApi.efficiency.setEnabled(enabled));
        toast.success(
          enabled ? t('developer.efficiencySampling.enabledToast') : t('developer.efficiencySampling.disabledToast'),
        );
      } catch (error) {
        toast.error(toUserMessage(error) || t('developer.efficiencySampling.saveFailed'));
        void refresh();
      } finally {
        setSaving(false);
      }
    },
    [refresh, t],
  );

  const summary = state?.summary ?? null;
  const latest = summary?.latest ?? null;
  const measured = Boolean(state?.measured && latest);
  const shed = state?.shed ?? null;
  const backgroundWork = state?.backgroundWork ?? null;
  const cpuBarWidth = latest ? Math.min(100, Math.max(4, Math.round(latest.cpuPercent))) : 0;
  const rssBarWidth = latest ? Math.min(100, Math.max(6, Math.round((latest.rssBytes / (1024 ** 3)) * 100))) : 0;

  return (
    <SettingsSection
      testId="settings-efficiency-sampling"
      title={(
        <span className="sp-row-title-line">
          <Activity aria-hidden="true" />
          {t('developer.efficiencySampling.title')}
          {measured && summary ? (
            <span className="sp-row-badge is-on" data-testid="settings-efficiency-sample-count">
              {t('developer.efficiencySampling.sampleCount', { count: summary.sampleCount })}
            </span>
          ) : null}
          {shed?.shedding ? (
            <Badge variant="secondary" className="rounded-full text-2xs" data-testid="settings-efficiency-shedding">
              {t('developer.efficiencySampling.shedding')}
            </Badge>
          ) : null}
        </span>
      )}
      action={(
        <SettingsButton
          onClick={() => void refresh()}
          disabled={loading || saving}
          testId="settings-efficiency-refresh"
          ariaLabel={t('developer.dcsProdFlags.refresh')}
        >
          <RefreshCw className={cn(loading && 'animate-spin')} />
          {t('developer.dcsProdFlags.refresh')}
        </SettingsButton>
      )}
    >
      <SettingsRow
        title={t('developer.efficiencySampling.title')}
        description={t('developer.efficiencySampling.description')}
        control={(
          <SettingsSwitch
            checked={state?.enabled ?? false}
            disabled={loading || saving || !state}
            onChange={(next) => {
              void toggle(next);
            }}
            ariaLabel={t('developer.efficiencySampling.toggleAria')}
            testId="settings-efficiency-toggle"
          />
        )}
      />

      <SettingsStackRow>
        {loadError ? (
          <p role="alert" className="text-xs text-red-700 dark:text-red-300">{t('developer.efficiencySampling.loadFailed')}</p>
        ) : measured && latest && summary ? (
          <div className="sp-kpi-grid">
            <div className="sp-kpi-card">
              <span className="sp-kpi-label">{t('developer.efficiencySampling.kpi.cpuLabel')}</span>
              <span className="sp-kpi-value" data-testid="settings-efficiency-cpu">
                {t('developer.efficiencySampling.cpu', { value: latest.cpuPercent.toFixed(1) })}
              </span>
              <div className="sp-kpi-bar" aria-hidden="true">
                <i style={{ width: `${cpuBarWidth}%`, background: 'var(--color-icon-accent)' }} />
              </div>
            </div>
            <div className="sp-kpi-card">
              <span className="sp-kpi-label">{t('developer.efficiencySampling.kpi.rssLabel')}</span>
              <span className="sp-kpi-value" data-testid="settings-efficiency-rss">
                {t('developer.efficiencySampling.rss', { value: formatBytes(latest.rssBytes) })}
              </span>
              <div className="sp-kpi-bar" aria-hidden="true">
                <i style={{ width: `${rssBarWidth}%`, background: 'var(--color-icon-success)' }} />
              </div>
            </div>
            <div className="sp-kpi-card">
              <span className="sp-kpi-label">{t('developer.efficiencySampling.kpi.backgroundLabel')}</span>
              <span className="sp-kpi-value sp-kpi-value--compact" data-testid="settings-efficiency-background-work">
                {backgroundWork
                  ? (backgroundWork.deferring
                    ? t('developer.efficiencySampling.backgroundDeferred', {
                        reason: backgroundWork.lastDeferReason ?? 'resource-pressure',
                      })
                    : t('developer.efficiencySampling.backgroundSummary', {
                        deferred: backgroundWork.deferredCount,
                        resumed: backgroundWork.resumeCount,
                      }))
                  : '—'}
              </span>
              <div className="sp-kpi-bar" aria-hidden="true">
                <i
                  style={{
                    width: backgroundWork?.deferring ? '65%' : '100%',
                    background: backgroundWork?.deferring ? 'var(--color-icon-warning)' : 'var(--color-icon-success)',
                  }}
                />
              </div>
            </div>
          </div>
        ) : (
          <p
            className="sp-banner info !m-0 text-xs"
            data-testid="settings-efficiency-not-sampled"
          >
            {state?.enabled === false
              ? t('developer.efficiencySampling.disabledHint')
              : t('developer.efficiencySampling.notSampled')}
          </p>
        )}
      </SettingsStackRow>
    </SettingsSection>
  );
}
