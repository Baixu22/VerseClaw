import { isDeepStrictEqual } from "node:util";
import { AsyncLocalStorage } from "node:async_hooks";
import { statSync } from "node:fs";
import type { AutonomySessionScope, ScopedRunId } from "../../../shared/types/identity-scope.js";
import {
  normalizeAutonomySessionScope,
  normalizeRunScope,
} from "../../../shared/types/identity-scope.js";
import type { TaskCredential } from "../../../shared/task-system/types.js";
import {
  normalizeContextItem,
  type ArchiveHandle,
  type ContextItem,
} from "../../../shared/types/context-item.js";
import { stableStringifyContextFamily } from "../../../shared/types/context-family.js";
import type { AgentMessage } from "../agents/runtime/index.js";
import { extractToolCallsFromAssistant, extractToolResultIds } from "../agents/tool-call-id.js";
import type { SessionManager } from "../agents/sessions/session-manager.js";
import type { EmbeddedAttemptSessionLockController } from "../agents/embedded-agent-runner/run/attempt.session-lock.js";
import {
  type prepareContextArchive,
  type PreparedContextArchive,
  createContextItemId,
  stableContentHash,
  verifyContextArchiveHandle,
} from "./registry/context-item-registry.js";
import { CONTEXT_WRITE_ROLE_WHITELIST } from "./tools/context-write-tool.js";

export const CONTEXT_UPDATE_LIMITS = Object.freeze({
  requestBytes: 64 * 1024,
  sourceBytes: 1024 * 1024,
  projectionBytes: 256 * 1024,
  pins: 16,
  items: 32,
  revisions: 64,
  textChars: 32 * 1024,
});

export type ContextUpdatePin = {
  itemId: string;
  revision: string;
  /** Digest of the complete owner source; offset/length select a fragment within it. */
  digest: string;
  offset: number;
  length: number;
};
type UpdateBase = { operationId: string; baseRevision: number; baseDigest: string };
export type ContextUpdateRequest = UpdateBase &
  (
    | { operation: "note_replace"; content: string }
    | { operation: "keep_exact" | "offload" | "restore"; pins: ContextUpdatePin[] }
    | { operation: "condense"; pins: ContextUpdatePin[]; content: string }
    | { operation: "restore"; restoreRevision: number }
  );
export type ContextUpdateSource = {
  item: ContextItem;
  revision: string;
  content: string;
  /** Original owner decides eligibility; the model cannot set this field. */
  editable: boolean;
  expiresAtMs?: number;
  messages?: AgentMessage[];
};
export type ContextUpdateAuthority = {
  scope: AutonomySessionScope;
  sessionId: string;
  credential: TaskCredential;
  taskRevision: number;
  permission: {
    allowed: boolean;
    decisionRef: string;
    policyDigest: string;
    revocationEpoch: string;
  };
  sources: ContextUpdateSource[];
};
export type ContextUpdateModelCall = {
  run: ScopedRunId;
  callId: string;
  /** Receipts written before retry attribution belong to attempt zero. */
  attemptIndex?: number;
  modelCallIndex: number;
};
export type ContextUpdateIdentity = {
  scope: AutonomySessionScope;
  sessionId: string;
  credential: TaskCredential;
  taskRevision: number;
};
export type ContextUpdateExecution = {
  scope: AutonomySessionScope;
  sessionId: string;
  role: string;
  /** Owner-bound at dispatch; later task/writer changes invalidate this execution. */
  credential: TaskCredential;
  taskRevision: number;
  effectiveFromModelCall: ContextUpdateModelCall;
  /**
   * Read current original owners on EVERY invocation, including inside the SQLite
   * commit transaction. A captured preparation snapshot is not a live reader.
   * Cross-process owners require their own lock/atomic epoch; unavailable readers
   * must throw. Registry shadow ingestion is not an authorization owner.
   */
  readAuthority(pins: readonly ContextUpdatePin[]): ContextUpdateAuthority;
  /** Original Task owner barrier surrounds synchronous preparation and publication. */
  withOwnerCommit?<T>(operation: () => T): T;
  now?: () => number;
  archive?: {
    prepare: typeof prepareContextArchive;
    verify: typeof verifyContextArchiveHandle;
  };
};
export type ContextUpdateItem = {
  item: ContextItem;
  pin: ContextUpdatePin;
  mode: "verbatim" | "summary" | "index_only";
  summary?: string;
  archiveHandle?: ArchiveHandle;
};
export type ContextUpdateProjection = {
  notes: { blockId: string; content: string } | null;
  items: ContextUpdateItem[];
};
export type ContextUpdateView = {
  revision: number;
  digest: string;
  projection: ContextUpdateProjection;
  /** Original owner receipt; consumption never rewrites its wireObserved field. */
  receipt?: ContextUpdateReceipt;
  /** Permission admitted by the original owner when this revision committed. */
  permission?: ContextUpdateAuthority["permission"];
};
export type ContextUpdateReceipt = {
  accepted: true;
  operationId: string;
  appliedRevision: number;
  projectionDigest: string;
  effectiveFromModelCall: ContextUpdateModelCall;
  wireObserved: false;
};
export type ContextUpdateResult = (ContextUpdateReceipt | { accepted: false; reason: string }) & {
  cleanupFailures?: Array<{ handle: ArchiveHandle; error: string }>;
};

