import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import {
  AlertTriangle,
  FileText,
  PencilLine,
  Search,
  Terminal,
  Wrench,
} from 'lucide-react';
import { cn } from '@/lib/utils';

/* eslint-disable react-refresh/only-export-components */

/**
 * Compact tool-call chip adapted from ReactBits' CallChip.
 *
 * Source: https://www.reactbits.dev/micro/call-chip
 *
 * Kept from the reference: the progress wash, the live/fixed timer and the
 * red failure state. A finished call keeps its own tool icon in grey rather
 * than turning into a green check, so a list of calls reads by what each one
 * did. `plain` drops the chip shape for rows of the process timeline: no fill,
 * no border, no wash, only icon, label, a mono target and the time.
 */

export type CallChipStatus = 'idle' | 'running' | 'done' | 'error';
export type CallChipIcon = 'terminal' | 'file' | 'search' | 'edit' | 'tool';

export type CallChipProps = {
  name: string;
  argument?: string;
  status?: CallChipStatus;
  icon?: CallChipIcon | ReactNode;
  startedAt?: number;
  durationMs?: number;
  expectedMs?: number;
  showTimer?: boolean;
  statusLabel?: string;
  trailing?: ReactNode;
  children?: ReactNode;
  className?: string;
  style?: CSSProperties;
  /** A timeline row: no chip fill, border or progress wash. */
  plain?: boolean;
};

const ICONS = {
  terminal: Terminal,
  file: FileText,
  search: Search,
  edit: PencilLine,
  tool: Wrench,
} as const;

export function inferCallChipIcon(name: string): CallChipIcon {
  const normalized = name.toLowerCase();
  if (/(search|grep|find|web_fetch|web_search|browse|url)/.test(normalized)) return 'search';
  if (/(read|write|edit|patch|file|apply|image_generate)/.test(normalized)) return 'file';
  if (/(exec|bash|shell|command|terminal|process|run)/.test(normalized)) return 'terminal';
  return 'tool';
}

function formatElapsed(ms: number): string {
  const clamped = Math.max(0, ms);
  if (clamped < 1_000) return `${Math.round(clamped)} ms`;
  if (clamped < 10_000) return `${(clamped / 1000).toFixed(1)} s`;
  return `${Math.round(clamped / 1000)} s`;
}

export function CallChip({
  name,
  argument,
  status = 'running',
  icon = 'tool',
  startedAt,
  durationMs,
  expectedMs = 2_500,
  showTimer = true,
  statusLabel,
  trailing,
  children,
  className,
  style,
  plain = false,
}: CallChipProps) {
  const rootRef = useRef<HTMLSpanElement>(null);
  const [mountedAt, setMountedAt] = useState<number | null>(null);
  const [now, setNow] = useState<number | null>(null);
  const [progress, setProgress] = useState(0);

  const isRunning = status === 'running';
  const isDone = status === 'done';
  const isError = status === 'error';
  const targetProgress = isRunning ? 0.92 : isDone ? 1 : isError ? 0.92 : 0;

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const stamp = Date.now();
      setMountedAt(stamp);
      setNow(stamp);
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (!isRunning) return undefined;
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [isRunning]);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => setProgress(targetProgress));
    return () => window.cancelAnimationFrame(frame);
  }, [targetProgress]);

  const elapsed = durationMs ?? (isRunning && now != null
    ? Math.max(0, now - (startedAt ?? mountedAt ?? now))
    : undefined);
  const hasTimer = showTimer && elapsed != null;
  const accessibleLabel = [
    name,
    argument,
    statusLabel,
  ].filter(Boolean).join(', ');
  const fillBackground = isDone
    ? 'transparent'
    : isError
      ? 'color-mix(in oklab, var(--color-text-error) 12%, transparent)'
      : 'color-mix(in oklab, var(--color-text-foreground) 7%, transparent)';

  const leading = useMemo(() => {
    if (status === 'error') {
      return <AlertTriangle className="size-3.5" strokeWidth={1.85} />;
    }
    if (typeof icon === 'string') {
      const Icon = ICONS[icon as CallChipIcon] ?? Wrench;
      return <Icon className="size-3.5" strokeWidth={1.75} />;
    }
    return icon;
  }, [icon, status]);

  return (
    <span
      ref={rootRef}
      role="status"
      aria-busy={isRunning || undefined}
      aria-label={accessibleLabel || undefined}
      data-status={status}
      data-testid="chat-call-chip"
      data-plain={plain ? 'true' : undefined}
      className={cn(
        'group relative inline-flex min-w-0 max-w-full items-center overflow-hidden',
        // Size, ink and gap come from `.call-chip--plain` in a timeline row; a
        // Tailwind utility here would win over that rule (same specificity,
        // emitted later), so the chip-only utilities stay in this branch.
        plain ? 'call-chip--plain' : 'h-8 gap-2 rounded-lg border px-3 text-xs leading-none text-foreground',
        !plain && (isDone ? 'border-transparent bg-transparent' : 'border-border/60 bg-surface-input'),
        !plain && 'transition-[border-color,background-color,color] duration-150',
        !plain && isRunning && 'border-border',
        !plain && isError && 'border-destructive/35 bg-destructive/[0.04]',
        className,
      )}
      style={style}
    >
      {!plain && <span
        aria-hidden="true"
        data-testid="chat-call-chip-progress"
        className="call-chip-progress pointer-events-none absolute inset-0 origin-left motion-reduce:!transition-none"
        style={{
          backgroundColor: fillBackground,
          transform: `scaleX(${progress})`,
          transition: isRunning
            ? `transform ${expectedMs}ms linear`
            : 'transform 220ms cubic-bezier(0.23, 1, 0.32, 1), background-color 140ms ease',
        }}
      />}
      <span
        className={cn(
          'relative flex size-4 shrink-0 items-center justify-center',
          isError ? 'text-destructive' : 'text-muted-foreground',
        )}
        aria-hidden="true"
      >
        {leading}
      </span>
      <span className="relative min-w-0 max-w-[12rem] truncate font-medium text-foreground/90" data-part="name" title={name} aria-hidden="true">
        {children ?? name}
      </span>
      {argument ? (
        <span
          className="relative min-w-0 flex-1 truncate font-mono text-[12px] text-muted-foreground/90"
          data-part="argument"
          title={argument}
          aria-hidden="true"
        >
          {argument}
        </span>
      ) : null}
      {hasTimer ? (
        <span className="relative shrink-0 font-mono text-[12px] tabular-nums text-muted-foreground/70" data-part="time" aria-hidden="true">
          {formatElapsed(elapsed)}
        </span>
      ) : null}
      {trailing ? (
        <span className="relative flex shrink-0 items-center" aria-hidden="true">
          {trailing}
        </span>
      ) : null}
      <span className="sr-only">{accessibleLabel}</span>
    </span>
  );
}
