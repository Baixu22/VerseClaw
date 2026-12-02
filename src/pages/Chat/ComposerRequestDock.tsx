import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HelpCircle, ListChecks, ShieldQuestion } from 'lucide-react';
import { ComposerDecisionSurface } from '@/components/chat/ComposerDecisionSurface';
import {
  AgentInteractionRenderer,
  getComposerInteractionTitle,
  type ToolUiInteraction,
} from '@/components/tool-ui/agent-interactions';
import { PendingRunApprovals } from '@/components/tool-ui/PendingRunApprovals';
import { approvalTitle, isIrreversibleApproval } from '@/lib/permission-approval-display';
import type { PermissionApprovalDecision, PermissionApprovalEvent } from '@shared/types/workspace';

export function ComposerRequestDock({ approvals, interactions, canSubmit, onDecision, onSubmit }: {
  approvals: PermissionApprovalEvent[];
  interactions: ToolUiInteraction[];
  canSubmit: boolean;
  onDecision: (id: string, decision: PermissionApprovalDecision) => Promise<void>;
  onSubmit: (text: string) => Promise<void>;
}) {
  const { t } = useTranslation('chat');
  const submitting = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeHeader, setActiveHeader] = useState<{ id: string; title: string; badge?: string | null } | null>(null);
  const handleActiveHeaderChange = useCallback((next: { id: string; title: string; badge?: string | null }) => {
    setActiveHeader((prev) => (prev?.id === next.id && prev.title === next.title && prev.badge === next.badge ? prev : next));
  }, []);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const previousRequest = useRef<string | undefined>(undefined);
  const requestId = approvals[0]?.id ?? interactions[0]?.id;
  useLayoutEffect(() => {
    const input = document.querySelector<HTMLTextAreaElement>('[data-testid="chat-composer-input"]');
    if (requestId && requestId !== previousRequest.current
      && (document.activeElement === document.body || document.activeElement === input)) {
      titleRef.current?.focus({ preventScroll: true });
    } else if (!requestId && previousRequest.current && document.activeElement === document.body) {
      input?.focus({ preventScroll: true });
    }
    previousRequest.current = requestId;
  }, [requestId]);
  const count = approvals.length + interactions.length;
  const hasHostApproval = approvals.length > 0;
  const activeInteraction = interactions[0];
  const isPermission = hasHostApproval || activeInteraction?.type === 'approval-card';
  const isPlan = activeInteraction?.type === 'plan';
  if (!count) return null;
  const headerOverride = !hasHostApproval && activeInteraction && activeHeader?.id === activeInteraction.id
    ? activeHeader
    : null;
  const interactionHeading = !hasHostApproval
    ? (headerOverride?.title?.trim() || getComposerInteractionTitle(activeInteraction))
    : null;
  const submit = async (text: string) => {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError(null);
    try { await onSubmit(text); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { submitting.current = false; setBusy(false); }
  };
  const planStepMeta = !hasHostApproval && activeInteraction?.type === 'plan' && activeInteraction.todos.length > 0
    ? `${activeInteraction.todos.filter((todo) => todo.status === 'completed').length}/${activeInteraction.todos.length}`
    : null;
  const metaBadge = headerOverride?.badge ?? planStepMeta;
  return (
    <ComposerDecisionSurface
      // The title names the request or active question itself; the hint that
      // the draft is kept went away, the composer shows that by coming back.
      title={hasHostApproval
        ? approvalTitle(approvals[0], t)
        : interactionHeading || t(isPermission ? 'toolUi.approval.host.title' : isPlan ? 'composerRequests.planTitle' : 'composerRequests.questionTitle')}
      meta={metaBadge ? <span className="composer-decision-step">{metaBadge}</span> : undefined}
      icon={isPermission ? ShieldQuestion : isPlan ? ListChecks : HelpCircle}
      tone={hasHostApproval ? (isIrreversibleApproval(approvals[0]) ? 'danger' : 'warning')
        : activeInteraction?.type === 'approval-card' && activeInteraction.variant === 'destructive' ? 'danger' : undefined}
      kind={isPermission ? 'permission' : isPlan ? 'plan' : 'question'} count={count} titleRef={titleRef} testId="chat-composer-requests"
    >
        <PendingRunApprovals approvals={approvals.slice(0, 1)} onDecision={onDecision} presentation="composer" />
        {interactions.length > 0 && (
          <fieldset disabled={busy} hidden={hasHostApproval} inert={hasHostApproval} className="min-w-0" aria-busy={busy}>
            <AgentInteractionRenderer
              presentation="composer"
              interactions={[activeInteraction]}
              canSubmit={canSubmit}
              onSubmitResponse={(text) => void submit(text)}
              onActiveHeaderChange={handleActiveHeaderChange}
            />
          </fieldset>
        )}
      {error && !hasHostApproval && <p className="composer-decision-error" role="alert">{error}</p>}
    </ComposerDecisionSurface>
  );
}
