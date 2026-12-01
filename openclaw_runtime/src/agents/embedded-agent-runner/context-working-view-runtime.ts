import { isDeepStrictEqual } from "node:util";
import { TaskSystemStore } from "../../../../shared/task-system/store.js";
import { restoreTaskModelContext } from "../../../../shared/task-system/runtime.js";
import {
  withWorkspaceContextAuthority,
  readWorkspaceContextPermission,
} from "../../../../shared/task-system/context-authority.js";
import {
  normalizeAutonomySessionScope,
  normalizeRunScope,
  resolveProjectIdForWorkspace,
  type AutonomySessionScope,
  type WorkspaceId,
} from "../../../../shared/types/identity-scope.js";
import type { OpenClawConfig } from "../../config/types.openclaw.js";
import { getSessionEntry } from "../../config/sessions/store.js";
import { getRuntimeConfig } from "../../config/io.js";
import type { BlockStoreApi } from "../../context-engine/block.js";
import {
  createContextItemId,
  stableContentHash,
} from "../../context-engine/registry/context-item-registry.js";
import {
  withSessionContextUpdateSourceReader,
  readContextUpdateAuthority,
  type ContextUpdateExecution,
  type ContextUpdatePin,
  type ContextUpdateResult,
} from "../../context-engine/context-update.js";
import {
  prepareContextWorkingView,
  assertContextWorkingViewCurrent,
  type ContextWorkingViewBinding,
} from "../../context-engine/context-working-view-projection.js";
import { runWithContextWorkingViewRequest } from "../../context-engine/context-working-view-request.js";
import { isContextEnhancementKillSwitchEngaged } from "../../context-engine/enhancement-kill-switch.js";
import { createExecutionTaskGuard } from "../execution-task-guard.js";
import {
  splitSystemPromptCacheBoundary,
  stripSystemPromptCacheBoundary,
} from "../system-prompt-cache-boundary.js";
import { extractToolCallsFromAssistant } from "../tool-call-id.js";
import type { AgentMessage, StreamFn } from "../runtime/index.js";
import type { SessionManager } from "../sessions/session-manager.js";
import type { EmbeddedAttemptSessionLockController } from "./run/attempt.session-lock.js";

type Store = Pick<BlockStoreApi, "applyContextUpdate" | "readContextUpdateView">;

