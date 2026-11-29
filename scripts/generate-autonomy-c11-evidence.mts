import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import type { AgentMessage } from "../openclaw_runtime/src/agents/runtime/index.js";
import type { OpenClawConfig } from "../openclaw_runtime/src/config/types.openclaw.js";
import type { SessionEntry } from "../openclaw_runtime/src/config/sessions/types.js";
import type { RuntimeEffectiveCapabilityObservationRead } from "../openclaw_runtime/src/agents/runtime-effective-capability.js";
import {
  clearAgentHarnesses,
  registerAgentHarness,
} from "../openclaw_runtime/src/agents/harness/registry.js";
import {
  assembleHarnessContextEngine,
  getLastHarnessContextApplicationReceipt,
  resetHarnessContextApplicationReceiptsForTests,
  runHarnessContextEngineMaintenance,
  runWithHarnessContextBudget,
} from "../openclaw_runtime/src/agents/harness/context-engine-lifecycle.js";
import {
  inspectMultimodalMaterials,
  resolveBackendContextPolicy,
} from "../openclaw_runtime/src/context-engine/backend-capability-policy.js";
import {
  collectContextOrchestratorCandidate,
  computeContextExtraSystemPrompt,
  endContextOrchestratorTurn,
  finalizeContextOrchestratorTurn,
  resetContextOrchestratorLineageForTests,
} from "../openclaw_runtime/src/context-engine/context-orchestrator.js";
import {
  CODEX_APP_SERVER_CONTEXT_ENGINE_HOST,
  GENERIC_CLI_CONTEXT_ENGINE_HOST_CAPABILITIES,
  OPENCLAW_EMBEDDED_CONTEXT_ENGINE_HOST,
} from "../openclaw_runtime/src/context-engine/host-compat.js";
import {
  clearContextEngineRuntimeQuarantine,
  clearContextEnginesForOwner,
  inspectContextEngineEffectiveState,
  registerContextEngineForOwner,
  resolveContextEngine,
  resolveContextEngineOwnerPluginId,
} from "../openclaw_runtime/src/context-engine/registry.js";
import { endTurnInjectionBudget } from "../openclaw_runtime/src/context-engine/turn-injection-budget.js";
import type { ContextEngine } from "../openclaw_runtime/src/context-engine/types.js";
import { buildSessionEffectivePolicy } from "../openclaw_runtime/src/gateway/session-effective-policy.js";

const FIXED_NOW = Date.parse("2026-11-30T00:00:00.000Z");
const outArgIdx = process.argv.indexOf("--output-dir");
const outputDir = resolve(
  outArgIdx >= 0 && process.argv[outArgIdx + 1]
    ? process.argv[outArgIdx + 1]!
    : "harness/specs/fixtures/autonomy-context-system/backend-capabilities/20261130-c11",
);

function gitValue(args: string[]): string {
  return execFileSync("git", args, { encoding: "utf8" }).trim();
}

function sha256(content: string): string {
  return `sha256:${createHash("sha256").update(content, "utf8").digest("hex")}`;
}

