import type { KnowledgeStore } from '../../openclaw_runtime/src/knowledge/sekb/knowledge-store.js';
import type { DistillationTool } from '../../openclaw_runtime/src/knowledge/sekb/distillation-tool.js';
import type { LearningAttempt } from '../../openclaw_runtime/src/knowledge/sekb/policy-learning.js';
import type { Principle } from '../../openclaw_runtime/src/knowledge/sekb/types.js';
import type { EvolutionDecision, EvolutionPlan, EvolutionValidation } from './rsi-candidate-evolution.mjs';
import type { ContextExpandDeps } from '../../openclaw_runtime/src/context-engine/context-folding/expand.js';

export type ConditionalExperienceCandidate = {
  schema: 'ConditionalExperienceCandidate/v1'; id: string; version: string; actor: string; driven_by: 'agent';
  kind: 'avoid-repeat-failure' | 'guide-new-attempt'; conditions: LearningAttempt['conditions'];
  action: LearningAttempt['action']; reason: string; scope: { familyId: string; environmentDigest: string };
  catalogCondition: LearningAttempt['applicability'];
  parent: { id: string; version: string } | null;
  sourceAttempts: Array<{ trajectoryId: string; identity: LearningAttempt['identity']; digest: string;
    handle: LearningAttempt['source']; result: LearningAttempt['result'] }>;
  counterexamples: Array<{ action: LearningAttempt['action']; conditions: LearningAttempt['conditions'];
    observations: LearningAttempt['observations']; result: LearningAttempt['result']; attemptDigest: string }>;
  independentSupport: number; status: 'staging'; productPromotion: 'requires-owner-acceptance';
};
export type ExperienceTransferCase = {
  id: string; originalTaskId: string; familyId: string; split: string;
  input: unknown; inputDigest: string; graderDigest: string; sourceGroups: string[];
};
export type ConditionalExperienceValidation = EvolutionDecision & {
  validationPlanId: string; validationPlanDigest: string; validationSourceDigest: string;
  validationEvidence: ConditionalEvolutionValidation;
};
export type ConditionalEvolutionValidation = {
  schema: 'ConditionalEvolutionValidation/v2'; evidenceKind: 'agent-scripted-control'; actor: string;
  baselineRuns: Array<{ caseId: string; repeat: number; trajectoryId: string }>;
  treatmentRuns: Array<{ caseId: string; repeat: number; trajectoryId: string }>;
};
export type ConditionalExperienceCohort = {
  schema: 'ConditionalExperienceCohort/v1'; driven_by: 'agent'; runId: string; planDigest: string;
  candidates: Array<{ id: string; version: string }>; selectorDigest: string; selectionRule: 'first-qualified-development-candidate';
};
export function registerConditionalExperienceCohort(store: KnowledgeStore, input: {
  runId: string; candidates: ConditionalExperienceCandidate[]; selectorDigest: string;
}): ConditionalExperienceCohort;
export function readConditionalExperienceCohort(store: KnowledgeStore, plan: EvolutionPlan,
  candidate: ConditionalExperienceCandidate): ConditionalExperienceCohort;
export function reopenConditionalValidation(store: KnowledgeStore, plan: EvolutionPlan, candidate: ConditionalExperienceCandidate,
  validation: ConditionalEvolutionValidation, deps: ContextExpandDeps): Promise<EvolutionValidation>;
export type FrozenExperienceTransfer = {
  schema: 'FrozenExperienceTransfer/v1'; id: string; actor: string; driven_by: 'agent';
  cases: ExperienceTransferCase[]; candidates: ConditionalExperienceCandidate[]; decisions: Array<ConditionalExperienceValidation | null>;
  selectedCandidate: { id: string; version: string } | null; selectorDigest: string; graderDigest: string;
  library: Principle[]; libraryDigest: string; ownerLibraryDigest: string; digest: string;
  selectionRule: 'first-qualified-development-candidate'; writeback: false;
};
export function experiencePolicyDigest(value: unknown): string;
export function frozenPolicy(): EvolutionPlan['policy'];
export function validatePlan(plan: EvolutionPlan): void;
export function validationDecision(plan: EvolutionPlan, candidate: { id: string; version: string }, validation: EvolutionValidation): EvolutionDecision;
export function experienceLibraryDigest(library: readonly Principle[]): string;
export function generateConditionalExperience(store: KnowledgeStore, input: {
  id: string; actor: string; kind: string; reason: string; attemptTrajectoryIds: string[]; parent?: { id: string; version: string };
}, reopen: (attempt: LearningAttempt) => Promise<LearningAttempt>): Promise<ConditionalExperienceCandidate>;
export function readConditionalExperienceCandidate(store: KnowledgeStore, candidate: ConditionalExperienceCandidate): ConditionalExperienceCandidate;
export function readConditionalExperienceLineageSources(store: KnowledgeStore, candidate: ConditionalExperienceCandidate): ConditionalExperienceCandidate['sourceAttempts'];
export function readAcceptedConditionalExperience(store: KnowledgeStore, candidate: ConditionalExperienceCandidate): Principle;
export function verifyConditionalExperiencePlan(store: KnowledgeStore, candidate: ConditionalExperienceCandidate,
  plan: import('./rsi-candidate-evolution.mjs').EvolutionPlan): void;
export function compareConditionalExperiences(store: KnowledgeStore, left: ConditionalExperienceCandidate, right: ConditionalExperienceCandidate): { mergeable: boolean; reason: string };
export function confirmConditionalExperience(store: KnowledgeStore, distiller: DistillationTool, candidate: ConditionalExperienceCandidate,
  options: { sessionId: string; actor: string }, reopen: (source: ConditionalExperienceCandidate['sourceAttempts'][number]) => Promise<LearningAttempt>,
  deps: ContextExpandDeps): Promise<string>;
export function recordConditionalValidation(store: KnowledgeStore, candidate: ConditionalExperienceCandidate,
  decision: ConditionalExperienceValidation, deps: ContextExpandDeps): Promise<ConditionalExperienceValidation>;
export function verifyExperienceSplit(cases: ExperienceTransferCase[]): void;
export function freezeExperienceTransfer(store: KnowledgeStore, input: {
  id: string; actor: string; cases: ExperienceTransferCase[]; candidates: ConditionalExperienceCandidate[]; selectorDigest: string; graderDigest: string;
}, deps?: ContextExpandDeps): Promise<FrozenExperienceTransfer>;
export function withFrozenExperienceTransfer<T>(store: KnowledgeStore, manifest: FrozenExperienceTransfer,
  input: { caseId: string; arm: string; runId: string },
  execute: (view: { task: ExperienceTransferCase; library: readonly Principle[]; writeback: false; cacheNamespace: string }) => Promise<T> | T,
  deps?: ContextExpandDeps): Promise<{
    result: { status: string; contamination: boolean; libraryBefore: string; libraryAfter: string }; output: T;
  }>;
export function createTaskLocalExperienceLibrary(store: KnowledgeStore, originalTaskId: string): {
  read(): ConditionalExperienceCandidate[]; add(candidate: ConditionalExperienceCandidate, beforeOrdinal: number): void;
};
