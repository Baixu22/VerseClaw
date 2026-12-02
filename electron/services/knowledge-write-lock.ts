let writerQueue: Promise<unknown> = Promise.resolve();

export function withKnowledgeWriteLock<T>(operation: () => Promise<T>): Promise<T> {
  const next = writerQueue.then(operation, operation);
  writerQueue = next.catch(() => undefined);
  return next;
}

export function __resetKnowledgeWriteLockForTests(): void {
  writerQueue = Promise.resolve();
}
