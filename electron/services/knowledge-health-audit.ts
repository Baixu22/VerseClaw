import { createHash } from 'node:crypto';

import type {
  KnowledgeGovernanceAuditBreakdown,
  KnowledgeGovernanceIssue,
  KnowledgeGovernanceIssueEvidence,
  KnowledgeGovernanceResult,
  KnowledgeHealthAuditCoverage,
  KnowledgeHealthCheckKind,
  KnowledgeHealthCheckStatus,
  KnowledgeHealthCheckStatusEntry,
  KnowledgeHealthIndexStatus,
} from '../../shared/host-api/contract';

export const KNOWLEDGE_HEALTH_AUDIT_VERSION = 'knowledge-health-audit.v1';
export const KNOWLEDGE_HEALTH_AUDIT_CRITERIA_VERSION = 'knowledge-health-audit-criteria.v1';
export const KNOWLEDGE_HEALTH_NEAR_DUPLICATE_THRESHOLD = 0.45;
export const KNOWLEDGE_HEALTH_STALE_DAYS = 90;
const MAX_NEAR_DUPLICATE_FINDINGS = 100;

export type KnowledgeHealthAuditItem = {
  targetKind: 'wiki-page' | 'draft' | 'inbox';
  targetId: string;
  title: string;
  body: string;
  path?: string;
  version?: string;
  updatedAt?: string;
  sourceIds: string[];
  applicability: string[];
  expiresAt?: string;
};

export type KnowledgeHealthAuditCheckResult = {
  status: KnowledgeHealthCheckStatus;
  result?: Record<string, unknown>;
  error?: string;
};

export type KnowledgeHealthAuditDraft = Omit<
  KnowledgeGovernanceResult,
  'success' | 'reportId' | 'sourceMode' | 'reportAvailable'
>;

type PreparedItem = KnowledgeHealthAuditItem & {
  bodyDigest: string;
  normalizedBody: string;
  applicabilityKey: string;
};

type BuildKnowledgeHealthAuditInput = {
  scopeKind?: 'project' | 'source-set';
  workspaceId: string | null;
  sourceSetId?: string;
  sourceSetTitle?: string;
  sourceSetRevision?: string;
  checkedAt: string;
  catalogStatus: KnowledgeHealthCheckStatus;
  catalogError?: string;
  compile: KnowledgeHealthAuditCheckResult;
  lint: KnowledgeHealthAuditCheckResult;
  indexHealth: KnowledgeHealthIndexStatus;
  items: KnowledgeHealthAuditItem[];
  skippedItems: number;
  limited: boolean;
};

const ISSUE_CATEGORY: Record<KnowledgeGovernanceIssue['kind'] & string, KnowledgeGovernanceIssue['category']> = {
  exact_duplicate: 'duplicate',
  same_body_different_conditions: 'duplicate',
  near_duplicate: 'duplicate',
  broken_reference: 'dangling',
  isolated_page: 'dangling',
  missing_source: 'provenance_gap',
  expired: 'stale',
  stale: 'stale',
  real_conflict: 'contradiction',
};

