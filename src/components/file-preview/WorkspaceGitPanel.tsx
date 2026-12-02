import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import {
  Archive,
  CheckCircle2,
  ChevronRight,
  ClipboardCopy,
  CircleDot,
  Download,
  ExternalLink,
  FolderOpen,
  GitBranch,
  GitCommitHorizontal,
  FolderGit2,
  GitPullRequest,
  GitPullRequestCreate,
  GitCompareArrows,
  GitMerge,
  HardDrive,
  Loader2,
  PanelRightOpen,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Trash2,
  Upload,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { CommitSummary, type CommitOperationState } from '@/components/ai-elements/commit';
import { cn } from '@/lib/utils';
import { hostApi } from '@/lib/host-api';
import { approvalDisplayDetails } from '@/lib/permission-approval-display';
import { createRemoteForgeErrorV1 } from '@shared/remote-forge/error-envelope';
import { basenameFromPath, compactCommit, defaultWorktreeTargetPath, formatRelativeTime, pathEquals } from '@/lib/git-ui';
import { workspaceSessionPullRequestFromSummary } from '@/lib/session-pull-request';
import { useWorkspacesStore } from '@/stores/workspaces';
import type {
  GitBranch as GitBranchInfo,
  GitChangeBucket,
  GitCommitInfo,
  GitDiffMode,
  GitDiffResult,
  GitFileChange,
  GitOperationResult,
  GitRepositoryStatus,
  GitStashEntry,
  GitWorktree,
  GithubAuthStatus,
  GithubIssueSummary,
  GithubRepository,
  GithubPrSummary,
} from '@shared/types/git';
import type { PermissionApprovalEvent } from '@shared/types/workspace';

const MonacoDiffViewerLazy = lazy(() => import('./MonacoDiffViewer'));

type WorkspaceGitPanelProps = {
  selectedPath?: string | null;
  diffMode?: GitDiffMode;
  onSelectedPathChange?: (path: string | null) => void;
  onDiffModeChange?: (mode: GitDiffMode) => void;
  onPullRequestObserved?: (pullRequest: GithubPrSummary, branch?: string) => void;
};

type ApprovalRetry = {
  approval: PermissionApprovalEvent;
  action: string;
  retry: (approvalId: string) => Promise<GitOperationResult>;
};

type LastGitOperation = {
  action: string;
  state: CommitOperationState;
  detail?: string | null;
};

type WorktreeMode = 'new' | 'existing';
type ToolPanel = 'worktrees' | 'commit' | 'branch' | 'integrate' | 'stash' | 'github';
const CHANGE_GROUPS: GitChangeBucket[] = ['conflicted', 'staged', 'unstaged', 'untracked'];

function changeBadge(change: GitFileChange): { label: string; variant: 'destructive' | 'outline' | 'warning' | 'secondary' } {
  if (change.conflicted) return { label: change.status || '!!', variant: 'destructive' };
  if (change.untracked) return { label: '??', variant: 'warning' };
  if (change.staged && change.unstaged) return { label: change.status || 'MM', variant: 'secondary' };
  if (change.staged) return { label: change.status || 'S', variant: 'outline' };
  return { label: change.status || 'M', variant: 'outline' };
}

function modeForChange(change: GitFileChange): GitDiffMode {
  return change.staged && !change.unstaged && !change.untracked ? 'staged' : 'unstaged';
}

function hasApproval(result: GitOperationResult): result is GitOperationResult & { approval: PermissionApprovalEvent } {
  return Boolean(result.approvalRequired && result.approval);
}

function operationReason(result: GitOperationResult): string | null {
  return result.reason || result.stderr || result.stdout || null;
}

function formatChangeStats(change: GitFileChange): string | null {
  if (change.binary) return null;
  if (typeof change.additions !== 'number' && typeof change.deletions !== 'number') return null;
  const additions = typeof change.additions === 'number' ? change.additions : 0;
  const deletions = typeof change.deletions === 'number' ? change.deletions : 0;
  return `+${additions} -${deletions}`;
}

function sumKnownStats(changes: GitFileChange[], key: 'additions' | 'deletions'): number {
  return changes.reduce((total, change) => (
    typeof change[key] === 'number' ? total + change[key] : total
  ), 0);
}

export function WorkspaceGitPanel({
  selectedPath,
  diffMode: controlledDiffMode,
  onSelectedPathChange,
  onDiffModeChange,
  onPullRequestObserved,
}: WorkspaceGitPanelProps) {
  const { t, i18n } = useTranslation('chat');
  const [status, setStatus] = useState<GitRepositoryStatus | null>(null);
  const [branches, setBranches] = useState<GitBranchInfo[]>([]);
  const [worktrees, setWorktrees] = useState<GitWorktree[]>([]);
  const [stashes, setStashes] = useState<GitStashEntry[]>([]);
  const [githubAuth, setGithubAuth] = useState<GithubAuthStatus | null>(null);
  const [githubRepo, setGithubRepo] = useState<GithubRepository | null>(null);
  const [pullRequests, setPullRequests] = useState<GithubPrSummary[]>([]);
  const [issues, setIssues] = useState<GithubIssueSummary[]>([]);
  const [issuesLoading, setIssuesLoading] = useState(false);
  const [issuesError, setIssuesError] = useState(false);
  const [diff, setDiff] = useState<GitDiffResult | null>(null);
  const [internalSelectedPath, setInternalSelectedPath] = useState<string | null>(null);
  const [internalDiffMode, setInternalDiffMode] = useState<GitDiffMode>('unstaged');
  const [loading, setLoading] = useState(false);
  const [diffLoading, setDiffLoading] = useState(false);
  const [operationLoading, setOperationLoading] = useState<string | null>(null);
  const [lastGitOperation, setLastGitOperation] = useState<LastGitOperation | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingApproval, setPendingApproval] = useState<ApprovalRetry | null>(null);
  const [commitMessage, setCommitMessage] = useState('');
  const [branchName, setBranchName] = useState('');
  const [checkoutBranchName, setCheckoutBranchName] = useState('');
  const [integrationRef, setIntegrationRef] = useState('');
  const [resetMode, setResetMode] = useState<'soft' | 'mixed' | 'hard'>('mixed');
  const [worktreeMode, setWorktreeMode] = useState<WorktreeMode>('new');
  const [worktreeBranch, setWorktreeBranch] = useState('');
  const [worktreeStartPoint, setWorktreeStartPoint] = useState('');
  const [stashMessage, setStashMessage] = useState('');
  const [stashIncludeUntracked, setStashIncludeUntracked] = useState(false);
  const [activeToolPanel, setActiveToolPanel] = useState<ToolPanel>('worktrees');
  const [prTitle, setPrTitle] = useState('');
  const [prBody, setPrBody] = useState('');
  const [prBase, setPrBase] = useState('');
  const [prHead, setPrHead] = useState('');
  const [prDraft, setPrDraft] = useState(false);
  const [revertPath, setRevertPath] = useState<string | null>(null);
  const [selectedLogBranch, setSelectedLogBranch] = useState<string | null>(null);
  const [branchCommits, setBranchCommits] = useState<GitCommitInfo[]>([]);
  const [commitsLoading, setCommitsLoading] = useState(false);
  const [commitsError, setCommitsError] = useState<string | null>(null);
  const [logMeta, setLogMeta] = useState<{ ref: string; ahead?: number; behind?: number } | null>(null);
  const createWorkspace = useWorkspacesStore((state) => state.createWorkspace);
  const switchWorkspace = useWorkspacesStore((state) => state.switchWorkspace);

  const changes = useMemo(() => status?.changes ?? [], [status?.changes]);
  const effectiveSelectedPath = selectedPath ?? internalSelectedPath ?? changes[0]?.path ?? null;
  const effectiveDiffMode = controlledDiffMode ?? internalDiffMode;
  const selectedChange = changes.find((change) => change.path === effectiveSelectedPath) ?? null;
  const currentWorktree = useMemo(
    () => worktrees.find((worktree) => pathEquals(worktree.path, status?.repoRoot) || pathEquals(worktree.path, status?.workspaceRoot)),
    [status?.repoRoot, status?.workspaceRoot, worktrees],
  );

  const groupedChanges = useMemo(() => {
    return CHANGE_GROUPS.map((bucket) => ({
      bucket,
      changes: changes.filter((change) => change.bucket === bucket),
    }));
  }, [changes]);

  const refresh = useCallback(async () => {
    setLoading(true);
    setIssuesLoading(true);
    setError(null);
    try {
      const [statusResult, branchesResult, worktreesResult, stashesResult, authResult] = await Promise.all([
        hostApi.git.status(),
        hostApi.git.branches().catch(() => ({ branches: [] })),
        hostApi.git.worktrees().catch(() => ({ worktrees: [] })),
        hostApi.git.stashList().catch(() => ({ stashes: [] })),
        hostApi.git.githubAuthStatus().catch(() => null),
      ]);
      setStatus(statusResult.status);
      setBranches(branchesResult.branches ?? []);
      setWorktrees(worktreesResult.worktrees ?? []);
      setStashes(stashesResult.stashes ?? []);
      setGithubAuth(authResult);

      if (authResult?.authenticated) {
        const [repo, prs, issueResult] = await Promise.all([
          hostApi.git.githubRepo().catch(() => ({ repository: null })),
          hostApi.git.prList({ state: 'open', limit: 8 }).catch(() => ({ pullRequests: [] })),
          hostApi.git.issueList({ state: 'open', limit: 8 }).catch((err) => ({
            success: false,
            issues: [],
            error: err instanceof Error ? err.message : String(err),
          })),
        ]);
        setGithubRepo(repo.repository ?? null);
        setPullRequests(prs.pullRequests ?? []);
        setIssues(issueResult.issues ?? []);
        setIssuesError(issueResult.success === false);
      } else {
        setGithubRepo(null);
        setPullRequests([]);
        setIssues([]);
        setIssuesError(false);
      }
    } catch (err) {
      setStatus(null);
      setIssuesError(true);
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
      setIssuesLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!selectedPath && !internalSelectedPath && changes[0]?.path) {
      setInternalSelectedPath(changes[0].path);
      setInternalDiffMode(modeForChange(changes[0]));
      onSelectedPathChange?.(changes[0].path);
      onDiffModeChange?.(modeForChange(changes[0]));
    }
  }, [changes, internalSelectedPath, onDiffModeChange, onSelectedPathChange, selectedPath]);

  useEffect(() => {
    if (!effectiveSelectedPath || !status?.isRepository) {
      setDiff(null);
      return;
    }
    let disposed = false;
    setDiffLoading(true);
    hostApi.git.fileDiff({ path: effectiveSelectedPath, mode: effectiveDiffMode })
      .then((result) => {
        if (!disposed) setDiff(result);
      })
      .catch((err) => {
        if (!disposed) {
          setDiff({
            path: effectiveSelectedPath,
            mode: effectiveDiffMode,
            patch: err instanceof Error ? err.message : String(err),
            patchArtifacts: [],
            patchArtifactError: createRemoteForgeErrorV1({
              code: 'internal',
              requestId: 'workspace-git-file-diff',
            }),
          });
        }
      })
      .finally(() => {
        if (!disposed) setDiffLoading(false);
      });
    return () => {
      disposed = true;
    };
  }, [effectiveDiffMode, effectiveSelectedPath, status?.isRepository]);

  const currentBranchName = status?.detached ? null : status?.branch ?? null;
  const effectiveLogRef = selectedLogBranch ?? currentBranchName ?? 'HEAD';
  const isCurrentLogRef = effectiveLogRef === 'HEAD' || effectiveLogRef === currentBranchName;

  useEffect(() => {
    if (!status?.isRepository) {
      setBranchCommits([]);
      setLogMeta(null);
      setCommitsError(null);
      return;
    }
    let disposed = false;
    setCommitsLoading(true);
    hostApi.git.log({ ref: effectiveLogRef, limit: 20 })
      .then((result) => {
        if (disposed) return;
        setBranchCommits(result.commits ?? []);
        setLogMeta({ ref: result.ref ?? effectiveLogRef, ahead: result.ahead, behind: result.behind });
        setCommitsError(result.success ? null : result.error ?? null);
      })
      .catch((err) => {
        if (disposed) return;
        setBranchCommits([]);
        setLogMeta(null);
        setCommitsError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!disposed) setCommitsLoading(false);
      });
    return () => {
      disposed = true;
    };
  }, [effectiveLogRef, status]);

  useEffect(() => {
    if (!prBase && githubRepo?.defaultBranch) {
      setPrBase(githubRepo.defaultBranch);
    }
    if (!prHead && status?.branch && !status.detached) {
      setPrHead(status.branch);
    }
  }, [githubRepo?.defaultBranch, prBase, prHead, status?.branch, status?.detached]);

  const showBlocked = useCallback((action: string, result: GitOperationResult, retry?: (approvalId: string) => Promise<GitOperationResult>) => {
    const reason = operationReason(result) ?? t('workspace.git.toast.blocked');
    setNotice(reason);
    toast.warning(t('workspace.git.toast.blocked'));
    if (hasApproval(result) && retry) {
      setPendingApproval({ approval: result.approval, action, retry });
    }
  }, [t]);

  const finishOperation = useCallback(async (
    key: string,
    action: string,
    operation: () => Promise<GitOperationResult>,
    retry?: (approvalId: string) => Promise<GitOperationResult>,
  ) => {
    setOperationLoading(key);
    setLastGitOperation({ action, state: 'running', detail: null });
    setNotice(null);
    setPendingApproval(null);
    try {
      const result = await operation();
      if (result.success) {
        setLastGitOperation({
          action,
          state: 'success',
          detail: operationReason(result) ?? t('workspace.git.operation.completed'),
        });
        await refresh();
        return result;
      }
      if (result.blocked || result.approvalRequired) {
        setLastGitOperation({ action, state: 'blocked', detail: operationReason(result) });
        showBlocked(action, result, retry);
      } else {
        const reason = operationReason(result) ?? t('workspace.git.toast.failed');
        setLastGitOperation({ action, state: 'failed', detail: reason });
        setNotice(reason);
        toast.error(reason);
      }
      return result;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setLastGitOperation({ action, state: 'failed', detail: message });
      setNotice(message);
      toast.error(message);
      return { success: false, reason: message };
    } finally {
      setOperationLoading(null);
    }
  }, [refresh, showBlocked, t]);

  const approveAndRetry = useCallback(async () => {
    if (!pendingApproval) return;
    setOperationLoading('approval');
    setLastGitOperation({ action: pendingApproval.action, state: 'running', detail: null });
    try {
      const decision = await hostApi.permissions.decideApproval({
        id: pendingApproval.approval.id,
        decision: 'approved',
      });
      if (!decision.success) {
        toast.error(t('workspace.git.toast.approvalFailed'));
        return;
      }
      const result = await pendingApproval.retry(pendingApproval.approval.id);
      if (result.success) {
        setLastGitOperation({
          action: pendingApproval.action,
          state: 'success',
          detail: operationReason(result) ?? t('workspace.git.operation.completed'),
        });
        setPendingApproval(null);
        setNotice(null);
        await refresh();
      } else if (result.blocked || result.approvalRequired) {
        setLastGitOperation({ action: pendingApproval.action, state: 'blocked', detail: operationReason(result) });
        showBlocked(pendingApproval.action, result, pendingApproval.retry);
      } else {
        const reason = operationReason(result) ?? t('workspace.git.toast.failed');
        setLastGitOperation({ action: pendingApproval.action, state: 'failed', detail: reason });
        setNotice(reason);
      }
    } catch {
      setLastGitOperation({ action: pendingApproval.action, state: 'failed', detail: t('workspace.git.toast.approvalFailed') });
      toast.error(t('workspace.git.toast.approvalFailed'));
    } finally {
      setOperationLoading(null);
    }
  }, [pendingApproval, refresh, showBlocked, t]);

  const selectChange = (change: GitFileChange) => {
    const nextMode = modeForChange(change);
    if (selectedPath === undefined) setInternalSelectedPath(change.path);
    if (controlledDiffMode === undefined) setInternalDiffMode(nextMode);
    onSelectedPathChange?.(change.path);
    onDiffModeChange?.(nextMode);
  };

  const stageSelected = () => {
    if (!effectiveSelectedPath) return;
    void finishOperation(
      'stage',
      t('workspace.git.actions.stage'),
      () => hostApi.git.stage({ paths: [effectiveSelectedPath] }),
      (approvalId) => hostApi.git.stage({ paths: [effectiveSelectedPath], approvalId }),
    );
  };

  const unstageSelected = () => {
    if (!effectiveSelectedPath) return;
    void finishOperation(
      'unstage',
      t('workspace.git.actions.unstage'),
      () => hostApi.git.unstage({ paths: [effectiveSelectedPath] }),
      (approvalId) => hostApi.git.unstage({ paths: [effectiveSelectedPath], approvalId }),
    );
  };

  const revertSelected = useCallback((path: string) => {
    void finishOperation(
      'revert',
      t('workspace.git.actions.revert'),
      () => hostApi.git.revertFile({ path }),
      (approvalId) => hostApi.git.revertFile({ path, approvalId }),
    );
  }, [finishOperation, t]);

  const copyPatch = useCallback(async () => {
    if (!diff?.patch) return;
    try {
      await navigator.clipboard.writeText(diff.patch);
      toast.success(t('workspace.git.toast.patchCopied'));
    } catch (err) {
      toast.error(t('workspace.git.toast.patchCopyFailed', { error: err instanceof Error ? err.message : String(err) }));
    }
  }, [diff?.patch, t]);

  const commit = () => {
    const message = commitMessage.trim();
    if (!message) return;
    void finishOperation(
      'commit',
      t('workspace.git.actions.commit'),
      () => hostApi.git.commit({ message }),
      (approvalId) => hostApi.git.commit({ message, approvalId }),
    ).then((result) => {
      if (result.success) setCommitMessage('');
    });
  };

  const createBranch = () => {
    const name = branchName.trim();
    if (!name) return;
    void finishOperation(
      'branch',
      t('workspace.git.actions.createBranch'),
      () => hostApi.git.createBranch({ name, checkout: true }),
      (approvalId) => hostApi.git.createBranch({ name, checkout: true, approvalId }),
    ).then((result) => {
      if (result.success) setBranchName('');
    });
  };

  const checkoutSelectedBranch = () => {
    const name = checkoutBranchName.trim();
    if (!name) return;
    void finishOperation(
      'checkoutBranch',
      t('workspace.git.actions.checkoutBranch'),
      () => hostApi.git.checkoutBranch({ name }),
      (approvalId) => hostApi.git.checkoutBranch({ name, approvalId }),
    ).then((result) => {
      if (result.success) setCheckoutBranchName('');
    });
  };

  const fetchRepository = () => {
    void finishOperation(
      'fetch',
      t('workspace.git.actions.fetch'),
      () => hostApi.git.fetch(),
      (approvalId) => hostApi.git.fetch({ approvalId }),
    );
  };

  const pullRepository = () => {
    void finishOperation(
      'pull',
      t('workspace.git.actions.pull'),
      () => hostApi.git.pull(),
      (approvalId) => hostApi.git.pull({ approvalId }),
    );
  };

  const pushRepository = () => {
    void finishOperation(
      'push',
      t('workspace.git.actions.push'),
      () => hostApi.git.push(),
      (approvalId) => hostApi.git.push({ approvalId }),
    );
  };

  const mergeBranch = () => {
    const ref = integrationRef.trim();
    if (!ref) return;
    void finishOperation(
      'merge',
      t('workspace.git.actions.merge'),
      () => hostApi.git.merge({ ref }),
      (approvalId) => hostApi.git.merge({ ref, approvalId }),
    );
  };

  const rebaseBranch = () => {
    const ref = integrationRef.trim();
    if (!ref) return;
    void finishOperation(
      'rebase',
      t('workspace.git.actions.rebase'),
      () => hostApi.git.rebase({ ref }),
      (approvalId) => hostApi.git.rebase({ ref, approvalId }),
    );
  };

  const resetBranch = () => {
    const ref = integrationRef.trim() || 'HEAD';
    void finishOperation(
      'reset',
      t('workspace.git.actions.reset'),
      () => hostApi.git.reset({ ref, mode: resetMode }),
      (approvalId) => hostApi.git.reset({ ref, mode: resetMode, approvalId }),
    );
  };

  const addWorktree = () => {
    const branch = worktreeBranch.trim();
    if (!branch) return;
    const startPoint = worktreeStartPoint.trim();
    const payload = {
      branch,
      checkoutNewBranch: worktreeMode === 'new',
      ...(worktreeMode === 'new' && startPoint ? { startPoint } : {}),
    };
    void finishOperation(
      'worktreeAdd',
      t('workspace.git.actions.addWorktree'),
      () => hostApi.git.worktreeAdd(payload),
      (approvalId) => hostApi.git.worktreeAdd({ ...payload, approvalId }),
    ).then((result) => {
      if (result.success) {
        setWorktreeBranch('');
        setWorktreeStartPoint('');
      }
    });
  };

  const removeWorktree = (worktree: GitWorktree) => {
    void finishOperation(
      `remove:${worktree.path}`,
      t('workspace.git.actions.removeWorktree'),
      () => hostApi.git.worktreeRemove({ path: worktree.path }),
      (approvalId) => hostApi.git.worktreeRemove({ path: worktree.path, approvalId }),
    );
  };

  const openWorktree = async (worktree: GitWorktree) => {
    try {
      await hostApi.shell.openPath(worktree.path);
      toast.success(t('workspace.git.toast.worktreeOpened'));
    } catch (err) {
      toast.error(t('workspace.git.toast.worktreeOpenFailed', { error: err instanceof Error ? err.message : String(err) }));
    }
  };

  const switchWorktreeWorkspace = async (worktree: GitWorktree) => {
    const key = `switch:${worktree.path}`;
    setOperationLoading(key);
    setNotice(null);
    try {
      const snapshot = await hostApi.workspaces.list();
      const existingWorkspace = (snapshot.profiles ?? []).find((profile) => pathEquals(profile.rootPath, worktree.path));
      const detail = existingWorkspace
        ? t('workspace.git.toast.worktreeWorkspaceSwitched')
        : t('workspace.git.toast.worktreeWorkspaceCreated');
      if (existingWorkspace) {
        await switchWorkspace(existingWorkspace.id);
      } else {
        await createWorkspace({ name: basenameFromPath(worktree.path), rootPath: worktree.path });
      }
      toast.success(detail);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      setNotice(message);
      toast.error(t('workspace.git.toast.worktreeWorkspaceSwitchFailed', { error: message }));
    } finally {
      setOperationLoading(null);
    }
  };

  const pruneWorktrees = () => {
    void finishOperation(
      'prune',
      t('workspace.git.actions.pruneWorktrees'),
      () => hostApi.git.worktreePrune(),
      (approvalId) => hostApi.git.worktreePrune({ approvalId }),
    );
  };

  const stashChanges = () => {
    const message = stashMessage.trim();
    const payload = {
      ...(message ? { message } : {}),
      ...(stashIncludeUntracked ? { includeUntracked: true } : {}),
    };
    void finishOperation(
      'stashPush',
      t('workspace.git.actions.stashPush'),
      () => hostApi.git.stashPush(payload),
      (approvalId) => hostApi.git.stashPush({ ...payload, approvalId }),
    ).then((result) => {
      if (result.success) {
        setStashMessage('');
        setStashIncludeUntracked(false);
      }
    });
  };

  const applyStash = (stash: GitStashEntry) => {
    void finishOperation(
      `stashApply:${stash.selector}`,
      t('workspace.git.actions.stashApply'),
      () => hostApi.git.stashApply({ selector: stash.selector }),
      (approvalId) => hostApi.git.stashApply({ selector: stash.selector, approvalId }),
    );
  };

  const popStash = (stash: GitStashEntry) => {
    void finishOperation(
      `stashPop:${stash.selector}`,
      t('workspace.git.actions.stashPop'),
      () => hostApi.git.stashPop({ selector: stash.selector }),
      (approvalId) => hostApi.git.stashPop({ selector: stash.selector, approvalId }),
    );
  };

  const createPr = () => {
    const title = prTitle.trim();
    const base = prBase.trim();
    const head = prHead.trim();
    if (!title || !base || !head) return;
    const body = prBody.trim();
    const payload = { title, body, base, head, draft: prDraft };
    void finishOperation(
      'prCreate',
      t('workspace.git.actions.createPr'),
      () => hostApi.git.prCreate(payload),
      (approvalId) => hostApi.git.prCreate({ ...payload, approvalId }),
    ).then((result) => {
      if (result.success) {
        const pullRequest = (result as typeof result & { pullRequest?: GithubPrSummary }).pullRequest;
        if (pullRequest) onPullRequestObserved?.(pullRequest, status?.branch ?? undefined);
        setPrTitle('');
        setPrBody('');
      }
    });
  };

  if (error) {
    return (
      <div className="flex h-full min-h-0 flex-col p-3" data-testid="workspace-git-panel">
        <div className="rounded-md border border-red-500/20 bg-red-500/10 p-3 text-xs text-red-700 dark:text-red-400">
          {error}
        </div>
      </div>
    );
  }

  if (status && !status.isRepository) {
    return (
      <div className="flex h-full min-h-0 flex-col p-3" data-testid="workspace-git-panel">
        <div className="flex h-full items-center justify-center rounded-md border border-dashed border-black/10 bg-surface-modal px-5 text-center dark:border-white/10">
          <div className="max-w-xs">
            <GitBranch className="mx-auto mb-3 h-8 w-8 text-muted-foreground" />
            <p className="text-sm font-medium text-foreground">{t('workspace.git.empty.title')}</p>
            <p className="mt-1 text-xs text-muted-foreground">{t('workspace.git.empty.body')}</p>
          </div>
        </div>
      </div>
    );
  }

  const totalChanges = changes.length;
  const totalAdditions = sumKnownStats(changes, 'additions');
  const totalDeletions = sumKnownStats(changes, 'deletions');
  const hasKnownStats = changes.some((change) => typeof change.additions === 'number' || typeof change.deletions === 'number');
  const isClean = Boolean(status?.clean);
  const stateLabel = status?.hasConflicts
    ? t('workspace.git.state.conflict')
    : isClean
      ? t('workspace.git.state.clean')
      : t('workspace.git.state.dirty');
  const stateVariant = status?.hasConflicts ? 'destructive' : isClean ? 'success' : 'warning';
  const canStage = Boolean(effectiveSelectedPath && (!selectedChange || selectedChange.bucket !== 'staged'));
  const canUnstage = Boolean(effectiveSelectedPath && selectedChange?.staged);
  const canRevert = Boolean(effectiveSelectedPath && selectedChange);
  const canCopyPatch = Boolean(diff?.patch && !diffLoading);
  const canRenderMonacoDiff = Boolean(
    diff
    && !diffLoading
    && !diff.binary
    && !diff.tooLarge
    && typeof diff.original === 'string'
    && typeof diff.modified === 'string'
    && (diff.patch || diff.original !== diff.modified),
  );
  const githubReady = Boolean(githubAuth?.authenticated);
  const worktreeTargetPreview = defaultWorktreeTargetPath(status?.repoRoot || status?.workspaceRoot, worktreeBranch);
  const normalizedWorktreeBranch = worktreeBranch.trim();
  const selectedWorktreeBranch = normalizedWorktreeBranch
    ? worktrees.find((worktree) => worktree.branch === normalizedWorktreeBranch)
    : undefined;
  const newWorktreeBranchExists = worktreeMode === 'new'
    && Boolean(normalizedWorktreeBranch)
    && branches.some((branch) => branch.name === normalizedWorktreeBranch);
  const worktreeBlockedReason = newWorktreeBranchExists
    ? t('workspace.git.worktrees.branchExists')
    : selectedWorktreeBranch
      ? t('workspace.git.worktrees.branchCheckedOut', { path: selectedWorktreeBranch.path })
      : null;
  const canAddWorktree = Boolean(normalizedWorktreeBranch)
    && !worktreeBlockedReason
    && operationLoading !== 'worktreeAdd';
  const canStashChanges = totalChanges > 0 && operationLoading !== 'stashPush';
  const canCreatePr = Boolean(githubAuth?.authenticated)
    && Boolean(prTitle.trim())
    && Boolean(prBase.trim())
    && Boolean(prHead.trim())
    && operationLoading !== 'prCreate';
  const commitOperation = operationLoading === 'commit'
    ? { action: t('workspace.git.actions.commit'), state: 'running' as CommitOperationState, detail: null }
    : lastGitOperation ?? { state: 'ready' as CommitOperationState, detail: t('workspace.git.operation.empty') };
  const toolTabs: Array<{ id: ToolPanel; label: string }> = [
    { id: 'worktrees', label: t('workspace.git.toolTabs.worktrees') },
    { id: 'commit', label: t('workspace.git.toolTabs.commit') },
    { id: 'branch', label: t('workspace.git.toolTabs.branch') },
    { id: 'integrate', label: t('workspace.git.toolTabs.integrate') },
    { id: 'stash', label: t('workspace.git.toolTabs.stash') },
    { id: 'github', label: t('workspace.git.toolTabs.github') },
  ];
  return (
    <>
    <div className="git-surface git-review flex h-full min-h-0 flex-col bg-transparent" data-testid="workspace-git-panel">
      {/* Repository context remains visible while changes scroll. */}
      <div className="shrink-0 border-b border-border/60 px-3 py-1.5">
        <div className="flex items-center justify-between gap-2">
          <div className="git-review-heading">
            <GitBranch className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate font-mono text-xs font-medium text-foreground">
              {status?.detached ? t('workspace.git.detached') : status?.branch || t('workspace.git.loading')}
            </span>
            <span className="git-status shrink-0" data-tone={stateVariant === 'destructive' ? 'danger' : stateVariant === 'warning' ? 'warning' : undefined}>{stateLabel}</span>
            {totalChanges > 0 && (
              <span className="shrink-0 text-2xs tabular-nums text-muted-foreground">
                {totalChanges} {t('artifactPanel.tabs.changes')}
              </span>
            )}
            {hasKnownStats && (
              <span className="shrink-0 font-mono text-2xs tabular-nums">
                <span className="text-green-700 dark:text-green-400">+{totalAdditions}</span>
                <span className="ml-1 text-red-700 dark:text-red-400">-{totalDeletions}</span>
              </span>
            )}
            {(status?.ahead ?? 0) > 0 || (status?.behind ?? 0) > 0 ? (
              <span className="shrink-0 text-2xs text-muted-foreground">
                ↑{status?.ahead ?? 0} ↓{status?.behind ?? 0}
              </span>
            ) : null}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7 shrink-0"
            onClick={() => void refresh()}
            disabled={loading}
            title={t('workspace.git.actions.refresh')} aria-label={t('workspace.git.actions.refresh')}
          >
            <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} />
          </Button>
        </div>
      </div>

      {pendingApproval ? (
        <div className="border-b border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 font-medium">
                <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                {t('workspace.git.approval.title', { action: pendingApproval.action })}
              </p>
              <p className="mt-1 text-amber-900/80 dark:text-amber-200/80">
                {/* An external-write reason names the workspace root verbatim,
                    so it goes through the same redaction the approval cards use. */}
                {approvalDisplayDetails(pendingApproval.approval).reason || notice}
              </p>
            </div>
            <Button
              type="button"
              size="sm"
              className="h-7 shrink-0 text-xs"
              onClick={() => void approveAndRetry()}
              disabled={operationLoading === 'approval'}
            >
              {operationLoading === 'approval' ? <Loader2 className="mr-1.5 h-3 w-3 animate-spin" /> : null}
              {t('workspace.git.actions.approveRetry')}
            </Button>
          </div>
        </div>
      ) : notice ? (
        <div className="border-b border-amber-500/25 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-800 dark:text-amber-300">
          {notice}
        </div>
      ) : null}

      <div className="git-review-layout">
        <section className="git-review-index">
          {/* Status — working tree changes */}
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="min-h-0 flex-1 overflow-y-auto">
              {loading && changes.length === 0 ? (
                <div className="flex h-16 items-center justify-center text-xs text-muted-foreground">
                  <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
                  {t('workspace.git.loading')}
                </div>
              ) : changes.length === 0 ? (
                <div className="flex h-16 items-center justify-center px-4 text-center text-xs text-muted-foreground">
                  <CheckCircle2 className="mr-2 h-3.5 w-3.5 text-green-700 dark:text-green-400" />
                  {t('workspace.git.clean')}
                </div>
              ) : (
                <div className="divide-y divide-border/50">
                  {groupedChanges.filter(group => group.changes.length > 0).map((group) => (
                    <div key={group.bucket}>
                      <div className="sticky top-0 z-10 flex items-center justify-between bg-background/95 px-3 py-1 text-[11px] font-medium text-muted-foreground backdrop-blur-[2px]">
                        <span>{t(`workspace.git.groups.${group.bucket}`, { count: group.changes.length })}</span>
                      </div>
                      <div className="px-1.5 pb-1">
                        {group.changes.map((change) => {
                          const badge = changeBadge(change);
                          const changeStats = formatChangeStats(change);
                          return (
                            <button
                              key={`${change.bucket}:${change.path}`}
                              type="button"
                              className={cn(
                                'git-row flex w-full items-center gap-2 text-left text-xs',
                                effectiveSelectedPath === change.path && 'bg-black/5 dark:bg-white/10',
                              )}
                              onClick={() => selectChange(change)}
                              aria-pressed={effectiveSelectedPath === change.path}
                              title={change.path}
                            >
                              <span className="min-w-0 flex-1 truncate font-mono text-xs text-foreground">{change.path}</span>
                              {changeStats ? (
                                <span className="shrink-0 font-mono text-2xs tabular-nums text-muted-foreground">{changeStats}</span>
                              ) : null}
                              <span className="git-change-code shrink-0 font-mono text-[10px] font-medium git-muted" data-tone={change.conflicted ? 'danger' : change.untracked ? 'warning' : undefined}>{badge.label}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <details className="git-history group/history shrink-0" data-testid="workspace-git-history">
            <summary>
              <ChevronRight className="h-3 w-3 shrink-0 text-muted-foreground transition-transform duration-150 group-open/history:rotate-90" aria-hidden="true" />
              <GitCommitHorizontal className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="flex-1 truncate">{t('gitSurface.history')}</span>
              {branches.length > 0 && <span className="font-mono text-2xs tabular-nums text-muted-foreground/80">{branches.length}</span>}
            </summary>
          {/* Branches select the history being inspected. */}
          <div className="flex min-h-0 flex-none flex-col border-t border-border/60" data-testid="workspace-git-branches">
            <div className="flex shrink-0 items-center justify-between px-3 py-1">
              <span className="text-[11px] font-medium text-muted-foreground">{t('workspace.git.branches.title', 'Branches')}</span>
              <span className="font-mono text-2xs tabular-nums text-muted-foreground">{branches.length}</span>
            </div>
            <div className="max-h-[108px] min-h-0 overflow-y-auto px-1.5 pb-1.5">
              {branches.length === 0 ? (
                <p className="px-2 py-1 text-2xs text-muted-foreground">{t('workspace.git.branches.empty', 'No local branches')}</p>
              ) : branches.map((branch) => {
                const isSelected = branch.name === effectiveLogRef;
                return (
                  <button
                    key={branch.name}
                    type="button"
                    data-testid="workspace-git-branch-row"
                    className={cn(
                      'flex w-full items-center gap-2 rounded-md px-2 py-1 text-left hover:bg-black/[0.04] dark:hover:bg-white/[0.06]',
                      isSelected && 'bg-black/5 dark:bg-white/10',
                    )}
                    onClick={() => setSelectedLogBranch(branch.name)}
                    title={branch.upstream ? `${branch.name} → ${branch.upstream}` : branch.name}
                  >
                    <span
                      className={cn(
                        'h-1.5 w-1.5 shrink-0 rounded-full',
                        branch.current
                          ? 'bg-blue-500 dark:bg-blue-400'
                          : 'bg-transparent ring-1 ring-inset ring-black/20 dark:ring-white/25',
                      )}
                      aria-hidden
                    />
                    <span className={cn('min-w-0 flex-1 truncate font-mono text-xs text-foreground', branch.current && 'font-medium')}>
                      {branch.name}
                    </span>
                    {branch.commit ? (
                      <span className="shrink-0 font-mono text-2xs text-muted-foreground">
                        {compactCommit(branch.commit)}
                      </span>
                    ) : null}
                    {branch.updatedAt ? (
                      <span className="shrink-0 text-2xs tabular-nums text-muted-foreground">{formatRelativeTime(branch.updatedAt, i18n.language)}</span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Commits — history of the selected branch */}
          <div className="flex max-h-[156px] min-h-[84px] shrink-0 flex-col border-t border-border/60" data-testid="workspace-git-commits">
            <div className="flex shrink-0 items-center justify-between gap-2 px-3 py-1">
              <span className="min-w-0 truncate text-[11px] font-medium text-muted-foreground">
                {t('workspace.git.commits.title', 'Commits')}
                {effectiveLogRef !== 'HEAD' ? <span className="ml-1.5 font-mono text-muted-foreground/80">{effectiveLogRef}</span> : null}
              </span>
              {logMeta && logMeta.ref !== 'HEAD' && !isCurrentLogRef && (typeof logMeta.ahead === 'number' || typeof logMeta.behind === 'number') ? (
                <span className="shrink-0 font-mono text-2xs tabular-nums text-muted-foreground" title={t('workspace.git.commits.aheadBehind', 'Ahead / behind current branch')}>
                  ↑{logMeta.ahead ?? 0} ↓{logMeta.behind ?? 0}
                </span>
              ) : null}
            </div>
            <div className="min-h-[72px] flex-1 overflow-y-auto px-1.5 pb-1.5">
              {commitsLoading && branchCommits.length === 0 ? (
                <div className="flex h-16 items-center justify-center text-xs text-muted-foreground">
                  <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
                  {t('workspace.git.loading')}
                </div>
              ) : commitsError ? (
                <p className="px-2 py-1 text-2xs text-muted-foreground">{commitsError}</p>
              ) : branchCommits.length === 0 ? (
                <p className="px-2 py-1 text-2xs text-muted-foreground">{t('workspace.git.commits.empty', 'No commits')}</p>
              ) : branchCommits.map((commit) => (
                <div
                  key={commit.hash}
                  data-testid="workspace-git-commit-row"
                  className="flex items-center gap-2 rounded-md px-2 py-1 hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                >
                  <span className="shrink-0 font-mono text-2xs text-muted-foreground">
                    {commit.shortHash}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-xs text-foreground" title={commit.subject}>
                    {commit.subject}
                  </span>
                  {commit.author ? (
                    <span className="max-w-[80px] shrink-0 truncate text-2xs text-muted-foreground">{commit.author}</span>
                  ) : null}
                  <span className="shrink-0 text-2xs tabular-nums text-muted-foreground">{formatRelativeTime(commit.date, i18n.language)}</span>
                </div>
              ))}
            </div>
          </div>
          </details>
        </section>

        <section className="git-review-diff" data-testid="workspace-git-diff">
          <div className="git-diff-heading">
            <div className="min-w-0">
              <p className="truncate font-mono text-xs font-medium text-foreground" title={effectiveSelectedPath || undefined}>
                {effectiveSelectedPath || t('workspace.git.diff.empty')}
              </p>
            </div>
            <div className="git-segments git-segments--compact" aria-label={t('artifactPanel.tabs.changes')} role="group">
              {(['unstaged', 'staged'] as const).map((mode) => (
                <button
                  aria-pressed={effectiveDiffMode === mode}
                  key={mode}
                  type="button"
                  className={cn(
                    'rounded px-2 py-0.5 text-2xs text-muted-foreground',
                    effectiveDiffMode === mode && 'text-foreground',
                  )}
                  onClick={() => {
                    if (controlledDiffMode === undefined) setInternalDiffMode(mode);
                    onDiffModeChange?.(mode);
                  }}
                >
                  {t(`workspace.git.diff.${mode}`)}
                </button>
              ))}
            </div>
          </div>
          <div className="min-h-0 flex-1 overflow-hidden">
            {canRenderMonacoDiff && effectiveSelectedPath ? (
              <Suspense fallback={<div className="flex h-full items-center justify-center text-xs text-muted-foreground">{t('workspace.git.loading')}</div>}>
                <MonacoDiffViewerLazy
                  filePath={effectiveSelectedPath}
                  original={diff?.original}
                  modified={diff?.modified ?? ''}
                  className="min-h-0"
                />
              </Suspense>
            ) : (
              <pre className="h-full min-h-0 overflow-auto p-3 font-mono text-2xs leading-relaxed">
                {diffLoading ? (
                  <span className="text-muted-foreground">{t('workspace.git.loading')}</span>
                ) : diff?.binary ? (
                  <span className="text-muted-foreground">{t('workspace.git.diff.binary')}</span>
                ) : diff?.tooLarge ? (
                  <span className="text-muted-foreground">{t('workspace.git.diff.tooLarge')}</span>
                ) : diff?.patch ? (
                  diff.patch
                ) : (
                  <span className="text-muted-foreground">{t('workspace.git.diff.empty')}</span>
                )}
              </pre>
            )}
          </div>
          <div className="git-diff-actions shrink-0">
            <Button type="button" size="sm" className="h-6 px-2.5 text-2xs" onClick={stageSelected} disabled={!canStage || operationLoading === 'stage'}>
              {operationLoading === 'stage' ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Plus className="mr-1 h-3 w-3" />}
              {t('workspace.git.actions.stage')}
            </Button>
            <Button type="button" variant="ghost" size="sm" className="h-6 border border-border/70 bg-background/60 px-2.5 text-2xs hover:bg-black/5 dark:bg-white/[0.04] dark:hover:bg-white/[0.08]" onClick={unstageSelected} disabled={!canUnstage || operationLoading === 'unstage'}>
              {t('workspace.git.actions.unstage')}
            </Button>
            <Button type="button" variant="ghost" size="sm" className="h-6 px-2 text-2xs text-muted-foreground hover:text-foreground" onClick={() => void copyPatch()} disabled={!canCopyPatch}>
              <ClipboardCopy className="mr-1 h-3 w-3" />
              {t('workspace.git.actions.copyPatch')}
            </Button>
            <Button type="button" variant="ghost" size="sm" className="git-danger h-6 px-2 text-2xs" onClick={() => setRevertPath(effectiveSelectedPath)} disabled={!canRevert || operationLoading === 'revert'}>
              {operationLoading === 'revert' ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <RotateCcw className="mr-1 h-3 w-3" />}
              {t('workspace.git.actions.revert')}
            </Button>
          </div>
        </section>
      </div>

      {/* Collapsible tool drawer — collapsed by default to avoid clutter */}
      <div className="shrink-0 border-t border-border/60 bg-background/40">
        <details className="group/tools" data-testid="workspace-git-tool-drawer">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-1.5 hover:bg-black/[0.025] dark:hover:bg-white/[0.03]">
            <div className="flex min-w-0 items-center gap-1.5">
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform duration-150 group-open/tools:rotate-90" />
              <span className="text-xs font-medium text-foreground">{t('gitSurface.tools')}</span>
            </div>
            <div className="flex shrink-0 items-center gap-1.5 text-2xs text-muted-foreground">
              {worktrees.length > 0 && (
                <span className="inline-flex items-center gap-1 rounded border border-border/60 px-1.5 py-0 font-mono tabular-nums">
                  <FolderGit2 className="h-2.5 w-2.5" aria-hidden="true" />
                  {worktrees.length}
                </span>
              )}
              {stashes.length > 0 && (
                <span className="inline-flex items-center gap-1 rounded border border-border/60 px-1.5 py-0 font-mono tabular-nums">
                  <Archive className="h-2.5 w-2.5" aria-hidden="true" />
                  {stashes.length}
                </span>
              )}
              {githubReady && (
                <span className="inline-flex items-center gap-1 rounded border border-border/60 px-1.5 py-0">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                  GitHub
                </span>
              )}
            </div>
          </summary>
          <div className="border-t border-border/60">
            <div className="git-tool-tabs">
              <div className="git-segments git-segments--compact" data-testid="workspace-git-tool-tabs" role="group" aria-label={t('gitSurface.tools')}>
                {toolTabs.map((tab) => (
                  <button
                    key={tab.id}
                    aria-pressed={activeToolPanel === tab.id}
                    type="button"
                    className={cn(
                      'h-6 shrink-0 rounded px-2.5 text-2xs text-muted-foreground',
                      activeToolPanel === tab.id && 'text-foreground',
                    )}
                    onClick={() => setActiveToolPanel(tab.id)}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="git-tool-body">
          {activeToolPanel === 'worktrees' ? (
            <section className="min-w-0">
              <div className="flex items-center justify-between gap-2">
                <PanelTitle icon={<HardDrive className="h-3.5 w-3.5" />} title={t('workspace.git.worktrees.title')} />
                <Button type="button" variant="ghost" size="sm" className="h-6 px-2 text-2xs text-muted-foreground hover:text-foreground" onClick={pruneWorktrees} disabled={operationLoading === 'prune'}>
                  {t('workspace.git.actions.pruneWorktrees')}
                </Button>
              </div>
              <div className="git-worktree-list">
                {worktrees.length === 0 ? (
                  <p className="px-2.5 py-2 text-2xs text-muted-foreground">{t('workspace.git.worktrees.empty')}</p>
                ) : worktrees.map((worktree) => {
                  const current = pathEquals(worktree.path, currentWorktree?.path);
                  return (
                    <div key={worktree.path} className="git-worktree-row" data-current={current} data-testid="workspace-git-worktree-row">
                      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                        <div className="flex min-w-0 flex-1 items-center gap-1.5">
                          <FolderGit2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                          <span className="truncate font-mono text-xs font-medium text-foreground">{worktree.branch || compactCommit(worktree.head)}</span>
                          {current ? <span className="git-status shrink-0" data-tone="current">{t('workspace.git.worktrees.current')}</span> : null}
                          {worktree.locked ? (
                            <span className="git-status shrink-0" data-tone="warning">
                              {t('workspace.git.worktrees.locked')}
                            </span>
                          ) : null}
                          {worktree.prunable ? <span className="shrink-0 rounded border border-border/70 px-1.5 py-0 text-[10px] text-muted-foreground">{t('workspace.git.worktrees.prunable')}</span> : null}
                        </div>
                        <div className="flex shrink-0 items-center gap-0.5">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-6 px-1.5 text-2xs text-muted-foreground hover:text-foreground"
                            onClick={() => void openWorktree(worktree)}
                          >
                            <FolderOpen className="mr-1 h-3 w-3" />
                            {t('workspace.git.actions.openWorktree')}
                          </Button>
                          {!current ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="h-6 px-1.5 text-2xs text-muted-foreground hover:text-foreground"
                              onClick={() => void switchWorktreeWorkspace(worktree)}
                              disabled={Boolean(operationLoading) || worktree.bare || worktree.prunable}
                            >
                              {operationLoading === `switch:${worktree.path}` ? (
                                <Loader2 className="mr-1 h-3 w-3 animate-spin" />
                              ) : (
                                <PanelRightOpen className="mr-1 h-3 w-3" />
                              )}
                              {t('workspace.git.actions.switchWorktree')}
                            </Button>
                          ) : null}
                          {!current ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              className="git-danger h-6 px-1.5 text-2xs"
                              onClick={() => removeWorktree(worktree)}
                              disabled={Boolean(operationLoading) || worktree.locked || worktree.bare || worktree === worktrees[0]}
                            >
                              <Trash2 className="mr-1 h-3 w-3" />
                              {t('workspace.git.actions.removeWorktree')}
                            </Button>
                          ) : null}
                        </div>
                      </div>
                      <p className="git-path mt-0.5 pl-5 font-mono text-[11px] text-muted-foreground">{worktree.path}</p>
                    </div>
                  );
                })}
              </div>
              <details className="git-worktree-form group/wtform" data-testid="workspace-git-create-worktree">
                <summary>
                  <ChevronRight className="h-3 w-3 text-muted-foreground transition-transform duration-150 group-open/wtform:rotate-90" />
                  <Plus className="h-3.5 w-3.5 text-muted-foreground" />
                  <span className="font-medium">{t('workspace.git.actions.addWorktree')}</span>
                </summary>
                <div className="mt-2 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="git-segments git-segments--compact">
                      {(['new', 'existing'] as const).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          className={cn(
                            'rounded px-2 py-0.5 text-2xs text-muted-foreground',
                            worktreeMode === mode && 'text-foreground',
                          )}
                          aria-pressed={worktreeMode === mode}
                          onClick={() => setWorktreeMode(mode)}
                        >
                          {mode === 'new' ? t('workspace.git.worktrees.newBranch') : t('workspace.git.worktrees.existingBranch')}
                        </button>
                      ))}
                    </div>
                    <Button type="button" size="sm" className="h-7 px-2.5 text-2xs" onClick={addWorktree} disabled={!canAddWorktree}>
                      {operationLoading === 'worktreeAdd' ? <Loader2 className="mr-1.5 h-3 w-3 animate-spin" /> : <GitCompareArrows className="mr-1.5 h-3 w-3" />}
                      {t('workspace.git.actions.addWorktree')}
                    </Button>
                  </div>
                  {worktreeMode === 'existing' ? (
                    <Select value={worktreeBranch} onValueChange={setWorktreeBranch}>
                      <SelectTrigger size="sm" className="git-field h-7 text-xs">
                        <SelectValue placeholder={t('workspace.git.worktrees.selectBranch')} />
                      </SelectTrigger>
                      <SelectContent>
                        {branches.map((branch) => (
                          <SelectItem key={branch.name} value={branch.name}>{branch.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <div className="grid gap-1.5 sm:grid-cols-2">
                      <Input
                        value={worktreeBranch}
                        onChange={(event) => setWorktreeBranch(event.target.value)}
                        placeholder={t('workspace.git.branchWorktree.worktreePlaceholder')}
                        className="git-field h-7 font-mono text-xs"
                      />
                      <Input
                        value={worktreeStartPoint}
                        onChange={(event) => setWorktreeStartPoint(event.target.value)}
                        placeholder={t('workspace.git.worktrees.startPointPlaceholder')}
                        className="git-field h-7 font-mono text-xs"
                      />
                    </div>
                  )}
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded-md border border-border/60 bg-black/[0.02] px-2.5 py-1.5 text-2xs dark:bg-white/[0.03]" data-testid="workspace-git-worktree-target">
                    <span className="shrink-0 text-muted-foreground">{t('workspace.git.worktrees.defaultPath')}</span>
                    <span className="git-path min-w-0 flex-1 font-mono text-foreground">
                      {worktreeTargetPreview || t('workspace.git.worktrees.defaultPathUnavailable')}
                    </span>
                  </div>
                  {worktreeBlockedReason ? (
                    <p className="rounded-md border border-amber-500/20 bg-amber-500/10 px-2.5 py-1.5 text-2xs text-amber-800 dark:text-amber-300">
                      {worktreeBlockedReason}
                    </p>
                  ) : null}
                </div>
              </details>
            </section>
          ) : null}

          {activeToolPanel === 'commit' ? (
            <section className="min-w-0" data-testid="workspace-git-commit-panel">
              <CommitSummary
                staged={status?.stagedCount ?? changes.filter((change) => change.staged).length}
                unstaged={status?.unstagedCount ?? changes.filter((change) => change.unstaged).length}
                untracked={status?.untrackedCount ?? changes.filter((change) => change.untracked).length}
                conflicted={status?.conflictedCount ?? changes.filter((change) => change.conflicted).length}
                additions={totalAdditions}
                deletions={totalDeletions}
                branch={status?.detached ? t('workspace.git.detached') : status?.branch}
                operation={commitOperation}
              >
              <Textarea
                value={commitMessage}
                onChange={(event) => setCommitMessage(event.target.value)}
                placeholder={t('workspace.git.commit.placeholder')}
                className="mt-2 h-16 resize-none bg-surface-input text-xs"
              />
              <Button type="button" size="sm" className="mt-2 h-7 w-full text-xs" onClick={commit} disabled={!commitMessage.trim() || operationLoading === 'commit'}>
                {operationLoading === 'commit' ? <Loader2 className="mr-1.5 h-3 w-3 animate-spin" /> : null}
                {t('workspace.git.actions.commit')}
              </Button>
              </CommitSummary>
            </section>
          ) : null}

          {activeToolPanel === 'branch' ? (
            <section className="min-w-0 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <PanelTitle icon={<GitBranch className="h-3.5 w-3.5" />} title={t('workspace.git.branch.title')} />
                <div className="flex items-center gap-1">
                  <Button type="button" variant="ghost" size="sm" className="h-6 border border-border/60 px-2 text-2xs" onClick={fetchRepository} disabled={operationLoading === 'fetch'}>
                    {operationLoading === 'fetch' ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <RefreshCw className="mr-1 h-3 w-3" />}
                    {t('workspace.git.actions.fetch')}
                  </Button>
                  <Button type="button" variant="ghost" size="sm" className="h-6 border border-border/60 px-2 text-2xs" onClick={pullRepository} disabled={operationLoading === 'pull'}>
                    {operationLoading === 'pull' ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Download className="mr-1 h-3 w-3" />}
                    {t('workspace.git.actions.pull')}
                  </Button>
                  <Button type="button" variant="ghost" size="sm" className="h-6 border border-border/60 px-2 text-2xs" onClick={pushRepository} disabled={operationLoading === 'push'}>
                    {operationLoading === 'push' ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <Upload className="mr-1 h-3 w-3" />}
                    {t('workspace.git.actions.push')}
                  </Button>
                </div>
              </div>
              <div className="space-y-1">
                <p className="text-[11px] font-medium text-muted-foreground">
                  {t('workspace.git.branch.checkoutTitle')}
                </p>
                <div className="flex min-w-0 gap-1.5">
                  <Select value={checkoutBranchName} onValueChange={setCheckoutBranchName}>
                    <SelectTrigger size="sm" aria-label={t('workspace.git.branch.checkoutSelect')} className="git-field h-7 min-w-0 flex-1 text-xs">
                      <SelectValue placeholder={t('workspace.git.branch.checkoutSelect')} />
                    </SelectTrigger>
                    <SelectContent>
                      {branches.map((branch) => (
                        <SelectItem key={branch.name} value={branch.name}>
                          {branch.current ? `${branch.name} (${t('workspace.git.branch.current')})` : branch.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    type="button"
                    size="sm"
                    className="h-7 shrink-0 px-2.5 text-xs"
                    onClick={checkoutSelectedBranch}
                    disabled={!checkoutBranchName.trim() || operationLoading === 'checkoutBranch'}
                  >
                    {operationLoading === 'checkoutBranch' ? <Loader2 className="mr-1.5 h-3 w-3 animate-spin" /> : null}
                    {t('workspace.git.actions.checkoutBranch')}
                  </Button>
                </div>
              </div>
              <div className="space-y-1 border-t border-border/60 pt-2">
                <p className="text-[11px] font-medium text-muted-foreground">
                  {t('workspace.git.branch.createTitle')}
                </p>
                <div className="flex min-w-0 gap-1.5">
                  <Input
                    value={branchName}
                    onChange={(event) => setBranchName(event.target.value)}
                    placeholder={t('workspace.git.branchWorktree.branchPlaceholder')}
                    className="git-field h-7 min-w-0 flex-1 font-mono text-xs"
                  />
                  <Button type="button" variant="outline" size="sm" className="h-7 shrink-0 px-2.5 text-xs" onClick={createBranch} disabled={!branchName.trim() || operationLoading === 'branch'}>
                    {t('workspace.git.actions.createBranch')}
                  </Button>
                </div>
              </div>
            </section>
          ) : null}

          {activeToolPanel === 'integrate' ? (
            <section className="min-w-0 space-y-2" data-testid="workspace-git-integrate-panel">
              <div>
                <PanelTitle icon={<GitMerge className="h-3.5 w-3.5" />} title={t('workspace.git.integrate.title')} />
                <p className="mt-0.5 text-2xs text-muted-foreground">{t('workspace.git.integrate.help')}</p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <Select value={integrationRef} onValueChange={setIntegrationRef}>
                  <SelectTrigger size="sm" aria-label={t('workspace.git.integrate.refLabel')} className="git-field h-7 min-w-[140px] flex-1 text-xs">
                    <SelectValue placeholder={t('workspace.git.integrate.refPlaceholder')} />
                  </SelectTrigger>
                  <SelectContent>
                    {branches.filter((branch) => !branch.current).map((branch) => (
                      <SelectItem key={branch.name} value={branch.name}>{branch.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button type="button" variant="outline" size="sm" className="h-7 px-2.5 text-xs" onClick={mergeBranch} disabled={!integrationRef || operationLoading === 'merge'}>
                  {operationLoading === 'merge' ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <GitMerge className="mr-1 h-3 w-3" />}
                  {t('workspace.git.actions.merge')}
                </Button>
                <Button type="button" variant="outline" size="sm" className="h-7 px-2.5 text-xs" onClick={rebaseBranch} disabled={!integrationRef || operationLoading === 'rebase'}>
                  {operationLoading === 'rebase' ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : <GitCompareArrows className="mr-1 h-3 w-3" />}
                  {t('workspace.git.actions.rebase')}
                </Button>
              </div>
              <div className="border-t border-border/60 pt-2">
                <div className="flex items-center gap-1.5">
                  <Select value={resetMode} onValueChange={(value) => setResetMode(value as typeof resetMode)}>
                    <SelectTrigger size="sm" aria-label={t('workspace.git.integrate.resetMode')} className="git-field h-7 w-28 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="soft">soft</SelectItem>
                      <SelectItem value="mixed">mixed</SelectItem>
                      <SelectItem value="hard">hard</SelectItem>
                    </SelectContent>
                  </Select>
                  <Button type="button" variant="destructive" size="sm" className="h-7 px-3 text-xs" onClick={resetBranch} disabled={operationLoading === 'reset'}>
                    {operationLoading === 'reset' ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null}
                    {t('workspace.git.actions.reset')}
                  </Button>
                  <span className="min-w-0 flex-1 truncate text-2xs text-muted-foreground" title={t('workspace.git.integrate.resetHelp')}>
                    {t('workspace.git.integrate.resetHelp')}
                  </span>
                </div>
              </div>
            </section>
          ) : null}

          {activeToolPanel === 'stash' ? (
            <section className="min-w-0 space-y-2" data-testid="workspace-git-stash-panel">
              <div className="flex items-center justify-between gap-2">
                <PanelTitle icon={<Archive className="h-3.5 w-3.5" />} title={t('workspace.git.stash.title')} />
                <span className="font-mono text-2xs tabular-nums text-muted-foreground">
                  {t('workspace.git.stash.count', { count: stashes.length })}
                </span>
              </div>
              <div className="max-h-24 divide-y divide-border/50 overflow-y-auto rounded-lg border border-border/60 bg-black/[0.015] dark:bg-white/[0.025]">
                {stashes.length === 0 ? (
                  <p className="px-2.5 py-2 text-2xs text-muted-foreground">{t('workspace.git.stash.empty')}</p>
                ) : stashes.map((stash) => (
                  <div key={stash.selector} className="px-2.5 py-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-[140px] flex-1">
                        <p className="truncate text-xs font-medium text-foreground">{stash.message}</p>
                        <p className="truncate font-mono text-2xs text-muted-foreground">
                          {stash.selector}
                          {stash.branch ? ` · ${stash.branch}` : ''}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-6 px-1.5 text-2xs"
                          aria-label={t('workspace.git.stash.applyLabel', { selector: stash.selector })}
                          onClick={() => applyStash(stash)}
                          disabled={operationLoading === `stashApply:${stash.selector}`}
                        >
                          {operationLoading === `stashApply:${stash.selector}` ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null}
                          {t('workspace.git.actions.stashApply')}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-6 px-1.5 text-2xs text-amber-700 hover:text-amber-700 dark:text-amber-400"
                          aria-label={t('workspace.git.stash.popLabel', { selector: stash.selector })}
                          onClick={() => popStash(stash)}
                          disabled={operationLoading === `stashPop:${stash.selector}`}
                        >
                          {operationLoading === `stashPop:${stash.selector}` ? <Loader2 className="mr-1 h-3 w-3 animate-spin" /> : null}
                          {t('workspace.git.actions.stashPop')}
                        </Button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              <Input
                value={stashMessage}
                onChange={(event) => setStashMessage(event.target.value)}
                placeholder={t('workspace.git.stash.messagePlaceholder')}
                className="git-field h-7 text-xs"
              />
              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <label className="inline-flex min-w-0 cursor-pointer items-center gap-2 text-xs text-muted-foreground" title={t('workspace.git.stash.includeUntrackedHelp')}>
                  <Switch
                    checked={stashIncludeUntracked}
                    onCheckedChange={setStashIncludeUntracked}
                    aria-label={t('workspace.git.stash.includeUntrackedLabel')}
                  />
                  <span className="truncate text-foreground">{t('workspace.git.stash.includeUntrackedLabel')}</span>
                </label>
                <Button type="button" size="sm" className="h-7 px-3 text-xs" onClick={stashChanges} disabled={!canStashChanges}>
                  {operationLoading === 'stashPush' ? <Loader2 className="mr-1.5 h-3 w-3 animate-spin" /> : <Archive className="mr-1.5 h-3 w-3" />}
                  {t('workspace.git.actions.stashPush')}
                </Button>
              </div>
            </section>
          ) : null}

          {activeToolPanel === 'github' ? (
            <section className="min-w-0 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <PanelTitle icon={<GitPullRequest className="h-3.5 w-3.5" />} title={t('workspace.git.github.title')} />
                {githubRepo ? (
                  <span className="truncate font-mono text-2xs text-muted-foreground">
                    {githubRepo.owner}/{githubRepo.name}
                  </span>
                ) : null}
              </div>
              {!githubAuth?.authenticated ? (
                <p className="rounded-lg border border-border/60 bg-black/[0.02] px-2.5 py-2 text-2xs text-muted-foreground dark:bg-white/[0.03]">
                  {t('workspace.git.github.notAuthenticated')}
                </p>
              ) : (
                <div className="overflow-hidden rounded-lg border border-border/60 bg-black/[0.015] dark:bg-white/[0.025]">
                  <div className="max-h-24 divide-y divide-border/50 overflow-y-auto">
                    {pullRequests.length === 0 ? (
                      <p className="px-2.5 py-2 text-2xs text-muted-foreground">{t('workspace.git.github.noPrs')}</p>
                    ) : pullRequests.map((pr) => {
                      const normalizedPr = workspaceSessionPullRequestFromSummary(pr);
                      const prState = normalizedPr?.state ?? 'open';
                      const prContent = (
                        <>
                          <GitPullRequest className="mt-0.5 h-3.5 w-3.5 shrink-0 git-pr-glyph" data-pr-state={prState} aria-hidden="true" />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="shrink-0 font-mono text-2xs text-muted-foreground">#{pr.number}</span>
                              <span className="min-w-0 flex-1 truncate text-xs font-medium text-foreground">{pr.title}</span>
                              <span className="git-pr-pill shrink-0" data-pr-state={prState}>
                                {t(`sidebar.pullRequestState.${prState}`, prState)}
                              </span>
                            </div>
                            <p className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                              {t('workspace.git.github.prRefs', {
                                head: pr.headRefName || t('workspace.git.metrics.unknown'),
                                base: pr.baseRefName || t('workspace.git.metrics.unknown'),
                              })}
                            </p>
                          </div>
                          {pr.url ? <ExternalLink className="mt-0.5 h-3 w-3 shrink-0 text-muted-foreground/60" aria-hidden="true" /> : null}
                        </>
                      );
                      return pr.url ? (
                        <a
                          key={pr.number}
                          href={pr.url}
                          target="_blank"
                          rel="noreferrer"
                          className="flex items-start gap-2 px-2.5 py-1.5 transition-colors hover:bg-black/[0.035] dark:hover:bg-white/[0.05]"
                        >
                          {prContent}
                        </a>
                      ) : (
                        <div key={pr.number} className="flex items-start gap-2 px-2.5 py-1.5">
                          {prContent}
                        </div>
                      );
                    })}
                  </div>
                  <details className="group/issues border-t border-border/60" data-testid="workspace-git-issues">
                    <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-2.5 py-1.5 text-xs font-medium text-foreground hover:bg-black/[0.03] dark:hover:bg-white/[0.04]">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <ChevronRight className="h-3 w-3 shrink-0 text-muted-foreground transition-transform duration-150 group-open/issues:rotate-90" aria-hidden="true" />
                        <CircleDot className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                        <span className="truncate">{t('workspace.git.issues.title')}</span>
                      </span>
                      <span className="font-mono text-2xs tabular-nums text-muted-foreground">{issues.length}</span>
                    </summary>
                    <div className="max-h-36 divide-y divide-border/40 overflow-y-auto border-t border-border/50">
                      {issuesLoading ? <p className="px-2.5 py-2 text-2xs text-muted-foreground">{t('workspace.git.issues.loading')}</p> : null}
                      {!issuesLoading && issuesError ? <p className="px-2.5 py-2 text-2xs text-muted-foreground">{t('workspace.git.issues.loadFailed')}</p> : null}
                      {!issuesLoading && !issuesError && issues.length === 0 ? <p className="px-2.5 py-2 text-2xs text-muted-foreground">{t('workspace.git.issues.empty')}</p> : null}
                      {!issuesLoading && !issuesError ? issues.map((issue) => (
                        <a
                          key={issue.number}
                          data-testid="workspace-git-issue"
                          href={issue.url}
                          target="_blank"
                          rel="noreferrer"
                          aria-label={t('workspace.git.issues.openIssue', { number: issue.number, title: issue.title })}
                          className="git-issue-link flex min-w-0 items-center gap-2 px-2.5 py-1.5 text-xs text-foreground hover:bg-black/[0.035] dark:hover:bg-white/[0.05]"
                        >
                          <span className="shrink-0 font-mono text-2xs tabular-nums text-muted-foreground">#{issue.number}</span>
                          <span className="min-w-0 flex-1 truncate">{issue.title}</span>
                          {issue.labels?.slice(0, 2).map((label) => (
                            <span key={label} className="shrink-0 rounded border border-border/70 bg-background/70 px-1.5 py-0 text-[10px] leading-4 text-muted-foreground dark:bg-white/[0.04]">
                              {label}
                            </span>
                          ))}
                          <span className="shrink-0 text-2xs text-muted-foreground">{t(issue.state.toUpperCase() === 'CLOSED' ? 'workspace.git.issues.closed' : 'workspace.git.issues.open')}</span>
                          <ExternalLink className="h-3 w-3 shrink-0 text-muted-foreground/60" aria-hidden="true" />
                        </a>
                      )) : null}
                    </div>
                  </details>
                </div>
              )}

              <div className="space-y-1.5 border-t border-border/60 pt-2">
                <div className="grid grid-cols-[minmax(0,0.85fr)_auto_minmax(0,1.15fr)] items-center gap-1.5">
                  <Input
                    value={prBase}
                    onChange={(event) => setPrBase(event.target.value)}
                    placeholder={t('workspace.git.github.basePlaceholder')}
                    aria-label={t('workspace.git.github.baseLabel')}
                    className="git-field h-7 font-mono text-2xs"
                    disabled={!githubAuth?.authenticated}
                  />
                  <span className="text-2xs text-muted-foreground" aria-hidden="true">←</span>
                  <Input
                    value={prHead}
                    onChange={(event) => setPrHead(event.target.value)}
                    placeholder={t('workspace.git.github.headPlaceholder')}
                    aria-label={t('workspace.git.github.headLabel')}
                    className="git-field h-7 font-mono text-2xs"
                    disabled={!githubAuth?.authenticated}
                  />
                </div>
                <Input
                  value={prTitle}
                  onChange={(event) => setPrTitle(event.target.value)}
                  placeholder={t('workspace.git.github.titlePlaceholder')}
                  className="git-field h-7 text-xs"
                  disabled={!githubAuth?.authenticated}
                />
                <Textarea
                  value={prBody}
                  onChange={(event) => setPrBody(event.target.value)}
                  placeholder={t('workspace.git.github.bodyPlaceholder')}
                  className="git-field min-h-[46px] h-12 resize-none py-1.5 text-xs"
                  disabled={!githubAuth?.authenticated}
                />
                <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                  <label className="inline-flex min-w-0 cursor-pointer items-center gap-2 text-xs text-muted-foreground" title={t('workspace.git.github.draftHelp')}>
                    <Switch
                      checked={prDraft}
                      onCheckedChange={setPrDraft}
                      aria-label={t('workspace.git.github.draftLabel')}
                      disabled={!githubAuth?.authenticated}
                    />
                    <span className="truncate text-foreground">{t('workspace.git.github.draftLabel')}</span>
                  </label>
                  <Button type="button" size="sm" className="h-7 shrink-0 px-3 text-xs" onClick={createPr} disabled={!canCreatePr}>
                    {operationLoading === 'prCreate' ? <Loader2 className="mr-1.5 h-3 w-3 animate-spin" /> : <GitPullRequestCreate className="mr-1.5 h-3 w-3" />}
                    {t('workspace.git.actions.createPr')}
                  </Button>
                </div>
              </div>
            </section>
          ) : null}
            </div>
          </div>
        </details>
      </div>
    </div>
    <ConfirmDialog
      open={Boolean(revertPath)}
      title={t('workspace.git.revertConfirm.title')}
      message={t('workspace.git.revertConfirm.message', { path: revertPath ?? '' })}
      confirmLabel={t('workspace.git.revertConfirm.confirm')}
      cancelLabel={t('workspace.git.revertConfirm.cancel')}
      variant="destructive"
      onConfirm={() => {
        const path = revertPath;
        setRevertPath(null);
        if (path) revertSelected(path);
      }}
      onCancel={() => setRevertPath(null)}
    />
    </>
  );
}

function PanelTitle({ icon, title }: { icon: React.ReactNode; title: string }) {
  return (
    <p className="flex items-center gap-1.5 text-xs font-medium text-foreground">
      <span className="text-muted-foreground">{icon}</span>
      {title}
    </p>
  );
}
