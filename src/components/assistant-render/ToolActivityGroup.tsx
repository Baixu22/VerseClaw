import { useId, type ReactNode } from 'react';
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'motion/react';
import { Archive, ArrowUpRight, Bot, BrainCircuit, Camera, ChevronDown, Database, Download, FileCode2, FileCog, FilePenLine, FilePlus2, FileText, FileType2, FlaskConical, FolderOpen, GitBranch, GitCommitHorizontal, GitCompareArrows, GitMerge, Globe, Hammer, Image, ImagePlus, ListTodo, Mouse, MousePointerClick, Network, Package, Presentation, Search, Table2, Terminal, Trash2, Upload, Wrench } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Shimmer } from '@/components/ai-elements/shimmer';
import { ExecutionGraphCard } from '@/pages/Chat/ExecutionGraphCard';
import { useDraftSessions } from '@/components/assistant-render/MessageReferences';
import { useChatStore } from '@/stores/chat';
import { cn } from '@/lib/utils';
import {
  extractSessionSendReceipt,
  extractSessionSpawnChild,
  resolveSessionsSendTarget,
  type ToolActivityGroupModel,
  type ToolActivityKind,
  type ToolActivityIconId,
} from '@/pages/Chat/tool-activity-groups';

const ICONS = { read: FileText, write: FilePlus2, edit: FilePenLine, search: Search, web: Globe, command: Terminal, other: Wrench,
  folder: FolderOpen, code: FileCode2, image: Image, pdf: FileType2, table: Table2, config: FileCog,
  'browser-click': MousePointerClick, 'browser-screenshot': Camera, 'browser-scroll': Mouse,
  git: GitBranch, 'git-diff': GitCompareArrows, 'git-commit': GitCommitHorizontal, 'git-merge': GitMerge,
  test: FlaskConical, build: Hammer, package: Package, network: Network, database: Database,
  memory: BrainCircuit, agent: Bot, plan: ListTodo, 'generate-image': ImagePlus, presentation: Presentation,
  download: Download, upload: Upload, archive: Archive, delete: Trash2 };

export function ToolActivityIcon({ kind, iconId = kind, animated = false }: { kind: ToolActivityKind; iconId?: ToolActivityIconId; animated?: boolean }) {
  const Icon = ICONS[iconId];
  return (
    <span className="tool-activity-icon" data-kind={kind} data-icon={iconId} data-animated={animated ? 'true' : 'false'} aria-hidden="true">
      <Icon strokeWidth={1.5} className="tool-activity-icon-base" />
    </span>
  );
}