export function contextUpdateRefuse(reason: string): never {
  throw new Error(reason);
}
export function contextUpdateBound(value: unknown, maximum: number, reason: string): void {
  if (Buffer.byteLength(JSON.stringify(value), "utf8") > maximum) contextUpdateRefuse(reason);
}
function closed(value: unknown, keys: string[]): Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
    Object.keys(value).some((key) => !keys.includes(key))
  )
    contextUpdateRefuse("invalid_request");
  return value as Record<string, unknown>;
}
function text(value: unknown, maximum = 512): string {
  if (typeof value !== "string" || !value.trim() || value.length > maximum)
    contextUpdateRefuse("invalid_request");
  return value;
}
function integer(value: unknown, minimum = 0): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < minimum)
    contextUpdateRefuse("invalid_request");
  return value;
}
function digest(value: unknown): string {
  if (typeof value !== "string" || !/^sha256:[a-f0-9]{64}$/.test(value))
    contextUpdateRefuse("invalid_digest");
  return value;
}
export function normalizeContextUpdateRequest(value: unknown): ContextUpdateRequest {
  contextUpdateBound(value, CONTEXT_UPDATE_LIMITS.requestBytes, "request_too_large");
  const input = closed(value, [
    "operationId",
    "baseRevision",
    "baseDigest",
    "operation",
    "pins",
    "content",
    "restoreRevision",
  ]);
  const base = {
    operationId: text(input.operationId, 160),
    baseRevision: integer(input.baseRevision),
    baseDigest: digest(input.baseDigest),
  };
  const operation = input.operation;
  if (operation === "note_replace") {
    closed(input, ["operationId", "baseRevision", "baseDigest", "operation", "content"]);
    if (typeof input.content !== "string" || input.content.length > CONTEXT_UPDATE_LIMITS.textChars)
      contextUpdateRefuse("invalid_content");
    return { ...base, operation, content: input.content };
  }
  if (operation === "restore" && input.restoreRevision !== undefined) {
    closed(input, ["operationId", "baseRevision", "baseDigest", "operation", "restoreRevision"]);
    return { ...base, operation, restoreRevision: integer(input.restoreRevision) };
  }
  if (
    operation !== "keep_exact" &&
    operation !== "condense" &&
    operation !== "offload" &&
    operation !== "restore"
  )
    contextUpdateRefuse("invalid_operation");
  closed(input, [
    "operationId",
    "baseRevision",
    "baseDigest",
    "operation",
    "pins",
    ...(operation === "condense" ? ["content"] : []),
  ]);
  if (
    !Array.isArray(input.pins) ||
    !input.pins.length ||
    input.pins.length > CONTEXT_UPDATE_LIMITS.pins
  )
    contextUpdateRefuse("invalid_pins");
  const pins = input.pins.map((value) => {
    const pin = closed(value, ["itemId", "revision", "digest", "offset", "length"]);
    return {
      itemId: text(pin.itemId),
      revision: text(pin.revision),
      digest: digest(pin.digest),
      offset: integer(pin.offset),
      length: integer(pin.length, 1),
    };
  });
  if (new Set(pins.map((pin) => pin.itemId)).size !== pins.length)
    contextUpdateRefuse("duplicate_pin");
  if (operation === "condense")
    return {
      ...base,
      operation,
      pins,
      content: text(input.content, CONTEXT_UPDATE_LIMITS.textChars),
    };
  return { ...base, operation, pins };
}

