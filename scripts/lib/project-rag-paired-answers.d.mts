import type { ResponsesReply } from './rsi-responses-provider.mjs';

export interface RagArtifactPin { path: string; digest: string }
export interface RagPairedAnswerSettings {
  model: 'ccs-ai/gpt-6.1-sol';
  expectedResponseModel: string;
  instructions: string;
  maxOutputTokens: number;
}
export interface RagPairedAnswerPlan {
  schema: 'RagPairedAnswerPlan/v1';
  actor: string;
  driven_by: 'agent';
  candidate: string;
  contextCandidate: string;
  contextReport: RagArtifactPin;
  createdAt: number;
  purpose: 'historical-adaptation-answer-diagnostic';
  executionProvenance: 'offline-dcs-replay';
  state: 'prepared-not-dispatched';
  settings: RagPairedAnswerSettings;
  slots: Array<{
    slotId: string;
    queryId: string;
    arm: string;
    packingFormat: 'full-v1' | 'source-deduplicated-v1';
    contextDigest: string;
    context: RagArtifactPin;
    request: RagArtifactPin;
    inputDigest: string;
    requestDigest: string;
  }>;
}
/** File-only preparation; repository callers use preparePairedAnswersFromRepository for candidate admission. */
export function preparePairedAnswerInputs(input: {
  reportPath: string;
  reportDigest: string;
  output: string;
  candidate: string;
  actor: string;
  settings: RagPairedAnswerSettings;
}): { plan: RagPairedAnswerPlan; pin: RagArtifactPin };
export function preparePairedAnswersFromRepository(repository: string, config: {
  reportPath: string;
  reportDigest: string;
  actor: string;
  settings: RagPairedAnswerSettings;
}, output: string): { plan: RagPairedAnswerPlan; pin: RagArtifactPin };
export function verifyPairedAnswerInputs(directory: string, pin: RagArtifactPin, expectedCandidate: string): RagPairedAnswerPlan;
export function readPairedAnswerArtifact<T = unknown>(directory: string, pin: RagArtifactPin): T;
export interface RagPairedResultReceipt {
  slotId: string;
  clientRequestId: string;
  status: string;
  startedAt: number;
  completedAt?: number;
  request: RagArtifactPin;
  response: RagArtifactPin | null;
  answer: RagArtifactPin | null;
}
export function verifyPairedAnswerResults(directory: string, manifestPin: RagArtifactPin,
  expectedPlanPin: RagArtifactPin, expectedCandidate: string, dispatch?: {
    pin: RagArtifactPin;
    runId: string;
    verify(receipt: RagPairedResultReceipt | null, slot: RagPairedAnswerPlan['slots'][number],
      response: ResponsesReply | null, raw: unknown): void;
  }): {
    schema: 'RagPairedAnswerReadback/v1';
    driven_by: 'agent';
    candidate: string;
    planDigest: string;
    providerEvidence: 'scripted-provider' | 'live-provider';
    rows: Array<{
      slotId: string;
      status: string;
      actualModel: string | null;
      usage: { inputTokens: number; outputTokens: number; totalTokens: number } | null;
      complete?: boolean;
    }>;
    status: 'complete' | 'partial';
    promotion: false;
  };
