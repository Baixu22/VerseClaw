import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import type { ResolvedMemoryWikiConfig } from "./config.js";
import { previewMemoryWikiCompile } from "./compile.js";
import { previewMemoryWikiLint } from "./lint.js";

const temporaryDirectories: string[] = [];

async function createVault(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "memory-wiki-health-audit-"));
  temporaryDirectories.push(root);
  await mkdir(path.join(root, "entities"), { recursive: true });
  await mkdir(path.join(root, "sources"), { recursive: true });
  await mkdir(path.join(root, "concepts"), { recursive: true });
  await mkdir(path.join(root, "syntheses"), { recursive: true });
  await mkdir(path.join(root, "reports"), { recursive: true });
  return root;
}

function wikiPage(id: string, title: string, claimText: string): string {
  return [
    "---",
    "pageType: entity",
    `id: ${id}`,
    `title: ${title}`,
    "status: active",
    "updatedAt: '2020-01-01T00:00:00.000Z'",
    "sourceIds: [source-1]",
    "claims:",
    "  - id: shared-claim",
    `    text: ${JSON.stringify(claimText)}`,
    "    evidence: []",
    "---",
    "",
    `# ${title}`,
    "",
    "[[missing-target]]",
    "",
  ].join("\n");
}

async function snapshotVaultFiles(root: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  const visit = async (directory: string): Promise<void> => {
    const entries = await readdir(directory, { withFileTypes: true });
    for (const entry of entries.toSorted((left, right) => left.name.localeCompare(right.name))) {
      const absolutePath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        await visit(absolutePath);
      } else if (entry.isFile()) {
        files.set(path.relative(root, absolutePath), await readFile(absolutePath, "utf8"));
      }
    }
  };
  await visit(root);
  return files;
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => (
    rm(directory, { recursive: true, force: true })
  )));
});

describe("Memory Wiki health audit previews", () => {
  it("reports stale, conflicting, and broken-link findings without changing the vault", async () => {
    const root = await createVault();
    await writeFile(path.join(root, "entities/first.md"), wikiPage("entity.first", "First", "Retention is 30 days."));
    await writeFile(path.join(root, "entities/second.md"), wikiPage("entity.second", "Second", "Retention is 90 days."));
    await writeFile(path.join(root, "reports/lint.md"), "Existing lint report\n");
    const before = await snapshotVaultFiles(root);
    const config = { vault: { path: root } } as ResolvedMemoryWikiConfig;

    const [compile, lint] = await Promise.all([
      previewMemoryWikiCompile(config),
      previewMemoryWikiLint(config),
    ]);

    expect(compile.freshnessReports).toHaveLength(4);
    expect(compile.contradictionClusters).toEqual([
      expect.objectContaining({ kind: "claim-id", paths: ["entities/first.md", "entities/second.md"] }),
    ]);
    expect(lint.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: "broken-wikilink", path: "entities/first.md" }),
      expect.objectContaining({ code: "claim-conflict", path: "entities/second.md" }),
    ]));
    expect(await snapshotVaultFiles(root)).toEqual(before);
  });
});
