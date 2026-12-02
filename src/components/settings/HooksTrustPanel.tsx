import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { HookTrustEntryView } from '@shared/host-api/contract';
import { hostApi } from '@/lib/host-api';
import { Badge } from '@/components/ui/badge';
import { SettingsButton, SettingsRow, SettingsSection } from '@/components/settings/primitives';
import { cn } from '@/lib/utils';

function shortHash(value: string | null): string {
  return value ? `${value.slice(0, 10)}…` : '—';
}

export function HooksTrustPanel() {
  const { t } = useTranslation('settings');
  const [hooks, setHooks] = useState<HookTrustEntryView[]>([]);
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const result = await hostApi.hooks.list();
      setHooks(result.hooks ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const update = useCallback(async (hookKey: string, patch: { trusted?: boolean; enabled?: boolean }) => {
    setLoading(true);
    try {
      const result = await hostApi.hooks.setTrusted({ hookKey, ...patch });
      setHooks(result.hooks ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  return (
    <SettingsSection
      testId="settings-hooks-trust-panel"
      title={t('sandbox.hooks.title')}
      description={t('sandbox.hooks.description')}
      action={(
        <SettingsButton onClick={() => void refresh()} disabled={loading}>
          <RefreshCw className={cn(loading && 'animate-spin')} />
          {t('sandbox.refresh')}
        </SettingsButton>
      )}
    >
      {hooks.length === 0 ? (
        <SettingsRow title={t('sandbox.hooks.empty')} />
      ) : hooks.map((hook) => (
        <SettingsRow
          key={hook.hookKey}
          testId={`settings-hook-${hook.hookKey}`}
          title={(
            <span className="sp-row-title-line">
              <span>{hook.name}</span>
              <Badge variant="outline" className="rounded-full text-2xs">{hook.source}</Badge>
              <span className={cn('sp-state-pill', hook.trustState === 'trusted' ? 'is-ok' : 'is-bad')}>
                <span className="sp-state-dot" />
                {hook.trustState}
              </span>
              {hook.managed ? <Badge variant="outline" className="rounded-full text-2xs">{t('sandbox.hooks.managed')}</Badge> : null}
            </span>
          )}
          description={(
            <>
              {hook.reason}
              <span className="sp-row-mono">sha256: {shortHash(hook.hash)}</span>
            </>
          )}
          control={(
            <div className="sp-row-cluster">
              {hook.source === 'openclaw-workspace' && (
                <SettingsButton
                  variant={hook.trustState === 'trusted' ? 'secondary' : 'primary'}
                  disabled={loading}
                  onClick={() => void update(hook.hookKey, { trusted: hook.trustState !== 'trusted' })}
                  testId={`settings-hook-trust-${hook.hookKey}`}
                >
                  {hook.trustState === 'trusted' ? t('sandbox.hooks.untrust') : t('sandbox.hooks.trust')}
                </SettingsButton>
              )}
              {!hook.managed && (
                <SettingsButton
                  disabled={loading}
                  onClick={() => void update(hook.hookKey, { enabled: !hook.enabled })}
                  testId={`settings-hook-enable-${hook.hookKey}`}
                >
                  {hook.enabled ? t('sandbox.hooks.disable') : t('sandbox.hooks.enable')}
                </SettingsButton>
              )}
            </div>
          )}
        />
      ))}
    </SettingsSection>
  );
}
