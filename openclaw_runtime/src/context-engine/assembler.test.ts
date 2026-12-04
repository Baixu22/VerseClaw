import { describe, expect, it, vi } from "vitest";
import { buildContextPack } from "../memory/context-pack.js";
import { isMainSessionKey } from "../sessions/session-key-utils.js";
import type { ContextBlock, ContextBlockSink } from "./block.js";
import {
  Assembler,
  contextBlockFlagNameForSourceSystem,
  DEFAULT_CONTEXT_BLOCK_FEATURE_FLAGS,
  KNOWLEDGE_INJECTION_CHAR_BUDGET,
  selectHandlers,
} from "./assembler.js";
import { dcsObservability } from "./dcs-observability.js";
import {
  endContextCandidateCollection,
  finalizeContextCandidates,
  getContextCandidateCollection,
} from "./context-candidate.js";
import {
  beginTurnInjectionBudget,
  endTurnInjectionBudget,
  getTurnInjectionBudget,
  summarizeTurnInjection,
} from "./turn-injection-budget.js";

describe("DCS Assembler", () => {
  it("使用共享谓词窄化 main session", () => {
    expect(isMainSessionKey("main")).toBe(true);
    expect(isMainSessionKey("agent:alpha:main")).toBe(true);
    expect(isMainSessionKey("agent:alpha:main:thread:one")).toBe(false);
    expect(isMainSessionKey("subagent:child")).toBe(false);
    expect(isMainSessionKey(undefined)).toBe(false);
  });

  it.each([
    ["main", []],
    ["agent:alpha:main", []],
    ["subagent:child", ["role_memory"]],
    ["agent:alpha:subagent:child:turn:2", ["role_memory"]],
    ["acp:worker", []],
    ["agent:alpha:acp:worker", []],
    ["agent:alpha:cron:job:run:run-id", []],
    ["agent:alpha:discord:channel:123", []],
  ] as const)("按 session 类型选择 %s 的 legacy handler", (session_id, expected) => {
    expect(selectHandlers({ session_id })).toEqual(expected);
  });

  it("legacy flags stay off while Workspace Context flags are baseline-on", async () => {
    expect(DEFAULT_CONTEXT_BLOCK_FEATURE_FLAGS).toEqual({
      "runtime.contextBlock.compass.enabled": false,
      "runtime.contextBlock.role_memory.enabled": false,
      "runtime.contextBlock.working_memory.enabled": true,
      "runtime.contextBlock.tool_registry.enabled": true,
    });
    const buildRoleMemory = vi.fn(() => buildContextPack({}));
    const assembler = new Assembler({ buildRoleMemory });
    const existingOutput = { prompt: "unchanged" };

    const result = await assembler.assemble(
      { session_id: "main" },
      {
        existing_output: existingOutput,
        role_memory: {},
      },
    );

    expect(result.output).toBe(existingOutput);
    expect(result.selected_handlers).toEqual([]);
    expect(result.role_memory).toBeUndefined();
    expect(buildRoleMemory).not.toHaveBeenCalled();
  });

  it("忽略退役的 Compass flag，并将 role-memory 限定到 subagent", async () => {
    const buildRoleMemory = vi.fn(() => buildContextPack({}));
    const assembler = new Assembler({ buildRoleMemory });
    const flags = {
      "runtime.contextBlock.compass.enabled": true,
      "runtime.contextBlock.role_memory.enabled": true,
    };
    const existingOutput = { prompt: "legacy" };

    const mainResult = await assembler.assemble(
      { session_id: "agent:alpha:main" },
      {
        existing_output: existingOutput,
        role_memory: {},
      },
      flags,
    );
    expect(mainResult.output).toBe(existingOutput);
    expect(mainResult.selected_handlers).toEqual([]);
    expect(mainResult.role_memory).toBeUndefined();
    expect(buildRoleMemory).not.toHaveBeenCalled();

    const subagentResult = await assembler.assemble(
      { session_id: "agent:alpha:subagent:child" },
      {
        existing_output: existingOutput,
        role_memory: { roleName: "implementer" },
      },
      flags,
    );
    expect(subagentResult.selected_handlers).toEqual(["role_memory"]);
    expect(subagentResult.role_memory).toEqual(buildContextPack({ roleName: "implementer" }));
    expect(buildRoleMemory).toHaveBeenCalledWith({ roleName: "implementer" });
  });

  it("退役的 Compass flag 在缺少 payload 时保持无效", async () => {
    const assembler = new Assembler();

    const result = await assembler.assemble(
      { session_id: "main" },
      { existing_output: "same" },
      { "runtime.contextBlock.compass.enabled": true },
    );

    expect(result.output).toBe("same");
    expect(result.selected_handlers).toEqual([]);
    // #184: an assemble without a turnId now reports the smaller per-assemble
    // fallback budget on the result instead of degrading silently.
    expect(result.injection_budget).toMatchObject({
      mode: "per-assemble-fallback",
      totalChars: KNOWLEDGE_INJECTION_CHAR_BUDGET,
      fallbackReason: "missing-turn-id",
    });
  });

  it("#184 reports the turn ledger budget when a turnId is present", async () => {
    const assembler = new Assembler();
    const turnId = "assembler-injection-budget-turn";

    try {
      const result = await assembler.assemble(
        { session_id: "main", turnId },
        { existing_output: "same" },
        { "runtime.contextBlock.compass.enabled": false },
      );

      expect(result.injection_budget).toMatchObject({ mode: "turn-ledger" });
      expect(result.injection_budget?.fallbackReason).toBeUndefined();
    } finally {
      endTurnInjectionBudget(turnId);
    }
  });

  it("working_memory flag 开启后只读 BlockStore 并注入 Recent Actions", async () => {
    const messages = [{ role: "user" as const, content: "next" }];
    const query = vi.fn(async () => [
      {
        block_id: "working-memory:session-a",
        block_type: "working_memory" as const,
        source_system: "working-memory" as const,
        session_id: "session-a",
        presence: { always_on: false, background: true },
        entities: [],
        valid_at: new Date("2026-07-10T00:00:00.000Z"),
        mutability: "system_managed" as const,
        summary: "Recent actions",
        full_content: JSON.stringify({
          actions: [
            { tool: "write", result_summary: "Created handler", significance: "high" },
            { tool: "test", result_summary: "Ran focused tests", significance: "medium" },
          ],
        }),
        compression_depth: 0 as const,
        entity_extraction_status: "empty" as const,
      },
    ]);
    const upsert = vi.fn();
    const assembler = new Assembler({ workingMemoryStore: { query, upsert } });

    const disabled = await assembler.assemble(
      { session_id: "session-a" },
      { existing_output: messages },
      {
        "runtime.contextBlock.working_memory.enabled": false,
        "runtime.contextBlock.tool_registry.enabled": false,
      },
    );
    expect(disabled.output).toBe(messages);
    expect(query).not.toHaveBeenCalled();

    const enabled = await assembler.assemble(
      { session_id: "session-a" },
      { existing_output: messages },
      { "runtime.contextBlock.working_memory.enabled": true },
    );

    expect(query).toHaveBeenCalledWith({
      requester_session_id: "session-a",
      session_id: "session-a",
      block_types: ["working_memory"],
      source_systems: ["working-memory"],
      limit: 1,
    });
    expect(upsert).not.toHaveBeenCalled();
    expect(enabled.output).not.toBe(messages);
    expect(JSON.stringify(enabled.output)).toContain("## Recent Actions");
    expect(JSON.stringify(enabled.output)).toContain("Created handler");
  });
});

