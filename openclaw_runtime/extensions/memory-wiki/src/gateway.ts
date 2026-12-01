// Memory Wiki plugin module implements gateway behavior.
import { formatErrorMessage } from "openclaw/plugin-sdk/error-runtime";
import {
  normalizeSourceRefV2,
  resolveDefaultAgentId,
  resolveSessionAgentId,
} from "openclaw/plugin-sdk/memory-host-core";
import { readPositiveIntegerParam } from "openclaw/plugin-sdk/param-readers";
import type { OpenClawConfig, OpenClawPluginApi } from "../api.js";
import { applyMemoryWikiMutation, normalizeMemoryWikiMutationInput, readMemoryWikiLifecycleMetadata } from "./apply.js";
import { compileMemoryWikiVault, previewMemoryWikiCompile } from "./compile.js";
import {
  WIKI_SEARCH_BACKENDS,
  WIKI_SEARCH_CORPORA,
  type ResolvedMemoryWikiConfig,
} from "./config.js";
import { listMemoryWikiImportInsights } from "./import-insights.js";
import { listMemoryWikiImportRuns } from "./import-runs.js";
import { ingestMemoryWikiSource } from "./ingest.js";
import { lintMemoryWikiVault, previewMemoryWikiLint } from "./lint.js";
import { listMemoryWikiPalace } from "./memory-palace.js";
import {
  probeObsidianCli,
  runObsidianCommand,
  runObsidianDaily,
  runObsidianOpen,
  runObsidianSearch,
} from "./obsidian.js";
import { getMemoryWikiPage, searchMemoryWiki, WIKI_SEARCH_MODES } from "./query.js";
import { createMemoryWikiCatalog } from "./query.js";
import { syncMemoryWikiImportedSources } from "./source-sync.js";
import { buildMemoryWikiDoctorReport, resolveMemoryWikiStatus } from "./status.js";
import { initializeMemoryWikiVault } from "./vault.js";
import { createMemoryWikiReadContext, memoryWikiNamespaceId, type MemoryWikiReadIdentity } from "./owner-read.js";
import type { MemoryWikiProjectionService } from "./retrieval-index.js";
import type { MemoryWikiEmbeddingService } from "./retrieval-embeddings.js";
import type { MemoryWikiVectorService } from "./retrieval/vector-service.js";
import type { MemoryWikiRerankService } from "./retrieval-rerank.js";
import { retrieveMemoryWiki } from "./retrieval/plan-service.js";
import {
  createRetrievalSpend,
  RETRIEVAL_PROFILES,
  normalizeRetrievalPolicy,
  waitForRetrievalOperation,
  type RetrievalCapabilitySnapshotV1,
  type RetrievalSpendBudget,
} from "openclaw/plugin-sdk/knowledge-retrieval";
import type {
  KnowledgePolicyPromotionPayload,
  KnowledgePolicyRollbackPayload,
  KnowledgeRetrievalFeedbackPayload,
} from "openclaw/plugin-sdk/knowledge-retrieval";
import type { MemoryWikiObservabilityService } from "./retrieval/observability-service.js";

const READ_SCOPE = "operator.read" as const;
const WRITE_SCOPE = "operator.write" as const;
const ADMIN_SCOPE = "operator.admin" as const;
const LOCAL_FILE_INGEST_SCOPE = ADMIN_SCOPE;
type GatewayMethodContext = Parameters<
  Parameters<OpenClawPluginApi["registerGatewayMethod"]>[1]
>[0];
type GatewayRespond = GatewayMethodContext["respond"];

function readIdentity(
  request: Record<string, unknown>,
  client: GatewayMethodContext["client"],
): MemoryWikiReadIdentity {
  if (client?.connect?.client?.mode !== "backend")
    throw new Error("Knowledge read identity is backend-owned.");
  const value = request.readIdentity;
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Invalid knowledge read identity.");
  const facts = value as Record<string, unknown>;
  const providerRefs =
    Array.isArray(facts.egressProviderRefs) &&
    facts.egressProviderRefs.every((entry) => typeof entry === "string" && entry.trim())
      ? (facts.egressProviderRefs as string[])
      : [];
  return {
    agentSessionKey: readStringParam(facts, "agentSessionKey"),
    sessionId: readStringParam(facts, "sessionId"),
    workspaceId: readStringParam(facts, "workspaceId"),
    workspaceDir: readStringParam(facts, "workspaceDir"),
    egressProviderRefs: providerRefs,
  };
}

function readStringParam(params: Record<string, unknown>, key: string): string | undefined;
function readStringParam(
  params: Record<string, unknown>,
  key: string,
  options: { required: true },
): string;
function readStringParam(
  params: Record<string, unknown>,
  key: string,
  options?: { required?: boolean },
): string | undefined {
  const value = params[key];
  if (typeof value === "string" && value.trim()) {
    return value.trim();
  }
  if (options?.required) {
    throw new Error(`${key} is required.`);
  }
  return undefined;
}

