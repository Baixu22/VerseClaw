import {
  claimPendingLongTaskUserMessages,
  clearLongTaskUserQueue,
  countLongTaskQueuedMessages,
  enqueueLongTaskUserMessage,
  markLongTaskUserMessagesDrained,
  markLongTaskUserMessagesFailed,
  restoreLongTaskUserMessages,
  type LongTaskQueuedUserMessage,
} from "./long-task-control/store.js";
import { normalizeSessionReferenceInputs, type SessionReferenceInput } from '../../../shared/types/session-reference.js';

/** Captured by authenticated chat.send; stored with the existing queue owner. */
export type QueuedSessionReferenceRead = {
  references: SessionReferenceInput[];
  senderGeneration: string;
  canRead: boolean;
};

export type QueuedUserMessage = {
  id: string;
  text: string;
  sessionKey: string;
  agentId?: string;
  workspaceId?: string;
  taskLedgerRootId?: string;
  enqueuedAt: number;
  source: string;
  attempts?: number;
  lastError?: string;
  referenceRead?: QueuedSessionReferenceRead;
};

type QueueDrainCallback = (sessionKey: string) => Promise<void>;
let drainCallback: QueueDrainCallback | undefined;

function toQueuedUserMessage(entry: LongTaskQueuedUserMessage): QueuedUserMessage {
  const source = entry.payload.referenceRead as Partial<QueuedSessionReferenceRead> | undefined;
  const referenceRead = source && typeof source.senderGeneration === 'string'
    ? { references: normalizeSessionReferenceInputs(source.references), senderGeneration: source.senderGeneration, canRead: source.canRead === true }
    : undefined;
  return {
    id: entry.id,
    text: entry.text,
    sessionKey: entry.sessionKey,
    ...(entry.agentId ? { agentId: entry.agentId } : {}),
    ...(entry.workspaceId ? { workspaceId: entry.workspaceId } : {}),
    ...(entry.taskLedgerRootId ? { taskLedgerRootId: entry.taskLedgerRootId } : {}),
    enqueuedAt: entry.enqueuedAt,
    source: entry.source,
    attempts: entry.attempts,
    ...(entry.lastError ? { lastError: entry.lastError } : {}),
    ...(referenceRead ? { referenceRead } : {}),
  };
}

/** Register the drain callback called after an active run clears. */
export function setQueueDrainCallback(fn: QueueDrainCallback): void {
  drainCallback = fn;
}

export function triggerQueueDrain(sessionKey: string | undefined): void {
  if (!sessionKey || !drainCallback || peekUserMessageCount(sessionKey) === 0) return;
  void drainCallback(sessionKey).catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    failDrainingUserMessages(sessionKey, message);
  });
}

export function enqueueUserMessage(
  sessionKey: string,
  msg: {
    text: string;
    agentId?: string;
    workspaceId?: string;
    taskLedgerRootId?: string;
    source?: string;
    idempotencyKey?: string;
    referenceRead?: QueuedSessionReferenceRead;
  },
): QueuedUserMessage {
  return toQueuedUserMessage(
    enqueueLongTaskUserMessage({
      sessionKey,
      text: msg.text,
      agentId: msg.agentId,
      workspaceId: msg.workspaceId,
      taskLedgerRootId: msg.taskLedgerRootId,
      source: msg.source,
      idempotencyKey: msg.idempotencyKey,
      ...(msg.referenceRead ? { payload: { referenceRead: msg.referenceRead } } : {}),
    }),
  );
}

/**
 * Claims pending messages for drain by moving them to `draining`.
 * Call `completeDrainedUserMessages`, `restoreDrainingUserMessages`, or
 * `failDrainingUserMessages` after the delivery attempt settles.
 */
export function drainUserMessages(sessionKey: string): QueuedUserMessage[] {
  return claimPendingLongTaskUserMessages(sessionKey).map(toQueuedUserMessage);
}

export function completeDrainedUserMessages(messages: QueuedUserMessage[]): void {
  markLongTaskUserMessagesDrained(messages.map((message) => message.id));
}

export function restoreDrainingUserMessages(messages: QueuedUserMessage[], reason: string): void {
  restoreLongTaskUserMessages(messages.map((message) => message.id), reason);
}

export function failDrainingUserMessages(
  messagesOrSessionKey: QueuedUserMessage[] | string,
  error: string,
): void {
  if (typeof messagesOrSessionKey === "string") {
    const messages = drainUserMessages(messagesOrSessionKey);
    markLongTaskUserMessagesFailed(messages.map((message) => message.id), error);
    return;
  }
  markLongTaskUserMessagesFailed(messagesOrSessionKey.map((message) => message.id), error);
}

export function peekUserMessageCount(sessionKey: string): number {
  return countLongTaskQueuedMessages(sessionKey);
}

export function clearUserMessageQueue(sessionKey: string): void {
  clearLongTaskUserQueue(sessionKey);
}
