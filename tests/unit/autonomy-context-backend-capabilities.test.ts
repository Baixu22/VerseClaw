// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AgentMessage } from "../../openclaw_runtime/src/agents/runtime/index.js";
import type { OpenClawConfig } from "../../openclaw_runtime/src/config/types.openclaw.js";
import type { SessionEntry } from "../../openclaw_runtime/src/config/sessions/types.js";
import type { RuntimeEffectiveCapabilityObservationRead } from "../../openclaw_runtime/src/agents/runtime-effective-capability.js";
import {
  clearAgentHarnesses,
  listRegisteredAgentHarnesses,
  registerAgentHarness,
  restoreRegisteredAgentHarnesses,
} from "../../openclaw_runtime/src/agents/harness/registry.js";
import {
  assembleHarnessContextEngine,
  getLastHarnessContextApplicationReceipt,
  resetHarnessContextApplicationReceiptsForTests,
  runHarnessContextEngineMaintenance,
  runWithHarnessContextBudget,
} from "../../openclaw_runtime/src/agents/harness/context-engine-lifecycle.js";
import {
  inspectMultimodalMaterials,
  resolveBackendContextPolicy,
} from "../../openclaw_runtime/src/context-engine/backend-capability-policy.js";
import {
  collectContextOrchestratorCandidate,
  computeContextExtraSystemPrompt,
  endContextOrchestratorTurn,
  finalizeContextOrchestratorTurn,
  resetContextOrchestratorLineageForTests,
} from "../../openclaw_runtime/src/context-engine/context-orchestrator.js";
import {
  CODEX_APP_SERVER_CONTEXT_ENGINE_HOST,
  GENERIC_CLI_CONTEXT_ENGINE_HOST_CAPABILITIES,
  OPENCLAW_EMBEDDED_CONTEXT_ENGINE_HOST,
} from "../../openclaw_runtime/src/context-engine/host-compat.js";
import {
  clearContextEngineRuntimeQuarantine,
  clearContextEnginesForOwner,
  inspectContextEngineEffectiveState,
  listContextEngineQuarantines,
  registerContextEngineForOwner,
  resolveContextEngine,
  resolveContextEngineOwnerPluginId,
} from "../../openclaw_runtime/src/context-engine/registry.js";
import { endTurnInjectionBudget } from "../../openclaw_runtime/src/context-engine/turn-injection-budget.js";
import type { ContextEngine } from "../../openclaw_runtime/src/context-engine/types.js";
import { buildSessionEffectivePolicy } from "../../openclaw_runtime/src/gateway/session-effective-policy.js";

const NOW = Date.parse("2026-11-30T00:00:00.000Z");

function makeLegacyEngine(): ContextEngine {
  return {
    info: { id: "legacy", name: "Legacy Context Engine" },
    async ingest() {
      return { ingested: false };
    },
    async assemble(params) {
      return { messages: params.messages, estimatedTokens: 0 };
    },
    async compact() {
      return { ok: true, compacted: false, reason: "legacy" };
    },
  };
}

function makeBaseConfig(overrides: Partial<OpenClawConfig> = {}): OpenClawConfig {
  return {
    agents: {
      defaults: {
        contextTokens: 128_000,
        thinkingDefault: "medium",
      },
      list: [{ id: "main" }],
    },
    ...overrides,
  } as OpenClawConfig;
}

function makeSessionEntry(overrides: Partial<SessionEntry> = {}): SessionEntry {
  return {
    sessionId: "sess-c11",
    updatedAt: NOW,
    modelProvider: "openai",
    model: "gpt-5.4",
    providerOverride: "openai",
    modelOverride: "openai/gpt-5.4",
    agentRuntimeOverride: "openclaw",
    contextTokens: 128_000,
    contextBudgetStatus: {
      schemaVersion: 1,
      source: "pre-prompt-estimate",
      updatedAt: NOW,
      provider: "openai",
      model: "gpt-5.4",
      route: "fits",
      shouldCompact: false,
      estimatedPromptTokens: 20_000,
      contextTokenBudget: 128_000,
      promptBudgetBeforeReserve: 118_000,
      reserveTokens: 10_000,
      effectiveReserveTokens: 10_000,
      remainingPromptBudgetTokens: 98_000,
      overflowTokens: 0,
      toolResultReducibleChars: 0,
      messageCount: 8,
      unwindowedMessageCount: 0,
      sessionId: "sess-c11",
    },
    ...overrides,
  };
}

