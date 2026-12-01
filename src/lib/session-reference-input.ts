import { isSessionReferenceId, SESSION_REFERENCE_LIMIT, type SessionReferenceInput } from '@shared/types/session-reference';
import { maskChatSecrets } from './chat-display-text';

export function collectSessionReferences(text: string, sessions: ReadonlyArray<{ key: string; sessionId?: string }> = []): SessionReferenceInput[] {
  const index = new Map<string, { key: string; label: string } | null>();
  const generations = new Map<string, string>();
  for (const session of sessions) {
    for (const id of new Set([session.key, session.sessionId])) {
      if (!id) continue;
      index.set(id, index.has(id) ? null : { key: session.key, label: session.key });
      if (session.sessionId) generations.set(session.key, session.sessionId);
    }
  }
  const found = new Map<string, SessionReferenceInput>();
  let fence: { character: string; length: number } | undefined;
  for (const line of maskChatSecrets(text).split('\n')) {
    const marker = /^\s*(?:>\s*)*(`{3,}|~{3,})(.*)$/.exec(line);
    if (marker) {
      if (!fence) fence = { character: marker[1][0], length: marker[1].length };
      else if (marker[1][0] === fence.character && marker[1].length >= fence.length && !marker[2].trim()) fence = undefined;
      continue;
    }
    if (fence || /^(?: {4}|\t)|^\s*\[[^\]]+\]:/.test(line)) continue;
    const prose = line.replace(/!?\[[^\]]*\](?:\([^\n]*?\)|\[[^\]]*\])/g, ' ')
      .replace(/https?:\/\/[^\s<>]+/g, ' ')
      .replace(/(`+)(.*?)\1/g, (_match, _ticks: string, value: string) => index.get(value) || isSessionReferenceId(value) ? value : ' ');
    for (const token of prose.matchAll(/[\w-]+(?:[.:/@#][\w-]+)*/g)) {
      const id = token[0];
      if (index.has(id) && !index.get(id)) continue;
      const reference = index.get(id)?.key ?? id;
      if (!isSessionReferenceId(reference)) continue;
      found.set(reference, { reference,
        ...(generations.has(reference) ? { expectedSessionGeneration: generations.get(reference)! } : {}) });
      if (found.size === SESSION_REFERENCE_LIMIT) return [...found.values()];
    }
  }
  return [...found.values()];
}