describe("DCS v1.6.1 addendum 1: unique kebab/snake flag mapping", () => {
  it("maps each canonical source system to exactly one assembler flag key", () => {
    expect(contextBlockFlagNameForSourceSystem("compass")).toBe(
      "runtime.contextBlock.compass.enabled",
    );
    expect(contextBlockFlagNameForSourceSystem("role-memory")).toBe(
      "runtime.contextBlock.role_memory.enabled",
    );
    expect(contextBlockFlagNameForSourceSystem("working-memory")).toBe(
      "runtime.contextBlock.working_memory.enabled",
    );
    expect(contextBlockFlagNameForSourceSystem("cvk")).toBe(
      "runtime.contextBlock.tool_registry.enabled",
    );
  });

  it("covers every default flag key exactly once", () => {
    const mapped = (["compass", "role-memory", "working-memory", "cvk"] as const).map(
      (sourceSystem) => contextBlockFlagNameForSourceSystem(sourceSystem),
    );
    expect([...mapped].sort()).toEqual(Object.keys(DEFAULT_CONTEXT_BLOCK_FEATURE_FLAGS).sort());
    expect(new Set(mapped).size).toBe(mapped.length);
  });
});

describe("DCS v1.6.1 addendum 2: exactly-once working-memory injection", () => {
  const storeWithWindow = () => ({
    query: vi.fn(async () => [
      {
        block_id: "working-memory:session-a",
        block_type: "working_memory" as const,
        source_system: "working-memory" as const,
        session_id: "session-a",
        presence: { always_on: false, background: true },
        entities: [],
        valid_at: new Date("2026-07-10T00:00:00.000Z"),
        mutability: "system_managed" as const,
        summary: "Recent actions",
        full_content: JSON.stringify({
          actions: [{ tool: "write", result_summary: "Created handler", significance: "high" }],
        }),
        compression_depth: 0 as const,
        entity_extraction_status: "empty" as const,
      },
    ]),
    upsert: vi.fn(),
  });

  it("records dual-injection observability chars and suppressions", async () => {
    dcsObservability.reset();
    const flags = { "runtime.contextBlock.working_memory.enabled": true } as const;
    const perCallHookAssembler = new Assembler({ workingMemoryStore: storeWithWindow() });
    const contextEngineAssembler = new Assembler({ workingMemoryStore: storeWithWindow() });
    const messages = [{ role: "user" as const, content: "next" }];

    const afterHook = await perCallHookAssembler.assemble(
      { session_id: "session-a" },
      { existing_output: messages },
      flags,
    );
    const afterContextEngine = await contextEngineAssembler.assemble(
      { session_id: "session-a" },
      { existing_output: afterHook.output },
      flags,
    );

    expect(countRecentActionsHeadings(afterContextEngine.output)).toBe(1);
    const snap = dcsObservability.snapshot();
    expect(snap.dcsTransformContextCalls).toBe(4);
    expect(snap.dcsTransformContextChars).toBeGreaterThan(0);
    expect(snap.injectionDuplicateSuppressions).toBe(1);
  });

  it("keeps exactly one Recent Actions heading when both injection points assemble", async () => {
    const flags = { "runtime.contextBlock.working_memory.enabled": true } as const;
    const perCallHookAssembler = new Assembler({ workingMemoryStore: storeWithWindow() });
    const contextEngineAssembler = new Assembler({ workingMemoryStore: storeWithWindow() });
    const messages = [{ role: "user" as const, content: "next" }];

    const afterHook = await perCallHookAssembler.assemble(
      { session_id: "session-a" },
      { existing_output: messages },
      flags,
    );
    const afterContextEngine = await contextEngineAssembler.assemble(
      { session_id: "session-a" },
      { existing_output: afterHook.output },
      flags,
    );

    expect(countRecentActionsHeadings(afterContextEngine.output)).toBe(1);
  });

  it("injects zero headings when the window is empty at both points", async () => {
    const emptyStore = { query: vi.fn(async () => []), upsert: vi.fn() };
    const assembler = new Assembler({ workingMemoryStore: emptyStore });
    const flags = { "runtime.contextBlock.working_memory.enabled": true } as const;
    const messages = [{ role: "user" as const, content: "next" }];

    const first = await assembler.assemble(
      { session_id: "session-a" },
      { existing_output: messages },
      flags,
    );
    const second = await assembler.assemble(
      { session_id: "session-a" },
      { existing_output: first.output },
      flags,
    );

    expect(countRecentActionsHeadings(second.output)).toBe(0);
  });
});