function makeObservation(params: {
  state?: RuntimeEffectiveCapabilityObservationRead["state"];
  backendId?: string;
  provider?: string;
  model?: string;
  generation?: string;
} = {}): RuntimeEffectiveCapabilityObservationRead {
  const state = params.state ?? "available";
  const generation = params.generation ?? "gen-1";
  return {
    state,
    reason: state === "available" ? null : `${state}-reason`,
    observation: {
      workspaceId: "workspace:c11",
      sessionKey: "agent:main:main",
      sessionId: "sess-c11",
      runId: "run-c11",
      backendId: params.backendId ?? "openclaw",
      provider: params.provider ?? "openai",
      model: params.model ?? "gpt-5.4",
      effort: "medium",
      observedAtMs: NOW,
      result: {
        source: "runtime",
        effectiveToolNames: ["read"],
        effectiveDigest: "sha256:c11",
        ack: {
          state: "acknowledged",
          generation,
          source: "runtime.flags.ack",
          rejectedFields: [],
          observedAt: new Date(NOW).toISOString(),
        },
        profile: {
          runtimeGeneration: generation,
          entries: [],
        },
      },
    } as never,
  };
}

describe("C11 backend-capability context policy consumption", () => {
  const savedHarnesses = listRegisteredAgentHarnesses();

  beforeEach(() => {
    resetContextOrchestratorLineageForTests();
    resetHarnessContextApplicationReceiptsForTests();
    clearContextEngineRuntimeQuarantine();
    clearContextEnginesForOwner("core");
    clearContextEnginesForOwner("plugin:broken-context");
    registerContextEngineForOwner("legacy", async () => makeLegacyEngine(), "core", {
      allowSameOwnerRefresh: true,
    });
    clearAgentHarnesses();
  });

  afterEach(() => {
    restoreRegisteredAgentHarnesses(savedHarnesses);
    clearContextEngineRuntimeQuarantine();
    clearContextEnginesForOwner("plugin:broken-context");
  });

  it("declares and verifies effective capability matrix across host-editable, native, opaque, and unknown backends", () => {
    const hostEditable = resolveBackendContextPolicy({
      runtime: "openclaw",
      kind: "openclaw",
      ownsNativeCompaction: false,
      hostCapabilities: OPENCLAW_EMBEDDED_CONTEXT_ENGINE_HOST.capabilities,
      provider: "openai",
      model: "gpt-5.4",
      observedProvider: "openai",
      observedModel: "gpt-5.4",
      capabilityGeneration: "gen-1",
      generationState: "effective",
      workingViewEnabled: true,
      baseContextTokens: 128_000,
      projectionStatus: "projected",
      wireObserved: true,
      usageObserved: true,
      actualTokens: 4_200,
      actualCostUsd: 0.012,
    });
    expect(hostEditable.backendClass).toBe("host-editable");
    expect(hostEditable.compactionOwner).toBe("host");
    expect(hostEditable.dualCompactionPrevented).toBe(false);
    expect(hostEditable.operations.find((o) => o.operation === "working-view")?.status).toBe("effective");
    expect(hostEditable.operations.find((o) => o.operation === "message-replacement")?.status).toBe("effective");
    expect(hostEditable.receipt.appliedOnWire).toBe(true);
    expect(hostEditable.receipt.tokens).toBe(4_200);
    expect(hostEditable.receipt.costUsd).toBe(0.012);

    const nativeOwner = resolveBackendContextPolicy({
      runtime: "codex",
      kind: "native",
      ownsNativeCompaction: true,
      hostCapabilities: CODEX_APP_SERVER_CONTEXT_ENGINE_HOST.capabilities,
      provider: "openai",
      model: "gpt-5.4",
      observedProvider: "openai",
      observedModel: "gpt-5.4",
      capabilityGeneration: "gen-1",
      generationState: "effective",
      contextEngine: {
        configuredId: "custom-compacting-engine",
        effectiveId: "custom-compacting-engine",
        owner: "plugin",
        ownsCompaction: true,
      },
      workingViewEnabled: true,
      baseContextTokens: 128_000,
      projectionStatus: "projected",
      wireObserved: false,
      usageObserved: false,
    });
    expect(nativeOwner.backendClass).toBe("native-compaction");
    expect(nativeOwner.compactionOwner).toBe("native-backend");
    expect(nativeOwner.dualCompactionPrevented).toBe(true);
    expect(nativeOwner.operations.find((o) => o.operation === "host-auto-compaction")).toMatchObject({
      status: "ignored",
      reason: "native-backend-owns-compaction-no-dual-owner",
    });
    expect(nativeOwner.operations.find((o) => o.operation === "working-view")?.status).toBe("unsupported");
    expect(nativeOwner.receipt.appliedOnWire).toBeNull();
    expect(nativeOwner.receipt.costUsd).toBeNull();

    const opaqueCli = resolveBackendContextPolicy({
      runtime: "opaque-cli",
      kind: "cli",
      ownsNativeCompaction: false,
      hostCapabilities: GENERIC_CLI_CONTEXT_ENGINE_HOST_CAPABILITIES,
      provider: "cli-vendor",
      model: "vendor-model",
      capabilityGeneration: "gen-1",
      generationState: "effective",
      workingViewEnabled: true,
      baseContextTokens: 64_000,
      projectionStatus: "projected",
      wireObserved: true,
      usageObserved: false,
    });
    expect(opaqueCli.backendClass).toBe("opaque");
    expect(opaqueCli.operations.find((o) => o.operation === "message-replacement")?.status).toBe("unsupported");
    expect(opaqueCli.operations.find((o) => o.operation === "working-view")?.status).toBe("unsupported");
    expect(opaqueCli.receipt.wireStatus).toBe("unsupported");
    expect(opaqueCli.receipt.appliedOnWire).toBeNull();
    expect(opaqueCli.receipt.usageStatus).toBe("unknown");
    expect(opaqueCli.receipt.tokens).toBeNull();
    expect(opaqueCli.receipt.costUsd).toBeNull();

    const unknownBackend = resolveBackendContextPolicy({
      runtime: "unregistered-runtime",
      kind: "unknown",
      ownsNativeCompaction: null,
      provider: "unknown-provider",
      model: "unknown-model",
      generationState: "missing",
      baseContextTokens: null,
    });
    expect(unknownBackend.backendClass).toBe("unknown");
    expect(unknownBackend.compactionOwner).toBe("unknown");
    expect(unknownBackend.receipt.appliedOnWire).toBeNull();
    expect(unknownBackend.receipt.costUsd).toBeNull();
  });

  it("never infers native capabilities from model names on host-editable runtimes", () => {
    for (const modelName of ["gpt-5-codex", "claude-native-memory", "o3-native-compaction"]) {
      const policy = buildSessionEffectivePolicy({
        cfg: makeBaseConfig(),
        workspaceId: "workspace:c11",
        sessionKey: "agent:main:main",
        agentId: "main",
        entry: makeSessionEntry({
          agentRuntimeOverride: "openclaw",
          model: modelName,
          modelOverride: `openai/${modelName}`,
        }),
        activeRun: { runId: "run-c11", sessionId: "sess-c11", startedAtMs: NOW },
        capabilityObservation: makeObservation({
          backendId: "openclaw",
          provider: "openai",
          model: modelName,
        }),
        queuedCount: 0,
        nowMs: NOW,
      });
      expect(policy.contextPolicy?.backendClass).toBe("host-editable");
      expect(policy.contextPolicy?.compactionOwner).toBe("host");
      expect(policy.contextPolicy?.nativeCapabilitySource).toBe("none");
      expect(
        policy.contextPolicy?.operations.find((o) => o.operation === "native-memory"),
      ).toMatchObject({
        status: "unsupported",
        reason: "native-capability-not-declared-never-inferred-from-model-name",
      });
      expect(
        policy.contextPolicy?.operations.find((o) => o.operation === "native-context-gating"),
      ).toMatchObject({
        status: "unsupported",
        reason: "native-capability-not-declared-never-inferred-from-model-name",
      });
    }
  });

  it("recomputes budget and available operations on model switch, capability generation change, and multimodal materials", async () => {
    const multimodalMessages = [
      {
        role: "user",
        content: [
          { type: "text", text: "Inspect architecture diagram and audio clip" },
          { type: "image", mimeType: "image/png", data: "base64-stub" },
          { type: "input_audio", mimeType: "audio/wav", data: "audio-stub" },
          { type: "document", mimeType: "application/pdf", data: "pdf-stub" },
        ],
      },
    ] as unknown as AgentMessage[];
    const summary = inspectMultimodalMaterials(multimodalMessages);
    expect(summary.hasMultimodal).toBe(true);
    expect(summary.kinds).toEqual(["audio", "document", "image"]);
    expect(summary.blockCount).toBe(3);
    expect(summary.reservedTokens).toBe(1024 + 1536 + 1536);

    const switched = buildSessionEffectivePolicy({
      cfg: makeBaseConfig({
        runtime: { contextFamily: { workingView: { enabled: true } } } as never,
      }),
      workspaceId: "workspace:c11",
      sessionKey: "agent:main:main",
      agentId: "main",
      entry: makeSessionEntry({
        model: "gpt-5.4-mini",
        modelOverride: "openai/gpt-5.4-mini",
      }),
      activeRun: { runId: "run-c11", sessionId: "sess-c11", startedAtMs: NOW },
      capabilityObservation: makeObservation({
        backendId: "openclaw",
        provider: "openai",
        model: "gpt-5.4",
        generation: "gen-2",
      }),
      previousCapabilityGeneration: "gen-1",
      messages: multimodalMessages,
      queuedCount: 0,
      nowMs: NOW,
    });

    expect(switched.contextPolicy?.budget.recomputed).toBe(true);
    expect(switched.contextPolicy?.budget.recomputeReasons).toEqual(
      expect.arrayContaining([
        "model-switched",
        "capability-generation-changed",
        "multimodal-material",
      ]),
    );
    expect(switched.contextPolicy?.budget.status).toBe("unverified");
    expect(switched.contextPolicy?.budget.availablePromptTokens).toBe(128_000 - summary.reservedTokens);
    expect(
      switched.contextPolicy?.operations.find((o) => o.operation === "working-view"),
    ).toMatchObject({
      status: "ignored",
      reason: "recompute-required-after-model-or-generation-change",
    });
    expect(
      switched.contextPolicy?.operations.find((o) => o.operation === "multimodal-text-compaction"),
    ).toMatchObject({
      status: "unsupported",
      reason: "multimodal-attachments-preserve-binary-blocks",
    });

    // Verify assembleHarnessContextEngine passes recomputed multimodal tokenBudget and invalidates cache on model/generation switch.
    registerAgentHarness({
      id: "codex",
      label: "Codex Test Harness",
      contextEngineHostCapabilities: CODEX_APP_SERVER_CONTEXT_ENGINE_HOST.capabilities,
      supports: () => ({ supported: true }),
      runAttempt: async () => ({} as never),
      compact: async () => ({ ok: true, compacted: false }),
    });
    const seenBudgets: Array<number | undefined> = [];
    const engine: ContextEngine = {
      info: { id: "custom-view", name: "Custom View Engine", ownsCompaction: true },
      async ingest() {
        return { ingested: false };
      },
      async assemble(params) {
        seenBudgets.push(params.tokenBudget);
        return {
          messages: params.messages,
          estimatedTokens: 256,
          systemPromptAddition: `model:${params.model}`,
        };
      },
      async compact() {
        return { ok: true, compacted: false };
      },
    };

    await runWithHarnessContextBudget(
      {
        sessionId: "sess-native",
        sessionKey: "agent:main:native",
        runId: "run-native",
        provider: "openai",
        modelId: "gpt-5.4",
        agentHarnessId: "codex",
        config: makeBaseConfig(),
      } as never,
      true,
      async () => {
        const first = await assembleHarnessContextEngine({
          contextEngine: engine,
          sessionId: "sess-native",
          sessionKey: "agent:main:native",
          messages: multimodalMessages,
          tokenBudget: 16_000,
          modelId: "gpt-5.4",
          capabilityGeneration: "gen-1",
        });
        const second = await assembleHarnessContextEngine({
          contextEngine: engine,
          sessionId: "sess-native",
          sessionKey: "agent:main:native",
          messages: multimodalMessages,
          tokenBudget: 16_000,
          modelId: "gpt-5.4-mini",
          capabilityGeneration: "gen-2",
          previousCapabilityGeneration: "gen-1",
        });
        expect(first?.systemPromptAddition).toContain("model:gpt-5.4");
        expect(second?.systemPromptAddition).toContain("model:gpt-5.4-mini");
        return {} as never;
      },
    );

    expect(seenBudgets).toEqual([16_000 - summary.reservedTokens, 16_000 - summary.reservedTokens]);
    const receipt = getLastHarnessContextApplicationReceipt();
    expect(receipt?.backendClass).toBe("native-compaction");
    expect(receipt?.compactionOwner).toBe("native-backend");
    expect(receipt?.dualCompactionPrevented).toBe(true);
    expect(receipt?.wireStatus).toBe("missing");
    expect(receipt?.appliedOnWire).toBeNull();
    expect(receipt?.usageStatus).toBe("unknown");
    expect(receipt?.tokens).toBeNull();
    expect(receipt?.costUsd).toBeNull();
  });

  it("prevents dual compaction owners when native backend owns compaction", async () => {
    const maintainSpy = vi.fn(async () => ({
      changed: true,
      bytesFreed: 100,
      rewrittenEntries: 1,
    }));
    const engine: ContextEngine = {
      info: { id: "plugin-compact", name: "Plugin Compact", ownsCompaction: true },
      async ingest() {
        return { ingested: false };
      },
      async assemble(params) {
        return { messages: params.messages, estimatedTokens: 0 };
      },
      async compact() {
        return { ok: true, compacted: true };
      },
      maintain: maintainSpy,
    };

    const maintenanceResult = await runHarnessContextEngineMaintenance({
      contextEngine: engine,
      sessionId: "sess-dual",
      sessionKey: "agent:main:dual",
      sessionFile: "D:/tmp/unused-session.jsonl",
      reason: "compaction",
      ownsNativeCompaction: true,
    });

    expect(maintenanceResult).toMatchObject({
      changed: false,
      bytesFreed: 0,
      rewrittenEntries: 0,
      reason: "native-backend-owns-compaction-no-dual-owner",
    });
    expect(maintainSpy).not.toHaveBeenCalled();
  });

  it("quarantines broken plugin context engines (throw or malformed assemble) and falls back to legacy without expanding permissions", async () => {
    registerContextEngineForOwner(
      "broken-assemble-shape",
      async () => ({
        info: { id: "broken-assemble-shape", name: "Broken Shape Plugin", ownsCompaction: true },
        async ingest() {
          return { ingested: false };
        },
        async assemble() {
          return { messages: "corrupted-non-array" as unknown as AgentMessage[], estimatedTokens: 0 };
        },
        async compact() {
          return { ok: true, compacted: false };
        },
      }),
      "plugin:broken-context",
      { allowSameOwnerRefresh: true },
    );

    const cfg = makeBaseConfig({
      plugins: { slots: { contextEngine: "broken-assemble-shape" } },
    });
    const engine = await resolveContextEngine(cfg);
    const originalMessages = [{ role: "user", content: "hello" }] as AgentMessage[];
    const assembled = await engine.assemble({
      sessionId: "sess-broken",
      messages: originalMessages,
      tokenBudget: 8_000,
    });

    expect(assembled.messages).toEqual(originalMessages);
    expect(engine.info.id).toBe("legacy");
    expect(engine.info.ownsCompaction).toBeUndefined();
    expect(resolveContextEngineOwnerPluginId(engine)).toBeUndefined();
    expect(listContextEngineQuarantines().some((q) => q.engineId === "broken-assemble-shape")).toBe(true);

    const inspected = inspectContextEngineEffectiveState(engine, "broken-assemble-shape");
    expect(inspected).toMatchObject({
      configuredId: "broken-assemble-shape",
      effectiveId: "legacy",
      owner: "core",
      ownsCompaction: false,
      quarantined: true,
      fallbackApplied: true,
      permissionExpanded: false,
    });

    const effectivePolicy = buildSessionEffectivePolicy({
      cfg,
      workspaceId: "workspace:c11",
      sessionKey: "agent:main:main",
      agentId: "main",
      entry: makeSessionEntry(),
      activeRun: { runId: "run-c11", sessionId: "sess-c11", startedAtMs: NOW },
      capabilityObservation: makeObservation(),
      queuedCount: 0,
      nowMs: NOW,
    });
    expect(effectivePolicy.contextPolicy?.contextEngine).toMatchObject({
      configuredId: "broken-assemble-shape",
      effectiveId: "legacy",
      owner: "core",
      quarantined: true,
      fallbackApplied: true,
      permissionExpanded: false,
    });
  });

  it("gates unsupported host message replacements in ContextOrchestrator and supports clean per-backend rollback", async () => {
    const opaqueTurnId = "c11-opaque-turn";
    const original = [{ role: "user", content: "keep original history" }] as AgentMessage[];
    const rewritten = [{ role: "user", content: "rewritten by host" }] as AgentMessage[];

    const { lineage: opaqueLineage } = await computeContextExtraSystemPrompt(
      "base",
      makeBaseConfig(),
      {
        turnId: opaqueTurnId,
        deferProjection: true,
        backendContextPolicy: {
          runtime: "opaque-cli",
          kind: "cli",
          ownsNativeCompaction: false,
          hostCapabilities: GENERIC_CLI_CONTEXT_ENGINE_HOST_CAPABILITIES,
          provider: "vendor",
          model: "vendor-1",
          generationState: "effective",
          wireObserved: false,
          usageObserved: false,
        },
      },
    );
    collectContextOrchestratorCandidate(opaqueTurnId, {
      authorityObjectId: "wv-1",
      authorityVersion: "1",
      sourceId: "working-view",
      channel: "cvk_addition",
      target: "message_replacement",
      text: "rewritten by host",
      messageReplacement: { original, replacement: rewritten },
    });
    const finalizedOpaque = finalizeContextOrchestratorTurn({
      turnId: opaqueTurnId,
      messages: original,
      seal: false,
    });
    expect(finalizedOpaque.messages).toEqual(original);
    expect(finalizedOpaque.projection.messageReplacement).toBeUndefined();
    expect(opaqueLineage.applicationReceipt).toMatchObject({
      backendClass: "opaque",
      wireStatus: "unsupported",
      appliedOnWire: null,
      usageStatus: "unknown",
      tokens: null,
      costUsd: null,
      policyRollback: false,
    });
    endContextOrchestratorTurn(opaqueTurnId);
    endTurnInjectionBudget(opaqueTurnId);

    // Per-backend rollback keeps native capability negotiation & original fallback intact.
    const rollbackTurnId = "c11-rollback-turn";
    const { lineage: rollbackLineage } = await computeContextExtraSystemPrompt(
      "base",
      makeBaseConfig({
        runtime: {
          memory: { injectPilot: { enabled: true } },
          vtoken: { assembly: { enabled: true } },
        } as never,
      }),
      {
        turnId: rollbackTurnId,
        deferProjection: true,
        backendContextPolicy: {
          runtime: "opaque-cli",
          kind: "cli",
          ownsNativeCompaction: false,
          hostCapabilities: GENERIC_CLI_CONTEXT_ENGINE_HOST_CAPABILITIES,
          explicitNativeCapabilities: { nativeMemory: true },
          policyDisabled: true,
        },
      },
    );
    expect(rollbackLineage.nativeContext?.nativeMemory).toBe(true);
    expect(rollbackLineage.nativeContext?.memoryPilotDisabled).toBe(true);
    expect(rollbackLineage.applicationReceipt?.policyRollback).toBe(true);
    endContextOrchestratorTurn(rollbackTurnId);
    endTurnInjectionBudget(rollbackTurnId);
  });

  it("does not promote a registered native harness without compact capability to native-compaction owner", () => {
    registerAgentHarness({
      id: "codex",
      label: "Opaque Native Without Compact",
      contextEngineHostCapabilities: ["bootstrap", "after-turn"],
      supports: () => ({ supported: true }),
      runAttempt: async () => ({} as never),
    });

    const policy = buildSessionEffectivePolicy({
      cfg: makeBaseConfig(),
      workspaceId: "workspace:c11",
      sessionKey: "agent:main:main",
      agentId: "main",
      entry: makeSessionEntry({
        agentRuntimeOverride: "codex",
      }),
      activeRun: { runId: "run-c11", sessionId: "sess-c11", startedAtMs: NOW },
      capabilityObservation: makeObservation({ backendId: "codex" }),
      queuedCount: 0,
      nowMs: NOW,
    });

    expect(policy.contextPolicy?.backendClass).toBe("opaque");
    expect(policy.contextPolicy?.compactionOwner).toBe("unknown");
    expect(policy.contextPolicy?.nativeCapabilitySource).toBe("none");
    expect(
      policy.contextPolicy?.operations.find((o) => o.operation === "manual-compaction")?.status,
    ).toBe("unverified");
    expect(
      policy.compatibility.find((row) => row.parameter === "manual-compaction"),
    ).toMatchObject({
      backend: "codex",
      status: "unsupported",
    });
    expect(
      policy.compatibility.some(
        (row) => row.parameter === "manual-compaction" && row.status === "effective",
      ),
    ).toBe(false);

    const direct = resolveBackendContextPolicy({
      runtime: "custom-native-no-compact",
      kind: "native",
      ownsNativeCompaction: false,
      hostCapabilities: ["bootstrap", "after-turn"],
      provider: "vendor",
      model: "vendor-native",
      generationState: "effective",
      baseContextTokens: 64_000,
    });
    expect(direct.backendClass).toBe("opaque");
    expect(direct.compactionOwner).toBe("unknown");
    expect(direct.operations.find((o) => o.operation === "manual-compaction")?.status).toBe(
      "unverified",
    );
  });

  it("reads real registered plugin owner and resolved ownsCompaction in Gateway effective policy", async () => {
    registerContextEngineForOwner(
      "healthy-plugin-compact",
      async () => ({
        info: { id: "healthy-plugin-compact", name: "Healthy Plugin Compact", ownsCompaction: true },
        async ingest() {
          return { ingested: false };
        },
        async assemble(params) {
          return { messages: params.messages, estimatedTokens: 0 };
        },
        async compact() {
          return { ok: true, compacted: false };
        },
      }),
      "plugin:broken-context",
      { allowSameOwnerRefresh: true },
    );

    const cfg = makeBaseConfig({
      plugins: { slots: { contextEngine: "healthy-plugin-compact" } },
    });
    const resolved = await resolveContextEngine(cfg);
    const policy = buildSessionEffectivePolicy({
      cfg,
      workspaceId: "workspace:c11",
      sessionKey: "agent:main:main",
      agentId: "main",
      entry: makeSessionEntry(),
      activeRun: { runId: "run-c11", sessionId: "sess-c11", startedAtMs: NOW },
      capabilityObservation: makeObservation(),
      contextEngine: resolved,
      queuedCount: 0,
      nowMs: NOW,
    });

    expect(policy.contextPolicy?.contextEngine).toMatchObject({
      configuredId: "healthy-plugin-compact",
      effectiveId: "healthy-plugin-compact",
      owner: "plugin",
      quarantined: false,
      fallbackApplied: false,
      permissionExpanded: false,
    });
    expect(policy.contextPolicy?.compactionOwner).toBe("context-engine");
    expect(policy.contextPolicy?.dualCompactionPrevented).toBe(true);
    expect(
      policy.contextPolicy?.operations.find((o) => o.operation === "host-auto-compaction"),
    ).toMatchObject({
      status: "ignored",
      reason: "context-engine-owns-compaction-no-dual-owner",
    });
  });

  it("quarantines a plugin whose compact() throws and routes subsequent calls to legacy without expanding permissions", async () => {
    registerContextEngineForOwner(
      "broken-compact-plugin",
      async () => ({
        info: { id: "broken-compact-plugin", name: "Broken Compact", ownsCompaction: true },
        async ingest() {
          return { ingested: false };
        },
        async assemble(params) {
          return { messages: params.messages, estimatedTokens: 0 };
        },
        async compact() {
          throw new Error("plugin compact crashed");
        },
      }),
      "plugin:broken-context",
      { allowSameOwnerRefresh: true },
    );

    const cfg = makeBaseConfig({
      plugins: { slots: { contextEngine: "broken-compact-plugin" } },
    });
    const engine = await resolveContextEngine(cfg);
    await expect(
      engine.compact({ sessionId: "sess-compact", sessionFile: "D:/tmp/unused.jsonl" }),
    ).rejects.toThrow("plugin compact crashed");

    expect(listContextEngineQuarantines().some((q) => q.engineId === "broken-compact-plugin")).toBe(
      true,
    );
    expect(engine.info.id).toBe("legacy");
    expect(resolveContextEngineOwnerPluginId(engine)).toBeUndefined();
    const subsequentCompact = await engine.compact({
      sessionId: "sess-compact",
      sessionFile: "D:/tmp/unused.jsonl",
    });
    expect(subsequentCompact).toMatchObject({ ok: true, compacted: false, reason: "legacy" });
    expect(inspectContextEngineEffectiveState(engine, "broken-compact-plugin")).toMatchObject({
      effectiveId: "legacy",
      owner: "core",
      ownsCompaction: false,
      quarantined: true,
      fallbackApplied: true,
      permissionExpanded: false,
    });
  });

  it("quarantines a plugin whose prepareSubagentSpawn() throws and routes subsequent calls to legacy", async () => {
    registerContextEngineForOwner(
      "broken-subagent-plugin",
      async () => ({
        info: { id: "broken-subagent-plugin", name: "Broken Subagent", ownsCompaction: true },
        async ingest() {
          return { ingested: false };
        },
        async assemble(params) {
          return { messages: params.messages, estimatedTokens: 0 };
        },
        async compact() {
          return { ok: true, compacted: false };
        },
        async prepareSubagentSpawn() {
          throw new Error("subagent spawn hook failed");
        },
      }),
      "plugin:broken-context",
      { allowSameOwnerRefresh: true },
    );

    const cfg = makeBaseConfig({
      plugins: { slots: { contextEngine: "broken-subagent-plugin" } },
    });
    const engine = await resolveContextEngine(cfg);
    await expect(
      engine.prepareSubagentSpawn?.({
        parentSessionKey: "agent:main:main",
        childSessionKey: "agent:main:child",
      }),
    ).rejects.toThrow("subagent spawn hook failed");

    expect(
      listContextEngineQuarantines().some((q) => q.engineId === "broken-subagent-plugin"),
    ).toBe(true);
    expect(engine.info.id).toBe("legacy");
    expect(resolveContextEngineOwnerPluginId(engine)).toBeUndefined();
    const subsequentAssemble = await engine.assemble({
      sessionId: "sess-subagent",
      messages: [{ role: "user", content: "preserved" }] as AgentMessage[],
      tokenBudget: 8_000,
    });
    expect(subsequentAssemble.messages).toEqual([{ role: "user", content: "preserved" }]);
    expect(inspectContextEngineEffectiveState(engine, "broken-subagent-plugin")).toMatchObject({
      effectiveId: "legacy",
      owner: "core",
      ownsCompaction: false,
      quarantined: true,
      fallbackApplied: true,
      permissionExpanded: false,
    });
  });

  it("preserves original tokenBudget on multimodal turns when policyDisabled rollback is set", async () => {
    const multimodalMessages = [
      {
        role: "user",
        content: [{ type: "image", mimeType: "image/png", data: "stub" }],
      },
    ] as unknown as AgentMessage[];
    const seenBudgets: Array<number | undefined> = [];
    const engine: ContextEngine = {
      info: { id: "legacy", name: "Legacy Context Engine" },
      async ingest() {
        return { ingested: false };
      },
      async assemble(params) {
        seenBudgets.push(params.tokenBudget);
        return { messages: params.messages, estimatedTokens: 0 };
      },
      async compact() {
        return { ok: true, compacted: false };
      },
    };

    await assembleHarnessContextEngine({
      contextEngine: engine,
      sessionId: "sess-rollback-budget",
      messages: multimodalMessages,
      tokenBudget: 16_000,
      modelId: "gpt-5.4",
      policyDisabled: true,
    });

    expect(seenBudgets).toEqual([16_000]);
    const receipt = getLastHarnessContextApplicationReceipt();
    expect(receipt?.policyRollback).toBe(true);
    expect(receipt?.budget.availablePromptTokens).toBe(16_000);
    expect(receipt?.budget.reservedMultimodalTokens).toBe(0);
  });
});
