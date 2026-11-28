import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import type { ContextWorkingViewBinding } from "./context-working-view-projection.js";
import { getContextFinalSnapshot, recordContextWorkingViewWire } from "./context-final-snapshot.js";

type WorkingViewRequest = {
  binding: ContextWorkingViewBinding;
  runId: string;
  attemptIndex: number;
  modelCallIndex: number;
  inputTokenUpperBound: number;
  outputTokens: number;
  finalContextDigest: string;
  contextTokens: number;
  requiredText: string[];
  check: () => Promise<unknown>;
  dispatch: (send: () => Promise<Response>) => Promise<Response>;
};
const requestContext = new AsyncLocalStorage<WorkingViewRequest>();

export class ContextWorkingViewRejectedError extends Error {
  readonly code = "CONTEXT_WORKING_VIEW_REJECTED";
  constructor(error: unknown) {
    super(error instanceof Error ? error.message : "CONTEXT_WORKING_VIEW_OWNER_UNAVAILABLE", {
      cause: error,
    });
    this.name = "ContextWorkingViewRejectedError";
  }
}

/** Provider SDKs wrap fetch refusals; preserve only this known local policy error. */
export function findContextWorkingViewRejection(
  error: unknown,
): ContextWorkingViewRejectedError | undefined {
  for (let depth = 0; depth < 5 && error && typeof error === "object"; depth++) {
    if (error instanceof ContextWorkingViewRejectedError) return error;
    error = (error as { cause?: unknown }).cause;
  }
  return undefined;
}

export function runWithContextWorkingViewRequest<T>(request: WorkingViewRequest, run: () => T): T {
  return requestContext.run(request, run);
}

export function hasContextWorkingViewRequest(): boolean {
  return Boolean(requestContext.getStore());
}

export function contextWorkingViewDispatchGuard() {
  const request = requestContext.getStore();
  if (!request) return undefined;
  return async (send: () => Promise<Response>) => {
    let started = false;
    try {
      return await request.dispatch(() => {
        started = true;
        return send();
      });
    } catch (error) {
      if (started) throw error;
      throw findContextWorkingViewRejection(error) ?? new ContextWorkingViewRejectedError(error);
    }
  };
}

/** Called after outbound waiting, before the transport starts the physical request. */
async function validateContextWorkingViewWire(body?: { text: string; payload: unknown }) {
  const request = requestContext.getStore();
  if (!request) return undefined;
  if (!body) throw new Error("CONTEXT_WORKING_VIEW_WIRE_UNAVAILABLE");
  const wireInputTokenUpperBound = Buffer.byteLength(body.text, "utf8") + 512;
  if (wireInputTokenUpperBound + request.outputTokens > request.contextTokens)
    throw new Error("CONTEXT_WORKING_VIEW_WIRE_BUDGET_EXCEEDED");
  await request.check();
  const snapshot = getContextFinalSnapshot(
    request.runId,
    request.attemptIndex,
    request.modelCallIndex,
  );
  if (
    snapshot?.workingView?.digest !== request.binding.digest ||
    snapshot.workingView.revision !== request.binding.revision ||
    snapshot.workingView.operationId !== request.binding.operationId
  )
    throw new Error("CONTEXT_WORKING_VIEW_WIRE_IDENTITY_MISMATCH");
  const strings: string[] = [];
  const visit = (value: unknown): void => {
    if (typeof value === "string") strings.push(value);
    else if (Array.isArray(value)) value.forEach(visit);
    else if (value && typeof value === "object") Object.values(value).forEach(visit);
  };
  visit(body.payload);
  if (request.requiredText.some((fragment) => !strings.some((value) => value.includes(fragment))))
    throw new Error("CONTEXT_WORKING_VIEW_NOT_IN_WIRE");
  const receipt = {
    operationId: request.binding.operationId,
    revision: request.binding.revision,
    projectionDigest: request.binding.digest,
    finalContextDigest: request.finalContextDigest,
    wireDigest: `sha256:${createHash("sha256").update(body.text, "utf8").digest("hex")}`,
    inputTokenUpperBound: request.inputTokenUpperBound,
    wireInputTokenUpperBound,
    outputTokens: request.outputTokens,
    usage: "unknown" as const,
    wireObserved: true as const,
  };
  // Response headers prove dispatch; an exception before them leaves wire outcome unknown.
  return () =>
    recordContextWorkingViewWire(
      request.runId,
      request.attemptIndex,
      request.modelCallIndex,
      receipt,
    );
}

export async function admitContextWorkingViewWire(body?: { text: string; payload: unknown }) {
  try {
    return await validateContextWorkingViewWire(body);
  } catch (error) {
    throw findContextWorkingViewRejection(error) ?? new ContextWorkingViewRejectedError(error);
  }
}
