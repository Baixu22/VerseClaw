import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ApprovalCard } from '@/components/tool-ui/approval-card';
import { approvalDisplayDetails, approvalReasonText, approvalTitle, isExternalWriteApproval, isIrreversibleApproval } from '@/lib/permission-approval-display';
import type { PermissionApprovalDecision, PermissionApprovalEvent } from '@shared/types/workspace';

type PendingRunApprovalsProps = {
  presentation?: 'card' | 'composer';
  approvals: PermissionApprovalEvent[];
  onDecision: (id: string, decision: PermissionApprovalDecision) => Promise<void>;
};

type ApprovalUiState = {
  busy: boolean;
  choice?: PermissionApprovalDecision;
  error?: string;
};

export function PendingRunApprovals({ approvals, onDecision, presentation = 'card' }: PendingRunApprovalsProps) {
  const { t } = useTranslation('chat');
  const [states, setStates] = useState<Record<string, ApprovalUiState>>({});
  const submitting = useRef(new Set<string>());

  if (approvals.length === 0) return null;

  const decide = async (approval: PermissionApprovalEvent, decision: PermissionApprovalDecision) => {
    if (submitting.current.has(approval.id) || states[approval.id]?.choice) return;
    submitting.current.add(approval.id);
    setStates((current) => ({
      ...current,
      [approval.id]: { ...current[approval.id], busy: true, error: undefined },
    }));
    try {
      await onDecision(approval.id, decision);
      setStates((current) => ({
        ...current,
        [approval.id]: { busy: false, choice: decision },
      }));
    } catch (cause) {
      setStates((current) => ({
        ...current,
        [approval.id]: { ...current[approval.id], busy: false, error: cause instanceof Error ? cause.message : String(cause) },
      }));
    } finally {
      submitting.current.delete(approval.id);
    }
  };

  return (
    <section
      className="space-y-2"
      data-testid="chat-run-pending-approvals"
      aria-label={t('toolUi.approval.host.title')}
    >
      {approvals.map((approval) => {
        const state = states[approval.id];
        const externalWrite = isExternalWriteApproval(approval);
        const irreversible = isIrreversibleApproval(approval);
        // `display` is empty for an external write, so nothing below can leak
        // the withheld command, paths or reason of that class.
        const display = approvalDisplayDetails(approval);
        const subject = display.command ?? display.paths?.join('\n') ?? display.paramsPreview;
        const sourceLabel = t(`approvals.source.${approval.source}`);
        const riskLabel = irreversible ? t('toolUi.approval.host.irreversible') : t(`approvals.risk.${approval.risk}`);
        const composer = presentation === 'composer';

        const description = externalWrite
          ? t('toolUi.approval.host.externalWriteWarning')
          : composer
            ? approvalReasonText(display.reason, subject, t('toolUi.approval.host.thisCommand'))
            : display.reason || display.paramsPreview;
        const metadata = composer ? [] : externalWrite
          ? [
            { key: t('approvals.sourceLabel'), value: sourceLabel },
            { key: t('approvals.riskLabel'), value: t(`approvals.risk.${approval.risk}`) },
            { key: t('toolUi.approval.host.externalWriteEffectLabel'), value: t('toolUi.approval.host.externalWriteEffect') },
            { key: t('toolUi.approval.host.externalWriteRollbackLabel'), value: t('toolUi.approval.host.externalWriteNoRollback') },
            { key: t('toolUi.approval.host.externalWriteSnapshotLabel'), value: t('toolUi.approval.host.externalWriteSnapshot') },
          ]
          : [
            { key: t('approvals.sourceLabel'), value: sourceLabel },
            { key: t('runtimeApprovals.cwdLabel'), value: display.cwd ?? '' },
            { key: t('approvals.riskLabel'), value: t(`approvals.risk.${approval.risk}`) },
            { key: t('runtimeApprovals.commandLabel'), value: display.command ?? '' },
            { key: t('toolUi.approval.host.pathsLabel'), value: display.paths?.join('\n') ?? '' },
          ].filter((item) => item.value);
        // One caption line under the command: where it runs and what it risks.
        const detail = composer ? (
          <>
            {subject && (
              <pre tabIndex={0} data-testid="host-approval-command" className="composer-decision-command">
                {subject}
              </pre>
            )}
            <p className="composer-decision-meta" data-testid="host-approval-meta">
              <span>{sourceLabel}</span>
              {display.cwd && <span className="composer-decision-meta__path" title={display.cwd}>{display.cwd}</span>}
              {externalWrite && <span>{t(`approvals.risk.${approval.risk}`)}</span>}
              <span data-irreversible={irreversible || undefined}>{riskLabel}</span>
            </p>
          </>
        ) : undefined;

        return (
          <div key={approval.id} className="space-y-1.5">
            <fieldset disabled={state?.busy || Boolean(state?.choice)} className="min-w-0" aria-busy={state?.busy || undefined}>
              <ApprovalCard
                presentation={presentation}
                id={approval.id}
                title={approvalTitle(approval, t)}
                description={description}
                icon="shield-alert"
                metadata={metadata}
                detail={detail}
                // An external write is the one class with no automatic
                // rollback, so it must not render milder than `dangerous`.
                variant={irreversible ? 'destructive' : 'default'}
                confirmLabel={t('toolUi.approval.host.approve')}
                cancelLabel={t('toolUi.approval.host.deny')}
                choice={state?.choice}
                onConfirm={() => decide(approval, 'approved')}
                onCancel={() => decide(approval, 'denied')}
                className="max-w-none"
              />
            </fieldset>
            {state?.error && <p className="px-1 text-xs text-red-700 dark:text-red-400" role="alert">{state.error}</p>}
            {state?.choice && (
              <p className="px-1 text-xs text-muted-foreground" role="status">
                {t('toolUi.approval.host.retryRequired')}
              </p>
            )}
          </div>
        );
      })}
    </section>
  );
}