function legacyEngine(): ContextEngine {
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

async function main(): Promise<void> {
  mkdirSync(outputDir, { recursive: true });
  resetContextOrchestratorLineageForTests();
  resetHarnessContextApplicationReceiptsForTests();
  clearContextEngineRuntimeQuarantine();
  clearContextEnginesForOwner("core");
  clearContextEnginesForOwner("plugin:broken-c11");
  registerContextEngineForOwner("legacy", async () => legacyEngine(), "core", {
    allowSameOwnerRefresh: true,
  });
  clearAgentHarnesses();
  registerAgentHarness({
    id: "codex",
    label: "Codex App Server",
    contextEngineHostCapabilities: CODEX_APP_SERVER_CONTEXT_ENGINE_HOST.capabilities,
    supports: () => ({ supported: true }),
    runAttempt: async () => ({} as never),
    compact: async () => ({ ok: true, compacted: false }),
  });

  const identity = {
    driven_by: "agent" as const,
    actor: "codex/autonomy-c11-01a22829",
    nodeId: "TF-1012",
    parentNodeId: "TF-0967",
    spec: "harness/specs/tasks/autonomy-context-c11.md",
    branch: gitValue(["branch", "--show-current"]),
    baseCommit: gitValue(["rev-parse", "HEAD"]),
    generatedAt: new Date(FIXED_NOW).toISOString(),
  };

  const multimodalMessages = [
    {
      role: "user",
      content: [
        { type: "text", text: "Check screenshot and PDF spec" },
        { type: "image", mimeType: "image/png", data: "stub" },
        { type: "document", mimeType: "application/pdf", data: "stub" },
      ],
    },
  ] as unknown as AgentMessage[];
  const multimodalSummary = inspectMultimodalMaterials(multimodalMessages);

  // Capture Gateway compatibility rows when a native codex harness is registered without compact().
  clearAgentHarnesses();
  registerAgentHarness({
    id: "codex",
    label: "Codex Without Compact",
    contextEngineHostCapabilities: ["bootstrap", "after-turn"],
    supports: () => ({ supported: true }),
    runAttempt: async () => ({} as never),
  });
  const noCompactGatewayPolicy = buildSessionEffectivePolicy({
    cfg: {
      agents: { defaults: { contextTokens: 64_000 }, list: [{ id: "main" }] },
    } as OpenClawConfig,
    workspaceId: "workspace:c11",
    sessionKey: "agent:main:main",
    agentId: "main",
    entry: {
      sessionId: "sess-no-compact",
      updatedAt: FIXED_NOW,
      modelProvider: "openai",
      model: "gpt-5.4",
      agentRuntimeOverride: "codex",
      contextTokens: 64_000,
    } as SessionEntry,
    activeRun: { runId: "run-no-compact", sessionId: "sess-no-compact", startedAtMs: FIXED_NOW },
    capabilityObservation: { state: "missing", reason: "no-observation" } as never,
    queuedCount: 0,
    nowMs: FIXED_NOW,
  });
  clearAgentHarnesses();
  registerAgentHarness({
    id: "codex",
    label: "Codex App Server",
    contextEngineHostCapabilities: CODEX_APP_SERVER_CONTEXT_ENGINE_HOST.capabilities,
    supports: () => ({ supported: true }),
    runAttempt: async () => ({} as never),
    compact: async () => ({ ok: true, compacted: false }),
  });

  const matrixCases = [
    {
      caseId: "host-editable-openclaw-wire-observed",
      policy: resolveBackendContextPolicy({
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
        actualTokens: 3_840,
        actualCostUsd: 0.011,
      }),
    },
    {
      caseId: "host-editable-model-name-no-native-inference",
      policy: resolveBackendContextPolicy({
        runtime: "openclaw",
        kind: "openclaw",
        ownsNativeCompaction: false,
        hostCapabilities: OPENCLAW_EMBEDDED_CONTEXT_ENGINE_HOST.capabilities,
        provider: "openai",
        model: "gpt-5-codex-native-memory",
        observedProvider: "openai",
        observedModel: "gpt-5-codex-native-memory",
        capabilityGeneration: "gen-1",
        generationState: "effective",
        workingViewEnabled: true,
        baseContextTokens: 128_000,
        projectionStatus: "projected",
        wireObserved: false,
        usageObserved: false,
      }),
    },
    {
      caseId: "native-compaction-codex-single-owner",
      policy: resolveBackendContextPolicy({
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
          configuredId: "plugin-compact",
          effectiveId: "plugin-compact",
          owner: "plugin",
          ownsCompaction: true,
        },
        workingViewEnabled: true,
        baseContextTokens: 128_000,
        projectionStatus: "projected",
        wireObserved: false,
        usageObserved: false,
      }),
    },
    {
      caseId: "opaque-cli-backend",
      policy: resolveBackendContextPolicy({
        runtime: "opaque-cli",
        kind: "cli",
        ownsNativeCompaction: false,
        hostCapabilities: GENERIC_CLI_CONTEXT_ENGINE_HOST_CAPABILITIES,
        provider: "vendor",
        model: "vendor-1",
        capabilityGeneration: "gen-1",
        generationState: "effective",
        workingViewEnabled: true,
        baseContextTokens: 64_000,
        projectionStatus: "projected",
        wireObserved: false,
        usageObserved: false,
      }),
    },
    {
      caseId: "unknown-unregistered-backend",
      policy: resolveBackendContextPolicy({
        runtime: "unregistered-backend",
        kind: "unknown",
        ownsNativeCompaction: null,
        provider: "unknown",
        model: "unknown",
        generationState: "missing",
        baseContextTokens: null,
      }),
    },
    {
      caseId: "native-harness-without-compact-not-compaction-owner",
      gatewayCompatibility: noCompactGatewayPolicy.compatibility,
      policy: resolveBackendContextPolicy({
        runtime: "opaque-native-no-compact",
        kind: "native",
        ownsNativeCompaction: false,
        hostCapabilities: ["bootstrap", "after-turn"],
        provider: "vendor",
        model: "vendor-native",
        generationState: "effective",
        baseContextTokens: 64_000,
      }),
    },
    {
      caseId: "multimodal-model-generation-recompute",
      policy: resolveBackendContextPolicy({
        runtime: "openclaw",
        kind: "openclaw",
        ownsNativeCompaction: false,
        hostCapabilities: OPENCLAW_EMBEDDED_CONTEXT_ENGINE_HOST.capabilities,
        provider: "openai",
        model: "gpt-5.4-mini",
        observedProvider: "openai",
        observedModel: "gpt-5.4",
        capabilityGeneration: "gen-2",
        previousCapabilityGeneration: "gen-1",
        generationState: "effective",
        workingViewEnabled: true,
        baseContextTokens: 128_000,
        messages: multimodalMessages,
        projectionStatus: "not-projected",
        wireObserved: false,
        usageObserved: false,
      }),
    },
  ];

  // Effective application receipts from real runtime paths (orchestrator + harness lifecycle).
  const receipts: Record<string, unknown>[] = [];

  const opaqueTurnId = "evidence-c11-opaque";
  const origMessages = [{ role: "user", content: "preserve original" }] as AgentMessage[];
  const { lineage: opaqueLineage } = await computeContextExtraSystemPrompt(
    "base",
    {} as OpenClawConfig,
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
    authorityObjectId: "wv-opaque",
    authorityVersion: "1",
    sourceId: "working-view",
    channel: "cvk_addition",
    target: "message_replacement",
    text: "disallowed rewrite",
    messageReplacement: {
      original: origMessages,
      replacement: [{ role: "user", content: "rewritten" }] as AgentMessage[],
    },
  });
  const finalizedOpaque = finalizeContextOrchestratorTurn({
    turnId: opaqueTurnId,
    messages: origMessages,
    seal: false,
  });
  receipts.push({
    scenario: "orchestrator-opaque-message-replacement-blocked",
    messageReplacementBlocked: finalizedOpaque.projection.messageReplacement === undefined,
    receipt: opaqueLineage.applicationReceipt,
  });
  endContextOrchestratorTurn(opaqueTurnId);
  endTurnInjectionBudget(opaqueTurnId);

  const observedBudgets: Array<number | undefined> = [];
  await runWithHarnessContextBudget(
    {
      sessionId: "sess-ev",
      sessionKey: "agent:main:ev",
      runId: "run-ev",
      provider: "openai",
      modelId: "gpt-5.4",
      agentHarnessId: "codex",
      config: {} as OpenClawConfig,
    } as never,
    true,
    async () => {
      const engine: ContextEngine = {
        info: { id: "native-view", name: "Native View", ownsCompaction: true },
        async ingest() {
          return { ingested: false };
        },
        async assemble(params) {
          observedBudgets.push(params.tokenBudget);
          return {
            messages: params.messages,
            estimatedTokens: 100,
            systemPromptAddition: `model:${params.model}`,
          };
        },
        async compact() {
          return { ok: true, compacted: false };
        },
      };
      await assembleHarnessContextEngine({
        contextEngine: engine,
        sessionId: "sess-ev",
        sessionKey: "agent:main:ev",
        messages: multimodalMessages,
        tokenBudget: 16_000,
        modelId: "gpt-5.4",
        capabilityGeneration: "gen-1",
      });
      return {} as never;
    },
  );
  receipts.push({
    scenario: "harness-native-multimodal-recomputed-budget-missing-wire-usage",
    inputTokenBudget: 16_000,
    multimodalReservedTokens: multimodalSummary.reservedTokens,
    effectiveAssembleBudget: observedBudgets[0] ?? null,
    receipt: getLastHarnessContextApplicationReceipt(),
  });

  const rollbackTurnId = "evidence-c11-rollback";
  const { lineage: rollbackLineage } = await computeContextExtraSystemPrompt(
    "base",
    {
      runtime: {
        memory: { injectPilot: { enabled: true } },
        vtoken: { assembly: { enabled: true } },
      },
    } as unknown as OpenClawConfig,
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
  receipts.push({
    scenario: "per-backend-policy-rollback-preserves-native-capabilities",
    nativeContextPreserved: rollbackLineage.nativeContext?.nativeMemory === true,
    receipt: rollbackLineage.applicationReceipt,
  });
  endContextOrchestratorTurn(rollbackTurnId);
  endTurnInjectionBudget(rollbackTurnId);

  // Degradation cases: dual compaction prevention + broken plugin quarantine/fallback + policy projection.
  let maintenanceInvoked = false;
  const dualCompactionOutcome = await runHarnessContextEngineMaintenance({
    contextEngine: {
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
      async maintain() {
        maintenanceInvoked = true;
        return { changed: true, bytesFreed: 50, rewrittenEntries: 1 };
      },
    },
    sessionId: "sess-dual",
    sessionKey: "agent:main:dual",
    sessionFile: "D:/tmp/unused.jsonl",
    reason: "compaction",
    ownsNativeCompaction: true,
  });

  registerContextEngineForOwner(
    "broken-c11-plugin",
    async () => ({
      info: { id: "broken-c11-plugin", name: "Broken C11 Plugin", ownsCompaction: true },
      async ingest() {
        return { ingested: false };
      },
      async assemble() {
        return { messages: null as unknown as AgentMessage[], estimatedTokens: 0 };
      },
      async compact() {
        return { ok: true, compacted: false };
      },
    }),
    "plugin:broken-c11",
    { allowSameOwnerRefresh: true },
  );
  const brokenCfg = {
    agents: { defaults: { contextTokens: 128_000 }, list: [{ id: "main" }] },
    plugins: { slots: { contextEngine: "broken-c11-plugin" } },
  } as OpenClawConfig;
  const resolvedBroken = await resolveContextEngine(brokenCfg);
  const fallbackAssemble = await resolvedBroken.assemble({
    sessionId: "sess-broken",
    messages: origMessages,
    tokenBudget: 8_000,
  });
  const inspectedBroken = inspectContextEngineEffectiveState(resolvedBroken, "broken-c11-plugin");
  const policyAfterQuarantine = buildSessionEffectivePolicy({
    cfg: brokenCfg,
    workspaceId: "workspace:c11",
    sessionKey: "agent:main:main",
    agentId: "main",
    entry: {
      sessionId: "sess-broken",
      updatedAt: FIXED_NOW,
      modelProvider: "openai",
      model: "gpt-5.4",
      agentRuntimeOverride: "openclaw",
      contextTokens: 128_000,
    } as SessionEntry,
    activeRun: { runId: "run-broken", sessionId: "sess-broken", startedAtMs: FIXED_NOW },
    capabilityObservation: {
      state: "available",
      reason: null,
      observation: {
        workspaceId: "workspace:c11",
        sessionKey: "agent:main:main",
        sessionId: "sess-broken",
        runId: "run-broken",
        backendId: "openclaw",
        provider: "openai",
        model: "gpt-5.4",
        effort: "medium",
        observedAtMs: FIXED_NOW,
        result: {
          source: "runtime",
          effectiveToolNames: ["read"],
          effectiveDigest: "sha256:c11",
          ack: {
            state: "acknowledged",
            generation: "gen-1",
            source: "runtime.flags.ack",
            rejectedFields: [],
            observedAt: new Date(FIXED_NOW).toISOString(),
          },
          profile: { runtimeGeneration: "gen-1", entries: [] },
        },
      },
    } as unknown as RuntimeEffectiveCapabilityObservationRead,
    queuedCount: 0,
    nowMs: FIXED_NOW,
  });

  const files: Record<string, unknown> = {
    "backend-capability-matrix.json": {
      schema: "AutonomyBackendCapabilityMatrix/v1",
      ...identity,
      caseCount: matrixCases.length,
      cases: matrixCases,
    },
    "effective-application-receipts.json": {
      schema: "AutonomyEffectiveApplicationReceipts/v1",
      ...identity,
      receiptCount: receipts.length,
      receipts,
    },
    "degradation-cases.json": {
      schema: "AutonomyBackendDegradationCases/v1",
      ...identity,
      dualCompactionPrevention: {
        maintenanceInvoked,
        outcome: dualCompactionOutcome,
      },
      brokenPluginQuarantine: {
        configuredId: "broken-c11-plugin",
        effectiveInfoId: resolvedBroken.info.id,
        ownerPluginIdAfterQuarantine: resolveContextEngineOwnerPluginId(resolvedBroken) ?? null,
        preservedPreCallMessages:
          JSON.stringify(fallbackAssemble.messages) === JSON.stringify(origMessages),
        inspected: inspectedBroken,
        sessionPolicyContextEngine: policyAfterQuarantine.contextPolicy?.contextEngine ?? null,
      },
    },
  };

  const hashes: Record<string, string> = {};
  for (const [name, payload] of Object.entries(files)) {
    const text = `${JSON.stringify(payload, null, 2)}\n`;
    writeFileSync(join(outputDir, name), text, "utf8");
    hashes[name] = sha256(text);
  }
  console.log(JSON.stringify({ ok: true, outputDir, hashes }, null, 2));
}

await main();
