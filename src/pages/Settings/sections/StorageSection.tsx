import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Clock3, Cpu, FolderGit2, HardDrive, Loader2, MessageSquare, Plus, RefreshCw, Search, ShieldAlert, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import type { SessionStorageEntry, SessionStorageSnapshot, StorageWorktree } from '@shared/types/session-storage';
import { isWorktreeCleanupDue } from '@shared/session-storage-cleanup';
import type { PermissionApprovalEvent, WorkspaceProfile } from '@shared/types/workspace';
import { hostApi } from '@/lib/host-api';
import { basenameFromPath } from '@/lib/git-ui';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { SettingsBlock, SettingsSection, SettingsRow, SettingsCard } from '@/components/settings/primitives/SettingsSection';
import { SettingsSelect } from '@/components/settings/primitives/SettingsControls';
import { useWorkspacesStore } from '@/stores/workspaces';
import { useChatStore } from '@/stores/chat';
import { useSettingsStore, type WorktreeAutoCleanupAfterDays } from '@/stores/settings';
import {
  activateWorkspaceScopedSession,
  bindWorkspaceCoordinator,
  clearWorkspaceActiveTopicMarker,
  createFreshWorkspaceSessionKey,
  getAgentIdFromSessionKey,
} from '@/lib/workspace-session';

function formatStorageBytes(bytes: number | null): string {
  if (bytes === null) return '—';
  if (bytes < 1024) return `${bytes} B`;
  const unit = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), 4);
  return `${(bytes / 1024 ** unit).toFixed(1)} ${['B', 'KB', 'MB', 'GB', 'TB'][unit]}`;
}

function normalizedWorktreePath(path: string): string {
  return path.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
}

function isWorktreeSessionRunning(
  sessionKey: string,
  sessions: Array<{ key: string; status?: string; hasActiveRun?: boolean }>,
  snapshotSession: SessionStorageEntry | undefined,
  activeRunInfo: { currentSessionKey: string; currentRunActive: boolean },
): boolean {
  const chatSession = sessions.find((entry) => entry.key === sessionKey);
  const turnActive = (sessionKey === activeRunInfo.currentSessionKey && activeRunInfo.currentRunActive)
    || chatSession?.hasActiveRun === true
    || chatSession?.status?.toLowerCase() === 'running';
  const resourceActive = Boolean(
    snapshotSession && (
      snapshotSession.terminals + snapshotSession.browsers + snapshotSession.servers > 0
      || (snapshotSession.memoryBytes ?? 0) > 0
    ),
  );
  return turnActive || resourceActive;
}