function countRecentActionsHeadings(output: unknown): number {
  if (!Array.isArray(output)) {
    return 0;
  }
  return output.filter(
    (message) =>
      typeof (message as { content?: unknown }).content === "string" &&
      /^## Recent Actions$/m.test((message as { content: string }).content),
  ).length;
}

describe("DCS Stage 3: tool_registry Assembler injection", () => {
  const storeWithToolRegistry = () => ({
    query: vi.fn(async () => [
      {
        block_id: "tool-registry:session-a",
        block_type: "tool_registry" as const,
        source_system: "cvk" as const,
        session_id: "session-a",
        presence: { always_on: true, token_budget: 200, priority: 7 },
        entities: [],
        valid_at: new Date("2026-07-12T00:00:00.000Z"),
        mutability: "system_managed" as const,
        summary: "## Tools (2 available)",
        full_content: JSON.stringify({
          entries: [
            { resourceId: "edit", kind: "toolset", title: "Edit", purpose: "Edit a file" },
            { resourceId: "write", kind: "toolset", title: "Write", purpose: "Write a file" },
          ],
        }),
        compression_depth: 0 as const,
        entity_extraction_status: "empty" as const,
      },
    ]),
    upsert: vi.fn(),
  });

  it("flag off: no query, no injection, identity pass-through", async () => {
    const store = storeWithToolRegistry();
    const assembler = new Assembler({ workingMemoryStore: store });
    const messages = [{ role: "user" as const, content: "next" }];

    const result = await assembler.assemble(
      { session_id: "session-a" },
      { existing_output: messages },
      {
        "runtime.contextBlock.working_memory.enabled": false,
        "runtime.contextBlock.tool_registry.enabled": false,
      },
    );

    expect(result.output).toBe(messages);
    expect(store.query).not.toHaveBeenCalled();
  });

  it("flag on: queries BlockStore and injects ## Tools heading", async () => {
    const store = storeWithToolRegistry();
    const assembler = new Assembler({ workingMemoryStore: store });
    const messages = [{ role: "user" as const, content: "next" }];

    const result = await assembler.assemble(
      { session_id: "session-a" },
      { existing_output: messages },
      { "runtime.contextBlock.tool_registry.enabled": true },
    );

    expect(store.query).toHaveBeenCalledWith({
      requester_session_id: "session-a",
      session_id: "session-a",
      block_types: ["tool_registry"],
      source_systems: ["cvk"],
      limit: 1,
    });
    expect(JSON.stringify(result.output)).toContain("## Tools (2 available)");
    expect(JSON.stringify(result.output)).toContain("context_read('tool_registry')");
  });

  it("exactly-once: does not duplicate ## Tools heading", async () => {
    const store = storeWithToolRegistry();
    const assembler = new Assembler({ workingMemoryStore: store });
    const messages = [
      {
        role: "user" as const,
        content: "## Tools (2 available)\n→ context_read('tool_registry') for full schema",
      },
    ];

    const result = await assembler.assemble(
      { session_id: "session-a" },
      { existing_output: messages },
      { "runtime.contextBlock.tool_registry.enabled": true },
    );

    expect(countToolsHeadings(result.output)).toBe(1);
  });

  it("empty BlockStore: no injection", async () => {
    const emptyStore = { query: vi.fn(async () => []), upsert: vi.fn() };
    const assembler = new Assembler({ workingMemoryStore: emptyStore });
    const messages = [{ role: "user" as const, content: "next" }];

    const result = await assembler.assemble(
      { session_id: "session-a" },
      { existing_output: messages },
      { "runtime.contextBlock.tool_registry.enabled": true },
    );

    expect(countToolsHeadings(result.output)).toBe(0);
  });

  it("cvk maps to runtime.contextBlock.tool_registry.enabled", () => {
    expect(contextBlockFlagNameForSourceSystem("cvk")).toBe(
      "runtime.contextBlock.tool_registry.enabled",
    );
  });
});

function countToolsHeadings(output: unknown): number {
  if (!Array.isArray(output)) {
    return 0;
  }
  return output.filter(
    (message) =>
      typeof (message as { content?: unknown }).content === "string" &&
      /^## Tools \(\d+ available\)$/m.test((message as { content: string }).content),
  ).length;
}

