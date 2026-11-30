import { describe, expect, it } from 'vitest';

import {
  buildKnowledgeHealthAuditDraft,
  KNOWLEDGE_HEALTH_NEAR_DUPLICATE_THRESHOLD,
  KNOWLEDGE_HEALTH_STALE_DAYS,
  type KnowledgeHealthAuditItem,
} from '../../electron/services/knowledge-health-audit';

const checkedAt = '2026-11-30T00:00:00.000Z';
const readyIndex = {
  scope: 'retrieval-only' as const,
  status: 'ready' as const,
  summary: 'Retrieval ready',
  note: 'Retrieval availability only.',
};

function item(overrides: Partial<KnowledgeHealthAuditItem> = {}): KnowledgeHealthAuditItem {
  return {
    targetKind: 'wiki-page',
    targetId: 'page-1',
    title: 'Page one',
    body: 'The retention period is thirty days for archived project notes.',
    path: 'entities/page-1.md',
    version: '7',
    updatedAt: '2026-11-20T00:00:00.000Z',
    sourceIds: ['source-1'],
    applicability: [],
    ...overrides,
  };
}

function build(items: KnowledgeHealthAuditItem[], overrides: Partial<Parameters<typeof buildKnowledgeHealthAuditDraft>[0]> = {}) {
  return buildKnowledgeHealthAuditDraft({
    workspaceId: 'workspace-1',
    checkedAt,
    catalogStatus: 'completed',
    compile: { status: 'completed', result: { pages: [], contradictionClusters: [], freshnessReports: [] } },
    lint: { status: 'completed', result: { issues: [] } },
    indexHealth: readyIndex,
    items,
    skippedItems: 0,
    limited: false,
    ...overrides,
  });
}

describe('Knowledge health audit analysis', () => {
  it('groups exact duplicates by normalized digest and keeps condition variants separate', () => {
    const result = build([
      item({ targetId: 'same-a', title: 'Same A', body: 'Retention is thirty days.\r\n', applicability: ['Applies to archived notes'] }),
      item({ targetId: 'same-b', title: 'Same B', body: '  Retention IS thirty days. ', applicability: ['Applies to archived notes'] }),
      item({ targetId: 'variant', title: 'Variant', body: 'Retention is thirty days.', applicability: ['Applies to active notes'] }),
    ]);

    expect(result.breakdown).toMatchObject({ exactDuplicates: 1, conditionVariants: 1, nearDuplicates: 0 });
    expect(result.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'exact_duplicate', autoMergeAllowed: false, requiresVerification: true }),
      expect.objectContaining({ kind: 'same_body_different_conditions', autoMergeAllowed: false, requiresVerification: true }),
    ]));
    expect(result.summaries.duplicates).toBe(1);
  });

  it('creates review-only near-duplicate findings with the method and threshold in the report', () => {
    const result = build([
      item({ targetId: 'near-a', body: 'The retention period is thirty days for archived project notes and records.' }),
      item({ targetId: 'near-b', body: 'The retention period is thirty days for archived project notes and reports.' }),
    ]);

    const nearDuplicate = result.issues.find((issue) => issue.kind === 'near_duplicate');
    expect(nearDuplicate).toMatchObject({ autoMergeAllowed: false, requiresVerification: true });
    expect(nearDuplicate?.similarityScore).toBeGreaterThanOrEqual(KNOWLEDGE_HEALTH_NEAR_DUPLICATE_THRESHOLD);
    expect(result.coverage?.criteria.nearDuplicateThreshold).toBe(KNOWLEDGE_HEALTH_NEAR_DUPLICATE_THRESHOLD);
    expect(result.coverage?.criteria.staleDaysThreshold).toBe(KNOWLEDGE_HEALTH_STALE_DAYS);
  });

  it('reports missing sources, expired items, and stale items with distinct kinds', () => {
    const result = build([
      item({
        targetId: 'old-page',
        sourceIds: [],
        updatedAt: '2026-08-01T00:00:00.000Z',
        expiresAt: '2026-11-01T00:00:00.000Z',
      }),
    ]);

    expect(result.breakdown).toMatchObject({ missingSources: 1, staleItems: 1, expiredItems: 1 });
    expect(result.issues.map((issue) => issue.kind)).toEqual(expect.arrayContaining(['missing_source', 'stale', 'expired']));
  });

  it('keeps failed checks incomplete instead of reporting zero issues', () => {
    const result = build([item()], {
      compile: { status: 'failed', error: 'compile unavailable' },
      lint: { status: 'unavailable', error: 'lint unavailable' },
    });

    expect(result.status).toBe('partial');
    expect(result.checks?.find((check) => check.check === 'compile')).toMatchObject({ status: 'failed', issueCount: null });
    expect(result.checks?.find((check) => check.check === 'lint')).toMatchObject({ status: 'unavailable', issueCount: null });
    expect(result.incompleteChecks).toEqual(expect.arrayContaining(['compile', 'lint', 'broken_references', 'conflicts']));
  });

  it('marks a bounded scan partial and leaves retrieval status out of governance completion', () => {
    const result = build([item()], { limited: true, indexHealth: { ...readyIndex, status: 'degraded' } });

    expect(result.status).toBe('partial');
    expect(result.coverage?.limited).toBe(true);
    expect(result.indexHealth?.scope).toBe('retrieval-only');
    expect(result.incompleteChecks).not.toContain('index_health');
  });
});
