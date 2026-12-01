// @vitest-environment node
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import type { EmbeddingProvider } from "./memory/embeddings.js";
import { MemoryIndexManager } from "./memory/manager.js";
import { createMemorySearchTool, testing } from "./tools.js";

const { createEmbeddingProvider, getMemorySearchManager } = vi.hoisted(() => ({
  createEmbeddingProvider: vi.fn(),
  getMemorySearchManager: vi.fn(),
}));
vi.mock("./memory/embeddings.js", async (original) => ({
  ...(await original<typeof import("./memory/embeddings.js")>()),
  createEmbeddingProvider,
}));
vi.mock("./tools.runtime.js", () => ({
  getMemorySearchManager,
  resolveMemoryBackendConfig: () => ({ backend: "builtin" }),
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

afterEach(() => {
  testing.resetMemorySearchToolCooldowns();
  vi.useRealTimers();
  vi.resetAllMocks();
});

it.each(["openai", "local"] as const)(
  "cancels the built-in %s query without switching providers",
  async (providerId) => {
    const workspace = await mkdtemp(join(tmpdir(), "memory-search-cancellation-"));
    let manager: MemoryIndexManager | null = null;
    const finish = deferred<number[]>();
    try {
      await writeFile(join(workspace, "MEMORY.md"), "The gateway configuration uses port 18789.");
      const embeddingStarted = deferred<AbortSignal>();
      const embedQuery = vi.fn<EmbeddingProvider["embedQuery"]>().mockResolvedValue([1, 0]);
      embedQuery.mockImplementationOnce(async (_text, options) => {
        if (!options?.signal) throw new Error("Embedding call did not receive a signal");
        embeddingStarted.resolve(options.signal);
        return finish.promise;
      });
      const provider: EmbeddingProvider = {
        id: providerId,
        model: "cancellation-fixture",
        embedQuery,
        embedBatch: async (texts) => texts.map(() => [1, 0]),
      };
      createEmbeddingProvider.mockResolvedValue({ provider, requestedProvider: providerId });
      manager = await MemoryIndexManager.get({
        cfg: {
          agents: {
            defaults: {
              workspace,
              memorySearch: {
                provider: providerId,
                fallback: providerId === "openai" ? "gemini" : "openai",
                store: { path: join(workspace, "memory.sqlite"), vector: { enabled: false } },
                sync: { watch: false, onSearch: false, onSessionStart: false },
              },
            },
          },
        },
        agentId: "main",
        purpose: "cli",
      });
      if (!manager) throw new Error("Fixture memory manager unavailable");
      await manager.sync({ reason: "fixture", force: true });

      const request = new AbortController();
      const search = manager.search("gateway port", { signal: request.signal });
      const transport = await Promise.race([
        embeddingStarted.promise,
        search.then(() => {
          throw new Error("Search settled before embedding");
        }),
      ]);
      const reason = new Error("429 cancellation fixture");
      const cancelled = expect(search).rejects.toBe(reason);
      request.abort(reason);
      await cancelled;
      expect(transport.aborted).toBe(providerId === "openai");
      expect(embedQuery).toHaveBeenCalledOnce();
      expect(createEmbeddingProvider).toHaveBeenCalledOnce();
      finish.resolve([1, 0]);
      expect(await manager.search("gateway port")).toEqual(
        expect.arrayContaining([expect.objectContaining({ path: "MEMORY.md" })]),
      );
      expect(embedQuery).toHaveBeenCalledTimes(2);
    } finally {
      finish.resolve([1, 0]);
      await manager?.close();
      await rm(workspace, { recursive: true, force: true });
    }
  },
);

it("uses the current FTS index for keyword-only Research without provider calls or sync", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "memory-search-keyword-only-"));
  let manager: MemoryIndexManager | null = null;
  const embedQuery = vi.fn<EmbeddingProvider["embedQuery"]>().mockResolvedValue([1, 0]);
  try {
    await writeFile(join(workspace, "MEMORY.md"), "The gateway configuration uses port 18789.");
    createEmbeddingProvider.mockResolvedValue({
      provider: {
        id: "openai",
        model: "keyword-only-fixture",
        embedQuery,
        embedBatch: async (texts: string[]) => texts.map(() => [1, 0]),
      },
      requestedProvider: "openai",
    });
    manager = await MemoryIndexManager.get({
      cfg: {
        agents: {
          defaults: {
            workspace,
            memorySearch: {
              provider: "openai",
              store: { path: join(workspace, "memory.sqlite"), vector: { enabled: false } },
              sync: { watch: false, onSearch: false, onSessionStart: false },
            },
          },
        },
      },
      agentId: "main",
      purpose: "cli",
    });
    if (!manager) throw new Error("Fixture memory manager unavailable");
    await manager.sync({ reason: "fixture", force: true });
    const sync = vi.spyOn(manager, "sync");

    const results = await manager.search("gateway port", { keywordOnly: true });

    expect(results).toEqual(expect.arrayContaining([expect.objectContaining({ path: "MEMORY.md" })]));
    expect(embedQuery).not.toHaveBeenCalled();
    expect(sync).not.toHaveBeenCalled();
  } finally {
    await manager?.close();
    await rm(workspace, { recursive: true, force: true });
  }
});

it.each(["deadline", "caller"] as const)(
  "passes %s cancellation from memory_search to the manager and skips late recovery",
  async (cancelledBy) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const started = deferred<AbortSignal>();
    const finished = deferred<[]>();
    const sync = vi.fn();
    const search = vi.fn(async (_query, options: { signal: AbortSignal }) => {
      started.resolve(options.signal);
      return finished.promise;
    });
    getMemorySearchManager.mockResolvedValue({
      manager: { search, sync, status: () => ({ backend: "builtin" }) },
    });
    const tool = createMemorySearchTool({ config: {}, agentId: "main" });
    if (!tool) throw new Error("Fixture memory tool unavailable");
    const caller = new AbortController();
    const operation = tool.execute(
      "search-1",
      { query: "gateway port", corpus: "memory" },
      caller.signal,
    );
    const signal = await Promise.race([
      started.promise,
      operation.then(() => {
        throw new Error("Tool settled before search");
      }),
    ]);
    if (cancelledBy === "deadline") {
      await vi.advanceTimersByTimeAsync(15_000);
      expect((await operation).details).toMatchObject({
        unavailable: true,
        error: "memory_search timed out after 15s",
      });
    } else {
      const reason = new Error("Search cancelled by caller");
      const cancelled = expect(operation).rejects.toBe(reason);
      caller.abort(reason);
      await cancelled;
    }
    expect(signal.aborted).toBe(true);
    finished.resolve([]);
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(search).toHaveBeenCalledOnce();
    expect(sync).not.toHaveBeenCalled();
  },
);