function countKnowledgeHeadings(output: unknown): number {
  if (!Array.isArray(output)) {
    return 0;
  }
  return output.filter(
    (message) =>
      typeof (message as { content?: unknown }).content === "string" &&
      /^## Knowledge$/m.test((message as { content: string }).content),
  ).length;
}

describe("DCS Stage 4: knowledge Assembler injection", () => {
  const compassKnowledgeBlock = {
    block_id: "knowledge:compass:agent:alpha:main",
    block_type: "knowledge" as const,
    source_system: "compass" as const,
    session_id: "agent:alpha:main",
    presence: {
      always_on: false,
      token_budget: 400,
      priority: 5,
      on_demand: { expand_tool: "context_search", auto_register: false },
      background: true,
    },
    entities: [],
    valid_at: new Date("2026-07-12T00:00:00.000Z"),
    mutability: "system_managed" as const,
    summary: "## Knowledge",
    full_content: "## SSP\nobjective: ship feature",
    compression_depth: 0 as const,
    entity_extraction_status: "empty" as const,
  };

  const roleMemoryKnowledgeBlock = {
    block_id: "knowledge:role-memory:agent:alpha:subagent:child",
    block_type: "knowledge" as const,
    source_system: "role-memory" as const,
    session_id: "agent:alpha:subagent:child",
    presence: {
      always_on: false,
      token_budget: 400,
      priority: 5,
      on_demand: { expand_tool: "context_search", auto_register: false },
      background: true,
    },
    entities: [],
    valid_at: new Date("2026-07-12T00:00:00.000Z"),
    mutability: "system_managed" as const,
    summary: "## Knowledge",
    full_content: JSON.stringify({
      buckets: { role: ["objective: implement feature"] },
    }),
    compression_depth: 0 as const,
    entity_extraction_status: "empty" as const,
  };

  // Filter-aware mock store: returns blocks matching the queried source_systems.
  const createStoreWithBlocks = (blocks: ContextBlock[]) => ({
    query: vi.fn(async (params: { source_systems?: string[] }) => {
      const requested = params.source_systems ?? [];
      return blocks.filter((b) => requested.includes(b.source_system));
    }),
    upsert: vi.fn(),
  });

  const storeWithCompassKnowledge = () => createStoreWithBlocks([compassKnowledgeBlock]);
  const storeWithRoleMemoryKnowledge = () => createStoreWithBlocks([roleMemoryKnowledgeBlock]);

  it("compass flag off: no query, no injection, identity pass-through", async () => {
    const store = storeWithCompassKnowledge();
    const assembler = new Assembler({ workingMemoryStore: store });
    const messages = [{ role: "user" as const, content: "next" }];

    const result = await assembler.assemble(
      { session_id: "agent:alpha:main" },
      { existing_output: messages },
    );

    expect(result.output).toBe(messages);
    expect(store.query).not.toHaveBeenCalled();
    expect(countKnowledgeHeadings(result.output)).toBe(0);
  });

  it("retired Compass flag cannot query, inject, or write stored Compass knowledge", async () => {
    const store = storeWithCompassKnowledge();
    const sink: ContextBlockSink = vi.fn(async (writes) => writes.map(() => ({ accepted: true })));
    const assembler = new Assembler({ workingMemoryStore: store, contextBlockSink: sink });
    const messages = [{ role: "user" as const, content: "next" }];

    const result = await assembler.assemble(
      { session_id: "agent:alpha:main" },
      { existing_output: messages },
      { "runtime.contextBlock.compass.enabled": true },
    );

    expect(result.output).toBe(messages);
    expect(store.query).not.toHaveBeenCalled();
    expect(sink).not.toHaveBeenCalled();
    expect(countKnowledgeHeadings(result.output)).toBe(0);
  });

  it("retired Compass flag also has no effect in subagent sessions", async () => {
    const store = createStoreWithBlocks([compassKnowledgeBlock, roleMemoryKnowledgeBlock]);
    const assembler = new Assembler({ workingMemoryStore: store });
    const messages = [{ role: "user" as const, content: "next" }];

    const result = await assembler.assemble(
      { session_id: "agent:alpha:subagent:child" },
      { existing_output: messages },
      { "runtime.contextBlock.compass.enabled": true },
    );

    expect(result.output).toBe(messages);
    expect(store.query).not.toHaveBeenCalled();
    expect(JSON.stringify(result.output)).not.toContain("objective: ship feature");
  });

  it("role_memory flag on (subagent session): queries BlockStore and injects ## Knowledge", async () => {
    const store = storeWithRoleMemoryKnowledge();
    const assembler = new Assembler({ workingMemoryStore: store });
    const messages = [{ role: "user" as const, content: "next" }];

    const result = await assembler.assemble(
      { session_id: "agent:alpha:subagent:child" },
      { existing_output: messages },
      { "runtime.contextBlock.role_memory.enabled": true },
    );

    expect(store.query).toHaveBeenCalledWith({
      requester_session_id: "agent:alpha:subagent:child",
      session_id: "agent:alpha:subagent:child",
      block_types: ["knowledge"],
      source_systems: ["role-memory"],
      limit: 1,
    });
    expect(countKnowledgeHeadings(result.output)).toBe(1);
    expect(JSON.stringify(result.output)).toContain("objective: implement feature");
  });

  it("role_memory flag on in a main session does not query role-memory", async () => {
    const store = createStoreWithBlocks([compassKnowledgeBlock, roleMemoryKnowledgeBlock]);
    const assembler = new Assembler({ workingMemoryStore: store });
    const messages = [{ role: "user" as const, content: "next" }];

    const result = await assembler.assemble(
      { session_id: "agent:alpha:main" },
      { existing_output: messages },
      { "runtime.contextBlock.role_memory.enabled": true },
    );

    expect(result.output).toBe(messages);
    expect(store.query).not.toHaveBeenCalled();
    expect(JSON.stringify(result.output)).not.toContain("objective: implement feature");
    expect(JSON.stringify(result.output)).not.toContain("objective: ship feature");
  });

  it("retired Compass flag does not query when output already contains Knowledge", async () => {
    const store = storeWithCompassKnowledge();
    const assembler = new Assembler({ workingMemoryStore: store });
    const messages = [{ role: "user" as const, content: "## Knowledge\nexisting content" }];

    const result = await assembler.assemble(
      { session_id: "agent:alpha:main" },
      { existing_output: messages },
      { "runtime.contextBlock.compass.enabled": true },
    );

    expect(result.output).toBe(messages);
    expect(store.query).not.toHaveBeenCalled();
    expect(countKnowledgeHeadings(result.output)).toBe(1);
  });

  it("empty BlockStore: no injection", async () => {
    const emptyStore = { query: vi.fn(async () => []), upsert: vi.fn() };
    const assembler = new Assembler({ workingMemoryStore: emptyStore });
    const messages = [{ role: "user" as const, content: "next" }];

    const result = await assembler.assemble(
      { session_id: "agent:alpha:main" },
      { existing_output: messages },
      { "runtime.contextBlock.compass.enabled": true },
    );

    expect(result.output).toBe(messages);
    expect(emptyStore.query).not.toHaveBeenCalled();
    expect(countKnowledgeHeadings(result.output)).toBe(0);
  });

  it("compass maps to runtime.contextBlock.compass.enabled", () => {
    expect(contextBlockFlagNameForSourceSystem("compass")).toBe(
      "runtime.contextBlock.compass.enabled",
    );
  });

  it("role-memory maps to runtime.contextBlock.role_memory.enabled", () => {
    expect(contextBlockFlagNameForSourceSystem("role-memory")).toBe(
      "runtime.contextBlock.role_memory.enabled",
    );
  });

  it("addendum 6: KNOWLEDGE_INJECTION_CHAR_BUDGET is declared", () => {
    expect(KNOWLEDGE_INJECTION_CHAR_BUDGET).toBeGreaterThan(0);
    expect(typeof KNOWLEDGE_INJECTION_CHAR_BUDGET).toBe("number");
  });

  it("retired Compass flag does not write Blocks through the Assembler sink", async () => {
    const sink: ContextBlockSink = vi.fn(async (writes) => writes.map(() => ({ accepted: true })));
    const assembler = new Assembler({ contextBlockSink: sink });
    const messages = [{ role: "user" as const, content: "next" }];

    const result = await assembler.assemble(
      { session_id: "agent:alpha:main" },
      { existing_output: messages },
      { "runtime.contextBlock.compass.enabled": true },
    );

    expect(result.output).toBe(messages);
    expect(sink).not.toHaveBeenCalled();
  });
});