function worktreeBindings(
  tree: StorageWorktree,
  profiles: WorkspaceProfile[],
  sessions: Array<{ key: string; label?: string; displayName?: string; status?: string; hasActiveRun?: boolean }>,
  snapshotSessions: SessionStorageEntry[],
  labels: Record<string, string>,
  activeRunInfo: { currentSessionKey: string; currentRunActive: boolean },
) {
  const targetPath = normalizedWorktreePath(tree.path);
  const linkedById = tree.workspaceIds
    .map((id) => profiles.find((profile) => profile.id === id))
    .filter((profile): profile is WorkspaceProfile => Boolean(profile));
  const ownerProfiles = profiles.filter((profile) => normalizedWorktreePath(profile.rootPath) === targetPath);

  const explicitBindings = profiles.flatMap((profile) =>
    Object.values(profile.coordinatorBindings ?? {})
      .filter((binding) => binding.state !== 'invalid' && normalizedWorktreePath(binding.environment.canonicalRoot) === targetPath)
      .map((binding) => [`${profile.id}::${binding.sessionKey}`, { workspaceId: profile.id, sessionKey: binding.sessionKey }] as const),
  );

  const implicitOwnerBindings = ownerProfiles.flatMap((profile) => {
    const candidateKeys = [
      profile.activeSessionKey,
      ...Object.keys(profile.sessionStates ?? {}),
      ...Object.values(profile.agentBindings ?? {}).map((binding) => binding.sessionKey),
    ].filter(Boolean);
    return [...new Set(candidateKeys)]
      .filter((sessionKey) => {
        const coord = profile.coordinatorBindings?.[sessionKey];
        if (coord && normalizedWorktreePath(coord.environment.canonicalRoot) !== targetPath) return false;
        if (sessionKey === profile.activeSessionKey) return true;
        const snapshotSession = snapshotSessions.find(
          (entry) => entry.workspaceId === profile.id && entry.sessionKey === sessionKey,
        ) ?? snapshotSessions.find((entry) => entry.sessionKey === sessionKey);
        return isWorktreeSessionRunning(sessionKey, sessions, snapshotSession, activeRunInfo);
      })
      .map((sessionKey) => [`${profile.id}::${sessionKey}`, { workspaceId: profile.id, sessionKey }] as const);
  });

  const sessionsForTree = [...new Map([...explicitBindings, ...implicitOwnerBindings]).values()]
    .filter((binding) => binding.sessionKey.length > 0)
    .map((binding) => {
      const session = sessions.find((entry) => entry.key === binding.sessionKey);
      const snapshotSession = snapshotSessions.find(
        (entry) => entry.workspaceId === binding.workspaceId && entry.sessionKey === binding.sessionKey,
      ) ?? snapshotSessions.find((entry) => entry.sessionKey === binding.sessionKey);
      const snapshotLabel = snapshotSession?.label && snapshotSession.label !== binding.sessionKey
        ? snapshotSession.label
        : undefined;
      const running = isWorktreeSessionRunning(binding.sessionKey, sessions, snapshotSession, activeRunInfo);
      return {
        ...binding,
        name: labels[binding.sessionKey] || session?.label || session?.displayName || snapshotLabel || binding.sessionKey,
        running,
      };
    })
    .sort((a, b) => Number(b.running) - Number(a.running));

  const workspaceNames = [
    ...new Set([
      ...linkedById.map((profile) => profile.name),
      ...ownerProfiles.map((profile) => profile.name),
      ...sessionsForTree
        .map((binding) => profiles.find((profile) => profile.id === binding.workspaceId)?.name)
        .filter((name): name is string => Boolean(name)),
    ]),
  ];

  return {
    workspaceNames,
    sessions: sessionsForTree,
  };
}

type Pending = { kind: 'release'; session: SessionStorageEntry } | { kind: 'remove'; tree: StorageWorktree; approval?: PermissionApprovalEvent };

