/**
 * Context Orchestrator unit tests — flag matrix, kill switch, lineage, fail-closed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  computeContextExtraSystemPrompt,
  endContextOrchestratorTurn,
  finalizeContextOrchestratorTurn,
  getContextOrchestratorCollection,
  getLastContextOrchestratorLineage,
  resetContextOrchestratorLineageForTests,
} from "./context-orchestrator.js";
import {
  collectContextCandidate,
  createContextCandidate,
  resetContextCandidateCollectionsForTests,
} from "./context-candidate.js";
import {
  endTurnInjectionBudget,
  resetTurnInjectionBudgetsForTests,
} from "./turn-injection-budget.js";
import { dcsObservability } from "./dcs-observability.js";
import type { RuntimeContextProvider } from "../runtime-core/index.js";

function createMockVtokenClient(prompt = "packed working context") {
  return {
    pack: vi.fn(async () => ({
      schema: "VtokenPackResult/v1",
      prompt,
      estimatedTokens: 12,
      allowanceTokens: 600,
      estimateMethod: "chars_div_4",
      slot_breakdown: {},
      nodes_included: ["a"],
      nodes_evicted: [],
      dedup_count: 0,
      candidateCount: 1,
    })),
  };
}

function createMemoryProvider(
  text = "role card memory",
  providerId: "role-memory" | "runtime-memory" = "role-memory",
): RuntimeContextProvider {
  return {
    manifest: {
      id: providerId,
      kind: "context",
      title: "Role Memory",
      source: "runtime-core",
      capabilities: ["context.memory"],
      priority: 70,
      order: 70,
      permission: { decision: "allow", capability: "context.memory" },
      enabledByDefault: false,
      shadowOnly: false,
      fallbackReasons: ["flag_disabled", "no_result", "provider_error"],
      evidenceRefs: [],
      outputKinds: ["memory"],
      dependsOnIndexing: false,
    },
    async getContext() {
      return {
        status: "success",
        contextItems: [
          {
            id: "m1",
            kind: "memory",
            text,
            source: `${providerId}:bucket`,
            evidenceRefs: [],
            metadata: { providerId },
          },
        ],
        diagnostics: [],
      };
    },
  } as unknown as RuntimeContextProvider;
}

describe("computeContextExtraSystemPrompt", () => {
  const prevAssembly = process.env.VERSE_VTOKEN_ASSEMBLY_ENABLED;
  const prevKill = process.env.VERSE_CONTEXT_ENHANCEMENT_KILL_SWITCH;

  beforeEach(() => {
    delete process.env.VERSE_VTOKEN_ASSEMBLY_ENABLED;
    delete process.env.VERSE_CONTEXT_ENHANCEMENT_KILL_SWITCH;
    resetContextOrchestratorLineageForTests();
    resetContextCandidateCollectionsForTests();
    resetTurnInjectionBudgetsForTests();
    dcsObservability.reset();
  });

  afterEach(() => {
    if (prevAssembly === undefined) delete process.env.VERSE_VTOKEN_ASSEMBLY_ENABLED;
    else process.env.VERSE_VTOKEN_ASSEMBLY_ENABLED = prevAssembly;
    if (prevKill === undefined) delete process.env.VERSE_CONTEXT_ENHANCEMENT_KILL_SWITCH;
    else process.env.VERSE_CONTEXT_ENHANCEMENT_KILL_SWITCH = prevKill;
    resetContextOrchestratorLineageForTests();
    resetContextCandidateCollectionsForTests();
    resetTurnInjectionBudgetsForTests();
    dcsObservability.reset();
  });

  it("flag-off matrix: zero injection, preserves base prompt bytes", async () => {
    const { extraSystemPrompt, lineage } = await computeContextExtraSystemPrompt(
      "base",
      {},
      {
        sessionKey: "agent:main:main",
        memoryProviderFactory: () => [createMemoryProvider()],
        vtokenClient: createMockVtokenClient(),
        markdownSources: [{ sourcePath: "AGENTS.md", text: "rules" }],
        taskHint: "x",
      },
    );
    expect(extraSystemPrompt).toBe("base");
    expect(lineage.totalCharsAdded).toBe(0);
    expect(lineage.sources.every((s) => !s.applied)).toBe(true);
    expect(lineage.sources.map((s) => s.reason)).toEqual(["flag-off"]);
  });

  it("memory-only canary injects Memory Context", async () => {
    const provider = createMemoryProvider("remembered fact");
    const { extraSystemPrompt, lineage } = await computeContextExtraSystemPrompt(
      "base",
      { runtime: { memory: { injectPilot: { enabled: true } } } },
      {
        sessionKey: "agent:main:main",
        memoryProviderFactory: () => [provider],
      },
      { stages: ["memory"] },
    );
    expect(extraSystemPrompt).toContain("base");
    expect(extraSystemPrompt).toContain("## Memory Context");
    expect(extraSystemPrompt).toContain("remembered fact");
    expect(lineage.sources).toHaveLength(1);
    expect(lineage.sources[0]?.applied).toBe(true);
  });

  it("keeps the selected runtime-memory provider in deferred lineage", async () => {
    const turnId = "orchestrator-runtime-memory-lineage";
    await computeContextExtraSystemPrompt(
      "base",
      {
        runtime: {
          memory: {
            provider: true,
            persist: true,
            injectPilot: { enabled: true, providers: ["runtime-memory"] },
          },
        },
      },
      {
        turnId,
        deferProjection: true,
        sessionKey: "agent:main:main",
        memoryProviderIds: ["runtime-memory"],
        memoryProviderFactory: () => [createMemoryProvider("persisted fact", "runtime-memory")],
      },
      { stages: ["memory"] },
    );

    const collected = getContextOrchestratorCollection(turnId);
    expect(collected?.lineage).toEqual([
      expect.objectContaining({
        sourceId: "memory-inject-pilot:runtime-memory",
        charsRequested: expect.any(Number),
      }),
    ]);
    const finalized = finalizeContextOrchestratorTurn({ turnId, messages: [] });
    expect(finalized.projection.lineage).toEqual([
      expect.objectContaining({ sourceId: "memory-inject-pilot:runtime-memory", charsApplied: expect.any(Number) }),
    ]);
    endContextOrchestratorTurn(turnId);
    endTurnInjectionBudget(turnId);
  });

  it("does not scope memory to an ephemeral runId, but preserves an explicit stable taskId", async () => {
    const receivedTaskIds: Array<string | undefined> = [];
    const provider = {
      ...createMemoryProvider("cross-run fact", "runtime-memory"),
      async getContext(query: { taskId?: string }) {
        receivedTaskIds.push(query.taskId);
        return {
          status: "success" as const,
          contextItems: [
            {
              id: "cross-run-memory",
              kind: "memory" as const,
              text: "cross-run fact",
              source: "runtime-memory:stable-task",
              evidenceRefs: [],
              metadata: { providerId: "runtime-memory" },
            },
          ],
          diagnostics: [],
        };
      },
    } as unknown as RuntimeContextProvider;

    const config = {
      runtime: {
        memory: {
          injectPilot: { enabled: true, providers: ["runtime-memory"] },
        },
      },
    };
    await computeContextExtraSystemPrompt(
      "base",
      config,
      {
        sessionKey: "agent:main:main",
        runId: "run-1",
        memoryProviderFactory: () => [provider],
      },
      { stages: ["memory"] },
    );
    await computeContextExtraSystemPrompt(
      "base",
      config,
      {
        sessionKey: "agent:main:main",
        runId: "run-2",
        taskId: "task-ledger-1",
        memoryProviderFactory: () => [provider],
      },
      { stages: ["memory"] },
    );

    expect(receivedTaskIds).toEqual([undefined, "task-ledger-1"]);
  });

  // TF-0496 retired VToken, so this stage no longer injects anything.
  // See docs/dev/vtoken-retirement-decision.md.
  it("vtoken-only stage no longer injects because VToken is retired", async () => {
    const client = createMockVtokenClient("packed working context");
    const { extraSystemPrompt } = await computeContextExtraSystemPrompt(
      "base",
      { runtime: { vtoken: { assembly: { enabled: true } } } },
      {
        sessionKey: "agent:main:main",
        taskHint: "fix auth",
        markdownSources: [{ sourcePath: "AGENTS.md", text: "rules" }],
        vtokenClient: client,
      },
      { stages: ["vtoken"] },
    );
    expect(extraSystemPrompt).toBe("base");
    expect(extraSystemPrompt).not.toContain("## Working Context");
  });

  it("default stages omit VToken while memory still composes", async () => {
    const client = createMockVtokenClient("vt packed");
    const { extraSystemPrompt, lineage } = await computeContextExtraSystemPrompt(
      "base",
      {
        runtime: {
          memory: { injectPilot: { enabled: true } },
          vtoken: { assembly: { enabled: true } },
        },
      },
      {
        sessionKey: "agent:main:main",
        taskHint: "x",
        markdownSources: [{ sourcePath: "AGENTS.md", text: "rules" }],
        memoryProviderFactory: () => [createMemoryProvider("mem A")],
        vtokenClient: client,
      },
    );
    expect(extraSystemPrompt).toContain("## Memory Context");
    expect(extraSystemPrompt).toContain("mem A");
    expect(extraSystemPrompt).not.toContain("## Working Context");
    expect(extraSystemPrompt).not.toContain("vt packed");
    expect(lineage.sources.find((s) => s.stage === "memory")?.applied).toBe(true);
    expect(lineage.sources.some((s) => s.stage === "vtoken")).toBe(false);
  });

  it("kill switch cuts both stages fail-closed", async () => {
    process.env.VERSE_CONTEXT_ENHANCEMENT_KILL_SWITCH = "1";
    const client = createMockVtokenClient();
    const { extraSystemPrompt, lineage } = await computeContextExtraSystemPrompt(
      "base",
      {
        runtime: {
          memory: { injectPilot: { enabled: true } },
          vtoken: { assembly: { enabled: true } },
        },
      },
      {
        sessionKey: "agent:main:main",
        taskHint: "x",
        markdownSources: [{ sourcePath: "AGENTS.md", text: "rules" }],
        memoryProviderFactory: () => [createMemoryProvider()],
        vtokenClient: client,
      },
      { stages: ["memory", "vtoken"] },
    );
    expect(extraSystemPrompt).toBe("base");
    expect(lineage.killSwitchEngaged).toBe(true);
    expect(lineage.sources.every((s) => !s.applied)).toBe(true);
    // oxlint-disable-next-line typescript/unbound-method
    expect(client.pack).not.toHaveBeenCalled();
  });

  it("records lineage for diagnostics (session/run/sources/budget)", async () => {
    await computeContextExtraSystemPrompt(
      undefined,
      { runtime: { vtoken: { assembly: { enabled: true, budgetTokens: 400 } } } },
      {
        sessionKey: "agent:main:main",
        sessionId: "sess-1",
        runId: "run-9",
        requestId: "req-3",
        workspaceDir: "/tmp/ws",
        taskHint: "x",
        markdownSources: [{ sourcePath: "AGENTS.md", text: "rules" }],
        vtokenClient: createMockVtokenClient(),
      },
      { stages: ["vtoken"] },
    );
    const last = getLastContextOrchestratorLineage();
    expect(last?.sessionId).toBe("sess-1");
    expect(last?.runId).toBe("run-9");
    expect(last?.requestId).toBe("req-3");
    expect(last?.workspaceDir).toBe("/tmp/ws");
    expect(last?.budget.vtokenBudgetTokens).toBe(400);
    expect(last?.sources[0]?.id).toBe("vtoken-assembly");
    expect(dcsObservability.snapshot().contextOrchestratorCalls).toBe(1);
  });

  it("defers the remaining memory stage and projects it after finalize", async () => {
    const turnId = "orchestrator-deferred-order";
    const { extraSystemPrompt } = await computeContextExtraSystemPrompt(
      "base",
      {
        runtime: {
          memory: { injectPilot: { enabled: true } },
          vtoken: { assembly: { enabled: true } },
        },
      },
      {
        turnId,
        deferProjection: true,
        sessionKey: "agent:main:main",
        taskHint: "x",
        markdownSources: [{ sourcePath: "AGENTS.md", text: "rules" }],
        memoryProviderFactory: () => [createMemoryProvider("memory candidate")],
        vtokenClient: createMockVtokenClient("vtoken candidate"),
      },
    );
    expect(extraSystemPrompt).toBe("base");
    // Only the memory stage still collects; VToken is retired.
    expect(getContextOrchestratorCollection(turnId)?.diagnostics).toMatchObject({
      finalized: false,
      collected: 1,
    });

    const finalized = finalizeContextOrchestratorTurn({ turnId, messages: [] });
    const addition = finalized.projection.systemPromptAddition ?? "";
    expect(addition).toContain("## Memory Context");
    expect(addition).not.toContain("## Working Context");
    expect(getLastContextOrchestratorLineage()).toMatchObject({
      turnId,
      candidateDiagnostics: { finalized: true, unique: 1 },
    });
    expect(dcsObservability.snapshot().contextOrchestratorCalls).toBe(1);
    expect(dcsObservability.snapshot().contextOrchestratorCharsAdded).toBe(
      finalized.projection.lineage.reduce((total, entry) => total + entry.charsApplied, 0),
    );
    endContextOrchestratorTurn(turnId);
    endTurnInjectionBudget(turnId);
  });

  it("does not query lazy VToken memory inputs after retirement", async () => {
    const turnId = "orchestrator-vtoken-off";
    const memoryEntriesFactory = vi.fn(async () => [{ id: "must-not-load" }]);
    const client = createMockVtokenClient();
    await computeContextExtraSystemPrompt(
      undefined,
      {},
      {
        turnId,
        deferProjection: true,
        memoryEntriesFactory,
        vtokenClient: client,
      },
      { stages: ["vtoken"] },
    );
    expect(memoryEntriesFactory).not.toHaveBeenCalled();
    // oxlint-disable-next-line typescript/unbound-method
    expect(client.pack).not.toHaveBeenCalled();
    expect(getContextOrchestratorCollection(turnId)?.lineage).toEqual([
      expect.objectContaining({
        sourceId: "vtoken-assembly",
        reason: "retired",
        charsApplied: 0,
      }),
    ]);
  });

  it("nativeMemory=true gates memory while the VToken receipt stays retired", async () => {
    const turnId = "orchestrator-native-memory";
    const memoryProviderFactory = vi.fn(() => [createMemoryProvider("must-not-load")]);
    const memoryEntriesFactory = vi.fn(async () => [{ id: "must-not-load" }]);
    const client = createMockVtokenClient("must-not-pack");
    const { extraSystemPrompt, lineage } = await computeContextExtraSystemPrompt(
      "base",
      {
        runtime: {
          memory: { injectPilot: { enabled: true } },
          vtoken: { assembly: { enabled: true } },
        },
      },
      {
        turnId,
        deferProjection: true,
        nativeContextCapabilities: { nativeMemory: true },
        memoryProviderFactory,
        memoryEntriesFactory,
        vtokenClient: client,
      },
      { stages: ["memory", "vtoken"] },
    );
    expect(extraSystemPrompt).toBe("base");
    expect(lineage.sources.every((source) => !source.enabled && !source.applied)).toBe(true);
    expect(lineage.sources.map((source) => source.reason)).toEqual(["flag-off", "retired"]);
    expect(lineage.nativeContext).toEqual({
      nativeMemory: true,
      nativeContextGating: false,
      memoryPilotDisabled: true,
      vtokenDisabled: true,
    });
    expect(memoryProviderFactory).not.toHaveBeenCalled();
    expect(memoryEntriesFactory).not.toHaveBeenCalled();
    // oxlint-disable-next-line typescript/unbound-method
    expect(client.pack).not.toHaveBeenCalled();
    const collection = getContextOrchestratorCollection(turnId);
    expect(collection?.lineage.map((entry) => entry.reason)).toEqual(["flag-off", "retired"]);
    endContextOrchestratorTurn(turnId);
    endTurnInjectionBudget(turnId);
  });

  it("nativeContextGating=true closes both channels and keeps the provenance receipt", async () => {
    const turnId = "orchestrator-native-gating";
    const { extraSystemPrompt, lineage } = await computeContextExtraSystemPrompt(
      "base",
      {
        runtime: {
          memory: { injectPilot: { enabled: true } },
          vtoken: { assembly: { enabled: true } },
        },
      },
      {
        turnId,
        deferProjection: true,
        nativeContextCapabilities: { nativeContextGating: true },
        memoryProviderFactory: () => [createMemoryProvider()],
        memoryEntriesFactory: async () => [{ id: "must-not-load" }],
        vtokenClient: createMockVtokenClient(),
      },
      { stages: ["memory", "vtoken"] },
    );
    expect(extraSystemPrompt).toBe("base");
    expect(lineage.sources.map((source) => source.reason)).toEqual(["flag-off", "retired"]);
    expect(lineage.nativeContext?.memoryPilotDisabled).toBe(true);
    expect(lineage.nativeContext?.vtokenDisabled).toBe(true);
    const collection = getContextOrchestratorCollection(turnId);
    expect(collection?.lineage).toEqual([
      expect.objectContaining({ sourceId: "memory-inject-pilot", reason: "flag-off", disposition: "skip" }),
      expect.objectContaining({ sourceId: "vtoken-assembly", reason: "retired", disposition: "skip" }),
    ]);
    endContextOrchestratorTurn(turnId);
    endTurnInjectionBudget(turnId);
  });

  it("reads native capability declarations from cfg.capabilities when input omits them", async () => {
    const turnId = "orchestrator-native-cfg";
    const { extraSystemPrompt, lineage } = await computeContextExtraSystemPrompt(
      "base",
      {
        capabilities: { nativeMemory: true },
        runtime: {
          memory: { injectPilot: { enabled: true } },
          vtoken: { assembly: { enabled: true } },
        },
      },
      {
        turnId,
        deferProjection: true,
        memoryProviderFactory: () => [createMemoryProvider()],
        vtokenClient: createMockVtokenClient(),
      },
    );
    expect(extraSystemPrompt).toBe("base");
    expect(lineage.sources.every((source) => !source.enabled)).toBe(true);
    expect(lineage.nativeContext?.nativeMemory).toBe(true);
    endContextOrchestratorTurn(turnId);
    endTurnInjectionBudget(turnId);
  });

  it("nativeContextGating=true gates BlockStore candidates at finalize and keeps the receipt", async () => {
    const turnId = "orchestrator-native-gating-blockstore";
    await computeContextExtraSystemPrompt(
      "base",
      {
        runtime: {
          memory: { injectPilot: { enabled: true } },
          vtoken: { assembly: { enabled: true } },
        },
      },
      {
        turnId,
        deferProjection: true,
        nativeContextCapabilities: { nativeContextGating: true },
      },
      { stages: ["memory", "vtoken"] },
    );
    collectContextCandidate(
      turnId,
      createContextCandidate({
        authorityObjectId: "working-memory:agent:main:main",
        authorityVersion: "1",
        sourceId: "context-block:working-memory:working_memory",
        channel: "working_memory",
        target: "message",
        text: "must not be injected",
      }),
    );
    const finalized = finalizeContextOrchestratorTurn({ turnId, messages: [] });
    expect(finalized.messages).toEqual([]);
    expect(finalized.projection.systemPromptAddition).toBeUndefined();
    expect(finalized.projection.lineage).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          sourceId: "context-block:working-memory:working_memory",
          channel: "working_memory",
          disposition: "skip",
          reason: "flag-off",
        }),
        expect.objectContaining({ sourceId: "memory-inject-pilot", reason: "flag-off" }),
        expect.objectContaining({ sourceId: "vtoken-assembly", reason: "retired" }),
      ]),
    );
    endContextOrchestratorTurn(turnId);
    endTurnInjectionBudget(turnId);
  });

  it("absent native capability declarations keep the retired VToken stage silent", async () => {
    const client = createMockVtokenClient("packed with no capabilities");
    const { extraSystemPrompt, lineage } = await computeContextExtraSystemPrompt(
      "base",
      { runtime: { vtoken: { assembly: { enabled: true } } } },
      {
        sessionKey: "agent:main:main",
        taskHint: "x",
        markdownSources: [{ sourcePath: "AGENTS.md", text: "rules" }],
        vtokenClient: client,
      },
      { stages: ["vtoken"] },
    );
    expect(extraSystemPrompt).toBe("base");
    expect(lineage.sources[0]?.applied).toBe(false);
    expect(lineage.nativeContext).toBeUndefined();
  });

  it("does not construct Memory providers or query VToken when the kill switch is on", async () => {
    const turnId = "orchestrator-killed-query-gate";
    const memoryProviderFactory = vi.fn(() => [createMemoryProvider()]);
    const memoryEntriesFactory = vi.fn(async () => [{ id: "must-not-load" }]);
    const client = createMockVtokenClient();
    await computeContextExtraSystemPrompt(
      undefined,
      {
        runtime: {
          contextEnhancement: { killSwitch: true },
          memory: { injectPilot: { enabled: true } },
          vtoken: { assembly: { enabled: true } },
        },
      },
      {
        turnId,
        deferProjection: true,
        memoryProviderFactory,
        memoryEntriesFactory,
        vtokenClient: client,
      },
      { stages: ["memory", "vtoken"] },
    );
    expect(memoryProviderFactory).not.toHaveBeenCalled();
    expect(memoryEntriesFactory).not.toHaveBeenCalled();
    // oxlint-disable-next-line typescript/unbound-method
    expect(client.pack).not.toHaveBeenCalled();
    expect(getContextOrchestratorCollection(turnId)?.lineage.map((entry) => entry.reason)).toEqual([
      "kill-switch",
      "kill-switch",
    ]);
  });
});
