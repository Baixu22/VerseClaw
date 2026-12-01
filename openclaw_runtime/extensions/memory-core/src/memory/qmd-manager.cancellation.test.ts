// @vitest-environment node
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import type { OpenClawConfig } from "openclaw/plugin-sdk/memory-core-host-engine-foundation";
import { resolveMemoryBackendConfig } from "openclaw/plugin-sdk/memory-core-host-engine-storage";
import { QmdMemoryManager } from "./qmd-manager.js";

it("cancels the QMD child for the allowed session", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "qmd-search-cancellation-"));
  const marker = join(workspace, "started.pid");
  const sessionKey = "agent:main:qmd-cancellation";
  const controller = new AbortController();
  const reason = new Error("QMD query cancelled");
  vi.stubEnv("OPENCLAW_STATE_DIR", workspace);
  const cfg: OpenClawConfig = {
    agents: {
      defaults: { workspace, memorySearch: { sync: { onSessionStart: false, onSearch: false } } },
    },
    memory: {
      backend: "qmd",
      qmd: {
        command: `"${process.execPath}"`,
        searchMode: "search",
        includeDefaultMemory: false,
        paths: [{ path: workspace, name: "fixture", pattern: "*.md" }],
        scope: {
          default: "deny",
          rules: [{ action: "allow", match: { rawKeyPrefix: sessionKey } }],
        },
        update: { startup: "off" },
        limits: { timeoutMs: 10_000 },
      },
    },
  };
  let manager: QmdMemoryManager | null = null;
  let search: Promise<unknown> | undefined;
  try {
    await writeFile(
      join(workspace, "search"),
      `require("node:fs").writeFileSync(${JSON.stringify(marker)}, String(process.pid));
setTimeout(() => {}, 8000);`,
    );
    manager = await QmdMemoryManager.create({
      cfg,
      agentId: "main",
      resolved: resolveMemoryBackendConfig({ cfg, agentId: "main" }),
      mode: "status",
    });
    if (!manager) throw new Error("Fixture QMD owner unavailable");
    expect(await manager.search("gateway port")).toEqual([]);
    await expect(
      manager.search("gateway port", { sessionKey, signal: AbortSignal.abort(reason) }),
    ).rejects.toBe(reason);
    await expect(access(marker)).rejects.toMatchObject({ code: "ENOENT" });

    search = manager.search("gateway port", { sessionKey, signal: controller.signal });
    const pid = await Promise.race([
      vi.waitFor(
        async () => {
          const pid = Number(await readFile(marker, "utf8"));
          expect(pid).toBeGreaterThan(0);
          return pid;
        },
        { timeout: 4000 },
      ),
      search.then(() => {
        throw new Error("QMD query finished before cancellation");
      }),
    ]);
    const cancelled = expect(search).rejects.toBe(reason);
    controller.abort(reason);
    await cancelled;
    await vi.waitFor(
      () => {
        expect(() => process.kill(pid, 0)).toThrow(/ESRCH/);
      },
      { timeout: 2000 },
    );
  } finally {
    controller.abort(reason);
    await search?.catch(() => undefined);
    await manager?.close();
    vi.unstubAllEnvs();
    await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}, 12_000);

it("does not repair a missing collection during keyword-only search", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "qmd-keyword-only-no-repair-"));
  const sessionKey = "agent:main:qmd-keyword-only";
  const missingCollection = new Error("collection fixture not found");
  vi.stubEnv("OPENCLAW_STATE_DIR", workspace);
  const cfg: OpenClawConfig = {
    agents: {
      defaults: { workspace, memorySearch: { sync: { onSessionStart: false, onSearch: false } } },
    },
    memory: {
      backend: "qmd",
      qmd: {
        command: `"${process.execPath}"`,
        searchMode: "query",
        includeDefaultMemory: false,
        paths: [{ path: workspace, name: "fixture", pattern: "*.md" }],
        scope: {
          default: "deny",
          rules: [{ action: "allow", match: { rawKeyPrefix: sessionKey } }],
        },
        update: { startup: "off" },
        limits: { timeoutMs: 10_000 },
      },
    },
  };
  let manager: QmdMemoryManager | null = null;
  try {
    manager = await QmdMemoryManager.create({
      cfg,
      agentId: "main",
      resolved: resolveMemoryBackendConfig({ cfg, agentId: "main" }),
      mode: "status",
    });
    if (!manager) throw new Error("Fixture QMD owner unavailable");
    const internals = manager as unknown as {
      runQmdSearch: (...args: unknown[]) => Promise<unknown>;
      ensureCollections: () => Promise<void>;
    };
    const search = vi.spyOn(internals, "runQmdSearch").mockRejectedValue(missingCollection);
    const repair = vi.spyOn(internals, "ensureCollections").mockResolvedValue();

    await expect(manager.search("gateway port", { sessionKey, keywordOnly: true })).rejects.toBe(
      missingCollection,
    );
    expect(search).toHaveBeenCalledTimes(1);
    expect(repair).not.toHaveBeenCalled();
  } finally {
    await manager?.close();
    vi.unstubAllEnvs();
    await rm(workspace, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}, 12_000);
