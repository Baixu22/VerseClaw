import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { hostApi } from '@/lib/host-api';
import type { RetrievalCapabilitySnapshotV1 } from '@shared/knowledge/operations';
import type { RetrievalReceiptV1 } from '@shared/knowledge/observability';

export function KnowledgeOperationsDiagnostics({ snapshot }: { snapshot: RetrievalCapabilitySnapshotV1 }) {
  const { t } = useTranslation('settings');
  const [open, setOpen] = useState(false);
  const [observed, setObserved] = useState<{ owner: string; receipt?: RetrievalReceiptV1; failed: boolean }>();
  const { namespaceId, workspaceId, sessionId } = snapshot.owner;
  const owner = JSON.stringify([namespaceId, workspaceId, sessionId]);
  const latest = observed?.owner === owner ? observed : undefined;
  useEffect(() => {
    if (!open) return;
    let active = true, pending = false;
    const refresh = async () => {
      if (pending) return;
      pending = true;
      try {
        const result = await hostApi.knowledge.observabilityStatus();
        if (!active) return;
        if (!result.success || result.observability?.workspaceId !== workspaceId
          || result.observability.namespaceId !== namespaceId) {
          setObserved({ owner, failed: true });
          return;
        }
        const receipt = result.observability.receipts
          .filter(row => row.sessionGeneration === sessionId)
          .sort((a, b) => b.createdAt - a.createdAt)[0];
        setObserved({ owner, receipt, failed: false });
      } catch {
        if (active) setObserved({ owner, failed: true });
      } finally { pending = false; }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 2000);
    return () => { active = false; window.clearInterval(timer); };
  }, [open, owner, namespaceId, workspaceId, sessionId]);
  const { embedding, vector, rerank } = snapshot;
  const receipt = latest?.receipt;
  const unavailable = t('operations.states.unavailable');
  const fields: Array<[string, string | number | undefined]> = [
    ['namespace', snapshot.owner.namespaceId],
    ['session', sessionId],
    ['embeddingModel', embedding?.model],
    ['dimensions', embedding?.dimensions],
    ['space', embedding?.spaceId],
    ['vectorGeneration', vector?.generation?.generationId],
    ['vectorRows', vector?.generation?.rowCount],
    ['backendRequested', vector?.requestedBackend ?? undefined],
    ['backendEffective', vector?.generation ? vector.effectiveBackend : undefined],
    ['rerankModel', rerank?.model],
  ];
  return <div className="space-y-3" data-testid="operations-diagnostics">
    <p className="text-sm" data-testid="operations-saved-profile">
      {t('operations.savedProfile')}: {t(`operations.profiles.${snapshot.config.profile}`)}
    </p>
    <dl className="grid gap-3 text-sm sm:grid-cols-3">
      {(['embedding', 'vector', 'rerank'] as const).map(component => {
        const status = snapshot[component]?.status ?? 'unavailable';
        const failed = snapshot.componentReadFailures?.includes(component);
        return <div key={component}>
          <dt className="text-muted-foreground">{t(`operations.components.${component}`)}</dt>
          <dd data-testid={`operations-component-${component}`} data-state={status}>
            {component === 'rerank' && status === 'ready'
              ? t('operations.configured') : t(`${component}.states.${status}`)}
          </dd>
          {failed && <p className="mt-1 text-amber-700 dark:text-amber-400">{t('operations.componentReadFailed')}</p>}
        </div>;
      })}
    </dl>
    <details data-testid="operations-details" onToggle={event => setOpen(event.currentTarget.open)} className="rounded-lg border border-border/60 p-3">
      <summary className="cursor-pointer text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {t('operations.details')}
      </summary>
      <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
        {fields.map(([name, value]) => <div key={name} className="min-w-0">
          <dt className="text-muted-foreground">{t(`operations.fields.${name}`)}</dt>
          <dd className="break-all" data-testid={`operations-field-${name}`}>{value ?? unavailable}</dd>
        </div>)}
      </dl>
      <div className="mt-4 space-y-2 border-t border-border/60 pt-3 text-sm" data-testid="operations-last-retrieval" aria-live="polite">
        <h3 className="font-medium">{t('operations.lastRetrieval')}</h3>
        {!latest ? <p>{t('operations.loadingReceipt')}</p>
          : latest.failed ? <p className="text-amber-700 dark:text-amber-400">{t('operations.receiptUnavailable')}</p>
            : !receipt ? <p>{t('operations.noReceipt')}</p>
              : <>
                <dl className="grid gap-2 sm:grid-cols-2">
                  <div><dt>{t('operations.fields.request')}</dt><dd className="break-all">{receipt.requestId}</dd></div>
                  <div><dt>{t('operations.fields.observedAt')}</dt><dd>{new Date(receipt.createdAt).toLocaleString()}</dd></div>
                  <div><dt>{t('operations.fields.requestedProfile')}</dt><dd>{t(`operations.profiles.${receipt.profile}`)}</dd></div>
                  <div><dt>{t('operations.fields.effectiveProfile')}</dt><dd data-testid="operations-effective-profile">{receipt.effectiveProfile ? t(`operations.paths.${receipt.effectiveProfile}`) : unavailable}</dd></div>
                  <div><dt>{t('operations.fields.result')}</dt><dd>{t(`operations.retrievalStates.${receipt.status}`)}</dd></div>
                  <div><dt>{t('operations.fields.sourceDomains')}</dt><dd>{[...new Set(receipt.sources.map(source => source.domain))].join(', ') || t('operations.none')}</dd></div>
                  <div><dt>{t('operations.fields.retainedSources')}</dt><dd data-testid="operations-retained-sources">{receipt.dcs?.retainedSourceDigests.length ?? t('operations.notObserved')}</dd></div>
                  <div><dt>{t('operations.fields.rerank')}</dt><dd>{receipt.stages.some(stage => stage.stage === 'rerank')
                    ? receipt.stages.filter(stage => stage.stage === 'rerank').map(stage => t(`operations.retrievalStates.${stage.status}`, { defaultValue: unavailable })).join(', ')
                    : t('operations.notObserved')}</dd></div>
                </dl>
                {receipt.fallbackCodes.map((code, index) => <p key={`${index}-${code}`} className="text-amber-700 dark:text-amber-400">
                  {t(`operations.reasons.${code}`, { defaultValue: t('operations.fallbackRecorded') })}
                </p>)}
              </>}
      </div>
    </details>
  </div>;
}
