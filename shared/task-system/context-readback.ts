import type { TaskCredential } from "./types.js";

/** Shared ceilings keep the original Task receipts and runtime planner consistent. */
export const CONTEXT_MAINTENANCE_LIMITS = Object.freeze({
  actionsShareMax: 0.25,
  sameGapReadbacksMax: 2,
  readbackBytesMax: 32768,
});

export type TaskContextReadbackRequest = {
  requestId: string;
  gapId: string;
  taskRevision: number;
  maxBytes: number;
};
export type TaskContextReadbackAccounting = {
  calls: number;
  sameGapCalls: number;
  bytesUsedOrReserved: number;
  pendingCalls: number;
};
export type TaskContextReadbackOutcome = {
  status: "read" | "partial" | "failed";
  byteCount: number;
  contentDigest: string | null;
  elapsedMs: number;
  diagnosticCodes: string[];
};
export type TaskContextReadbackReceipt = {
  schema: "TaskContextReadbackReceipt/v1";
  requestId: string;
  gapId: string;
  credential: TaskCredential;
  taskRevision: number;
  taskDigest: string;
  requestedBytes: number;
  admittedAt: number;
  budgetOwnerRef: string;
  outcome?: TaskContextReadbackOutcome;
  settledAt?: number;
};
export type TaskContextReadbackResult =
  | { accepted: false; reason: string }
  | { accepted: true; duplicate: boolean; receipt: TaskContextReadbackReceipt };

export type TaskContextReadbackAdmitter = (accounting: TaskContextReadbackAccounting) => {
  allowed: boolean;
  ownerRef: string;
  reason?: string;
};
