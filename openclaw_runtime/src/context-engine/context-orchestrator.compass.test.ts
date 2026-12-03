import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  computeContextExtraSystemPrompt,
  endContextOrchestratorTurn,
  finalizeContextOrchestratorTurn,
  projectStandaloneCompassContext,
} from "./context-orchestrator.js";
import {
  endTurnInjectionBudget,
  getTurnInjectionBudget,
  resetTurnInjectionBudgetsForTests,
} from "./turn-injection-budget.js";
import { collectContextCandidate, createContextCandidate } from "./context-candidate.js";
import {
  collectCompassContext,
  prepareCompassContext,
  type PreparedCompassContext,
} from "./compass-context.js";
import * as preReply from "../runtime-core/memory-pre-reply-injection.js";
import { dcsObservability } from "./dcs-observability.js";
import {
  attributeRc03SystemPromptContributions,
  recordRc03SystemPromptContribution,
  resetRc03SealPlansForTest,
} from "./rc03-seal-hook.js";

beforeEach(() => {
  dcsObservability.reset();
  vi.stubEnv("OPENCLAW_COMPASS_DISABLE", "0");
  vi.stubEnv("OPENCLAW_COMPASS_SSP", "1");
  vi.stubEnv("OPENCLAW_COMPASS_RETRIEVAL", "1");
  vi.stubEnv("VERSE_CONTEXT_ENHANCEMENT_KILL_SWITCH", "0");
});

