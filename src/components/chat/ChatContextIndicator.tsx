import { useEffect, useId, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import TokenTag from '@lobehub/ui/es/chat/TokenTag/TokenTag';
import { Brain, ChevronRight, X } from 'lucide-react';
import { useDismissOnOutside } from '@/components/settings/primitives/usePopover';
import { useContextRingPopover } from './useContextRingPopover';
import { useOverlayPortalContainer } from '@/components/ui/overlay-portal';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { hostApi } from '@/lib/host-api';
import { cn } from '@/lib/utils';
import type { MemoryInjectionReceiptEntry, SessionCompactionStatus } from '@shared/host-api/contract';
import type { ContextSourceGroup } from '@shared/types/context-display';
import type { WorkspaceContextRange } from '@shared/types/workspace';

type Props = {
  sessionKey: string;
  sessionId?: string;
  contextRange?: WorkspaceContextRange | null;
  compactionStatus?: SessionCompactionStatus | null;
  onOpen?: () => void;
};

const compact = (value: number, locale: string) => value.toLocaleString(locale, { notation: 'compact', maximumFractionDigits: 1 });
const full = (value: number, locale: string) => value.toLocaleString(locale);

function SourceRow({ label, chars, color, share, children }: { label: string; chars: number | null; color: string; share: number | null; children?: ReactNode }) {
  const { t, i18n } = useTranslation('chat');
  return <div className="chat-context-source-row">
    <span className={cn('size-2.5 rounded-sm', color)} aria-hidden="true" />
    <span className="min-w-0" title={label}>{label}</span>
    <span className="tabular-nums text-muted-foreground" title={chars == null ? undefined : t('contextDisplay.chars', { value: full(chars, i18n.language) })}>{chars == null ? '—' : compact(chars, i18n.language)}</span>
    <span className="text-right font-medium tabular-nums" title={t('contextDisplay.sourceShare')}>{share == null ? '—' : share.toLocaleString(i18n.language, { style: 'percent', maximumFractionDigits: 1 })}</span>
    {children ?? <span aria-hidden="true" />}
  </div>;
}

function SourceGroup({ label, group, color, share, defaultOpen = false }: { label: string; group: ContextSourceGroup; color: string; share: number | null; defaultOpen?: boolean }) {
  const { t, i18n } = useTranslation('chat');
  if (!group.entries.length) return <SourceRow label={label} chars={group.chars} color={color} share={share} />;
  return <details className="group chat-context-source-group" data-testid="chat-context-source-group" open={defaultOpen}>
    <summary className="cursor-pointer list-none rounded-md focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
      <SourceRow label={`${label} · ${group.totalEntries}`} chars={group.chars} color={color} share={share}>
        <ChevronRight className="size-3 shrink-0 text-muted-foreground transition-transform group-open:rotate-90 motion-reduce:transition-none" aria-hidden="true" />
      </SourceRow>
    </summary>
    <ul className="mb-2 ml-5 space-y-2 border-l border-border pl-3" data-testid="chat-context-source-entries">
      {group.entries.map((entry, index) => <li key={`${entry.name}:${index}`} className="min-w-0">
        <div className="flex items-start justify-between gap-3">
          <span className="min-w-0 break-all font-mono">{entry.name}</span>
          <span className="shrink-0 tabular-nums text-muted-foreground">{entry.chars == null ? t('contextDisplay.unknown') : full(entry.chars, i18n.language)}</span>
        </div>
        {entry.path && <p className="mt-0.5 break-all text-muted-foreground">{entry.path}</p>}
        {entry.status !== 'included' && <p className="mt-0.5 text-amber-700 dark:text-amber-400">{t(`contextDisplay.fileStatus.${entry.status}`)}{entry.status === 'truncated' && entry.rawChars != null ? ` · ${t('contextDisplay.originalChars', { value: full(entry.rawChars, i18n.language) })}` : ''}</p>}
      </li>)}
      {group.totalEntries > group.entries.length && <li className="text-muted-foreground">{t('contextDisplay.moreEntries', { count: group.totalEntries - group.entries.length })}</li>}
    </ul>
  </details>;
}

function MemoryHistory({ sessionKey, sessionId, reportGeneratedAt }: { sessionKey: string; sessionId?: string; reportGeneratedAt: number }) {
  const { t, i18n } = useTranslation('chat');
  const [expanded, setExpanded] = useState(false);
  const [receiptResult, setReceiptResult] = useState<{ key: string; state: 'ready' | 'error'; receipts: MemoryInjectionReceiptEntry[] } | null>(null);
  const [retry, setRetry] = useState(0);
  const receiptKey = JSON.stringify([sessionKey, sessionId, reportGeneratedAt, retry]);
  const receiptState = receiptResult?.key === receiptKey ? receiptResult.state : 'loading';
  const receipts = receiptResult?.key === receiptKey && receiptResult.state === 'ready' ? receiptResult.receipts : [];
  useEffect(() => {
    let cancelled = false;
    void hostApi.memory.injectionReceipts({ sessionKey, limit: 8 }).then(result => {
      if (cancelled) return;
      if (!result.success) throw new Error('receipt_read_failed');
      // Receipts are timestamped session history; they have no report/generation identity.
      setReceiptResult({ key: receiptKey, state: 'ready', receipts: result.receipts.filter(receipt => receipt.sessionKey === sessionKey).sort((a, b) => b.createdAt - a.createdAt).slice(0, 8) });
    }).catch(() => { if (!cancelled) setReceiptResult({ key: receiptKey, state: 'error', receipts: [] }); });
    return () => { cancelled = true; };
  }, [sessionKey, receiptKey]);

  if (!receipts.length && !expanded && receiptState !== 'error') return null;

  return <details className="group/memory chat-context-memory" onToggle={event => setExpanded(event.currentTarget.open)}>
    <summary className="flex cursor-pointer list-none items-center gap-2 rounded-md py-1.5 font-medium [&::-webkit-details-marker]:hidden">
      <Brain aria-hidden="true" className="text-muted-foreground" />
      <span className="flex-1">{t('contextDisplay.memory')}</span>
      <ChevronRight aria-hidden="true" className="text-muted-foreground group-open/memory:rotate-90" />
    </summary>
    {expanded && <div className="space-y-2 pb-2 pt-1">
        <p className="mb-2 text-xs leading-5 text-muted-foreground">{t('contextDisplay.memoryScope')}</p>
        {receiptState === 'loading' && <p role="status" className="text-muted-foreground">{t('contextDisplay.memoryLoading')}</p>}
        {receiptState === 'error' && <p role="status" className="flex items-center justify-between gap-2 text-muted-foreground">{t('contextDisplay.memoryError')}<button type="button" className="rounded-md px-2 py-1 text-foreground hover:bg-black/5 focus-visible:ring-1 focus-visible:ring-ring dark:hover:bg-white/10" onClick={() => setRetry(value => value + 1)}>{t('contextDisplay.retry')}</button></p>}
        {receiptState === 'ready' && !receipts.length && <p className="text-muted-foreground">{t('contextDisplay.memoryNone')}</p>}
        {receiptState === 'ready' && receipts.map((receipt, index) => <details key={`${receipt.source}:${receipt.createdAt}:${index}`} className="group mb-2" data-testid="chat-context-memory-receipt">
          <summary className="flex cursor-pointer list-none items-start gap-2 rounded-md focus-visible:ring-1 focus-visible:ring-ring [&::-webkit-details-marker]:hidden"><ChevronRight className="mt-0.5 size-3 shrink-0 group-open:rotate-90" aria-hidden="true" /><span className="min-w-0 flex-1 break-all">{receipt.source}</span><span className="shrink-0 text-muted-foreground">{t('contextDisplay.memorySelected', { count: receipt.selected.length })}</span></summary>
          <div className="ml-5 mt-2 space-y-1 break-all text-muted-foreground"><p>{timestamp(receipt.createdAt, i18n.language)} · {t('contextDisplay.chars', { value: full(receipt.budgetCharsApplied, i18n.language) })}</p>{receipt.selected.map((ref, refIndex) => <p className="font-mono" key={refIndex}>{ref}</p>)}{receipt.omitted.length > 0 && <p>{t('contextDisplay.memoryOmitted', { count: receipt.omitted.length })}</p>}</div>
        </details>)}
    </div>}
  </details>;
}

const timestamp = (value: number, locale: string) => new Date(value).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });

