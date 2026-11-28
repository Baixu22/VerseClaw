/**
 * DCS Stage 5 agent-facing context tools.
 *
 * Wraps context-engine library functions as real AnyAgentTool instances for
 * createOpenClawCodingTools. Tools are only registered when runtime deps
 * (blockStore / sink / sessionId for Block tools; FactService for Fact views)
 * are available from the embedded attempt path.
 *
 * C0-1': four FactStore view tools (understand/impact/reuse/verify) share this
 * same shell factory as the original three BlockStore tools.
 */
import { createHash } from "node:crypto";
import path from "node:path";
import { realpath } from "node:fs/promises";
import { Type } from "typebox";
import { normalizeArchiveHandle } from "../../../../shared/types/context-item.js";
import {
  assertPermissionEffectOwnerCheckpoint,
  permissionEffectBindingFor,
} from "../../../../shared/permission-effect-contract.js";
import { verifyContextArchiveHandle } from "../../context-engine/registry/context-item-registry.js";
import type {
  ContextUpdateExecution,
  ContextUpdateResult,
} from "../../context-engine/context-update.js";
import type { ContextWorkingViewRuntime } from "../embedded-agent-runner/context-working-view-runtime.js";
import type {
  BlockStoreApi,
  BlockType,
  ContextBlock,
  ContextBlockSink,
} from "../../context-engine/block.js";
import { codingObservability } from "../../context-engine/coding-observability.js";
import {
  resolveContextToolSchemaMode,
  type ContextToolSchemaMode,
} from "../../context-engine/dcs-context-tools-flags.js";
import {
  contextToolOneLineSummary,
  isContextAgentToolName,
} from "../../context-engine/coding-tool-navigation.js";
import {
  mapToolsToToolRegistryEntries,
  measureContextToolRegistryOccupancy,
} from "../../context-engine/handlers/tool-registry-handler.js";
import type { WorkspaceFactService } from "../../context-engine/factstore/workspace-fact-service.js";
import {
  CONTEXT_READ_BLOCK_TYPES,
  readContext,
} from "../../context-engine/tools/context-read-tool.js";
import { searchContext } from "../../context-engine/tools/context-search-tool.js";
import { isContextFoldingEnabled } from "../../context-engine/context-folding/flags.js";
import { createContextFoldTool } from "./context-fold-tool.js";
import {
  contextExpandEvent,
  expandContextHandle,
  handleForContextBlock,
  mintContextHandle,
  type ContextExpandDeps,
} from "../../context-engine/context-folding/expand.js";
import {
  CONTEXT_EXPAND_REQUEST_SCHEMA,
  CONTEXT_FOLDING_LIMITS,
  type ContextHandle,
  type ContextHandleOwner,
  type ContextRequesterIdentity,
  type ContextSelector,
} from "../../../../shared/types/context-folding.js";
import {
  CONTEXT_WRITE_ROLE_WHITELIST,
  writeContext,
  type WriteOperation,
} from "../../context-engine/tools/context-write-tool.js";
import {
  buildContextPack,
  DEFAULT_PACK_BUDGET_CHARS,
} from "../../context-engine/views/pack/context-pack-view.js";
import {
  buildQueryContext,
  isPathLikeToken,
} from "../../context-engine/views/retrieval/query-context.js";
import { retrieveHybrid } from "../../context-engine/views/retrieval/hybrid-retriever.js";
import { parseImpactTarget } from "../../context-engine/views/impact/impact-view.js";
import {
  expandCodeRelationships,
  revalidateCodeRelationships,
} from "../../context-engine/views/retrieval/relationship-expansion.js";
import {
  readTaskContextHint,
  readTaskContextHintSnapshot,
} from "../../knowledge/retrieval/task-context-hint.js";
import type { TaskContextHintV1 } from "../../../../shared/knowledge/code-task-context.js";
import { resolveAgentWorkspaceDir, resolveSessionAgentId } from "../agent-scope.js";
import { getSessionEntry } from "../../config/sessions/store.js";
import { resolveStorePath } from "../../config/sessions/paths.js";
import type { OpenClawConfig } from "../../config/types.openclaw.js";
import { buildReuseCandidateReport } from "../../context-engine/views/reuse-detector.js";
import { reviewDiff } from "../../context-engine/views/verify/review-diff-view.js";
import { type AnyAgentTool, jsonResult, readStringParam, asToolParamsRecord } from "./common.js";
import {
  CONTEXT_VIEW_TOOL_NAMES,
  resolveContextViewToolSurfaceState,
  CONTEXT_UNDERSTAND_TOOL_NAME,
  CONTEXT_IMPACT_TOOL_NAME,
  CONTEXT_REUSE_TOOL_NAME,
  CONTEXT_VERIFY_TOOL_NAME,
  type ContextViewToolSurfaceState,
} from "./context-view-tool-surface.js";
export {
  CONTEXT_UNDERSTAND_TOOL_NAME,
  CONTEXT_IMPACT_TOOL_NAME,
  CONTEXT_REUSE_TOOL_NAME,
  CONTEXT_VERIFY_TOOL_NAME,
} from "./context-view-tool-surface.js";

export const CONTEXT_READ_TOOL_NAME = "context_read";
export const CONTEXT_ARCHIVE_RECALL_TOOL_NAME = "context_archive_recall";
export const CONTEXT_SEARCH_TOOL_NAME = "context_search";
export const CONTEXT_WRITE_TOOL_NAME = "context_write";
export const CONTEXT_EXPAND_TOOL_NAME = "context_expand";

/** Explicit host-only factory. Production registration belongs to the C06 pilot. */
export function createContextUpdateTool(
  options:
    | {
        blockStore: Required<Pick<BlockStoreApi, "applyContextUpdate">>;
        execution: () => ContextUpdateExecution;
      }
    | { apply: (args: unknown) => Promise<ContextUpdateResult> },
): AnyAgentTool {
  return {
    label: "Context Update",
    name: "context_update",
    risk: "write",
    description:
      "Apply a version-checked edit to your notes or admitted observation/derived working projections. Read context_read first for the current revision, digest and original tool-group pins.",
    // The owner transaction also writes revision receipts and runtime-resolved
    // archive files; workspace-relative table names cannot describe that set.
    writeRiskProfile: { kind: "dynamic_writes", requiresApproval: true },
    parameters: Type.Object(
      {
        operationId: Type.String({ maxLength: 160 }),
        baseRevision: Type.Integer({ minimum: 0 }),
        baseDigest: Type.String(),
        operation: Type.String({
          enum: ["note_replace", "keep_exact", "condense", "offload", "restore"],
        }),
        content: Type.Optional(Type.String({ maxLength: 32768 })),
        restoreRevision: Type.Optional(Type.Integer({ minimum: 0 })),
        pins: Type.Optional(
          Type.Array(
            Type.Object(
              {
                itemId: Type.String(),
                revision: Type.String(),
                digest: Type.String(),
                offset: Type.Integer({ minimum: 0 }),
                length: Type.Integer({ minimum: 1 }),
              },
              { additionalProperties: false },
            ),
            { minItems: 1, maxItems: 16 },
          ),
        ),
      },
      { additionalProperties: false },
    ),
    execute: async (_toolCallId, args) =>
      jsonResult(
        await ("apply" in options
          ? options.apply(args)
          : options.blockStore.applyContextUpdate(args, options.execution())),
      ),
  };
}
/**
 * context-folding-rlm tools. Deliberately not part of DCS_ALL_CONTEXT_TOOL_NAMES:
 * those constants are frozen by the flag-off parity baseline.
 */
