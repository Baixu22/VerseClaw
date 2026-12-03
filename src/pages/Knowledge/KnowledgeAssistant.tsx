import { AssistantMarkdown } from '@/components/assistant-render/AssistantMarkdown';
import { UserMessageBubble } from '@/components/assistant-render/UserMessageBubble';
import { KnowledgeBot, KnowledgeBotCompanion, type KnowledgeBotState } from '@/components/knowledge-bot/KnowledgeBot';
import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Copy, FilePlus2, FileText, Loader2, RotateCcw, ArrowUp, ShieldCheck, Wrench } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import type { KnowledgeLibrarianGroundedAnswer } from '@/lib/knowledge-librarian';
import type { KnowledgeLibrarianCitation, KnowledgeLibrarianMessage } from './knowledge-view-utils';

export function KnowledgeAssistantMessage({
  message,
  botState = 'idle',
  active = false,
  compact = false,
  copied,
  onRelay,
  relayLabel,
  busy,
  copyLabel,
  copiedLabel,
  roleLabel,
  userLabel,
  citationsLabel,
  sectionLabels,
  actionLabels,
  onCopy,
  onOpenCitation,
  onSaveDraft,
  onCreateErrorExperience,
  onSendToSteward,
}: {
  message: KnowledgeLibrarianMessage;
  botState?: KnowledgeBotState;
  active?: boolean;
  compact?: boolean;
  copied: boolean;
  onRelay?: () => void;
  relayLabel: string;
  busy: boolean;
  copyLabel: string;
  copiedLabel: string;
  roleLabel: string;
  userLabel: string;
  citationsLabel: string;
  sectionLabels: {
    answer: string;
    sources: string;
    conflicts: string;
    rejections: string;
    unknowns: string;
    nextAction: string;
    retrieval: string;
    query: string;
    corpus: string;
    roleTag: string;
    resultCount: string;
    selectedSources: string;
    groundingStatus: Record<KnowledgeLibrarianGroundedAnswer['groundingStatus'], string>;
  };
  actionLabels: {
    saveDraft: string;
    createErrorExperience: string;
    sendToSteward: string;
  };
  onCopy: (content: string) => void;
  onOpenCitation: (citation: KnowledgeLibrarianCitation) => void;
  onSaveDraft: (answer: KnowledgeLibrarianGroundedAnswer) => void;
  onCreateErrorExperience: (answer: KnowledgeLibrarianGroundedAnswer) => void;
  onSendToSteward: (answer: KnowledgeLibrarianGroundedAnswer) => void;
}) {
  const { t } = useTranslation('knowledge');
  const isUser = message.role === 'user';
  const label = isUser ? userLabel : roleLabel;
  const groundedAnswer = !isUser ? message.groundedAnswer : undefined;
  // Only the exact renderer-produced retrieval template has boilerplate moved
  // to Details. Provider prose and the persisted/copyable answer stay intact.
  const localBody = groundedAnswer?.sources.map((source, index) => `${index + 1}. ${source.title}: ${source.excerpt}`).join('\n\n');
  const intro = t('librarian.answerIntro', { count: groundedAnswer?.sources.length ?? 0 });
  const boundary = t('librarian.answerBoundary');
  const localTemplate = compact && groundedAnswer?.sources.length && groundedAnswer.answer === [intro, localBody, boundary].join('\n\n');
  const candidateActions = groundedAnswer && !groundedAnswer.temporaryExcerpt && <div className="flex flex-wrap gap-1" data-testid="knowledge-librarian-candidate-actions">
    <Button type="button" variant="ghost" size="sm" className="h-7 rounded-md px-2 text-tiny font-normal text-muted-foreground hover:text-foreground" disabled={busy} onClick={() => onSaveDraft(groundedAnswer)} data-testid="knowledge-librarian-save-draft">
      <FilePlus2 className="mr-1.5 h-3 w-3" />{actionLabels.saveDraft}
    </Button>
    <Button type="button" variant="ghost" size="sm" className="h-7 rounded-md px-2 text-tiny font-normal text-muted-foreground hover:text-foreground" disabled={busy} onClick={() => onCreateErrorExperience(groundedAnswer)} data-testid="knowledge-librarian-create-error-experience">
      <Wrench className="mr-1.5 h-3 w-3" />{actionLabels.createErrorExperience}
    </Button>
    <Button type="button" variant="ghost" size="sm" className="h-7 rounded-md px-2 text-tiny font-normal text-muted-foreground hover:text-foreground" disabled={busy} onClick={() => onSendToSteward(groundedAnswer)} data-testid="knowledge-librarian-send-steward">
      <ShieldCheck className="mr-1.5 h-3 w-3" />{actionLabels.sendToSteward}
    </Button>
  </div>;
  return (
    <article
      className={cn(
        'group flex min-w-0', compact && 'knowledge-bot-message',
        isUser ? 'justify-end' : 'justify-start',
      )}
      data-testid={`knowledge-librarian-message-${message.role}`}
    >
      <div className={cn('min-w-0', isUser ? 'flex max-w-[77%] flex-col items-end' : 'w-full')}>
          {isUser ? (
            <UserMessageBubble text={message.content} />
          ) : groundedAnswer ? (
            <div className={compact ? 'space-y-2.5' : 'space-y-3'} data-testid="knowledge-librarian-grounded-answer">
              {/* Restraint: the grounding badge only earns space when grounding is
                  imperfect. A fully grounded answer says so by simply citing sources. */}
              {groundedAnswer.temporaryExcerpt ? <span className="text-xs text-muted-foreground" data-testid="knowledge-temporary-evidence">
                {t('questionTarget.excerpt')}
              </span> : groundedAnswer.groundingStatus !== 'grounded' ? (
                <Badge variant="outline" className="border-black/10 bg-black/5 text-[10px] font-medium text-muted-foreground dark:border-white/10 dark:bg-white/10">
                  {sectionLabels.groundingStatus[groundedAnswer.groundingStatus]}
                </Badge>
              ) : null}
              <div className="min-w-0" data-testid="knowledge-librarian-answer-section">
                {groundedAnswer.temporaryExcerpt
                  ? <blockquote className="whitespace-pre-wrap break-words border-l-2 border-border pl-3">{groundedAnswer.temporaryExcerpt.text}</blockquote>
                  : <AssistantMarkdown text={localTemplate ? localBody! : groundedAnswer.answer} isStreaming={false} />}
              </div>
              {groundedAnswer.conflictSet?.length ? <section className="space-y-1 text-xs" data-testid="knowledge-answer-conflict">
                <h3 className="font-medium text-foreground/80">{sectionLabels.conflicts}</h3>
                <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
                  {groundedAnswer.conflictSet.map((conflict, index) => <li key={`${conflict.key}:${index}`}>
                    {conflict.description}{conflict.stances?.length ? ` ${conflict.stances.join(' / ')}` : ''}
                  </li>)}
                </ul>
              </section> : null}
              {groundedAnswer.rejections?.length ? <section className="space-y-1 text-xs" data-testid="knowledge-answer-rejection">
                <h3 className="font-medium text-foreground/80">{sectionLabels.rejections}</h3>
                <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
                  {groundedAnswer.rejections.map((rejection) => <li key={rejection.refId}>
                    {rejection.refId}: {rejection.visibleReason}
                  </li>)}
                </ul>
              </section> : null}
              {groundedAnswer.claims?.length ? <div className="flex flex-wrap gap-2 text-tiny text-muted-foreground" data-testid="knowledge-claim-status">
                {groundedAnswer.claims.map((claim, index) => <span key={index}>
                  {index + 1}. {t(`librarian.claimKind.${claim.kind}`)}
                  {claim.kind === 'source' && <> · {t('librarian.evidence.quote')} · {t('librarian.evidence.pin')} · {t(`librarian.evidence.${claim.evidenceStatus.semanticSupport}`)}</>}
                </span>)}
              </div> : null}
              <section data-testid="knowledge-librarian-sources-section">
                <div className={compact ? 'flex flex-wrap gap-1.5' : 'grid gap-1.5'}>
                  {groundedAnswer.sources.map((source, index) => (
                    <button
                      key={`${message.id}:source:${source.lookup}`}
                      type="button"
                      className={cn('flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-black/5 dark:hover:bg-white/5', compact && 'knowledge-bot-source')}
                      title={source.path || source.lookup}
                      onClick={() => onOpenCitation({ lookup: source.lookup, title: source.title, excerpt: source.excerpt, path: source.path, score: source.score, sourceRef: source.answerCitation?.sourceRef ?? source.citation?.sourceRef })}
                      data-testid="knowledge-librarian-source"
                    >
                      {compact ? <FileText className="h-3 w-3 shrink-0 text-muted-foreground" /> : <span className="w-4 shrink-0 text-right font-mono text-[10px] text-muted-foreground">{index + 1}</span>}
                      <span className="min-w-0 flex-1 truncate font-medium text-foreground/90">{source.title}</span>
                      <span className={compact ? 'sr-only' : 'min-w-0 max-w-[45%] shrink-0 truncate font-mono text-[10px] text-muted-foreground'}>{source.path || source.lookup}</span>
                    </button>
                  ))}
                  {groundedAnswer.sources.length === 0 ? (
                    <p className="text-xs text-muted-foreground">{groundedAnswer.unknowns[0]}</p>
                  ) : null}
                </div>
              </section>
              {/* Restraint: unknowns, next actions and the retrieval trace are
                  diagnostics. They stay reachable, but folded by default so the
                  answer itself is what the reader meets first. */}
              <details className="group text-xs" data-testid="knowledge-librarian-retrieval-inspector">
                <summary className="inline-flex cursor-pointer select-none items-center gap-1 text-[11px] text-muted-foreground transition-colors hover:text-foreground">
                  {sectionLabels.retrieval}
                </summary>
                <div className="mt-2 space-y-2 border-l border-black/10 pl-3 dark:border-white/10">
                  {localTemplate ? <p className="text-tiny leading-5 text-muted-foreground">{intro} {boundary}</p> : null}
                  {groundedAnswer.unknowns.length > 0 ? (
                    <div data-testid="knowledge-librarian-unknowns-section">
                      <div className="text-[11px] font-medium text-foreground/70">{sectionLabels.unknowns}</div>
                      <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11px] leading-5 text-muted-foreground">
                        {groundedAnswer.unknowns.map((unknown) => <li key={unknown}>{unknown}</li>)}
                      </ul>
                    </div>
                  ) : null}
                  {groundedAnswer.nextActions.length > 0 ? (
                    <div data-testid="knowledge-librarian-next-action-section">
                      <div className="text-[11px] font-medium text-foreground/70">{sectionLabels.nextAction}</div>
                      <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11px] leading-5 text-muted-foreground">
                        {groundedAnswer.nextActions.map((action) => <li key={action}>{action}</li>)}
                      </ul>
                    </div>
                  ) : null}
                  <dl className="grid gap-1 text-[11px] text-muted-foreground">
                    <div className="flex justify-between gap-3"><dt>{sectionLabels.query}</dt><dd className="min-w-0 truncate font-mono">{groundedAnswer.retrieval.query}</dd></div>
                    <div className="flex justify-between gap-3"><dt>{sectionLabels.resultCount}</dt><dd>{groundedAnswer.retrieval.resultCount}</dd></div>
                  </dl>
                  {compact && candidateActions}
                </div>
              </details>
              {!compact && candidateActions}
            </div>
          ) : (
            <AssistantMarkdown text={message.content} isStreaming={false} />
          )}
        {message.citations && message.citations.length > 0 && !groundedAnswer ? (
          <div className="mt-1.5 grid gap-0.5" data-testid="knowledge-librarian-citations" aria-label={citationsLabel}>
            {message.citations.map((citation, index) => (
              <button
                key={`${message.id}:${citation.lookup}`}
                type="button"
                className="flex items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-black/5 dark:hover:bg-white/5"
                onClick={() => onOpenCitation(citation)}
                data-testid="knowledge-librarian-citation"
              >
                <span className="w-4 shrink-0 text-right font-mono text-[10px] text-muted-foreground">{index + 1}</span>
                <span className="min-w-0 flex-1 truncate font-medium text-foreground/90">{citation.title}</span>
                <span className="min-w-0 max-w-[45%] shrink-0 truncate font-mono text-[10px] text-muted-foreground">{citation.lookup}</span>
              </button>
            ))}
          </div>
        ) : null}
        <footer className="mt-1 flex items-center gap-1.5 text-tiny text-muted-foreground">
          {!isUser && (active && (botState === 'idle' || botState === 'listening')
            ? <KnowledgeBotCompanion size={compact ? 32 : 36} state={botState} rest />
            : <KnowledgeBot size={compact ? 32 : 36} state={botState} animated={active} />)}
          <span className={compact ? 'sr-only' : undefined}>{label}</span>
          <time dateTime={message.createdAt} className={compact ? 'sr-only' : undefined}>{new Date(message.createdAt).toLocaleTimeString()}</time>
          <button
            type="button"
            className="inline-flex h-6 w-6 items-center justify-center rounded-md opacity-0 transition-opacity hover:bg-black/5 group-hover:opacity-100 focus-visible:opacity-100 dark:hover:bg-white/10"
            onClick={() => onCopy(message.content)}
            aria-label={copied ? copiedLabel : copyLabel}
            title={copied ? copiedLabel : copyLabel}
            data-testid="knowledge-librarian-copy"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-green-700 dark:text-green-400" /> : <Copy className="h-3.5 w-3.5" />}
          </button>
          {onRelay && <button type="button" disabled={busy} title={relayLabel} onClick={onRelay} data-testid="knowledge-relay-home"
            className="max-w-full truncate rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-black/5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 dark:hover:bg-white/10">
            {relayLabel}
          </button>}
        </footer>
      </div>
    </article>
  );
}

