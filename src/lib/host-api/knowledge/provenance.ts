import { invokeHost } from '../../host-api-client';
import type {
  KnowledgeGovernanceAuditPayload,
  KnowledgeGovernanceAuditReportPayload,
  KnowledgeGovernanceAuditReportResult,
  KnowledgeGovernanceResult,
  KnowledgeListGovernanceReceiptsResult,
  KnowledgeProvenancePayload,
  KnowledgeProvenanceResult,
  KnowledgeRecordReferencePayload,
} from '@shared/host-api/contract';

export const knowledgeProvenanceApi = {
  recordKnowledgeReference: (input: KnowledgeRecordReferencePayload): Promise<KnowledgeProvenanceResult> => (
    invokeHost('knowledge', 'recordKnowledgeReference', input)
  ),
  getProvenance: (input: KnowledgeProvenancePayload): Promise<KnowledgeProvenanceResult> => (
    invokeHost('knowledge', 'getProvenance', input)
  ),
  governanceAudit: (input?: KnowledgeGovernanceAuditPayload): Promise<KnowledgeGovernanceResult> => (
    invokeHost('knowledge', 'governanceAudit', input)
  ),
  getGovernanceAuditReport: (input?: KnowledgeGovernanceAuditReportPayload): Promise<KnowledgeGovernanceAuditReportResult> => (
    invokeHost('knowledge', 'getGovernanceAuditReport', input)
  ),
  listGovernanceReceipts: (): Promise<KnowledgeListGovernanceReceiptsResult> => (
    invokeHost('knowledge', 'listGovernanceReceipts')
  ),
} as const;
