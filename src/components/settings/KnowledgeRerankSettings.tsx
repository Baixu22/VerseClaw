import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  SettingsButton,
  SettingsInput,
  SettingsRow,
  SettingsSection,
  SettingsStackRow,
} from '@/components/settings/primitives';
import { hostApi } from '@/lib/host-api';
import { RERANK_MODEL_MANIFEST, type KnowledgeRerankSelection, type KnowledgeRerankStatus } from '@shared/knowledge/rerank';

export function KnowledgeRerankSettings() {
  const { t } = useTranslation('settings');
  const [selection, setSelection] = useState<KnowledgeRerankSelection>({ mode: 'remote', providerRef: 'siliconflow', model: RERANK_MODEL_MANIFEST[0].model });
  const [status, setStatus] = useState<KnowledgeRerankStatus>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const edited = useRef(false);
  useEffect(() => {
    let active = true;
    const refresh = async () => {
      const result = await hostApi.knowledge.rerankStatus();
      if (!active) return;
      if (result.success && result.rerank) {
        setStatus(result.rerank);
        if (!edited.current && result.rerank.mode !== 'disabled') setSelection({ mode: result.rerank.mode,
          providerRef: result.rerank.providerRef, model: result.rerank.model, endpoint: result.rerank.endpoint });
      } else setError(result.error || t('rerank.failed'));
    };
    void refresh();
    return () => { active = false; };
  }, [t]);
  const run = async (operation: () => Promise<Awaited<ReturnType<typeof hostApi.knowledge.rerankStatus>>>) => {
    setBusy(true);
    try {
      const result = await operation();
      if (result.success && result.rerank) { setStatus(result.rerank); setError(undefined); edited.current = false; }
      else setError(result.error || t('rerank.failed'));
    } catch { setError(t('rerank.failed')); }
    finally { setBusy(false); }
  };
  const currentState = status?.status || 'unavailable';
  const pillTone = currentState === 'ready' ? 'is-ok' : currentState === 'unavailable' ? 'is-bad' : 'is-idle';

  return (
    <SettingsSection
      testId="knowledge-rerank-settings"
      title={t('rerank.title')}
      description={t('rerank.description')}
      action={(
        <span
          data-testid="rerank-status"
          data-state={currentState}
          aria-live="polite"
          className={`sp-state-pill ${pillTone}`}
        >
          <span className="sp-state-dot" />
          {t('rerank.status')}: {t(`rerank.states.${currentState}`)}
          {status?.model ? ` · ${status.model}` : ''}
        </span>
      )}
    >
      <SettingsRow
        title={t('rerank.mode')}
        control={(
          <select
            data-testid="rerank-mode"
            aria-label={t('rerank.mode')}
            className="sp-native-select"
            value={selection.mode}
            disabled={busy}
            onChange={(event) => {
              edited.current = true;
              setSelection({ ...selection, mode: event.target.value as 'local' | 'remote' });
            }}
          >
            <option value="local">{t('rerank.local')}</option>
            <option value="remote">{t('rerank.remote')}</option>
          </select>
        )}
      />
      <SettingsRow
        title={t('rerank.model')}
        control={(
          <select
            data-testid="rerank-model"
            aria-label={t('rerank.model')}
            className="sp-native-select max-w-[260px]"
            value={selection.model}
            disabled={busy}
            onChange={(event) => {
              edited.current = true;
              setSelection({ ...selection, model: event.target.value });
            }}
          >
            {RERANK_MODEL_MANIFEST.map((entry) => (
              <option key={entry.model} value={entry.model}>{entry.model}</option>
            ))}
          </select>
        )}
      />
      {selection.mode === 'remote' ? (
        <SettingsRow
          title={t('rerank.provider')}
          control={(
            <SettingsInput
              wide
              testId="rerank-provider"
              ariaLabel={t('rerank.provider')}
              value={selection.providerRef || ''}
              disabled={busy}
              onChange={(providerRef) => {
                edited.current = true;
                setSelection({ ...selection, providerRef });
              }}
            />
          )}
        />
      ) : (
        <SettingsRow
          title={t('rerank.endpoint')}
          control={(
            <SettingsInput
              wide
              testId="rerank-endpoint"
              ariaLabel={t('rerank.endpoint')}
              value={selection.endpoint || ''}
              placeholder="http://127.0.0.1:9931"
              disabled={busy}
              onChange={(endpoint) => {
                edited.current = true;
                setSelection({ ...selection, endpoint });
              }}
            />
          )}
        />
      )}
      <SettingsStackRow>
        <div className="sp-row-cluster sp-row-cluster--start">
          <SettingsButton variant="primary" testId="rerank-configure" disabled={busy} onClick={() => void run(() => hostApi.knowledge.rerankConfigure(selection))}>
            {t('rerank.configure')}
          </SettingsButton>
          <SettingsButton testId="rerank-retry" disabled={busy || !status || status.mode === 'disabled'} onClick={() => void run(() => hostApi.knowledge.rerankRetry())}>
            {t('rerank.retry')}
          </SettingsButton>
          <SettingsButton testId="rerank-cancel" disabled={busy || !status || status.mode === 'disabled'} onClick={() => void run(() => hostApi.knowledge.rerankCancel())}>
            {t('rerank.cancel')}
          </SettingsButton>
          <SettingsButton variant="danger" testId="rerank-disable" disabled={busy || !status || status.mode === 'disabled'} onClick={() => void run(() => hostApi.knowledge.rerankDisable())}>
            {t('rerank.disable')}
          </SettingsButton>
        </div>
        {(error || status?.error) && (
          <p role="alert" className="text-xs text-red-700 dark:text-red-300">{error || t('rerank.failed')}</p>
        )}
      </SettingsStackRow>
    </SettingsSection>
  );
}
