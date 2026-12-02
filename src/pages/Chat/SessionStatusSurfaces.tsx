/**
 * Closed-state session status affordances that pair with the two-mode
 * `SessionActivityPanel` (`inline` co-planar auto-expand vs `overlay` manual reopen):
 *   - Toolbar-docked Stepped Two-Plane Ambient Pill (`slot="toolbar"`)
 *   - In-flow 3-Plane Matte Incident Diagnostic Card (`slot="body"`)
 */
import { useMemo, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  ArrowUpRight,
  Gauge,
  GitBranch,
  GitMerge,
  Plug,
  Radar,
  RotateCcw,
  Split,
} from 'lucide-react';
import { X } from '@/components/icons/codex-icons';
import type { RunProcessSurface } from '@/components/tool-ui/run-surfaces';
import type { SessionActivityAutoExpand } from '@/stores/settings';
import type { GitRepositoryStatus } from '@shared/types/git';
import {
  backgroundReadFailed,
  type SessionActivitySnapshot,
} from '@shared/types/session-activity';
import type { SessionContextUsage } from './SessionActivityPanel';
import type { SessionEnvironmentSource } from './session-environment';
import {
  resolveSessionStatusPresentation,
  type SessionStatusIncident,
} from './session-status-presentation';

function summarizeGitLineDelta(status: GitRepositoryStatus): { added: number; removed: number } | null {
  let added = 0;
  let removed = 0;
  let measured = false;
  for (const change of status.changes) {
    if (typeof change.additions === 'number') {
      added += change.additions;
      measured = true;
    }
    if (typeof change.deletions === 'number') {
      removed += change.deletions;
      measured = true;
    }
  }
  return measured ? { added, removed } : null;
}

