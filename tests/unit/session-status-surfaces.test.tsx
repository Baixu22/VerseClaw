import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { RunProcessSurface } from '@/components/tool-ui/run-surfaces';
import { SessionActivityPanel } from '@/pages/Chat/SessionActivityPanel';
import { SessionStatusSurfaces } from '@/pages/Chat/SessionStatusSurfaces';
import { resolveSessionStatusPresentation } from '@/pages/Chat/session-status-presentation';
import { createEmptySessionActivitySnapshot, type SessionActivitySnapshot } from '@shared/types/session-activity';

vi.mock('@/lib/host-api', () => ({
  hostApi: {
    git: {
      worktrees: vi.fn().mockResolvedValue({ success: true, worktrees: [] }),
      status: vi.fn().mockResolvedValue({ success: false }),
      prList: vi.fn().mockResolvedValue({ success: true, pullRequests: [] }),
      openPr: vi.fn().mockResolvedValue({ success: true }),
    },
  },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) => {
      if (opts && typeof opts.percent === 'number') return `${key}:${opts.percent}%`;
      if (opts && typeof opts.count === 'number') return `${key}:${opts.count}`;
      return key;
    },
  }),
}));

vi.mock('@/components/agents/AgentAvatar', () => ({
  AgentAvatar: () => <span data-testid="mock-agent-avatar" />,
}));

function makeSnapshot(patch: Partial<SessionActivitySnapshot> = {}): SessionActivitySnapshot {
  const base = createEmptySessionActivitySnapshot('agent:main:test', 1_760_000_000_000);
  base.availability = {
    git: true,
    tasks: true,
    subagents: true,
    terminals: true,
    continuity: true,
  };
  base.backgroundRead = { state: 'known', readAt: 1_760_000_000_000, failedAt: null };
  return { ...base, ...patch };
}

const DIRTY_GIT = {
  isRepository: true,
  workspaceRoot: 'D:/ClawX',
  repoRoot: 'D:/ClawX',
  branch: 'feat/matte-planes',
  detached: false,
  ahead: 0,
  behind: 0,
  clean: false,
  hasConflicts: false,
  stagedCount: 1,
  unstagedCount: 1,
  untrackedCount: 0,
  conflictedCount: 0,
  changes: [
    {
      path: 'src/pages/Chat/SessionActivityPanel.tsx',
      absolutePath: 'D:/ClawX/src/pages/Chat/SessionActivityPanel.tsx',
      status: 'M',
      staged: true,
      unstaged: false,
      untracked: false,
      conflicted: false,
      bucket: 'staged' as const,
      additions: 42,
      deletions: 11,
    },
  ],
};

const RUNNING_PROCESS: RunProcessSurface = {
  type: 'process',
  id: 'proc-live',
  command: 'pnpm test --watch',
  cwd: 'D:/ClawX',
  output: 'PASS unit suite 1\nWatching for file changes...\n',
  status: 'running',
  startedAt: 1_760_000_000_000,
  truncated: false,
};

