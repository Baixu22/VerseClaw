import {
  acquireWorkspaceResourceLease,
  isLeasePathCovered,
  normalizeWorkspaceLeaseKey,
  resetResourceLeasesForTest,
  runWithHeldFileMutationKeys,
  type ResourceLease,
} from "./resource-leases.js";

export function normalizePatchLockPath(filePath: string): string {
  return normalizeWorkspaceLeaseKey(filePath);
}

export type PatchBatchLockOptions = {
  signal?: AbortSignal;
  timeoutMs?: number;
};

function minimalSortedPatchLockKeys(resolvedPaths: readonly string[]): string[] {
  const uniqueSorted = [...new Set(resolvedPaths.map(normalizePatchLockPath))].sort();
  const minimal: string[] = [];
  for (const key of uniqueSorted) {
    if (minimal.some((ancestor) => isLeasePathCovered(key, ancestor))) {
      continue;
    }
    minimal.push(key);
  }
  return minimal;
}

/** Acquire overlapping file leases in stable order from the unified fileMutation kernel. */
export async function acquirePatchBatchLocks(
  resolvedPaths: readonly string[],
  options: PatchBatchLockOptions = {},
): Promise<() => void> {
  const keys = minimalSortedPatchLockKeys(resolvedPaths);
  const held: ResourceLease[] = [];

  try {
    for (const key of keys) {
      const lease = await acquireWorkspaceResourceLease("fileMutation", key, {
        timeoutMs: options.timeoutMs ?? 0,
        signal: options.signal,
      });
      held.push(lease);
    }
  } catch (error) {
    for (const lease of held.toReversed()) {
      lease.release();
    }
    throw error;
  }

  return () => {
    for (const lease of held.toReversed()) {
      lease.release();
    }
  };
}

/** Acquire unified fileMutation batch leases and mark them held for reentrant inner writers. */
export async function withPatchBatchLocks<T>(
  resolvedPaths: readonly string[],
  fn: () => Promise<T>,
  options: PatchBatchLockOptions = {},
): Promise<T> {
  const keys = minimalSortedPatchLockKeys(resolvedPaths);
  const release = await acquirePatchBatchLocks(keys, options);
  try {
    return await runWithHeldFileMutationKeys(keys, fn);
  } finally {
    release();
  }
}

export function __resetBatchLocks(): void {
  resetResourceLeasesForTest();
}
