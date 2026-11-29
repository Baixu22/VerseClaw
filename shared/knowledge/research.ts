import type { SourceRefV2 } from './owner-read-contract.js';
import type { RetainedEvidenceManifestV1 } from './packing.js';
import type { RetrievalGeneration, RetrievalLaneReceipt, RetrievalResultV2, RetrievalSpendUsage } from './retrieval.js';

export type ResearchScope = Readonly<{
  fingerprint: string;
  workspaceId?: string;
  sessionKey?: string;
  sessionId?: string;
  corpus: 'wiki' | 'memory' | 'all';
}>;
export type ResearchBudget = Readonly<{
  deadlineAtMs: number;
  maxRounds: number;
  maxQueries: number;
  maxPlanningModelCalls: number;
  maxPlanningTokens: number;
  maxCostUsd: number;
  maxEvidenceTokens: number;
  maxEvidenceChars: number;
  maxSources: number;
  graphMaxHops: number;
  graphMaxNodes: number;
  graphMaxEdges: number;
}>;
export type ResearchPlanV1 = Readonly<{
  schema: 'ResearchPlan/v1';
  requestId: string;
  query: string;
  scope: ResearchScope;
  budget: ResearchBudget;
  questions: readonly string[];
}>;
export type EvidenceGapV1 = {
  schema: 'EvidenceGap/v1';
  question: string;
  reason: string;
};
export type ResearchEvidence = {
  id: string;
  lookup: string;
  title: string;
  content: string;
  contentDigest: string;
  sourceRef: SourceRefV2;
  conflictGroupId?: string;
  updatedAt?: string;
  truncated?: boolean;
};
export type ResearchQuote = { sourceId: string; quote: string };
export type ResearchSupport = {
  runId: string;
  verdicts: Array<{ index: number; status: 'supported' | 'unsupported' | 'uncertain'; reason: string }>;
};
export type ResearchReview = {
  queries: string[];
  coverage: Array<ResearchQuote & { question: string; answer?: string;
    semanticSupport?: { status: 'supported'; runId: string; reason: string } }>;
  inferences: string[];
  conflicts: Array<{ description: string; citations: ResearchQuote[] }>;
  gaps: string[];
};
export type ResearchRetrievalTraceV1 = {
  route: 'wiki.retrieve' | 'wiki.search';
  status: RetrievalResultV2<unknown>['status'] | 'unknown';
  effectiveProfile?: RetrievalResultV2<unknown>['effectiveProfile'];
  planId?: string;
  generations?: readonly RetrievalGeneration[];
  lanes?: RetrievalLaneReceipt[];
  fallbackReasons?: string[];
  receiptId?: string;
  receiptStatus?: 'recorded' | 'unavailable';
};
export type ResearchStepTraceV1 = {
  schema: 'ResearchStepTrace/v1';
  origin: 'request' | 'decomposed-question' | 'planner' | 'source-link';
  parentRound?: number;
  parentSourceId?: string;
  linkDepth: number;
  newSourceIds: string[];
  retrieval?: ResearchRetrievalTraceV1;
  dcsManifestTurnIds: string[];
  dcsRetainedSourceIds: string[];
  supportVerdicts: Array<{
    question: string;
    sourceId: string;
    runId: string;
    status: 'supported' | 'unsupported' | 'uncertain';
  }>;
  gapsBefore: EvidenceGapV1[];
  stopReason?: ResearchStopReason;
};
export type ResearchStepV1 = {
  schema: 'ResearchStep/v1';
  round: number;
  query: string;
  status: 'complete' | 'partial' | 'cancelled';
  newEvidence: number;
  /** Cumulative owner-verified sources available after this step. */
  sourceIds: string[];
  trace?: ResearchStepTraceV1;
};
export type ResearchStopReason = 'covered' | 'no-new-evidence' | 'repeated-query' | 'queries-exhausted'
  | 'round-budget' | 'query-budget' | 'evidence-budget' | 'deadline' | 'cancelled' | 'scope-changed' | 'unavailable';
export type ResearchResultV1 = {
  schema: 'ResearchResult/v1';
  actor: 'knowledge-research';
  driven_by: 'agent';
  realHumanEvidence: false;
  plan: ResearchPlanV1;
  status: 'running' | 'complete' | 'partial' | 'cancelled' | 'unavailable';
  phase: 'retrieving' | 'planning' | 'finished';
  stopReason?: ResearchStopReason;
  steps: ResearchStepV1[];
  evidence: ResearchEvidence[];
  coverage: ResearchReview['coverage'];
  inferences: string[];
  conflicts: ResearchReview['conflicts'];
  gaps: EvidenceGapV1[];
  graph: { nodes: string[]; edges: Array<{ sourceId: string; lookup: string; depth: number }>; truncated: boolean };
  usage: {
    queries: number;
    rounds: number;
    planningModelCalls: number;
    reservedPlanningTokens: number;
    reservedCostUsd: number;
    actualPlanningTokens: number | null;
    actualCostUsd: number | null;
    remoteRetrieval?: RetrievalSpendUsage;
    evidenceTokens: number;
    evidenceChars: number;
  };
  retainedEvidence: RetainedEvidenceManifestV1[];
};
export type KnowledgeResearchPayload = {
  requestId: string;
  query: string;
  corpus?: ResearchScope['corpus'];
  workspaceId?: string;
  sessionKey?: string;
};
export type KnowledgeResearchRequestPayload = Omit<KnowledgeResearchPayload, 'query' | 'corpus'>;
export type KnowledgeResearchResult = { success: boolean; error?: string; research?: ResearchResultV1 };
