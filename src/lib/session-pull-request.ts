import type { GithubPrSummary } from '@shared/types/git';
import type { WorkspaceSessionPullRequest, WorkspaceSessionPullRequestState } from '@shared/types/workspace';

export function workspaceSessionPullRequestFromSummary(
  pullRequest: GithubPrSummary,
  fallbackBranch?: string,
): WorkspaceSessionPullRequest | null {
  if (!Number.isInteger(pullRequest.number) || pullRequest.number <= 0) return null;
  const state = pullRequest.state.trim().toLowerCase();
  const normalizedState: WorkspaceSessionPullRequestState = state === 'merged'
    ? 'merged'
    : state === 'closed'
      ? 'closed'
      : state === 'open'
        ? (pullRequest.isDraft ? 'draft' : 'open')
        : 'unknown';
  const headRefName = pullRequest.headRefName?.trim() || fallbackBranch?.trim() || '';
  return {
    number: pullRequest.number,
    title: pullRequest.title,
    ...(pullRequest.url ? { url: pullRequest.url } : {}),
    headRefName,
    state: normalizedState,
    ...(pullRequest.updatedAt ? { updatedAt: pullRequest.updatedAt } : {}),
  };
}

export function upsertWorkspaceSessionPullRequest(
  current: WorkspaceSessionPullRequest[] | undefined,
  next: WorkspaceSessionPullRequest,
): WorkspaceSessionPullRequest[] {
  const previous = current?.find((entry) => entry.number === next.number);
  if (previous
    && previous.title === next.title
    && previous.url === next.url
    && previous.headRefName === next.headRefName
    && previous.state === next.state
    && previous.updatedAt === next.updatedAt) return current ?? [];
  const previousUpdatedAt = previous?.updatedAt ? Date.parse(previous.updatedAt) : Number.NaN;
  const nextUpdatedAt = next.updatedAt ? Date.parse(next.updatedAt) : Number.NaN;
  if (previous && Number.isFinite(previousUpdatedAt) && Number.isFinite(nextUpdatedAt) && previousUpdatedAt > nextUpdatedAt) {
    return current ?? [];
  }
  return [...(current ?? []).filter((entry) => entry.number !== next.number), next]
    .sort((left, right) => {
      const leftUpdatedAt = left.updatedAt ? Date.parse(left.updatedAt) : 0;
      const rightUpdatedAt = right.updatedAt ? Date.parse(right.updatedAt) : 0;
      return (Number.isFinite(rightUpdatedAt) ? rightUpdatedAt : 0)
        - (Number.isFinite(leftUpdatedAt) ? leftUpdatedAt : 0)
        || right.number - left.number;
    });
}
