import { createSourceCatalogPager } from '../../openclaw_runtime/src/knowledge/source-catalog';
import { deriveReadAdmissionContext, digestOwnerReadContent, evaluateOwnerReadPolicy, readOwnerReadPolicyMetadata } from '../../openclaw_runtime/src/runtime-core/knowledge-owner-read';
import type { CatalogCandidate, CatalogPage, KnowledgeCatalogEntry, KnowledgeCatalogKind, KnowledgeCatalogPayload, KnowledgeCatalogReadPayload, KnowledgeCatalogReadResult } from '../../shared/knowledge/catalog';
import type { KnowledgeSourceRef } from '../../shared/host-api/contract';
import type { KnowledgeReadScope } from './knowledge-read-scope';

export type CatalogRecord = {
  id: string; title: string; sourceRefs: KnowledgeSourceRef[]; workspaceId?: string | null; agentId?: string | null;
  metadata?: Record<string, unknown>; body?: string; status?: string; updatedAt?: string;
};

function auditMetadataFor(metadata: Record<string, unknown> | undefined): KnowledgeCatalogReadResult['auditMetadata'] {
  const value = metadata ?? {};
  const experience = value.errorExperience;
  const experienceRecord = experience && typeof experience === 'object' && !Array.isArray(experience)
    ? experience as Record<string, unknown> : {};
  const experienceApplicability = experienceRecord.applicability;
  const experienceApplicabilityEntries = experienceApplicability && typeof experienceApplicability === 'object' && !Array.isArray(experienceApplicability)
    ? Object.entries(experienceApplicability as Record<string, unknown>)
      .filter(([key]) => key !== 'confidence' && key !== 'severity')
      .flatMap(([key, entry]) => (Array.isArray(entry) ? entry : [entry])
        .flatMap((condition) => typeof condition === 'string' && condition.trim() ? [`${key}: ${condition.trim()}`] : []))
    : [];
  const applicability = [value.applicability, value.conditions, value.appliesTo]
    .flatMap((entry) => Array.isArray(entry) ? entry : [entry])
    .flatMap((entry) => typeof entry === 'string' && entry.trim() ? [entry.trim()] : []);
  const uniqueApplicability = [...new Set(applicability)];
  uniqueApplicability.push(...experienceApplicabilityEntries.filter((entry) => !uniqueApplicability.includes(entry)));
  const experienceProvenance = experienceRecord.provenance && typeof experienceRecord.provenance === 'object'
    && !Array.isArray(experienceRecord.provenance) ? experienceRecord.provenance as Record<string, unknown> : {};
  const provenanceRefs = Array.isArray(experienceProvenance.sourceRefs) ? experienceProvenance.sourceRefs : [];
  const sourceIds = [value.sourceIds, value.sourceRefs, provenanceRefs]
    .flatMap((entries) => Array.isArray(entries) ? entries : [entries])
    .flatMap((entry) => typeof entry === 'string' && entry.trim() ? [entry.trim()]
      : entry && typeof entry === 'object' && !Array.isArray(entry) && typeof (entry as Record<string, unknown>).id === 'string'
        ? [(entry as Record<string, unknown>).id as string] : []);
  const uniqueSourceIds = [...new Set(sourceIds)];
  const expiresAt = [value.expiresAt, value.validUntil, experienceRecord.expiresAt]
    .find((entry): entry is string => typeof entry === 'string' && Boolean(entry.trim()));
  return uniqueApplicability.length || uniqueSourceIds.length || expiresAt
    ? {
        ...(uniqueApplicability.length ? { applicability: uniqueApplicability } : {}),
        ...(uniqueSourceIds.length ? { sourceIds: uniqueSourceIds } : {}),
        ...(expiresAt ? { expiresAt } : {}),
      }
    : undefined;
}

