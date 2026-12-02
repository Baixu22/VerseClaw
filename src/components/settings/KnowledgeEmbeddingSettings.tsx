import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  SettingsButton,
  SettingsInput,
  SettingsRow,
  SettingsSection,
  SettingsStackRow,
} from '@/components/settings/primitives';
import { hostApi } from '@/lib/host-api';
import type { KnowledgeEmbeddingSelection, KnowledgeEmbeddingStatus, KnowledgeEmbeddingStatusResult } from '@shared/knowledge/embedding';

export function KnowledgeEmbeddingSettings() {
  const { t } = useTranslation('settings');
  const [selection, setSelection] = useState<KnowledgeEmbeddingSelection>({ mode: 'remote', providerRef: 'siliconflow' });
  const [status, setStatus] = useState<KnowledgeEmbeddingStatus>();
  const [error, setError] = useState<string>();
  const [pollError, setPollError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const selectionEdited = useRef(false);
  const apply = useCallback((result: KnowledgeEmbeddingStatusResult) => {
    if (result.success && result.embedding) { setStatus(result.embedding); setError(undefined); }
    else setError(result.error || t('embedding.failed'));
  }, [t]);
  useEffect(() => {
    let active = true;
    let pending = false;
    const refresh = async () => {
      if (pending) return;
      pending = true;
      try {
        const result = await hostApi.knowledge.embeddingStatus();
        if (active) {
          if (result.success && result.embedding) {
            setStatus(result.embedding); setPollError(undefined); setLoaded(true);
            if (!selectionEdited.current && result.embedding.mode !== 'disabled') {
              const mode = result.embedding.mode;
              const providerRef = result.embedding.providerRef;
              setSelection(current => ({ mode, providerRef: mode === 'remote' ? providerRef ?? current.providerRef : current.providerRef }));
            }
          }
          else setPollError(result.error || t('embedding.failed'));
        }
      } catch { if (active) setPollError(t('embedding.failed')); }
      finally { pending = false; }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 2000);
    return () => { active = false; window.clearInterval(timer); };
  }, [t]);
  const run = async (operation: () => Promise<KnowledgeEmbeddingStatusResult>) => {
    setBusy(true);
    try { const result = await operation(); apply(result); if (result.success) selectionEdited.current = false; }
    catch { setError(t('embedding.failed')); }
    finally { setBusy(false); }
  };
  const working = status?.status === 'installing' || status?.status === 'warming';
  const currentState = status?.status || 'unavailable';
  const pillTone = currentState === 'ready' ? 'is-ok' : currentState === 'unavailable' ? 'is-bad' : 'is-idle';

  return (
    <SettingsSection
      testId="knowledge-embedding-settings"
      title={t('embedding.title')}
      description={t('embedding.description')}
      action={(
        <span
          data-testid="embedding-status"
          data-state={currentState}
          aria-live="polite"
          className={`sp-state-pill ${pillTone}`}
        >
          <span className="sp-state-dot" />
          {t('embedding.statusLabel')}: {t(`embedding.states.${currentState}`)}
          {status?.model ? ` · ${status.model}${status.dimensions ? ` (${status.dimensions})` : ''}` : ''}
        </span>
      )}
    >
      <SettingsRow
        title={t('embedding.mode')}
        control={(
          <select
            data-testid="embedding-mode"
            aria-label={t('embedding.mode')}
            className="sp-native-select"
            value={selection.mode}
            disabled={busy || working || !loaded}
            onChange={(event) => {
              selectionEdited.current = true;
              setSelection({ ...selection, mode: event.target.value as 'local' | 'remote' });
            }}
          >
            <option value="local">{t('embedding.local')}</option>
            <option value="remote">{t('embedding.remote')}</option>
          </select>
        )}
      />
      {selection.mode === 'remote' && (
        <SettingsRow
          title={t('embedding.provider')}
          control={(
            <SettingsInput
              wide
              testId="embedding-provider"
              ariaLabel={t('embedding.provider')}
              value={selection.providerRef || ''}
              disabled={busy || working || !loaded}
              onChange={(providerRef) => {
                selectionEdited.current = true;
                setSelection({ ...selection, providerRef });
              }}
            />
          )}
        />
      )}
      <SettingsStackRow>
        <div className="sp-row-cluster sp-row-cluster--start">
          <SettingsButton variant="primary" testId="embedding-configure" disabled={busy || working || !loaded} onClick={() => void run(() => hostApi.knowledge.embeddingConfigure(selection))}>
            {t('embedding.configure')}
          </SettingsButton>
          <SettingsButton testId="embedding-retry" disabled={busy || working || !status || status.mode === 'disabled'} onClick={() => void run(() => hostApi.knowledge.embeddingRetry())}>
            {t('embedding.retry')}
          </SettingsButton>
          <SettingsButton testId="embedding-cancel" disabled={busy || !working} onClick={() => void run(() => hostApi.knowledge.embeddingCancel())}>
            {t('embedding.cancel')}
          </SettingsButton>
          <SettingsButton variant="danger" testId="embedding-disable" disabled={busy || !status || status.mode === 'disabled'} onClick={() => void run(() => hostApi.knowledge.embeddingDisable())}>
            {t('embedding.disable')}
          </SettingsButton>
        </div>
        {status?.progress && <progress className="w-full" value={status.progress.bytes} max={status.progress.total} aria-label={t('embedding.progress')} />}
        {(error || pollError || status?.error) && (
          <p role="alert" className="text-xs text-red-700 dark:text-red-300">{error || pollError || t('embedding.failed')}</p>
        )}
      </SettingsStackRow>
    </SettingsSection>
  );
}