export const CONTEXT_FOLDING_TOOL_NAMES = [CONTEXT_EXPAND_TOOL_NAME] as const;

export const DCS_CONTEXT_AGENT_TOOL_NAMES = [
  CONTEXT_READ_TOOL_NAME,
  CONTEXT_ARCHIVE_RECALL_TOOL_NAME,
  CONTEXT_SEARCH_TOOL_NAME,
  CONTEXT_WRITE_TOOL_NAME,
] as const;

export const DCS_CONTEXT_VIEW_TOOL_NAMES = [...CONTEXT_VIEW_TOOL_NAMES] as const;

export const DCS_ALL_CONTEXT_TOOL_NAMES = [
  ...DCS_CONTEXT_AGENT_TOOL_NAMES,
  ...DCS_CONTEXT_VIEW_TOOL_NAMES,
] as const;

export type DcsContextAgentToolName = (typeof DCS_CONTEXT_AGENT_TOOL_NAMES)[number];
export type DcsContextViewToolName = (typeof DCS_CONTEXT_VIEW_TOOL_NAMES)[number];

export type DcsContextAgentToolOptions = {
  workingView?: Pick<ContextWorkingViewRuntime, "update" | "inspect">;
  sessionId?: string;
  /** Opt-in recall provenance for bounded prompt retention; omitted/false preserves results. */
  archiveRecallRetention?: boolean;
  /** Prefer live run session when sandbox session key differs. */
  runSessionKey?: string;
  agentSessionKey?: string;
  /** Workspace bound to the context write effect. */
  workspaceRoot?: string;
  blockStore?: Pick<BlockStoreApi, "query" | "queryByEntity" | "recallArchivedBlocks">;
  contextBlockSink?: ContextBlockSink;
  /**
   * Agency / orchestration role used for context_write whitelist (ANTI-7).
   * Defaults to "implementer" when unset so coding runs can write notes.
   */
  role?: string;
  /**
   * C0-3: shared per-workspace FactStore + Materializer for the four view tools.
   * When omitted, view tools are absent (same dep-gate pattern as Block tools).
   */
  factService?: WorkspaceFactService;
  /**
   * Explicit rollback/override for the four Fact view tools.
   * Unset means automatic discovery: healthy workspace + FactService + permission.
   * false keeps the existing explicit rollback path.
   */
  viewToolsEnabled?: boolean;
  /** Precomputed surface state for diagnostics and deterministic tests. */
  contextViewSurfaceState?: ContextViewToolSurfaceState;
  /** Optional health inputs for automatic discovery. */
  workspaceHealthy?: boolean;
  contextStoreHealthy?: boolean;
  permissionAllowed?: boolean;
  unavailableReason?: string;
  /** Optional ContextPack budget override (W0-4 / addendum 6). */
  budgetChars?: number;
  /**
   * Session-local files already read this turn (optional).
   * Used by context_understand when no activeFiles arg is provided.
   */
  activeFiles?: string[];
  /**
   * context-folding-rlm: runtime config used to resolve the context folding flag
   * (runtime.contextBlock.contextFolding.enabled / VERSE_CONTEXT_FOLDING).
   * `contextFoldingEnabled` is an explicit override for deterministic tests.
   */
  config?: unknown;
  contextFoldingEnabled?: boolean;
  /** Optional clock for deterministic handle freshness in tests. */
  contextFoldingNow?: () => string;
};

const ContextReadSchema = Type.Object({
  block_type: Type.String({
    description:
      "Context block type to expand (e.g. task_state, tool_registry, experience, notes).",
  }),
  category: Type.Optional(
    Type.String({
      description: "Optional filter for tool_registry entries by category/kind/title.",
    }),
  ),
  include_archived: Type.Optional(
    Type.Boolean({
      description:
        "Explicitly recall archived blocks: restore them to active, increment heat, persist, and return them. Defaults to false.",
    }),
  ),
});

const ContextSearchSchema = Type.Object({
  query: Type.String({
    description: "Natural language or entity query. Use 'principles' to search experience Blocks.",
  }),
  limit: Type.Optional(
    Type.Number({
      description: "Max results (1-5). Defaults to 5.",
    }),
  ),
});

const ContextWriteSchema = Type.Object({
  operation: Type.String({
    description: "append | replace | clear",
  }),
  content: Type.Optional(
    Type.String({
      description: "Note content for append/replace. Ignored for clear.",
    }),
  ),
});

const ContextImpactSchema = Type.Object({
  target: Type.String({
    description: "Symbol name, path:symbol, or file path.",
  }),
  depth: Type.Optional(
    Type.Number({
      description: "Relationship depth (default 1, hard maximum 2).",
    }),
  ),
});

const ContextUnderstandSchema = Type.Object({
  query: Type.String({
    description: "Goal or natural-language question for a ContextPack.",
  }),
  activeFiles: Type.Optional(
    Type.Array(Type.String(), {
      description: "Optional repo-relative paths to materialize first.",
    }),
  ),
  budgetChars: Type.Optional(
    Type.Number({
      description: "Character budget for the pack (default from W0-4).",
    }),
  ),
  intent: Type.Optional(
    Type.String({
      enum: ["lookup", "relationship", "research"],
      description:
        "Use relationship or research for exact bounded code-graph expansion; defaults to lookup.",
    }),
  ),
  depth: Type.Optional(
    Type.Number({
      minimum: 1,
      maximum: 2,
      description: "Relationship hops: defaults to 1, hard maximum 2.",
    }),
  ),
  maxNodes: Type.Optional(
    Type.Number({ minimum: 1, maximum: 32, description: "Relationship endpoint cap, at most 32." }),
  ),
  includeTaskHint: Type.Optional(
    Type.Boolean({
      description:
        "Include the currently bound task revision, constraints and evidence references; defaults to true for relationship requests.",
    }),
  ),
});

const ContextReuseSchema = Type.Object({
  query: Type.String({
    description: "Capability or helper to look for before writing new code.",
  }),
  limit: Type.Optional(
    Type.Number({
      description: "Max reuse candidates (default 8).",
    }),
  ),
});

const ContextVerifySchema = Type.Object({
  diff: Type.Optional(
    Type.String({
      description: "Unified git diff to review.",
    }),
  ),
  changedFiles: Type.Optional(
    Type.Array(Type.String(), {
      description: "Repo-relative changed file paths (alternative to diff).",
    }),
  ),
});

function resolveContextSessionId(options: DcsContextAgentToolOptions): string | undefined {
  const candidates = [options.sessionId, options.runSessionKey, options.agentSessionKey];
  for (const candidate of candidates) {
    const trimmed = candidate?.trim();
    if (trimmed) {
      return trimmed;
    }
  }
  return undefined;
}

