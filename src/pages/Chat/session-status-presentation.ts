import type { RunProcessSurface } from '@/components/tool-ui/run-surfaces';
import type { SessionActivityAutoExpand } from '@/stores/settings';
import {
  backgroundReadFailed,
  type SessionActivitySnapshot,
} from '@shared/types/session-activity';
import type { SessionContextUsage } from './SessionActivityPanel';
import type { SessionEnvironmentSource } from './session-environment';

export type SessionStatusIncidentKind =
  | 'session-error'
  | 'continuity-blocked'
  | 'git-conflict'
  | 'context-pressure'
  | 'status-unavailable';

export type SessionStatusIncidentAction =
  | 'retry'
  | 'handoff'
  | 'recovery'
  | 'review'
  | 'inspect';

export type SessionStatusIncident = {
  signature: string;
  kind: SessionStatusIncidentKind;
  severity: 'error' | 'warn';
  action: SessionStatusIncidentAction;
  detail?: string | null;
  contextPercent?: number | null;
  usedTokens?: number | null;
  maxTokens?: number | null;
  queueCount?: number;
  hasCheckpoint?: boolean;
  branch?: string | null;
  conflictCount?: number;
  staleRead?: boolean;
  sessionPhase?: string | null;
};

export type SessionStatusPrimarySurface = 'none' | 'pill';

export type ResolveSessionStatusInput = {
  available: boolean;
  inspectorOpen: boolean;
  workspacePanelOpen: boolean;
  autoExpand: SessionActivityAutoExpand;
  snapshot: SessionActivitySnapshot;
  statusPending?: boolean;
  processes?: RunProcessSurface[];
  sources?: SessionEnvironmentSource[];
  context?: SessionContextUsage | null;
  showGit?: boolean;
  showCommands?: boolean;
  dismissedIncidentSignature?: string | null;
  canRetryStatus?: boolean;
  canPrepareHandoff?: boolean;
  canOpenRecovery?: boolean;
  canOpenEnvironment?: boolean;
};

export type ResolvedSessionStatusPresentation = {
  surface: SessionStatusPrimarySurface;
  incident: SessionStatusIncident | null;
  activeSubagentCount: number;
  activeProcessCount: number;
  activeTotal: number;
  contextPercent: number | null;
};

function computeContextPercent(context?: SessionContextUsage | null): number | null {
  if (!context || context.utilisation == null || !Number.isFinite(context.utilisation)) return null;
  return Math.min(100, Math.max(0, Math.round(context.utilisation * 100)));
}

