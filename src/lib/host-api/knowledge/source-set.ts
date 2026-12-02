import { invokeHost } from '../../host-api-client';
import type {
  KnowledgeMaterialRequest, KnowledgeMaterialPreviewResult, KnowledgeMaterialSaveResult,
  KnowledgeCreateDelegationPayload,
  KnowledgeAnswerFromSourceSetPayload,
  KnowledgeCreateDraftPayload,
  KnowledgeAnswerFromSourceSetResult,
  KnowledgeCreateArtifactDraftPayload,
  KnowledgeDeleteSourceSetPayload,
  KnowledgeDraftResult,
  KnowledgeListSourceSetsResult,
  KnowledgeListDelegationsPayload,
  KnowledgeListDelegationsResult,
  KnowledgeDelegationResult,
  KnowledgeDelegationToolMatrixResult,
  KnowledgeRevokeDelegationPayload,
  KnowledgeUpdateDraftPayload,
  KnowledgeReviewDraftPayload,
  KnowledgeSaveSourceSetPayload,
  KnowledgeSourceSetResult,
  HostSuccess,
} from '@shared/host-api/contract';

export const knowledgeSourceSetApi = {
  listSourceSets: (): Promise<KnowledgeListSourceSetsResult> => invokeHost('knowledge', 'listSourceSets'),
  saveSourceSet: (input: KnowledgeSaveSourceSetPayload): Promise<KnowledgeSourceSetResult> => (
    invokeHost('knowledge', 'saveSourceSet', input)
  ),
  deleteSourceSet: (input: KnowledgeDeleteSourceSetPayload): Promise<HostSuccess> => (
    invokeHost('knowledge', 'deleteSourceSet', input)
  ),
  listDelegations: (input?: KnowledgeListDelegationsPayload): Promise<KnowledgeListDelegationsResult> => (
    invokeHost('knowledge', 'listDelegations', input ?? {})
  ),
  createDelegation: (input: KnowledgeCreateDelegationPayload): Promise<KnowledgeDelegationResult> => (
    invokeHost('knowledge', 'createDelegation', input)
  ),
  revokeDelegation: (input: KnowledgeRevokeDelegationPayload): Promise<KnowledgeDelegationResult> => (
    invokeHost('knowledge', 'revokeDelegation', input)
  ),
  delegationToolEffects: (): Promise<KnowledgeDelegationToolMatrixResult> => (
    invokeHost('knowledge', 'delegationToolEffects')
  ),
  answerFromSourceSet: (
    input: KnowledgeAnswerFromSourceSetPayload,
  ): Promise<KnowledgeAnswerFromSourceSetResult> => (
    invokeHost('knowledge', 'answerFromSourceSet', input)
  ),
  previewSelectedMaterial: (input: KnowledgeMaterialRequest): Promise<KnowledgeMaterialPreviewResult> =>
    invokeHost('knowledge', 'previewSelectedMaterial', input),
  saveSelectedMaterial: (input: KnowledgeMaterialRequest & { previewDigest: string }): Promise<KnowledgeMaterialSaveResult> =>
    invokeHost('knowledge', 'saveSelectedMaterial', input),
  createArtifactDraft: (input: KnowledgeCreateArtifactDraftPayload): Promise<KnowledgeDraftResult> => (
    invokeHost('knowledge', 'createArtifactDraft', input)
  ),
  createDraft: (input: KnowledgeCreateDraftPayload): Promise<KnowledgeDraftResult> => (
    invokeHost('knowledge', 'createDraft', input)
  ),
  updateDraft: (input: KnowledgeUpdateDraftPayload): Promise<KnowledgeDraftResult> => (
    invokeHost('knowledge', 'updateDraft', input)
  ),
  reviewDraft: (input: KnowledgeReviewDraftPayload): Promise<KnowledgeDraftResult> => (
    invokeHost('knowledge', 'reviewDraft', input)
  ),
} as const;
