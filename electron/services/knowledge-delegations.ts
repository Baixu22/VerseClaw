import type {
  KnowledgeDelegationToolMatrixResult,
  KnowledgeDelegation,
  KnowledgeDelegationAction,
  KnowledgeListDelegationsPayload,
  KnowledgeCreateDelegationPayload,
  KnowledgeRevokeDelegationPayload,
} from '@shared/host-api/contract';
import type { CompleteHostServiceRegistry } from '../main/ipc/host-contract';
import { isRecord } from './payload-utils';
import { withKnowledgeWriteLock } from './knowledge-write-lock';

type DelegationStoreDocument = {
  delegations: KnowledgeDelegation[];
};

const VALID_ACTIONS = new Set<KnowledgeDelegationAction>([
  'source-set.create',
  'source-set.update',
  'source-set.delete',
  'draft.create',
  'draft.update',
  'draft.review',
  'proposal.create',
  'proposal.apply',
]);

export const KNOWLEDGE_DELEGATION_TOOL_MATRIX = [
  {
    action: 'source-set.create', hostRoute: 'knowledge.saveSourceSet', effect: 'knowledge-write',
    requiresDelegation: false, delegatable: true, sideEffects: ['source-set-record', 'audit-event'],
  },
  {
    action: 'source-set.update', hostRoute: 'knowledge.saveSourceSet', effect: 'knowledge-write',
    requiresDelegation: false, delegatable: true, sideEffects: ['source-set-record', 'audit-event'],
  },
  {
    action: 'source-set.delete', hostRoute: 'knowledge.deleteSourceSet', effect: 'knowledge-write',
    requiresDelegation: false, delegatable: true, sideEffects: ['source-set-record', 'audit-event'],
  },
  {
    action: 'draft.create', hostRoute: 'knowledge.createDraft', effect: 'knowledge-write',
    requiresDelegation: false, delegatable: true, sideEffects: ['draft-record', 'audit-event'],
  },
  {
    action: 'draft.update', hostRoute: 'knowledge.updateDraft', effect: 'knowledge-write',
    requiresDelegation: false, delegatable: true, sideEffects: ['draft-record', 'audit-event'],
  },
  {
    action: 'draft.review', hostRoute: 'knowledge.reviewDraft', effect: 'knowledge-write',
    requiresDelegation: false, delegatable: true, sideEffects: ['draft-record', 'proposal-record', 'audit-event'],
  },
  {
    action: 'proposal.create', hostRoute: 'knowledge.proposeChange', effect: 'knowledge-write',
    requiresDelegation: false, delegatable: true, sideEffects: ['proposal-record', 'audit-event'],
  },
  {
    action: 'proposal.apply', hostRoute: 'knowledge.applyReviewedChange', effect: 'knowledge-write',
    requiresDelegation: true, delegatable: true,
    sideEffects: ['wiki-effect', 'draft-record', 'proposal-record', 'wiki-provenance', 'operation-journal', 'receipt-result', 'audit-event'],
  },
  {
    action: 'inbox.promote', hostRoute: 'knowledge.promoteInboxItemToDraft', effect: 'knowledge-write',
    requiresDelegation: false, delegatable: false,
    sideEffects: ['inbox-state', 'draft-record', 'proposal-record', 'draft-provenance', 'audit-event'],
  },
] as const;

let delegationStoreInstance: import('electron-store').default<DelegationStoreDocument> | null = null;

async function getDelegationStore() {
  if (!delegationStoreInstance) {
    const Store = (await import('electron-store')).default;
    delegationStoreInstance = new Store<DelegationStoreDocument>({
      name: 'knowledge-delegations',
      defaults: { delegations: [] },
    });
  }
  return delegationStoreInstance;
}

