// Test routing roots for active-memory extension tests.
export const activeMemoryExtensionTestRoots = ["extensions/active-memory", "extensions/memory-wiki"];

export function isActiveMemoryExtensionRoot(root) {
  return activeMemoryExtensionTestRoots.includes(root);
}