describe("FP-P2-06 DCS turn-ledger attribution", () => {
  const sessionId = "agent:alpha:subagent:child";
  const knowledgeBlock: ContextBlock = {
    block_id: `knowledge:role-memory:${sessionId}`,
    block_type: "knowledge",
    source_system: "role-memory",
    session_id: sessionId,
    presence: { always_on: false, background: true },
    entities: [],
    valid_at: new Date("2026-07-28T00:00:00.000Z"),
    mutability: "system_managed",
    summary: "Controlled fixture knowledge",
    full_content: "objective: preserve the frozen first-product boundaries",
    compression_depth: 0,
    entity_extraction_status: "empty",
  };
  const workingMemoryBlock: ContextBlock = {
    block_id: `working-memory:${sessionId}`,
    block_type: "working_memory",
    source_system: "working-memory",
    session_id: sessionId,
    presence: { always_on: false, background: true },
    entities: [],
    valid_at: new Date("2026-07-28T00:00:00.000Z"),
    mutability: "system_managed",
    summary: "Recent actions",
    full_content: JSON.stringify({
      actions: [
        {
          tool: "write",
          result_summary: "Updated the shared turn ledger",
          significance: "high",
        },
      ],
    }),
    compression_depth: 0,
    entity_extraction_status: "empty",
  };
  const toolRegistryBlock: ContextBlock = {
    block_id: `tool-registry:${sessionId}`,
    block_type: "tool_registry",
    source_system: "cvk",
    session_id: sessionId,
    presence: { always_on: true, token_budget: 200, priority: 7 },
    entities: [],
    valid_at: new Date("2026-07-28T00:00:00.000Z"),
    mutability: "system_managed",
    summary: "Tool registry",
    full_content: JSON.stringify({
      entries: [
        { resourceId: "read", kind: "toolset", title: "Read", purpose: "Read a file" },
        { resourceId: "edit", kind: "toolset", title: "Edit", purpose: "Edit a file" },
      ],
    }),
    compression_depth: 0,
    entity_extraction_status: "empty",
  };
  const flags = {
    "runtime.contextBlock.role_memory.enabled": true,
    "runtime.contextBlock.working_memory.enabled": true,
    "runtime.contextBlock.tool_registry.enabled": true,
  } as const;

  function createThreeChannelAssembler(
    blocks: ContextBlock[] = [knowledgeBlock, workingMemoryBlock, toolRegistryBlock],
  ) {
    const store = {
      query: vi.fn(async (params: { block_types?: string[]; source_systems?: string[] }) =>
        blocks.filter(
          (block) =>
            (params.block_types?.includes(block.block_type) ?? true) &&
            (params.source_systems?.includes(block.source_system) ?? true),
        ),
      ),
      upsert: vi.fn(),
    };
    return { assembler: new Assembler({ workingMemoryStore: store }), store };
  }

  function appendedContents(output: unknown, initialCount = 1): string[] {
    if (!Array.isArray(output)) return [];
    return output.slice(initialCount).flatMap((message) => {
      const content = (message as { content?: unknown }).content;
      return typeof content === "string" ? [content] : [];
    });
  }

  function contentByChannel(contents: string[]): Record<string, string | undefined> {
    return {
      knowledge: contents.find((content) => /^## Knowledge$/m.test(content)),
      working_memory: contents.find((content) => /^## Recent Actions$/m.test(content)),
      tool_registry: contents.find((content) => /^## Tools \(\d+ available\)$/m.test(content)),
    };
  }

  it("charges all three real projections and independently balances appended characters", async () => {
    const turnId = "fp-p2-06-three-channel";
    const { assembler } = createThreeChannelAssembler();
    const initial = [{ role: "user" as const, content: "next" }];

    try {
      const result = await assembler.assemble(
        { session_id: sessionId, turnId },
        { existing_output: initial },
        flags,
      );
      const contents = appendedContents(result.output, initial.length);
      const projected = contentByChannel(contents);
      const ledger = getTurnInjectionBudget(turnId);
      expect(ledger).toBeDefined();
      const accounting = summarizeTurnInjection(ledger!);

      expect(Object.keys(accounting.byChannel).sort()).toEqual([
        "knowledge",
        "tool_registry",
        "working_memory",
      ]);
      for (const channel of Object.keys(projected)) {
        const text = projected[channel];
        expect(text, channel).toBeDefined();
        expect(accounting.byChannel[channel as keyof typeof accounting.byChannel]?.applied).toBe(
          text!.length,
        );
      }
      expect(contents.reduce((sum, content) => sum + content.length, 0)).toBe(
        accounting.charsApplied,
      );
      expect(accounting.charsApplied + accounting.charsDropped + accounting.charsTruncated).toBe(
        accounting.charsRequested,
      );
    } finally {
      endTurnInjectionBudget(turnId);
    }
  });

  it("deferred production mode collects all channels before the first budget charge", async () => {
    const turnId = "uas-02-deferred-assembler";
    const { assembler } = createThreeChannelAssembler();
    const initial = [{ role: "user" as const, content: "next" }];

    try {
      const result = await assembler.assemble(
        { session_id: sessionId, turnId, deferProjection: true },
        { existing_output: initial },
        flags,
      );
      expect(result.output).toBe(initial);
      const ledger = getTurnInjectionBudget(turnId);
      expect(ledger).toBeDefined();
      expect(ledger?.entries).toEqual([]);
      expect(getContextCandidateCollection(turnId)?.diagnostics).toMatchObject({
        finalized: false,
        collected: 3,
      });

      const projection = finalizeContextCandidates({ turnId, ledger: ledger! });
      expect(contentByChannel(appendedContents(projection.messages, 0))).toEqual({
        knowledge: expect.stringContaining("## Knowledge"),
        working_memory: expect.stringContaining("## Recent Actions"),
        tool_registry: expect.stringContaining("## Tools"),
      });
      expect(
        projection.lineage.filter((entry) => entry.charsApplied > 0).map((entry) => entry.channel),
      ).toEqual(["knowledge", "working_memory", "tool_registry"]);
    } finally {
      endContextCandidateCollection(turnId);
      endTurnInjectionBudget(turnId);
    }
  });

  it("deferred killed mode performs zero BlockStore queries and records explicit kill lineage", async () => {
    const turnId = "uas-02-killed-assembler";
    const { assembler, store } = createThreeChannelAssembler();
    try {
      await assembler.assemble(
        {
          session_id: sessionId,
          turnId,
          deferProjection: true,
          cfg: { runtime: { contextEnhancement: { killSwitch: true } } },
        },
        { existing_output: [{ role: "user" as const, content: "next" }] },
        flags,
      );
      expect(store.query).not.toHaveBeenCalled();
      expect(getContextCandidateCollection(turnId)?.lineage).toEqual([
        expect.objectContaining({ channel: "knowledge", reason: "kill-switch" }),
        expect.objectContaining({ channel: "working_memory", reason: "kill-switch" }),
        expect.objectContaining({ channel: "tool_registry", reason: "kill-switch" }),
      ]);
      expect(getTurnInjectionBudget(turnId)?.entries).toEqual([]);
    } finally {
      endContextCandidateCollection(turnId);
      endTurnInjectionBudget(turnId);
    }
  });

  it("preserves knowledge, truncates working memory, then drops tool registry", async () => {
    const { assembler } = createThreeChannelAssembler();
    const initial = [{ role: "user" as const, content: "next" }];
    const baseline = await assembler.assemble(
      { session_id: sessionId },
      { existing_output: initial },
      flags,
    );
    const baselineByChannel = contentByChannel(appendedContents(baseline.output, initial.length));
    const knowledgeChars = baselineByChannel.knowledge!.length;
    const workingMemoryChars = baselineByChannel.working_memory!.length;
    const turnId = "fp-p2-06-degradation";
    const total = knowledgeChars + Math.max(2, Math.floor(workingMemoryChars / 2));
    beginTurnInjectionBudget({ turnId, total });

    try {
      const result = await assembler.assemble(
        { session_id: sessionId, turnId },
        { existing_output: initial },
        flags,
      );
      const contents = appendedContents(result.output, initial.length);
      const ledger = getTurnInjectionBudget(turnId);
      expect(ledger).toBeDefined();
      const accounting = summarizeTurnInjection(ledger!);

      expect(accounting.byChannel.knowledge).toEqual({
        requested: knowledgeChars,
        applied: knowledgeChars,
        disposition: "applied",
      });
      expect(accounting.byChannel.working_memory?.requested).toBe(workingMemoryChars);
      expect(accounting.byChannel.working_memory?.disposition).toBe("truncate");
      expect(accounting.byChannel.tool_registry?.applied).toBe(0);
      expect(accounting.byChannel.tool_registry?.disposition).toBe("drop");
      expect(accounting.degradationOrder).toEqual([
        { channel: "working_memory", disposition: "truncate" },
        { channel: "tool_registry", disposition: "drop" },
      ]);
      expect(contents.reduce((sum, content) => sum + content.length, 0)).toBe(
        accounting.charsApplied,
      );
      expect(contents[0]).toBe(baselineByChannel.knowledge);
      expect(contents).toHaveLength(2);
    } finally {
      endTurnInjectionBudget(turnId);
    }
  });

  it("does not invent charges for empty blocks, disabled flags, or a killed turn", async () => {
    const cases = [
      {
        turnId: "fp-p2-06-empty",
        assembler: createThreeChannelAssembler([]).assembler,
        flags,
        cfg: undefined,
      },
      {
        turnId: "fp-p2-06-flags-off",
        assembler: createThreeChannelAssembler().assembler,
        flags: {
          "runtime.contextBlock.working_memory.enabled": false,
          "runtime.contextBlock.tool_registry.enabled": false,
        },
        cfg: undefined,
      },
      {
        turnId: "fp-p2-06-killed",
        assembler: createThreeChannelAssembler().assembler,
        flags,
        cfg: { runtime: { contextEnhancement: { killSwitch: true } } },
      },
    ];

    for (const testCase of cases) {
      try {
        const result = await testCase.assembler.assemble(
          {
            session_id: sessionId,
            turnId: testCase.turnId,
            ...(testCase.cfg ? { cfg: testCase.cfg } : {}),
          },
          { existing_output: [{ role: "user" as const, content: "next" }] },
          testCase.flags,
        );
        expect(appendedContents(result.output)).toEqual([]);
        const ledger = getTurnInjectionBudget(testCase.turnId);
        expect(ledger?.entries).toEqual([]);
        expect(summarizeTurnInjection(ledger!).byChannel).toEqual({});
      } finally {
        endTurnInjectionBudget(testCase.turnId);
      }
    }
  });

  it("keeps the legacy private 2000-character budget when turnId is absent", async () => {
    const { assembler } = createThreeChannelAssembler();
    const initial = [{ role: "user" as const, content: "next" }];
    const result = await assembler.assemble(
      { session_id: sessionId },
      { existing_output: initial },
      flags,
    );

    const contents = appendedContents(result.output, initial.length);
    expect(contents).toHaveLength(3);
    expect(contents.reduce((sum, content) => sum + content.length, 0)).toBeLessThanOrEqual(
      KNOWLEDGE_INJECTION_CHAR_BUDGET,
    );
    expect(getTurnInjectionBudget("undefined")).toBeUndefined();
  });
});


describe("internal context-ladder assembler wiring", () => {
  const knowledgeBlock = {
    block_id: "knowledge:role-memory:subagent",
    block_type: "knowledge" as const,
    source_system: "role-memory" as const,
    session_id: "agent:alpha:subagent:child",
    presence: { always_on: false, background: true, heat: 0 },
    entities: [],
    valid_at: new Date("2026-10-01T00:00:00.000Z"),
    mutability: "system_managed" as const,
    summary: "Role memory knowledge",
    full_content: "Role memory knowledge",
    compression_depth: 0 as const,
    entity_extraction_status: "empty" as const,
  };
  const workingMemoryBlock = {
    block_id: "working-memory:main",
    block_type: "working_memory" as const,
    source_system: "working-memory" as const,
    session_id: "main",
    presence: { always_on: false, background: true, heat: 100 },
    entities: [],
    valid_at: new Date("2026-10-01T00:00:00.000Z"),
    mutability: "system_managed" as const,
    summary: "Recent actions",
    full_content: JSON.stringify({
      actions: [
        { tool: "write", result_summary: "Created handler", significance: "high" },
      ],
    }),
    compression_depth: 0 as const,
    entity_extraction_status: "empty" as const,
  };
  const ladderFlags = {
    "runtime.contextBlock.role_memory.enabled": true,
    "runtime.contextBlock.working_memory.enabled": true,
    "runtime.contextBlock.tool_registry.enabled": false,
  } as const;

  it("keeps the ordinary two-channel path when contextLadder is omitted", async () => {
    const query = vi.fn(async (params: {
      block_types?: readonly string[];
      source_systems?: readonly string[];
    }) =>
      [knowledgeBlock, workingMemoryBlock].filter(
        (block) =>
          (!params.block_types || params.block_types.includes(block.block_type)) &&
          (!params.source_systems || params.source_systems.includes(block.source_system)),
      ),
    );
    const assembler = new Assembler({ workingMemoryStore: { query, upsert: vi.fn() } });
    const messages = [{ role: "user" as const, content: "next" }];

    const result = await assembler.assemble(
      { session_id: "agent:alpha:subagent:child" },
      { existing_output: messages },
      ladderFlags,
    );

    expect(result.context_ladder).toBeUndefined();
    expect(JSON.stringify(result.output)).toContain("## Knowledge");
    expect(JSON.stringify(result.output)).toContain("## Recent Actions");
  });

  it("runs the explicit ladder under pressure and uses only active blocks", async () => {
    const query = vi.fn(async (params: {
      block_types?: readonly string[];
      source_systems?: readonly string[];
    }) =>
      [knowledgeBlock, workingMemoryBlock].filter(
        (block) =>
          (!params.block_types || params.block_types.includes(block.block_type)) &&
          (!params.source_systems || params.source_systems.includes(block.source_system)),
      ),
    );
    const assembler = new Assembler({ workingMemoryStore: { query, upsert: vi.fn() } });
    const messages = [{ role: "user" as const, content: "next" }];

    const result = await assembler.assemble(
      {
        session_id: "agent:alpha:subagent:child",
        contextLadder: {
          enabled: true,
          tokenBudget: 4000,
          mode: "pressure",
          heatThreshold: 1,
        },
      },
      { existing_output: messages },
      ladderFlags,
    );

    expect(result.context_ladder).toEqual({
      mode: "pressure",
      activeBlocks: 1,
      archivedBlocks: 1,
    });
    expect(JSON.stringify(result.output)).not.toContain("## Knowledge");
    expect(JSON.stringify(result.output)).toContain("## Recent Actions");
    expect(query).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith({
      requester_session_id: "agent:alpha:subagent:child",
      session_id: "agent:alpha:subagent:child",
      source_systems: ["role-memory", "working-memory"],
      limit: 100,
    });
  });

  it("keeps active Role Memory out of the retired Compass ladder history", async () => {
    const compassBlock = {
      ...knowledgeBlock,
      block_id: "knowledge:compass:subagent",
      source_system: "compass" as const,
      valid_at: new Date("2026-10-02T00:00:00.000Z"),
      presence: { always_on: false, background: true, heat: 100 },
      full_content: "Retired Compass knowledge",
    };
    const activeRoleMemoryBlock = {
      ...knowledgeBlock,
      presence: { always_on: false, background: true, heat: 100 },
    };
    const query = vi.fn(async (params: {
      block_types?: readonly string[];
      source_systems?: readonly string[];
    }) =>
      [compassBlock, activeRoleMemoryBlock].filter(
        (block) => !params.source_systems || params.source_systems.includes(block.source_system),
      ),
    );
    const assembler = new Assembler({ workingMemoryStore: { query, upsert: vi.fn() } });

    const result = await assembler.assemble(
      {
        session_id: "agent:alpha:subagent:child",
        contextLadder: {
          enabled: true,
          tokenBudget: 2_000,
          mode: "emergency",
          heatThreshold: 1,
        },
      },
      { existing_output: [{ role: "user" as const, content: "next" }] },
      {
        "runtime.contextBlock.role_memory.enabled": true,
        "runtime.contextBlock.working_memory.enabled": false,
        "runtime.contextBlock.tool_registry.enabled": false,
      },
    );

    expect(JSON.stringify(result.output)).toContain("Role memory knowledge");
    expect(JSON.stringify(result.output)).not.toContain("Retired Compass knowledge");
    expect(query).toHaveBeenCalledWith({
      requester_session_id: "agent:alpha:subagent:child",
      session_id: "agent:alpha:subagent:child",
      source_systems: ["role-memory"],
      limit: 100,
    });
  });

  it("falls back to the ordinary path when the ladder fails", async () => {
    const query = vi.fn(async (params: {
      block_types?: readonly string[];
      source_systems?: readonly string[];
    }) =>
      [knowledgeBlock, workingMemoryBlock].filter(
        (block) =>
          (!params.block_types || params.block_types.includes(block.block_type)) &&
          (!params.source_systems || params.source_systems.includes(block.source_system)),
      ),
    );
    const assembler = new Assembler({
      workingMemoryStore: { query, upsert: vi.fn() },
      applyContextLadder: vi.fn(() => {
        throw new Error("ladder fixture failure");
      }),
    });
    const messages = [{ role: "user" as const, content: "next" }];

    const result = await assembler.assemble(
      {
        session_id: "agent:alpha:subagent:child",
        contextLadder: {
          enabled: true,
          tokenBudget: 4000,
          mode: "pressure",
        },
      },
      { existing_output: messages },
      ladderFlags,
    );

    expect(result.context_ladder).toBeUndefined();
    expect(result.context_ladder_error).toBe("ladder fixture failure");
    expect(JSON.stringify(result.output)).toContain("## Knowledge");
    expect(JSON.stringify(result.output)).toContain("## Recent Actions");
  });
});
