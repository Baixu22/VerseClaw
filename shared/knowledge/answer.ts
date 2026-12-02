import type { SourceRefV2 } from './owner-read-contract.js';

export type KnowledgeAnswerMode = 'strict' | 'open';
export type EvidenceStatusV2 = {
  schema: 'EvidenceStatus/v2';
  exactQuote: 'verified' | 'not-applicable';
  sourcePin: 'verified' | 'not-applicable';
  semanticSupport: 'supported' | 'unsupported' | 'uncertain' | 'unverified' | 'not-applicable';
  verifier?: { actor: 'knowledge-claim-support'; driven_by: 'agent'; runId: string; reason: string };
};
export type CitationV2 = {
  schema: 'Citation/v2';
  sourceId: string;
  quote: string;
  sourceRef: SourceRefV2;
  sourceDigest: string;
  chunkDigest: string;
  quoteDigest: string;
};
export type AnswerClaimV1 = {
  schema: 'AnswerClaim/v1';
  kind: 'source' | 'general' | 'inference';
  text: string;
  citations: CitationV2[];
  evidenceStatus: EvidenceStatusV2;
};

export type FactCellStatus =
  | 'present'
  | 'explicit_zero'
  | 'explicit_prohibition'
  | 'not_mentioned'
  | 'not_found_in_read_range'
  | 'conflict'
  | 'incomplete'
  | 'not_read'
  | 'unverified'
  | 'denied';

export type TemporaryFactQuote = { text: string; start: number; end: number };

export type FactValueStatus = 'present' | 'explicit_zero' | 'explicit_prohibition' | 'conflict' | 'unverified';

export type FactValueEntry = {
  status?: FactValueStatus;
  rawValue: string;
  normalizedValue: string;
  unit?: string;
  normalizedUnit?: string;
  conversionNote?: string;
  subject: string;
  condition?: string;
  citations: CitationV2[];
  temporaryQuote?: TemporaryFactQuote;
  evidenceStatus: EvidenceStatusV2;
};

export type FactTableCellV1 = {
  schema: 'FactTableCell/v1';
  field: string;
  subject: string;
  condition?: string;
  status: FactCellStatus;
  rawValue: string | null;
  normalizedValue: string | null;
  unit?: string;
  normalizedUnit?: string;
  conversionNote?: string;
  values?: FactValueEntry[];
  citations: CitationV2[];
  evidenceStatus: EvidenceStatusV2;
  missingReason?: string;
};

export type FactTableCoverageV1 = {
  enumeratedCount: number;
  readCount: number;
  skippedCount: number;
  truncatedCount: number;
  complete: boolean;
  temporarySelection?: boolean;
};

export type FactTableMetricsV1 = {
  requestedFieldCount: number;
  coveredFieldCount: number;
  supportedFieldCount: number;
  traceableCellCount: number;
  fieldCoverage: number | null;
  traceability: number | null;
};

export type FactTableV1 = {
  schema: 'FactTable/v1';
  requestedFields: string[];
  cells: FactTableCellV1[];
  coverage: FactTableCoverageV1;
  metrics: FactTableMetricsV1;
  previewOnly: true;
};
