import { describe, expect, it } from 'vitest';
import { upsertWorkspaceSessionPullRequest, workspaceSessionPullRequestFromSummary } from '@/lib/session-pull-request';

describe('session pull request history', () => {
  it.each([
    ['OPEN', false, 'open'],
    ['OPEN', true, 'draft'],
    ['CLOSED', false, 'closed'],
    ['MERGED', false, 'merged'],
    ['UNKNOWN', false, 'unknown'],
  ] as const)('maps %s draft=%s to %s', (state, isDraft, expected) => {
    expect(workspaceSessionPullRequestFromSummary({
      number: 42,
      title: 'Ship Git status',
      state,
      isDraft,
      headRefName: 'codex/git-status',
    })?.state).toBe(expected);
  });

  it('keeps the newest observed state and orders each conversation history by update time', () => {
    const open = workspaceSessionPullRequestFromSummary({
      number: 12,
      title: 'Earlier PR',
      state: 'OPEN',
      headRefName: 'codex/older',
      updatedAt: '2026-12-01T10:00:00Z',
    })!;
    const merged = workspaceSessionPullRequestFromSummary({
      number: 12,
      title: 'Earlier PR',
      state: 'MERGED',
      headRefName: 'codex/older',
      updatedAt: '2026-12-02T10:00:00Z',
    })!;
    const newer = workspaceSessionPullRequestFromSummary({
      number: 19,
      title: 'Latest PR',
      state: 'OPEN',
      headRefName: 'codex/latest',
      updatedAt: '2026-12-02T11:00:00Z',
    })!;

    const history = upsertWorkspaceSessionPullRequest([open], merged);
    expect(upsertWorkspaceSessionPullRequest(history, merged)).toBe(history);
    expect(upsertWorkspaceSessionPullRequest(history, open)).toEqual(history);
    expect(upsertWorkspaceSessionPullRequest(history, newer).map((entry) => entry.number)).toEqual([19, 12]);
  });
});