describe('resolveSessionStatusPresentation', () => {
  it('yields completely when inspector or workspace panel is open, unavailable, or set to never', () => {
    const snapshot = makeSnapshot({
      git: DIRTY_GIT,
      session: { ...makeSnapshot().session, error: 'Gateway timeout' },
      subagents: [{ id: 'sa-1', status: 'started', updatedAt: 1, source: 'event' }],
    });

    for (const override of [
      { available: false },
      { inspectorOpen: true },
      { workspacePanelOpen: true },
      { autoExpand: 'never' as const },
    ]) {
      const result = resolveSessionStatusPresentation({
        available: true,
        inspectorOpen: false,
        workspacePanelOpen: false,
        autoExpand: 'active',
        snapshot,
        ...override,
      });
      expect(result.surface).toBe('none');
      expect(result.incident).toBeNull();
    }
  });

  it('selects the closed-state toolbar pill for session facts and tracks active worker/process counts', () => {
    const quiet = resolveSessionStatusPresentation({
      available: true,
      inspectorOpen: false,
      workspacePanelOpen: false,
      autoExpand: 'active',
      snapshot: makeSnapshot({ git: DIRTY_GIT }),
      context: { usedTokens: 48_000, maxTokens: 200_000, utilisation: 0.24 },
    });
    expect(quiet.surface).toBe('pill');
    expect(quiet.incident).toBeNull();
    expect(quiet.activeTotal).toBe(0);

    const burst = resolveSessionStatusPresentation({
      available: true,
      inspectorOpen: false,
      workspacePanelOpen: false,
      autoExpand: 'active',
      snapshot: makeSnapshot({
        git: DIRTY_GIT,
        subagents: [{ id: 'sa-1', role: 'reviewer', status: 'started', updatedAt: 1, source: 'event' }],
      }),
      processes: [RUNNING_PROCESS],
    });
    expect(burst.surface).toBe('pill');
    expect(burst.activeSubagentCount).toBe(1);
    expect(burst.activeProcessCount).toBe(1);
    expect(burst.activeTotal).toBe(2);
  });

  it('keeps attention mode quiet for routine activity while surfacing actionable incidents', () => {
    const routine = resolveSessionStatusPresentation({
      available: true,
      inspectorOpen: false,
      workspacePanelOpen: false,
      autoExpand: 'attention',
      snapshot: makeSnapshot({
        git: DIRTY_GIT,
        subagents: [{ id: 'sa-1', status: 'started', updatedAt: 1, source: 'event' }],
      }),
    });
    expect(routine.surface).toBe('none');
    expect(routine.incident).toBeNull();

    const pressured = resolveSessionStatusPresentation({
      available: true,
      inspectorOpen: false,
      workspacePanelOpen: false,
      autoExpand: 'attention',
      snapshot: makeSnapshot({ git: DIRTY_GIT }),
      context: { usedTokens: 182_000, maxTokens: 200_000, utilisation: 0.91 },
      canPrepareHandoff: true,
    });
    expect(pressured.surface).toBe('none');
    expect(pressured.incident).toMatchObject({
      kind: 'context-pressure',
      action: 'handoff',
      contextPercent: 91,
    });
  });
});

describe('SessionStatusSurfaces closed-state affordances', () => {
  it('renders the toolbar stepped ambient pill with bounded metrics (running + git delta during bursts, git delta + context % when idle)', () => {
    const onOpenInspector = vi.fn();
    const view = render(
      <SessionStatusSurfaces
        slot="toolbar"
        sessionKey="agent:main:test"
        available
        inspectorOpen={false}
        workspacePanelOpen={false}
        autoExpand="active"
        snapshot={makeSnapshot({
          git: DIRTY_GIT,
          subagents: [{ id: 'sa-1', role: 'reviewer', status: 'started', updatedAt: 1, source: 'event' }],
        })}
        processes={[RUNNING_PROCESS]}
        context={{ usedTokens: 76_000, maxTokens: 200_000, utilisation: 0.38 }}
        onOpenInspector={onOpenInspector}
      />,
    );

    const pill = screen.getByTestId('chat-session-status-pill');
    expect(pill).toHaveTextContent('feat/matte-planes');
    expect(pill).toHaveTextContent('sessionActivity.runningCount:2');
    expect(pill).toHaveTextContent('+42');
    expect(pill).toHaveTextContent('−11');

    fireEvent.click(pill);
    expect(onOpenInspector).toHaveBeenCalledTimes(1);

    view.rerender(
      <SessionStatusSurfaces
        slot="toolbar"
        sessionKey="agent:main:test"
        available
        inspectorOpen={false}
        workspacePanelOpen={false}
        autoExpand="active"
        snapshot={makeSnapshot({ git: DIRTY_GIT })}
        context={{ usedTokens: 76_000, maxTokens: 200_000, utilisation: 0.38 }}
        onOpenInspector={onOpenInspector}
      />,
    );
    expect(screen.getByTestId('chat-session-status-pill')).toHaveTextContent('38%');
  });

  it('renders the 3-plane diagnostic incident card when closed and supports dismiss + distinct-incident re-trigger', () => {
    const onOpenEnvironment = vi.fn();
    const onPrepareHandoff = vi.fn();
    const conflictedGit = { ...DIRTY_GIT, hasConflicts: true, conflictedCount: 2 };

    const view = render(
      <SessionStatusSurfaces
        sessionKey="agent:main:test"
        available
        inspectorOpen={false}
        workspacePanelOpen={false}
        autoExpand="active"
        snapshot={makeSnapshot({ git: conflictedGit })}
        onOpenInspector={vi.fn()}
        onOpenEnvironment={onOpenEnvironment}
        onPrepareHandoff={onPrepareHandoff}
      />,
    );

    const incident = screen.getByTestId('chat-session-status-incident');
    expect(incident).toHaveTextContent('sessionActivity.progressive.incident.titles.git-conflict');
    expect(incident).toHaveTextContent('feat/matte-planes · sessionActivity.progressive.incident.badges.conflicts:2');
    expect(incident).toHaveTextContent('sessionActivity.progressive.incident.gitConflict:2');

    fireEvent.click(screen.getByTestId('chat-session-status-incident-action'));
    expect(onOpenEnvironment).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('chat-session-status-incident-dismiss'));
    expect(screen.queryByTestId('chat-session-status-incident')).toBeNull();
    // Ambient pill remains calmly available after dismissing the incident card.
    expect(screen.getByTestId('chat-session-status-pill')).toBeInTheDocument();

    // A distinct incident (blocked continuity) re-surfaces immediately.
    view.rerender(
      <SessionStatusSurfaces
        sessionKey="agent:main:test"
        available
        inspectorOpen={false}
        workspacePanelOpen={false}
        autoExpand="active"
        snapshot={makeSnapshot({
          git: DIRTY_GIT,
          continuity: { queueCount: 0, contextPressure: 'high', checkpoint: true, blockedReason: 'Context budget exhausted' },
        })}
        onOpenInspector={vi.fn()}
        onOpenEnvironment={onOpenEnvironment}
        onPrepareHandoff={onPrepareHandoff}
      />,
    );

    expect(screen.getByTestId('chat-session-status-incident')).toHaveTextContent('Context budget exhausted');
    fireEvent.click(screen.getByTestId('chat-session-status-incident-action'));
    expect(onPrepareHandoff).toHaveBeenCalledTimes(1);
  });
});

