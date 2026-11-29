import fs from 'node:fs/promises';
import path from 'node:path';
import type { SessionReference, SessionReferenceInput } from '../../../shared/types/session-reference.js';
import { isSessionReferenceId, SESSION_KEY_PATTERN } from '../../../shared/types/session-reference.js';
import type { OpenClawConfig } from '../config/types.openclaw.js';
import type { SessionEntry } from '../config/sessions/types.js';
import { loadExistingSqliteSessionStoreReadOnly } from '../config/sessions/store-sqlite.js';
import { resolveStorePath } from '../config/sessions/paths.js';
import { resolveAllAgentSessionStoreTargetsSync } from '../config/sessions/targets.js';
import { resolveStoredSessionKeyForAgentStore } from './session-store-key.js';
import { readSessionArchiveIndex, resolveSessionArchiveIndexPath, resolveArchivedSessionId } from './session-archive-index.js';
import { readRecentSessionMessagesWindowAsync } from './session-utils.fs.js';
import { projectRecentChatDisplayMessages } from './chat-display-projection.js';

type ReferenceTarget = { reference: SessionReference; storePath: string; entry: SessionEntry; transcriptPath?: string };

export function matchesReferenceGeneration(entry: SessionEntry, generation: string): boolean {
  return entry.sessionId === generation || (entry.referenceRestoreLineage?.generation === entry.sessionId
    && entry.referenceRestoreLineage.previousGenerations.includes(generation));
}

/** Resolve active and archived records from the same session owner. Never creates a session. */
export async function resolveSessionReferenceTarget(cfg: OpenClawConfig, input: SessionReferenceInput): Promise<ReferenceTarget | { reference: SessionReference }> {
  const unavailable = (status: SessionReference['status']) => ({ reference: { ...input, status } });
  if (!isSessionReferenceId(input.reference)) return unavailable('missing');
  try {
    const keyed = SESSION_KEY_PATTERN.test(input.reference);
    const agentId = keyed ? input.reference.split(':')[1] : undefined;
    const targets = agentId ? [{ agentId, storePath: resolveStorePath(cfg.session?.store, { agentId }) }]
      : resolveAllAgentSessionStoreTargetsSync(cfg);
    const matches = new Map<string, ReferenceTarget>();
    for (const target of targets) {
      const archives = await readSessionArchiveIndex(resolveSessionArchiveIndexPath(target.storePath));
      const store = loadExistingSqliteSessionStoreReadOnly(target.storePath);
      const add = (key: string, entry: SessionEntry, archive?: typeof archives.entries[number]) => {
        if (!entry?.sessionId || (keyed ? key !== input.reference : !matchesReferenceGeneration(entry, input.reference))) return;
        const stale = input.expectedSessionGeneration && !matchesReferenceGeneration(entry, input.expectedSessionGeneration);
        const reference: SessionReference = { ...input, status: stale ? 'stale' : archive ? 'archived' : 'active',
          sessionKey: key, sessionGeneration: entry.sessionId, agentId: target.agentId,
          title: archive?.label || entry.label || entry.displayName || undefined,
          ...(archive ? { archivedAt: archive.archivedAt, workspaceId: archive.originalWorkspaceId } : {}) };
        // During an archive commit the index can precede removal from the active store.
        matches.set(key, { reference, entry, storePath: target.storePath, transcriptPath: archive?.transcriptPath });
      };
      for (const [key, entry] of Object.entries(store)) add(resolveStoredSessionKeyForAgentStore({ cfg, agentId: target.agentId, sessionKey: key }), entry);
      for (const archive of archives.entries) {
        const snapshot = archive.sessionsJsonSnapshot as Partial<SessionEntry>;
        const sessionId = snapshot.sessionId || resolveArchivedSessionId(archive.transcriptPath);
        if (!sessionId) continue;
        const entry = { ...snapshot, sessionId } as SessionEntry;
        const live = matches.get(archive.sessionKey);
        if (live && live.entry.sessionId !== entry.sessionId) return unavailable('stale');
        add(archive.sessionKey, entry, archive);
      }
    }
    if (matches.size > 1) return unavailable('ambiguous');
    return matches.values().next().value ?? unavailable('missing');
  } catch {
    return unavailable('unavailable');
  }
}

export async function describeSessionReference(cfg: OpenClawConfig, input: SessionReferenceInput): Promise<SessionReference> {
  return (await resolveSessionReferenceTarget(cfg, input)).reference;
}

/** Bounded archive reads use owner-selected paths, checked against the session directory. */
export async function readSessionReferenceMessages(cfg: OpenClawConfig, input: SessionReferenceInput, limit = 20): Promise<{ reference: SessionReference; messages?: unknown[]; truncated?: boolean }> {
  const target = await resolveSessionReferenceTarget(cfg, input);
  const ref = target.reference;
  if (!('entry' in target) || !['active', 'archived'].includes(ref.status)) return { reference: ref };
  try {
    const dir = await fs.realpath(path.dirname(target.storePath));
    const transcript = await fs.realpath(target.transcriptPath || path.resolve(dir, target.entry.sessionFile || `${target.entry.sessionId}.jsonl`));
    const relative = path.relative(dir, transcript);
    if (relative.startsWith('..') || path.isAbsolute(relative)) throw new Error('Transcript outside session owner');
    await fs.access(transcript, fs.constants.R_OK);
    const window = await readRecentSessionMessagesWindowAsync(target.entry.sessionId, target.storePath, transcript,
      { maxMessages: Math.min(200, Math.max(1, limit)), maxBytes: 256 * 1024, maxLines: 5000 });
    const after = await describeSessionReference(cfg, { reference: ref.sessionKey!, expectedSessionGeneration: ref.sessionGeneration });
    if (after.status !== ref.status || after.sessionGeneration !== ref.sessionGeneration) return { reference: { ...ref, status: 'stale' } };
    return { reference: ref, messages: projectRecentChatDisplayMessages(window.messages), truncated: window.truncated };
  } catch {
    return { reference: { ...ref, status: 'unavailable' } };
  }
}
