import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronRight } from 'lucide-react';
import { SettingsButton, SettingsInput } from '@/components/settings/primitives';
import { hostApi } from '@/lib/host-api';
import type {
  ProjectConfigurationApply,
  ProjectConfigurationPreview,
  ProjectConfigurationResult,
  ProjectConfigurationValues,
} from '@shared/project-configuration';

const keepRecovery = (result: ProjectConfigurationResult | null) => (
  result && ['pending', 'degraded'].includes(result.phase) ? result : null
);

export function ProjectConfigurationPanel({ workspaceId, ownerKey }: { workspaceId: string; ownerKey: string }) {
  const { t } = useTranslation('agents');
  const [model, setModel] = useState('');
  const [deny, setDeny] = useState('');
  const [context, setContext] = useState('');
  const [preview, setPreview] = useState<ProjectConfigurationPreview | null>(null);
  const [request, setRequest] = useState<ProjectConfigurationApply | null>(null);
  const [result, setResult] = useState<ProjectConfigurationResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const recoveryRequired = Boolean(keepRecovery(result));
  const scope = useRef('');
  scope.current = JSON.stringify([workspaceId, ownerKey]);

  const values = (v: ProjectConfigurationValues) => t('configuration.values', {
    model: v.modelRef ?? t('configuration.unavailable'),
    tools: v.denyTools.join(', ') || t('configuration.none'),
    tokens: v.contextTokens ?? t('configuration.unavailable'),
  });

  useEffect(() => {
    let cancelled = false;
    setPreview(null);
    setRequest(null);
    setResult(null);
    setBusy(false);
    setError('');
    void hostApi.workspaces.configurationOperations(workspaceId).then((operations) => {
      if (!cancelled) {
        setResult(
          operations.find((operation) => ['pending', 'degraded'].includes(operation.phase))
            ?? operations.at(-1)
            ?? null,
        );
      }
    }).catch(() => {
      if (!cancelled) setError('CONFIG_HISTORY_UNAVAILABLE');
    });
    return () => { cancelled = true; };
  }, [workspaceId, ownerKey]);

  const prepare = async () => {
    const identity = scope.current;
    setBusy(true);
    setError('');
    setResult(keepRecovery);
    try {
      const patch = {
        ...(model.trim() ? { modelRef: model.trim() } : {}),
        ...(deny.trim() ? { denyTools: deny.split(',').map((v) => v.trim()).filter(Boolean) } : {}),
        ...(context.trim() ? { contextTokens: Number(context) } : {}),
      };
      const input = { workspaceId, ownerKey, patch };
      const checked = await hostApi.workspaces.previewConfiguration(input);
      if (identity !== scope.current) return;
      setPreview(checked);
      setRequest({
        ...input,
        requestId: crypto.randomUUID(),
        digest: checked.digest,
        configRevision: checked.configRevision,
      });
    } catch (cause) {
      if (identity === scope.current) {
        setPreview(null);
        setRequest(null);
        setError(String(cause));
      }
    } finally {
      if (identity === scope.current) setBusy(false);
    }
  };

  const apply = async () => {
    const identity = scope.current;
    if (!request || recoveryRequired) return;
    setBusy(true);
    setError('');
    try {
      const value = await hostApi.workspaces.applyConfiguration(request);
      if (identity === scope.current) setResult(value);
    } catch (cause) {
      if (identity === scope.current) setError(String(cause));
    } finally {
      if (identity === scope.current) setBusy(false);
    }
  };

  const recover = async () => {
    if (!result) return;
    const identity = scope.current;
    setBusy(true);
    setError('');
    try {
      const recovered = await hostApi.workspaces.reconcileConfiguration({
        workspaceId,
        ownerKey,
        requestId: result.requestId,
      });
      if (identity === scope.current) {
        setResult(recovered);
        setPreview(null);
        setRequest(null);
      }
    } catch (cause) {
      if (identity === scope.current) setError(String(cause));
    } finally {
      if (identity === scope.current) setBusy(false);
    }
  };

  const field = (set: (value: string) => void, value: string) => {
    set(value);
    setPreview(null);
    setRequest(null);
    setResult(keepRecovery);
  };

  return (
    <details className="group/config" data-testid={`project-config-${workspaceId}`}>
      <summary className="sp-diag-toggle list-none [&::-webkit-details-marker]:hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
        <span>{t('configuration.title')}</span>
        <ChevronRight
          className="size-3.5 shrink-0 transition-transform duration-150 group-open/config:rotate-90"
          aria-hidden="true"
        />
      </summary>
      <div className="space-y-3 px-4 pb-4 pt-1">
        <p className="text-xs leading-4 text-[var(--sp-text-secondary)]">{t('configuration.policy')}</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="flex min-w-0 flex-col gap-1 text-xs text-[var(--sp-text-secondary)]">
            <span>{t('configuration.model')}</span>
            <SettingsInput
              full
              disabled={busy}
              value={model}
              ariaLabel={t('configuration.model')}
              onChange={(val) => field(setModel, val)}
              testId={`project-config-model-${workspaceId}`}
            />
          </label>
          <label className="flex min-w-0 flex-col gap-1 text-xs text-[var(--sp-text-secondary)]">
            <span>{t('configuration.tools')}</span>
            <SettingsInput
              full
              disabled={busy}
              value={deny}
              ariaLabel={t('configuration.tools')}
              onChange={(val) => field(setDeny, val)}
              testId={`project-config-tools-${workspaceId}`}
            />
          </label>
          <label className="flex min-w-0 flex-col gap-1 text-xs text-[var(--sp-text-secondary)]">
            <span>{t('configuration.context')}</span>
            <SettingsInput
              full
              inputMode="numeric"
              disabled={busy}
              value={context}
              ariaLabel={t('configuration.context')}
              onChange={(val) => field(setContext, val)}
              testId={`project-config-context-${workspaceId}`}
            />
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SettingsButton
            disabled={busy}
            onClick={() => void prepare()}
            testId={`project-config-preview-${workspaceId}`}
          >
            {t('configuration.preview')}
          </SettingsButton>
          <SettingsButton
            variant="primary"
            disabled={!request || busy || recoveryRequired}
            onClick={() => void apply()}
            testId={`project-config-apply-${workspaceId}`}
          >
            {t('configuration.apply')}
          </SettingsButton>
          {recoveryRequired && (
            <SettingsButton
              disabled={busy}
              onClick={() => void recover()}
              testId={`project-config-recover-${workspaceId}`}
            >
              {t('configuration.recover')}
            </SettingsButton>
          )}
        </div>
        {error && (
          <p role="alert" className="break-words text-xs text-amber-700 dark:text-amber-400">
            {t('configuration.error')}: {error.match(/CONFIG_[A-Z_]+/)?.[0] ?? t('configuration.unavailable')}
          </p>
        )}
        {(preview || result) && (
          <dl
            className="space-y-1.5 rounded-[var(--sp-radius-row)] border border-[var(--sp-hairline)] bg-[var(--sp-fill-3)] px-3 py-2.5 text-xs"
            data-testid={`project-config-values-${workspaceId}`}
          >
            <div className="grid gap-1 sm:grid-cols-[120px_minmax(0,1fr)] sm:gap-3">
              <dt className="text-[var(--sp-text-secondary)]">{t('configuration.desired')}</dt>
              <dd className="break-all font-mono text-[11.5px] text-[var(--sp-text)]">{values(result?.desired ?? preview!.desired)}</dd>
            </div>
            <div className="grid gap-1 sm:grid-cols-[120px_minmax(0,1fr)] sm:gap-3">
              <dt className="text-[var(--sp-text-secondary)]">{t('configuration.configured')}</dt>
              <dd className="break-all font-mono text-[11.5px] text-[var(--sp-text)]">
                {result ? (result.configured ? values(result.configured) : t('configuration.unverified')) : values(preview!.before)}
              </dd>
            </div>
            <div className="grid gap-1 sm:grid-cols-[120px_minmax(0,1fr)] sm:gap-3">
              <dt className="text-[var(--sp-text-secondary)]">{t('configuration.effective')}</dt>
              <dd className="break-all font-mono text-[11.5px] text-[var(--sp-text)]">
                {result?.effective ? values(result.effective) : t('configuration.unverified')}
              </dd>
            </div>
            <div className="grid gap-1 sm:grid-cols-[120px_minmax(0,1fr)] sm:gap-3">
              <dt className="text-[var(--sp-text-secondary)]">{t('configuration.generation')}</dt>
              <dd className="break-all font-mono text-[11.5px] text-[var(--sp-text)]">
                {result?.runtimeGeneration ?? t('configuration.unverified')}
              </dd>
            </div>
          </dl>
        )}
        {result && (
          <p role="status" className="text-xs text-[var(--sp-text-secondary)]" data-testid={`project-config-result-${workspaceId}`}>
            {t(`configuration.phase.${result.phase}`)}
          </p>
        )}
      </div>
    </details>
  );
}