/** Refuse broken structures; never fabricate missing results or rewrite IDs. */
export function assertContextUpdateToolPairs(messages: readonly AgentMessage[]): void {
  const calls = new Map<string, string | undefined>();
  const results = new Set<string>();
  for (const message of messages) {
    if (message.role === "assistant") {
      const extracted = extractToolCallsFromAssistant(message);
      const declared = Array.isArray(message.content)
        ? message.content.filter((block) =>
            ["toolCall", "toolUse", "functionCall"].includes(block.type),
          )
        : [];
      if (declared.length !== extracted.length || extracted.some((call) => !call.name))
        contextUpdateRefuse("tool_pair_invalid");
      for (const call of extracted) {
        if (calls.has(call.id)) contextUpdateRefuse("tool_pair_invalid");
        calls.set(call.id, call.name);
      }
    } else if (message.role === "toolResult") {
      const ids = extractToolResultIds(message);
      const id = ids[0];
      if (
        ids.length !== 1 ||
        !id ||
        !calls.has(id) ||
        results.has(id) ||
        (calls.get(id) && calls.get(id) !== message.toolName)
      )
        contextUpdateRefuse("tool_pair_invalid");
      results.add(id);
    }
  }
  if (calls.size !== results.size) contextUpdateRefuse("tool_pair_invalid");
}

export function readContextUpdateAuthority(
  execution: ContextUpdateExecution,
  pins: readonly ContextUpdatePin[],
): ContextUpdateAuthority {
  sessionContextUpdateOwner.getStore()?.();
  const authority = structuredClone(execution.readAuthority(pins));
  normalizeAutonomySessionScope(authority.scope, execution.scope);
  if (
    !isDeepStrictEqual(authority.credential, execution.credential) ||
    authority.taskRevision !== execution.taskRevision
  )
    contextUpdateRefuse("execution_task_changed");
  if (
    !authority.sessionId ||
    authority.sessionId !== execution.sessionId ||
    authority.credential.sessionKey !== authority.scope.sessionKey ||
    authority.credential.generation !== authority.scope.sessionGeneration ||
    !authority.credential.taskNodeId ||
    !Number.isSafeInteger(authority.credential.epoch) ||
    authority.credential.epoch < 1 ||
    !Number.isSafeInteger(authority.taskRevision) ||
    authority.taskRevision < 1
  )
    contextUpdateRefuse("execution_scope_invalid");
  if (
    !authority.permission.allowed ||
    !authority.permission.decisionRef ||
    !authority.permission.policyDigest ||
    !authority.permission.revocationEpoch
  )
    contextUpdateRefuse("permission_denied");
  if (!(CONTEXT_WRITE_ROLE_WHITELIST as readonly string[]).includes(execution.role))
    contextUpdateRefuse("role_denied");
  const call = execution.effectiveFromModelCall;
  const run = normalizeRunScope(call.run);
  if (
    run.scope.workspaceId !== authority.scope.workspaceId ||
    run.scope.projectId !== authority.scope.projectId ||
    run.scope.sessionKey !== authority.scope.sessionKey ||
    !call.callId ||
    (call.attemptIndex !== undefined &&
      (!Number.isSafeInteger(call.attemptIndex) || call.attemptIndex < 0)) ||
    !Number.isSafeInteger(call.modelCallIndex) ||
    call.modelCallIndex < 0
  )
    contextUpdateRefuse("model_call_scope_invalid");
  if (authority.sources.length !== pins.length) contextUpdateRefuse("source_missing");
  const selectedToolCalls = new Set<string>();
  for (const pin of pins) {
    const matches = authority.sources.filter((source) => source.item.id === pin.itemId);
    if (matches.length !== 1) contextUpdateRefuse("source_missing");
    const source = matches[0]!;
    source.item = normalizeContextItem(source.item);
    if (
      !source.editable ||
      !["observation", "derived"].includes(source.item.kind) ||
      [
        "task_ledger",
        "memory",
        "knowledge",
        "system_prompt",
        "bootstrap_file",
        "compaction",
        "compression_artifact",
      ].includes(source.item.source.type) ||
      source.item.source.sessionId !== authority.sessionId ||
      !["active", "archived", "masked", "compacted"].includes(source.item.lifecycleState)
    )
      contextUpdateRefuse("source_protected");
    if (
      source.expiresAtMs !== undefined &&
      (!Number.isFinite(source.expiresAtMs) ||
        source.expiresAtMs <= (execution.now?.() ?? Date.now()))
    )
      contextUpdateRefuse("pin_expired");
    if (source.revision !== pin.revision || stableContentHash(source.content) !== pin.digest)
      contextUpdateRefuse("pin_stale");
    if (source.item.contentHash && source.item.contentHash !== pin.digest)
      contextUpdateRefuse("source_identity_mismatch");
    contextUpdateBound(source, CONTEXT_UPDATE_LIMITS.sourceBytes, "source_too_large");
    if (pin.offset + pin.length > source.content.length) contextUpdateRefuse("selector_invalid");
    if (source.messages || source.item.source.type === "tool_call") {
      if (!source.messages || pin.offset !== 0 || pin.length !== source.content.length)
        contextUpdateRefuse("tool_pair_invalid");
      assertContextUpdateToolPairs(source.messages);
      if (source.content !== JSON.stringify(source.messages))
        contextUpdateRefuse("tool_pair_invalid");
      for (const message of source.messages) {
        if (message.role !== "assistant") continue;
        for (const call of extractToolCallsFromAssistant(message)) {
          if (selectedToolCalls.has(call.id)) contextUpdateRefuse("tool_pair_duplicate_group");
          selectedToolCalls.add(call.id);
        }
      }
    }
  }
  return authority;
}