/** An attempt-local consumer of existing Workspace, Session, Task and Context owners. */
export function createContextWorkingViewRuntime(input: {
  config?: OpenClawConfig;
  workspaceDir: string;
  sessionKey?: string;
  sessionId: string;
  runId: string;
  attemptIndex: number;
  role: string;
  store?: Store;
  signal: AbortSignal;
  session: () => { manager: SessionManager; lock: EmbeddedAttemptSessionLockController };
}) {
  if (input.config?.runtime?.contextFamily?.workingView?.enabled !== true) return undefined;
  const ownerPath = process.env.CLAWX_WORKSPACE_OWNER_PATH;
  if (
    !input.store?.applyContextUpdate ||
    !input.store.readContextUpdateView ||
    !ownerPath ||
    !input.sessionKey
  )
    throw new Error("CONTEXT_WORKING_VIEW_OWNER_UNAVAILABLE");
  const store = {
    applyContextUpdate: input.store.applyContextUpdate.bind(input.store),
    readContextUpdateView: input.store.readContextUpdateView.bind(input.store),
  };
  const sessionKey = input.sessionKey;
  let guard: ReturnType<typeof createExecutionTaskGuard>;
  let modelCallIndex = 0;
  let binding: ContextWorkingViewBinding | undefined;
  let acceptedIdentity: ContextWorkingViewBinding["identity"] | undefined;

  function assertEnabled() {
    const current = getRuntimeConfig();
    if (
      current.runtime?.contextFamily?.workingView?.enabled !== true ||
      isContextEnhancementKillSwitchEngaged(current)
    )
      throw new Error("CONTEXT_WORKING_VIEW_DISABLED");
    if ((current.runtime?.contextBlock?.["context-write"]?.role ?? "implementer") !== input.role)
      throw new Error("CONTEXT_WORKING_VIEW_ROLE_CHANGED");
  }

  async function withExecution<T>(
    index: number,
    operation: (execution: ContextUpdateExecution) => Promise<T>,
  ) {
    input.signal.throwIfAborted();
    assertEnabled();
    return withWorkspaceContextAuthority(ownerPath!, async () => {
      const session = input.session();
      return withSessionContextUpdateSourceReader(session.manager, session.lock, async (read) => {
        if (!guard?.credential)
          guard = createExecutionTaskGuard(
            input.workspaceDir,
            sessionKey,
            input.sessionId,
            input.runId,
          );
        if (!guard?.credential) throw new Error("TASK_CLAIM_REQUIRED");
        const captured = guard;
        const credential = structuredClone(guard.credential);
        const entry = getSessionEntry({ sessionKey });
        if (
          !entry?.workspaceId ||
          entry.sessionId !== input.sessionId ||
          session.manager.getSessionId() !== input.sessionId
        )
          throw new Error("CONTEXT_SESSION_OWNER_CHANGED");
        const scope = normalizeAutonomySessionScope(
          {
            workspaceId: entry.workspaceId,
            projectId: resolveProjectIdForWorkspace(entry.workspaceId as WorkspaceId),
            sessionKey,
            sessionGeneration: entry.sessionId,
          },
          {
            workspaceId: entry.workspaceId,
            projectId: resolveProjectIdForWorkspace(entry.workspaceId as WorkspaceId),
            sessionKey,
            sessionGeneration: entry.sessionId,
          } as AutonomySessionScope,
        );
        const task = new TaskSystemStore(captured.domain, undefined, captured.access);
        try {
          if (
            acceptedIdentity &&
            task.get(credential.taskNodeId).contract.revision !== acceptedIdentity.taskRevision
          )
            throw new Error("CONTEXT_WORKING_VIEW_TASK_CHANGED");
          const taskRevision = task.assertOwner(credential).contract.revision;
          const currentIdentity = { scope, sessionId: input.sessionId, credential, taskRevision };
          if (acceptedIdentity && !isDeepStrictEqual(acceptedIdentity, currentIdentity))
            throw new Error("CONTEXT_WORKING_VIEW_TASK_CHANGED");
          const execution: ContextUpdateExecution = {
            scope,
            sessionId: input.sessionId,
            credential,
            taskRevision,
            role: input.role,
            withOwnerCommit: (operation) =>
              captured.access?.withWriteBarrier
                ? captured.access.withWriteBarrier(operation)
                : operation(),
            effectiveFromModelCall: {
              run: normalizeRunScope({
                runId: input.runId,
                scope: {
                  workspaceId: scope.workspaceId,
                  projectId: scope.projectId,
                  sessionKey,
                },
              }),
              callId: `${input.runId}:attempt:${input.attemptIndex}:model:${index + 1}`,
              attemptIndex: input.attemptIndex,
              modelCallIndex: index,
            },
            readAuthority: (pins) => {
              input.signal.throwIfAborted();
              assertEnabled();
              const current = getSessionEntry({ sessionKey });
              if (
                current?.sessionId !== input.sessionId ||
                current.workspaceId !== scope.workspaceId
              )
                throw new Error("CONTEXT_SESSION_OWNER_CHANGED");
              const view = task.assertOwner(credential);
              if (view.referenceOnly || !view.claim) throw new Error("TASK_CLAIM_REQUIRED");
              return {
                scope,
                sessionId: input.sessionId,
                credential: {
                  taskNodeId: view.contract.taskNodeId,
                  sessionKey: view.claim.sessionKey,
                  generation: view.claim.generation,
                  epoch: view.claim.epoch,
                },
                taskRevision: view.contract.revision,
                permission: readWorkspaceContextPermission(ownerPath!, {
                  workspaceId: scope.workspaceId,
                  workspaceDir: input.workspaceDir,
                  sessionKey,
                  generation: input.sessionId,
                }),
                sources: read(pins),
              };
            },
          };
          return await operation(execution);
        } finally {
          task.close();
        }
      });
    });
  }

  return {
    async update(args: unknown): Promise<ContextUpdateResult> {
      return withExecution(modelCallIndex + 1, async (execution) => {
        const result = await store.applyContextUpdate(args, execution);
        if (result.accepted)
          acceptedIdentity = structuredClone({
            scope: execution.scope,
            sessionId: execution.sessionId,
            credential: execution.credential,
            taskRevision: execution.taskRevision,
          });
        return result;
      });
    },
    async inspect() {
      return withExecution(modelCallIndex + 1, async (execution) => {
        readContextUpdateAuthority(execution, []);
        const view = store.readContextUpdateView(execution);
        const manager = input.session().manager;
        const branch = manager.getBranch();
        const pins: ContextUpdatePin[] = [];
        // Only completed original tool groups are exposed; no role or owner field comes from the model.
        for (let index = branch.length - 1; index >= 0 && pins.length < 16; index--) {
          const entry = branch[index]!;
          if (
            entry.type !== "message" ||
            entry.message.role !== "assistant" ||
            !extractToolCallsFromAssistant(entry.message).length
          )
            continue;
          const group = [entry.message] as AgentMessage[];
          for (let cursor = index + 1; cursor < branch.length; cursor++) {
            const next = branch[cursor]!;
            if (
              ["custom", "label", "session_info", "model_change", "thinking_level_change"].includes(
                next.type,
              )
            )
              continue;
            if (next.type !== "message" || next.message.role !== "toolResult") break;
            group.push(next.message);
          }
          const content = JSON.stringify(group);
          const pin = {
            itemId: createContextItemId(input.sessionId, "observation", entry.id),
            revision: `${entry.id}:${stableContentHash(group)}`,
            digest: stableContentHash(content),
            offset: 0,
            length: content.length,
          };
          try {
            readContextUpdateAuthority(execution, [pin]);
            pins.push(pin);
          } catch {
            /* Incomplete tool groups remain in the transcript. */
          }
        }
        return { revision: view.revision, digest: view.digest, pins };
      });
    },
    async prepare(messages: AgentMessage[], index: number) {
      modelCallIndex = index;
      binding = undefined;
      // A task can be claimed by task_control during this run. Until then no edit exists.
      const current = createExecutionTaskGuard(
        input.workspaceDir,
        sessionKey,
        input.sessionId,
        input.runId,
      );
      if (!current?.credential && !guard?.credential) return undefined;
      const prepared = await withExecution(index, (execution) =>
        prepareContextWorkingView({ store, execution, messages }),
      );
      binding = prepared?.binding;
      if (prepared) acceptedIdentity = structuredClone(prepared.binding.identity);
      return prepared?.candidate;
    },
    observeProjection(applied?: ContextWorkingViewBinding) {
      binding = applied && structuredClone(applied);
    },
    wrap(stream: StreamFn): StreamFn {
      return async (model, context, options) => {
        const capturedBinding = binding && structuredClone(binding);
        if (!capturedBinding) return stream(model, context, options);
        const callIndex = modelCallIndex;
        // Include the restored Task contract, actual tool schemas and output reservation.
        const outputTokens = options?.maxTokens ?? model.maxTokens;
        const inputTokenUpperBound = Buffer.byteLength(JSON.stringify(context), "utf8") + 512;
        if (
          !Number.isFinite(model.contextWindow) ||
          !Number.isFinite(outputTokens) ||
          outputTokens < 1 ||
          inputTokenUpperBound + outputTokens > model.contextWindow
        )
          throw new Error("CONTEXT_WORKING_VIEW_FINAL_BUDGET_EXCEEDED");
        const checkCurrent = (execution: ContextUpdateExecution) => {
          if (!isDeepStrictEqual(binding, capturedBinding))
            throw new Error("CONTEXT_WORKING_VIEW_CALL_CHANGED");
          assertContextWorkingViewCurrent(capturedBinding, store, execution);
          if (
            restoreTaskModelContext(guard ?? null, context.systemPrompt ?? "") !==
            (context.systemPrompt ?? "")
          )
            throw new Error("CONTEXT_WORKING_VIEW_TASK_CONTEXT_CHANGED");
        };
        const check = async () =>
          withExecution(callIndex, async (execution) => checkCurrent(execution));
        const exactText = await withExecution(callIndex, async (execution) => {
          checkCurrent(execution);
          const view = store.readContextUpdateView(execution);
          const pins = view.projection.items
            .filter((item) => item.mode === "verbatim")
            .map((item) => item.pin);
          return readContextUpdateAuthority(execution, pins).sources.flatMap(
            (source) =>
              source.messages?.flatMap((message) =>
                message.role === "toolResult"
                  ? message.content.flatMap((block) => (block.type === "text" ? [block.text] : []))
                  : [],
              ) ?? [],
          );
        });
        const prompt = context.systemPrompt ?? "";
        const splitPrompt = splitSystemPromptCacheBoundary(prompt);
        // Providers remove the registered cache marker or split at it; both semantic pieces remain required.
        const systemText = splitPrompt
          ? [splitPrompt.stablePrefix, stripSystemPromptCacheBoundary(splitPrompt.dynamicSuffix)]
          : [prompt];
        return runWithContextWorkingViewRequest(
          {
            binding: capturedBinding,
            runId: input.runId,
            attemptIndex: input.attemptIndex,
            modelCallIndex: callIndex,
            inputTokenUpperBound,
            outputTokens,
            finalContextDigest: stableContentHash(context),
            contextTokens: model.contextWindow,
            requiredText: [
              ...systemText,
              ...exactText,
              ...context.messages.flatMap((message) => {
                if (typeof message.content === "string")
                  return message.content.includes('"type":"agent-notes"') ? [message.content] : [];
                return message.content.flatMap((block) =>
                  block.type === "text" && block.text.includes('"type":"context-working-view"')
                    ? [block.text]
                    : [],
                );
              }),
            ].filter(Boolean),
            check,
            dispatch: async (send) => {
              const started = await withExecution(callIndex, async (execution) => {
                const dispatch = () => {
                  checkCurrent(execution);
                  // Release owner locks after dispatch begins; response latency must not block revocation.
                  return { response: send() };
                };
                return execution.withOwnerCommit ? execution.withOwnerCommit(dispatch) : dispatch();
              });
              return started.response;
            },
          },
          () => stream(model, context, options),
        );
      };
    },
  };
}

export type ContextWorkingViewRuntime = NonNullable<
  ReturnType<typeof createContextWorkingViewRuntime>
>;
