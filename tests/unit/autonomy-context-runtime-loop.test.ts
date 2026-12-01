// @vitest-environment node
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Type } from "@sinclair/typebox";
import {
  ensureSystemPromptCacheBoundary,
  SYSTEM_PROMPT_CACHE_BOUNDARY,
} from "../../openclaw_runtime/src/agents/system-prompt-cache-boundary";
import { describe, expect, it, vi } from "vitest";
import { TaskSystemStore } from "../../shared/task-system/store";
import { resolveTaskDomain } from "../../shared/task-system/identity";
import {
  createTaskRuntimeGuard,
  finishPersistentTaskRun,
  restoreTaskModelContext,
} from "../../shared/task-system/runtime";
import {
  resolveProjectIdForWorkspace,
  type WorkspaceId,
  type SessionKey,
} from "../../shared/types/identity-scope";
import { createContextWorkingViewRuntime } from "../../openclaw_runtime/src/agents/embedded-agent-runner/context-working-view-runtime";
import {
  buildEmbeddedExtensionFactories,
  type PrepareEmbeddedContext,
} from "../../openclaw_runtime/src/agents/embedded-agent-runner/extensions";
import { createEmbeddedAgentResourceLoader } from "../../openclaw_runtime/src/agents/embedded-agent-runner/resource-loader";
import { createEmbeddedAttemptSessionLockController } from "../../openclaw_runtime/src/agents/embedded-agent-runner/run/attempt.session-lock";
import { acquireSessionWriteLock } from "../../openclaw_runtime/src/agents/session-write-lock";
import {
  AuthStorage,
  ModelRegistry,
  SessionManager,
  SettingsManager,
  createAgentSession,
} from "../../openclaw_runtime/src/agents/sessions";
import {
  createContextReadTool,
  createContextUpdateTool,
} from "../../openclaw_runtime/src/agents/tools/context-agent-tools";
import { createOpenAICompletionsTransportStreamFn } from "../../openclaw_runtime/src/agents/openai-transport-stream";
import { attachModelProviderRequestTransport } from "../../openclaw_runtime/src/agents/provider-request-config";
import {
  closeProviderOutboundBudget,
  resetProviderOutboundBudget,
} from "../../openclaw_runtime/src/agents/provider-outbound-budget";
import type { Model } from "../../openclaw_runtime/src/llm/types";
import type { StreamFn } from "../../openclaw_runtime/src/agents/runtime";
import { saveSessionStore } from "../../openclaw_runtime/src/config/sessions/store";
import { closeSqliteSessionStoreDatabase } from "../../openclaw_runtime/src/config/sessions/store-sqlite";
import {
  resetConfigRuntimeState,
  setRuntimeConfigSnapshot,
} from "../../openclaw_runtime/src/config/io";
import type { OpenClawConfig } from "../../openclaw_runtime/src/config/types.openclaw";
import { BlockStore } from "../../openclaw_runtime/src/context-engine/block-store";
import { OPENCLAW_STATE_SCHEMA_SQL } from "../../openclaw_runtime/src/state/openclaw-state-schema.generated";
import { closeOpenClawStateDatabase } from "../../openclaw_runtime/src/state/openclaw-state-db";
import { closeOpenClawAgentDatabasesForTest } from "../../openclaw_runtime/src/state/openclaw-agent-db";
import {
  getContextFinalSnapshot,
  listContextFinalSnapshots,
  resetContextFinalSnapshotsForTests,
} from "../../openclaw_runtime/src/context-engine/context-final-snapshot";
import {
  endContextOrchestratorTurn,
  resetContextOrchestratorLineageForTests,
} from "../../openclaw_runtime/src/context-engine/context-orchestrator";
import { endTurnInjectionBudget } from "../../openclaw_runtime/src/context-engine/turn-injection-budget";
import type { ContextUpdatePin } from "../../openclaw_runtime/src/context-engine/context-update";
import { stableContentHash } from "../../openclaw_runtime/src/context-engine/registry/context-item-registry";
import {
  collectContextCandidate,
  createContextCandidate,
  reopenContextCandidateCollection,
} from "../../openclaw_runtime/src/context-engine/context-candidate";
import { ContextWorkingViewRejectedError } from "../../openclaw_runtime/src/context-engine/context-working-view-request";
import type { AgentMessage } from "../../openclaw_runtime/src/agents/runtime";

import * as fetchGuardOwner from "../../openclaw_runtime/src/infra/net/fetch-guard";
import * as contextBundleOwner from "../../openclaw_runtime/src/context-engine/context-bundle";
import { ReceiptStore } from "../../openclaw_runtime/src/agents/receipt-store";
import { resolveEmbeddedAgentStreamFn } from "../../openclaw_runtime/src/agents/embedded-agent-runner/stream-resolution";
import {
  getRc03SealPlan,
  getRc03SealCorrelationDigest,
  resetRc03SealPlansForTest,
} from "../../openclaw_runtime/src/context-engine/rc03-seal-hook";
import { getSealProducer } from "../../openclaw_runtime/src/context-engine/seal-registry";
import {
  getShadowCensusDiagnostics,
  resetShadowCensusDiagnosticsForTest,
} from "../../openclaw_runtime/src/agents/shadow-census";

type Scenario =
  | "restore"
  | "sealed-restore"
  | "sealed-postseal-checkpoint-change"
  | "sealed-late-checkpoint-change"
  | "sealed-dispatch-checkpoint-change"
  | "sealed-eager-existing-view"
  | "sealed-retry-existing-view"
  | "task-revision-before-prepare"
  | "revoked-before-prepare"
  | "pin-before-prepare"
  | "replacement-conflict-before-prepare"
  | "optional-extension-error"
  | "pilot-disabled"
  | "kill-switch"
  | "revoked-permission"
  | "omitted-summary"
  | "omitted-restored-source"
  | "wire-budget";