export function assertContextUpdateAuthorityUnchanged(
  before: ContextUpdateAuthority,
  after: ContextUpdateAuthority,
): void {
  if (!isDeepStrictEqual(before, after)) contextUpdateRefuse("authority_changed");
}

export async function verifyContextUpdateArchive(
  handle: ArchiveHandle,
  source: ContextUpdateSource,
  pin: ContextUpdatePin,
  execution: ContextUpdateExecution,
): Promise<void> {
  const verified = await (execution.archive?.verify ?? verifyContextArchiveHandle)(handle);
  if (!verified.ok) contextUpdateRefuse(`archive_${verified.reason}`);
  const match = new RegExp("^context-archive://([^/]+)/([^/]+)$").exec(handle.uri);
  if (
    !match ||
    decodeURIComponent(match[1]!) !== execution.sessionId ||
    !isDeepStrictEqual(verified.handle, handle) ||
    !isDeepStrictEqual(handle.source, source.item.source) ||
    handle.source?.sessionId !== execution.sessionId
  )
    contextUpdateRefuse("archive_identity_mismatch");
  const expected = {
    schemaVersion: 1,
    item: source.item,
    pin,
    content: source.content.slice(pin.offset, pin.offset + pin.length),
  };
  if (
    !isDeepStrictEqual(verified.payload, expected) ||
    stableContentHash(expected) !== handle.checksum ||
    handle.byteLength !== Buffer.byteLength(stableStringifyContextFamily(expected), "utf8")
  )
    contextUpdateRefuse("archive_payload_mismatch");
  contextUpdateBound(verified.payload, CONTEXT_UPDATE_LIMITS.sourceBytes, "archive_too_large");
}

export function planContextUpdateItems(
  request: ContextUpdateRequest,
  authority: ContextUpdateAuthority,
  current: ContextUpdateProjection,
): ContextUpdateItem[] {
  if (!("pins" in request)) return [];
  return request.pins.map((pin): ContextUpdateItem => {
    const source = authority.sources.find((source) => source.item.id === pin.itemId)!;
    if (request.operation === "offload")
      contextUpdateBound(
        {
          schemaVersion: 1,
          item: source.item,
          pin,
          content: source.content.slice(pin.offset, pin.offset + pin.length),
        },
        CONTEXT_UPDATE_LIMITS.sourceBytes,
        "archive_too_large",
      );
    const archiveHandle =
      request.operation === "restore"
        ? current.items.find((item) => item.item.id === pin.itemId)?.archiveHandle
        : undefined;
    if (request.operation === "restore" && !archiveHandle) contextUpdateRefuse("archive_missing");
    return {
      item: source.item,
      pin,
      mode:
        request.operation === "offload"
          ? "index_only"
          : request.operation === "condense"
            ? "summary"
            : "verbatim",
      ...(request.operation === "condense" ? { summary: request.content } : {}),
      ...(archiveHandle ? { archiveHandle } : {}),
    };
  });
}

export async function prepareContextUpdateItems(
  request: ContextUpdateRequest,
  authority: ContextUpdateAuthority,
  items: ContextUpdateItem[],
  execution: ContextUpdateExecution,
  preparedArchives: PreparedContextArchive[],
  prepareArchive: typeof prepareContextArchive,
): Promise<ContextUpdateItem[]> {
  for (const item of items) {
    const pin = item.pin;
    const source = authority.sources.find((source) => source.item.id === pin.itemId)!;
    const selected = source.content.slice(pin.offset, pin.offset + pin.length);
    let archiveHandle: ArchiveHandle | undefined;
    if (request.operation === "offload") {
      const prepared = prepareArchive({
        sessionId: execution.sessionId,
        itemId: source.item.id,
        source: source.item.source,
        payload: { schemaVersion: 1, item: source.item, pin, content: selected },
      });
      preparedArchives.push(prepared);
      archiveHandle = prepared.handle;
    } else archiveHandle = item.archiveHandle;
    if (archiveHandle) await verifyContextUpdateArchive(archiveHandle, source, pin, execution);
    if (archiveHandle) item.archiveHandle = archiveHandle;
  }
  return items;
}