export function StorageSection() {
  const { t } = useTranslation('settings', { keyPrefix: 'storage' });
  const navigate = useNavigate();
  const workspaceProfiles = useWorkspacesStore((state) => state.profiles);
  const chatSessions = useChatStore((state) => state.sessions);
  const sessionLabels = useChatStore((state) => state.sessionLabels);
  const currentSessionKey = useChatStore((state) => state.currentSessionKey);
  const chatSending = useChatStore((state) => state.sending);
  const chatPendingFinal = useChatStore((state) => state.pendingFinal);
  const activeRunInfo = { currentSessionKey, currentRunActive: Boolean(chatSending || chatPendingFinal) };
  const autoCleanupDays = useSettingsStore((state) => state.worktreeAutoCleanupAfterDays);
  const setAutoCleanupDays = useSettingsStore((state) => state.setWorktreeAutoCleanupAfterDays);
  const [snapshot, setSnapshot] = useState<SessionStorageSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [treeFilter, setTreeFilter] = useState<'all' | 'removable' | 'protected'>('all');
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);
  const refresh = useCallback(async () => {
    setLoading(true); setError(null);
    try { const result = await hostApi.sessionStorage.snapshot(); if (alive.current) setSnapshot(result); }
    catch (cause) { if (alive.current) setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { if (alive.current) setLoading(false); }
  }, []);
  useEffect(() => {
    alive.current = true;
    void refresh();
    if (useChatStore.getState().sessions.length === 0) {
      void useChatStore.getState().loadSessions().catch(() => undefined);
    }
    return () => { alive.current = false; };
  }, [refresh]);
  const snapshotSessions = snapshot?.sessions ?? [];
  const matches = (text: string) => text.toLowerCase().includes(query.trim().toLowerCase());
  const sessions = snapshotSessions.filter((row) => matches(`${row.label} ${row.workspaceName} ${row.sessionKey}`));
  const matchingWorktrees = snapshot?.worktrees.filter((row) => {
    const bindings = worktreeBindings(row, workspaceProfiles, chatSessions, snapshotSessions, sessionLabels, activeRunInfo);
    return matches(`${row.path} ${row.branch} ${row.repositoryName} ${bindings.workspaceNames.join(' ')} ${bindings.sessions.map((session) => session.name).join(' ')}`);
  }) ?? [];
  const cleanupDue = (tree: StorageWorktree) => autoCleanupDays > 0 && tree.protection === null
    && isWorktreeCleanupDue(tree.autoCleanupEligibleSinceAt, autoCleanupDays, Date.now());
  const cleanupDueCount = snapshot?.worktrees.filter(cleanupDue).length ?? 0;
  const worktrees = matchingWorktrees.filter(tree => treeFilter === 'all' || (treeFilter === 'protected' ? Boolean(tree.protection) : !tree.protection));
  const transcriptSizes = [...new Map(snapshot?.sessions.map((row) => [row.sessionKey, row.disk]) ?? []).values()];
  const openSession = async (session: SessionStorageEntry) => {
    setBusy(true);
    try {
      await useWorkspacesStore.getState().switchWorkspace(session.workspaceId);
      await hostApi.workspaces.saveState({ id: session.workspaceId, activeSessionKey: session.sessionKey });
      await useWorkspacesStore.getState().fetchWorkspaces();
      useChatStore.getState().switchSession(session.sessionKey);
      navigate('/');
    } catch (cause) { setError(String(cause)); } finally { setBusy(false); }
  };
  const openBoundSession = async (binding: { workspaceId: string; sessionKey: string }) => {
    setBusy(true); setError(null);
    try {
      if (await activateWorkspaceScopedSession(binding.workspaceId, binding.sessionKey)) navigate('/');
    } catch (cause) { setError(String(cause)); }
    finally { setBusy(false); }
  };
  const startSessionInWorktree = async (tree: StorageWorktree) => {
    if (busy || tree.bare || tree.protection === 'unavailable') return;
    setBusy(true); setError(null);
    try {
      const targetPath = normalizedWorktreePath(tree.path);
      const workspaceState = useWorkspacesStore.getState();
      const chatState = useChatStore.getState();
      const existing = workspaceState.profiles.find((profile) => normalizedWorktreePath(profile.rootPath) === targetPath);
      const repoOwner = workspaceState.profiles.find((profile) => profile.id === tree.repositoryWorkspaceId) ?? workspaceState.activeWorkspace;
      const agentId = existing?.selectedAgentId
        || existing?.agentId
        || repoOwner?.selectedAgentId
        || repoOwner?.agentId
        || chatState.currentAgentId
        || getAgentIdFromSessionKey(chatState.currentSessionKey)
        || 'main';
      const sessionKey = createFreshWorkspaceSessionKey(agentId);
      let targetProfile: WorkspaceProfile | null = existing ?? null;
      if (existing) {
        await workspaceState.updateWorkspace(existing.id, {
          agentId,
          selectedAgentId: agentId,
          activeSessionKey: sessionKey,
          sessionKey,
          state: { activeTopicId: null },
        });
        if (useWorkspacesStore.getState().activeWorkspaceId !== existing.id) {
          targetProfile = await useWorkspacesStore.getState().switchWorkspace(existing.id) ?? existing;
        } else {
          targetProfile = useWorkspacesStore.getState().profiles.find((profile) => profile.id === existing.id) ?? existing;
        }
      } else {
        const created = await workspaceState.createWorkspace({
          rootPath: tree.path,
          name: tree.branch || basenameFromPath(tree.path) || tree.repositoryName,
          agentId,
          selectedAgentId: agentId,
          activeSessionKey: sessionKey,
          activate: true,
        });
        if (created && useWorkspacesStore.getState().activeWorkspaceId !== created.id) {
          targetProfile = await useWorkspacesStore.getState().switchWorkspace(created.id) ?? created;
        } else {
          targetProfile = created;
        }
      }
      if (targetProfile) {
        await bindWorkspaceCoordinator({
          workspaceId: targetProfile.id,
          agentId,
          sessionKey,
          taskLedgerNodeIds: [],
          environment: {
            kind: tree.protection === 'primary' ? 'local' : 'managed-worktree',
            rootPath: tree.path,
            setupProfile: null,
          },
          archiveRestorePolicy: 'restore',
        }).catch(() => undefined);
        await useWorkspacesStore.getState().fetchWorkspaces();
        await clearWorkspaceActiveTopicMarker(targetProfile.rootPath);
      }
      useChatStore.getState().resetSessionView(sessionKey, { deferSessionEntry: true });
      navigate('/');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };
  const prepareRemoval = async (tree: StorageWorktree) => {
    setBusy(true); setError(null); setDialogError(null);
    try {
      const result = await hostApi.sessionStorage.removeWorktree({ workspaceId: tree.repositoryWorkspaceId, path: tree.path });
      if (result.approvalRequired && result.approval) setPending({ kind: 'remove', tree, approval: result.approval });
      else if (!result.success) throw new Error(result.reason || result.stderr || t('operationFailed'));
      else await refresh();
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };
  const dismiss = () => {
    if (busy) return;
    if (pending?.kind === 'remove' && pending.approval) {
      void hostApi.permissions.decideApproval({ id: pending.approval.id, decision: 'denied' }).catch(() => {});
    }
    setPending(null);
  };
  const confirm = async () => {
    if (!pending || busy) return;
    setBusy(true); setDialogError(null);
    try {
      if (pending.kind === 'release') {
        const result = await hostApi.sessionStorage.release({ workspaceId: pending.session.workspaceId, sessionKey: pending.session.sessionKey });
        if (!result.success) throw new Error(t('releasePartial', { count: result.failed }));
        toast.success(t('released', { count: result.released }));
      } else {
        const approvalId = pending.approval?.id;
        if (approvalId) {
          const decision = await hostApi.permissions.decideApproval({ id: approvalId, decision: 'approved' });
          if (!decision.success) throw new Error(t('operationFailed'));
        }
        const result = await hostApi.sessionStorage.removeWorktree({ workspaceId: pending.tree.repositoryWorkspaceId, path: pending.tree.path, approvalId });
        if (result.approvalRequired && result.approval) { setPending({ ...pending, approval: result.approval }); return; }
        if (!result.success) throw new Error(result.reason || result.stderr || t('operationFailed'));
        toast.success(t('removed'));
      }
      setPending(null); await refresh();
    } catch (cause) { setDialogError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };
  const sessionDiskBytes = transcriptSizes.reduce((sum, row) => sum + row.bytes, 0);
  const sessionDiskPartial = transcriptSizes.some((row) => row.partial);
  const workingDiskBytes = snapshot?.worktrees.reduce((sum, row) => sum + row.disk.bytes, 0) ?? 0;
  const workingDiskPartial = snapshot?.worktrees.some((row) => row.disk.partial) ?? false;
  const totalDiskBytes = sessionDiskBytes + workingDiskBytes;
  const totalDiskPartial = sessionDiskPartial || workingDiskPartial;
  const sessionBytesText = `${sessionDiskPartial ? '≥ ' : ''}${formatStorageBytes(sessionDiskBytes)}`;
  const workingBytesText = `${workingDiskPartial ? '≥ ' : ''}${formatStorageBytes(workingDiskBytes)}`;
  const totalDiskBytesText = `${totalDiskPartial ? '≥ ' : ''}${formatStorageBytes(totalDiskBytes)}`;

  const appMemoryBytes = snapshot?.applicationMemoryBytes ?? null;
  const rawSessionMemoryBytes = snapshot?.sessions.reduce((sum, row) => sum + (row.memoryBytes ?? 0), 0) ?? 0;
  const clampedSessionMemoryBytes = appMemoryBytes !== null && appMemoryBytes > 0
    ? Math.min(rawSessionMemoryBytes, appMemoryBytes)
    : 0;
  const coreMemoryBytes = appMemoryBytes !== null
    ? Math.max(0, appMemoryBytes - clampedSessionMemoryBytes)
    : null;
  const sessionMemShare = appMemoryBytes && appMemoryBytes > 0 && clampedSessionMemoryBytes > 0
    ? Math.min(100, Math.max(8, Math.round((clampedSessionMemoryBytes / appMemoryBytes) * 100)))
    : 0;
  const sessionDiskShare = totalDiskBytes > 0 && sessionDiskBytes > 0
    ? Math.min(92, Math.max(8, Math.round((sessionDiskBytes / totalDiskBytes) * 100)))
    : 0;
  const workingDiskShare = totalDiskBytes > 0 && workingDiskBytes > 0
    ? (sessionDiskShare > 0 ? 100 - sessionDiskShare : 100)
    : 0;
  const maxWorktreeBytes = Math.max(1, ...(snapshot?.worktrees.map((row) => row.disk.bytes) ?? [1]));
  const distinctRepoCount = new Set(snapshot?.worktrees.map((row) => row.repositoryName) ?? []).size;
  const distinctWorkspaceCount = new Set(
    (snapshot?.worktrees ?? []).flatMap((row) =>
      worktreeBindings(row, workspaceProfiles, chatSessions, snapshotSessions, sessionLabels, activeRunInfo).workspaceNames,
    ),
  ).size;
  const hasRemovableWorktree = worktrees.some((tree) => !tree.protection);
  return <div data-testid="storage-page" className="git-surface git-storage min-w-0">
    <div className="git-storage-toolbar">
      <label className="git-search git-storage-search">
        <Search className="h-3.5 w-3.5 shrink-0 git-muted" aria-hidden="true" />
        <input
          aria-label={t('search')}
          placeholder={t('search')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        {query ? (
          <button
            type="button"
            className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-muted-foreground hover:text-foreground"
            onClick={() => setQuery('')}
            aria-label={t('cancel')}
          >
            <X className="h-3 w-3" />
          </button>
        ) : null}
      </label>
      <div className="flex shrink-0 items-center gap-2.5">
        {snapshot ? (
          <span className="hidden text-2xs tabular-nums text-muted-foreground sm:inline">
            {t('measuredAt', { time: new Date(snapshot.measuredAt).toLocaleTimeString() })}
          </span>
        ) : null}
        <Button variant="outline" size="sm" className="h-7 px-2.5 text-xs" disabled={loading || busy} onClick={() => void refresh()} data-testid="storage-refresh">
          {loading ? <Loader2 className="mr-1.5 h-3 w-3 animate-spin" /> : <RefreshCw className="mr-1.5 h-3 w-3" />}{t('refresh')}
        </Button>
      </div>
    </div>
    {error && <p role="alert" className="mb-3 break-words text-sm text-red-700 dark:text-red-400">{error}</p>}
    {loading && !snapshot && <p role="status" className="py-6 text-sm text-muted-foreground">{t('loading')}</p>}
    {snapshot && <>
      <SettingsBlock title={t('overview')} description={t('memoryHint')}>
        <div className="sp-card git-storage-overview">
          <div className="git-overview-panel">
            <div className="git-overview-head">
              <span className="git-overview-title-group">
                <span className="git-overview-icon" data-tone="memory" aria-hidden="true">
                  <Cpu className="h-3.5 w-3.5" />
                </span>
                <span className="git-overview-title">{t('appMemory')}</span>
              </span>
              <strong className="git-overview-total">{formatStorageBytes(appMemoryBytes)}</strong>
            </div>
            <div className="git-meter-track" aria-hidden="true">
              {sessionMemShare > 0 ? (
                <span className="git-meter-seg" data-tone="memory-session" style={{ width: `${sessionMemShare}%` }} />
              ) : null}
              {(appMemoryBytes ?? 0) > 0 && sessionMemShare < 100 ? (
                <span className="git-meter-seg" data-tone="memory-core" style={{ width: `${100 - sessionMemShare}%` }} />
              ) : null}
            </div>
            <div className="git-meter-legend">
              <span className="git-legend-item">
                <span className="git-legend-dot" data-tone="memory-session" aria-hidden="true" />
                <span className="git-legend-name">{t('sessionMemoryLabel')}</span>
                <strong className="git-legend-val">{formatStorageBytes(clampedSessionMemoryBytes)}</strong>
              </span>
              <span className="git-legend-item">
                <span className="git-legend-dot" data-tone="memory-core" aria-hidden="true" />
                <span className="git-legend-name">{t('coreMemoryLabel')}</span>
                <strong className="git-legend-val">{formatStorageBytes(coreMemoryBytes)}</strong>
              </span>
            </div>
          </div>
          <div className="git-overview-panel">
            <div className="git-overview-head">
              <span className="git-overview-title-group">
                <span className="git-overview-icon" data-tone="disk" aria-hidden="true">
                  <HardDrive className="h-3.5 w-3.5" />
                </span>
                <span className="git-overview-title">{t('localDisk')}</span>
              </span>
              <strong className="git-overview-total">{totalDiskBytesText}</strong>
            </div>
            <div className="git-meter-track" aria-hidden="true">
              {workingDiskShare > 0 ? (
                <span className="git-meter-seg" data-tone="disk-worktree" style={{ width: `${workingDiskShare}%` }} />
              ) : null}
              {sessionDiskShare > 0 ? (
                <span className="git-meter-seg" data-tone="disk-session" style={{ width: `${sessionDiskShare}%` }} />
              ) : null}
            </div>
            <div className="git-meter-legend">
              <span className="git-legend-item" title={t('workingFilesHint')}>
                <span className="git-legend-dot" data-tone="disk-worktree" aria-hidden="true" />
                <span className="git-legend-name">{t('workingFiles')}</span>
                <strong className="git-legend-val">{workingBytesText}</strong>
              </span>
              <span className="git-legend-item" title={t('sessionFilesHint')}>
                <span className="git-legend-dot" data-tone="disk-session" aria-hidden="true" />
                <span className="git-legend-name">{t('sessionFiles')}</span>
                <strong className="git-legend-val">{sessionBytesText}</strong>
              </span>
            </div>
          </div>
        </div>
      </SettingsBlock>
      <SettingsSection title={t('sessions')} description={t('sessionsHint')} testId="storage-sessions">
        {sessions.length === 0 && <SettingsRow title={t('empty')} />}
        {sessions.map((session) => <SettingsRow key={`${session.workspaceId}:${session.sessionKey}`}
          title={<span className="git-wt-main">
            <span className="git-wt-icon" aria-hidden="true">
              <MessageSquare className="h-3.5 w-3.5" />
            </span>
            <span className="git-wt-copy">
              <span className="git-wt-line1">
                <span className="max-w-[320px] truncate font-medium text-foreground" title={session.label}>
                  {session.label === session.sessionKey ? session.workspaceName : session.label}
                </span>
                <span className="git-wt-ws-chip">{session.workspaceName}</span>
              </span>
              <span className="git-wt-line2 tabular-nums">
                <span>{t('resources', { terminals: session.terminals, browsers: session.browsers, servers: session.servers })}</span>
              </span>
            </span>
          </span>}
          control={<div className="git-session-aside">
            <span className="git-session-stats tabular-nums">
              <strong className="git-wt-bytes">{session.disk.partial ? '≥ ' : ''}{formatStorageBytes(session.disk.bytes)}</strong>
              <span className="git-session-mem">{t('processMemory', { value: formatStorageBytes(session.memoryBytes) })}</span>
            </span>
            <div className="flex items-center gap-1">
              <Button size="sm" variant="ghost" className="h-7 w-7 p-0 text-muted-foreground hover:text-foreground" aria-label={t('openSession')} onClick={() => void openSession(session)} disabled={busy}><ArrowUpRight className="h-3.5 w-3.5" /></Button>
              <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" disabled={busy || session.terminals + session.browsers + session.servers === 0} onClick={() => { setDialogError(null); setPending({ kind: 'release', session }); }}>{t('release')}</Button>
            </div>
          </div>} />)}
      </SettingsSection>
      <SettingsBlock
        title={<span className="inline-flex items-center gap-2">{t('worktrees')} <span className="git-count-chip">{matchingWorktrees.length}</span></span>}
        description={t('worktreesHint')}
        testId="storage-worktrees"
        action={<div className="git-segments git-segments--compact git-storage-filters" role="group" aria-label={t('worktrees')}>
          {(['all', 'removable', 'protected'] as const).map(filter => <button key={filter} type="button" aria-pressed={treeFilter === filter} onClick={() => setTreeFilter(filter)} data-testid={`storage-worktree-filter-${filter}`}>{t(`filters.${filter}`)}</button>)}
        </div>}
      >
        <div className="sp-card git-wt-card" data-has-removable={hasRemovableWorktree ? 'true' : undefined}>
          <div className="git-cleanup-bar" data-testid="storage-auto-cleanup" title={t('autoCleanup.hint')}>
            <div className="git-cleanup-head">
              <Clock3 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
              <strong className="git-cleanup-title">{t('autoCleanup.title')}</strong>
              <span
                className="git-cleanup-pill"
                data-active={cleanupDueCount > 0 ? 'true' : undefined}
                data-testid="storage-auto-cleanup-count"
              >
                {t('autoCleanup.eligibleCount', { count: cleanupDueCount })}
              </span>
              <span className="git-cleanup-sep text-muted-foreground/40" aria-hidden="true">·</span>
              <span className="git-cleanup-sub text-muted-foreground">{t('autoCleanup.retention')}</span>
            </div>
            <div className="shrink-0">
              <SettingsSelect
                value={String(autoCleanupDays)}
                ariaLabel={t('autoCleanup.retention')}
                testId="storage-auto-cleanup-days"
                options={([0, 7, 14, 30, 60] as const).map((days) => ({
                  value: String(days),
                  label: days === 0 ? t('autoCleanup.off') : t('autoCleanup.days', { days }),
                }))}
                onChange={(value) => {
                  const next = Number(value) as WorktreeAutoCleanupAfterDays;
                  void setAutoCleanupDays(next).then(refresh);
                }}
              />
            </div>
          </div>
          {worktrees.length === 0 && <SettingsRow title={t('empty')} />}
          {worktrees.map((tree) => {
            const bindings = worktreeBindings(tree, workspaceProfiles, chatSessions, snapshotSessions, sessionLabels, activeRunInfo);
            const autoCleanupCandidate = cleanupDue(tree);
            const statusTone = tree.protection === 'active'
              ? 'current'
              : (tree.protection === 'dirty' || tree.protection === 'locked')
                ? 'warning'
                : undefined;
            const iconTone = autoCleanupCandidate ? 'warning' : statusTone;
            const statusText = tree.reason?.startsWith('UI_CLEANUP_')
              ? t('protected.owner')
              : tree.protection
                ? t(`protected.${tree.protection}`)
                : t('idle');
            const worktreeLabel = tree.branch || tree.head?.slice(0, 8) || tree.repositoryName;
            const worktreeSlug = (tree.branch || tree.head?.slice(0, 8) || 'worktree').replace(/[^A-Za-z0-9_-]/g, '-');
            const barShare = tree.disk.bytes > 0
              ? Math.min(100, Math.max(10, Math.round((tree.disk.bytes / maxWorktreeBytes) * 100)))
              : 0;
            return (
              <SettingsRow
                key={tree.path}
                title={<span className="git-wt-main">
                  <span className="git-wt-icon" data-tone={iconTone} aria-hidden="true">
                    {tree.protection === 'primary'
                      ? <HardDrive className="h-3.5 w-3.5" />
                      : <FolderGit2 className="h-3.5 w-3.5" />}
                  </span>
                  <span className="git-wt-copy">
                    <span className="git-wt-line1">
                      <span className="git-wt-branch">{worktreeLabel}</span>
                      {autoCleanupCandidate ? (
                        <span
                          className="git-cleanup-badge shrink-0"
                          data-testid={`storage-auto-cleanup-candidate-${tree.branch?.replace(/[^A-Za-z0-9_-]/g, '-') || 'worktree'}`}
                        >
                          {t('autoCleanup.readyBadge')}
                        </span>
                      ) : (
                        <span className="git-wt-pill shrink-0" data-tone={statusTone}>{statusText}</span>
                      )}
                    </span>
                    <span className="git-wt-line2">
                      <span className="git-worktree-path" title={tree.path}>{tree.path}</span>
                      {distinctRepoCount > 1 && bindings.workspaceNames.length === 0 ? (
                        <span className="git-wt-repo">{tree.repositoryName}</span>
                      ) : null}
                      {bindings.sessions.length === 0 && bindings.workspaceNames.length > 0 && distinctWorkspaceCount > 1 ? (
                        <span className="git-worktree-bindings" data-testid="storage-worktree-bindings">
                          <span className="git-wt-ws">{bindings.workspaceNames.join(', ')}</span>
                        </span>
                      ) : null}
                    </span>
                    {bindings.sessions.length > 0 ? (
                      <span className="git-wt-sessions" data-testid="storage-worktree-bindings">
                        {bindings.workspaceNames.length > 0 ? (
                          <span className={distinctWorkspaceCount > 1 ? 'git-wt-ws' : 'sr-only'}>
                            {bindings.workspaceNames.join(', ')}
                          </span>
                        ) : null}
                        {bindings.sessions.slice(0, 4).map((binding) => (
                          <button
                            key={`${binding.workspaceId}:${binding.sessionKey}`}
                            type="button"
                            className="git-session-jump"
                            data-running={binding.running ? 'true' : undefined}
                            aria-label={t('openBoundSession', { session: binding.name })}
                            data-testid={`storage-bound-session-${binding.sessionKey.replace(/[^A-Za-z0-9_-]/g, '-')}`}
                            disabled={busy}
                            onClick={() => void openBoundSession(binding)}
                          >
                            <span className="git-session-dot" data-running={binding.running ? 'true' : undefined} aria-hidden="true" />
                            <span className="truncate">{binding.name}</span>
                            {binding.running ? (
                              <span className="git-session-live">{t('sessionRunning')}</span>
                            ) : null}
                            <ArrowUpRight className="h-3 w-3 shrink-0 opacity-65" aria-hidden="true" />
                          </button>
                        ))}
                      </span>
                    ) : null}
                  </span>
                </span>}
                control={<div className="git-wt-aside">
                  <div className="git-wt-size">
                    <strong className="git-wt-bytes">{tree.disk.partial ? '≥ ' : ''}{formatStorageBytes(tree.disk.bytes)}</strong>
                    <span className="git-wt-bar" aria-hidden="true">
                      <span className="git-wt-bar-fill" data-tone={iconTone} style={{ width: `${barShare}%` }} />
                    </span>
                  </div>
                  <div className="git-wt-actions">
                    {!tree.bare && tree.protection !== 'unavailable' ? (
                      <Button
                        size="sm"
                        variant="outline"
                        className="git-wt-new-session h-7 px-2.5 text-xs"
                        aria-label={t('openNewWorktreeSession', { worktree: worktreeLabel })}
                        data-testid={`storage-worktree-new-session-${worktreeSlug}`}
                        disabled={busy}
                        onClick={() => void startSessionInWorktree(tree)}
                      >
                        <Plus className="mr-1 h-3 w-3 shrink-0" aria-hidden="true" />
                        {t('newWorktreeSession')}
                      </Button>
                    ) : null}
                    <div className="git-wt-action">
                      {!tree.protection ? (
                        <Button size="sm" variant="outline" className="git-remove h-7 px-2.5 text-xs" disabled={busy} onClick={() => void prepareRemoval(tree)}>
                          {t('remove')}
                        </Button>
                      ) : null}
                    </div>
                  </div>
                </div>}
              />
            );
          })}
        </div>
      </SettingsBlock>
      <SettingsCard><SettingsRow title={t('archived')} description={t('archivedHint')} control={<Button variant="ghost" size="sm" className="h-7 px-2.5 text-xs" onClick={() => navigate('/settings/archived')}>{t('manage')}<ArrowUpRight className="ml-1 h-3.5 w-3.5" /></Button>} /></SettingsCard>
      <p className="mt-2.5 text-2xs tabular-nums text-muted-foreground sm:hidden">{t('measuredAt', { time: new Date(snapshot.measuredAt).toLocaleTimeString() })}</p>
    </>}
    <Dialog open={Boolean(pending)} onOpenChange={(open) => { if (!open) dismiss(); }}>
      <DialogContent className="git-surface w-[calc(100vw-32px)] max-w-md space-y-4 rounded-2xl border border-border/60 bg-surface-modal p-5 shadow-xl">
        <span className="git-icon" data-tone={pending?.kind === 'remove' ? 'danger' : 'warning'}><ShieldAlert className="h-4 w-4" /></span>
        <div className="space-y-2"><DialogTitle className="text-base font-medium">{pending?.kind === 'release' ? t('releaseTitle') : t('removeTitle')}</DialogTitle>
          <DialogDescription className="text-sm leading-relaxed text-muted-foreground">{pending?.kind === 'release' ? t('releaseHint') : t('removeHint')}</DialogDescription></div>
        <p className="break-all text-sm text-muted-foreground">{pending?.kind === 'release' ? pending.session.label : pending?.tree.path}</p>
        {dialogError && <p role="alert" className="git-danger text-xs">{dialogError}</p>}
        <div className="flex justify-end gap-2"><Button variant="ghost" disabled={busy} onClick={dismiss}>{t('cancel')}</Button><Button disabled={busy} onClick={() => void confirm()} data-testid="storage-confirm">{busy && <Loader2 className="mr-1 h-3 w-3 animate-spin" />}{pending?.kind === 'release' ? t('release') : t('remove')}</Button></div>
      </DialogContent>
    </Dialog>
  </div>;
}
