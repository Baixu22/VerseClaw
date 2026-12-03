import { afterEach, expect, it, vi } from "vitest";
import { dcsObservability } from "../../context-engine/dcs-observability.js";
import { prepareCompassContext } from "../../context-engine/compass-context.js";
import * as runtimeMemorySnapshots from "../../runtime-core/memory-runtime-snapshot.js";
import { clearMemoryPluginState, registerMemoryCapability } from "../../plugins/memory-state.js";
import type { SessionEntry } from "../../config/sessions.js";
import {
  runMemoryFlushIfNeeded,
  setAgentRunnerMemoryTestDeps,
} from "./agent-runner-memory.js";
import type { FollowupRun } from "./queue.js";

afterEach(() => {
  setAgentRunnerMemoryTestDeps();
  clearMemoryPluginState();
  dcsObservability.reset();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("keeps the post-compaction prompt path retired when legacy Compass flags are enabled", async () => {
  vi.stubEnv("OPENCLAW_COMPASS_DISABLE", "0");
  vi.stubEnv("OPENCLAW_COMPASS_SSP", "1");
  vi.stubEnv("OPENCLAW_COMPASS_RETRIEVAL", "1");
  registerMemoryCapability("test-memory-flush", {
    flushPlanResolver: () => ({
      softThresholdTokens: 0,
      forceFlushTranscriptBytes: 0,
      reserveTokensFloor: 0,
      prompt: "flush",
      systemPrompt: "",
      relativePath: "MEMORY.md",
    }),
  });

  const clearFacts = vi.spyOn(runtimeMemorySnapshots, "clearRuntimeMemoryFactsCache");
  setAgentRunnerMemoryTestDeps({
    ensureMemoryFlushTargetFile: async () => undefined,
    runWithModelFallback: async (params) => {
      const result = await params.run(params.provider, params.model, {});
      return { result, provider: params.provider, model: params.model, attempts: [] };
    },
    runEmbeddedAgent: async (params) => {
      params.onAgentEvent?.({ stream: "compaction", data: { phase: "end" } } as never);
      return { payloads: [], meta: { agentMeta: { sessionId: "session-after-compact" } } } as never;
    },
    incrementCompactionCount: async () => undefined,
    registerAgentRunContext: () => undefined,
  });

  const abortController = new AbortController();
  await runMemoryFlushIfNeeded({
    cfg: {} as never,
    followupRun: {
      prompt: "continue",
      enqueuedAt: 1,
      run: {
        agentId: "test",
        agentDir: "D:/workspace/agent",
        sessionId: "session-before-compact",
        sessionFile: "D:/workspace/session.jsonl",
        workspaceDir: "D:/workspace",
        config: {} as never,
        provider: "openai",
        model: "gpt-test",
        timeoutMs: 1000,
        blockReplyBreak: "message_end",
      },
    } as FollowupRun,
    sessionCtx: {} as never,
    defaultModel: "gpt-test",
    agentCfgContextTokens: 100,
    resolvedVerboseLevel: "off",
    sessionEntry: {
      sessionId: "session-before-compact",
      totalTokens: 1000,
      totalTokensFresh: true,
      compactionCount: 2,
      memoryFlushCompactionCount: 1,
    } as SessionEntry,
    isHeartbeat: false,
    replyOperation: {
      abortSignal: abortController.signal,
      setPhase: vi.fn(),
      updateSessionId: vi.fn(),
    } as never,
  });

  expect(clearFacts).toHaveBeenCalledOnce();
  const nextTurn = await prepareCompassContext({
    cfg: {
      runtime: { memory: { persist: true, compass: { ssp: true, retrieval: true } } },
    },
    sessionKey: "session-after-compact",
    userInputText: "x".repeat(800),
  });
  expect(nextTurn.context.injection).toMatchObject({ iFrameRefreshed: false, pressureLevel: "high" });
  expect(nextTurn.context.injection.sspString).toBeUndefined();
  expect(nextTurn.context.injection.top5FactsString).toBeUndefined();
  expect(nextTurn.context.injection.injectedFactIds).toBeUndefined();
  expect(dcsObservability.snapshot().memoryInputPressureHigh).toBe(1);
});