function resolveContextWriteRole(options: DcsContextAgentToolOptions): string {
  const role = options.role?.trim();
  if (role) {
    return role;
  }
  // Coding agents without an explicit agency role are treated as implementer
  // so notes writes remain available under the Stage 5 whitelist.
  return "implementer";
}

function summarizeBlocks(
  blocks: ContextBlock[],
  handleFor?: (block: ContextBlock) => ContextHandle | null,
): Array<{
  block_id: string;
  block_type: string;
  summary: string;
  full_content: string;
  fallback_mode?: string;
  handle?: ContextHandle;
}> {
  return blocks.map((block) => {
    const handle = handleFor ? handleFor(block) : null;
    return {
      block_id: block.block_id,
      block_type: block.block_type,
      summary: block.summary,
      full_content: block.full_content ?? "",
      ...(block.fallback_mode ? { fallback_mode: block.fallback_mode } : {}),
      // Flag-on only: a scoped ContextHandle the model can expand later.
      ...(handle ? { handle } : {}),
    };
  });
}

function requireFactService(options: DcsContextAgentToolOptions): WorkspaceFactService | null {
  return options.factService ?? null;
}

function resolveContextViewToolSurface(
  options: DcsContextAgentToolOptions,
): ContextViewToolSurfaceState {
  return (
    options.contextViewSurfaceState ??
    resolveContextViewToolSurfaceState({
      factService: options.factService,
      viewToolsEnabled: options.viewToolsEnabled,
      ...(options.workspaceHealthy !== undefined
        ? { workspaceHealthy: options.workspaceHealthy }
        : {}),
      ...(options.contextStoreHealthy !== undefined
        ? { contextStoreHealthy: options.contextStoreHealthy }
        : {}),
      ...(options.permissionAllowed !== undefined
        ? { permissionAllowed: options.permissionAllowed }
        : {}),
      ...(options.unavailableReason ? { unavailableReason: options.unavailableReason } : {}),
    })
  );
}

export function getContextViewToolSurface(
  options: DcsContextAgentToolOptions = {},
): ContextViewToolSurfaceState {
  return resolveContextViewToolSurface(options);
}

function requireViewFactService(options: DcsContextAgentToolOptions): WorkspaceFactService | null {
  if (resolveContextViewToolSurface(options).mode !== "healthy") {
    return null;
  }
  return requireFactService(options);
}

function viewToolBlockedResult(
  options: DcsContextAgentToolOptions,
): { ok: false; mode: string; reason: string; failClosed: true } | null {
  const surface = resolveContextViewToolSurface(options);
  if (surface.mode === "healthy") {
    return null;
  }
  return {
    ok: false,
    mode: surface.mode,
    reason: surface.reason ?? "Context view tools are unavailable for this run.",
    failClosed: true,
  };
}

function flushService(service: WorkspaceFactService): void {
  service.materializer.flushTouched();
}

