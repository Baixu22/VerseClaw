import type { TaskModelCall } from './trace.js';
import type { SessionContextBackendClass, SessionContextCompactionOwner } from '../types/session-effective-policy.js';

export const CONTEXT_SELECTION_REASONS = [
  'collected', 'applied', 'duplicate', 'empty', 'budget-truncate', 'budget-drop',
  'flag-off', 'kill-switch', 'retired', 'stale-history', 'skip-channel',
] as const;

/** Metadata from one original request; source content and trust remain with their owners. */
export type TaskContextObservation = {
  schema: 1;
  callId: string;
  requestId: string;
  runId: string;
  sessionKey: string;
  attemptIndex: number;
  modelCallIndex: number;
  projectionDigest: string;
  budgetDigest: string;
  wireDigests: string[];
  backend: null | { kind: SessionContextBackendClass; compactionOwner: SessionContextCompactionOwner };
  budget: { unit: 'characters'; limit: number; requested: number; applied: number; remaining: number };
  workingView: null | { operationId: string; revision: number; digest: string;
    taskNodeId: string; taskRevision: number; generation: string; epoch: number;
    pins: Array<{ itemId: string; revision: string; digest: string }>; omittedPins: number };
  sources: Array<{ sourceId: string; reason: typeof CONTEXT_SELECTION_REASONS[number]; requestedChars: number; appliedChars: number }>;
  omittedSources: number;
};

/** Validate against the captured call, including late settlement after an owner handoff. */
export function normalizeTaskContextObservation(value: TaskContextObservation, call: TaskModelCall): TaskContextObservation {
  const text = (input: unknown, max = 512): string => {
    if (typeof input !== 'string' || !input || input.length > max || /[\r\n\0]/u.test(input))
      throw new Error('TASK_CONTEXT_METADATA_INVALID');
    return input;
  };
  const count = (input: unknown): number => {
    if (typeof input !== 'number' || !Number.isSafeInteger(input) || input < 0)
      throw new Error('TASK_CONTEXT_COUNT_INVALID');
    return input;
  };
  const digest = (input: unknown): string => {
    if (typeof input !== 'string' || !/^(sha256:)?[a-f0-9]{64}$/u.test(input))
      throw new Error('TASK_CONTEXT_DIGEST_INVALID');
    return input;
  };
  if (!value || value.schema !== 1 || value.callId !== call.callId || value.runId !== call.runId || value.sessionKey !== call.credential.sessionKey ||
      value.attemptIndex !== (call.attemptIndex ?? 0)) throw new Error('TASK_CONTEXT_CALL_MISMATCH');
  if (!Array.isArray(value.sources) || value.sources.length > 32 || !Array.isArray(value.wireDigests) || value.wireDigests.length > 8 ||
      value.budget?.unit !== 'characters') throw new Error('TASK_CONTEXT_METADATA_INVALID');
  const view = value.workingView;
  if (view && (view.taskNodeId !== call.credential.taskNodeId || view.taskRevision !== call.taskRevision ||
    view.generation !== call.credential.generation || view.epoch !== call.credential.epoch)) throw new Error('TASK_CONTEXT_OWNER_MISMATCH');
  if (value.backend && (!['host-editable', 'native-compaction', 'opaque', 'unknown'].includes(value.backend.kind) ||
    !['host', 'context-engine', 'native-backend', 'unknown'].includes(value.backend.compactionOwner))) throw new Error('TASK_CONTEXT_BACKEND_INVALID');
  if (view && (!Array.isArray(view.pins) || view.pins.length > 32)) throw new Error('TASK_CONTEXT_METADATA_INVALID');
  return { schema: 1, callId: text(value.callId), requestId: text(value.requestId), runId: text(value.runId), sessionKey: text(value.sessionKey),
    attemptIndex: count(value.attemptIndex), modelCallIndex: count(value.modelCallIndex),
    projectionDigest: digest(value.projectionDigest), budgetDigest: digest(value.budgetDigest),
    wireDigests: [...new Set(value.wireDigests.map(digest))],
    backend: value.backend ? { kind: value.backend.kind, compactionOwner: value.backend.compactionOwner } : null,
    budget: { unit: 'characters', limit: count(value.budget.limit), requested: count(value.budget.requested),
      applied: count(value.budget.applied), remaining: count(value.budget.remaining) },
    workingView: view ? { operationId: text(view.operationId), revision: count(view.revision), digest: digest(view.digest),
      taskNodeId: text(view.taskNodeId), taskRevision: count(view.taskRevision), generation: text(view.generation), epoch: count(view.epoch),
      pins: view.pins.map(pin => ({ itemId: text(pin.itemId), revision: text(pin.revision), digest: digest(pin.digest) })),
      omittedPins: count(view.omittedPins) } : null,
    sources: value.sources.map(source => {
      if (!CONTEXT_SELECTION_REASONS.includes(source.reason)) throw new Error('TASK_CONTEXT_REASON_INVALID');
      return { sourceId: text(source.sourceId), reason: source.reason,
        requestedChars: count(source.requestedChars), appliedChars: count(source.appliedChars) };
    }), omittedSources: count(value.omittedSources) };
}
