import { describe, expect, it } from 'vitest';
import { isWorktreeCleanupDue, observeWorktreeCleanupEligibility } from '@shared/session-storage-cleanup';

describe('worktree cleanup eligibility', () => {
  const clean = { identity: 'tree-1', branch: 'codex/feature', head: 'abc123', protection: null as const };

  it('starts aging only for an observed clean, unbound, unprotected checkout', () => {
    const result = observeWorktreeCleanupEligibility([
      clean,
      { ...clean, identity: 'active', protection: 'active' },
      { ...clean, identity: 'dirty', protection: 'dirty' },
      { ...clean, identity: 'bare', bare: true },
      { ...clean, identity: '' },
      { identity: 'no-ref-metadata', protection: null },
    ], {}, true, 10_000);

    expect(result.eligibleSinceByIdentity).toEqual({ 'tree-1': 10_000, 'no-ref-metadata': 10_000 });
    expect(Object.keys(result.state)).toEqual(['tree-1', 'no-ref-metadata']);
  });

  it('preserves the observed age and resets it after protection or a branch revision', () => {
    const first = observeWorktreeCleanupEligibility([clean], {}, true, 10_000);
    const later = observeWorktreeCleanupEligibility([clean], first.state, true, 20_000);
    expect(later.eligibleSinceByIdentity['tree-1']).toBe(10_000);

    const protectedTree = observeWorktreeCleanupEligibility([{ ...clean, protection: 'sessions' }], later.state, true, 30_000);
    expect(protectedTree.state).toEqual({});
    const eligibleAgain = observeWorktreeCleanupEligibility([clean], protectedTree.state, true, 40_000);
    expect(eligibleAgain.eligibleSinceByIdentity['tree-1']).toBe(40_000);

    const changedHead = observeWorktreeCleanupEligibility([{ ...clean, head: 'def456' }], later.state, true, 50_000);
    expect(changedHead.eligibleSinceByIdentity['tree-1']).toBe(50_000);
  });

  it('reaches the selected retention boundary exactly and stays disabled at zero days', () => {
    const sinceAt = 1_000;
    const afterSevenDays = sinceAt + 7 * 24 * 60 * 60 * 1000;
    expect(isWorktreeCleanupDue(sinceAt, 7, afterSevenDays - 1)).toBe(false);
    expect(isWorktreeCleanupDue(sinceAt, 7, afterSevenDays)).toBe(true);
    expect(isWorktreeCleanupDue(sinceAt, 0, afterSevenDays)).toBe(false);
  });
});
