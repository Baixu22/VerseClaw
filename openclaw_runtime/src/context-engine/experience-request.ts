import { AsyncLocalStorage } from "node:async_hooks";
import type { ExperienceRequestScope } from "../../../shared/knowledge/experience.js";
import { digestOwnerReadContent, type SourceRefV2 } from "../runtime-core/knowledge-owner-read.js";

export type ExperienceRequestExposure = {
  scope: ExperienceRequestScope;
  sourceRef: SourceRefV2;
  wireDigest: string;
};

type ExperienceRequest = {
  scope: ExperienceRequestScope;
  projections: Array<{ text: string; sources: SourceRefV2[] }>;
  observe: (exposures: ExperienceRequestExposure[]) => void;
  check?: () => void;
};
const requests = new AsyncLocalStorage<ExperienceRequest>();

export function runWithExperienceRequest<T>(request: ExperienceRequest, run: () => T): T {
  return requests.run(request, run);
}

export function hasExperienceRequest(): boolean {
  return requests.getStore() !== undefined;
}

export function experienceRequestDispatchGuard() {
  const check = requests.getStore()?.check;
  return check
    ? (send: () => Promise<Response>) => {
        // Source checks run in the enclosing Task dispatch critical section without yielding.
        const result: unknown = check();
        if (result !== undefined) throw new Error("EXPERIENCE_DISPATCH_CHECK_MUST_BE_SYNCHRONOUS");
        return send();
      }
    : undefined;
}

// Only provider message bodies count. Metadata, tool definitions and argument strings
// can quote the same advice without exposing it as a context message.
function messageTexts(payload: unknown): string[] {
  if (!payload || typeof payload !== "object") return [];
  const body = payload as Record<string, unknown>;
  const texts: string[] = [];
  const content = (value: unknown) => {
    if (typeof value === "string") texts.push(value);
    else if (Array.isArray(value)) {
      for (const block of value) {
        if (
          block &&
          typeof block === "object" &&
          ["text", "input_text", "output_text"].includes(block.type) &&
          typeof block.text === "string"
        )
          texts.push(block.text);
      }
    }
  };
  for (const messages of [body.messages, body.input]) {
    if (!Array.isArray(messages)) continue;
    for (const message of messages) {
      if (
        message &&
        typeof message === "object" &&
        ["user", "system", "developer"].includes(message.role)
      )
        content(message.content);
    }
  }
  content(body.system);
  content(body.instructions);
  return texts;
}

/** Called only after guarded HTTP dispatch returns response headers. */
export function observeExperienceWire(body?: { text: string; payload: unknown }): void {
  const request = requests.getStore();
  if (!request || !body) return;
  const texts = messageTexts(body.payload);
  const wireDigest = digestOwnerReadContent(body.text);
  request.observe(
    request.projections.flatMap((projection) =>
      texts.some((text) => text.includes(projection.text))
        ? projection.sources.map((sourceRef) => ({
            scope: structuredClone(request.scope),
            sourceRef: structuredClone(sourceRef),
            wireDigest,
          }))
        : [],
    ),
  );
}
