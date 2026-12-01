import { afterEach, expect, it, vi } from "vitest";
import {
  createOwnerReadSnapshot,
  deriveReadAdmissionContext,
  digestOwnerReadContent,
} from "openclaw/plugin-sdk/memory-host-core";
import { resolveMemoryWikiConfig } from "./config.js";
import { searchMemoryWiki } from "./query.js";

const { ownerRead, search } = vi.hoisted(() => ({ ownerRead: vi.fn(), search: vi.fn() }));
vi.mock("openclaw/plugin-sdk/memory-host-search", () => ({
  getActiveMemorySearchManager: async () => ({ manager: { search }, isCurrent: () => true }),
}));
vi.mock("openclaw/plugin-sdk/knowledge-retrieval", async (original) => ({
  ...(await original<typeof import("openclaw/plugin-sdk/knowledge-retrieval")>()),
  readNativeMemorySource: ownerRead,
}));
vi.mock("./vault.js", async (original) => ({
  ...(await original<typeof import("./vault.js")>()),
  initializeMemoryWikiVault: async () => undefined,
}));
afterEach(() => vi.clearAllMocks());

it("rejects provider hits outside the declared memory or sessions source contract", async () => {
  search.mockResolvedValue([
    {
      path: "memory/unknown.md",
      startLine: 1,
      endLine: 1,
      score: 0.9,
      snippet: "UNPINNED_PROVIDER_BODY",
      source: "qmd-collection",
    },
  ]);
  const result = await searchMemoryWiki({
    config: resolveMemoryWikiConfig({
      vaultMode: "isolated",
      vault: { path: "D:/tmp" },
      search: { backend: "shared", corpus: "memory" },
    }),
    appConfig: { session: { store: "D:/tmp/project-rag-unused-query-session.json" } },
    query: "unknown provider body",
    searchBackend: "shared",
    searchCorpus: "memory",
  });
  expect(result).toEqual([]);
  expect(ownerRead).not.toHaveBeenCalled();
});

it("keeps a late native search hit and its raw-source coordinates instead of the file prefix", async () => {
  const head = Array.from({ length: 220 }, (_, i) => `noise ${i} ${"x".repeat(30)}\r\n`).join("");
  const quote = "RAG13_LATE_QUERY 中文😀\r\n",
    raw = head + quote + "after\r\n";
  const hitLine = 1 + (head.match(/\n/g)?.length ?? 0);
  const context = deriveReadAdmissionContext({
    principalId: "operator",
    agentId: "main",
    sessionId: "query-test",
    workspaceId: "query-test",
    workspaceRootDigest: digestOwnerReadContent("query-test"),
    ownerNamespaces: ["native-memory:query-test"],
    policyDigest: digestOwnerReadContent("query-policy"),
    egressProviderRefs: [],
    expiresAt: new Date(Date.now() + 30_000).toISOString(),
  });
  const snapshot = createOwnerReadSnapshot({
    raw,
    startChar: 0,
    endChar: raw.length,
    context,
    title: "memory/long.md",
    source: {
      domain: "native-memory",
      authorityId: "native-memory",
      namespaceId: "native-memory:query-test",
      subjectId: "memory/long.md",
      revision: digestOwnerReadContent(raw),
    },
    policy: {
      status: "active",
      trust: "confirmed",
      sensitivity: "workspace",
      acl: { read: ["operator"] },
      retention: { policy: "source-coupled" },
    },
  });
  ownerRead.mockResolvedValue({ status: "admitted", snapshot });
  search.mockResolvedValue([
    {
      path: "memory/long.md",
      startLine: hitLine,
      endLine: hitLine,
      score: 0.9,
      snippet: "old index preview",
      source: "memory",
    },
  ]);
  const { signal } = new AbortController();
  const sessionKey = "agent:other-agent:rag13";
  const result = await searchMemoryWiki({
    config: resolveMemoryWikiConfig({
      vaultMode: "isolated",
      vault: { path: "D:/tmp" },
      search: { backend: "shared", corpus: "memory" },
    }),
    appConfig: {
      agents: { list: [{ id: "main" }, { id: "other-agent" }] },
      session: { store: "D:/tmp/project-rag-unused-query-session.json" },
    },
    agentId: "main",
    agentSessionKey: "agent:main:rag13",
    readIdentity: { agentSessionKey: sessionKey },
    query: "RAG13_LATE_QUERY",
    searchBackend: "shared",
    searchCorpus: "memory",
    signal,
  });
  expect(result).toHaveLength(1);
  expect(search).toHaveBeenCalledWith("RAG13_LATE_QUERY", { maxResults: 10, sessionKey, signal });
  expect(ownerRead).toHaveBeenCalledWith(expect.objectContaining({ agentId: "other-agent", signal }));
  expect(result[0].snippet).toBe(quote);
  expect(result[0]).toMatchObject({ startLine: hitLine, endLine: hitLine });
  expect(result[0].sourceRef).toMatchObject({
    sourceDigest: digestOwnerReadContent(raw),
    locator: {
      coordinateSpace: "raw-source-utf8-v1",
      startByte: Buffer.byteLength(head, "utf8"),
      endByteExclusive: Buffer.byteLength(head + quote, "utf8"),
      startLine: hitLine,
      endLine: hitLine,
    },
  });
});