function normalizeDelegation(value: unknown): KnowledgeDelegation[] {
  if (!isRecord(value)) return [];
  const id = typeof value.id === 'string' ? value.id : undefined;
  const workspaceId = typeof value.workspaceId === 'string' ? value.workspaceId : undefined;
  const objectId = typeof value.objectId === 'string' ? value.objectId : undefined;
  const action = typeof value.action === 'string' && VALID_ACTIONS.has(value.action as KnowledgeDelegationAction)
    ? value.action as KnowledgeDelegationAction : undefined;
  const issuedAt = typeof value.issuedAt === 'string' ? value.issuedAt : undefined;
  const expiresAt = typeof value.expiresAt === 'string' ? value.expiresAt : undefined;
  if (!id || !workspaceId || !objectId || !action || !issuedAt || !expiresAt) return [];
  return [{
    id,
    workspaceId,
    objectId,
    action,
    ...(typeof value.principalId === 'string' ? { principalId: value.principalId.trim() } : {}),
    issuedAt,
    expiresAt,
    ...(typeof value.revokedAt === 'string' ? { revokedAt: value.revokedAt } : {}),
  }];
}

async function readDelegations(): Promise<KnowledgeDelegation[]> {
  try {
    const store = await getDelegationStore();
    const raw = store.get('delegations');
    return Array.isArray(raw) ? raw.flatMap(normalizeDelegation) : [];
  } catch {
    return [];
  }
}

async function writeDelegations(delegations: KnowledgeDelegation[]): Promise<void> {
  const store = await getDelegationStore();
  store.set('delegations', delegations);
}

export async function readKnowledgeDelegation(id: string): Promise<KnowledgeDelegation | null> {
  return (await readDelegations()).find(delegation => delegation.id === id) ?? null;
}

export async function listKnowledgeDelegations(workspaceId?: string): Promise<KnowledgeDelegation[]> {
  const delegations = await readDelegations();
  return workspaceId ? delegations.filter(delegation => delegation.workspaceId === workspaceId) : delegations;
}

