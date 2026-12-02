import type { StorageWorktree } from './types/session-storage';

export type WorktreeCleanupObservationState = Record<string, {
  sinceAt: number;
  branch?: string;
  head?: string;
}>;

export type WorktreeCleanupObservation = {
  identity: string;
  branch?: string;
  head?: string;
  bare?: boolean;
  protection: StorageWorktree['protection'];
};

/** Count only continuous time in the clean, unbound, removable state. */
export function observeWorktreeCleanupEligibility(
  rows: readonly WorktreeCleanupObservation[],
  previous: WorktreeCleanupObservationState,
  enabled: boolean,
  observedAt: number,
): { state: WorktreeCleanupObservationState; eligibleSinceByIdentity: Record<string, number> } {
  const state: WorktreeCleanupObservationState = {};
  const eligibleSinceByIdentity: Record<string, number> = {};
  if (!enabled) return { state, eligibleSinceByIdentity };

  for (const row of rows) {
    if (!row.identity || row.bare || row.protection !== null) continue;
    const prior = previous[row.identity];
    const sinceAt = prior !== undefined && prior.branch === row.branch && prior.head === row.head
      && Number.isFinite(prior.sinceAt) && prior.sinceAt >= 0 && prior.sinceAt <= observedAt
      ? prior.sinceAt
      : observedAt;
    state[row.identity] = { sinceAt, branch: row.branch, head: row.head };
    eligibleSinceByIdentity[row.identity] = sinceAt;
  }
  return { state, eligibleSinceByIdentity };
}

export function isWorktreeCleanupDue(sinceAt: number | undefined, days: number, now: number): boolean {
  return typeof sinceAt === 'number' && Number.isFinite(sinceAt) && Number.isInteger(days)
    && days > 0 && now >= sinceAt + days * 24 * 60 * 60 * 1000;
}
