import {
  buildPreReplyInjection,
  type PreReplyInjection,
} from "../runtime-core/memory-pre-reply-injection.js";
import {
  beginContextCandidateCollection,
  recordContextCandidateSkip,
} from "./context-candidate.js";
import { isContextEnhancementKillSwitchEngaged } from "./enhancement-kill-switch.js";
import { dcsObservability } from "./dcs-observability.js";

/** Legacy queue fields remain readable; retired Compass projection keeps both ID lists empty. */
export type PreparedCompassContext = {
  sessionKey: string;
  injection: PreReplyInjection;
  candidateFactIds: string[];
  appliedFactIds: string[];
};

export async function prepareCompassContext(params: {
  sessionKey: string;
  userInputText: string;
  cfg: unknown;
}) {
  const killed = isContextEnhancementKillSwitchEngaged(params.cfg);
  const disabled = process.env.OPENCLAW_COMPASS_DISABLE === "1";
  const injection: PreReplyInjection =
    killed || disabled
      ? { iFrameRefreshed: false }
      : await buildPreReplyInjection({
          sessionKey: params.sessionKey,
          userInputText: params.userInputText,
        });
  if (injection.pressureLevel) dcsObservability.recordMemoryInputPressure(injection.pressureLevel);
  const context: PreparedCompassContext = {
    sessionKey: params.sessionKey,
    injection,
    candidateFactIds: [],
    appliedFactIds: [],
  };
  return { context };
}

export function collectCompassContext(
  turnId: string,
  context: PreparedCompassContext,
  _cfg: unknown,
) {
  beginContextCandidateCollection(turnId);
  context.candidateFactIds = [];
  context.appliedFactIds = [];
  for (const sourceId of ["compass-ssp", "compass-retrieval"] as const) {
    recordContextCandidateSkip(turnId, {
      sourceId,
      channel: "knowledge",
      target: "system_prompt",
      reason: "retired",
    });
  }
}
