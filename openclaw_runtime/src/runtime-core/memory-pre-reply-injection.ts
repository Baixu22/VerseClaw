// Retired COMPASS pre-reply SSP/top-5 path. The compatibility builder below emits diagnostics only.
// Legacy flags and queued payload fields remain readable, but no facts are loaded and no prompt text is produced.

import type { EmbeddingProviderOrNone } from "./memory-embedding-provider.js";
import type { MemoryRuntimeConfig } from "./memory-runtime-config.js";
import type { RuntimeMemoryQueryableFact } from "./memory-context.js";

// === Pre-reply Injection Result ===

export interface PreReplyInjection {
  /** Legacy fields retained for queued payload compatibility; the retired builder never sets them. */
  sspString?: string;
  top5FactsString?: string;
  updatedSSP?: unknown;
  /** Legacy I-frame field; remains false after SSP projection retirement. */
  iFrameRefreshed: boolean;
  /** Diagnostic pressure level for the current input. */
  pressureLevel?: MemoryPressureLevel;
  /** Legacy payload field; the retired builder never sets it. */
  injectedFactIds?: string[];
}

// === Retired COMPASS diagnostics ===

export type MemoryPressureLevel = "low" | "medium" | "high";

/** Input length remains a low-cost pressure signal after SSP state retirement. */
export function resolvePressureLevel(params: { userInputText: string }): MemoryPressureLevel {
  const inputLen = params.userInputText.length;
  if (inputLen < 200) return "low";
  if (inputLen < 800) return "medium";
  return "high";
}

/** Source and fixture marker for the retired SSP/top-5 producer. */
export const COMPASS_PRE_REPLY_INJECTION_RETIRED = true;

/**
 * Compatibility entry point for existing context assembly callers.
 * It only reports diagnostics; it never loads facts, persists SSP state, or returns prompt text.
 */
export async function buildPreReplyInjection(params: {
  sessionKey: string;
  userInputText: string;
  config?: MemoryRuntimeConfig;
  facts?: readonly RuntimeMemoryQueryableFact[];
  embeddingProvider?: EmbeddingProviderOrNone;
  driftScore?: number;
  driftScoreFetcher?: (sessionKey: string) => Promise<number>;
  now?: number;
}): Promise<PreReplyInjection> {
  if (process.env.OPENCLAW_COMPASS_DISABLE === "1") {
    return { iFrameRefreshed: false };
  }

  return {
    iFrameRefreshed: false,
    pressureLevel: resolvePressureLevel({ userInputText: params.userInputText }),
  };
}