function formatCompactTokens(value: number | null | undefined): string | null {
  if (value == null || !Number.isFinite(value) || value <= 0) return null;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(value >= 10_000_000 ? 0 : 1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(value >= 10_000 ? 0 : 1)}k`;
  return String(Math.round(value));
}

export type SessionStatusSurfaceSlot = 'all' | 'toolbar' | 'body';

export type SessionStatusSurfacesProps = {
  slot?: SessionStatusSurfaceSlot;
  sessionKey: string;
  available: boolean;
  inspectorOpen: boolean;
  workspacePanelOpen: boolean;
  autoExpand: SessionActivityAutoExpand;
  snapshot: SessionActivitySnapshot;
  statusPending?: boolean;
  processes?: RunProcessSurface[];
  sources?: SessionEnvironmentSource[];
  context?: SessionContextUsage | null;
  workspaceName?: string;
  showGit?: boolean;
  showCommands?: boolean;
  onOpenInspector: () => void;
  onOpenEnvironment?: () => void;
  onOpenRecovery?: () => void;
  onPrepareHandoff?: () => void;
  onRetryStatus?: () => void;
};

type SharedSurfaceState = {
  dismissedIncidentBySession: Record<string, string>;
};

let sharedSurfaceState: SharedSurfaceState = {
  dismissedIncidentBySession: {},
};
const surfaceListeners = new Set<() => void>();

function subscribeSurfaceState(listener: () => void): () => void {
  surfaceListeners.add(listener);
  return () => {
    surfaceListeners.delete(listener);
    if (surfaceListeners.size === 0) {
      sharedSurfaceState = { dismissedIncidentBySession: {} };
    }
  };
}

function getSurfaceStateSnapshot(): SharedSurfaceState {
  return sharedSurfaceState;
}

function updateSurfaceState(updater: (current: SharedSurfaceState) => SharedSurfaceState): void {
  sharedSurfaceState = updater(sharedSurfaceState);
  for (const listener of surfaceListeners) listener();
}

export function SessionStatusSurfaces({
  slot = 'all',
  sessionKey,
  available,
  inspectorOpen,
  workspacePanelOpen,
  autoExpand,
  snapshot,
  statusPending = false,
  processes = [],
  sources = [],
  context = null,
  workspaceName,
  showGit = true,
  showCommands = true,
  onOpenInspector,
  onOpenEnvironment,
  onOpenRecovery,
  onPrepareHandoff,
  onRetryStatus,
}: SessionStatusSurfacesProps) {
  const { t } = useTranslation('chat');
  const { dismissedIncidentBySession } = useSyncExternalStore(
    subscribeSurfaceState,
    getSurfaceStateSnapshot,
    getSurfaceStateSnapshot,
  );

  const visibleProcesses = useMemo(
    () => (showCommands ? processes : []),
    [processes, showCommands],
  );

  const presentation = useMemo(
    () => resolveSessionStatusPresentation({
      available,
      inspectorOpen,
      workspacePanelOpen,
      autoExpand,
      snapshot,
      statusPending,
      processes: visibleProcesses,
      sources,
      context,
      showGit,
      showCommands,
      dismissedIncidentSignature: dismissedIncidentBySession[sessionKey] ?? null,
      canRetryStatus: Boolean(onRetryStatus),
      canPrepareHandoff: Boolean(onPrepareHandoff),
      canOpenRecovery: Boolean(onOpenRecovery),
      canOpenEnvironment: Boolean(onOpenEnvironment),
    }),
    [
      autoExpand,
      available,
      context,
      dismissedIncidentBySession,
      inspectorOpen,
      onOpenEnvironment,
      onOpenRecovery,
      onPrepareHandoff,
      onRetryStatus,
      sessionKey,
      showCommands,
      showGit,
      snapshot,
      sources,
      statusPending,
      visibleProcesses,
      workspacePanelOpen,
    ],
  );

  const showPillHere = (slot === 'all' || slot === 'toolbar') && presentation.surface === 'pill';
  const showIncidentHere = (slot === 'all' || slot === 'body') && Boolean(presentation.incident);

  if (!showPillHere && !showIncidentHere) {
    return null;
  }

  const git = showGit ? snapshot.git : null;
  const gitDelta = git?.isRepository ? summarizeGitLineDelta(git) : null;
  const hasGitChanges = Boolean(git?.isRepository && (!git.clean || git.hasConflicts));

  const handleIncidentAction = (incident: SessionStatusIncident) => {
    switch (incident.action) {
      case 'retry':
        onRetryStatus?.();
        return;
      case 'handoff':
        onPrepareHandoff?.();
        return;
      case 'recovery':
        onOpenRecovery?.();
        return;
      case 'review':
        onOpenEnvironment?.();
        return;
      case 'inspect':
      default:
        onOpenInspector();
    }
  };

  const renderIncidentIcon = (incident: SessionStatusIncident) => {
    switch (incident.kind) {
      case 'session-error':
        return <AlertTriangle className="h-[15px] w-[15px]" strokeWidth={1.85} aria-hidden="true" />;
      case 'continuity-blocked':
        return <Split className="h-[15px] w-[15px]" strokeWidth={1.85} aria-hidden="true" />;
      case 'git-conflict':
        return <GitMerge className="h-[15px] w-[15px]" strokeWidth={1.85} aria-hidden="true" />;
      case 'context-pressure':
        return <Gauge className="h-[15px] w-[15px]" strokeWidth={1.85} aria-hidden="true" />;
      case 'status-unavailable':
        return <Radar className="h-[15px] w-[15px]" strokeWidth={1.85} aria-hidden="true" />;
    }
  };

  const renderIncidentTitle = (incident: SessionStatusIncident): string =>
    t(`sessionActivity.progressive.incident.titles.${incident.kind}`);

  const renderIncidentBadge = (incident: SessionStatusIncident): React.ReactNode => {
    switch (incident.kind) {
      case 'session-error':
        return incident.sessionPhase ? (
          <span className="codex-session-status-incident__badge">{incident.sessionPhase}</span>
        ) : null;
      case 'continuity-blocked': {
        const parts: string[] = [];
        if ((incident.queueCount ?? 0) > 0) {
          parts.push(t('sessionActivity.progressive.incident.badges.queued', { count: incident.queueCount }));
        }
        if (incident.hasCheckpoint) {
          parts.push(t('sessionActivity.progressive.incident.badges.checkpoint'));
        }
        if (parts.length === 0 && incident.contextPercent != null) {
          parts.push(`${incident.contextPercent}%`);
        }
        return parts.length > 0 ? (
          <span className="codex-session-status-incident__badge">{parts.join(' · ')}</span>
        ) : null;
      }
      case 'git-conflict': {
        const countLabel = t('sessionActivity.progressive.incident.badges.conflicts', {
          count: incident.conflictCount ?? snapshot.git?.conflictedCount ?? 1,
        });
        return (
          <span className="codex-session-status-incident__badge">
            {incident.branch ? `${incident.branch} · ${countLabel}` : countLabel}
          </span>
        );
      }
      case 'context-pressure': {
        const pct = incident.contextPercent;
        const used = formatCompactTokens(incident.usedTokens);
        const max = formatCompactTokens(incident.maxTokens);
        if (pct == null && !used) return null;
        return (
          <span className="codex-session-status-incident__badge">
            {pct != null ? <span>{pct}%</span> : null}
            {pct != null ? (
              <span className="codex-session-status-incident__meter" aria-hidden="true">
                <span style={{ width: `${pct}%` }} />
              </span>
            ) : null}
            {used && max ? <span>{used}/{max}</span> : null}
          </span>
        );
      }
      case 'status-unavailable':
        return (
          <span className="codex-session-status-incident__badge">
            {incident.staleRead
              ? t('sessionActivity.progressive.incident.badges.staleSnapshot')
              : t('sessionActivity.progressive.incident.badges.probeOffline')}
          </span>
        );
    }
  };

  const renderIncidentMessage = (incident: SessionStatusIncident): string => {
    switch (incident.kind) {
      case 'session-error':
        return incident.detail
          ? `${incident.detail} · ${t('sessionActivity.progressive.incident.hints.sessionError')}`
          : t('sessionActivity.progressive.incident.hints.sessionError');
      case 'continuity-blocked':
        return incident.detail
          ? `${incident.detail} · ${t('sessionActivity.progressive.incident.hints.continuityBlocked')}`
          : t('sessionActivity.progressive.incident.blocked');
      case 'git-conflict':
        return t('sessionActivity.progressive.incident.gitConflict', {
          count: snapshot.git?.conflictedCount || 1,
        });
      case 'context-pressure':
        return incident.contextPercent != null
          ? t('sessionActivity.progressive.incident.contextPercent', { percent: incident.contextPercent })
          : t('sessionActivity.progressive.incident.contextHigh');
      case 'status-unavailable':
        return backgroundReadFailed(snapshot.backgroundRead)
          ? t('sessionActivity.background.unknown')
          : t('sessionActivity.progressive.incident.statusUnavailable');
    }
  };

  const renderAmbientPill = () => {
    const branchLabel = git?.isRepository
      ? (git.detached ? t('sessionActivity.git.detached') : (git.branch || workspaceName || t('sessionActivity.title')))
      : (workspaceName || t('sessionActivity.title'));
    const pillTone = presentation.activeTotal > 0
      ? 'running'
      : git?.hasConflicts
        ? 'error'
        : (presentation.contextPercent != null && presentation.contextPercent >= 75)
          ? 'warn'
          : 'idle';

    const metricNodes: React.ReactNode[] = [];
    if (presentation.activeTotal > 0) {
      metricNodes.push(
        <span key="running" className="codex-session-status-pill__metric">
          {t('sessionActivity.runningCount', { count: presentation.activeTotal })}
        </span>,
      );
    }
    if (hasGitChanges) {
      metricNodes.push(
        gitDelta ? (
          <span key="git" className="codex-session-status-pill__delta">
            <span className="codex-session-status-pill__add">+{gitDelta.added}</span>
            <span className="codex-session-status-pill__del">−{gitDelta.removed}</span>
          </span>
        ) : (
          <span key="git-count" className="codex-session-status-pill__metric">
            {t('sessionActivity.git.changes', { count: git?.changes.length ?? 1 })}
          </span>
        ),
      );
    }
    if (presentation.contextPercent != null) {
      const ctxTone = presentation.contextPercent >= 85 ? 'error' : presentation.contextPercent >= 70 ? 'warn' : undefined;
      metricNodes.push(
        <span key="ctx" className="codex-session-status-pill__metric" data-tone={ctxTone}>
          {presentation.contextPercent}%
        </span>,
      );
    } else if (sources.length > 0 && metricNodes.length < 2) {
      metricNodes.push(
        <span key="sources" className="codex-session-status-pill__metric">
          <Plug className="mr-1 inline h-3 w-3 align-[-1px]" aria-hidden="true" />
          {sources.length}
        </span>,
      );
    } else if (snapshot.subagents.length > 0 && metricNodes.length === 0) {
      metricNodes.push(
        <span key="agents" className="codex-session-status-pill__metric">
          {t('sessionActivity.progressive.pill.agentsCount', { count: snapshot.subagents.length })}
        </span>,
      );
    }

    return (
      <button
        type="button"
        className="codex-session-status-pill"
        data-testid="chat-session-status-pill"
        aria-label={t('sessionActivity.progressive.pill.openLabel')}
        onClick={onOpenInspector}
      >
        <span className="codex-session-status-pill__well">
          <span className="codex-session-status-pill__dot" data-tone={pillTone} aria-hidden="true" />
          {git?.isRepository ? <GitBranch className="h-3 w-3 shrink-0 opacity-75" aria-hidden="true" /> : null}
          <span>{branchLabel}</span>
        </span>
        {metricNodes.length > 0 ? (
          <span className="codex-session-status-pill__metrics">
            {metricNodes.slice(0, 2).map((node, index) => (
              <span key={index} className="inline-flex items-center gap-1.5">
                {index > 0 ? <span className="codex-session-status-pill__sep" aria-hidden="true" /> : null}
                {node}
              </span>
            ))}
          </span>
        ) : null}
      </button>
    );
  };

  if (slot === 'toolbar') {
    return (
      <span className="chat-session-status-toolbar-slot" data-testid="chat-session-status-toolbar-slot">
        {renderAmbientPill()}
      </span>
    );
  }

  const incidentNode = showIncidentHere && presentation.incident ? (
    <div
      className="codex-session-status-incident"
      data-kind={presentation.incident.kind}
      data-severity={presentation.incident.severity === 'error' ? 'error' : 'warn'}
      data-testid="chat-session-status-incident"
      role="status"
    >
      <span className="codex-session-status-incident__medallion" aria-hidden="true">
        {renderIncidentIcon(presentation.incident)}
      </span>
      <div className="codex-session-status-incident__body">
        <div className="codex-session-status-incident__head">
          <span className="codex-session-status-incident__title">
            {renderIncidentTitle(presentation.incident)}
          </span>
          {renderIncidentBadge(presentation.incident)}
        </div>
        <span className="codex-session-status-incident__text" title={renderIncidentMessage(presentation.incident)}>
          {renderIncidentMessage(presentation.incident)}
        </span>
      </div>
      <span className="codex-session-status-incident__controls">
        <button
          type="button"
          className="codex-session-status-incident__action"
          data-testid="chat-session-status-incident-action"
          onClick={() => handleIncidentAction(presentation.incident!)}
        >
          <span>{t(`sessionActivity.progressive.incident.actions.${presentation.incident.action}`)}</span>
          {presentation.incident.action === 'retry' ? (
            <RotateCcw className="h-3 w-3 opacity-75" aria-hidden="true" />
          ) : (
            <ArrowUpRight className="h-3.5 w-3.5 opacity-75" aria-hidden="true" />
          )}
        </button>
        <span className="codex-session-status-incident__sep" aria-hidden="true" />
        <button
          type="button"
          className="codex-session-status-incident__dismiss"
          data-testid="chat-session-status-incident-dismiss"
          aria-label={t('sessionActivity.progressive.incident.dismiss')}
          onClick={() =>
            updateSurfaceState((current) => ({
              ...current,
              dismissedIncidentBySession: {
                ...current.dismissedIncidentBySession,
                [sessionKey]: presentation.incident!.signature,
              },
            }))
          }
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </span>
    </div>
  ) : null;

  if (slot === 'body') {
    return incidentNode ? (
      <div className="chat-session-status-incident-shelf" data-testid="chat-session-status-incident-shelf">
        {incidentNode}
      </div>
    ) : null;
  }

  return (
    <div className="chat-session-status-stack" data-testid="chat-session-status-stack">
      {incidentNode}
      {showPillHere ? renderAmbientPill() : null}
    </div>
  );
}