it("ends the search wait and skips owner reads when a memory provider returns after cancellation", async () => {
  let markStarted!: () => void;
  const started = new Promise<void>((resolve) => { markStarted = resolve; });
  let resolveSearch!: (hits: unknown[]) => void;
  const pending = new Promise<unknown[]>((resolve) => { resolveSearch = resolve; });
  search.mockImplementationOnce(() => {
    markStarted();
    return pending;
  });
  const controller = new AbortController();
  const result = searchMemoryWiki({
    config: resolveMemoryWikiConfig({
      vaultMode: "isolated",
      vault: { path: "D:/tmp" },
      search: { backend: "shared", corpus: "memory" },
    }),
    appConfig: { session: { store: "D:/tmp/project-rag-unused-query-session.json" } },
    query: "held memory search",
    signal: controller.signal,
  });
  await started;
  expect(search).toHaveBeenCalledWith("held memory search", {
    maxResults: 10,
    signal: controller.signal,
  });
  const reason = new Error("Search cancelled");
  const cancelled = expect(result).rejects.toBe(reason);
  controller.abort(reason);
  await cancelled;
  resolveSearch([{
    path: "memory/late.md",
    startLine: 1,
    endLine: 1,
    score: 0.9,
    snippet: "late result",
    source: "memory",
  }]);
  await new Promise<void>((resolve) => setImmediate(resolve));
  expect(ownerRead).not.toHaveBeenCalled();
});

it("uses keyword-only memory search for Research when remote usage cannot be charged", async () => {
  search.mockResolvedValue([]);
  await searchMemoryWiki({
    config: resolveMemoryWikiConfig({
      vaultMode: "isolated",
      vault: { path: "D:/tmp" },
      search: { backend: "shared", corpus: "memory" },
    }),
    appConfig: {
      agents: { list: [{ id: "main" }] },
      session: { store: "D:/tmp/project-rag-keyword-only-session.json" },
    },
    readIdentity: {
      sessionId: "research-generation",
      agentSessionKey: "agent:main:research",
      workspaceId: "research-workspace",
    },
    query: "bounded Research query",
    searchBackend: "shared",
    searchCorpus: "memory",
    researchBudget: { requestId: "research-keyword-only", maxTokens: 4000, maxCostUsd: 0.0125 },
  });

  expect(search).toHaveBeenCalledWith("bounded Research query", {
    maxResults: 10,
    signal: undefined,
    keywordOnly: true,
    qmdSearchModeOverride: "search",
    sessionKey: "agent:main:research",
  });
});