afterEach(() => {
  endContextOrchestratorTurn("compass-budget");
  endTurnInjectionBudget("compass-budget");
  resetTurnInjectionBudgetsForTests();
  resetRc03SealPlansForTest();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function context(ssp = "SSP", retrieval = "FACT"): PreparedCompassContext {
  return {
    sessionKey: "test-compass",
    injection: {
      sspString: ssp,
      top5FactsString: retrieval,
      injectedFactIds: ["fact-1"],
      iFrameRefreshed: false,
    },
    candidateFactIds: ["fact-1", "fact-2"],
    appliedFactIds: [],
  };
}

it("keeps the retired COMPASS pre-reply injection from producing prompt candidates", async () => {
  const compassContext = context();
  await computeContextExtraSystemPrompt(
    "base",
    {},
    { turnId: "compass-budget", deferProjection: true, compassContext },
  );
  collectCompassContext("compass-budget", compassContext, {});
  for (const channel of [
    "working_memory",
    "tool_registry",
    "cvk_addition",
    "vtoken",
    "memory_pilot",
  ] as const) {
    collectContextCandidate(
      "compass-budget",
      createContextCandidate({
        authorityObjectId: channel,
        authorityVersion: "1",
        sourceId: channel,
        channel,
        target: "system_prompt",
        text: channel,
      }),
    );
  }
  const { projection } = finalizeContextOrchestratorTurn({
    turnId: "compass-budget",
    messages: [],
    seal: false,
  });
  expect(projection.lineage.filter((entry) => entry.reason === "duplicate")).toHaveLength(0);
  expect(projection.systemPromptAddition ?? "").not.toContain("SSP");
  expect(projection.systemPromptAddition ?? "").not.toContain("FACT");
  expect(compassContext.candidateFactIds).toEqual([]);
  expect(compassContext.appliedFactIds).toEqual([]);
  expect(
    projection.lineage
      .filter((entry) => entry.sourceId.startsWith("compass-"))
      .every((entry) => entry.reason === "retired" && entry.charsApplied === 0),
  ).toBe(true);
});
it.each(["kill", "off"])(
  "%s prevents preparation queries and projection of queued candidates",
  async (mode) => {
    const cfg = mode === "kill" ? { runtime: { contextEnhancement: { killSwitch: true } } } : {};
    if (mode === "off") vi.stubEnv("OPENCLAW_COMPASS_DISABLE", "1");
    const build = vi.spyOn(preReply, "buildPreReplyInjection");
    const prepared = await prepareCompassContext({
      cfg,
      sessionKey: "test",
      userInputText: "hello",
    });
    expect(build).not.toHaveBeenCalled();
    expect(dcsObservability.snapshot().memoryInputPressureSamples).toBe(0);
    expect(prepared.context.injection.sspString).toBeUndefined();
    const queued = context();
    await computeContextExtraSystemPrompt("base", cfg, {
      turnId: "compass-budget",
      deferProjection: true,
      compassContext: queued,
    });
    const { projection } = finalizeContextOrchestratorTurn({
      turnId: "compass-budget",
      messages: [],
      seal: false,
    });
    expect(projection.systemPromptAddition).toBeUndefined();
    expect(queued.appliedFactIds).toEqual([]);
    expect(
      projection.lineage
        .filter((entry) => entry.sourceId.startsWith("compass-"))
        .every((entry) => entry.charsApplied === 0),
    ).toBe(true);
  },
);
it("records input pressure while retired injection flags produce no prompt fields", async () => {
  vi.stubEnv("OPENCLAW_COMPASS_SSP", "1");
  vi.stubEnv("OPENCLAW_COMPASS_RETRIEVAL", "1");
  const build = vi.spyOn(preReply, "buildPreReplyInjection");
  const prepared = await prepareCompassContext({
    cfg: {
      runtime: {
        memory: { persist: true, compass: { ssp: true, retrieval: true } },
      },
    },
    sessionKey: "test-retired-compass",
    userInputText: "x".repeat(800),
  });

  expect(build).toHaveBeenCalledOnce();
  expect(prepared.context.injection.pressureLevel).toBe("high");
  expect(prepared.context.injection).not.toHaveProperty("pageFaultTriggered");
  expect(prepared.context.injection.sspString).toBeUndefined();
  expect(prepared.context.injection.top5FactsString).toBeUndefined();
  expect(dcsObservability.snapshot()).toMatchObject({
    memoryInputPressureSamples: 1,
    memoryInputPressureHigh: 1,
  });
});
it("does not claim complete facts when the retired retrieval path cannot produce text", async () => {
  const compassContext = context("SSP", "F".repeat(8000));
  await computeContextExtraSystemPrompt(
    undefined,
    {},
    { turnId: "compass-budget", deferProjection: true, compassContext },
  );
  const { projection } = finalizeContextOrchestratorTurn({
    turnId: "compass-budget",
    messages: [],
    seal: false,
  });
  expect(projection.lineage.find((entry) => entry.sourceId === "compass-retrieval")?.reason).toBe(
    "retired",
  );
  expect(compassContext.appliedFactIds).toEqual([]);
});
it("CLI projection produces no prompt and releases its collection after retirement", () => {
  const compassContext = context("S".repeat(8000), "");
  const prompt = projectStandaloneCompassContext({
    turnId: "compass-budget",
    context: compassContext,
  });
  expect(prompt).toBeUndefined();
  expect(getTurnInjectionBudget("compass-budget")).toBeUndefined();
});
it("seal attribution counts projected bytes once and retains them after a collection reopens", () => {
  vi.stubEnv("OPENCLAW_RC03_SEAL", "1");
  recordRc03SystemPromptContribution("compass-ssp", "charged SSP");
  const prompt = "base\n\ncharged SSP";
  expect(
    attributeRc03SystemPromptContributions(prompt, [
      { sourceId: "compass-ssp", text: "charged SSP" },
    ]),
  ).toEqual([{ producerId: "compass-ssp", chars: 0 }]);
  expect(attributeRc03SystemPromptContributions(prompt)).toEqual([
    { producerId: "compass-ssp", chars: "charged SSP".length },
  ]);
});


it("ignores stale queued COMPASS fact IDs when building the memory pilot block", async () => {
  const compassContext = context("SSP", "FACT");
  // compassContext.injection.injectedFactIds === ["fact-1"]
  const memoryProviderFactory = (() => [
    {
      manifest: { id: "runtime-memory", kind: "context" },
      getContext: () => [
        {
          id: "runtime-memory:fact-1",
          kind: "memory",
          text: "fact-1 body",
          source: "runtime-memory:fact-1",
          evidenceRefs: [],
          metadata: { providerId: "runtime-memory", factId: "fact-1" },
        },
        {
          id: "runtime-memory:fact-9",
          kind: "memory",
          text: "fact-9 body",
          source: "runtime-memory:fact-9",
          evidenceRefs: [],
          metadata: { providerId: "runtime-memory", factId: "fact-9" },
        },
      ],
    },
  ]) as unknown as NonNullable<
    NonNullable<Parameters<typeof computeContextExtraSystemPrompt>[2]>["memoryProviderFactory"]
  >;
  const cfg = {
    runtime: {
      memory: {
        injectPilot: { enabled: true, providers: ["runtime-memory"], sessions: "all" },
      },
    },
  };

  const result = await computeContextExtraSystemPrompt("base", cfg, {
    turnId: "compass-budget",
    sessionKey: "agent:main:main",
    memoryProviderFactory,
    compassContext,
  });

  // Old queued payloads may still carry this ID, but retired Compass injection did not apply it.
  expect(result.extraSystemPrompt).toContain("fact-1 body");
  expect(result.extraSystemPrompt).toContain("fact-9 body");
});