/** Current transcript owner adapter: resolves original branch entries on every read. */
export function createSessionContextUpdateSourceReader(
  manager: Pick<SessionManager, "getSessionId" | "getEntry" | "getBranch" | "isPersisted">,
) {
  if (manager.isPersisted()) contextUpdateRefuse("transcript_lock_required");
  return sessionContextUpdateSourceReader(manager);
}

const sessionContextUpdateOwner = new AsyncLocalStorage<() => void>();

/** The existing transcript lock covers refresh, archive preparation and SQLite publication. */
export async function withSessionContextUpdateSourceReader<T>(
  manager: SessionManager,
  controller: Pick<
    EmbeddedAttemptSessionLockController,
    "withSessionWriteLock" | "assertSessionWriteLockOwned"
  >,
  operation: (read: ReturnType<typeof createSessionContextUpdateSourceReader>) => Promise<T>,
): Promise<T> {
  if (!manager.isPersisted()) return operation(createSessionContextUpdateSourceReader(manager));
  const file = manager.getSessionFile();
  const sessionId = manager.getSessionId();
  if (!file) contextUpdateRefuse("transcript_owner_unavailable");
  return controller.withSessionWriteLock(async () => {
    controller.assertSessionWriteLockOwned();
    const fingerprint = () => {
      const stat = statSync(file, { bigint: true });
      return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs];
    };
    const original = fingerprint();
    // Refresh the current branch under its owner lock without repairing source files.
    if (manager.getSessionFile() !== file || manager.getSessionId() !== sessionId)
      contextUpdateRefuse("transcript_owner_changed");
    manager.refreshFromDisk();
    let active = true;
    const assertOwner = () => {
      controller.assertSessionWriteLockOwned();
      if (
        !active ||
        manager.getSessionFile() !== file ||
        manager.getSessionId() !== sessionId ||
        !isDeepStrictEqual(fingerprint(), original)
      )
        contextUpdateRefuse("transcript_owner_changed");
    };
    const read = sessionContextUpdateSourceReader(manager, assertOwner);
    try {
      return await sessionContextUpdateOwner.run(assertOwner, () => operation(read));
    } finally {
      active = false;
    }
  });
}

function sessionContextUpdateSourceReader(
  manager: Pick<SessionManager, "getSessionId" | "getEntry" | "getBranch">,
  assertOwner?: () => void,
) {
  return (pins: readonly ContextUpdatePin[]): ContextUpdateSource[] => {
    assertOwner?.();
    const sessionId = manager.getSessionId();
    const branch = manager.getBranch();
    return pins.map((pin) => {
      if (
        branch.some(
          (entry) =>
            entry.type === "compaction" &&
            createContextItemId(sessionId, "derived", entry.id) === pin.itemId,
        )
      )
        contextUpdateRefuse("source_protected");
      const matches = branch.filter(
        (entry) =>
          entry.type === "message" &&
          entry.message.role === "assistant" &&
          extractToolCallsFromAssistant(entry.message).length > 0 &&
          createContextItemId(sessionId, "observation", entry.id) === pin.itemId,
      );
      if (matches.length !== 1)
        contextUpdateRefuse(matches.length ? "source_ambiguous" : "source_missing");
      for (let index = 0; index < branch.length; index++) {
        const entry = manager.getEntry(branch[index]!.id);
        if (!entry) continue;
        if (
          entry.type === "message" &&
          entry.message.role === "assistant" &&
          createContextItemId(sessionId, "observation", entry.id) === pin.itemId
        ) {
          const messages: AgentMessage[] = [entry.message];
          for (let cursor = index + 1; cursor < branch.length; cursor++) {
            const next = branch[cursor]!;
            if (
              ["custom", "label", "session_info", "model_change", "thinking_level_change"].includes(
                next.type,
              )
            )
              continue;
            if (next.type !== "message" || next.message.role !== "toolResult") break;
            messages.push(next.message);
          }
          const content = JSON.stringify(messages);
          const item = normalizeContextItem({
            id: createContextItemId(sessionId, "observation", entry.id),
            schemaVersion: 1,
            kind: "observation",
            lifecycleState: "active",
            source: { type: "tool_call", sessionId, entryId: entry.id, ownerId: entry.id },
            projection: { mode: "index_only" },
            provenance: { producer: "session-manager" },
            contentHash: stableContentHash(content),
          });
          return {
            item,
            content,
            revision: entry.id + ":" + stableContentHash(messages),
            editable: true,
            messages,
          };
        }
      }
      return contextUpdateRefuse("source_missing");
    });
  };
}