function stableHash(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function normalizeBody(body: string): string {
  return body
    .replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/u, '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/\s+/gu, ' ')
    .trim();
}

function normalizeApplicability(values: string[]): string[] {
  return [...new Set(values.map((value) => normalizeBody(value)).filter(Boolean))].sort();
}

function prepareItem(item: KnowledgeHealthAuditItem): PreparedItem {
  const normalizedBody = normalizeBody(item.body);
  const applicability = normalizeApplicability(item.applicability);
  return {
    ...item,
    applicability,
    normalizedBody,
    bodyDigest: stableHash(normalizedBody),
    applicabilityKey: JSON.stringify(applicability),
  };
}

function evidenceFor(item: PreparedItem, excerpt = true): KnowledgeGovernanceIssueEvidence {
  return {
    targetKind: item.targetKind,
    targetId: item.targetId,
    title: item.title,
    ...(item.path ? { path: item.path } : {}),
    ...(item.version ? { version: item.version } : {}),
    contentDigest: item.bodyDigest,
    ...(item.applicability.length ? { applicability: item.applicability } : {}),
    ...(excerpt && item.normalizedBody ? { excerpt: item.normalizedBody.slice(0, 240) } : {}),
  };
}

function handoffFor(kind: NonNullable<KnowledgeGovernanceIssue['kind']>, evidence: KnowledgeGovernanceIssueEvidence[]) {
  const target = evidence.find((entry): entry is KnowledgeGovernanceIssueEvidence & {
    targetKind: 'wiki-page' | 'draft' | 'inbox' | 'source-set';
  } => entry.targetKind !== 'source');
  if (!target) return undefined;
  const comparative = kind === 'exact_duplicate' || kind === 'same_body_different_conditions'
    || kind === 'near_duplicate' || kind === 'real_conflict';
  return {
    recommendedFlow: comparative && target.targetKind === 'wiki-page' ? 'proposal' as const : 'draft' as const,
    targetKind: target.targetKind,
    targetId: target.targetId,
    targetTitle: target.title,
    operation: kind === 'exact_duplicate' || kind === 'near_duplicate' ? 'merge' as const
      : kind === 'expired' ? 'archive' as const : 'update' as const,
    reason: kind,
  };
}

function makeIssue(params: {
  kind: NonNullable<KnowledgeGovernanceIssue['kind']>;
  evidence: KnowledgeGovernanceIssueEvidence[];
  checkedAt: string;
  criterion: string;
  description: string;
  severity?: KnowledgeGovernanceIssue['severity'];
  groupDigest?: string;
  similarityScore?: number;
  autoMergeAllowed?: boolean;
  requiresVerification?: boolean;
  impactScope?: string;
}): KnowledgeGovernanceIssue {
  const identities = params.evidence.map((entry) => `${entry.targetKind}:${entry.targetId}`).sort();
  return {
    id: `gov_${params.kind}_${stableHash(`${params.kind}:${identities.join('|')}:${params.groupDigest ?? ''}`).slice(0, 20)}`,
    category: ISSUE_CATEGORY[params.kind],
    kind: params.kind,
    check: params.kind === 'exact_duplicate' || params.kind === 'same_body_different_conditions' || params.kind === 'near_duplicate'
      ? 'duplicates'
      : params.kind === 'stale' || params.kind === 'expired'
        ? 'stale'
        : params.kind === 'broken_reference' || params.kind === 'isolated_page'
          ? 'broken_references'
          : params.kind === 'missing_source'
            ? 'missing_sources'
            : 'conflicts',
    severity: params.severity ?? 'warning',
    title: params.evidence.map((entry) => entry.title).join(' · '),
    description: params.description,
    affectedPageIds: params.evidence.map((entry) => entry.targetId),
    affectedPagePaths: params.evidence.map((entry) => entry.path ?? entry.targetId),
    criterion: params.criterion,
    ...(params.groupDigest ? { groupDigest: params.groupDigest } : {}),
    ...(params.similarityScore !== undefined ? { similarityScore: params.similarityScore } : {}),
    autoMergeAllowed: params.autoMergeAllowed ?? false,
    requiresVerification: params.requiresVerification ?? true,
    impactScope: params.impactScope ?? 'workspace',
    evidence: params.evidence,
    handoff: handoffFor(params.kind, params.evidence),
    detectedAt: params.checkedAt,
  };
}

function jaccard(left: Set<string>, right: Set<string>): number {
  if (!left.size || !right.size) return 0;
  let intersection = 0;
  for (const value of left) if (right.has(value)) intersection++;
  return intersection / (left.size + right.size - intersection);
}

function textSimilarity(left: string, right: string): number {
  const wordTokens = (text: string) => new Set(text.match(/[\p{L}\p{N}\p{M}]+/gu) ?? []);
  const cjkBigrams = (text: string) => new Set(
    [...text.matchAll(/[\p{Script=Han}]+/gu)].flatMap((match) => {
      const characters = Array.from(match[0]);
      return characters.slice(0, -1).map((_, index) => characters.slice(index, index + 2).join(''));
    }),
  );
  const trigrams = (text: string) => {
    const characters = Array.from(text);
    return new Set(characters.slice(0, -2).map((_, index) => characters.slice(index, index + 3).join('')));
  };

  const tokenScore = jaccard(wordTokens(left), wordTokens(right));
  const hasCjk = /\p{Script=Han}/u.test(left) || /\p{Script=Han}/u.test(right);
  const trigramScore = jaccard(trigrams(left), trigrams(right));
  return hasCjk ? (tokenScore + jaccard(cjkBigrams(left), cjkBigrams(right)) + trigramScore) / 3
    : (tokenScore + trigramScore) / 2;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function arrayOfRecords(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function makeCheck(
  check: KnowledgeHealthCheckKind,
  status: KnowledgeHealthCheckStatus,
  issueCount: number | null,
  checkedAt: string,
  error?: string,
  detail?: string,
): KnowledgeHealthCheckStatusEntry {
  return {
    check,
    status,
    issueCount: status === 'completed' ? issueCount : null,
    ...(error ? { error } : {}),
    ...(detail ? { detail } : {}),
    checkedAt,
  };
}

function statusDetail(status: KnowledgeHealthCheckStatus, error?: string): string | undefined {
  if (status === 'completed') return undefined;
  return error ?? `Check ${status}`;
}

function scanItemFindings(
  items: PreparedItem[],
  checkedAt: string,
  issues: KnowledgeGovernanceIssue[],
  breakdown: KnowledgeGovernanceAuditBreakdown,
) {
  const byDigest = new Map<string, PreparedItem[]>();
  for (const item of items) {
    if (!item.normalizedBody) continue;
    byDigest.set(item.bodyDigest, [...(byDigest.get(item.bodyDigest) ?? []), item]);
  }

  for (const [bodyDigest, group] of byDigest) {
    if (group.length < 2) continue;
    const conditions = new Map<string, PreparedItem[]>();
    for (const item of group) {
      conditions.set(item.applicabilityKey, [...(conditions.get(item.applicabilityKey) ?? []), item]);
    }
    if (conditions.size > 1) {
      breakdown.conditionVariants++;
      issues.push(makeIssue({
        kind: 'same_body_different_conditions',
        evidence: group.map((item) => evidenceFor(item)),
        checkedAt,
        criterion: 'same-body-applicability-differs',
        description: 'The content digest matches across different applicability conditions.',
        groupDigest: bodyDigest,
      }));
    }
    for (const matchingItems of conditions.values()) {
      if (matchingItems.length < 2) continue;
      breakdown.exactDuplicates++;
      issues.push(makeIssue({
        kind: 'exact_duplicate',
        evidence: matchingItems.map((item) => evidenceFor(item)),
        checkedAt,
        criterion: 'sha256-normalized-content',
        description: `${matchingItems.length} items share the same normalized content and applicability.`,
        groupDigest: bodyDigest,
      }));
    }
  }

  let nearDuplicateLimitReached = false;
  // ponytail: pairwise comparison is bounded by the 200-item catalog cap; use candidate blocking if that cap grows.
  for (let leftIndex = 0; leftIndex < items.length && !nearDuplicateLimitReached; leftIndex++) {
    const left = items[leftIndex];
    if (Array.from(left.normalizedBody).length < 24) continue;
    for (let rightIndex = leftIndex + 1; rightIndex < items.length; rightIndex++) {
      const right = items[rightIndex];
      if (left.bodyDigest === right.bodyDigest || Array.from(right.normalizedBody).length < 24) continue;
      const similarity = textSimilarity(left.normalizedBody, right.normalizedBody);
      if (similarity < KNOWLEDGE_HEALTH_NEAR_DUPLICATE_THRESHOLD) continue;
      if (breakdown.nearDuplicates >= MAX_NEAR_DUPLICATE_FINDINGS) {
        nearDuplicateLimitReached = true;
        break;
      }
      breakdown.nearDuplicates++;
      issues.push(makeIssue({
        kind: 'near_duplicate',
        evidence: [evidenceFor(left), evidenceFor(right)],
        checkedAt,
        criterion: 'lexical-similarity-candidate',
        description: `Lexical review candidate with similarity ${similarity.toFixed(2)}.`,
        groupDigest: stableHash([left.bodyDigest, right.bodyDigest].sort().join(':')),
        similarityScore: Number(similarity.toFixed(3)),
      }));
    }
  }

  for (const item of items) {
    if (item.sourceIds.length === 0) {
      breakdown.missingSources++;
      issues.push(makeIssue({
        kind: 'missing_source',
        evidence: [evidenceFor(item)],
        checkedAt,
        criterion: 'no-source-identifiers',
        description: 'No source association is recorded for this page.',
      }));
    }
    const updatedAt = item.updatedAt ? Date.parse(item.updatedAt) : Number.NaN;
    if (Number.isFinite(updatedAt) && Date.parse(checkedAt) - updatedAt >= KNOWLEDGE_HEALTH_STALE_DAYS * 86_400_000) {
      breakdown.staleItems++;
      issues.push(makeIssue({
        kind: 'stale',
        evidence: [evidenceFor(item, false)],
        checkedAt,
        criterion: 'stale-days',
        description: `Last updated ${item.updatedAt}.`,
      }));
    }
    const expiresAt = item.expiresAt ? Date.parse(item.expiresAt) : Number.NaN;
    if (Number.isFinite(expiresAt) && expiresAt < Date.parse(checkedAt)) {
      breakdown.expiredItems++;
      issues.push(makeIssue({
        kind: 'expired',
        evidence: [evidenceFor(item, false)],
        checkedAt,
        criterion: 'expiry-timestamp',
        description: `Expired ${item.expiresAt}.`,
      }));
    }
  }

  return { nearDuplicateLimitReached };
}

function addCompileFindings(
  items: PreparedItem[],
  compileResult: Record<string, unknown> | undefined,
  checkedAt: string,
  issues: KnowledgeGovernanceIssue[],
  breakdown: KnowledgeGovernanceAuditBreakdown,
): void {
  if (!compileResult) return;
  const pages = arrayOfRecords(compileResult.pages);
  const admittedPages = pages.flatMap((page) => {
    const pagePath = stringValue(page.relativePath);
    const pageId = stringValue(page.id);
    const item = items.find((candidate) => candidate.targetKind === 'wiki-page'
      && (candidate.path === pagePath || candidate.targetId === pagePath || candidate.targetId === pageId));
    return item ? [{ page, item, pagePath: pagePath ?? item.path ?? item.targetId }] : [];
  });
  const incomingPaths = new Set<string>();
  for (const { page } of admittedPages) {
    for (const link of Array.isArray(page.linkTargets) ? page.linkTargets : []) {
      if (typeof link === 'string') incomingPaths.add(link.replaceAll('\\', '/').replace(/\.md$/iu, ''));
    }
  }
  for (const { page, item, pagePath } of admittedPages) {
    const outgoing = Array.isArray(page.linkTargets) ? page.linkTargets.filter((value) => typeof value === 'string') : [];
    const lookupPath = pagePath.replace(/\.md$/iu, '');
    const incoming = incomingPaths.has(lookupPath) || incomingPaths.has(item.targetId);
    if (outgoing.length === 0 && !incoming) {
      breakdown.isolatedPages++;
      issues.push(makeIssue({
        kind: 'isolated_page',
        evidence: [evidenceFor(item, false)],
        checkedAt,
        criterion: 'isolated-admitted-links',
        description: 'No linked page was found in the admitted workspace.',
        severity: 'info',
      }));
    }
  }

  for (const cluster of arrayOfRecords(compileResult.contradictionClusters)) {
    if (cluster.kind !== 'claim-id') continue;
    const paths = Array.isArray(cluster.paths) ? cluster.paths.filter((value): value is string => typeof value === 'string') : [];
    const evidenceItems = paths.flatMap((pagePath) => {
      const match = admittedPages.find((page) => page.pagePath === pagePath);
      return match ? [match.item] : [];
    });
    if (evidenceItems.length < 2) continue;
    const identities = new Set(evidenceItems.map((item) => item.targetId));
    if (issues.some((issue) => issue.kind === 'real_conflict'
      && issue.affectedPageIds.filter((id) => identities.has(id)).length === identities.size)) continue;
    breakdown.realConflicts++;
    issues.push(makeIssue({
      kind: 'real_conflict',
      evidence: evidenceItems.map((item) => evidenceFor(item)),
      checkedAt,
      criterion: 'wiki-compiler-claim-conflict',
      description: stringValue(cluster.label) ?? 'Conflicting claim values require review.',
      severity: 'error',
    }));
  }

  for (const report of arrayOfRecords(compileResult.freshnessReports)) {
    const pagePath = stringValue(report.pagePath);
    const pageId = stringValue(report.pageId);
    const item = items.find((candidate) => candidate.targetKind === 'wiki-page'
      && (candidate.path === pagePath || candidate.targetId === pagePath || candidate.targetId === pageId));
    if (!item || issues.some((issue) => issue.kind === 'stale' && issue.affectedPageIds.includes(item.targetId))) continue;
    breakdown.staleItems++;
    issues.push(makeIssue({
      kind: 'stale',
      evidence: [evidenceFor(item, false)],
      checkedAt,
      criterion: 'wiki-compiler-freshness',
      description: stringValue(report.reason) ?? 'Wiki compiler marked this item stale.',
    }));
  }
}

function addLintFindings(
  items: PreparedItem[],
  lintResult: Record<string, unknown> | undefined,
  checkedAt: string,
  issues: KnowledgeGovernanceIssue[],
  breakdown: KnowledgeGovernanceAuditBreakdown,
): void {
  if (!lintResult) return;
  const itemForIssue = (issue: Record<string, unknown>) => {
    const issuePath = stringValue(issue.path)?.replaceAll('\\', '/');
    return issuePath
      ? items.find((item) => item.targetKind === 'wiki-page'
        && (item.path?.replaceAll('\\', '/') === issuePath || item.targetId === issuePath))
      : undefined;
  };
  for (const issue of arrayOfRecords(lintResult.issues)) {
    const item = itemForIssue(issue);
    if (!item) continue;
    const code = stringValue(issue.code);
    const message = stringValue(issue.message) ?? code ?? 'Wiki lint finding';
    if (code === 'broken-wikilink') {
      breakdown.brokenReferences++;
      issues.push(makeIssue({
        kind: 'broken_reference',
        evidence: [evidenceFor(item, false)],
        checkedAt,
        criterion: 'wiki-lint-broken-link',
        description: message,
        severity: issue.severity === 'error' ? 'error' : 'warning',
      }));
    } else if (code === 'claim-missing-evidence' || code === 'missing-source-ids' || code === 'missing-import-provenance') {
      if (issues.some((entry) => entry.kind === 'missing_source' && entry.affectedPageIds.includes(item.targetId))) continue;
      breakdown.missingSources++;
      issues.push(makeIssue({
        kind: 'missing_source',
        evidence: [evidenceFor(item, false)],
        checkedAt,
        criterion: 'wiki-lint-missing-evidence',
        description: message,
      }));
    } else if (code === 'claim-conflict') {
      if (issues.some((entry) => entry.kind === 'real_conflict' && entry.affectedPageIds.includes(item.targetId))) continue;
      breakdown.realConflicts++;
      issues.push(makeIssue({
        kind: 'real_conflict',
        evidence: [evidenceFor(item)],
        checkedAt,
        criterion: 'wiki-lint-claim-conflict',
        description: message,
        severity: 'error',
      }));
    } else if (code === 'duplicate-id') {
      breakdown.exactDuplicates++;
      issues.push(makeIssue({
        kind: 'exact_duplicate',
        evidence: [evidenceFor(item, false)],
        checkedAt,
        criterion: 'Wiki lint duplicate page-id check',
        description: message,
      }));
    }
  }
}

export function buildKnowledgeHealthAuditDraft(input: BuildKnowledgeHealthAuditInput): KnowledgeHealthAuditDraft {
  const items = input.items.map(prepareItem);
  const issues: KnowledgeGovernanceIssue[] = [];
  const breakdown: KnowledgeGovernanceAuditBreakdown = {
    exactDuplicates: 0,
    conditionVariants: 0,
    nearDuplicates: 0,
    brokenReferences: 0,
    isolatedPages: 0,
    missingSources: 0,
    expiredItems: 0,
    staleItems: 0,
    realConflicts: 0,
  };
  const scan = scanItemFindings(items, input.checkedAt, issues, breakdown);
  addCompileFindings(items, input.compile.result, input.checkedAt, issues, breakdown);
  addLintFindings(items, input.lint.result, input.checkedAt, issues, breakdown);
  issues.sort((left, right) => {
    const severity = { error: 0, warning: 1, info: 2 };
    return severity[left.severity] - severity[right.severity] || left.title.localeCompare(right.title);
  });

  const duplicateStatus = scan.nearDuplicateLimitReached ? 'failed' : input.catalogStatus;
  const staleStatus: KnowledgeHealthCheckStatus = input.catalogStatus !== 'completed'
    ? input.catalogStatus : input.compile.status;
  const missingSourcesStatus: KnowledgeHealthCheckStatus = input.catalogStatus !== 'completed'
    ? input.catalogStatus : input.lint.status;
  const conflictStatus: KnowledgeHealthCheckStatus = input.compile.status === 'completed' && input.lint.status === 'completed'
    ? 'completed'
    : input.compile.status === 'skipped' && input.lint.status === 'skipped' ? 'skipped'
      : input.compile.status === 'unavailable' && input.lint.status === 'unavailable' ? 'unavailable' : 'failed';
  const duplicateDetail = scan.nearDuplicateLimitReached
    ? `Near-duplicate findings were capped at ${MAX_NEAR_DUPLICATE_FINDINGS}.`
    : input.limited ? 'The scan reached its configured coverage limit.' : undefined;
  const compileCount = issues.filter((issue) => issue.check === 'stale' || issue.check === 'conflicts').length;
  const lintCount = issues.filter((issue) => issue.check === 'broken_references' || issue.check === 'missing_sources').length;
  const checks: KnowledgeHealthCheckStatusEntry[] = [
    makeCheck('duplicates', duplicateStatus, duplicateStatus === 'completed' ? breakdown.exactDuplicates + breakdown.nearDuplicates : null,
      input.checkedAt, duplicateStatus === 'failed' ? duplicateDetail : input.catalogError,
      duplicateDetail ?? statusDetail(duplicateStatus, input.catalogError)),
    makeCheck('stale', staleStatus, staleStatus === 'completed' ? breakdown.staleItems + breakdown.expiredItems : null, input.checkedAt,
      staleStatus === input.catalogStatus ? input.catalogError : input.compile.error,
      statusDetail(staleStatus, staleStatus === input.catalogStatus ? input.catalogError : input.compile.error)),
    makeCheck('broken_references', input.lint.status, input.lint.status === 'completed' ? breakdown.brokenReferences + breakdown.isolatedPages : null,
      input.checkedAt, input.lint.error, statusDetail(input.lint.status, input.lint.error)),
    makeCheck('missing_sources', missingSourcesStatus, missingSourcesStatus === 'completed' ? breakdown.missingSources : null, input.checkedAt,
      missingSourcesStatus === input.catalogStatus ? input.catalogError : input.lint.error,
      statusDetail(missingSourcesStatus, missingSourcesStatus === input.catalogStatus ? input.catalogError : input.lint.error)),
    makeCheck('conflicts', conflictStatus, conflictStatus === 'completed' ? breakdown.realConflicts : null,
      input.checkedAt, input.compile.error ?? input.lint.error,
      statusDetail(conflictStatus, input.compile.error ?? input.lint.error)),
    makeCheck('compile', input.compile.status, input.compile.status === 'completed' ? compileCount : null,
      input.checkedAt, input.compile.error, statusDetail(input.compile.status, input.compile.error)),
    makeCheck('lint', input.lint.status, input.lint.status === 'completed' ? lintCount : null,
      input.checkedAt, input.lint.error, statusDetail(input.lint.status, input.lint.error)),
    makeCheck('index_health', input.indexHealth.status === 'unavailable' ? 'unavailable' : 'completed', null,
      input.checkedAt, input.indexHealth.status === 'unavailable' ? input.indexHealth.detail : undefined,
      input.indexHealth.summary),
  ];
  const incompleteChecks = checks
    .filter((entry) => entry.check !== 'index_health' && entry.status !== 'completed')
    .map((entry) => entry.check);
  const completeGovernanceChecks = checks.filter((entry) => entry.check !== 'index_health' && entry.status === 'completed').length;
  const status = completeGovernanceChecks === 0 && input.catalogStatus !== 'completed'
    ? 'unavailable'
    : incompleteChecks.length > 0 || input.limited || input.skippedItems > 0 || scan.nearDuplicateLimitReached
      ? 'partial'
      : 'completed';
  const coverage: KnowledgeHealthAuditCoverage = {
    scopeKind: input.scopeKind ?? 'project',
    workspaceId: input.workspaceId,
    ...(input.sourceSetId ? { sourceSetId: input.sourceSetId } : {}),
    ...(input.sourceSetTitle ? { sourceSetTitle: input.sourceSetTitle } : {}),
    ...(input.sourceSetRevision ? { sourceSetRevision: input.sourceSetRevision } : {}),
    inspectedDocuments: items.filter((item) => item.targetKind === 'wiki-page').length,
    inspectedDrafts: items.filter((item) => item.targetKind === 'draft').length,
    inspectedInboxItems: items.filter((item) => item.targetKind === 'inbox').length,
    skippedItems: input.skippedItems,
    limited: input.limited || scan.nearDuplicateLimitReached,
    criteriaVersion: KNOWLEDGE_HEALTH_AUDIT_CRITERIA_VERSION,
    criteria: {
      exactDuplicateDigest: 'sha256-normalized-content',
      conditionAwareNoAutoMerge: true,
      nearDuplicateMethod: 'normalized-token-cjk-bigram-trigram-jaccard',
      nearDuplicateThreshold: KNOWLEDGE_HEALTH_NEAR_DUPLICATE_THRESHOLD,
      staleDaysThreshold: KNOWLEDGE_HEALTH_STALE_DAYS,
      indexHealthRetrievalOnly: true,
    },
  };
  return {
    reportVersion: KNOWLEDGE_HEALTH_AUDIT_VERSION,
    status,
    runAt: input.checkedAt,
    issues,
    summaries: {
      contradictions: breakdown.realConflicts,
      stale: breakdown.staleItems + breakdown.expiredItems,
      dangling: breakdown.brokenReferences + breakdown.isolatedPages,
      duplicates: breakdown.exactDuplicates + breakdown.nearDuplicates,
      provenanceGaps: breakdown.missingSources,
    },
    breakdown,
    checks,
    incompleteChecks,
    coverage,
    indexHealth: input.indexHealth,
  };
}
