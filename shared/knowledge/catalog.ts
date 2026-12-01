import type { SourceRefV2 } from './owner-read-contract';

export type KnowledgeCatalogKind = 'documents' | 'source-sets' | 'inbox' | 'drafts';
export type CatalogPageRequest = {
  cursor?: string;
  pageSize?: number;
  /** Maximum directory entries per owner work slice and visible items per page. */
  scanBudget?: number;
};
export type CatalogCandidate = { id: string; revision: string };
export type CatalogPage<T> = {
  status: 'complete' | 'partial' | 'preparing' | 'restart-required';
  items: T[];
  cursor?: string;
  coverage: { returned: number; traversed: number; total?: number };
  reason?: 'page-limit' | 'scan-budget' | 'catalog-changed' | 'cursor-expired' | 'scope-changed';
};
export type KnowledgeCatalogEntry = {
  id: string;
  title: string;
  kind: KnowledgeCatalogKind;
  revision: string;
  path?: string;
  sourceRef?: SourceRefV2;
  updatedAt?: string;
  status?: string;
};
export type KnowledgeCatalogPayload = CatalogPageRequest & {
  kind: KnowledgeCatalogKind;
  workspaceId?: string;
};
export type KnowledgeCatalogReadPayload = {
  entry: Pick<KnowledgeCatalogEntry, 'id' | 'kind' | 'revision' | 'sourceRef'>;
  workspaceId?: string;
};
export type KnowledgeCatalogSourceSetMemberRef = {
  id: string;
  path?: string;
  label?: string;
  kind?: 'chat' | 'file' | 'wiki' | 'task_ledger' | 'trace' | 'task_loop' | 'manual' | 'search_result' | 'other';
  revision?: string;
  contentDigest?: string;
  sourceRef?: SourceRefV2;
};
export type KnowledgeCatalogReadResult = {
  success: boolean;
  status: 'read' | 'skipped';
  entry?: KnowledgeCatalogEntry;
  content?: string;
  sourceRefs?: Array<{ id: string; path?: string; label?: string; sourceRef?: SourceRefV2 }>;
  memberRefs?: KnowledgeCatalogSourceSetMemberRef[];
  auditMetadata?: { applicability?: string[]; sourceIds?: string[]; expiresAt?: string; contentDigest?: string };
  range?: { fromLine: number; toLine: number; truncated: boolean };
  error?: string;
};
