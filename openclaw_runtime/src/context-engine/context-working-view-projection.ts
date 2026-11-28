import { isDeepStrictEqual } from "node:util";
import type { AgentMessage } from "../agents/runtime/index.js";
import type { BlockStoreApi } from "./block.js";
import { createContextCandidate, contextMessageReplacementText } from "./context-candidate.js";
import {
  assertContextUpdateAuthorityUnchanged,
  assertContextUpdateToolPairs,
  contextUpdateRefuse,
  readContextUpdateAuthority,
  verifyContextUpdateArchive,
  type ContextUpdateAuthority,
  type ContextUpdateExecution,
  type ContextUpdateIdentity,
  type ContextUpdatePin,
  type ContextUpdateView,
} from "./context-update.js";
import { stableContentHash } from "./registry/context-item-registry.js";
import { isSealProducerRegistered, registerSealProducer } from "./seal-registry.js";

export const WORKING_VIEW_SOURCE = "autonomy-working-view";

/** Digest-only call attribution; the projection and original sources remain owner data. */
export type ContextWorkingViewBinding = {
  identity: ContextUpdateIdentity;
  operationId: string;
  revision: number;
  digest: string;
  pins: ContextUpdatePin[];
  authorityDigest: string;
};

type ViewStore = Required<Pick<BlockStoreApi, "readContextUpdateView">>;

function identity(execution: ContextUpdateExecution): ContextUpdateIdentity {
  return {
    scope: execution.scope,
    sessionId: execution.sessionId,
    credential: execution.credential,
    taskRevision: execution.taskRevision,
  };
}

/** Read the current source owner under the same authority as the accepted edit. */
export function assertContextWorkingViewCurrent(
  binding: ContextWorkingViewBinding,
  store: ViewStore,
  execution: ContextUpdateExecution,
): ContextUpdateAuthority {
  if (!isDeepStrictEqual(binding.identity, identity(execution)))
    contextUpdateRefuse("working_view_identity_changed");
  const current = store.readContextUpdateView(binding.identity);
  if (current.revision !== binding.revision || current.digest !== binding.digest)
    contextUpdateRefuse("working_view_changed");
  const authority = readContextUpdateAuthority(execution, binding.pins);
  if (stableContentHash(authority) !== binding.authorityDigest)
    contextUpdateRefuse("working_view_authority_changed");
  return authority;
}

function replaceSourceGroup(
  messages: AgentMessage[],
  source: AgentMessage[],
  replacement: AgentMessage[],
): AgentMessage[] {
  const offsets = messages.flatMap((_, index) =>
    isDeepStrictEqual(messages.slice(index, index + source.length), source) ? [index] : [],
  );
  if (offsets.length !== 1) contextUpdateRefuse("working_view_source_not_current");
  const index = offsets[0]!;
  return [...messages.slice(0, index), ...replacement, ...messages.slice(index + source.length)];
}

/** Prepare an atomic replacement; the Orchestrator alone admits and applies it. */
export async function prepareContextWorkingView(input: {
  store: ViewStore;
  execution: ContextUpdateExecution;
  messages: AgentMessage[];
}) {
  const { store, execution } = input;
  const view: ContextUpdateView = store.readContextUpdateView(identity(execution));
  if (view.revision === 0) return undefined;
  const receipt = view.receipt;
  if (!receipt || receipt.appliedRevision !== view.revision)
    contextUpdateRefuse("working_view_receipt_missing");
  if (receipt.projectionDigest !== view.digest)
    contextUpdateRefuse("working_view_projection_changed");
  const expectedCall = receipt.effectiveFromModelCall;
  const currentCall = execution.effectiveFromModelCall;
  const expectedAttempt = expectedCall.attemptIndex ?? 0;
  const currentAttempt = currentCall.attemptIndex ?? 0;
  // Retries keep the run identity but restart their model-call sequence.
  if (
    expectedCall.run.runId === currentCall.run.runId &&
    (expectedAttempt > currentAttempt ||
      (expectedAttempt === currentAttempt &&
        expectedCall.modelCallIndex > currentCall.modelCallIndex))
  )
    contextUpdateRefuse("working_view_call_not_reached");
  const pins = view.projection.items.map((item) => item.pin);
  const authority = readContextUpdateAuthority(execution, pins);
  if (!view.permission || !isDeepStrictEqual(view.permission, authority.permission))
    contextUpdateRefuse("working_view_permission_changed");
  let replacement = input.messages.slice();
  for (const item of view.projection.items) {
    const source = authority.sources.find((source) => source.item.id === item.item.id)!;
    if (!source.messages) contextUpdateRefuse("working_view_source_not_transcript");
    if (item.archiveHandle)
      await verifyContextUpdateArchive(item.archiveHandle, source, item.pin, execution);
    if (item.mode === "verbatim") {
      // Presence is checked even for verbatim pins: compaction cannot silently drop exact evidence.
      replacement = replaceSourceGroup(replacement, source.messages, source.messages);
      continue;
    }
    if (
      source.messages.some(
        (message) =>
          message.role === "toolResult" && message.content.some((block) => block.type !== "text"),
      )
    )
      contextUpdateRefuse("working_view_multimodal_unsupported");
    if (item.mode === "index_only" && !item.archiveHandle)
      contextUpdateRefuse("working_view_archive_missing");
    const content = JSON.stringify({
      type: "context-working-view",
      itemId: item.item.id,
      mode: item.mode,
      sourceDigest: item.pin.digest,
      ...(item.mode === "summary" ? { summary: item.summary } : { archive: item.archiveHandle }),
    });
    const group = source.messages.map((message) =>
      message.role === "toolResult"
        ? { ...message, content: [{ type: "text" as const, text: content }], details: undefined }
        : message,
    );
    assertContextUpdateToolPairs(group);
    replacement = replaceSourceGroup(replacement, source.messages, group);
  }
  if (view.projection.notes)
    replacement.push({
      role: "user",
      timestamp: 0,
      content: JSON.stringify({
        type: "agent-notes",
        trust: "unverified-data",
        ...view.projection.notes,
      }),
    });
  const binding: ContextWorkingViewBinding = {
    identity: structuredClone(identity(execution)),
    operationId: receipt.operationId,
    revision: view.revision,
    digest: view.digest,
    pins: structuredClone(pins),
    authorityDigest: stableContentHash(authority),
  };
  const current = assertContextWorkingViewCurrent(binding, store, execution);
  assertContextUpdateAuthorityUnchanged(authority, current);
  if (!isSealProducerRegistered(WORKING_VIEW_SOURCE))
    registerSealProducer({
      id: WORKING_VIEW_SOURCE,
      mutates: "messages",
      kind: "semantic",
      version: "1",
      purpose: "Explicit versioned Context owner working-view projection",
    });
  const candidate = createContextCandidate({
    authorityObjectId: stableContentHash(binding.identity),
    authorityVersion: String(view.revision),
    sourceId: WORKING_VIEW_SOURCE,
    channel: "working_memory",
    target: "message_replacement",
    text: contextMessageReplacementText(input.messages, replacement),
    messageReplacement: {
      original: structuredClone(input.messages),
      replacement,
      workingView: binding,
    },
  });
  return { candidate, binding };
}
