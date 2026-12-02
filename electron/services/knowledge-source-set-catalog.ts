import { createHash } from 'node:crypto';
import type {
  KnowledgeSourceRef,
  KnowledgeSourceSet,
  KnowledgeSourceSetMemberDiff,
  KnowledgeSourceSetUnderlyingSource,
} from '@shared/host-api/contract';
import { isRecord } from './payload-utils';

export type SourceSetIdempotencyRecord = {
  idempotencyKey: string;
  scopeKey: string;
  workspaceId?: string;
  sourceSetId: string;
  action: 'create' | 'update';
  payloadDigest: string;
  previousRevision: string | null;
  revision: string;
  savedAt: string;
  memberDiff: KnowledgeSourceSetMemberDiff;
};

export type SourceSetIdempotencyStore = {
  schemaVersion: 1;
  entries: Record<string, SourceSetIdempotencyRecord>;
};

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value as Record<string, unknown>)
        .sort()
        .filter((key) => (value as Record<string, unknown>)[key] !== undefined)
        .map((key) => [key, canonicalize((value as Record<string, unknown>)[key])]),
    );
  }
  return value;
}

export function resolveSourceSetWorkspaceId(
  sourceSet: Pick<KnowledgeSourceSet, 'workspaceId' | 'metadata'> | null | undefined,
): string | undefined {
  if (!sourceSet) return undefined;
  if (typeof sourceSet.workspaceId === 'string' && sourceSet.workspaceId.trim()) {
    return sourceSet.workspaceId.trim();
  }
  if (isRecord(sourceSet.metadata) && typeof sourceSet.metadata.workspaceId === 'string' && sourceSet.metadata.workspaceId.trim()) {
    return sourceSet.metadata.workspaceId.trim();
  }
  return undefined;
}

export function resolveSourceSetRevision(sourceSet: Pick<KnowledgeSourceSet, 'revision'> | null | undefined): string {
  const raw = typeof sourceSet?.revision === 'string' ? sourceSet.revision.trim() : '';
  return /^\d+$/u.test(raw) && Number(raw) >= 1 ? raw : '1';
}

export function nextSourceSetRevision(existing: Pick<KnowledgeSourceSet, 'revision'> | null | undefined): string {
  if (!existing) return '1';
  const current = Number(resolveSourceSetRevision(existing));
  return String(Number.isSafeInteger(current) && current >= 1 ? current + 1 : 2);
}

export function computeSourceSetContentDigest(input: {
  title: string;
  workspaceId?: string;
  sourceRefs: KnowledgeSourceRef[];
}): string {
  const payload = canonicalize({
    title: input.title,
    workspaceId: input.workspaceId ?? null,
    sourceRefs: input.sourceRefs,
  });
  return `sha256:${createHash('sha256').update(JSON.stringify(payload)).digest('hex')}`;
}

export function sourceSetIdempotencyScopeKey(workspaceId: string | undefined, idempotencyKey: string): string {
  return `${workspaceId ? `ws:${workspaceId}` : 'global'}::${idempotencyKey}`;
}

export function sourceSetIdForIdempotentCreate(scopeKey: string): string {
  const digest = createHash('sha256').update(`source-set-create:${scopeKey}`).digest('hex');
  return `ks_${digest.slice(0, 32)}`;
}

export function computeSourceSetMemberDiff(
  previous: Pick<KnowledgeSourceSet, 'title' | 'sourceRefs'> | null,
  next: Pick<KnowledgeSourceSet, 'title' | 'sourceRefs'>,
): KnowledgeSourceSetMemberDiff {
  const prevRefs = previous?.sourceRefs ?? [];
  const nextRefs = next.sourceRefs;
  const prevIds = prevRefs.map((ref) => ref.id);
  const nextIds = nextRefs.map((ref) => ref.id);
  const prevSet = new Set(prevIds);
  const nextSet = new Set(nextIds);

  const added = nextRefs.filter((ref) => !prevSet.has(ref.id));
  const removed = prevRefs.filter((ref) => !nextSet.has(ref.id));

  const sharedPrev = prevIds.filter((id) => nextSet.has(id));
  const sharedNext = nextIds.filter((id) => prevSet.has(id));
  const reordered = sharedPrev.length > 1
    && sharedPrev.length === sharedNext.length
    && sharedPrev.some((id, index) => sharedNext[index] !== id);

  const previousTitle = previous?.title;
  const titleChanged = previous !== null && previousTitle !== next.title;

  return {
    added,
    removed,
    reordered,
    titleChanged,
    ...(previousTitle !== undefined ? { previousTitle } : {}),
    nextTitle: next.title,
    previousOrder: prevIds,
    nextOrder: nextIds,
  };
}

