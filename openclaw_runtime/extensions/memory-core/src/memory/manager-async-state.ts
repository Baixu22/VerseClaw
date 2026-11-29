// Memory Core plugin module implements manager async state behavior.
export async function waitForMemoryOperation<T>(
  operation: Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  if (!signal) return operation;
  let onAbort: (() => void) | undefined;
  const cancelled = new Promise<never>((_, reject) => {
    onAbort = () => reject(signal.reason);
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
  });
  try {
    const result = await Promise.race([operation, cancelled]);
    signal.throwIfAborted();
    return result;
  } finally {
    if (onAbort) signal.removeEventListener("abort", onAbort);
  }
}

export function startAsyncSearchSync(params: {
  enabled: boolean;
  dirty: boolean;
  sessionsDirty: boolean;
  sync: (params: { reason: string }) => Promise<void>;
  onError: (err: unknown) => void;
}): void {
  if (!params.enabled || (!params.dirty && !params.sessionsDirty)) {
    return;
  }
  void params.sync({ reason: "search" }).catch((err: unknown) => {
    params.onError(err);
  });
}

export async function awaitPendingManagerWork(params: {
  pendingSync?: Promise<void> | null;
  pendingProviderInit?: Promise<void> | null;
}): Promise<void> {
  if (params.pendingSync) {
    try {
      await params.pendingSync;
    } catch { /* ignore */ }
  }
  if (params.pendingProviderInit) {
    try {
      await params.pendingProviderInit;
    } catch { /* ignore */ }
  }
}
