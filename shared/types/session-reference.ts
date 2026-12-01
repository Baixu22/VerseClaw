/** Session-owner references. Display titles never participate in identity resolution. */
export type SessionReferenceInput = {
  reference: string;
  expectedSessionGeneration?: string;
};

export type SessionReferenceState = 'active' | 'archived' | 'missing' | 'unavailable' | 'stale' | 'ambiguous' | 'forbidden';

export type SessionReference = SessionReferenceInput & {
  status: SessionReferenceState;
  sessionKey?: string;
  sessionGeneration?: string;
  agentId?: string;
  title?: string;
  workspaceId?: string | null;
  archivedAt?: number;
};

export type SessionReferenceReceipt = SessionReference & {
  readStatus: 'read' | 'unavailable' | 'forbidden';
  messageCount?: number;
  truncated?: boolean;
  readAt?: number;
};

export const SESSION_REFERENCE_LIMIT = 8;
export const SESSION_KEY_PATTERN = /^agent:[a-zA-Z0-9_-]+:[a-zA-Z0-9_.:@/-]+$/;
export const SESSION_UUID_PATTERN = /^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i;

export function isSessionReferenceId(value: string): boolean {
  return value.length <= 512 && (SESSION_KEY_PATTERN.test(value) || SESSION_UUID_PATTERN.test(value));
}

export function sessionReferenceCacheKey(input: SessionReferenceInput): string {
  return JSON.stringify([input.reference, input.expectedSessionGeneration ?? null]);
}

export function normalizeSessionReferenceInputs(value: unknown): SessionReferenceInput[] {
  if (!Array.isArray(value)) return [];
  const entries = new Map<string, SessionReferenceInput>();
  for (const item of value.slice(0, SESSION_REFERENCE_LIMIT)) {
    if (!item || typeof item !== 'object') continue;
    const candidate = item as Record<string, unknown>;
    if (typeof candidate.reference !== 'string' || !isSessionReferenceId(candidate.reference)) continue;
    if (candidate.expectedSessionGeneration !== undefined && (typeof candidate.expectedSessionGeneration !== 'string'
      || !candidate.expectedSessionGeneration.trim() || candidate.expectedSessionGeneration.length > 512)) continue;
    const input = { reference: candidate.reference,
      ...(typeof candidate.expectedSessionGeneration === 'string' ? { expectedSessionGeneration: candidate.expectedSessionGeneration } : {}) };
    entries.set(sessionReferenceCacheKey(input), input);
  }
  return [...entries.values()];
}
