import { useEffect, useState } from 'react';
import { hostApi } from './host-api';
import { sessionReferenceCacheKey, type SessionReference, type SessionReferenceInput } from '@shared/types/session-reference';

// Concurrent inline references share a request; settled results remain owned by each mounted view.
const pending = new Map<string, Promise<SessionReference>>();
export function resolveSessionReference(input: SessionReferenceInput): Promise<SessionReference> {
  const key = sessionReferenceCacheKey(input);
  const existing = pending.get(key);
  if (existing) return existing;
  const request = Promise.resolve().then(() => hostApi.sessions.resolveReference(input)).then(result => result.reference)
    .catch((): SessionReference => ({ ...input, status: 'unavailable' }))
    .finally(() => { if (pending.get(key) === request) pending.delete(key); });
  pending.set(key, request);
  return request;
}

export function useResolvedSessionReference(input: SessionReferenceInput, revision: string, initial?: SessionReference): SessionReference | undefined {
  const key = sessionReferenceCacheKey(input) + revision;
  const [loaded, setLoaded] = useState<{ key: string; value: SessionReference }>();
  useEffect(() => {
    let current = true;
    void resolveSessionReference(input).then(value => { if (current) setLoaded({ key, value }); });
    return () => { current = false; };
    // key binds the complete request identity and the current owner-list revision.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return loaded?.key === key ? loaded.value : initial;
}

export function sessionReferenceUrl(input: SessionReferenceInput): string {
  const query = new URLSearchParams({ session: input.reference });
  if (input.expectedSessionGeneration) query.set('generation', input.expectedSessionGeneration);
  return '/?' + query.toString();
}