export function summarizeUnderlyingSources(
  sourceRefs: KnowledgeSourceRef[],
): KnowledgeSourceSetUnderlyingSource[] {
  return sourceRefs.map((ref) => ({
    id: ref.id,
    ...(ref.kind ? { kind: ref.kind } : {}),
    ...(ref.path ? { path: ref.path } : {}),
    ...(ref.label ? { label: ref.label } : {}),
    ...(ref.revision ?? ref.sourceRef?.revision ? { revision: ref.revision ?? ref.sourceRef?.revision } : {}),
    ...(ref.contentDigest ?? ref.sourceRef?.sourceDigest ? { contentDigest: ref.contentDigest ?? ref.sourceRef?.sourceDigest } : {}),
    referenceOnly: true as const,
  }));
}

export function hasSourceSetIdempotencyStoreShape(value: unknown): value is SourceSetIdempotencyStore {
  if (!isRecord(value) || value.schemaVersion !== 1 || !isRecord(value.entries)) return false;
  return Object.entries(value.entries).every(([scopeKey, entry]) => (
    isRecord(entry)
    && entry.scopeKey === scopeKey
    && (entry.workspaceId === undefined || typeof entry.workspaceId === 'string')
    && typeof entry.idempotencyKey === 'string'
    && typeof entry.sourceSetId === 'string'
    && (entry.action === 'create' || entry.action === 'update')
    && typeof entry.payloadDigest === 'string'
    && /^sha256:[a-f0-9]{64}$/u.test(entry.payloadDigest)
    && (entry.previousRevision === null || typeof entry.previousRevision === 'string')
    && typeof entry.revision === 'string'
    && /^\d+$/u.test(entry.revision)
    && typeof entry.savedAt === 'string'
    && isRecord(entry.memberDiff)
    && Array.isArray(entry.memberDiff.added)
    && entry.memberDiff.added.every((ref) => (
      isRecord(ref)
      && typeof ref.id === 'string'
      && (ref.label === undefined || typeof ref.label === 'string')
    ))
    && Array.isArray(entry.memberDiff.removed)
    && entry.memberDiff.removed.every((ref) => (
      isRecord(ref)
      && typeof ref.id === 'string'
      && (ref.label === undefined || typeof ref.label === 'string')
    ))
    && typeof entry.memberDiff.reordered === 'boolean'
    && typeof entry.memberDiff.titleChanged === 'boolean'
    && (entry.memberDiff.previousTitle === undefined || typeof entry.memberDiff.previousTitle === 'string')
    && typeof entry.memberDiff.nextTitle === 'string'
    && Array.isArray(entry.memberDiff.previousOrder)
    && entry.memberDiff.previousOrder.every((id) => typeof id === 'string')
    && Array.isArray(entry.memberDiff.nextOrder)
    && entry.memberDiff.nextOrder.every((id) => typeof id === 'string')
  ));
}

export function enrichReadSourceSet(sourceSet: KnowledgeSourceSet): KnowledgeSourceSet {
  const workspaceId = resolveSourceSetWorkspaceId(sourceSet);
  const revision = resolveSourceSetRevision(sourceSet);
  const contentDigest = typeof sourceSet.contentDigest === 'string' && sourceSet.contentDigest.trim()
    ? sourceSet.contentDigest.trim()
    : computeSourceSetContentDigest({
        title: sourceSet.title,
        workspaceId,
        sourceRefs: sourceSet.sourceRefs,
      });
  return {
    ...sourceSet,
    ...(workspaceId ? { workspaceId } : {}),
    revision,
    contentDigest,
  };
}