export function ToolActivityGroup({ group, expanded, onExpandedChange, expandedStepIds, onStepExpandedChange, children }: {
  group: ToolActivityGroupModel;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  children?: ReactNode;
  expandedStepIds?: ReadonlySet<string>;
  onStepExpandedChange?: (stepId: string, expanded: boolean) => void;
}) {
  const { t, i18n } = useTranslation('chat');
  const contentId = useId();
  const current = group.current;
  const active = Boolean(current) && group.status === 'running';
  const isRunning = active && Boolean(group.isCurrent);
  const kinds = [...new Set(group.entries.map(entry => entry.kind))];
  const completed = new Intl.ListFormat(i18n?.language, { style: 'long', type: 'conjunction' })
    .format(kinds.map(kind => t(`toolActivity.completed.${kind}`)));
  const action = current ? t(`toolActivity.running.${current.kind}`) : completed;
  const failedTarget = group.failedEntry?.target ?? group.failedEntry?.name;
  const target = active ? current?.target ?? current?.name : undefined;
  const failureLabel = failedTarget ? t('toolActivity.failedTarget', { target: failedTarget }) : undefined;
  const { openSession } = useDraftSessions();
  const toolSteps = group.steps.filter((step) => step.kind === 'tool');
  const soleSendStep = !active && toolSteps.length === 1 && group.terminals.length === 0
    && toolSteps[0].label.trim().toLowerCase() === 'sessions_send'
    ? toolSteps[0]
    : undefined;
  const soleSendResult = soleSendStep
    ? group.steps.find((step) => step.id === `tool-result-${soleSendStep.id}`)
    : undefined;
  const soleSendReceipt = soleSendStep ? extractSessionSendReceipt(soleSendStep, soleSendResult) : null;
  const soleSpawnStep = !active && toolSteps.length === 1 && group.terminals.length === 0
    && toolSteps[0].label.trim().toLowerCase() === 'sessions_spawn'
    ? toolSteps[0]
    : undefined;
  const soleSpawnResult = soleSpawnStep
    ? group.steps.find((step) => step.id === `tool-result-${soleSpawnStep.id}`)
    : undefined;
  const soleSpawnChild = soleSpawnStep ? extractSessionSpawnChild(soleSpawnStep, soleSpawnResult) : null;
  const linkedSessionKey = soleSendReceipt?.targetSessionKey ?? soleSpawnChild?.childSessionKey;
  const linkedSessionTitle = useChatStore((state) => {
    if (!linkedSessionKey) return undefined;
    const labeled = state.sessionLabels[linkedSessionKey];
    if (labeled) return labeled;
    const match = state.sessions.find((session) => session.key === linkedSessionKey);
    return match?.label ?? match?.displayName ?? match?.derivedTitle;
  });
  const soleSendTarget = soleSendStep && soleSendReceipt
    ? (linkedSessionTitle
      ? (linkedSessionTitle.startsWith('@') ? linkedSessionTitle : `@${linkedSessionTitle}`)
      : (resolveSessionsSendTarget(soleSendStep, soleSendReceipt) ?? '@session'))
    : undefined;
  const soleSendHeadline = soleSendReceipt && soleSendTarget
    ? (soleSendReceipt.purpose
      ? t(`sessionInterMessage.sentPurpose.${soleSendReceipt.purpose}`, { target: soleSendTarget })
      : t('sessionInterMessage.sentTo', { target: soleSendTarget }))
    : undefined;
  const soleSpawnLabel = soleSpawnChild
    ? (linkedSessionTitle || soleSpawnChild.label || soleSpawnChild.childSessionKey)
    : undefined;
  const soleSpawnHeadline = soleSpawnChild && soleSpawnLabel
    ? t('sessionFamily.spawnedChild', { session: soleSpawnLabel })
    : undefined;
  const soleSendStatus = soleSendReceipt
    ? t(`sessionInterMessage.delivery.${soleSendReceipt.phase}`)
    : soleSpawnChild?.status === 'accepted'
      ? t('sessionInterMessage.delivery.accepted')
      : soleSpawnChild?.status
        ? t(`sessionFamily.status.${soleSpawnChild.status}`)
        : undefined;
  const label = soleSendHeadline ?? soleSpawnHeadline
    ?? (group.status === 'error' ? failureLabel ?? t('toolActivity.failed', { action: group.pendingResult ? t('toolActivity.pendingResult') : completed })
      : group.status === 'aborted' ? t('toolActivity.stopped') : group.pendingResult ? t('toolActivity.pendingResult') : action);
  const summaryText = target ? `${label} ${target}` : label;
  const summaryEntry = active ? current : group.failedEntry ?? group.entries[0];
  const isSendFailed = soleSendReceipt?.phase === 'rejected' || soleSendReceipt?.phase === 'expired';
  const jumpButtonLabel = soleSpawnChild
    ? (soleSpawnLabel ?? soleSpawnChild.childSessionKey)
    : soleSendTarget;

  return (
    <section
      className="tool-activity-group"
      data-testid="chat-tool-activity-group"
      data-group-id={group.id}
      data-status={group.status}
      data-expanded={expanded ? 'true' : 'false'}
      data-running={isRunning ? 'true' : 'false'}
      data-sessions-send-phase={soleSendReceipt?.phase}
      data-sessions-spawn-child={soleSpawnChild?.childSessionKey}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
      <button
        type="button"
        className={cn('tool-activity-toggle', (group.status === 'error' || isSendFailed) && 'text-destructive')}
        data-testid="chat-tool-activity-toggle"
        aria-expanded={expanded}
        aria-controls={expanded ? contentId : undefined}
        onClick={() => onExpandedChange(!expanded)}
        title={target ?? label}
      >
        <ToolActivityIcon
          key={isRunning && !expanded ? current?.id : 'idle'}
          kind={summaryEntry?.kind ?? 'other'}
          iconId={soleSendReceipt ? 'network' : soleSpawnChild ? 'agent' : summaryEntry?.iconId}
          animated={isRunning && !expanded}
        />
        <span className="tool-activity-label" data-testid="chat-tool-activity-label">
          {isRunning && !expanded ? <span key={current?.id} className="tool-activity-text-enter" data-testid="chat-tool-activity-text-enter" data-tool-id={current?.id}>
            <Shimmer className="tool-activity-shimmer">{summaryText}</Shimmer>
          </span> : <span>{summaryText}</span>}
        </span>
        {soleSendStatus && (
          <span
            className={cn(
              'ml-1 shrink-0 rounded-md border border-border/60 bg-surface-input px-1.5 py-0.5 text-[11px] leading-4 tabular-nums',
              isSendFailed ? 'border-destructive/30 text-destructive' : 'text-muted-foreground',
            )}
            data-testid="chat-tool-activity-send-status"
          >
            {soleSendStatus}
          </span>
        )}
        {active && failureLabel && (
          <span className="tool-activity-failure" title={failureLabel}>{failureLabel}</span>
        )}
        <ChevronDown strokeWidth={1.5} className={cn('tool-activity-chevron', expanded && 'is-expanded')} />
      </button>
      {openSession && linkedSessionKey && jumpButtonLabel && (
        <button
          type="button"
          onClick={() => openSession(linkedSessionKey)}
          data-testid="chat-tool-activity-open-session"
          title={linkedSessionKey}
          className="inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-border/75 bg-surface-input px-2 text-xs text-muted-foreground transition-colors hover:border-border hover:bg-black/5 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:hover:bg-white/10"
        >
          <span className="max-w-36 truncate">{jumpButtonLabel}</span>
          <ArrowUpRight className="size-3 shrink-0" aria-hidden="true" />
        </button>
      )}
      </div>
      <AnimatePresence initial={false}>
      {expanded && (
        <AnimatedToolDetails
          key="details"
          id={contentId}
        >
        <div className="tool-activity-details" data-testid="chat-tool-activity-details">
          <ExecutionGraphCard
            agentLabel={group.agentLabel}
            steps={group.steps}
            terminals={group.terminals}
            traceId={group.traceId}
            active={active}
            suppressThinking
            appearance="activity"
            currentToolId={isRunning ? current?.id : undefined}
            expandedStepIds={expandedStepIds}
            onStepExpandedChange={onStepExpandedChange}
            renderToolIcon={(kind, _reveal, iconId) => <ToolActivityIcon kind={kind} iconId={iconId} />}
          />
          {children}
        </div>
        </AnimatedToolDetails>
      )}
      </AnimatePresence>
    </section>
  );
}

function AnimatedToolDetails({ id, children }: { id: string; children: ReactNode }) {
  const present = useIsPresent();
  const reducedMotion = useReducedMotion();
  return <motion.div id={id} className="overflow-hidden" inert={!present} aria-hidden={!present || undefined}
    initial={{ height: 0, opacity: 0 }}
    animate={{ height: 'auto', opacity: 1 }}
    exit={{ height: 0, opacity: 0, transition: { duration: reducedMotion ? 0 : 0.16 } }}
    transition={{ duration: reducedMotion ? 0 : 0.24, ease: [0.22, 1, 0.36, 1], opacity: { duration: reducedMotion ? 0 : 0.14 } }}>
    {children}
  </motion.div>;
}