describe('SessionActivityPanel dual cabins in compact inspector mode', () => {
  it('separates live posture from governance/lineage in compact mode while keeping full view unsplit', () => {
    const snapshot = makeSnapshot({
      git: DIRTY_GIT,
      subagents: [{ id: 'sa-1', role: 'explorer', status: 'started', updatedAt: 1, source: 'event' }],
      goals: [{ id: 'goal-1', kind: 'mission', label: 'Verify matte hierarchy', status: 'running', updatedAt: 1 }],
      lineage: [{ id: 'lin-1', kind: 'parent', sessionKey: 'agent:main:parent', status: 'completed', updatedAt: 1 }],
    });

    render(<SessionActivityPanel snapshot={snapshot} compact />);

    expect(screen.getByTestId('session-activity-cabins')).toBeInTheDocument();
    expect(screen.getByTestId('session-activity-cabin-live')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('session-activity-environment')).toBeInTheDocument();
    expect(screen.queryByTestId('session-activity-goals')).toBeNull();

    fireEvent.click(screen.getByTestId('session-activity-cabin-governance'));
    expect(screen.getByTestId('session-activity-cabin-governance')).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('session-activity-goals')).toBeInTheDocument();
    expect(screen.getByTestId('session-activity-lineage')).toBeInTheDocument();
    expect(screen.queryByTestId('session-activity-environment')).toBeNull();
  });

  it('reuses the sidebar OrbStatus states and sessionStatus.* labels for sub-agent rows instead of bespoke text', () => {
    const snapshot = makeSnapshot({
      subagents: [
        { id: 'sa-run', role: 'reviewer', status: 'started', updatedAt: 5, source: 'event' },
        { id: 'sa-done', role: 'explorer', status: 'completed', updatedAt: 4, source: 'event' },
        { id: 'sa-err', role: 'builder', status: 'error', updatedAt: 3, source: 'event' },
      ],
    });

    render(<SessionActivityPanel snapshot={snapshot} compact />);

    const runSlot = screen.getByTestId('session-activity-subagent-sa-run-status');
    const doneSlot = screen.getByTestId('session-activity-subagent-sa-done-status');
    const errSlot = screen.getByTestId('session-activity-subagent-sa-err-status');

    expect(runSlot).toHaveAttribute('data-state', 'running');
    expect(runSlot.querySelector('[data-state="streaming"]')).not.toBeNull();

    expect(doneSlot).toHaveAttribute('data-state', 'completed');
    expect(doneSlot.querySelector('[role="img"][data-state="success"]')).toHaveAttribute(
      'aria-label',
      'sessionStatus.completed',
    );
    expect(doneSlot).not.toHaveTextContent('sessionActivity.subagentStatus.completed');

    expect(errSlot).toHaveAttribute('data-state', 'error');
    expect(errSlot.querySelector('[role="img"][data-state="error"]')).toHaveAttribute(
      'aria-label',
      'sessionStatus.error',
    );
  });
});