async function relationshipToolResult(
  options: DcsContextAgentToolOptions,
  service: WorkspaceFactService,
  query: string,
  params: Record<string, unknown>,
) {
  const canonical = (value: string) => realpath(path.resolve(value));
  const ownerRoot = await canonical(service.repoRoot);
  const sessionKey = options.runSessionKey || options.agentSessionKey;
  const cfg = options.config as OpenClawConfig | undefined;
  const agentId =
    cfg && sessionKey ? resolveSessionAgentId({ config: cfg, sessionKey }) : undefined;
  const session = () =>
    cfg && agentId && sessionKey
      ? getSessionEntry({
          agentId,
          sessionKey,
          storePath: resolveStorePath(cfg.session?.store, { agentId }),
        })
      : undefined;
  const initial = session();
  const sessionPin = (entry: ReturnType<typeof session>) =>
    JSON.stringify([
      entry?.sessionId,
      entry?.workspaceDir,
      entry?.workspaceId,
      entry?.executionMigration,
    ]);
  let taskHint: TaskContextHintV1 | undefined;
  const assertCurrent = async (filePath?: string) => {
    if (
      requireViewFactService(options) !== service ||
      (await canonical(options.workspaceRoot || service.repoRoot)) !== ownerRoot
    )
      throw new Error("workspace_changed");
    if (cfg && sessionKey) {
      const current = session();
      if (
        !initial ||
        !current ||
        current.sessionId !== options.sessionId ||
        sessionPin(current) !== sessionPin(initial)
      )
        throw new Error("session_changed");
      if (
        (await canonical(current.workspaceDir || resolveAgentWorkspaceDir(cfg, agentId!))) !==
        ownerRoot
      )
        throw new Error("workspace_changed");
    }
    if (filePath === "" && taskHint?.status === "available")
      taskHint = readTaskContextHintSnapshot({
        workspaceRoot: ownerRoot,
        sessionKey,
        generation: initial?.sessionId || options.sessionId,
        sourceRef: taskHint.sourceRef,
      });
  };
  await assertCurrent();
  const active = Array.isArray(params.activeFiles)
    ? params.activeFiles.filter((file): file is string => typeof file === "string")
    : [];
  const context = buildQueryContext(query);
  const queryFile = (token: string) =>
    path.posix.normalize(token.replace(/[:#][^/\\:#]+$/, "").replaceAll("\\", "/"));
  const wholeFile = queryFile(query.trim());
  const tokenPaths = context.codeTokens.filter(isPathLikeToken).map(queryFile);
  const explicitPaths = service.store.getFileRecord(service.repoRoot, wholeFile)
    ? [wholeFile]
    : tokenPaths.length
      ? tokenPaths
      : !/\s/.test(query.trim()) && isPathLikeToken(wholeFile)
        ? [wholeFile]
        : [];
  let seeds = [...new Set(explicitPaths.length ? explicitPaths : active)];
  let seedReason: string | undefined;
  if (!seeds.length) {
    for (const token of [query.trim(), ...context.codeTokens]) {
      const file = token.replace(/[:#][^/\\:#]+$/, "");
      if (service.store.getFileRecord(service.repoRoot, file)) seeds.push(file);
    }
    if (!seeds.length) {
      const names = [
        ...new Set([...context.codeTokens, ...context.lexicalTerms.map((term) => term.term)]),
      ];
      const matched = names.flatMap((name) =>
        service.store
          .findSymbolByNameLike(service.repoRoot, name)
          .filter(
            (symbol) => symbol.kind !== "file" && symbol.name.toLowerCase() === name.toLowerCase(),
          ),
      );
      seeds = [...new Set(matched.map((symbol) => symbol.filePath))];
      if (seeds.length > 1) {
        seeds = [];
        seedReason = "ambiguous_symbol_use_exact_path";
      }
    }
  }
  if (!seeds.length && !seedReason && params.target === undefined)
    seeds = [...new Set(options.activeFiles ?? [])];
  taskHint = await readTaskContextHint({
    workspaceRoot: ownerRoot,
    sessionKey,
    generation: initial?.sessionId || options.sessionId,
    enabled: params.includeTaskHint !== false,
    assertCurrent,
  });
  const { expansion, snippets } = await expandCodeRelationships({
    store: service.store,
    repoRoot: service.repoRoot,
    seeds: [...new Set(seeds)],
    intent: params.intent === "research" ? "research" : "relationship",
    depth: typeof params.depth === "number" ? params.depth : undefined,
    maxNodes: typeof params.maxNodes === "number" ? params.maxNodes : undefined,
    budgetChars: typeof params.budgetChars === "number" ? params.budgetChars : options.budgetChars,
    assertCurrent,
  });
  await assertCurrent("");
  if (!revalidateCodeRelationships({ store: service.store, repoRoot: service.repoRoot, expansion }))
    snippets.length = 0;
  if (taskHint.status === "available")
    taskHint = readTaskContextHintSnapshot({
      workspaceRoot: ownerRoot,
      sessionKey,
      generation: initial?.sessionId || options.sessionId,
      sourceRef: taskHint.sourceRef,
    });
  if (seedReason) expansion.rejected.push({ filePath: "", reason: seedReason });
  codingObservability.recordFactStoreHit(snippets.length > 0);
  return {
    ok: expansion.status === "complete" || expansion.status === "partial",
    answerable: snippets.length > 0,
    editReadiness: "investigate_only",
    mode: "explain",
    projectId: service.materializer.projectId,
    snippets,
    relationships: expansion,
    taskHint,
    missingEvidence: expansion.rejected.map((item) => `${item.filePath}: ${item.reason}`),
    nextQueries: [],
  };
}

function recordViewCall(toolName: string): void {
  codingObservability.recordFactToolCall(toolName);
}

const ContextArchiveRecallSchema = Type.Object({
  archive_uri: Type.String({
    description: "Archive handle URI from a masked observation placeholder.",
  }),
  checksum: Type.String({ description: "Archive handle checksum from the placeholder." }),
  byte_length: Type.Optional(Type.Integer({ minimum: 0 })),
  offset: Type.Optional(Type.Integer({ minimum: 0 })),
  max_chars: Type.Optional(Type.Integer({ minimum: 1, maximum: 20_000 })),
});

const CONTEXT_ARCHIVE_RECALL_DEFAULT_MAX_CHARS = 12_000;

function archivePayloadToText(payload: unknown): string {
  return typeof payload === "string" ? payload : JSON.stringify(payload, null, 2);
}

export function createContextArchiveRecallTool(
  options: DcsContextAgentToolOptions,
): AnyAgentTool | null {
  const sessionId = resolveContextSessionId(options);
  if (!sessionId) {
    return null;
  }
  return {
    label: "Context Archive Recall",
    name: CONTEXT_ARCHIVE_RECALL_TOOL_NAME,
    displaySummary: "Read a bounded excerpt from a masked observation archive",
    description:
      "Read only an archive handle emitted by Context observation masking. The handle must belong to the current session; output is bounded and can be paged with offset.",
    parameters: ContextArchiveRecallSchema,
    risk: "readonly",
    execute: async (toolCallId, args) => {
      const params = asToolParamsRecord(args);
      const uri = readStringParam(params, "archive_uri", { required: true })!;
      const checksum = readStringParam(params, "checksum", { required: true })!;
      const byteLengthRaw = params.byte_length;
      const byteLength =
        typeof byteLengthRaw === "number" &&
        Number.isSafeInteger(byteLengthRaw) &&
        byteLengthRaw >= 0
          ? byteLengthRaw
          : 0;
      let handle;
      try {
        handle = normalizeArchiveHandle({ uri, checksum, byteLength });
      } catch (error) {
        return jsonResult({
          ok: false,
          diagnostics: [
            {
              code: "invalid_handle",
              message: error instanceof Error ? error.message : String(error),
            },
          ],
        });
      }
      const verified = await verifyContextArchiveHandle(handle);
      if (!verified.ok) {
        return jsonResult({
          ok: false,
          diagnostics: [
            { code: verified.reason, message: `Archive recall failed: ${verified.reason}` },
          ],
        });
      }
      const ownerSessionId = verified.handle?.source?.sessionId;
      if (!ownerSessionId || ownerSessionId !== sessionId) {
        return jsonResult({
          ok: false,
          diagnostics: [
            { code: "session_mismatch", message: "Archive handle belongs to another session." },
          ],
        });
      }
      const offsetRaw = params.offset;
      const offset =
        typeof offsetRaw === "number" && Number.isSafeInteger(offsetRaw) && offsetRaw >= 0
          ? offsetRaw
          : 0;
      const maxCharsRaw = params.max_chars;
      const maxChars =
        typeof maxCharsRaw === "number" && Number.isSafeInteger(maxCharsRaw) && maxCharsRaw > 0
          ? Math.min(maxCharsRaw, 20_000)
          : CONTEXT_ARCHIVE_RECALL_DEFAULT_MAX_CHARS;
      const text = archivePayloadToText(verified.payload);
      const content = text.slice(offset, offset + maxChars);
      const payload = {
        ok: true,
        archive_uri: handle.uri,
        checksum: handle.checksum,
        content,
        offset,
        max_chars: maxChars,
        char_count: text.length,
        byte_count: Buffer.byteLength(text, "utf8"),
        truncated: offset + content.length < text.length,
      };
      const result = jsonResult(payload);
      if (options.archiveRecallRetention !== true) {
        return result;
      }
      // Provenance is issued only after checksum and session verification.
      // Keep it out of the text payload so retention-off output stays identical.
      return {
        ...result,
        details: {
          // Raw recalled text is already in content. Keep lineage small enough
          // for the existing transcript details cap, including CJK pages.
          ok: payload.ok,
          archive_uri: payload.archive_uri,
          checksum: payload.checksum,
          offset: payload.offset,
          max_chars: payload.max_chars,
          char_count: payload.char_count,
          byte_count: payload.byte_count,
          truncated: payload.truncated,
          archiveRecallOrigin: {
            source: CONTEXT_ARCHIVE_RECALL_TOOL_NAME,
            sessionId,
            archiveUri: handle.uri,
            checksum: handle.checksum,
            offset,
            toolCallId,
            projectedChars: result.content.reduce(
              (sum, block) => sum + (block.type === "text" ? block.text.length : 0),
              0,
            ),
          },
        },
      };
    },
  };
}

export function createContextReadTool(options: DcsContextAgentToolOptions): AnyAgentTool | null {
  const sessionId = resolveContextSessionId(options);
  const blockStore = options.blockStore;
  if (!sessionId || !blockStore) {
    return null;
  }
  return {
    label: "Context Read",
    name: CONTEXT_READ_TOOL_NAME,
    displaySummary: "Read full context blocks on demand",
    description:
      "Read the full content of a context block (task_state, tool_registry, experience, notes, etc.). Set include_archived=true to explicitly recall archived blocks back to active memory.",
    parameters: ContextReadSchema,
    // Tool risk metadata classifies filesystem writes. The explicit
    // include_archived path performs an in-store lifecycle touch in the
    // existing BlockStore authority; default context_read remains read-only.
    risk: "readonly",
    execute: async (_toolCallId, args) => {
      const params = asToolParamsRecord(args);
      const blockTypeRaw = readStringParam(params, "block_type", { required: true });
      const category = readStringParam(params, "category");
      const includeArchived = params.include_archived === true;
      const result = await readContext({
        block_type: blockTypeRaw as BlockType,
        sessionId,
        blockStore,
        ...(category ? { category } : {}),
        ...(includeArchived ? { includeArchived: true } : {}),
      });
      // FP-P1-04 read段: hit count must be observable. Previously only the 4
      // view tools were instrumented, so a Block read was invisible.
      codingObservability.recordFactToolCall(CONTEXT_READ_TOOL_NAME);
      codingObservability.recordFactStoreHit(result.ok && result.count > 0);
      return jsonResult({
        ...result,
        supported_block_types: CONTEXT_READ_BLOCK_TYPES,
        ...((options.config as OpenClawConfig | undefined)?.runtime?.contextFamily?.workingView
          ?.enabled === true && options.workingView
          ? { workingView: await options.workingView.inspect() }
          : {}),
      });
    },
  };
}

export function createContextSearchTool(options: DcsContextAgentToolOptions): AnyAgentTool | null {
  const sessionId = resolveContextSessionId(options);
  const blockStore = options.blockStore;
  if (!sessionId || !blockStore) {
    return null;
  }
  return {
    label: "Context Search",
    name: CONTEXT_SEARCH_TOOL_NAME,
    displaySummary: "Search context blocks by entity/query",
    description:
      "Search session context blocks by entities extracted from the query. Use query='principles' for experience Blocks. Returns top-K (<=5).",
    parameters: ContextSearchSchema,
    risk: "readonly",
    execute: async (_toolCallId, args) => {
      const params = asToolParamsRecord(args);
      const query = readStringParam(params, "query", { required: true });
      const limitRaw = params.limit;
      const limit =
        typeof limitRaw === "number" && Number.isFinite(limitRaw) ? limitRaw : undefined;
      const blocks = await searchContext({
        query,
        sessionId,
        blockStore: blockStore as BlockStoreApi,
        ...(limit !== undefined ? { limit } : {}),
      });
      // FP-P1-04 read段: a search that finds nothing must be a recorded miss,
      // not an unobserved no-op.
      codingObservability.recordFactToolCall(CONTEXT_SEARCH_TOOL_NAME);
      codingObservability.recordFactStoreHit(blocks.length > 0);
      return jsonResult({
        ok: true,
        count: blocks.length,
        results: summarizeBlocks(blocks, resolveBlockHandleMinter(options, sessionId)),
      });
    },
  };
}

export function createContextWriteTool(options: DcsContextAgentToolOptions): AnyAgentTool | null {
  const sessionId = resolveContextSessionId(options);
  const sink = options.contextBlockSink;
  const blockStore = options.blockStore;
  if (!sessionId || !sink) {
    return null;
  }
  const role = resolveContextWriteRole(options);
  return {
    label: "Context Write",
    name: CONTEXT_WRITE_TOOL_NAME,
    displaySummary: "Append/replace/clear agent notes",
    description:
      "Update the session notes context block (append, replace, or clear). Only available for planner/architect/implementer roles. Writes always target notes Blocks.",
    parameters: ContextWriteSchema,
    risk: "write",
    writeRiskProfile: {
      kind: "declared_paths",
      writePaths: ["context_blocks/notes"],
    },
    execute: async (toolCallId, args) => {
      const params = asToolParamsRecord(args);
      const operationRaw = readStringParam(params, "operation", { required: true });
      const operation = operationRaw as WriteOperation;
      if (operation !== "append" && operation !== "replace" && operation !== "clear") {
        return jsonResult({
          accepted: false,
          reason: `invalid operation '${operationRaw}' (expected append|replace|clear)`,
        });
      }
      if (!(CONTEXT_WRITE_ROLE_WHITELIST as readonly string[]).includes(role)) {
        return jsonResult({
          accepted: false,
          reason: `role '${role}' is not in context_write whitelist`,
        });
      }
      const content = operation === "clear" ? "" : (readStringParam(params, "content") ?? "");
      const nowMs = Date.now();
      const workspaceId = options.workspaceRoot?.trim() || process.cwd();
      const effectDigest = createHash("sha256")
        .update(`${sessionId}\0${role}\0${operation}\0${toolCallId}\0${content}`)
        .digest("hex");
      const policyDigest = `sha256:${createHash("sha256")
        .update(`context-write-policy:v1\0${role}\0${CONTEXT_WRITE_ROLE_WHITELIST.join(",")}`)
        .digest("hex")}`;
      const binding = permissionEffectBindingFor("fact-tools");
      if (!binding) {
        return jsonResult({ accepted: false, reason: "permission-effect-binding-missing" });
      }
      try {
        assertPermissionEffectOwnerCheckpoint({
          componentId: "fact-tools",
          subject: {
            sessionKey:
              options.runSessionKey?.trim() || options.agentSessionKey?.trim() || sessionId,
            runId: sessionId,
            attemptIndex: 0,
            modelCallIndex: 0,
            actorKind: "principal",
            workspaceId,
            taskBranchId: `context:${sessionId}`,
          },
          request: {
            requestId: `context-write-${effectDigest.slice(0, 24)}`,
            action: operation,
            resource: `context-block:${sessionId}:notes`,
            purpose: "append or replace agent notes under the context_write role whitelist",
            idempotencyKey: `context-write-${effectDigest.slice(0, 32)}`,
          },
          authorityOwner: binding.finalAuthorityOwner,
          decisionRef: `context-decision-${effectDigest.slice(0, 24)}`,
          policyDigest,
          issuedAtMs: nowMs,
          expiresAtMs: nowMs + 30_000,
          nowMs,
          revocationEpoch: "context-write-revocation:v1",
          policyEpoch: policyDigest,
          catalogEpoch: "dcs-context-tools:v1",
        });
      } catch (error) {
        return jsonResult({
          accepted: false,
          reason: error instanceof Error ? error.message : "permission-effect-check-failed",
        });
      }
      let existingBlock: ContextBlock | undefined;
      if (blockStore && operation !== "replace") {
        const existing = await blockStore.query({
          requester_session_id: sessionId,
          session_id: sessionId,
          block_types: ["notes"],
          limit: 1,
        });
        existingBlock = existing[0];
      } else if (blockStore && operation === "replace") {
        const existing = await blockStore.query({
          requester_session_id: sessionId,
          session_id: sessionId,
          block_types: ["notes"],
          limit: 1,
        });
        existingBlock = existing[0];
      }
      const result = await writeContext({
        operation,
        content,
        role,
        sessionId,
        contextBlockSink: sink,
        ...(existingBlock ? { existingBlock } : {}),
      });
      return jsonResult({
        ...result,
        role,
        whitelist: CONTEXT_WRITE_ROLE_WHITELIST,
      });
    },
  };
}

export function createContextImpactTool(options: DcsContextAgentToolOptions): AnyAgentTool | null {
  const service = requireViewFactService(options);
  if (!service) {
    return null;
  }
  return {
    label: "Context Impact",
    name: CONTEXT_IMPACT_TOOL_NAME,
    displaySummary: "Analyze callers/callees and blast radius for a symbol or file",
    description:
      "Analyze impact of a symbol or file path: matched symbols, callers, callees, impacted files, and risk level. Prefer this over ad-hoc grep for navigation questions.",
    parameters: ContextImpactSchema,
    risk: "readonly",
    execute: async (_toolCallId, args) => {
      const blocked = viewToolBlockedResult(options);
      if (blocked) return jsonResult(blocked);
      recordViewCall(CONTEXT_IMPACT_TOOL_NAME);
      const params = asToolParamsRecord(args);
      const target = readStringParam(params, "target", { required: true })!;
      const depth =
        typeof params.depth === "number" && Number.isFinite(params.depth)
          ? params.depth
          : undefined;
      flushService(service);
      const result = await relationshipToolResult(options, service, target, {
        ...params,
        depth,
        includeTaskHint: false,
      });
      const files = result.relationships.sources.map((source) => source.subjectId);
      const symbols = files.flatMap((file) =>
        service.store.getSymbolsByFile(service.repoRoot, file),
      );
      const caller = (edge: (typeof result.relationships.edges)[number], outgoing: boolean) => {
        const symbol = symbols.find(
          (symbol) => symbol.id === (outgoing ? edge.targetSymbolId : edge.sourceSymbolId),
        );
        return {
          name: outgoing ? edge.targetSymbol : edge.sourceSymbol,
          filePath: outgoing ? edge.target.subjectId : edge.source.subjectId,
          kind: symbol?.kind || "unknown",
          startLine: symbol?.startLine || edge.line,
          endLine: symbol?.endLine || edge.line,
          depth: edge.depth,
          via: outgoing ? edge.sourceSymbol : edge.targetSymbol,
        };
      };
      const targetSpec = parseImpactTarget(target);
      const matched = symbols.filter(
        (symbol) =>
          symbol.kind !== "file" &&
          (targetSpec.qualified
            ? symbol.filePath === targetSpec.filePath && symbol.name === targetSpec.symbolName
            : symbol.name === target || symbol.filePath === targetSpec.normalized),
      );
      const calls = result.relationships.edges.filter((edge) => edge.kind === "calls");
      const chain = (outgoing: boolean) => {
        let frontier = new Set(matched.map((symbol) => symbol.id));
        const seen = new Set<string>(),
          found: ReturnType<typeof caller>[] = [];
        for (let level = 1; level <= result.relationships.maxDepth && frontier.size; level++) {
          const next = new Set<string>();
          for (const edge of calls) {
            if (!frontier.has(outgoing ? edge.sourceSymbolId : edge.targetSymbolId)) continue;
            const id = outgoing ? edge.targetSymbolId : edge.sourceSymbolId;
            if (seen.has(id)) continue;
            seen.add(id);
            next.add(id);
            found.push({ ...caller(edge, outgoing), depth: level });
          }
          frontier = next;
        }
        return found;
      };
      const callers = chain(false),
        callees = chain(true);
      return jsonResult({
        ...result,
        target,
        riskLevel: files.length > 12 ? "high" : files.length > 4 ? "medium" : "low",
        matchedSymbols: matched.map((symbol) => ({
          name: symbol.name,
          filePath: symbol.filePath,
          kind: symbol.kind,
          startLine: symbol.startLine,
          endLine: symbol.endLine,
        })),
        callers,
        callees,
        impactedFiles: files,
        // Radius evidence for C0-1' acceptance: callers with depth + via.
        evidence: callers.slice(0, 8).map((caller) => ({
          name: caller.name,
          filePath: caller.filePath,
          depth: caller.depth,
          via: caller.via,
        })),
      });
    },
  };
}

export function createContextUnderstandTool(
  options: DcsContextAgentToolOptions,
): AnyAgentTool | null {
  const service = requireViewFactService(options);
  if (!service) {
    return null;
  }
  return {
    label: "Context Understand",
    name: CONTEXT_UNDERSTAND_TOOL_NAME,
    displaySummary: "Build a ContextPack for a coding goal",
    description:
      "Build a structured ContextPack (answerable snippets, edit readiness) for a goal or question. Prefer this when exploring where a feature lives.",
    parameters: ContextUnderstandSchema,
    risk: "readonly",
    execute: async (_toolCallId, args) => {
      const blocked = viewToolBlockedResult(options);
      if (blocked) return jsonResult(blocked);
      recordViewCall(CONTEXT_UNDERSTAND_TOOL_NAME);
      const params = asToolParamsRecord(args);
      const query = readStringParam(params, "query", { required: true })!;
      if (params.intent === "relationship" || params.intent === "research") {
        flushService(service);
        return jsonResult(await relationshipToolResult(options, service, query, params));
      }
      const activeFromArgs = Array.isArray(params.activeFiles)
        ? params.activeFiles.filter((entry): entry is string => typeof entry === "string")
        : undefined;
      const activeFiles = activeFromArgs ?? options.activeFiles ?? [];
      const budgetChars =
        typeof params.budgetChars === "number" && Number.isFinite(params.budgetChars)
          ? params.budgetChars
          : (options.budgetChars ?? DEFAULT_PACK_BUDGET_CHARS);
      flushService(service);
      const pack = await buildContextPack(service.store, service.materializer, {
        query,
        activeFiles,
        budgetChars,
      });
      codingObservability.recordFactStoreHit(
        Boolean(pack.answerable || (pack.snippets?.length ?? 0) > 0),
      );
      return jsonResult({
        ok: true,
        answerable: pack.answerable,
        confidence: pack.confidence,
        editReadiness: pack.editReadiness,
        mode: pack.mode,
        projectId: pack.projectId,
        snippets: pack.snippets?.slice(0, 12) ?? [],
        brief: pack.brief,
        missingEvidence: pack.missingEvidence,
        nextQueries: pack.nextQueries,
      });
    },
  };
}

export function createContextReuseTool(options: DcsContextAgentToolOptions): AnyAgentTool | null {
  const service = requireViewFactService(options);
  if (!service) {
    return null;
  }
  return {
    label: "Context Reuse",
    name: CONTEXT_REUSE_TOOL_NAME,
    displaySummary: "Find existing helpers before writing new code",
    description:
      "Detect reuse candidates (existing symbols/helpers) for a capability query. Use before inventing a new utility.",
    parameters: ContextReuseSchema,
    risk: "readonly",
    execute: async (_toolCallId, args) => {
      const blocked = viewToolBlockedResult(options);
      if (blocked) return jsonResult(blocked);
      recordViewCall(CONTEXT_REUSE_TOOL_NAME);
      const params = asToolParamsRecord(args);
      const query = readStringParam(params, "query", { required: true })!;
      const limit =
        typeof params.limit === "number" && Number.isFinite(params.limit)
          ? params.limit
          : undefined;
      flushService(service);
      const repoRoot = service.repoRoot;
      const retrieval = retrieveHybrid(service.store, repoRoot, buildQueryContext(query), {
        limit: 24,
      });
      const hitFiles = [...new Set(retrieval.hits.map((hit) => hit.chunk.filePath))];
      const symbols = hitFiles.flatMap((filePath) =>
        service.store.getSymbolsByFile(repoRoot, filePath),
      );
      const chunks = hitFiles.flatMap((filePath) =>
        service.store.getChunksByFile(repoRoot, filePath),
      );
      const edges = [
        ...service.store.getEdgesByKind(repoRoot, "calls"),
        ...service.store.getEdgesByKind(repoRoot, "imports"),
        ...service.store.getEdgesByKind(repoRoot, "tested_by"),
      ];
      const owners = hitFiles.slice(0, 5).map((filePath) => ({
        filePath,
        score: 1,
        reasons: ["retrieval hit"],
        symbols: service.store
          .getSymbolsByFile(repoRoot, filePath)
          .filter((symbol) => symbol.kind !== "file"),
      }));
      const report = buildReuseCandidateReport({
        query,
        hits: retrieval.hits,
        owners,
        symbols,
        edges,
        chunks,
        ...(limit !== undefined ? { limit } : {}),
      });
      codingObservability.recordFactStoreHit(report.candidates.length > 0);
      return jsonResult({
        ok: true,
        query: report.query,
        decision: report.decision,
        confidence: report.confidence,
        duplicateRisk: report.duplicateRisk,
        candidates: report.candidates,
        reuseGuard: report.reuseGuard,
        missingEvidence: report.missingEvidence,
        nextQueries: report.nextQueries,
      });
    },
  };
}

export function createContextVerifyTool(options: DcsContextAgentToolOptions): AnyAgentTool | null {
  const service = requireViewFactService(options);
  if (!service) {
    return null;
  }
  return {
    label: "Context Verify",
    name: CONTEXT_VERIFY_TOOL_NAME,
    displaySummary: "Review a diff for related tests and blast radius",
    description:
      "Review changed files or a unified diff for related tests, impacted files, risk, and findings.",
    parameters: ContextVerifySchema,
    risk: "readonly",
    execute: async (_toolCallId, args) => {
      const blocked = viewToolBlockedResult(options);
      if (blocked) return jsonResult(blocked);
      recordViewCall(CONTEXT_VERIFY_TOOL_NAME);
      const params = asToolParamsRecord(args);
      const diff = typeof params.diff === "string" && params.diff.trim() ? params.diff : undefined;
      const changedFiles = Array.isArray(params.changedFiles)
        ? params.changedFiles.filter((entry): entry is string => typeof entry === "string")
        : undefined;
      if (!diff && (!changedFiles || changedFiles.length === 0)) {
        return jsonResult({
          ok: false,
          reason: "Provide diff or changedFiles.",
        });
      }
      flushService(service);
      const review = reviewDiff(service.store, service.repoRoot, {
        ...(diff ? { diff } : {}),
        ...(changedFiles ? { changedFiles } : {}),
      });
      codingObservability.recordFactStoreHit(review.changedFiles.length > 0);
      return jsonResult({
        ok: true,
        changedFiles: review.changedFiles,
        relatedTests: review.relatedTests,
        riskLevel: review.riskLevel,
        findings: review.findings,
        impactedFiles: review.impactedFiles,
      });
    },
  };
}

// ---------------------------------------------------------------------------
// context-folding-rlm (TF-0692): bounded ContextHandle expansion.
// Default off. With the flag off none of this is reachable: no tool is built and
// context_search output is byte-identical to the baseline.
// ---------------------------------------------------------------------------

function resolveContextFoldingEnabledForOptions(options: DcsContextAgentToolOptions): boolean {
  if (typeof options.contextFoldingEnabled === "boolean") return options.contextFoldingEnabled;
  return isContextFoldingEnabled(options.config);
}

/**
 * The requester is the executing session. The workspace identity follows the
 * same owner-resolved mapping context_write already uses (workspace root path);
 * it is never derived from a session key (identity-scope-boundary).
 */
function resolveContextFoldingRequester(
  options: DcsContextAgentToolOptions,
  sessionId: string,
): ContextRequesterIdentity {
  const workspaceId = (options.workspaceRoot?.trim() ||
    process.cwd()) as ContextRequesterIdentity["workspaceId"];
  const sessionKey = options.runSessionKey?.trim() || options.agentSessionKey?.trim();
  return {
    workspaceId,
    sessionId,
    ...(sessionKey ? { sessionKey: sessionKey as ContextRequesterIdentity["sessionKey"] } : {}),
    actor: "parent",
    depth: 0,
  };
}

function resolveBlockHandleMinter(
  options: DcsContextAgentToolOptions,
  sessionId: string,
): ((block: ContextBlock) => ContextHandle | null) | undefined {
  if (!resolveContextFoldingEnabledForOptions(options)) return undefined;
  const requester = resolveContextFoldingRequester(options, sessionId);
  return (block) =>
    handleForContextBlock(
      block,
      requester,
      options.contextFoldingNow ? { now: options.contextFoldingNow } : {},
    );
}

function resolveContextExpandDeps(
  options: DcsContextAgentToolOptions,
  sessionId: string,
): ContextExpandDeps {
  return {
    requester: resolveContextFoldingRequester(options, sessionId),
    ...(options.blockStore ? { blockStore: options.blockStore } : {}),
    ...(options.workspaceRoot?.trim() ? { workspaceRoot: options.workspaceRoot.trim() } : {}),
    ...(options.contextFoldingNow ? { now: options.contextFoldingNow } : {}),
  };
}

const ContextExpandSchema = Type.Object({
  handle: Type.Optional(
    Type.Record(Type.String(), Type.Unknown(), {
      description:
        "ContextHandle/v1 returned earlier by context_search or context_expand. Provide either handle or resource.",
    }),
  ),
  resource: Type.Optional(
    Type.Object(
      {
        owner: Type.String({ description: "workspace-file | block-store | context-archive" }),
        resource_id: Type.String({
          description: "Workspace-relative file path, block:<block_id>, or a context-archive uri.",
        }),
        checksum: Type.Optional(
          Type.String({ description: "Required for context-archive resources." }),
        ),
        start_line: Type.Optional(Type.Integer({ minimum: 1 })),
        end_line: Type.Optional(Type.Integer({ minimum: 1 })),
        offset: Type.Optional(Type.Integer({ minimum: 0 })),
        length: Type.Optional(Type.Integer({ minimum: 1 })),
        label: Type.Optional(Type.String()),
      },
      { description: "Mint a new scoped handle for an owner resource, then expand it." },
    ),
  ),
  mode: Type.String({ description: "excerpt | search | aggregate" }),
  max_chars: Type.Optional(
    Type.Integer({ minimum: 1, maximum: CONTEXT_FOLDING_LIMITS.expandMaxChars }),
  ),
  max_bytes: Type.Optional(
    Type.Integer({ minimum: 1, maximum: CONTEXT_FOLDING_LIMITS.expandMaxBytes }),
  ),
  query: Type.Optional(Type.String({ description: "Required for mode=search." })),
  start_line: Type.Optional(
    Type.Integer({
      minimum: 1,
      description: "Absolute line range inside the handle selector (excerpt only).",
    }),
  ),
  end_line: Type.Optional(Type.Integer({ minimum: 1 })),
  offset: Type.Optional(
    Type.Integer({
      minimum: 0,
      description: "Absolute char range inside the handle selector (excerpt only).",
    }),
  ),
  length: Type.Optional(Type.Integer({ minimum: 1 })),
});

function readSelectorParams(params: Record<string, unknown>): ContextSelector | undefined {
  const startLine = params.start_line;
  const endLine = params.end_line;
  if (typeof startLine === "number" && typeof endLine === "number") {
    return { kind: "lines", startLine, endLine };
  }
  if (typeof startLine === "number") {
    return { kind: "lines", startLine, endLine: startLine };
  }
  const offset = params.offset;
  const length = params.length;
  if (typeof offset === "number" && typeof length === "number") {
    return { kind: "chars", offset, length };
  }
  return undefined;
}

/**
 * context_expand: read a bounded excerpt, search or aggregate of a scoped
 * ContextHandle. Registered only when the context folding flag is on.
 */
export function createContextExpandTool(options: DcsContextAgentToolOptions): AnyAgentTool | null {
  const sessionId = resolveContextSessionId(options);
  if (!sessionId || !resolveContextFoldingEnabledForOptions(options)) {
    return null;
  }
  return {
    label: "Context Expand",
    name: CONTEXT_EXPAND_TOOL_NAME,
    displaySummary: "Read a bounded excerpt, search or aggregate of a scoped ContextHandle",
    description:
      "Expand a ContextHandle within its declared limits: mode=excerpt returns bounded text, mode=search returns matching lines with context, mode=aggregate returns size/line/match counts without content. Pass a handle from context_search/context_expand or a resource to mint one. The handle must belong to this session and workspace; stale, missing, ambiguous, expired or cross-scope references fail with a named diagnostic.",
    parameters: ContextExpandSchema,
    risk: "readonly",
    execute: async (_toolCallId, args) => {
      const params = asToolParamsRecord(args);
      const deps = resolveContextExpandDeps(options, sessionId);
      const modeRaw = readStringParam(params, "mode", { required: true });
      const mode = modeRaw === "search" || modeRaw === "aggregate" ? modeRaw : "excerpt";
      let handle: ContextHandle | undefined;
      let minted = false;
      const resourceRaw = params.resource;
      if (resourceRaw && typeof resourceRaw === "object" && !Array.isArray(resourceRaw)) {
        const resource = resourceRaw as Record<string, unknown>;
        const owner = readStringParam(resource, "owner", { required: true }) as ContextHandleOwner;
        const resourceId = readStringParam(resource, "resource_id", { required: true });
        const checksum = readStringParam(resource, "checksum");
        const label = readStringParam(resource, "label");
        const selector = readSelectorParams(resource);
        const mintedHandle = await mintContextHandle(
          { owner, resourceId, ...(selector ? { selector } : {}), ...(label ? { label } : {}) },
          deps,
          checksum ? { checksum } : {},
        );
        if (!mintedHandle.ok) {
          return jsonResult({
            ok: false,
            tool: CONTEXT_EXPAND_TOOL_NAME,
            diagnostics: [mintedHandle.diagnostic],
          });
        }
        handle = mintedHandle.handle;
        minted = true;
      } else if (params.handle && typeof params.handle === "object") {
        handle = params.handle as ContextHandle;
      }
      if (!handle) {
        return jsonResult({
          ok: false,
          tool: CONTEXT_EXPAND_TOOL_NAME,
          diagnostics: [{ code: "invalid_request", message: "Provide either handle or resource." }],
        });
      }
      const range = readSelectorParams(params);
      const query = readStringParam(params, "query");
      const maxChars = typeof params.max_chars === "number" ? params.max_chars : undefined;
      const maxBytes = typeof params.max_bytes === "number" ? params.max_bytes : undefined;
      const result = await expandContextHandle(
        {
          schemaVersion: CONTEXT_EXPAND_REQUEST_SCHEMA,
          handle,
          mode,
          ...(maxChars !== undefined ? { maxChars } : {}),
          ...(maxBytes !== undefined ? { maxBytes } : {}),
          ...(query ? { query } : {}),
          ...(range ? { range } : {}),
          requester: deps.requester,
        },
        deps,
      );
      codingObservability.recordFactToolCall(CONTEXT_EXPAND_TOOL_NAME);
      codingObservability.recordFactStoreHit(result.ok);
      return jsonResult({
        ...result,
        tool: CONTEXT_EXPAND_TOOL_NAME,
        handle,
        minted,
        event: contextExpandEvent(result, handle, deps.now ? deps.now() : new Date().toISOString()),
      });
    },
  };
}

/**
 * Serialize tool schemas for W0-4 / addendum 6 character-budget assertions.
 */
export function serializeContextToolSchemas(
  tools: AnyAgentTool[],
  mode: ContextToolSchemaMode = "full",
): string {
  return tools
    .map((tool) => {
      if (mode === "summary" && isContextAgentToolName(tool.name)) {
        return JSON.stringify({
          name: tool.name,
          description: contextToolOneLineSummary(tool.name, tool.description ?? ""),
        });
      }
      return JSON.stringify({ name: tool.name, parameters: tool.parameters });
    })
    .join("\n");
}

/**
 * Record schema occupancy for the seven context_* tools (or the active subset).
 * Returns { toolCount, schemaChars } for gate reports.
 */
export function recordContextToolSchemaBudget(tools: AnyAgentTool[]): {
  toolCount: number;
  schemaChars: number;
  fullSchemaChars: number;
  summarySchemaChars: number;
  registrySummaryChars: number;
  registryFullSchemaChars: number;
  registrySavingsChars: number;
  schemaMode: ContextToolSchemaMode;
} {
  const schemaMode = resolveContextToolSchemaMode();
  const fullSerialized = serializeContextToolSchemas(tools, "full");
  const summarySerialized = serializeContextToolSchemas(tools, "summary");
  const toolCount = tools.length;
  const fullSchemaChars = fullSerialized.length;
  const summarySchemaChars = summarySerialized.length;
  const schemaChars = schemaMode === "summary" ? summarySchemaChars : fullSchemaChars;
  codingObservability.recordSchemaOccupancy(toolCount, schemaChars);
  const registryEntries = mapToolsToToolRegistryEntries(tools, { schemaMode: "summary" });
  const registry = measureContextToolRegistryOccupancy(registryEntries);
  return {
    toolCount,
    schemaChars,
    fullSchemaChars,
    summarySchemaChars,
    registrySummaryChars: registry.summaryChars,
    registryFullSchemaChars: registry.fullSchemaChars,
    registrySavingsChars: registry.savingsChars,
    schemaMode,
  };
}

/** Build DCS context tools that have required deps; omit missing ones. */
export function createDcsContextAgentTools(options: DcsContextAgentToolOptions): AnyAgentTool[] {
  const tools = [
    createContextReadTool(options),
    createContextArchiveRecallTool(options),
    createContextSearchTool(options),
    createContextWriteTool(options),
    createContextUnderstandTool(options),
    createContextImpactTool(options),
    createContextReuseTool(options),
    createContextVerifyTool(options),
    createContextExpandTool(options),
    createContextFoldTool(options),
  ].filter((tool): tool is AnyAgentTool => tool !== null);
  if (
    (options.config as OpenClawConfig | undefined)?.runtime?.contextFamily?.workingView?.enabled ===
      true &&
    options.workingView
  )
    tools.push(createContextUpdateTool({ apply: options.workingView.update }));
  // Keep W0-4 counter warm whenever the shell builds a non-empty catalog.
  if (tools.length > 0) {
    recordContextToolSchemaBudget(tools);
  }
  return tools;
}
