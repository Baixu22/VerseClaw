import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GitRepositoryStatus } from '@shared/types/git';
import { createEmptySessionActivitySnapshot } from '@shared/types/session-activity';

const hostApiMock = vi.hoisted(() => ({
  git: {
    status: vi.fn(),
    worktrees: vi.fn(),
    prList: vi.fn(),
  },
}));

vi.mock('@/lib/host-api', () => ({ hostApi: hostApiMock }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => {
      if (key === 'sessionActivity.git.pullRequest.label') return `PR #${options?.number}`;
      const labels: Record<string, string> = {
        'sessionActivity.git.pullRequest.merged': 'Merged',
        'sessionActivity.git.pullRequest.openAction': 'Open pull request',
        'sessionActivity.sections.git': 'Workspace Git',
      };
      return labels[key] ?? key;
    },
  }),
}));

import { SessionActivityPanel } from '@/pages/Chat/SessionActivityPanel';

describe('SessionActivityPanel pull request lifecycle', () => {
  beforeEach(() => {
    hostApiMock.git.status.mockReset().mockResolvedValue({
      success: true,
      status: { isRepository: true, repoRoot: 'C:/repo', workspaceRoot: 'C:/repo', branch: 'codex/feature', detached: false },
    });
    hostApiMock.git.worktrees.mockReset().mockResolvedValue({ success: true, worktrees: [] });
    hostApiMock.git.prList.mockReset().mockResolvedValue({
      success: true,
      pullRequests: [{
        number: 42,
        title: 'Ship feature',
        state: 'MERGED',
        headRefName: 'codex/feature',
        url: 'https://github.com/example/repo/pull/42',
        updatedAt: '2026-12-02T10:00:00Z',
      }],
    });
  });

  it('reads merged pull requests, labels them, and reports the observed session state', async () => {
    const snapshot = createEmptySessionActivitySnapshot('agent:main:feature');
    snapshot.git = {
      isRepository: true,
      repoRoot: 'C:/repo',
      workspaceRoot: 'C:/repo',
      branch: 'codex/feature',
      detached: false,
      clean: true,
      hasConflicts: false,
      ahead: 0,
      behind: 0,
      changes: [],
      stagedCount: 0,
      unstagedCount: 0,
      untrackedCount: 0,
      conflictedCount: 0,
    } as GitRepositoryStatus;
    render(<SessionActivityPanel snapshot={snapshot} />);

    const pullRequest = await screen.findByTestId('session-activity-pull-request');
    expect(pullRequest).toHaveAttribute('data-state', 'merged');
    expect(pullRequest).toHaveTextContent('Merged');
    expect(hostApiMock.git.prList).toHaveBeenCalledWith({ state: 'all', limit: 100 });
  });
});
