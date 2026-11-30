/**
 * Session-scoped last-read content hashes (C2-2 stale write guard).
 * Only files read in this session participate in stale blocking.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { resolveToCwd } from "./sessions/tools/path-utils.js";

/** sessionId -> relPath -> content hash */
const registry = new Map<string, Map<string, string>>();
const MAX_SESSIONS = 128;
const MAX_ENTRIES_PER_SESSION = 512;

export function hashFileContent(content: string | Buffer): string {
  return createHash("sha256").update(content).digest("hex");
}

export function hashFileOnDisk(absolutePath: string): string | undefined {
  try {
    return hashFileContent(readFileSync(absolutePath));
  } catch {
    return undefined;
  }
}

export function recordSessionReadHash(
  sessionId: string | undefined,
  relPath: string,
  contentHash: string,
): void {
  const sid = sessionId?.trim();
  if (!sid || !relPath || !contentHash) {
    return;
  }
  let map = registry.get(sid);
  if (!map) {
    map = new Map();
    registry.set(sid, map);
    while (registry.size > MAX_SESSIONS) {
      const oldestSession = registry.keys().next().value;
      if (oldestSession === undefined) break;
      registry.delete(oldestSession);
    }
  } else {
    // Refresh LRU position for active session.
    registry.delete(sid);
    registry.set(sid, map);
  }
  const key = normalizeRel(relPath);
  map.delete(key);
  map.set(key, contentHash);
  while (map.size > MAX_ENTRIES_PER_SESSION) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}

export function getSessionReadHash(
  sessionId: string | undefined,
  relPath: string,
): string | undefined {
  const sid = sessionId?.trim();
  if (!sid) {
    return undefined;
  }
  const map = registry.get(sid);
  if (!map) {
    return undefined;
  }
  return map.get(normalizeRel(relPath));
}

export function deleteSessionReadHash(
  sessionId: string | undefined,
  relPath: string,
): void {
  const sid = sessionId?.trim();
  if (!sid || !relPath) {
    return;
  }
  const map = registry.get(sid);
  if (!map) {
    return;
  }
  map.delete(normalizeRel(relPath));
  if (map.size === 0) {
    registry.delete(sid);
  }
}

export function clearSessionReadHashes(sessionId?: string): void {
  if (sessionId?.trim()) {
    registry.delete(sessionId.trim());
    return;
  }
  registry.clear();
}

export function __resetSessionReadHashes(): void {
  registry.clear();
}

function normalizeRel(relPath: string): string {
  const normalized = relPath.replace(/\\/g, "/").replace(/^\.\//, "");
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

/** Resolve the same input target as the native read/write tools for hashing. */
export function resolveWorkspaceFile(workspaceRoot: string, relOrAbs: string): string {
  return path.normalize(resolveToCwd(relOrAbs, workspaceRoot));
}