function readEnumParam<T extends string>(
  params: Record<string, unknown>,
  key: string,
  allowed: readonly T[],
): T | undefined {
  const value = readStringParam(params, key);
  if (!value) {
    return undefined;
  }
  if ((allowed as readonly string[]).includes(value)) {
    return value as T;
  }
  throw new Error(`${key} must be one of: ${allowed.join(", ")}.`);
}

function respondError(respond: GatewayRespond, error: unknown) {
  const message = formatErrorMessage(error);
  respond(false, undefined, { code: "internal_error", message });
}

function resolveGatewayAgentId(
  requestParams: Record<string, unknown>,
  appConfig: OpenClawConfig | undefined,
  identity: MemoryWikiReadIdentity,
): string | undefined {
  if (appConfig && identity.agentSessionKey)
    return resolveSessionAgentId({ config: appConfig, sessionKey: identity.agentSessionKey });
  return (
    readStringParam(requestParams, "agentId") ??
    (appConfig ? resolveDefaultAgentId(appConfig) : undefined)
  );
}

async function syncImportedSourcesIfNeeded(
  config: ResolvedMemoryWikiConfig,
  appConfig?: OpenClawConfig,
) {
  await syncMemoryWikiImportedSources({ config, appConfig });
}

export function registerMemoryWikiGatewayMethods(params: {
  api: OpenClawPluginApi;
  config: ResolvedMemoryWikiConfig;
  appConfig?: OpenClawConfig;
  projection?: MemoryWikiProjectionService;
  embedding?: MemoryWikiEmbeddingService;
  vector?: MemoryWikiVectorService;
  rerank?: MemoryWikiRerankService;
  observability?: MemoryWikiObservabilityService;
}) {
  const { api, config, appConfig } = params;
  if (params.observability) {
    const diagnostics = params.observability;
    api.registerGatewayMethod(
      "wiki.observability.correlate",
      async ({ params: request, respond, client }) => {
        try {
          const identity = readIdentity(request, client);
          if (
            !identity ||
            !request.input ||
            typeof request.input !== "object" ||
            Array.isArray(request.input) ||
            JSON.stringify(request.input).length > 128000
          )
            throw new Error("Invalid backend retrieval correlation");
          await diagnostics.correlate(
            identity,
            request.input as Parameters<typeof diagnostics.correlate>[1],
          );
          respond(true, { success: true });
        } catch (error) {
          respondError(respond, error);
        }
      },
      { scope: WRITE_SCOPE },
    );
    for (const [name, access] of [
      ["status", READ_SCOPE],
      ["feedback", WRITE_SCOPE],
      ["promote", ADMIN_SCOPE],
      ["rollback", ADMIN_SCOPE],
    ] as const) {
      api.registerGatewayMethod(
        `wiki.observability.${name}`,
        async ({ params: request, respond, client }) => {
          try {
            const identity = readIdentity(request, client);
            if (!identity)
              throw new Error("Retrieval observability requires a backend-owned identity");
            if (
              name !== "status" &&
              (!request.input || typeof request.input !== "object" || Array.isArray(request.input))
            )
              throw new Error("Invalid retrieval observability request");
            if (name === "feedback")
              await diagnostics.feedback(
                identity,
                request.input as KnowledgeRetrievalFeedbackPayload,
              );
            // Backend/admin callers select evidence; the owner regrades it before publication.
            if (name === "promote")
              await diagnostics.promote(identity, request.input as KnowledgePolicyPromotionPayload);
            if (name === "rollback")
              await diagnostics.rollback(identity, request.input as KnowledgePolicyRollbackPayload);
            respond(true, await diagnostics.snapshot(identity));
          } catch (error) {
            respondError(respond, error);
          }
        },
        { scope: access },
      );
    }
  }
  api.registerGatewayMethod(
    "wiki.operations.config",
    async ({ params: request, respond, client }) => {
      try {
        const identity = readIdentity(request, client);
        if (!identity?.workspaceId || !identity.sessionId)
          throw new Error("Retrieval configuration requires a backend-owned workspace/session");
        respond(true, config.retrieval);
      } catch (error) {
        respondError(respond, error);
      }
    },
    { scope: READ_SCOPE },
  );
  api.registerGatewayMethod(
    "wiki.operations.status",
    async ({ params: request, respond, client }) => {
      try {
        const identity = readIdentity(request, client);
        if (!identity?.workspaceId || !identity.sessionId || !params.projection)
          throw new Error("Retrieval operations require an active backend-owned workspace/session");
        const componentReadFailures: NonNullable<RetrievalCapabilitySnapshotV1['componentReadFailures']> = [];
        const current = async <T>(component: 'embedding' | 'vector' | 'rerank', read: () => T | Promise<T>): Promise<T | undefined> => {
          try {
            return await read();
          } catch {
            componentReadFailures.push(component);
            return undefined;
          }
        };
        const [embedding, vector, rerank] = await Promise.all([
          current('embedding', () => params.embedding?.status(identity)),
          current('vector', () => params.vector?.status(identity)),
          current('rerank', () => params.rerank?.status(identity)),
        ]);
        const index = params.projection.status(identity);
        const reasons: string[] = [];
        if (index.status === "paused") reasons.push("index-paused");
        if (index.status === "unavailable" || index.status === "degraded")
          reasons.push("index-unavailable");
        if (index.storage.budgetExceeded) reasons.push("storage-budget");
        if (index.lagCount) reasons.push("index-lag");
        if (config.retrieval.profile !== "local") {
          if (embedding?.status !== "ready" || vector?.status !== "ready" || !embedding.spaceId
            || !vector.generation || vector.generation.spaceId !== embedding.spaceId)
            reasons.push("dense-unavailable");
          if (embedding?.status === "ready" && !embedding.spaceId) reasons.push("embedding-space-unavailable");
          if (vector?.status === "ready" && !vector.generation
            || vector?.reason === "vector_generation_unavailable") reasons.push("vector-generation-unavailable");
          if (embedding?.spaceId && vector?.generation && vector.generation.spaceId !== embedding.spaceId)
            reasons.push("embedding-space-mismatch");
          if (rerank?.status !== "ready") reasons.push("rerank-unavailable");
        }
        const snapshot: RetrievalCapabilitySnapshotV1 = {
          schema: "RetrievalCapabilitySnapshot/v1",
          owner: {
            namespaceId: memoryWikiNamespaceId(config),
            workspaceId: identity.workspaceId,
            sessionId: identity.sessionId,
            sessionKey: identity.agentSessionKey,
          },
          config: config.retrieval,
          index,
          embedding,
          vector,
          rerank,
          componentReadFailures,
          reasons,
          status: ["disabled", "stopped"].includes(index.status)
            ? "disabled"
            : reasons.length
              ? "degraded"
              : index.sources.some((source) => source.eligible && source.activeGeneration)
                ? "ready"
                : "enabled",
        };
        respond(true, snapshot);
      } catch (error) {
        respondError(respond, error);
      }
    },
    { scope: READ_SCOPE },
  );
  const retrievals = new Map<string, AbortController>();
  const cancelledRetrievals = new Map<string, number>();
  const retrievalKey = (identity: MemoryWikiReadIdentity, requestId: string) =>
    JSON.stringify([identity.workspaceId, identity.agentSessionKey, identity.sessionId, requestId]);
  const withResearchRetrieval = async <T>(
    identity: MemoryWikiReadIdentity,
    requestId: string | undefined,
    run: (signal?: AbortSignal) => Promise<T>,
  ): Promise<T> => {
    if (requestId === undefined) return run();
    if (!requestId || requestId.length > 128) throw new Error("Invalid Research retrieval request ID");
    const key = retrievalKey(identity, requestId);
    if ((cancelledRetrievals.get(key) ?? 0) > Date.now())
      throw new Error("Research retrieval cancelled before admission");
    if (retrievals.has(key) || retrievals.size >= 32)
      throw new Error("Research retrieval already active or at capacity");
    const controller = new AbortController();
    retrievals.set(key, controller);
    try {
      return await run(controller.signal);
    } finally {
      retrievals.delete(key);
    }
  };
  api.registerGatewayMethod(
    "wiki.retrieval.cancel",
    async ({ params: request, respond, client }) => {
      try {
        const identity = readIdentity(request, client),
          requestId = readStringParam(request, "requestId");
        if (!identity || !requestId || requestId.length > 128)
          throw new Error("Invalid Research cancellation owner");
        const key = retrievalKey(identity, requestId),
          now = Date.now();
        for (const [id, expiry] of cancelledRetrievals)
          if (expiry <= now) cancelledRetrievals.delete(id);
        if (!cancelledRetrievals.has(key) && cancelledRetrievals.size >= 128)
          throw new Error("Research cancellation capacity reached");
        cancelledRetrievals.set(key, now + 300000);
        retrievals.get(key)?.abort(new Error("Research retrieval cancelled"));
        respond(true, { cancelled: true });
      } catch (error) {
        respondError(respond, error);
      }
    },
    { scope: READ_SCOPE },
  );
  for (const evaluation of [false, true])
    api.registerGatewayMethod(
      evaluation ? "wiki.retrieval.evaluate" : "wiki.retrieve",
      async ({ params: request, respond, client }) => {
        try {
          const identity = readIdentity(request, client);
          if (!identity) throw new Error("Retrieval requires a backend-owned identity");
          if (typeof request.query !== "string")
            throw new Error("Retrieval query must be a string");
          for (const key of ["profile", "mode"] as const) {
            if (request[key] !== undefined && (typeof request[key] !== "string" || !request[key]))
              throw new Error(`Invalid retrieval ${key}`);
          }
          const refs = Array.isArray(request.sourceRefs)
            ? request.sourceRefs.map(normalizeSourceRefV2)
            : [];
          if (
            request.sourceRefs !== undefined &&
            (!Array.isArray(request.sourceRefs) || refs.some((ref) => !ref))
          )
            throw new Error("Invalid retrieval source pins");
          if (
            request.deadlineAtMs !== undefined &&
            (typeof request.deadlineAtMs !== "number" || !Number.isFinite(request.deadlineAtMs))
          )
            throw new Error("Invalid retrieval deadline");
          if (request.allowRemote !== undefined && typeof request.allowRemote !== "boolean")
            throw new Error("Invalid retrieval egress restriction");
          if (
            request.researchBudget !== undefined &&
            (!request.researchBudget ||
              typeof request.researchBudget !== "object" ||
              Array.isArray(request.researchBudget) ||
              Object.keys(request.researchBudget).some(
                (key) => !["requestId", "maxTokens", "maxCostUsd"].includes(key),
              ))
          )
            throw new Error("Invalid Research retrieval budget");
          const profile = readEnumParam(request, "profile", [
            "local",
            "quality",
            "research",
          ] as const);
          const mode = readEnumParam(request, "mode", [
            "off",
            "manual",
            "suggest",
            "auto-read",
          ] as const);
          if (!evaluation && request.policy !== undefined)
            throw new Error("Online retrieval uses the active owner policy");
          if (evaluation && mode !== undefined && mode !== "manual")
            throw new Error("Policy evaluation requires manual retrieval");
          const evaluationPolicy = evaluation
            ? normalizeRetrievalPolicy(request.policy)
            : undefined;
          const researchBudget = request.researchBudget as RetrievalSpendBudget | undefined;
          if (
            researchBudget &&
            (evaluation ||
              profile !== "research" ||
              typeof researchBudget.requestId !== "string" ||
              researchBudget.requestId !== readStringParam(request, "requestId"))
          )
            throw new Error("Research budget must match its retrieval request");
          respond(
            true,
            await withResearchRetrieval(identity, researchBudget?.requestId, (signal) =>
              retrieveMemoryWiki({
                config,
                appConfig,
                identity,
                query: readStringParam(request, "query") ?? "",
                profile,
                mode: evaluation ? "manual" : mode,
                evaluationPolicy,
                explicitRefs: refs.filter((ref) => ref !== undefined),
                deadlineAtMs: request.deadlineAtMs as number | undefined,
                allowRemote: request.allowRemote as boolean | undefined,
                researchBudget,
                signal,
                requestId: readStringParam(request, "requestId"),
                projection: params.projection,
                embedding: params.embedding,
                vector: params.vector,
                rerank: params.rerank,
                observability: params.observability,
              }),
            ),
          );
        } catch (error) {
          respondError(respond, error);
        }
      },
      { scope: evaluation ? ADMIN_SCOPE : READ_SCOPE },
    );
  if (params.vector) {
    const vector = params.vector;
    for (const operation of [
      "start",
      "stop",
      "status",
      "idle",
      "rebuild",
      "optimize",
      "search",
    ] as const) {
      api.registerGatewayMethod(
        `wiki.vector.${operation}`,
        async ({ params: request, respond, client }) => {
          try {
            const identity = readIdentity(request, client);
            if (!identity) throw new Error("Vector operations require a backend-owned identity");
            let result: unknown;
            if (operation === "start") {
              const backend = readEnumParam(request, "backend", [
                "sqlite-flat",
                "lancedb-ann",
              ] as const);
              if (!backend) throw new Error("Vector backend is required");
              await vector.enable(identity, backend);
              result = await vector.status(identity);
            } else if (operation === "search") {
              result = await vector.search(
                identity,
                readStringParam(request, "query", { required: true }),
                readPositiveIntegerParam(request, "limit"),
              );
            } else if (operation === "status") result = await vector.status(identity);
            else {
              if (operation === "stop") await vector.disable(identity);
              else await vector[operation](identity);
              result = await vector.status(identity);
            }
            respond(true, result);
          } catch (error) {
            respondError(respond, error);
          }
        },
        { scope: ["status", "search"].includes(operation) ? READ_SCOPE : WRITE_SCOPE },
      );
    }
  }
  if (params.rerank) {
    const rerank = params.rerank;
    for (const operation of ["status", "configure", "retry", "cancel", "disable"] as const) {
      api.registerGatewayMethod(
        `wiki.rerank.${operation}`,
        async ({ params: request, respond, client }) => {
          try {
            const identity = readIdentity(request, client);
            if (!identity)
              throw new Error("Rerank operations require a backend-owned read identity");
            let result: unknown;
            if (operation === "configure") {
              result = await rerank.configure(
                {
                  mode: readEnumParam(request, "mode", ["local", "remote"] as const) ?? "remote",
                  providerRef: readStringParam(request, "providerRef"),
                  model: readStringParam(request, "model"),
                  endpoint: readStringParam(request, "endpoint"),
                },
                identity,
              );
            } else if (operation === "status") result = rerank.status(identity);
            else result = await rerank[operation](identity);
            respond(true, result);
          } catch (error) {
            respondError(respond, error);
          }
        },
        { scope: operation === "status" ? READ_SCOPE : WRITE_SCOPE },
      );
    }
  }

  if (params.embedding) {
    const embedding = params.embedding;
    for (const operation of [
      "status",
      "configure",
      "retry",
      "cancel",
      "disable",
      "embed",
    ] as const) {
      api.registerGatewayMethod(
        `wiki.embedding.${operation}`,
        async ({ params: request, respond, client }) => {
          try {
            const identity = readIdentity(request, client);
            if (!identity)
              throw new Error("Embedding operations require a backend-owned read identity");
            let result: unknown;
            if (operation === "configure") {
              const mode = readEnumParam(request, "mode", ["local", "remote"] as const);
              if (!mode) throw new Error("Embedding mode is required");
              result = await embedding.configure(
                {
                  mode,
                  providerRef: readStringParam(request, "providerRef"),
                  model: readStringParam(request, "model"),
                },
                identity,
              );
            } else if (operation === "embed") {
              if (
                request.deadlineAt !== undefined &&
                (typeof request.deadlineAt !== "number" || !Number.isFinite(request.deadlineAt))
              ) {
                throw new Error("Invalid embedding deadline");
              }
              const deadlineAt =
                typeof request.deadlineAt === "number" ? request.deadlineAt : undefined;
              const kind = readEnumParam(request, "kind", ["query", "document"] as const);
              if (kind === "query") {
                result = await embedding.embed(identity, {
                  kind,
                  text: readStringParam(request, "text", { required: true }),
                  expectedSpaceId: readStringParam(request, "expectedSpaceId"),
                  deadlineAt,
                });
              } else if (kind === "document" && Array.isArray(request.sources)) {
                const sources = request.sources.map(normalizeSourceRefV2);
                if (sources.some((source) => !source))
                  throw new Error("Invalid embedding source pins");
                result = await embedding.embed(identity, {
                  kind,
                  sources: sources.filter((source) => source !== undefined),
                  expectedSpaceId: readStringParam(request, "expectedSpaceId"),
                  deadlineAt,
                });
              } else throw new Error("Embedding inputs are required");
            } else {
              result = await embedding[operation](identity);
            }
            respond(true, result);
          } catch (error) {
            respondError(respond, error);
          }
        },
        { scope: operation === "status" ? READ_SCOPE : WRITE_SCOPE },
      );
    }
  }

  if (params.projection) {
    const projection = params.projection;
    const operations = [
      "start",
      "stop",
      "pause",
      "resume",
      "status",
      "reconcile",
      "rebuild",
      "idle",
      "search",
    ] as const;
    for (const operation of operations) {
      api.registerGatewayMethod(
        `wiki.index.${operation}`,
        async ({ params: request, respond, client }) => {
          try {
            const identity = readIdentity(request, client);
            if (!identity)
              throw new Error("Projection operations require a backend-owned read identity");
            const result =
              operation === "start"
                ? await projection.enable(identity)
                : operation === "stop"
                  ? await projection.disable(identity)
                  : operation === "status"
                    ? projection.status(identity)
                    : operation === "pause"
                      ? await projection.pause(identity)
                      : operation === "resume"
                        ? await projection.resume(identity)
                        : operation === "reconcile" || operation === "rebuild"
                          ? await projection.reconcile(identity, operation === "rebuild")
                          : operation === "idle"
                            ? await projection.idle(identity)
                            : await projection.search(
                                identity,
                                readStringParam(request, "query", { required: true }),
                                readPositiveIntegerParam(request, "limit"),
                              );
            respond(true, operation === "stop" ? projection.status(identity) : result);
          } catch (error) {
            respondError(respond, error);
          }
        },
        { scope: ["status", "search"].includes(operation) ? READ_SCOPE : WRITE_SCOPE },
      );
    }
  }

  api.registerGatewayMethod(
    "wiki.status",
    async ({ respond }) => {
      try {
        await syncImportedSourcesIfNeeded(config, appConfig);
        respond(
          true,
          await resolveMemoryWikiStatus(config, {
            appConfig,
          }),
        );
      } catch (error) {
        respondError(respond, error);
      }
    },
    { scope: READ_SCOPE },
  );

  api.registerGatewayMethod(
    "wiki.importRuns",
    async ({ params: requestParams, respond }) => {
      try {
        const limit = readPositiveIntegerParam(requestParams, "limit");
        respond(true, await listMemoryWikiImportRuns(config, limit !== undefined ? { limit } : {}));
      } catch (error) {
        respondError(respond, error);
      }
    },
    { scope: READ_SCOPE },
  );

  api.registerGatewayMethod(
    "wiki.importInsights",
    async ({ respond }) => {
      try {
        await syncImportedSourcesIfNeeded(config, appConfig);
        respond(true, await listMemoryWikiImportInsights(config));
      } catch (error) {
        respondError(respond, error);
      }
    },
    { scope: READ_SCOPE },
  );

  api.registerGatewayMethod(
    "wiki.palace",
    async ({ respond }) => {
      try {
        await syncImportedSourcesIfNeeded(config, appConfig);
        respond(true, await listMemoryWikiPalace(config));
      } catch (error) {
        respondError(respond, error);
      }
    },
    { scope: READ_SCOPE },
  );

  api.registerGatewayMethod(
    "wiki.init",
    async ({ respond }) => {
      try {
        respond(true, await initializeMemoryWikiVault(config));
      } catch (error) {
        respondError(respond, error);
      }
    },
    { scope: WRITE_SCOPE },
  );

  api.registerGatewayMethod(
    "wiki.doctor",
    async ({ respond }) => {
      try {
        await syncImportedSourcesIfNeeded(config, appConfig);
        const status = await resolveMemoryWikiStatus(config, {
          appConfig,
        });
        respond(true, buildMemoryWikiDoctorReport(status));
      } catch (error) {
        respondError(respond, error);
      }
    },
    { scope: READ_SCOPE },
  );

  api.registerGatewayMethod(
    "wiki.audit.compile",
    async ({ params: request, respond, client }) => {
      try {
        const identity = readIdentity(request, client);
        if (!identity?.workspaceId || !identity.sessionId)
          throw new Error("Knowledge audit requires an active backend-owned workspace/session");
        respond(true, await previewMemoryWikiCompile(config));
      } catch (error) {
        respondError(respond, error);
      }
    },
    { scope: READ_SCOPE },
  );

  api.registerGatewayMethod(
    "wiki.audit.lint",
    async ({ params: request, respond, client }) => {
      try {
        const identity = readIdentity(request, client);
        if (!identity?.workspaceId || !identity.sessionId)
          throw new Error("Knowledge audit requires an active backend-owned workspace/session");
        respond(true, await previewMemoryWikiLint(config));
      } catch (error) {
        respondError(respond, error);
      }
    },
    { scope: READ_SCOPE },
  );

  api.registerGatewayMethod(
    "wiki.compile",
    async ({ respond }) => {
      try {
        await syncImportedSourcesIfNeeded(config, appConfig);
        respond(true, await compileMemoryWikiVault(config));
      } catch (error) {
        respondError(respond, error);
      }
    },
    { scope: WRITE_SCOPE },
  );

  api.registerGatewayMethod(
    "wiki.ingest",
    async ({ params: requestParams, respond }) => {
      try {
        const inputPath = readStringParam(requestParams, "inputPath", { required: true });
        const title = readStringParam(requestParams, "title");
        respond(
          true,
          await ingestMemoryWikiSource({
            config,
            inputPath,
            ...(title ? { title } : {}),
          }),
        );
      } catch (error) {
        respondError(respond, error);
      }
    },
    { scope: LOCAL_FILE_INGEST_SCOPE },
  );

  api.registerGatewayMethod(
    "wiki.lint",
    async ({ respond }) => {
      try {
        await syncImportedSourcesIfNeeded(config, appConfig);
        respond(true, await lintMemoryWikiVault(config));
      } catch (error) {
        respondError(respond, error);
      }
    },
    { scope: WRITE_SCOPE },
  );

  api.registerGatewayMethod(
    "wiki.bridge.import",
    async ({ respond }) => {
      try {
        respond(
          true,
          await syncMemoryWikiImportedSources({
            config: { ...config, vaultMode: "bridge" },
            appConfig,
          }),
        );
      } catch (error) {
        respondError(respond, error);
      }
    },
    { scope: WRITE_SCOPE },
  );

  api.registerGatewayMethod(
    "wiki.unsafeLocal.import",
    async ({ respond }) => {
      try {
        respond(
          true,
          await syncMemoryWikiImportedSources({
            config: { ...config, vaultMode: "unsafe-local" },
            appConfig,
          }),
        );
      } catch (error) {
        respondError(respond, error);
      }
    },
    { scope: WRITE_SCOPE },
  );

  api.registerGatewayMethod(
    "wiki.search",
    async ({ params: requestParams, respond, client }) => {
      try {
        const identity = readIdentity(requestParams, client);
        const query = readStringParam(requestParams, "query", { required: true });
        const maxResults = readPositiveIntegerParam(requestParams, "maxResults");
        const searchBackend = readEnumParam(requestParams, "backend", WIKI_SEARCH_BACKENDS);
        const searchCorpus = readEnumParam(requestParams, "corpus", WIKI_SEARCH_CORPORA);
        const mode = readEnumParam(requestParams, "mode", WIKI_SEARCH_MODES);
        const agentId = resolveGatewayAgentId(requestParams, appConfig, identity);
        const requestId = readStringParam(requestParams, "requestId");
        const researchBudgetValue = requestParams.researchBudget;
        const deadline = requestParams.deadlineAtMs;
        let timeout: AbortSignal | undefined;
        if (requestParams.requestId !== undefined || deadline !== undefined) {
          if (!requestId || typeof deadline !== "number" || !Number.isSafeInteger(deadline))
            throw new Error("Invalid Research search request ID or deadline");
          const remaining = deadline - Date.now();
          if (remaining <= 0) throw new Error("Research search deadline exceeded");
          timeout = AbortSignal.timeout(Math.min(remaining, RETRIEVAL_PROFILES.research.deadlineMs));
        }
        respond(
          true,
          await withResearchRetrieval(identity, requestId, async (cancel) => {
            const signal = cancel && timeout ? AbortSignal.any([cancel, timeout]) : undefined;
            signal?.throwIfAborted();
            if (requestId && !researchBudgetValue)
              throw new Error("Research search requires a spend budget");
            if (researchBudgetValue !== undefined && (!researchBudgetValue || typeof researchBudgetValue !== "object"
              || Array.isArray(researchBudgetValue)
              || Object.keys(researchBudgetValue).some(key => !["requestId", "maxTokens", "maxCostUsd"].includes(key))))
              throw new Error("Invalid Research retrieval budget");
            const researchBudget = researchBudgetValue as RetrievalSpendBudget | undefined;
            if (researchBudget && (researchBudget.requestId !== requestId
              || (searchCorpus !== "memory" && searchCorpus !== "all")
              || !identity.workspaceId || !identity.agentSessionKey || !identity.sessionId
              || !Number.isSafeInteger(researchBudget.maxTokens) || researchBudget.maxTokens < 1 || researchBudget.maxTokens > 4000
              || !Number.isFinite(researchBudget.maxCostUsd) || researchBudget.maxCostUsd <= 0 || researchBudget.maxCostUsd > 0.0125))
              throw new Error("Research retrieval budget must match a memory search");
            const initialContext = researchBudget
              ? createMemoryWikiReadContext({ config, appConfig, identity })
              : undefined;
            const contextKey = (value: NonNullable<typeof initialContext>) => JSON.stringify([
              value.principalId, value.sessionId, value.sessionKey, value.workspaceId,
              value.workspaceRootDigest, value.policyDigest,
            ]);
            const spend = researchBudget
              ? createRetrievalSpend({
                  budget: researchBudget,
                  config: appConfig ?? {},
                  workspaceId: identity.workspaceId ?? "",
                  sessionKey: identity.agentSessionKey ?? "",
                  sessionGeneration: identity.sessionId ?? "",
                  assertScope: () => {
                    if (contextKey(createMemoryWikiReadContext({ config, appConfig, identity })) !== contextKey(initialContext!))
                      throw new Error("Research search owner changed");
                  },
                })
              : undefined;
            const synced = syncImportedSourcesIfNeeded(config, appConfig);
            await (signal ? waitForRetrievalOperation(synced, signal) : synced);
            const results = searchMemoryWiki({
              config,
              appConfig,
              ...(agentId ? { agentId } : {}),
              agentSessionKey: identity.agentSessionKey,
              query,
              maxResults,
              searchBackend,
              searchCorpus,
              mode,
              readIdentity: identity,
              researchBudget,
              signal,
            });
            const rows = signal ? await waitForRetrievalOperation(results, signal) : await results;
            return spend
              ? {
                  status: "complete",
                  results: rows,
                  fallbackReasons: ["shared-memory-keyword-only"],
                  remoteSpend: await spend.snapshot(),
                }
              : rows;
          }),
        );
      } catch (error) {
        respondError(respond, error);
      }
    },
    { scope: READ_SCOPE },
  );

  api.registerGatewayMethod(
    "wiki.apply",
    async ({ params: requestParams, respond }) => {
      try {
        await syncImportedSourcesIfNeeded(config, appConfig);
        respond(
          true,
          await applyMemoryWikiMutation({
            config,
            mutation: normalizeMemoryWikiMutationInput(requestParams),
          }),
        );
      } catch (error) {
        respondError(respond, error);
      }
    },
    { scope: WRITE_SCOPE },
  );

  const wikiLifecycleMethods = [
    ["wiki.update", "update"],
    ["wiki.merge", "merge"],
    ["wiki.archive", "archive"],
    ["wiki.revoke", "revoke"],
    ["wiki.delete", "delete"],
    ["wiki.restore", "restore"],
  ] as const;
  api.registerGatewayMethod(
    "wiki.lifecycleMetadata",
    async ({ params: requestParams, respond }) => {
      try {
        const lookup = readStringParam(requestParams, "lookup", { required: true });
        respond(true, await readMemoryWikiLifecycleMetadata(config, lookup));
      } catch (error) { respondError(respond, error); }
    },
    { scope: WRITE_SCOPE },
  );
  for (const [method, op] of wikiLifecycleMethods) {
    api.registerGatewayMethod(
      method,
      async ({ params: requestParams, respond }) => {
        try {
          await syncImportedSourcesIfNeeded(config, appConfig);
          respond(
            true,
            await applyMemoryWikiMutation({
              config,
              mutation: normalizeMemoryWikiMutationInput({
                ...requestParams,
                op,
              }),
            }),
          );
        } catch (error) {
          respondError(respond, error);
        }
      },
      { scope: WRITE_SCOPE },
    );
  }

    const catalog = createMemoryWikiCatalog(config, appConfig);
  api.registerGatewayMethod(
    "wiki.catalog",
    async ({ params: requestParams, respond, client }) => {
      try {
        const identity = readIdentity(requestParams, client);
        respond(true, await catalog.list({
          cursor: readStringParam(requestParams, "cursor"),
          pageSize: readPositiveIntegerParam(requestParams, "pageSize"),
          scanBudget: readPositiveIntegerParam(requestParams, "scanBudget"),
        }, identity));
      } catch (error) {
        respondError(respond, error);
      }
    },
    { scope: READ_SCOPE },
  );
api.registerGatewayMethod(
    "wiki.get",
    async ({ params: requestParams, respond, client }) => {
      try {
        const lookup = readStringParam(requestParams, "lookup", { required: true });
        const fromLine = readPositiveIntegerParam(requestParams, "fromLine");
        const lineCount = readPositiveIntegerParam(requestParams, "lineCount");
        const searchBackend = readEnumParam(requestParams, "backend", WIKI_SEARCH_BACKENDS);
        const searchCorpus = readEnumParam(requestParams, "corpus", WIKI_SEARCH_CORPORA);
        const sourceRef = normalizeSourceRefV2(requestParams.sourceRef);
        if (requestParams.sourceRef !== undefined && !sourceRef)
          throw new Error("Invalid SourceRef/v2 pin.");
        const identity = readIdentity(requestParams, client);
        const agentId = resolveGatewayAgentId(requestParams, appConfig, identity);
        // A pinned read preserves the owner bytes sealed by retrieval and indexing.
        if (!sourceRef) await syncImportedSourcesIfNeeded(config, appConfig);
        respond(
          true,
          await getMemoryWikiPage({
            config,
            appConfig,
            ...(agentId ? { agentId } : {}),
            agentSessionKey: identity.agentSessionKey,
            lookup,
            fromLine,
            lineCount,
            searchBackend,
            searchCorpus,
            sourceRef,
            readIdentity: identity,
          }),
        );
      } catch (error) {
        respondError(respond, error);
      }
    },
    { scope: READ_SCOPE },
  );

  api.registerGatewayMethod(
    "wiki.obsidian.status",
    async ({ respond }) => {
      try {
        respond(true, await probeObsidianCli());
      } catch (error) {
        respondError(respond, error);
      }
    },
    { scope: READ_SCOPE },
  );

  api.registerGatewayMethod(
    "wiki.obsidian.search",
    async ({ params: requestParams, respond }) => {
      try {
        const query = readStringParam(requestParams, "query", { required: true });
        respond(true, await runObsidianSearch({ config, query }));
      } catch (error) {
        respondError(respond, error);
      }
    },
    { scope: WRITE_SCOPE },
  );

  api.registerGatewayMethod(
    "wiki.obsidian.open",
    async ({ params: requestParams, respond }) => {
      try {
        const vaultPath = readStringParam(requestParams, "path", { required: true });
        respond(true, await runObsidianOpen({ config, vaultPath }));
      } catch (error) {
        respondError(respond, error);
      }
    },
    { scope: WRITE_SCOPE },
  );

  api.registerGatewayMethod(
    "wiki.obsidian.command",
    async ({ params: requestParams, respond }) => {
      try {
        const id = readStringParam(requestParams, "id", { required: true });
        respond(true, await runObsidianCommand({ config, id }));
      } catch (error) {
        respondError(respond, error);
      }
    },
    { scope: WRITE_SCOPE },
  );

  api.registerGatewayMethod(
    "wiki.obsidian.daily",
    async ({ respond }) => {
      try {
        respond(true, await runObsidianDaily({ config }));
      } catch (error) {
        respondError(respond, error);
      }
    },
    { scope: WRITE_SCOPE },
  );
}
