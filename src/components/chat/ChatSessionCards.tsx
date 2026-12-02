import { useState } from 'react';
import { ArrowUpRight, Bot, CornerDownRight, GitFork, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { SessionDerivationKind } from '@shared/types/session-derivation';
import { cn } from '@/lib/utils';

export type ChatChildSessionCardItem = {
  key: string;
  label: string;
  kind: SessionDerivationKind;
  detail?: string;
  status?: 'accepted' | 'waiting' | 'error' | 'running';
};

export type ChildSessionLaunchMode = 'handoff' | 'fork' | 'spawn';

export type ChildSessionLaunchRequest = {
  id: string;
  mode: ChildSessionLaunchMode;
  title: string;
  description?: string;
  prompt?: string;
  entryId?: string;
};

export type ChildSessionCardHandlers = {
  existingSessionsByKey?: ReadonlyMap<string, ChatChildSessionCardItem>;
  onOpenSession?: (sessionKey: string) => void;
  onLaunchChildSession?: (request: ChildSessionLaunchRequest) => void | Promise<void>;
  handoffDisabled?: boolean;
  handoffDisabledReason?: string;
  handoffBusy?: boolean;
  forkDisabled?: boolean;
  forkDisabledReason?: string;
  forkBusy?: boolean;
  canSpawn?: boolean;
};

export function SessionRelationIcon({ kind, className }: { kind: SessionDerivationKind; className?: string }) {
  if (kind === 'fork') return <GitFork className={className} aria-hidden="true" />;
  if (kind === 'spawn') return <Bot className={className} aria-hidden="true" />;
  return <CornerDownRight className={className} aria-hidden="true" />;
}

/**
 * Clickable neutral gray rectangular card embedded directly in conversation turns
 * to jump straight to an existing child or related session.
 */
export function ChatSessionJumpCard({
  item,
  description,
  onOpen,
  testId,
  compact = false,
}: {
  item: ChatChildSessionCardItem;
  description?: string;
  onOpen?: (sessionKey: string) => void;
  testId?: string;
  compact?: boolean;
}) {
  const { t } = useTranslation('chat');
  const statusLabel = item.status === 'waiting'
    ? t('sessionFamily.status.waiting')
    : item.status === 'error'
      ? t('sessionFamily.status.error')
      : item.status === 'running'
        ? t('sessionFamily.status.running')
        : item.status === 'accepted'
          ? t('sessionInterMessage.delivery.accepted')
          : undefined;
  const metaLine = [
    t(`sessionFamily.kind.${item.kind}`),
    item.detail?.trim() || undefined,
    statusLabel,
  ].filter(Boolean).join(' · ');
  const descriptionText = description?.trim() || undefined;
  const interactive = Boolean(onOpen);

  const content = (
    <>
      <SessionRelationIcon kind={item.kind} className="mt-0.5 size-3.5 shrink-0 self-start text-muted-foreground" />
      <span className="min-w-0 flex-1">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="truncate font-medium text-foreground">{item.label}</span>
          {item.status && item.status !== 'accepted' && (
            <span
              className={cn(
                'size-1.5 shrink-0 rounded-full',
                item.status === 'waiting' && 'bg-amber-500',
                item.status === 'error' && 'bg-destructive',
                item.status === 'running' && 'bg-sky-500 motion-safe:animate-pulse',
              )}
              aria-hidden="true"
            />
          )}
        </span>
        {!compact && descriptionText && (
          <span className="mt-0.5 line-clamp-2 block text-xs leading-4 text-muted-foreground">
            {descriptionText}
          </span>
        )}
        {!compact && metaLine && (
          <span className="mt-0.5 block truncate text-[11px] leading-4 text-muted-foreground">
            {metaLine}
          </span>
        )}
      </span>
      {interactive && (
        <ArrowUpRight
          className="size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 group-hover/jump:translate-x-0.5 group-hover/jump:-translate-y-0.5 group-hover/jump:text-foreground motion-reduce:transition-none motion-reduce:transform-none"
          aria-hidden="true"
        />
      )}
    </>
  );

  const sharedClasses = cn(
    'chat-session-jump-card group/jump inline-flex min-w-0 max-w-full items-center gap-2.5 rounded-lg border border-border/75 bg-surface-input text-left transition-colors duration-150',
    interactive && 'hover:border-border hover:bg-black/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:hover:bg-white/10',
    compact ? 'h-8 shrink-0 max-w-48 px-2.5 text-xs' : 'px-3 py-2 text-xs',
  );

  if (!interactive) {
    return (
      <div
        data-testid={testId ?? `chat-child-session-card-${item.key}`}
        data-relation-kind={item.kind}
        data-session-status={item.status ?? 'idle'}
        className={sharedClasses}
      >
        {content}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => onOpen?.(item.key)}
      data-testid={testId ?? `chat-child-session-card-${item.key}`}
      data-relation-kind={item.kind}
      data-session-status={item.status ?? 'idle'}
      title={`${item.label}${metaLine ? ` — ${metaLine}` : ''}`}
      aria-label={t('sessionFamily.openChildCard', { session: item.label, detail: metaLine })}
      className={sharedClasses}
    >
      {content}
    </button>
  );
}

/**
 * Quiet inline card authored by the assistant inside a reply to offer the user
 * the option to open a new child session (Handoff, Fork, or Subagent worker).
 */
export function ChatChildSessionProposalCard({
  id,
  mode,
  title,
  description,
  prompt,
  confirmLabel,
  handlers,
}: {
  id: string;
  mode: ChildSessionLaunchMode;
  title: string;
  description?: string;
  prompt?: string;
  confirmLabel?: string;
  handlers?: ChildSessionCardHandlers;
}) {
  const { t } = useTranslation('chat');
  const [dismissed, setDismissed] = useState(false);

  const busy = mode === 'handoff'
    ? Boolean(handlers?.handoffBusy)
    : mode === 'fork'
      ? Boolean(handlers?.forkBusy)
      : false;
  const unavailable = !handlers?.onLaunchChildSession
    || (mode === 'handoff' && Boolean(handlers.handoffDisabled))
    || (mode === 'fork' && Boolean(handlers.forkDisabled))
    || (mode === 'spawn' && handlers.canSpawn === false);
  const disabledReason = mode === 'handoff'
    ? handlers?.handoffDisabledReason
    : mode === 'fork'
      ? handlers?.forkDisabledReason
      : undefined;
  const resolvedConfirmLabel = confirmLabel?.trim() || t(`sessionFamily.proposal.launch.${mode}`);

  if (dismissed) {
    return (
      <div
        data-testid="chat-child-session-proposal-dismissed"
        className="inline-flex max-w-full items-center gap-2 rounded-lg border border-border/60 bg-surface-input/50 px-2.5 py-1.5 text-xs text-muted-foreground"
      >
        <SessionRelationIcon kind={mode} className="size-3.5 shrink-0" />
        <span className="truncate">{t('sessionFamily.proposal.dismissedNote')}</span>
        <button
          type="button"
          onClick={() => setDismissed(false)}
          className="shrink-0 text-foreground underline underline-offset-2 hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {t('sessionFamily.proposal.restore')}
        </button>
      </div>
    );
  }

  return (
    <section
      aria-label={t('sessionFamily.proposal.eyebrow')}
      data-testid="chat-child-session-proposal"
      data-mode={mode}
      className="chat-child-session-proposal max-w-[34rem] rounded-xl border border-border/80 bg-surface-input/75 px-3.5 py-3 text-left"
    >
      <div className="flex items-center gap-1.5 text-[11px] leading-4 text-muted-foreground">
        <SessionRelationIcon kind={mode} className="size-3.5 shrink-0" />
        <span>{t('sessionFamily.proposal.eyebrow')}</span>
        <span aria-hidden="true">·</span>
        <span>{t(`sessionFamily.kind.${mode}`)}</span>
      </div>

      <p className="mt-1 text-sm font-medium leading-5 text-foreground" data-testid="chat-child-session-proposal-title">
        {title}
      </p>

      {description && (
        <p className="mt-1 text-xs leading-5 text-muted-foreground" data-testid="chat-child-session-proposal-description">
          {description}
        </p>
      )}

      {prompt && (
        <div
          className="mt-2 rounded-lg border border-border/60 bg-background/60 px-2.5 py-1.5 text-xs leading-5 text-muted-foreground"
          data-testid="chat-child-session-proposal-prompt"
        >
          <span className="block text-[11px] leading-4 text-muted-foreground/80">
            {t('sessionFamily.proposal.promptLabel')}
          </span>
          <p className="mt-0.5 line-clamp-2 text-foreground/90">{prompt}</p>
        </div>
      )}

      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid="chat-child-session-launch-button"
          disabled={unavailable || busy}
          title={disabledReason}
          onClick={() => {
            if (unavailable || busy) return;
            void handlers?.onLaunchChildSession?.({ id, mode, title, description, prompt });
          }}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-background px-3 text-xs font-medium text-foreground shadow-2xs transition-colors duration-150 hover:bg-black/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50 dark:hover:bg-white/10"
        >
          {busy ? (
            <Loader2 className="size-3.5 shrink-0 animate-spin text-muted-foreground" aria-hidden="true" />
          ) : (
            <SessionRelationIcon kind={mode} className="size-3.5 shrink-0 text-muted-foreground" />
          )}
          <span>{resolvedConfirmLabel}</span>
        </button>

        <button
          type="button"
          data-testid="chat-child-session-dismiss-button"
          onClick={() => setDismissed(true)}
          className="inline-flex h-8 items-center rounded-lg px-2.5 text-xs text-muted-foreground transition-colors duration-150 hover:bg-black/5 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:hover:bg-white/10"
        >
          {t('sessionFamily.proposal.dismiss')}
        </button>

        {unavailable && disabledReason && (
          <span className="text-[11px] leading-4 text-muted-foreground" data-testid="chat-child-session-unavailable-reason">
            {disabledReason}
          </span>
        )}
      </div>
    </section>
  );
}