function resolveIncident(input: ResolveSessionStatusInput, contextPercent: number | null): SessionStatusIncident | null {
  const {
    snapshot,
    context,
    statusPending = false,
    showGit = true,
    showCommands = true,
    dismissedIncidentSignature,
    canRetryStatus,
    canPrepareHandoff,
    canOpenRecovery,
    canOpenEnvironment,
  } = input;

  let candidate: SessionStatusIncident | null = null;

  if (snapshot.session.error) {
    candidate = {
      signature: `session-error:${snapshot.session.error}`,
      kind: 'session-error',
      severity: 'error',
      detail: snapshot.session.error,
      sessionPhase: snapshot.session.phase ?? snapshot.session.status,
      action: canOpenRecovery ? 'recovery' : 'inspect',
    };
  } else if (snapshot.continuity.blockedReason) {
    candidate = {
      signature: `continuity-blocked:${snapshot.continuity.blockedReason}`,
      kind: 'continuity-blocked',
      severity: 'error',
      detail: snapshot.continuity.blockedReason,
      queueCount: snapshot.continuity.queueCount,
      hasCheckpoint: Boolean(snapshot.continuity.checkpoint),
      contextPercent,
      action: canPrepareHandoff ? 'handoff' : canOpenRecovery ? 'recovery' : 'inspect',
    };
  } else if (showGit && snapshot.git?.isRepository && snapshot.git.hasConflicts) {
    const conflictCount = snapshot.git.conflictedCount || 1;
    candidate = {
      signature: `git-conflict:${snapshot.git.branch || 'HEAD'}:${conflictCount}`,
      kind: 'git-conflict',
      severity: 'error',
      branch: snapshot.git.branch || null,
      conflictCount,
      action: canOpenEnvironment ? 'review' : 'inspect',
    };
  } else if (snapshot.continuity.contextPressure === 'high' || (contextPercent != null && contextPercent >= 85)) {
    const bucket = contextPercent != null ? Math.floor(contextPercent / 5) * 5 : 'high';
    candidate = {
      signature: `context-pressure:${snapshot.continuity.contextPressure ?? 'pct'}:${bucket}`,
      kind: 'context-pressure',
      severity: snapshot.continuity.contextPressure === 'high' || (contextPercent ?? 0) >= 92 ? 'error' : 'warn',
      contextPercent,
      usedTokens: context?.usedTokens ?? null,
      maxTokens: context?.maxTokens ?? null,
      action: canPrepareHandoff ? 'handoff' : canOpenRecovery ? 'recovery' : 'inspect',
    };
  } else if (
    !statusPending
    && (
      backgroundReadFailed(snapshot.backgroundRead)
      || (showGit && !snapshot.availability.git)
      || (showCommands && !snapshot.availability.terminals)
    )
  ) {
    const bgFailed = backgroundReadFailed(snapshot.backgroundRead);
    const flags = [
      bgFailed ? 'bg' : '',
      showGit && !snapshot.availability.git ? 'git' : '',
      showCommands && !snapshot.availability.terminals ? 'term' : '',
    ].filter(Boolean).join(',');
    candidate = {
      signature: `status-unavailable:${flags}`,
      kind: 'status-unavailable',
      severity: 'warn',
      staleRead: bgFailed && snapshot.backgroundRead.readAt != null,
      action: canRetryStatus ? 'retry' : 'inspect',
    };
  }

  if (candidate && dismissedIncidentSignature === candidate.signature) {
    return null;
  }
  return candidate;
}

export function resolveSessionStatusPresentation(input: ResolveSessionStatusInput): ResolvedSessionStatusPresentation {
  const contextPercent = computeContextPercent(input.context);
  const visibleProcesses = input.showCommands !== false ? (input.processes ?? []) : [];
  const runtimeIds = new Set(visibleProcesses.map((entry) => entry.id));
  const snapshotOnlyProcesses = input.showCommands !== false
    ? input.snapshot.processes.filter((entry) => !runtimeIds.has(entry.id))
    : [];

  const activeSubagentCount = input.snapshot.subagents.filter((agent) => agent.status === 'started').length;
  const activeProcessCount =
    visibleProcesses.filter((entry) => entry.status === 'running').length
    + snapshotOnlyProcesses.filter((entry) => entry.status === 'running' || entry.status === 'starting').length;
  const activeTotal = activeSubagentCount + activeProcessCount;

  if (!input.available || input.inspectorOpen || input.workspacePanelOpen || input.autoExpand === 'never') {
    return {
      surface: 'none',
      incident: null,
      activeSubagentCount,
      activeProcessCount,
      activeTotal,
      contextPercent,
    };
  }

  const incident = resolveIncident(input, contextPercent);

  if (input.autoExpand === 'attention') {
    return {
      surface: 'none',
      incident,
      activeSubagentCount,
      activeProcessCount,
      activeTotal,
      contextPercent,
    };
  }

  const git = input.showGit !== false ? input.snapshot.git : null;
  const hasGitChanges = Boolean(git?.isRepository && (!git.clean || git.hasConflicts));
  const hasHistory =
    input.snapshot.subagents.length > 0
    || visibleProcesses.length > 0
    || snapshotOnlyProcesses.length > 0;
  const hasAmbientFacts =
    hasGitChanges
    || (input.sources?.length ?? 0) > 0
    || hasHistory
    || input.snapshot.goals.length > 0
    || input.snapshot.lineage.length > 0;

  return {
    surface: hasAmbientFacts ? 'pill' : 'none',
    incident,
    activeSubagentCount,
    activeProcessCount,
    activeTotal,
    contextPercent,
  };
}
