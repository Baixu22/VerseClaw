// Read-path coverage seeds a historical sanitized receipt directly through the
// ReceiptStore, then checks the panel projection and memory:v1: filter without
// reviving the retired COMPASS writer.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ReceiptStore } from "../agents/receipt-store.js";
import { listMemoryInjectionReceipts } from "./memory-injection-receipt.js";
import { closeOpenClawStateDatabase } from "../state/openclaw-state-db.js";
import { dcsObservability } from "./dcs-observability.js";

const tempRoots: string[] = [];
let databasePath = "";

function dbOptions() {
  return { env: process.env, path: databasePath };
}

function digest(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function seedHistoricalCompassReceipt(input: {
  sessionKey: string;
  selectedFactIds: readonly string[];
  omittedFactIds?: readonly string[];
  chars?: number;
}) {
  const correlationDigest = digest(
    `${input.sessionKey}:${input.selectedFactIds.join(",")}:${input.omittedFactIds?.join(",") ?? ""}`,
  );
  return new ReceiptStore(dbOptions()).put({
    idempotencyKey: `memory:v1:${correlationDigest}`,
    kind: "context",
    version: "1",
    identity: {
      runtimeMode: "source",
      sessionKey: input.sessionKey,
      providerId: "compass",
      adapterId: "compass-pre-reply-retrieval",
    },
    callIndex: { attemptIndex: 0, modelCallIndex: 0, wireAttemptIndex: 0 },
    content: {
      logicalDigest: digest(`legacy:${correlationDigest}`),
      correlationDigest,
      selected: input.selectedFactIds.map((id) => `ref:memory:${id}`),
      omitted: (input.omittedFactIds ?? []).map((id) => `ref:memory:${id}`),
      budget: {
        unit: "chars",
        charsRequested: input.chars ?? 0,
        charsApplied: input.chars ?? 0,
      },
      policyDigest: digest("memory-injection:compass-pre-reply-retrieval"),
    },
  });
}

beforeEach(() => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "r32-injection-receipt-"));
  tempRoots.push(root);
  const stateDir = path.join(root, "state");
  fs.mkdirSync(stateDir, { recursive: true });
  fs.mkdirSync(path.join(root, "home"), { recursive: true });
  vi.stubEnv("OPENCLAW_HOME", path.join(root, "home"));
  vi.stubEnv("OPENCLAW_STATE_DIR", stateDir);
  vi.stubEnv("OPENCLAW_CONFIG_PATH", path.join(root, "openclaw.json"));
  databasePath = path.join(stateDir, "openclaw-state.db");
});

afterEach(() => {
  closeOpenClawStateDatabase();
  vi.unstubAllEnvs();
  for (const root of tempRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("listMemoryInjectionReceipts", () => {
  it("projects a historical Compass receipt to the sanitized panel shape", () => {
    const persisted = seedHistoricalCompassReceipt({
      sessionKey: "session-1",
      selectedFactIds: ["fact-a", "fact-b"],
      omittedFactIds: ["fact-c"],
      chars: 120,
    });
    expect(persisted.ok).toBe(true);

    const rows = listMemoryInjectionReceipts({ sessionKey: "session-1", database: dbOptions() });
    expect(rows).toHaveLength(1);
    const [entry] = rows;
    expect(entry.source).toBe("compass-pre-reply-retrieval");
    expect(entry.sessionKey).toBe("session-1");
    // Sanitized to ref:memory:* refs; no raw fact text.
    expect(entry.selected).toEqual(["ref:memory:fact-a", "ref:memory:fact-b"]);
    expect(entry.omitted).toEqual(["ref:memory:fact-c"]);
    expect(entry.budgetCharsApplied).toBe(120);
    expect(entry.budgetCharsRequested).toBe(120);
    expect(entry.createdAt).toBeGreaterThan(0);
  });

  it("returns an empty list when no historical records exist", () => {
    const rows = listMemoryInjectionReceipts({ sessionKey: "session-2", database: dbOptions() });
    expect(rows).toEqual([]);
  });

  it("filters receipts by session key", () => {
    seedHistoricalCompassReceipt({
      sessionKey: "session-a",
      selectedFactIds: ["only-a"],
      chars: 1,
    });
    seedHistoricalCompassReceipt({
      sessionKey: "session-b",
      selectedFactIds: ["only-b"],
      chars: 1,
    });

    const onlyA = listMemoryInjectionReceipts({ sessionKey: "session-a", database: dbOptions() });
    expect(onlyA).toHaveLength(1);
    expect(onlyA[0]?.selected).toEqual(["ref:memory:only-a"]);

    const all = listMemoryInjectionReceipts({ database: dbOptions() });
    expect(all.length).toBeGreaterThanOrEqual(2);
  });
});

  it("counts a receipt read failure while still returning the empty state", () => {
    // Point the reader at a path SQLite cannot open as a database (an existing
    // directory) so the fail-open branch runs.
    const before = dcsObservability.snapshot().memoryReceiptReadFailures;
    const rows = listMemoryInjectionReceipts({
      database: { env: process.env, path: tempRoots[0] },
    });

    expect(rows).toEqual([]);
    expect(dcsObservability.snapshot().memoryReceiptReadFailures - before).toBe(1);
  });