type WireMessage = { role: string; content?: unknown; tool_call_id?: string };
type WirePayload = { model: string; messages: WireMessage[]; tools?: unknown[] };
const ORIGINAL = "ORIGINAL_C06_NEGATIVE_EVIDENCE: hypothesis A failed with code 17.";
const SUMMARY = "C06_SUMMARY: hypothesis A rejected; retain failure code 17.";

async function runScenario(scenario: Scenario) {
  mkdirSync("D:/tmp", { recursive: true });
  const root = mkdtempSync("D:/tmp/c06-runtime-http-");
  const sealed = scenario.startsWith("sealed-");
  const attemptIndex = scenario === "sealed-retry-existing-view" ? 1 : 0;
  const hasExistingView =
    scenario === "sealed-eager-existing-view" || scenario === "sealed-retry-existing-view";
  const actualBundles: contextBundleOwner.ContextBundle[] = [];
  const originalSeal = contextBundleOwner.sealContextBundle;
  // Pass-through observation of the original production result, without rebuilding a bundle.
  const sealObserver = sealed
    ? vi.spyOn(contextBundleOwner, "sealContextBundle").mockImplementation((input) => {
        const result = originalSeal(input);
        actualBundles.push(structuredClone(result));
        return result;
      })
    : undefined;
  const runId = "c06-http-" + scenario;
  const turnId = runId + "-turn";
  const sessionKey = "agent:main:c06-http" as SessionKey;
  const workspaceId = "ws-c06-http" as WorkspaceId;
  const ownerPath = join(root, "workspaces.json");
  const sessionStore = join(root, "sessions.json");
  const database = new DatabaseSync(join(root, "context.sqlite"));
  database.exec(OPENCLAW_STATE_SCHEMA_SQL);
  const contextStore = new BlockStore(database);
  const tasks = new TaskSystemStore(resolveTaskDomain(root));
  const manager = SessionManager.inMemory(root);
  const generation = manager.getSessionId();
  const requests: Array<{
    text: string;
    payload: WirePayload;
    projected: boolean;
    wireReceiptsAtArrival: number;
  }> = [];
  const serverErrors: string[] = [];
  const errors: unknown[] = [];
  const preparationRejections: unknown[] = [];
  const evidenceOutput = process.env.CLAWX_C06_RUNTIME_OUTPUT ?? root;
  let primaryFailure = false;
  const finalContexts: Array<{ digest: string; systemPrompt?: string; toolCount: number }> = [];
  let originalPin: ContextUpdatePin | undefined;
  let dispatchBoundaryReached = false;
  let dispatchObserver: { mockRestore(): void } | undefined;
  let successfulCondense = false;
  const preparationFailures: Partial<Record<Scenario, string>> = {
    "task-revision-before-prepare": "CONTEXT_WORKING_VIEW_TASK_CHANGED",
    "revoked-before-prepare": "permission_denied",
    "pin-before-prepare": "pin_stale",
    "replacement-conflict-before-prepare": "working_view_replacement_conflict",
  };
  const preparationFailure = preparationFailures[scenario];
  const workspace = {
    profiles: [
      {
        id: workspaceId,
        name: "C06 isolated fixture",
        rootPath: root,
        permissionMode: "acceptEdits",
        contextPermissionRevision: 0,
        activeSessionKey: sessionKey,
      },
    ],
  };
  writeFileSync(ownerPath, JSON.stringify(workspace));
  vi.stubEnv("OPENCLAW_HOME", root);
  vi.stubEnv("OPENCLAW_STATE_DIR", join(root, "state"));
  vi.stubEnv("OPENCLAW_CONTEXT_ARCHIVE_DIR", join(root, "archive"));
  vi.stubEnv("CLAWX_WORKSPACE_OWNER_PATH", ownerPath);
  vi.stubEnv("OPENAI_API_KEY", "local-fixture-only");
  vi.stubEnv("OPENCLAW_RC03_SEAL", sealed ? "1" : "0");
  if (sealed) vi.stubEnv("OPENCLAW_RC02_SHADOW_CENSUS", "1");
  const config: OpenClawConfig = {
    session: { store: sessionStore },
    runtime: {
      ...(sealed ? { rc03: { seal: true } } : {}),
      contextFamily: { workingView: { enabled: true } },
    },
  };
  setRuntimeConfigSnapshot(config);
  resetContextFinalSnapshotsForTests();
  resetContextOrchestratorLineageForTests();
  resetProviderOutboundBudget();
  resetRc03SealPlansForTest();
  resetShadowCensusDiagnosticsForTest();

  function toolResult(payload: WirePayload, id: string) {
    const result = payload.messages.find(
      (message) => message.role === "tool" && message.tool_call_id === id,
    );
    if (!result || typeof result.content !== "string")
      throw new Error("MISSING_SCRIPT_TOOL_RESULT:" + id);
    return JSON.parse(result.content) as {
      workingView?: { revision: number; digest: string; pins: ContextUpdatePin[] };
      accepted?: boolean;
    };
  }
  const server = createServer(async (request, response) => {
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const text = Buffer.concat(chunks).toString("utf8");
      const payload = JSON.parse(text) as WirePayload;
      const index = requests.length;
      const snapshot = getContextFinalSnapshot(runId, attemptIndex, index);
      requests.push({
        text,
        payload,
        projected: Boolean(snapshot?.workingView),
        wireReceiptsAtArrival: snapshot?.workingViewWire?.length ?? 0,
      });
      let call: { id: string; name: string; args: unknown } | undefined;
      if (index === 0) call = { id: "fixture-read", name: "fixture_read", args: {} };
      if (index === 1)
        call = { id: "inspect-before", name: "context_read", args: { block_type: "notes" } };
      if (index === 2) {
        const view = toolResult(payload, "inspect-before").workingView;
        if (!view?.pins.length) throw new Error("NO_ORIGINAL_OWNER_PIN");
        originalPin = view.pins[0]!;
        call = {
          id: "condense-edit",
          name: "context_update",
          args: {
            operationId: "condense-c06",
            baseRevision: view.revision,
            baseDigest: view.digest,
            operation: "condense",
            pins: [originalPin],
            content: SUMMARY,
          },
        };
      }
      if (index === 3) {
        if (toolResult(payload, "condense-edit").accepted !== true)
          throw new Error("CONDENSE_NOT_ACCEPTED");
        call = { id: "inspect-after", name: "context_read", args: { block_type: "notes" } };
      }
      if (index === 4) {
        const view = toolResult(payload, "inspect-after").workingView;
        if (!view || !originalPin) throw new Error("NO_RESTORE_REVISION");
        call = {
          id: "offload-edit",
          name: "context_update",
          args: {
            operationId: "offload-c06",
            baseRevision: view.revision,
            baseDigest: view.digest,
            operation: "offload",
            pins: [originalPin],
          },
        };
      }
      if (index === 5) {
        if (toolResult(payload, "offload-edit").accepted !== true)
          throw new Error("OFFLOAD_NOT_ACCEPTED");
        call = { id: "inspect-archive", name: "context_read", args: { block_type: "notes" } };
      }
      if (index === 6) {
        const view = toolResult(payload, "inspect-archive").workingView;
        if (!view || !originalPin) throw new Error("NO_ARCHIVE_RESTORE_REVISION");
        call = {
          id: "restore-edit",
          name: "context_update",
          args: {
            operationId: "restore-c06",
            baseRevision: view.revision,
            baseDigest: view.digest,
            operation: "restore",
            pins: [originalPin],
          },
        };
      }
      const delta = call
        ? {
            role: "assistant",
            tool_calls: [
              {
                index: 0,
                id: call.id,
                type: "function",
                function: { name: call.name, arguments: JSON.stringify(call.args) },
              },
            ],
          }
        : { role: "assistant", content: "C06 local scripted loop complete" };
      response.writeHead(200, { "content-type": "text/event-stream" });
      response.write(
        "data: " +
          JSON.stringify({
            id: "local-" + index,
            object: "chat.completion.chunk",
            created: 1,
            model: "c06-local",
            choices: [{ index: 0, delta, finish_reason: null }],
          }) +
          "\n\n",
      );
      response.write(
        "data: " +
          JSON.stringify({
            id: "local-" + index,
            object: "chat.completion.chunk",
            created: 1,
            model: "c06-local",
            choices: [{ index: 0, delta: {}, finish_reason: call ? "tool_calls" : "stop" }],
            usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
          }) +
          "\n\n",
      );
      response.end("data: [DONE]\n\n");
    } catch (error) {
      serverErrors.push(String(error));
      response.writeHead(400, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: String(error) }));
    }
  });
  let session: Awaited<ReturnType<typeof createAgentSession>>["session"] | undefined;
  let cleanupFailure: Error | undefined;
  let lock: Awaited<ReturnType<typeof createEmbeddedAttemptSessionLockController>> | undefined;
  try {
    await saveSessionStore(sessionStore, {
      [sessionKey]: { sessionId: generation, updatedAt: Date.now(), workspaceId },
    });
    const task = tasks.create(
      {
        objective: "C06_TASK_OBJECTIVE: preserve original rejected evidence through edits",
        target: root,
        constraints: ["C06_CONTRACT_CONSTRAINT: preserve code 17 and source ownership"],
        acceptance: [
          {
            id: "wire",
            description: "Local HTTP request readback",
            verification: { kind: "owner-receipt", owner: "c06-local-http" },
          },
        ],
      },
      "create",
    ).task;
    const credential = tasks.claim(
      task.contract.taskNodeId,
      sessionKey,
      generation,
      "claim",
    ).claim!;
    tasks.beginRun(credential, runId);
    const frozenContract = structuredClone(tasks.get(task.contract.taskNodeId).contract);
    const taskGuard = createTaskRuntimeGuard(root, sessionKey, generation, runId);
    lock = await createEmbeddedAttemptSessionLockController({
      acquireSessionWriteLock,
      lockOptions: {
        sessionFile: join(root, "fixture-lock.jsonl"),
        timeoutMs: 1000,
        staleMs: 30_000,
        maxHoldMs: 60_000,
      },
    });
    const runtimeInput = {
      config,
      workspaceDir: root,
      sessionKey,
      sessionId: generation,
      runId,
      attemptIndex,
      role: "implementer",
      store: contextStore,
      signal: new AbortController().signal,
      session: () => ({ manager, lock: lock! }),
    };
    if (hasExistingView) {
      manager.appendMessage({ role: "user", timestamp: 0, content: "Existing session history" });
      // A previous run commits through the real owner before this attempt builds its factory.
      const previous = createContextWorkingViewRuntime({
        ...runtimeInput,
        runId: scenario === "sealed-retry-existing-view" ? runId : runId + "-previous",
        attemptIndex: 0,
      })!;
      await previous.prepare(
        manager.getBranch().flatMap((entry) => (entry.type === "message" ? [entry.message] : [])),
        5,
      );
      const view = await previous.inspect();
      const seeded = await previous.update({
        operationId: "seed-notes-c06",
        baseRevision: view.revision,
        baseDigest: view.digest,
        operation: "note_replace",
        content: "C06_EXISTING_VIEW: preserve the accepted scope.",
      });
      expect(seeded.accepted).toBe(true);
      if (scenario === "sealed-retry-existing-view")
        expect(
          contextStore.readContextUpdateView({
            scope: {
              workspaceId,
              projectId: resolveProjectIdForWorkspace(workspaceId),
              sessionKey,
              sessionGeneration: generation,
            },
            sessionId: generation,
            credential,
            taskRevision: task.contract.revision,
          }).receipt?.effectiveFromModelCall,
        ).toMatchObject({
          run: { runId },
          attemptIndex: 0,
          modelCallIndex: 6,
        });
    }
    const runtime = createContextWorkingViewRuntime(runtimeInput)!;
    const readTool = createContextReadTool({
      config,
      sessionId: generation,
      blockStore: contextStore,
      workingView: runtime,
    })!;
    const updateTool = createContextUpdateTool({
      apply: async (args) => {
        const result = await runtime.update(args);
        if (result.accepted && (args as { operation?: string }).operation === "condense") {
          successfulCondense = true;
          // Faults occur after the owner commits, before the first consuming context callback.
          if (scenario === "task-revision-before-prepare")
            tasks.revise(task.contract.taskNodeId, task.contract.revision, {
              objective: "REVISED_BEFORE_PREPARE_TASK_OBJECTIVE",
              target: root,
              constraints: ["Preserve original evidence"],
              acceptance: [
                {
                  id: "wire",
                  description: "Local HTTP request readback",
                  verification: { kind: "owner-receipt", owner: "c06-local-http" },
                },
              ],
            });
          if (scenario === "revoked-before-prepare") {
            workspace.profiles[0]!.permissionMode = "plan";
            workspace.profiles[0]!.contextPermissionRevision++;
            writeFileSync(ownerPath, JSON.stringify(workspace));
          }
          if (scenario === "pin-before-prepare") {
            const entry = manager
              .getBranch()
              .find(
                (entry) =>
                  entry.type === "message" &&
                  entry.message.role === "toolResult" &&
                  entry.message.toolCallId === "fixture-read",
              );
            if (entry?.type !== "message" || entry.message.role !== "toolResult")
              throw new Error("ORIGINAL_SOURCE_OWNER_MISSING");
            const ownerEntry = manager.getEntry(entry.id);
            if (ownerEntry?.type !== "message" || ownerEntry.message.role !== "toolResult")
              throw new Error("ORIGINAL_SOURCE_OWNER_MISSING");
            ownerEntry.message.content = [{ type: "text", text: ORIGINAL + " OWNER_REVISED" }];
          }
        }
        return result;
      },
    });
    if (scenario === "sealed-dispatch-checkpoint-change") {
      const originalFetch = fetchGuardOwner.fetchWithSsrFGuard;
      dispatchObserver = vi
        .spyOn(fetchGuardOwner, "fetchWithSsrFGuard")
        .mockImplementation((params) => {
          const originalDispatchGuard = params.dispatchGuard;
          if (!originalDispatchGuard) return originalFetch(params);
          return originalFetch({
            ...params,
            dispatchGuard: (send) => {
              // The original fetch guard invokes this after DNS, immediately before its physical send.
              if (requests.length === 3 && !dispatchBoundaryReached) {
                dispatchBoundaryReached = true;
                tasks.checkpoint(credential, {
                  nextAction: "CHECKPOINT_CHANGED_AT_DISPATCH",
                  completed: [],
                  unresolved: ["Revalidate after DNS"],
                  artifacts: [],
                });
              }
              return originalDispatchGuard(send);
            },
          });
        });
    }
    const fixtureTool = {
      name: "fixture_read",
      label: "Fixture Read",
      description: "Return isolated original evidence",
      parameters: Type.Object({}),
      execute: async () => ({
        content: [{ type: "text" as const, text: ORIGINAL }],
        details: { driven_by: "agent", source: "local-fixture" },
      }),
    };
    const tools = [fixtureTool, readTool, updateTool];
    const settings = SettingsManager.inMemory({
      retry: { enabled: false },
      compaction: { enabled: false },
    });
    let prepareContextProjection: PrepareEmbeddedContext | undefined;
    const factories = buildEmbeddedExtensionFactories({
      cfg: config,
      sessionManager: manager,
      provider: "openai",
      modelId: "c06-local",
      model: undefined,
      sessionId: generation,
      sessionKey,
      runId,
      injectionTurnId: turnId,
      attemptIndex,
      workspaceDir: root,
      workingView: runtime,
      registerContextPreparation: (prepare) => {
        prepareContextProjection = prepare;
      },
      prepareSystemPrompt: sealed
        ? (basePrompt) => restoreTaskModelContext(taskGuard, basePrompt)
        : undefined,
    });
    if (scenario === "optional-extension-error")
      factories.unshift((agent) => {
        agent.on("before_agent_start", () => {
          throw new Error("OPTIONAL_BEFORE_START_FAILURE");
        });
        agent.on("context", () => {
          throw new Error("OPTIONAL_CONTEXT_FAILURE");
        });
      });
    if (scenario === "replacement-conflict-before-prepare")
      factories.unshift((agent) => {
        agent.on("context", (event) => {
          if (!successfulCondense) return;
          // A second real history owner submits its candidate before the pilot finalizer.
          reopenContextCandidateCollection(turnId);
          collectContextCandidate(
            turnId,
            createContextCandidate({
              authorityObjectId: "competing-context-engine",
              authorityVersion: "1",
              sourceId: "cvk-message-replacement",
              channel: "cvk_addition",
              target: "message_replacement",
              text: "competing replacement",
              messageReplacement: {
                original: structuredClone(event.messages as AgentMessage[]),
                replacement: [],
              },
            }),
            { mode: "enforce" },
          );
        });
      });
    const loader = createEmbeddedAgentResourceLoader({
      cwd: root,
      agentDir: root,
      settingsManager: settings,
      extensionFactories: factories,
    });
    await loader.reload();
    expect(loader.getExtensions().errors).toEqual([]);
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("LOCAL_HTTP_PORT_UNAVAILABLE");
    const model = attachModelProviderRequestTransport(
      {
        id: "c06-local",
        name: "C06 local scripted provider",
        provider: "openai",
        api: "openai-completions",
        baseUrl: `http://127.0.0.1:${address.port}/v1`,
        reasoning: false,
        input: ["text"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 1_000_000,
        maxTokens: 256,
      } satisfies Model,
      { allowPrivateNetwork: true },
    );
    const auth = AuthStorage.inMemory({ openai: { type: "api_key", key: "local-fixture-only" } });
    ({ session } = await createAgentSession({
      cwd: root,
      agentDir: root,
      resourceLoader: loader,
      sessionManager: manager,
      settingsManager: settings,
      authStorage: auth,
      modelRegistry: ModelRegistry.inMemory(auth),
      model,
      tools: tools.map((tool) => tool.name),
      customTools: tools,
    }));
    session.setBaseSystemPrompt(
      ensureSystemPromptCacheBoundary(
        "C06_BASE_SYSTEM: execute the scripted local evidence workflow.",
      ) + "C06_DYNAMIC_SYSTEM: preserve the accepted scope.",
    );
    session.extensionRunner.onError((error) => errors.push(error));
    if (preparationFailure) {
      const originalTransform = session.agent.transformContext!;
      session.agent.transformContext = async (messages, signal) => {
        try {
          return await originalTransform(messages, signal);
        } catch (error) {
          // Observe and rethrow the actual ExtensionRunner refusal before Agent records it as an error message.
          preparationRejections.push(error);
          throw error;
        }
      };
    }
    const transport = createOpenAICompletionsTransportStreamFn();
    const checkedTransport: StreamFn = (selectedModel, context, options) => {
      const hasSummary = context.messages.some(
        (message) =>
          message.role === "toolResult" &&
          message.toolCallId === "fixture-read" &&
          JSON.stringify(message.content).includes(SUMMARY),
      );
      const hasRestored = requests.length === 7;
      if (scenario === "revoked-permission" && hasSummary) {
        workspace.profiles[0]!.permissionMode = "plan";
        workspace.profiles[0]!.contextPermissionRevision++;
        writeFileSync(ownerPath, JSON.stringify(workspace));
      }
      if (scenario === "pilot-disabled" && hasSummary)
        setRuntimeConfigSnapshot({
          ...config,
          runtime: { ...config.runtime, contextFamily: { workingView: { enabled: false } } },
        });
      if (scenario === "kill-switch" && hasSummary)
        setRuntimeConfigSnapshot({
          ...config,
          runtime: { ...config.runtime, contextEnhancement: { killSwitch: true } },
        });
      return transport(selectedModel, context, {
        ...options,
        apiKey: "local-fixture-only",
        maxTokens: 256,
        onPayload: (payload) => {
          const wire = payload as WirePayload;
          if (scenario === "sealed-late-checkpoint-change" && hasSummary)
            tasks.checkpoint(credential, {
              nextAction: "CHECKPOINT_CHANGED_AFTER_PAYLOAD",
              completed: [],
              unresolved: ["The frozen request must not dispatch this stale Task context"],
              artifacts: [],
            });
          if (
            (scenario === "omitted-summary" && hasSummary) ||
            (scenario === "omitted-restored-source" && hasRestored)
          )
            return {
              ...wire,
              messages: wire.messages.filter((message) => message.tool_call_id !== "fixture-read"),
            };
          if (scenario === "wire-budget" && hasSummary)
            return { ...wire, serializer_extra: "x".repeat(1_000_001) };
          return wire;
        },
      });
    };
    const productionStream = sealed
      ? resolveEmbeddedAgentStreamFn({
          cfg: config,
          currentStreamFn: checkedTransport,
          providerStreamFn: checkedTransport,
          sessionId: generation,
          runId,
          attemptIndex,
          model,
          resolvedApiKey: "local-fixture-only",
        })
      : checkedTransport;
    const guardedTransport = runtime.wrap(productionStream);
    let revisedAfterSeal = false;
    session.agent.streamFn = (selectedModel, context, options) => {
      // Production ordering: extension seal, final owner restore, stream seal guard.
      if (scenario === "sealed-postseal-checkpoint-change" && !revisedAfterSeal) {
        revisedAfterSeal = true;
        tasks.checkpoint(credential, {
          nextAction: "CHECKPOINT_CHANGED_AFTER_SEAL",
          completed: [],
          unresolved: ["New evidence must enter the next sealed context"],
          artifacts: [],
        });
      }
      const restored = {
        ...context,
        systemPrompt: restoreTaskModelContext(taskGuard, context.systemPrompt ?? ""),
      };
      finalContexts.push({
        digest: stableContentHash(restored),
        systemPrompt: restored.systemPrompt,
        toolCount: restored.tools?.length ?? 0,
      });
      return guardedTransport(selectedModel, restored, options);
    };
    try {
      if (hasExistingView) {
        // Match attempt.ts:4706: prepare this attempt's history before session.prompt emits before_agent_start.
        const eager = await prepareContextProjection!(session.messages);
        expect(eager?.messageReplacement?.workingView?.revision).toBe(1);
        expect(requests).toHaveLength(0);
      }
      await session.prompt(
        "Follow the local scripted provider through read, inspect, condense and restore.",
      );
    } catch (error) {
      if (
        scenario !== "sealed-postseal-checkpoint-change" &&
        scenario !== "sealed-late-checkpoint-change" &&
        scenario !== "sealed-dispatch-checkpoint-change" &&
        !preparationFailure
      )
        throw error;
      errors.push({ message: String(error) });
    }
    if (preparationFailure) {
      expect(serverErrors).toEqual([]);
      expect(successfulCondense).toBe(true);
      expect(requests).toHaveLength(3);
      expect(finalContexts).toHaveLength(3);
      expect(preparationRejections).toHaveLength(1);
      const rejection = preparationRejections[0];
      expect(rejection).toBeInstanceOf(ContextWorkingViewRejectedError);
      expect((rejection as Error).message).toContain(preparationFailure);
      expect(JSON.stringify(session.agent.state.messages)).toContain(preparationFailure);
      expect(errors).toEqual([]);
      expect(getContextFinalSnapshot(runId, attemptIndex, 3)).toBeUndefined();
      expect(
        listContextFinalSnapshots(runId).flatMap((snapshot) => snapshot.workingViewWire ?? []),
      ).toEqual([]);
      const originalTranscript = manager.getBranch();
      const originalResult = originalTranscript.find(
        (entry) =>
          entry.type === "message" &&
          entry.message.role === "toolResult" &&
          entry.message.toolCallId === "fixture-read",
      );
      expect(originalResult).toMatchObject({
        type: "message",
        message: {
          role: "toolResult",
          content: [
            {
              type: "text",
              text: ORIGINAL + (scenario === "pin-before-prepare" ? " OWNER_REVISED" : ""),
            },
          ],
        },
      });
      mkdirSync(evidenceOutput, { recursive: true });
      writeFileSync(
        join(evidenceOutput, scenario + "-runtime-http.json"),
        JSON.stringify(
          {
            driven_by: "agent",
            scenario,
            successfulCondense,
            requests,
            finalContexts,
            originalTranscript,
            error: { name: (rejection as Error).name, message: (rejection as Error).message },
            task: tasks.get(task.contract.taskNodeId),
            permissionOwner: JSON.parse(readFileSync(ownerPath, "utf8")),
            snapshots: listContextFinalSnapshots(runId),
          },
          null,
          2,
        ),
      );
      return;
    }
    if (
      scenario === "sealed-postseal-checkpoint-change" ||
      scenario === "sealed-late-checkpoint-change" ||
      scenario === "sealed-dispatch-checkpoint-change"
    ) {
      const late = scenario !== "sealed-postseal-checkpoint-change";
      expect(serverErrors).toEqual([]);
      expect(requests).toHaveLength(late ? 3 : 0);
      expect(JSON.stringify({ errors, messages: session.agent.state.messages })).toContain(
        late ? "CONTEXT_WORKING_VIEW_TASK_CONTEXT_CHANGED" : "content-changed",
      );
      if (!late)
        expect(getShadowCensusDiagnostics().failures).toContainEqual(
          expect.objectContaining({ code: "post-seal-semantic-mutation" }),
        );
      expect(actualBundles).toHaveLength(late ? 4 : 1);
      if (scenario === "sealed-dispatch-checkpoint-change")
        expect(dispatchBoundaryReached).toBe(true);
      if (late) {
        expect(successfulCondense).toBe(true);
        expect(getContextFinalSnapshot(runId, attemptIndex, 3)?.workingView).toBeDefined();
        expect(getContextFinalSnapshot(runId, attemptIndex, 3)?.workingViewWire ?? []).toEqual([]);
        expect(JSON.stringify(manager.getBranch())).toContain(ORIGINAL);
      }
      expect(actualBundles[0]!.systemPrompt).toContain("C06_TASK_OBJECTIVE");
      expect(tasks.get(task.contract.taskNodeId).checkpoint?.nextAction).toBe(
        scenario === "sealed-dispatch-checkpoint-change"
          ? "CHECKPOINT_CHANGED_AT_DISPATCH"
          : late
            ? "CHECKPOINT_CHANGED_AFTER_PAYLOAD"
            : "CHECKPOINT_CHANGED_AFTER_SEAL",
      );
      mkdirSync(evidenceOutput, { recursive: true });
      writeFileSync(
        join(evidenceOutput, scenario + "-runtime-http.json"),
        JSON.stringify(
          {
            driven_by: "agent",
            scenario,
            requests,
            actualBundles,
            snapshots: listContextFinalSnapshots(runId),
            originalTranscript: manager.getBranch(),
            diagnostics: { errors, messages: session.agent.state.messages },
            dispatchInjection:
              scenario === "sealed-dispatch-checkpoint-change"
                ? {
                    reached: dispatchBoundaryReached,
                    position:
                      "fetchWithSsrFGuard.dispatchGuard after DNS before original guard and physical send",
                  }
                : undefined,
            census: getShadowCensusDiagnostics(),
            receipts: new ReceiptStore().list({ runId }),
          },
          null,
          2,
        ),
      );
      return;
    }
    expect(serverErrors).toEqual([]);
    const messages = manager
      .getBranch()
      .flatMap((entry) => (entry.type === "message" ? [entry.message] : []));
    const originalResults = messages.filter(
      (message) => message.role === "toolResult" && message.toolCallId === "fixture-read",
    );
    expect(originalResults).toHaveLength(1);
    expect(originalResults[0]).toMatchObject({
      role: "toolResult",
      toolCallId: "fixture-read",
      isError: false,
      content: [{ type: "text", text: ORIGINAL }],
    });
    expect(JSON.stringify(originalResults[0])).not.toContain("context-working-view");
    const snapshots = listContextFinalSnapshots(runId);
    const diagnostics = JSON.stringify({ errors, messages: session.agent.state.messages });
    if (
      scenario === "restore" ||
      scenario === "sealed-restore" ||
      hasExistingView ||
      scenario === "optional-extension-error"
    ) {
      if (scenario === "optional-extension-error") {
        expect(JSON.stringify(errors)).toContain("OPTIONAL_BEFORE_START_FAILURE");
        expect(JSON.stringify(errors)).toContain("OPTIONAL_CONTEXT_FAILURE");
      } else expect(errors).toEqual([]);
      expect(requests).toHaveLength(8);
      expect(
        requests[3]!.payload.messages.find((message) => message.tool_call_id === "fixture-read"),
      ).toMatchObject({ role: "tool", content: expect.stringContaining(SUMMARY) });
      expect(
        requests[3]!.payload.messages.find((message) => message.tool_call_id === "fixture-read")!
          .content,
      ).not.toContain(ORIGINAL);
      expect(
        requests[5]!.payload.messages.find((message) => message.tool_call_id === "fixture-read"),
      ).toMatchObject({ role: "tool", content: expect.stringContaining("index_only") });
      expect(
        requests[7]!.payload.messages.find((message) => message.tool_call_id === "fixture-read"),
      ).toMatchObject({ role: "tool", content: ORIGINAL });
      for (const index of [...(hasExistingView ? [0, 1, 2] : []), 3, 4, 5, 6, 7]) {
        expect(requests[index]!.projected).toBe(true);
        expect(requests[index]!.wireReceiptsAtArrival).toBe(0);
        const snapshot = getContextFinalSnapshot(runId, attemptIndex, index)!;
        expect(snapshot.workingViewWire).toHaveLength(1);
        const receipt = snapshot.workingViewWire![0]!;
        expect(receipt).toMatchObject({
          wireObserved: true,
          usage: "unknown",
          operationId:
            index < 3
              ? "seed-notes-c06"
              : index >= 7
                ? "restore-c06"
                : index >= 5
                  ? "offload-c06"
                  : "condense-c06",
          outputTokens: 256,
        });
        expect(receipt.wireDigest).toBe(
          "sha256:" + createHash("sha256").update(requests[index]!.text).digest("hex"),
        );
        expect(receipt.finalContextDigest).toBe(finalContexts[index]!.digest);
        expect(receipt.wireInputTokenUpperBound).toBe(
          Buffer.byteLength(requests[index]!.text, "utf8") + 512,
        );
        expect(receipt.wireInputTokenUpperBound + receipt.outputTokens).toBeLessThanOrEqual(
          model.contextWindow,
        );
      }
      expect(getContextFinalSnapshot(runId, attemptIndex, 7)!.workingView?.revision).toBe(
        hasExistingView ? 4 : 3,
      );
      if (hasExistingView)
        for (const request of requests)
          expect(request.text).toContain("C06_EXISTING_VIEW: preserve the accepted scope.");
    } else {
      const expectedArrivals = scenario === "omitted-restored-source" ? 7 : 3;
      expect(requests).toHaveLength(expectedArrivals);
      const expectedError =
        scenario === "pilot-disabled" || scenario === "kill-switch"
          ? "CONTEXT_WORKING_VIEW_DISABLED"
          : scenario === "revoked-permission"
            ? "permission_denied"
            : scenario === "wire-budget"
              ? "CONTEXT_WORKING_VIEW_WIRE_BUDGET_EXCEEDED"
              : "CONTEXT_WORKING_VIEW_NOT_IN_WIRE";
      expect(diagnostics).toContain(expectedError);
      expect(
        getContextFinalSnapshot(runId, attemptIndex, expectedArrivals)?.workingView,
      ).toBeDefined();
      expect(
        getContextFinalSnapshot(runId, attemptIndex, expectedArrivals)?.workingViewWire ?? [],
      ).toEqual([]);
    }
    for (const request of requests) {
      expect(request.text).not.toContain(SYSTEM_PROMPT_CACHE_BOUNDARY.trim());
      const system = request.payload.messages.find(
        (message) => message.role === "system" || message.role === "developer",
      );
      expect(system?.content).toEqual(expect.stringContaining("C06_TASK_OBJECTIVE"));
      expect(system?.content).toEqual(expect.stringContaining("C06_CONTRACT_CONSTRAINT"));
      expect(request.payload.tools).toHaveLength(3);
    }
    const scope = {
      workspaceId,
      projectId: resolveProjectIdForWorkspace(workspaceId),
      sessionKey,
      sessionGeneration: generation,
    };
    const view = contextStore.readContextUpdateView({
      scope,
      sessionId: generation,
      credential,
      taskRevision: task.contract.revision,
    });
    expect(view.receipt?.wireObserved).toBe(false);
    expect(tasks.get(task.contract.taskNodeId).contract).toEqual(frozenContract);
    const rc03ReceiptRows = sealed ? new ReceiptStore().list({ runId }) : [];
    if (sealed) {
      expect(actualBundles).toHaveLength(requests.length);
      const pairs = new ReceiptStore().joinByCorrelation({ runId });
      expect(pairs).toHaveLength(requests.length);
      expect(getShadowCensusDiagnostics().acceptanceReady).toBe(true);
      expect(getSealProducer("autonomy-working-view")).toMatchObject({
        kind: "semantic",
        mutates: "messages",
      });
      for (let index = 0; index < requests.length; index++) {
        const bundle = actualBundles[index]!;
        const snapshot = getContextFinalSnapshot(runId, attemptIndex, index)!;
        expect(bundle.sealed).toBe(true);
        expect(bundle.plan.runId).toBe(runId);
        expect(bundle.plan.callIndex).toMatchObject({ attemptIndex, modelCallIndex: index });
        expect(snapshot.sealCoverage).toBe("enforced");
        expect(snapshot.budgetCoverage.unbudgeted).toBe(false);
        expect(snapshot.budgetCoverage.unaccountedChars).toBe(0);
        expect(
          snapshot.budget.promptAccounting?.postOrchestrator["persistent-task-contract"],
        ).toMatchObject({
          target: "system_prompt",
          charsApplied: expect.any(Number),
        });
        expect(snapshot.bundleDigest).toBe(bundle.bundleDigest);
        expect(snapshot.rc03PlanId).toBe(bundle.plan.planId);
        expect(getRc03SealPlan(runId, index, attemptIndex)).toEqual(bundle.plan);
        expect(getRc03SealCorrelationDigest(runId, index)).toBe(bundle.bundleDigest);
        expect(bundle.systemPrompt).toBe(finalContexts[index]!.systemPrompt);
        expect(bundle.systemPrompt).toContain("C06_TASK_OBJECTIVE");
        const pair = pairs.find((pair) => pair.correlationDigest === bundle.bundleDigest)!;
        expect(pair).toBeDefined();
        expect(pair.context.model_call_index).toBe(index);
        expect(pair.wire.model_call_index).toBe(index);
        expect(pair.context.logical_digest).toBe(bundle.bundleDigest);
        expect(pair.wire.idempotency_key).toContain(bundle.plan.planId);
        expect(pair.wire.wire_digest).toBe(
          createHash("sha256").update(requests[index]!.text).digest("hex"),
        );
        if (index >= 3 || hasExistingView) {
          expect(bundle.plan.preSealProducers).toContainEqual(
            expect.objectContaining({ producerId: "autonomy-working-view", applied: true }),
          );
          expect(snapshot.workingViewWire![0]!.wireDigest).toBe("sha256:" + pair.wire.wire_digest);
          expect(pair.context.candidate_decisions_json).toContain("autonomy-working-view");
        }
        const originalResult = bundle.messages.find(
          (message) =>
            typeof message === "object" &&
            message !== null &&
            (message as { role?: string }).role === "toolResult" &&
            (message as { toolCallId?: string }).toolCallId === "fixture-read",
        );
        if ([3, 4].includes(index)) expect(JSON.stringify(originalResult)).toContain(SUMMARY);
        if ([5, 6].includes(index)) expect(JSON.stringify(originalResult)).toContain("index_only");
        if (index >= 7) expect(JSON.stringify(originalResult)).toContain(ORIGINAL);
      }
    }
    const record = {
      actualBundles,
      rc03ReceiptRows,
      driven_by: "agent",
      actor: "codex-c06-local-runtime",
      scenario,
      sourceOwner: "SessionManager.inMemory",
      serializer: "production:createOpenAICompletionsTransportStreamFn",
      transport: "production:buildGuardedModelFetch",
      requests,
      finalContexts,
      snapshots,
      originalTranscript: messages,
      view,
      diagnostics,
    };
    const output = process.env.CLAWX_C06_RUNTIME_OUTPUT ?? root;
    mkdirSync(output, { recursive: true });
    const evidencePath = join(output, scenario + "-runtime-http.json");
    writeFileSync(evidencePath, JSON.stringify(record, null, 2));
    const evidence = JSON.parse(readFileSync(evidencePath, "utf8"));
    expect(evidence.driven_by).toBe("agent");
    expect(evidence.originalTranscript).toEqual(JSON.parse(JSON.stringify(messages)));
    expect(evidence.requests).toHaveLength(requests.length);
  } catch (error) {
    primaryFailure = true;
    try {
      mkdirSync(evidenceOutput, { recursive: true });
      writeFileSync(
        join(evidenceOutput, scenario + "-runtime-http-failure.json"),
        JSON.stringify(
          {
            driven_by: "agent",
            actor: "codex-c06-local-runtime",
            scenario,
            root,
            runId,
            error:
              error instanceof Error
                ? { ...error, name: error.name, message: error.message, stack: error.stack }
                : String(error),
            requests,
            finalContexts,
            serverErrors,
            extensionErrors: errors,
            diagnostics: session?.agent.state.messages,
            snapshots: listContextFinalSnapshots(runId),
            originalTranscript: manager.getBranch(),
          },
          null,
          2,
        ),
      );
    } catch (recordError) {
      console.error("C06_FAILURE_RECORD_ERROR", scenario, root, recordError);
    }
    throw error;
  } finally {
    const cleanupErrors: Array<{ owner: string; error: string; stack?: string }> = [];
    const cleanup = async (owner: string, close: () => unknown) => {
      try {
        await close();
      } catch (error) {
        cleanupErrors.push({
          owner,
          error: String(error),
          stack: error instanceof Error ? error.stack : undefined,
        });
      }
    };
    await cleanup("dispatch observer", () => dispatchObserver?.mockRestore());
    await cleanup("AgentSession", () => session?.dispose());
    await cleanup("persistent Task run", () => finishPersistentTaskRun(root, sessionKey, runId));
    await cleanup("session transcript lock", () => lock?.dispose());
    await cleanup("provider outbound budget", () => closeProviderOutboundBudget());
    await cleanup("local HTTP server", async () => {
      server.closeAllConnections();
      if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
    });
    await cleanup("provider budget reset", () => resetProviderOutboundBudget());
    await cleanup("TaskSystemStore", () => tasks.close());
    await cleanup("BlockStore SQLite", () => database.close());
    await cleanup("Session metadata SQLite", () => closeSqliteSessionStoreDatabase(sessionStore));
    await cleanup("agent SQLite owners", () => closeOpenClawAgentDatabasesForTest());
    await cleanup("OpenClaw state SQLite", () => closeOpenClawStateDatabase());
    await cleanup("Orchestrator turn", () => endContextOrchestratorTurn(turnId));
    await cleanup("injection budget", () => endTurnInjectionBudget(turnId));
    await cleanup("snapshot reset", () => resetContextFinalSnapshotsForTests());
    await cleanup("Orchestrator reset", () => resetContextOrchestratorLineageForTests());
    await cleanup("runtime config", () => resetConfigRuntimeState());
    await cleanup("RC03 observer", () => sealObserver?.mockRestore());
    await cleanup("RC03 plans", () => resetRc03SealPlansForTest());
    await cleanup("shadow census", () => resetShadowCensusDiagnosticsForTest());
    // Failed scenarios retain their isolated owners and transcript for readback.
    if (!primaryFailure && cleanupErrors.length === 0)
      await cleanup("fixture directory", () => rmSync(root, { recursive: true, force: true }));
    if (cleanupErrors.length) {
      try {
        mkdirSync(evidenceOutput, { recursive: true });
        writeFileSync(
          join(evidenceOutput, scenario + "-runtime-http-cleanup-errors.json"),
          JSON.stringify(
            {
              driven_by: "agent",
              scenario,
              root,
              primaryFailure,
              cleanupErrors,
            },
            null,
            2,
          ),
        );
      } catch (recordError) {
        console.error("C06_CLEANUP_RECORD_ERROR", scenario, root, recordError);
      }
    }
    vi.unstubAllEnvs();
    if (!primaryFailure && cleanupErrors.length)
      cleanupFailure = new Error("C06_OWNER_CLEANUP_FAILED: " + JSON.stringify(cleanupErrors));
  }
  if (cleanupFailure) throw cleanupFailure;
}

describe("C06 actual local runtime and script HTTP provider", () => {
  it.each([
    "restore",
    "sealed-restore",
    "sealed-postseal-checkpoint-change",
    "sealed-late-checkpoint-change",
    "sealed-dispatch-checkpoint-change",
    "sealed-eager-existing-view",
    "sealed-retry-existing-view",
    "task-revision-before-prepare",
    "revoked-before-prepare",
    "pin-before-prepare",
    "replacement-conflict-before-prepare",
    "optional-extension-error",
    "pilot-disabled",
    "kill-switch",
    "revoked-permission",
    "omitted-summary",
    "omitted-restored-source",
    "wire-budget",
  ] as const)(
    "checks %s through real extensions, tools, serializer and guarded HTTP",
    async (scenario) => {
      await runScenario(scenario);
    },
    30_000,
  );
});