function createDelegationId(): string {
  return `kdel_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export async function createKnowledgeDelegation(input: {
  workspaceId: string;
  objectId: string;
  action: KnowledgeDelegationAction;
  principalId: string;
  expiresAt: string;
}): Promise<KnowledgeDelegation> {
  const issuedAt = new Date().toISOString();
  const delegation: KnowledgeDelegation = {
    id: createDelegationId(),
    workspaceId: input.workspaceId,
    objectId: input.objectId,
    action: input.action,
    principalId: input.principalId,
    issuedAt,
    expiresAt: input.expiresAt,
  };
  await writeDelegations([delegation, ...(await readDelegations())]);
  return delegation;
}

export async function revokeKnowledgeDelegation(input: {
  workspaceId: string;
  delegationId: string;
}): Promise<KnowledgeDelegation | null> {
  const delegations = await readDelegations();
  let revoked: KnowledgeDelegation | null = null;
  const next = delegations.map(delegation => {
    if (delegation.id === input.delegationId && delegation.workspaceId === input.workspaceId && !delegation.revokedAt) {
      revoked = { ...delegation, revokedAt: new Date().toISOString() };
      return revoked;
    }
    return delegation;
  });
  if (!revoked) return null;
  await writeDelegations(next);
  return revoked;
}

export type DelegationCheckInput = {
  delegationId: string;
  workspaceId?: string | null;
  objectId: string;
  action: KnowledgeDelegationAction;
  principalId?: string | null;
};

export type DelegationCheckResult =
  | { allowed: true; delegation: KnowledgeDelegation }
  | { allowed: false; reason: string };

export function isActiveKnowledgeDelegation(
  delegation: KnowledgeDelegation,
  nowMs = Date.now(),
): boolean {
  const issuedAt = Date.parse(delegation.issuedAt);
  const expiresAt = Date.parse(delegation.expiresAt);
  return !delegation.revokedAt
    && Boolean(delegation.principalId?.trim())
    && Number.isFinite(issuedAt)
    && Number.isFinite(expiresAt)
    && issuedAt <= nowMs
    && expiresAt > nowMs;
}

/** Final object/action/workspace/expiry/principal check before a delegated Knowledge write. */
export async function checkKnowledgeDelegation(input: DelegationCheckInput): Promise<DelegationCheckResult> {
  const delegation = await readKnowledgeDelegation(input.delegationId);
  if (!delegation) return { allowed: false, reason: 'delegation_not_found' };
  if (delegation.revokedAt) return { allowed: false, reason: 'delegation_revoked' };
  const nowMs = Date.now();
  const issuedAt = Date.parse(delegation.issuedAt);
  const expiresAt = Date.parse(delegation.expiresAt);
  if (!Number.isFinite(issuedAt) || !Number.isFinite(expiresAt)) {
    return { allowed: false, reason: 'delegation_invalid_period' };
  }
  if (expiresAt <= nowMs) return { allowed: false, reason: 'delegation_expired' };
  if (issuedAt > nowMs) return { allowed: false, reason: 'delegation_not_yet_valid' };
  if (typeof input.workspaceId !== 'string' || !input.workspaceId.trim() || delegation.workspaceId !== input.workspaceId) {
    return { allowed: false, reason: 'delegation_workspace_mismatch' };
  }
  if (delegation.action !== input.action) return { allowed: false, reason: 'delegation_action_mismatch' };
  if (delegation.objectId !== input.objectId) return { allowed: false, reason: 'delegation_object_mismatch' };
  const principalId = typeof input.principalId === 'string' ? input.principalId.trim() : '';
  if (!delegation.principalId?.trim() || !principalId) {
    return { allowed: false, reason: 'delegation_principal_required' };
  }
  if (delegation.principalId !== principalId) {
    return { allowed: false, reason: 'delegation_principal_mismatch' };
  }
  return { allowed: true, delegation };
}

export function createKnowledgeDelegationsApi(): CompleteHostServiceRegistry['knowledge'] {
  return {
    delegationToolEffects: async (): Promise<KnowledgeDelegationToolMatrixResult> => ({
      success: true,
      toolEffects: KNOWLEDGE_DELEGATION_TOOL_MATRIX.map(entry => ({ ...entry })),
    }),
    listDelegations: async (payload: unknown) => {
      const body: Partial<KnowledgeListDelegationsPayload> = isRecord(payload) ? payload : {};
      const workspaceId = typeof body.workspaceId === 'string' ? body.workspaceId : undefined;
      const includeRevoked = body.includeRevoked === true;
      const delegations = await listKnowledgeDelegations(workspaceId);
      return {
        success: true,
        delegations: delegations.filter(delegation => includeRevoked || isActiveKnowledgeDelegation(delegation)),
      };
    },
    createDelegation: async (payload: unknown) => withKnowledgeWriteLock(async () => {
      const body: Partial<KnowledgeCreateDelegationPayload> = isRecord(payload) ? payload : {};
      const workspaceId = typeof body.workspaceId === 'string' ? body.workspaceId.trim() : '';
      const objectId = typeof body.objectId === 'string' ? body.objectId.trim() : '';
      const action = typeof body.action === 'string' && VALID_ACTIONS.has(body.action as KnowledgeDelegationAction)
        ? body.action as KnowledgeDelegationAction : undefined;
      const expiresAt = typeof body.expiresAt === 'string' ? body.expiresAt : undefined;
      const principalId = typeof body.principalId === 'string' && body.principalId.trim() ? body.principalId.trim() : undefined;
      const expiresAtMs = expiresAt ? Date.parse(expiresAt) : Number.NaN;
      if (!principalId) return { success: false, error: 'delegation_principal_required' };
      if (!workspaceId || !objectId || !action || !expiresAt || !Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now()) {
        return { success: false, error: 'workspaceId, objectId, action, and a future expiresAt are required' };
      }
      const delegation = await createKnowledgeDelegation({ workspaceId, objectId, action, principalId, expiresAt });
      return { success: true, delegation };
    }),
    revokeDelegation: async (payload: unknown) => withKnowledgeWriteLock(async () => {
      const body: Partial<KnowledgeRevokeDelegationPayload> = isRecord(payload) ? payload : {};
      const workspaceId = typeof body.workspaceId === 'string' ? body.workspaceId.trim() : '';
      const delegationId = typeof body.id === 'string' ? body.id.trim() : '';
      if (!workspaceId || !delegationId) return { success: false, error: 'workspaceId and id are required' };
      const delegation = await revokeKnowledgeDelegation({ workspaceId, delegationId });
      return delegation ? { success: true, delegation } : { success: false, error: 'delegation not found or already revoked' };
    }),
  } as unknown as CompleteHostServiceRegistry['knowledge'];
}
