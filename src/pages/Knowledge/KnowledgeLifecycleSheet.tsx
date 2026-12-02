import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Loader2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import type { KnowledgeChangeOperation } from '@/lib/host-api';
import { cn } from '@/lib/utils';
import { DETAIL_LABEL_CLASS, DETAIL_PRIMARY_CLASS, KnowledgeDetailNotice } from './components/KnowledgeDetailLayout';
import { KnowledgeTextMenu } from './components/KnowledgeTextMenu';
import { LIFECYCLE_OPERATIONS } from './knowledge-model';
import { useKnowledgeWorkspace } from './use-knowledge-workspace';

const FIELD_CLASS = 'h-9 rounded-[var(--radius-md)] border-0 bg-foreground/[0.045] px-3 text-meta shadow-none placeholder:text-muted-foreground/65 focus-visible:bg-surface-modal focus-visible:ring-1 focus-visible:ring-foreground/20 focus-visible:ring-offset-0';
const SECTION_CLASS = 'grid gap-2.5 border-t border-[var(--color-border)] px-5 py-5';
const SECTION_TITLE_CLASS = 'text-meta font-[450] text-foreground';

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="grid gap-1.5">
      <span className={DETAIL_LABEL_CLASS}>{label}</span>
      {children}
    </label>
  );
}