export function ChatContextIndicator({ sessionKey, sessionId, contextRange, compactionStatus, onOpen }: Props) {
  const { t, i18n } = useTranslation('chat');
  const id = useId();
  const portal = useOverlayPortalContainer();
  const { triggerRef, layerRef, mounted, open, setOpen, style, placement } = useContextRingPopover();
  const [tooltipOpen, setTooltipOpen] = useState(false);
  const matchingRange = contextRange?.sessionKey === sessionKey && (!sessionId || !contextRange.sessionId || contextRange.sessionId === sessionId) ? contextRange : null;
  const composition = matchingRange?.composition && (!sessionId || matchingRange.composition.sessionId === sessionId) ? matchingRange.composition : null;
  const used = matchingRange?.usageSource === 'unavailable' ? null : matchingRange?.usedTokens ?? null;
  const limit = matchingRange?.maxTokens ?? null;
  const truncatedMessageCount = matchingRange ? compactionStatus?.truncatedMessageCount ?? matchingRange.truncatedMessageCount ?? null : null;
  const validUsed = used != null && Number.isFinite(used) && used >= 0 ? used : null;
  const validLimit = limit != null && Number.isFinite(limit) && limit > 0 ? limit : null;
  const utilisation = validUsed != null && validLimit != null ? validUsed / validLimit : null;
  const percent = utilisation?.toLocaleString(i18n.language, { style: 'percent', maximumFractionDigits: 0 });
  const status = utilisation == null ? 'unknown' : utilisation >= 0.9 ? 'overload' : utilisation >= 0.7 ? 'low' : 'normal';
  const sourceParts = composition ? [
    { id: 'currentTurn', chars: composition.currentTurnChars, color: 'bg-blue-500' },
    { id: 'tools', chars: composition.tools.chars, group: composition.tools, color: 'bg-orange-500' },
    { id: 'runtimeContext', chars: composition.runtimeContextChars, color: 'bg-teal-500' },
    { id: 'instructions', chars: composition.instructionsChars, color: 'bg-amber-500' },
    { id: 'skills', chars: composition.skills.chars, group: composition.skills, color: 'bg-zinc-400' },
    { id: 'workspaceFiles', chars: composition.workspaceFiles.chars, group: composition.workspaceFiles, color: 'bg-zinc-500' },
  ].sort((a, b) => (b.chars ?? -1) - (a.chars ?? -1)) : [];
  const hasSourceMeasurement = sourceParts.some(part => part.chars != null);
  const sourceTotalChars = sourceParts.reduce((total, part) => total + (part.chars ?? 0), 0);
  const sourceShare = (chars: number | null) => chars != null && sourceTotalChars > 0 ? chars / sourceTotalChars : null;
  const close = (restoreFocus = false) => {
    setOpen(false);
    if (restoreFocus) triggerRef.current?.focus({ preventScroll: true });
    setTooltipOpen(false);
  };
  useDismissOnOutside({ open, onDismiss: () => close(), onEscape: () => close(true), refs: [triggerRef, layerRef] });

  const usageLabel = validUsed == null ? t('contextDisplay.unknown')
    : validLimit == null ? t('contextDisplay.usedOnly', { value: full(validUsed, i18n.language) })
    : t('contextDisplay.usedOfTotal', { used: full(validUsed, i18n.language), max: full(validLimit, i18n.language) });
  const label = validUsed != null && validLimit != null
    ? t('contextDisplay.ariaLabel', { used: full(validUsed, i18n.language), max: full(validLimit, i18n.language) })
    : `${t('contextDisplay.title')} · ${usageLabel}`;
  const color = status === 'overload' ? 'text-red-700 dark:text-red-400' : status === 'low' ? 'text-amber-700 dark:text-amber-400' : 'text-muted-foreground';
  const measurementNotes = <>
    {validUsed != null && <p>{t(matchingRange?.usageSource === 'last-request' ? 'contextDisplay.lastRequest' : 'contextDisplay.currentSnapshot')}</p>}
    {composition?.modelRef && composition.modelRef !== matchingRange?.modelRef && <p>{composition.modelRef}</p>}
    {matchingRange?.retainedMessageCount != null && <p>{t('contextDisplay.loadedMessages', { count: matchingRange.retainedMessageCount })}</p>}
  </>;
  return <>
    <Tooltip open={!mounted && tooltipOpen} onOpenChange={setTooltipOpen} disableHoverableContent>
      <TooltipTrigger asChild>
        <button
          ref={triggerRef}
          type="button"
          className="chat-context-token-tag"
          data-testid="chat-context-indicator"
          data-status={status}
          aria-label={label}
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          aria-haspopup="dialog"
          onClick={event => {
            if (event.detail !== 0) return;
            if (open) {
              close();
              return;
            }
            setTooltipOpen(false);
            onOpen?.();
            setOpen(true);
            if (event.detail === 0) requestAnimationFrame(() => {
              const panel = layerRef.current;
              if (panel && !panel.inert) panel.querySelector('button')?.focus({ preventScroll: true });
            });
          }}
          onDoubleClick={() => {
            if (open) {
              close();
              return;
            }
            setTooltipOpen(false);
            onOpen?.();
            setOpen(true);
          }}
        >
          <TokenTag as="span" role="presentation" tabIndex={-1} aria-hidden="true" size={16} value={utilisation == null ? 0 : validUsed!} maxValue={validLimit ?? 1} showInfo={false} className="pointer-events-none" style={{ height: 18, width: 18, color: 'inherit', background: 'transparent' }} />
        </button>
      </TooltipTrigger>
      {!mounted && <TooltipContent side="top" collisionPadding={8} className="max-w-[calc(100vw-16px)]" data-testid="chat-context-tooltip">
        {label}
      </TooltipContent>}
    </Tooltip>
    {mounted && createPortal(<div
      ref={layerRef}
      id={id}
      role="dialog"
      inert={!open}
      aria-hidden={!open || undefined}
      aria-label={t('contextDisplay.title')}
      style={style}
      className="chat-context-details"
      data-testid="chat-context-details"
      data-side={placement}
    >
      <header>
        <div className="min-w-0">
          <h2>{t('contextDisplay.title')}</h2>
          {matchingRange?.modelRef && <p className="truncate text-xs text-muted-foreground" title={matchingRange.modelRef}>{matchingRange.modelRef}</p>}
        </div>
        <button type="button" className="chat-context-close" aria-label={t('contextDisplay.close')} onClick={() => close(true)}><X aria-hidden="true" /></button>
      </header>
      <div className="chat-context-usage-summary">
        <div className="chat-context-usage-figures">
          <div className="min-w-0 flex-1">
            <strong data-testid="chat-context-usage">{usageLabel}</strong>
            {validLimit != null && <p>{validUsed == null
              ? t('contextDisplay.capacity', { value: full(validLimit, i18n.language) })
              : t('contextDisplay.remaining', { value: full(Math.max(0, validLimit - validUsed), i18n.language) })}</p>}
            {validUsed == null && <p>{t('contextDisplay.usagePending')}</p>}
          </div>
          {percent != null && <span className={cn('chat-context-percent shrink-0', status !== 'normal' && color)}>
            <span aria-hidden="true">{t('contextDisplay.usedPercent', { value: percent })}</span>
            <span className="sr-only">{t('contextDisplay.usedPercent', { value: percent })}</span>
          </span>}
        </div>
        {utilisation != null && <div aria-hidden="true" className="chat-context-usage-meter">
          <span className={cn(status !== 'normal' && color)} style={{ width: `${Math.min(utilisation, 1) * 100}%` }} />
        </div>}
      </div>
      <div className="chat-context-source-scroll" data-testid="chat-context-source-scroll">
        <section className="chat-context-composition" aria-label={t('contextDisplay.composition')}>
          <div className="chat-context-composition-heading">
            <h3>{t('contextDisplay.composition')}</h3>
            {sourceParts.some(part => part.group?.entries.length) && <button type="button" data-testid="chat-context-detailed-breakdown" onClick={() => {
              layerRef.current?.querySelectorAll<HTMLDetailsElement>('.chat-context-source-group').forEach(detail => { detail.open = true; });
            }}>{t('contextDisplay.detailedBreakdown')}</button>}
          </div>
          {composition ? <>
            <p className="chat-context-measurement">{t('contextDisplay.sourceTotal', { value: hasSourceMeasurement ? full(sourceTotalChars, i18n.language) : '—' })}</p>
            {sourceTotalChars > 0 && <div className="chat-context-composition-line" data-testid="chat-context-composition-bar" role="img" aria-label={t('contextDisplay.sourceShare')}>
              {sourceParts.map(part => part.chars != null && part.chars > 0 && <span key={part.id} className={part.color} style={{ width: `${part.chars / sourceTotalChars * 100}%` }} />)}
            </div>}
            <div className="chat-context-source-row chat-context-column-headings">
              <span aria-hidden="true" /><span>{t('contextDisplay.source')}</span><span>{t('contextDisplay.characters')}</span><span title={t('contextDisplay.sourceShare')}>{t('contextDisplay.share')}</span>
            </div>
            {sourceParts.map(part => part.group
              ? <SourceGroup key={part.id} label={t(`contextDisplay.${part.id}`)} group={part.group} color={part.color} share={sourceShare(part.chars)} defaultOpen={part.id === 'workspaceFiles'} />
              : <SourceRow key={part.id} label={t(`contextDisplay.${part.id}`)} chars={part.chars} color={part.color} share={sourceShare(part.chars)} />)}
          </> : <p className="chat-context-measurement" data-testid="chat-context-composition-pending">{t('contextDisplay.compositionPending')}</p>}
        </section>
        {composition && <MemoryHistory sessionKey={sessionKey} sessionId={sessionId} reportGeneratedAt={composition.generatedAt} />}
      </div>
      {(validUsed != null || composition || matchingRange?.retainedMessageCount != null || (truncatedMessageCount ?? 0) > 0) && <div className="chat-context-provenance">
          {truncatedMessageCount != null && truncatedMessageCount > 0 && <p className="text-amber-700 dark:text-amber-400" data-testid="chat-context-hidden-messages">{t('contextDisplay.hiddenMessages', { count: truncatedMessageCount })}</p>}
          {composition ? (
            <div data-testid="chat-context-report-provenance">
              {measurementNotes}
              <p>{t(composition.source === 'estimate' ? 'contextDisplay.estimatedReport' : 'contextDisplay.runtimeReport')} · <time dateTime={new Date(composition.generatedAt).toISOString()}>{timestamp(composition.generatedAt, i18n.language)}</time></p>
            </div>
          ) : measurementNotes}
      </div>}
    </div>, portal ?? document.body)}
  </>;
}