export function createKnowledgeCatalog(options: {
  keys: (kind: KnowledgeCatalogKind, step: () => Promise<void>) => Promise<CatalogCandidate[]>;
  version: (kind: KnowledgeCatalogKind, id: string) => Promise<string | null>;
  record: (kind: KnowledgeCatalogKind, id: string) => Promise<CatalogRecord | null>;
  readRef: (ref: KnowledgeSourceRef, scope: KnowledgeReadScope) => Promise<KnowledgeSourceRef | null>;
  documents: (payload: KnowledgeCatalogPayload, scope: KnowledgeReadScope) => Promise<CatalogPage<KnowledgeCatalogEntry>>;
  readDocument: (entry: KnowledgeCatalogReadPayload['entry'], scope: KnowledgeReadScope) => Promise<KnowledgeCatalogReadResult>;
  assertCurrent: (scope: KnowledgeReadScope) => Promise<void>;
}) {
  const admittedRefs = async (record: CatalogRecord, scope: KnowledgeReadScope) => {
    const workspaceId = record.workspaceId ?? record.metadata?.workspaceId;
    const agentId = record.agentId ?? record.metadata?.agentId;
    if (workspaceId && workspaceId !== scope.identity.workspaceId) return null;
    const namespaceId = 'knowledge-business-records';
    const context = deriveReadAdmissionContext({
      principalId: 'operator', sessionId: scope.identity.sessionId || scope.identity.agentSessionKey || 'knowledge-catalog',
      sessionKey: scope.identity.agentSessionKey, workspaceId: scope.identity.workspaceId!,
      agentId: scope.identity.agentSessionKey?.split(':')[1],
      ownerNamespaces: [namespaceId], egressProviderRefs: [], policyDigest: digestOwnerReadContent(scope.fingerprint),
      expiresAt: new Date(Date.now() + 30_000).toISOString(),
    });
    const policy = readOwnerReadPolicyMetadata({
      ...record.metadata, status: record.metadata?.ownerStatus ?? record.metadata?.status,
      ...(workspaceId ? { workspaceId } : {}), ...(agentId ? { agentId } : {}),
    });
    if (evaluateOwnerReadPolicy(policy, context, namespaceId)) return null;
    // Legacy workspace-less objects acquire visibility only from their admitted sources.
    if (!workspaceId && !record.sourceRefs.length) return null;
    const refs = await Promise.all(record.sourceRefs.map(ref => options.readRef(ref, scope).catch(() => null)));
    if (refs.some(ref => !ref)) return null;
    return refs as KnowledgeSourceRef[];
  };
  async function resolveAdmittedRefs(record: CatalogRecord, scope: KnowledgeReadScope) {
    await options.assertCurrent(scope);
    const refs = await admittedRefs(record, scope);
    await options.assertCurrent(scope);
    return refs;
  }
  const entry = (record: CatalogRecord, kind: KnowledgeCatalogKind, revision: string): KnowledgeCatalogEntry => ({
    id: record.id, title: record.title, kind, revision,
    ...(record.updatedAt ? { updatedAt: record.updatedAt } : {}),
    ...(record.status ? { status: record.status } : {}),
  });
  const sourceRevision = (record: CatalogRecord, refs: KnowledgeSourceRef[]) => digestOwnerReadContent(JSON.stringify([record, refs]));
  type CatalogScope = { kind: KnowledgeCatalogKind; read: KnowledgeReadScope };
  const pager = createSourceCatalogPager<KnowledgeCatalogEntry, CatalogScope>({
    scopeKey: scope => JSON.stringify([scope.kind, scope.read.fingerprint]),
    enumerate: (scope, step) => options.keys(scope.kind, step),
    version: (id, scope) => options.version(scope.kind, id),
    read: async (candidate, scope) => {
      const record = await options.record(scope.kind, candidate.id);
      if (!record) return null;
      const refs = await admittedRefs(record, scope.read);
      return refs ? entry(record, scope.kind, sourceRevision(record, refs)) : null;
    },
    assertCurrent: scope => options.assertCurrent(scope.read),
  });
  return {
    admittedSourceRefs: resolveAdmittedRefs,
    async admit(record: CatalogRecord, scope: KnowledgeReadScope) {
      return (await resolveAdmittedRefs(record, scope)) !== null;
    },
    async list(payload: KnowledgeCatalogPayload, scope: KnowledgeReadScope) {
      if (!['documents', 'source-sets', 'inbox', 'drafts'].includes(payload.kind)) throw Error('Invalid catalog kind');
      const page = payload.kind === 'documents' ? await options.documents(payload, scope)
        : await pager.list(payload, { kind: payload.kind, read: scope });
      await options.assertCurrent(scope);
      return { success: true, ...page };
    },
    async read(payload: KnowledgeCatalogReadPayload, scope: KnowledgeReadScope): Promise<KnowledgeCatalogReadResult> {
      const unavailable = (): KnowledgeCatalogReadResult => ({ success: false, status: 'skipped' });
      const selected = payload.entry;
      if (!selected || !['documents', 'source-sets', 'inbox', 'drafts'].includes(selected.kind)) return unavailable();
      if (selected.kind === 'documents') return options.readDocument(selected, scope);
      const record = await options.record(selected.kind, selected.id);
      if (!record) return unavailable();
      const refs = await admittedRefs(record, scope);
      if (!refs || sourceRevision(record, refs) !== selected.revision) return unavailable();
      const latest = await options.record(selected.kind, selected.id);
      if (!latest) return unavailable();
      const currentRefs = await admittedRefs(latest, scope);
      if (!currentRefs || sourceRevision(latest, currentRefs) !== selected.revision) return unavailable();
      await options.assertCurrent(scope);
      const lines = record.body?.match(/[^\n]*\n|[^\n]+$/gu);
      const content = record.body !== undefined ? (lines ?? []).slice(0, 200).join('').slice(0, 96_000) : undefined;
      const auditMetadata = auditMetadataFor(record.metadata);
      return { success: true, status: 'read', entry: entry(record, selected.kind, selected.revision),
        ...(content !== undefined ? { content, range: { fromLine: 1, toLine: Math.max(1, content.split(/\r?\n/u).length - (content.endsWith('\n') ? 1 : 0)),
          truncated: content !== record.body } } : {}), sourceRefs: refs,
        ...(selected.kind === 'source-sets' ? { memberRefs: record.sourceRefs } : {}),
        ...(auditMetadata ? { auditMetadata } : {}) };
    },
  };
}