/** Page lifecycle proposal form, the last EffectReceipt and the receipt history, in a right-side sheet. */
export function KnowledgeLifecycleSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t: tc } = useTranslation('common');
  const {
    t, running, error, lifecycleOperation, setLifecycleOperation, lifecycleTarget, setLifecycleTarget,
    lifecycleMergeSource, setLifecycleMergeSource, lifecycleTitle, setLifecycleTitle, lifecycleBody, setLifecycleBody,
    lifecycleReason, setLifecycleReason, lifecyclePreview, lastApplyResult, receiptHistory, createLifecycleProposal, busy,
  } = useKnowledgeWorkspace();
  // Close once a submitted proposal finished without an error, so its review detail is in view.
  const submitted = useRef(false);
  useEffect(() => {
    if (!submitted.current || running === 'lifecyclePropose') return;
    submitted.current = false;
    if (!error) onOpenChange(false);
  }, [running, error, onOpenChange]);
  const canPropose = !busy && Boolean(lifecycleTarget.trim()) && Boolean(lifecycleReason.trim())
    && (lifecycleOperation !== 'merge' || Boolean(lifecycleMergeSource.trim()));

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 p-0 sm:max-w-[440px]" data-testid="knowledge-lifecycle">
        <div className="flex items-start justify-between gap-3 px-5 pb-4 pt-5">
          <div className="min-w-0">
            <SheetTitle className="font-[450]">{t('lifecycle.title')}</SheetTitle>
            <SheetDescription className="mt-1 text-xs leading-5">{t('lifecycle.description')}</SheetDescription>
          </div>
          <SheetClose asChild>
            <Button type="button" variant="ghost" size="icon" className="-mr-1.5 -mt-1 h-8 w-8 shrink-0 text-muted-foreground hover:text-foreground" aria-label={tc('actions.close')}>
              <X className="h-4 w-4" />
            </Button>
          </SheetClose>
        </div>
        <div className="knowledge-scroll min-h-0 flex-1 overflow-y-auto">
          <section className={SECTION_CLASS}>
            <div className="grid gap-1.5">
              <span className={DETAIL_LABEL_CLASS}>{t('lifecycle.operationLabel')}</span>
              <KnowledgeTextMenu<KnowledgeChangeOperation>
                value={lifecycleOperation}
                onChange={setLifecycleOperation}
                aria-label={t('lifecycle.operationLabel')}
                className="-ml-1.5 w-fit"
                options={LIFECYCLE_OPERATIONS.map((operation) => ({
                  value: operation,
                  label: t(`lifecycle.operation.${operation}`),
                  'data-testid': `knowledge-lifecycle-operation-${operation}`,
                }))}
                data-testid="knowledge-lifecycle-operation"
              />
            </div>
            <Field label={t('lifecycle.targetLabel')}>
              <Input value={lifecycleTarget} onChange={(event) => setLifecycleTarget(event.target.value)} placeholder={t('lifecycle.targetPlaceholder')} className={cn(FIELD_CLASS, 'font-mono text-xs')} data-testid="knowledge-lifecycle-target" />
            </Field>
            {lifecycleOperation === 'merge' ? (
              <Field label={t('lifecycle.mergeSourceLabel')}>
                <Input value={lifecycleMergeSource} onChange={(event) => setLifecycleMergeSource(event.target.value)} placeholder={t('lifecycle.mergeSourcePlaceholder')} className={cn(FIELD_CLASS, 'font-mono text-xs')} data-testid="knowledge-lifecycle-merge-source" />
              </Field>
            ) : null}
            <Field label={t('lifecycle.titleLabel')}>
              <Input value={lifecycleTitle} onChange={(event) => setLifecycleTitle(event.target.value)} className={FIELD_CLASS} data-testid="knowledge-lifecycle-title" />
            </Field>
            <Field label={t('lifecycle.bodyLabel')}>
              <Textarea value={lifecycleBody} onChange={(event) => setLifecycleBody(event.target.value)} rows={5} className={cn(FIELD_CLASS, 'h-auto py-2 font-mono text-xs leading-5')} data-testid="knowledge-lifecycle-body" />
            </Field>
            <Field label={t('lifecycle.reasonLabel')}>
              <Input value={lifecycleReason} onChange={(event) => setLifecycleReason(event.target.value)} className={FIELD_CLASS} data-testid="knowledge-lifecycle-reason" />
            </Field>
            <div className="mt-1 grid gap-2">
              <Button
                type="button"
                className={cn(DETAIL_PRIMARY_CLASS, 'w-fit')}
                onClick={() => { submitted.current = true; void createLifecycleProposal(); }}
                disabled={!canPropose}
                data-testid="knowledge-lifecycle-propose"
              >
                {running === 'lifecyclePropose' ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin motion-reduce:animate-none" /> : null}
                {t('lifecycle.propose')}
              </Button>
              <KnowledgeDetailNotice>{t('lifecycle.policyBoundary')}</KnowledgeDetailNotice>
            </div>
          </section>
          {lifecyclePreview ? (
            <section className={SECTION_CLASS}>
              <h3 className={SECTION_TITLE_CLASS}>{t('lifecycle.previewTitle')}</h3>
              <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words font-mono text-xs leading-5 text-foreground/80" data-testid="knowledge-lifecycle-preview">{lifecyclePreview}</pre>
            </section>
          ) : null}
          <section className={SECTION_CLASS} data-testid="knowledge-lifecycle-receipt">
            <h3 className={SECTION_TITLE_CLASS}>{t('lifecycle.receiptTitle')}</h3>
            {lastApplyResult?.receipt ? (
              <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-all font-mono text-2xs leading-4 text-foreground/80" data-testid="knowledge-lifecycle-receipt-json">
                {JSON.stringify(lastApplyResult.receipt, null, 2)}
              </pre>
            ) : (
              <p className="text-xs text-muted-foreground">{t('lifecycle.receiptEmpty')}</p>
            )}
            {lastApplyResult?.compensation ? (
              <KnowledgeDetailNotice tone={lastApplyResult.compensation.status === 'unrecoverable' ? 'error' : 'warning'} data-testid="knowledge-lifecycle-compensation">
                {t(`lifecycle.compensation.${lastApplyResult.compensation.status}`)}: {lastApplyResult.compensation.reason ?? '-'}
              </KnowledgeDetailNotice>
            ) : null}
          </section>
          <section className={SECTION_CLASS} data-testid="knowledge-receipt-history">
            <h3 className={SECTION_TITLE_CLASS}>{t('lifecycle.historyTitle')}</h3>
            {receiptHistory.length > 0 ? (
              <ul className="grid divide-y divide-[var(--color-border)]">
                {receiptHistory.slice(0, 12).map((receipt) => (
                  <li key={receipt.receiptId} className="grid gap-0.5 py-2 text-xs first:pt-0 last:pb-0">
                    <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-foreground/85">
                      <span>{receipt.operation}</span>
                      <span aria-hidden="true" className="text-muted-foreground">·</span>
                      <span className="min-w-0 truncate font-mono">{receipt.subjectId}@{receipt.subjectRevision ?? '-'}</span>
                      <span aria-hidden="true" className="text-muted-foreground">·</span>
                      <span className="text-muted-foreground">{receipt.status}</span>
                      {receipt.compensation?.status === 'unrecoverable' ? (
                        <span className="text-red-700 dark:text-red-400">{t('lifecycle.compensation.unrecoverable')}</span>
                      ) : null}
                    </div>
                    <div className="truncate font-mono text-2xs text-muted-foreground">{receipt.receiptId} · {receipt.idempotencyKey}</div>
                    {receipt.compensation?.reason ? <div className="text-yellow-700 dark:text-yellow-400">{receipt.compensation.reason}</div> : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted-foreground">{t('lifecycle.historyEmpty')}</p>
            )}
          </section>
        </div>
      </SheetContent>
    </Sheet>
  );
}