export function KnowledgeAssistantPromptInput({
  value,
  onChange,
  onSubmit,
  disabled,
  running,
  placeholder,
  askLabel,
  hint,
  onFocusChange,
  compact = false,
  children,
}: {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  disabled: boolean;
  running: boolean;
  placeholder: string;
  askLabel: string;
  hint: string;
  onFocusChange?: (focused: boolean) => void;
  compact?: boolean;
  children?: import('react').ReactNode;
}) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = 'auto';
    textarea.style.height = `${Math.min(textarea.scrollHeight, 150)}px`;
  }, [value]);

  return (
    <form
      className={cn('codex-composer-shell rounded-[25px] px-4 py-3', compact && 'knowledge-bot-composer')}
      onSubmit={(event) => {
        event.preventDefault();
        if (!disabled && value.trim()) onSubmit();
      }}
      data-testid="knowledge-librarian-composer"
    >
      <Textarea
        ref={textareaRef}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onFocus={() => onFocusChange?.(true)}
        onBlur={() => onFocusChange?.(false)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && !disabled) {
            event.preventDefault();
            onSubmit();
          }
        }}
        placeholder={placeholder}
        aria-label={placeholder}
        data-testid="knowledge-librarian-question"
        className="min-h-[48px] resize-none border-0 bg-transparent px-0 py-1 text-conversation-body shadow-none focus-visible:ring-0"
        disabled={disabled}
      />
      <div className="mt-1 flex items-center justify-between gap-2">
        {compact ? children : <p className="min-w-0 text-tiny leading-4 text-muted-foreground">{hint}</p>}
        <Button type="submit" size="icon" className="h-8 w-8 shrink-0 rounded-full" disabled={disabled || !value.trim()} data-testid="knowledge-librarian-ask" aria-label={askLabel} title={askLabel}>
          {running ? <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" /> : <ArrowUp className="h-4 w-4" />}
        </Button>
      </div>
    </form>
  );
}

export function KnowledgeAssistantErrorCard({
  error,
  retryLabel,
  dismissLabel,
  title,
  onRetry,
  onDismiss,
}: {
  error: string;
  retryLabel: string;
  dismissLabel: string;
  title: string;
  onRetry: () => void;
  onDismiss: () => void;
}) {
  return (
    <div
      className="rounded-xl border border-red-500/25 bg-red-500/10 p-3 text-sm text-red-700 dark:text-red-400"
      data-testid="knowledge-librarian-error"
      role="alert"
    >
      <div className="flex items-start gap-2">
        <KnowledgeBot state="failed" size={36} />
        <div className="min-w-0 flex-1">
          <div className="font-medium">{title}</div>
          <p className="mt-1 break-words text-xs leading-5">{error}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" className="h-7 rounded-md px-2 text-[11px]" onClick={onRetry} data-testid="knowledge-librarian-retry">
              <RotateCcw className="mr-1.5 h-3 w-3" />
              {retryLabel}
            </Button>
            <Button type="button" variant="ghost" size="sm" className="h-7 rounded-md px-2 text-[11px]" onClick={onDismiss}>
              {dismissLabel}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
