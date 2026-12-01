// @vitest-environment node
import { DatabaseSync } from "node:sqlite";
import fsSync, {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  readdirSync,
  readFileSync,
  existsSync,
} from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { BlockStore } from "../../openclaw_runtime/src/context-engine/block-store";
import { writeContext } from "../../openclaw_runtime/src/context-engine/tools/context-write-tool";
import { OPENCLAW_STATE_SCHEMA_SQL } from "../../openclaw_runtime/src/state/openclaw-state-schema.generated";
import {
  CONTEXT_UPDATE_LIMITS,
  createSessionContextUpdateSourceReader,
  type ContextUpdateAuthority,
  type ContextUpdateExecution,
  type ContextUpdateIdentity,
  type ContextUpdatePin,
  type ContextUpdateRequest,
} from "../../openclaw_runtime/src/context-engine/context-update";
import {
  prepareContextArchive,
  createContextArchiveHandleForPayloadSync,
  cleanupContextArchiveArtifacts,
  stableContentHash,
  verifyContextArchiveHandle,
} from "../../openclaw_runtime/src/context-engine/registry/context-item-registry";
import { normalizeContextItem } from "../../shared/types/context-item";
import type { AutonomySessionScope, TaskId } from "../../shared/types/identity-scope";
import { SessionManager } from "../../openclaw_runtime/src/agents/sessions/session-manager";
import type { AgentMessage } from "../../openclaw_runtime/src/agents/runtime";
import type { ContextBlockWrite } from "../../openclaw_runtime/src/context-engine/block";
import {
  assertWriteRiskProfileForTool,
  requiresApproval,
  requiresFullFsDiff,
} from "../../openclaw_runtime/src/shared/tool-registration";
import {
  createContextUpdateTool,
  createDcsContextAgentTools,
} from "../../openclaw_runtime/src/agents/tools/context-agent-tools";

const roots: string[] = [],
  databases: DatabaseSync[] = [];
const records: Record<string, unknown[]> = {
  "context-edit-contract": [],
  "atomicity-and-scope": [],
  "archive-readback": [],
  "off-parity": [],
};
const scope = {
  workspaceId: "ws",
  projectId: "ws",
  sessionKey: "agent:main:c03",
  sessionGeneration: "g1",
} as AutonomySessionScope;
const initialIdentity: ContextUpdateIdentity = {
  scope,
  sessionId: "session-1",
  credential: {
    taskNodeId: "t1" as TaskId,
    sessionKey: scope.sessionKey,
    generation: "g1",
    epoch: 1,
  },
  taskRevision: 1,
};
function open(file: string) {
  const db = new DatabaseSync(file);
  db.exec(OPENCLAW_STATE_SCHEMA_SQL);
  databases.push(db);
  return { db, store: new BlockStore(db) };
}
function identityFor(
  execution: Pick<ContextUpdateExecution, "scope" | "sessionId" | "credential" | "taskRevision">,
): ContextUpdateIdentity {
  return {
    scope: execution.scope,
    sessionId: execution.sessionId,
    credential: structuredClone(execution.credential),
    taskRevision: execution.taskRevision,
  };
}
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "c03-"));
  roots.push(root);
  vi.stubEnv("OPENCLAW_CONTEXT_ARCHIVE_DIR", join(root, "archive"));
  const file = join(root, "state.sqlite"),
    { db, store } = open(file);
  const content = "negative observation: preserve the failing result";
  const item = normalizeContextItem({
    id: "ctx:c03/observation/e1",
    schemaVersion: 1,
    kind: "observation",
    lifecycleState: "active",
    source: { type: "transcript", sessionId: "session-1", entryId: "e1" },
    projection: { mode: "verbatim" },
    provenance: {},
    semantic: {
      owner: "compression-artifact",
      sourceStatus: "verified",
      verification: "verified",
      polarity: "negative",
      scope: "task:t1",
      evidenceRefs: [{ type: "tool", ref: "e1" }],
      supersedes: [],
      conflicts: [],
      sourceVersion: "v1",
    },
  });
  const authority: ContextUpdateAuthority = {
    scope,
    sessionId: "session-1",
    credential: {
      taskNodeId: "t1" as TaskId,
      sessionKey: scope.sessionKey,
      generation: "g1",
      epoch: 1,
    },
    taskRevision: 1,
    permission: {
      allowed: true,
      decisionRef: "decision-1",
      policyDigest: "policy-1",
      revocationEpoch: "epoch-1",
    },
    sources: [{ item, content, revision: "r1", editable: true }],
  };
  const pin: ContextUpdatePin = {
    itemId: item.id,
    revision: "r1",
    digest: stableContentHash(content),
    offset: 0,
    length: content.length,
  };
  const execution: ContextUpdateExecution = {
    scope,
    sessionId: "session-1",
    role: "implementer",
    credential: structuredClone(authority.credential),
    taskRevision: authority.taskRevision,
    now: () => 1000,
    effectiveFromModelCall: {
      run: {
        runId: "run-1",
        scope: { workspaceId: "ws", projectId: "ws", sessionKey: scope.sessionKey },
      } as ContextUpdateExecution["effectiveFromModelCall"]["run"],
      callId: "call-2",
      modelCallIndex: 2,
    },
    readAuthority: (pins) => ({
      ...authority,
      sources: pins
        .map((pin) => authority.sources.find((source) => source.item.id === pin.itemId)!)
        .filter(Boolean),
    }),
  };
  let sequence = 0;
  const request = (fields: Record<string, unknown> = {}): ContextUpdateRequest => {
    const view = store.readContextUpdateView(identityFor(execution));
    return {
      operationId: "op-" + ++sequence,
      baseRevision: view.revision,
      baseDigest: view.digest,
      operation: "keep_exact",
      pins: [pin],
      ...fields,
    } as ContextUpdateRequest;
  };
  const rows = () => ({
    heads: db.prepare("SELECT * FROM context_projection_heads").all(),
    revisions: db.prepare("SELECT * FROM context_projection_revisions").all(),
    notes: db.prepare("SELECT * FROM context_blocks WHERE block_type='notes'").all(),
  });
  return {
    root,
    file,
    db,
    store,
    authority,
    execution,
    pin,
    request,
    rows,
    identity: () => identityFor(execution),
  };
}
afterEach(() => {
  vi.restoreAllMocks();
  for (const db of databases.splice(0)) {
    try {
      db.close();
    } catch {
      /* Restart test already closed it. */
    }
  }
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  vi.unstubAllEnvs();
});
async function legacyNotes(f: ReturnType<typeof fixture>, content: string) {
  const existing = await f.store.query({
    requester_session_id: "session-1",
    session_id: "session-1",
    block_types: ["notes"],
  });
  return writeContext({
    operation: "replace",
    content,
    role: "implementer",
    sessionId: "session-1",
    existingBlock: existing[0],
    contextBlockSink: async (writes) =>
      Promise.all(writes.map((write) => f.store.upsert(write.block, write.admission))),
  });
}
afterAll(() => {
  const output = process.env.CLAWX_C03_OUTPUT;
  if (!output) return;
  mkdirSync(output, { recursive: true });
  for (const [name, observations] of Object.entries(records))
    writeFileSync(
      join(output, name + ".json"),
      JSON.stringify({ driven_by: "agent", observations }, null, 2),
    );
});

describe("C03 existing-owner atomic context edits", () => {
  it("uses a full-source digest for a valid partial selector on a hashed item", async () => {
    const f = fixture();
    const source = f.authority.sources[0]!;
    source.item = normalizeContextItem({
      ...source.item,
      contentHash: stableContentHash(source.content),
    });
    const pin = { ...f.pin, offset: 9, length: 12 };
    const result = await f.store.applyContextUpdate(
      f.request({ operation: "offload", pins: [pin] }),
      f.execution,
    );
    expect(result).toMatchObject({ accepted: true });
    const view = f.store.readContextUpdateView(f.identity());
    const archive = await verifyContextArchiveHandle(view.projection.items[0]!.archiveHandle!);
    expect(archive).toMatchObject({
      ok: true,
      payload: { pin, content: source.content.slice(9, 21) },
    });
    records["archive-readback"]!.push({
      scenario: "hashed-partial-selector",
      result,
      digestScope: "full-source",
      pin,
    });
  });
  it.each([false, true])(
    "checks the logical owner of a fresh-generation legacy write, generationOnly=%s",
    async (generationOnly) => {
      const f = fixture();
      expect(
        await f.store.applyContextUpdate(f.request({ operation: "offload" }), f.execution),
      ).toMatchObject({ accepted: true });
      const unlink = vi.spyOn(fsSync, "unlinkSync").mockImplementation(() => {
        throw new Error("busy");
      });
      await expect(
        f.store.deleteBySession(generationOnly ? f.execution.sessionId : scope.sessionKey, {
          generationOnly,
        }),
      ).rejects.toThrow("context_archive_cleanup_failed");
      const fresh = new BlockStore(f.db, { sessionKey: scope.sessionKey });
      const result = await writeContext({
        operation: "replace",
        content: "fresh notes",
        role: "implementer",
        sessionId: "fresh-runtime-uuid",
        contextBlockSink: (writes) =>
          Promise.all(writes.map((write) => fresh.upsert(write.block, write.admission))),
      });
      expect(result).toEqual(
        generationOnly
          ? { accepted: true }
          : { accepted: false, reason: "session_cleanup_pending" },
      );
      unlink.mockRestore();
      await f.store.deleteBySession(generationOnly ? f.execution.sessionId : scope.sessionKey, {
        generationOnly,
      });
      records["atomicity-and-scope"]!.push({
        scenario: "fresh-generation-legacy-write",
        generationOnly,
        result,
      });
    },
  );
  it.each([false, true])(
    "binds revision zero to caller-observed notes, fresh owner=%s",
    async (freshOwner) => {
      const f = fixture(),
        other = open(f.file);
      expect((await legacyNotes(f, "notes A")).accepted).toBe(true);
      if (freshOwner) {
        expect((await f.store.applyContextUpdate(f.request(), f.execution)).accepted).toBe(true);
        f.authority.credential.epoch++;
        f.authority.taskRevision++;
        f.execution.credential = structuredClone(f.authority.credential);
        f.execution.taskRevision = f.authority.taskRevision;
      }
      const base = f.store.readContextUpdateView(f.identity());
      expect(base.revision).toBe(0);
      expect(base.projection.notes?.content).toBe("notes A");
      const stale: ContextUpdateRequest = {
        operationId: "stale-notes",
        baseRevision: base.revision,
        baseDigest: base.digest,
        operation: "note_replace",
        content: "stale replacement",
      };
      expect((await legacyNotes({ ...f, store: other.store }, "notes B")).accepted).toBe(true);
      const result = await f.store.applyContextUpdate(stale, f.execution);
      expect(result).toEqual({ accepted: false, reason: "revision_conflict" });
      expect(f.store.readContextUpdateView(f.identity()).projection.notes?.content).toBe("notes B");
      records["atomicity-and-scope"]!.push({
        scenario: "initial-notes-cas",
        freshOwner,
        base,
        result,
      });
    },
  );
  it("retains revision zero before the first legacy notes replacement", async () => {
    const f = fixture();
    expect((await legacyNotes(f, "original before C03")).accepted).toBe(true);
    const original = f.rows().notes[0]!;
    const empty = f.store.readContextUpdateView(initialIdentity);
    const first: ContextUpdateRequest = {
      operationId: "first-replace",
      baseRevision: 0,
      baseDigest: empty.digest,
      operation: "note_replace",
      content: "new content",
    };
    expect((await f.store.applyContextUpdate(first, f.execution)).accepted).toBe(true);
    const initial = f.store.readContextUpdateView(initialIdentity, 0);
    expect(initial.projection.notes).toEqual({
      blockId: original.block_id,
      content: "original before C03",
    });
    f.db.close();
    const reopened = open(f.file);
    const view = reopened.store.readContextUpdateView(initialIdentity);
    const restored = await reopened.store.applyContextUpdate(
      {
        operationId: "restore-initial",
        baseRevision: view.revision,
        baseDigest: view.digest,
        operation: "restore",
        restoreRevision: 0,
      },
      f.execution,
    );
    expect(restored.accepted).toBe(true);
    const notes = await reopened.store.query({
      requester_session_id: f.execution.sessionId,
      block_types: ["notes"],
    });
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({
      block_id: original.block_id,
      full_content: "original before C03",
    });
    expect(reopened.store.readContextUpdateView(initialIdentity, 1).projection.notes?.content).toBe(
      "new content",
    );
    records["atomicity-and-scope"]!.push({ initial, restored, notes });
  });
  it("restores historical notes after an empty revision and notes recreation", async () => {
    const f = fixture();
    expect((await f.store.applyContextUpdate(f.request(), f.execution)).accepted).toBe(true);
    const emptyRevision = f.store.readContextUpdateView(initialIdentity).revision;
    const replace = (operationId: string, content: string) => {
      const view = f.store.readContextUpdateView(initialIdentity);
      return f.store.applyContextUpdate(
        {
          operationId,
          baseRevision: view.revision,
          baseDigest: view.digest,
          operation: "note_replace",
          content,
        },
        f.execution,
      );
    };
    const restore = (operationId: string, restoreRevision: number) => {
      const view = f.store.readContextUpdateView(initialIdentity);
      return f.store.applyContextUpdate(
        {
          operationId,
          baseRevision: view.revision,
          baseDigest: view.digest,
          operation: "restore",
          restoreRevision,
        },
        f.execution,
      );
    };
    expect((await replace("notes-A", "A")).accepted).toBe(true);
    const revisionA = f.store.readContextUpdateView(initialIdentity);
    expect((await restore("empty", emptyRevision)).accepted).toBe(true);
    expect((await replace("notes-B", "B")).accepted).toBe(true);
    const revisionB = f.store.readContextUpdateView(initialIdentity);
    expect(revisionB.projection.notes?.blockId).not.toBe(revisionA.projection.notes?.blockId);
    f.db.exec(
      "CREATE TRIGGER refuse_restore BEFORE INSERT ON context_projection_revisions BEGIN SELECT RAISE(ABORT, 'rollback_restore'); END",
    );
    const before = f.rows();
    expect((await restore("restore-A", revisionA.revision)).accepted).toBe(false);
    expect(f.rows()).toEqual(before);
    f.db.exec("DROP TRIGGER refuse_restore");
    const restored = await restore("restore-A", revisionA.revision);
    expect(restored.accepted).toBe(true);
    expect(f.rows().notes).toHaveLength(1);
    expect(f.rows().notes[0]).toMatchObject({
      block_id: revisionA.projection.notes!.blockId,
      full_content: "A",
    });
    expect(f.store.readContextUpdateView(initialIdentity, revisionB.revision)).toEqual(revisionB);
    records["atomicity-and-scope"]!.push({ revisionA, revisionB, restored, notes: f.rows().notes });
  });
  it.each(["revision", "revoked", "missing"] as const)(
    "replays committed outcomes after source %s without consuming sources again",
    async (change) => {
      const f = fixture();
      const view = f.store.readContextUpdateView(initialIdentity);
      const note: ContextUpdateRequest = {
        operationId: "original-note",
        baseRevision: view.revision,
        baseDigest: view.digest,
        operation: "note_replace",
        content: "retained note",
      };
      const noteReceipt = await f.store.applyContextUpdate(note, f.execution);
      expect(noteReceipt.accepted).toBe(true);
      const request = f.request({ operation: change === "revision" ? "keep_exact" : "offload" });
      const receipt = await f.store.applyContextUpdate(request, f.execution);
      expect(receipt.accepted).toBe(true);
      const saved = f.rows();
      f.db.close();
      const reopened = open(f.file);
      if (change === "revision") f.authority.sources[0]!.revision = "r2";
      if (change === "revoked") f.authority.sources[0]!.editable = false;
      if (change === "missing") f.authority.sources = [];
      const prepare = vi.fn(prepareContextArchive);
      const verify = vi.fn(verifyContextArchiveHandle);
      f.execution.archive = { prepare, verify };
      const replayed = await reopened.store.applyContextUpdate(request, f.execution);
      const noteReplayed = await reopened.store.applyContextUpdate(note, f.execution);
      expect(replayed).toEqual(receipt);
      expect(noteReplayed).toEqual(noteReceipt);
      expect(
        await reopened.store.applyContextUpdate({ ...note, content: "different" }, f.execution),
      ).toEqual({ accepted: false, reason: "operation_id_conflict" });
      expect(prepare).not.toHaveBeenCalled();
      expect(verify).not.toHaveBeenCalled();
      const after = {
        heads: reopened.db.prepare("SELECT * FROM context_projection_heads").all(),
        revisions: reopened.db.prepare("SELECT * FROM context_projection_revisions").all(),
        notes: reopened.db.prepare("SELECT * FROM context_blocks WHERE block_type='notes'").all(),
      };
      expect(after).toEqual(saved);
      f.authority.permission.allowed = false;
      expect(await reopened.store.applyContextUpdate(request, f.execution)).toEqual({
        accepted: false,
        reason: "permission_denied",
      });
      f.authority.permission.allowed = true;
      f.authority.credential.epoch++;
      expect(await reopened.store.applyContextUpdate(request, f.execution)).toEqual({
        accepted: false,
        reason: "execution_task_changed",
      });
      f.authority.credential.epoch--;
      f.authority.scope = { ...scope, sessionGeneration: "other-generation" };
      expect((await reopened.store.applyContextUpdate(request, f.execution)).accepted).toBe(false);
      records["context-edit-contract"]!.push({
        change,
        receipt,
        replayed,
        noteReceipt,
        noteReplayed,
        before: saved,
        after,
        archivePrepareCalls: prepare.mock.calls.length,
        archiveVerifyCalls: verify.mock.calls.length,
      });
    },
  );
  it("deletes owner-key and UUID generations through the Main cascade while preserving another session", async () => {
    const f = fixture();
    const retainedArchives = [];
    for (const generation of ["g1", "g2"]) {
      const nextScope = { ...scope, sessionGeneration: generation };
      const authority = {
        ...f.authority,
        scope: nextScope,
        sessionId: "uuid-" + generation,
        credential: { ...f.authority.credential, generation },
        sources: [
          {
            ...structuredClone(f.authority.sources[0]!),
            item: {
              ...structuredClone(f.authority.sources[0]!.item),
              source: { ...f.authority.sources[0]!.item.source, sessionId: "uuid-" + generation },
            },
          },
        ],
      };
      const execution = {
        ...f.execution,
        scope: nextScope,
        sessionId: authority.sessionId,
        credential: authority.credential,
        readAuthority: (pins: readonly ContextUpdatePin[]) => ({
          ...authority,
          sources: pins.length ? authority.sources : [],
        }),
      };
      const view = f.store.readContextUpdateView(identityFor(execution));
      expect(
        (
          await f.store.applyContextUpdate(
            {
              operationId: generation,
              baseRevision: 0,
              baseDigest: view.digest,
              operation: "note_replace",
              content: generation,
            },
            execution,
          )
        ).accepted,
      ).toBe(true);
      const notesView = f.store.readContextUpdateView(identityFor(execution));
      expect(
        (
          await f.store.applyContextUpdate(
            {
              operationId: "offload-" + generation,
              baseRevision: notesView.revision,
              baseDigest: notesView.digest,
              operation: "offload",
              pins: [f.pin],
            },
            execution,
          )
        ).accepted,
      ).toBe(true);
      retainedArchives.push(
        f.store.readContextUpdateView(identityFor(execution)).projection.items[0]!.archiveHandle!,
      );
    }
    const otherScope = {
      ...scope,
      sessionKey: "other-owner" as AutonomySessionScope["sessionKey"],
    };
    const otherAuthority = {
      ...f.authority,
      scope: otherScope,
      sessionId: "other-uuid",
      credential: { ...f.authority.credential, sessionKey: otherScope.sessionKey },
    };
    const other = {
      ...f.execution,
      scope: otherScope,
      sessionId: otherAuthority.sessionId,
      credential: otherAuthority.credential,
      effectiveFromModelCall: {
        ...f.execution.effectiveFromModelCall,
        run: {
          ...f.execution.effectiveFromModelCall.run,
          scope: {
            ...f.execution.effectiveFromModelCall.run.scope,
            sessionKey: otherScope.sessionKey,
          },
        },
      },
      readAuthority: () => ({ ...otherAuthority, sources: [] }),
    };
    expect(
      (
        await f.store.applyContextUpdate(
          {
            operationId: "other",
            baseRevision: 0,
            baseDigest: f.store.readContextUpdateView(identityFor(other)).digest,
            operation: "note_replace",
            content: "preserve",
          },
          other,
        )
      ).accepted,
    ).toBe(true);
    vi.doMock("../../openclaw_runtime/src/state/openclaw-state-db", () => ({
      openOpenClawStateDatabase: () => ({ db: f.db }),
    }));
    vi.doMock("../../electron/services/knowledge-api", () => ({
      resolveHostOpenClawStateDir: () => f.root,
    }));
    vi.doMock("../../electron/utils/paths", () => ({
      getOpenClawRuntimeDir: () => join(f.root, "no-runtime"),
    }));
    vi.doMock("../../electron/utils/logger", () => ({ logger: { warn: vi.fn() } }));
    try {
      const { runHostSessionDerivativeCascade } =
        await import("../../electron/services/session-cascade-delete");
      const held = f.rows();
      const unlink = fsSync.unlinkSync;
      const refusal = vi.spyOn(fsSync, "unlinkSync").mockImplementation((file) => {
        if (String(file).includes("uuid-g1")) throw new Error("archive_busy");
        return unlink(file);
      });
      const failedCleanup = await runHostSessionDerivativeCascade(scope.sessionKey, "uuid-g2");
      expect(failedCleanup.success).toBe(false);
      expect(failedCleanup.retryable).toBe(true);
      expect(f.rows().heads).toHaveLength(1);
      expect(f.rows().notes).toHaveLength(1);
      expect(
        f.db
          .prepare(
            "SELECT session_id FROM context_projection_cleanup WHERE session_key=? ORDER BY session_id",
          )
          .all(scope.sessionKey),
      ).toEqual([{ session_id: "uuid-g1" }, { session_id: "uuid-g2" }]);
      refusal.mockRestore();
      const retryConnection = open(f.file);
      expect(
        retryConnection.db
          .prepare("SELECT DISTINCT session_id FROM context_projection_cleanup WHERE session_key=?")
          .all(scope.sessionKey),
      ).toHaveLength(2);
      const report = await runHostSessionDerivativeCascade(scope.sessionKey, "uuid-g1");
      expect(report.success).toBe(true);
      for (const handle of retainedArchives)
        expect(await verifyContextArchiveHandle(handle)).toMatchObject({
          ok: false,
          reason: "missing",
        });
      expect(
        f.db.prepare("SELECT DISTINCT session_key FROM context_projection_revisions").all(),
      ).toEqual([{ session_key: otherScope.sessionKey }]);
      expect(
        f.db.prepare("SELECT DISTINCT session_key FROM context_projection_heads").all(),
      ).toEqual([{ session_key: otherScope.sessionKey }]);
      expect(f.rows().notes).toHaveLength(1);
      expect(f.rows().notes[0]).toMatchObject({
        session_id: "other-uuid",
        full_content: "preserve",
      });
      expect(await f.store.deleteBySession("other-uuid")).toMatchObject({ remaining: 0 });
      expect(f.rows()).toEqual({ heads: [], revisions: [], notes: [] });
      expect(f.db.prepare("SELECT * FROM context_projection_cleanup").all()).toEqual([]);
      records["atomicity-and-scope"]!.push({
        before: held,
        failedCleanup,
        retainedArchives,
        cascade: report,
        final: f.rows(),
      });
    } finally {
      vi.doUnmock("../../openclaw_runtime/src/state/openclaw-state-db");
      vi.doUnmock("../../electron/services/knowledge-api");
      vi.doUnmock("../../electron/utils/paths");
      vi.doUnmock("../../electron/utils/logger");
    }
  });
  it("keeps archive bytes on SQL rollback and resumes committed cleanup after restart", async () => {
    const f = fixture();
    expect((await legacyNotes(f, "preserved until commit")).accepted).toBe(true);
    const request = f.request({ operation: "offload" });
    expect((await f.store.applyContextUpdate(request, f.execution)).accepted).toBe(true);
    const handle =
      f.store.readContextUpdateView(initialIdentity).projection.items[0]!.archiveHandle!;
    const before = f.rows();
    const owned = f.db.prepare("SELECT * FROM context_projection_cleanup").all();
    f.db.exec(
      "CREATE TRIGGER refuse_session_delete BEFORE DELETE ON context_projection_heads BEGIN SELECT RAISE(ABORT, 'delete_failed'); END",
    );
    await expect(f.store.deleteBySession(scope.sessionKey)).rejects.toThrow("delete_failed");
    expect(f.rows()).toEqual(before);
    expect(f.db.prepare("SELECT * FROM context_projection_cleanup").all()).toEqual(owned);
    expect(await verifyContextArchiveHandle(handle)).toMatchObject({ ok: true });
    f.db.exec("DROP TRIGGER refuse_session_delete");
    const unlink = vi.spyOn(fsSync, "unlinkSync").mockImplementation(() => {
      throw new Error("archive_busy");
    });
    await expect(f.store.deleteBySession(scope.sessionKey)).rejects.toThrow(
      "context_archive_cleanup_failed",
    );
    expect(f.rows()).toEqual({ heads: [], revisions: [], notes: [] });
    const pending = f.db.prepare("SELECT * FROM context_projection_cleanup").all();
    expect(pending).toEqual(owned.map((row) => ({ ...row, state: "pending" })));
    expect(await f.store.applyContextUpdate(request, f.execution)).toEqual({
      accepted: false,
      reason: "session_cleanup_pending",
    });
    expect(await legacyNotes(f, "must not recreate")).toEqual({
      accepted: false,
      reason: "session_cleanup_pending",
    });
    expect(
      await f.store.upsert(
        {
          block_id: "direct-recreate",
          block_type: "notes",
          source_system: "agent-notes",
          session_id: scope.sessionKey,
          mutability: "agent_writable",
          presence: { always_on: false },
          entities: [],
          valid_at: new Date(),
          compression_depth: 0,
          entity_extraction_status: "empty",
          summary: "notes",
        },
        { write_origin: "context_write" },
      ),
    ).toEqual({ accepted: false, reason: "session_cleanup_pending" });
    unlink.mockRestore();
    f.db.close();
    const reopened = open(f.file);
    expect(await reopened.store.deleteBySession(f.execution.sessionId)).toEqual({
      deleted: 0,
      remaining: 0,
    });
    expect(reopened.db.prepare("SELECT * FROM context_projection_cleanup").all()).toEqual([]);
    expect(await verifyContextArchiveHandle(handle)).toMatchObject({
      ok: false,
      reason: "missing",
    });
    records["atomicity-and-scope"]!.push({
      before,
      pending,
      archive: handle,
      retryBy: f.execution.sessionId,
    });
  });
  it("preserves historical archive bytes after repeated offload and interrupted preparation", async () => {
    const f = fixture();
    expect(
      (await f.store.applyContextUpdate(f.request({ operation: "offload" }), f.execution)).accepted,
    ).toBe(true);
    const historical = f.store.readContextUpdateView(initialIdentity),
      handle = historical.projection.items[0]!.archiveHandle!;
    const firstFile = join(
      f.root,
      "archive",
      f.execution.sessionId,
      decodeURIComponent(handle.uri.split("/").at(-1)!),
    );
    const bytes = readFileSync(firstFile);
    expect((await f.store.applyContextUpdate(f.request(), f.execution)).accepted).toBe(true);
    const originalWrite = fsSync.writeFileSync;
    vi.spyOn(fsSync, "writeFileSync").mockImplementationOnce((target) => {
      originalWrite(target, "partial bytes");
      throw new Error("interrupted_write");
    });
    const failed = await f.store.applyContextUpdate(
      f.request({ operation: "offload" }),
      f.execution,
    );
    expect(failed.accepted).toBe(false);
    expect(readFileSync(firstFile)).toEqual(bytes);
    expect(await verifyContextArchiveHandle(handle)).toMatchObject({ ok: true });
    expect(readdirSync(join(f.root, "archive", f.execution.sessionId))).toHaveLength(1);
    const request = f.request({ operation: "offload" });
    const success = await f.store.applyContextUpdate(request, f.execution);
    expect(success.accepted).toBe(true);
    const current = f.store.readContextUpdateView(initialIdentity);
    expect(current.projection.items[0]!.archiveHandle!.uri).not.toBe(handle.uri);
    const files = readdirSync(join(f.root, "archive", f.execution.sessionId));
    expect(await f.store.applyContextUpdate(request, f.execution)).toEqual(success);
    expect(readdirSync(join(f.root, "archive", f.execution.sessionId))).toEqual(files);
    expect(readFileSync(firstFile)).toEqual(bytes);
    records["archive-readback"]!.push({
      historical,
      failed,
      success,
      current,
      retainedBytes: readFileSync(firstFile).byteLength,
    });
  });
  it("cleans only archive final and exact pending suffixes for the deleted session", async () => {
    const f = fixture(),
      directory = join(f.root, "archive", f.execution.sessionId);
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, "orphan.context-archive.json.pending"), "interrupted");
    writeFileSync(join(directory, "complete.context-archive.json"), "{}");
    writeFileSync(join(directory, "unrelated.pending"), "keep");
    writeFileSync(join(directory, "unrelated.txt"), "keep");
    const other = join(f.root, "archive", "other");
    mkdirSync(other, { recursive: true });
    writeFileSync(join(other, "retained.context-archive.json.pending"), "keep");
    const result = await cleanupContextArchiveArtifacts({ sessionIds: [f.execution.sessionId] });
    expect(result.errors).toEqual([]);
    expect(readdirSync(directory).sort()).toEqual(["unrelated.pending", "unrelated.txt"]);
    expect(readdirSync(other)).toEqual(["retained.context-archive.json.pending"]);
    records["archive-readback"]!.push({ sessionCleanup: result, retained: readdirSync(directory) });
  });
  it("cleans losing concurrent preparations and reports cleanup errors without losing the original refusal", async () => {
    const f = fixture(),
      other = open(f.file),
      request = f.request({ operation: "offload" });
    const outcomes = await Promise.all([
      f.store.applyContextUpdate(request, f.execution),
      other.store.applyContextUpdate(request, f.execution),
    ]);
    expect(outcomes[0]).toEqual(outcomes[1]);
    expect(readdirSync(join(f.root, "archive", f.execution.sessionId))).toHaveLength(1);
    const files = readdirSync(join(f.root, "archive", f.execution.sessionId));
    f.execution.archive = {
      prepare: (input) => {
        const prepared = prepareContextArchive(input);
        return {
          ...prepared,
          discard: () => {
            throw new Error("injected_cleanup");
          },
        };
      },
      verify: async () => ({ ok: false, reason: "read_error" }),
    };
    const refused = await f.store.applyContextUpdate(
      f.request({ operation: "offload" }),
      f.execution,
    );
    expect(refused).toMatchObject({
      accepted: false,
      reason: "archive_read_error",
      cleanupFailures: [{ error: "injected_cleanup" }],
    });
    expect(readdirSync(join(f.root, "archive", f.execution.sessionId))).toHaveLength(
      files.length + 1,
    );
    const removed = await cleanupContextArchiveArtifacts({ sessionIds: [f.execution.sessionId] });
    expect(removed.errors).toEqual([]);
    records["archive-readback"]!.push({ outcomes, refused, cleanup: removed });
  });
  it("captures legacy notes in the first view and restores their text and identity", async () => {
    const f = fixture();
    expect((await legacyNotes(f, "original legacy notes")).accepted).toBe(true);
    expect((await f.store.applyContextUpdate(f.request(), f.execution)).accepted).toBe(true);
    const original = f.store.readContextUpdateView(initialIdentity);
    expect(original.projection.notes?.content).toBe("original legacy notes");
    const replace = f.request({ operation: "note_replace", content: "replacement" }) as Record<
      string,
      unknown
    >;
    delete replace.pins;
    expect((await f.store.applyContextUpdate(replace, f.execution)).accepted).toBe(true);
    const restore = f.request({
      operation: "restore",
      restoreRevision: original.revision,
    }) as Record<string, unknown>;
    delete restore.pins;
    const result = await f.store.applyContextUpdate(restore, f.execution);
    expect(result.accepted).toBe(true);
    expect(f.store.readContextUpdateView(initialIdentity).projection.notes).toEqual(
      original.projection.notes,
    );
    const notes = await f.store.query({
      requester_session_id: "session-1",
      block_types: ["notes"],
    });
    expect(notes).toHaveLength(1);
    expect(notes[0]?.full_content).toBe("original legacy notes");
    expect(notes[0]?.block_id).toBe(original.projection.notes?.blockId);
    records["atomicity-and-scope"]!.push({
      legacyNotesRestoration: result,
      original,
      ownerNotes: notes,
    });
  });
  it("rejects stale notes edits and reconciles a fresh base without changing history", async () => {
    const f = fixture();
    expect((await f.store.applyContextUpdate(f.request(), f.execution)).accepted).toBe(true);
    expect(f.store.readContextUpdateView(initialIdentity).projection.notes).toBeNull();
    const stale = f.request();
    expect((await legacyNotes(f, "new external notes")).accepted).toBe(true);
    const before = f.rows(),
      result = await f.store.applyContextUpdate(stale, f.execution);
    expect(result).toEqual({ accepted: false, reason: "revision_conflict" });
    expect(f.rows()).toEqual(before);
    const freshBase = f.store.readContextUpdateView(initialIdentity);
    expect(freshBase.projection.notes?.content).toBe("new external notes");
    const reconciled = await f.store.applyContextUpdate(f.request(), f.execution);
    expect(reconciled).toMatchObject({ accepted: true, appliedRevision: 2 });
    expect(f.store.readContextUpdateView(initialIdentity, 1).projection.notes).toBeNull();
    const restore: ContextUpdateRequest = {
      operationId: "restore-after-external-notes",
      baseRevision: 2,
      baseDigest: f.store.readContextUpdateView(initialIdentity).digest,
      operation: "restore",
      restoreRevision: 1,
    };
    expect(await f.store.applyContextUpdate(restore, f.execution)).toMatchObject({
      accepted: true,
      appliedRevision: 3,
    });
    expect(f.store.readContextUpdateView(initialIdentity).projection.notes).toBeNull();
    records["atomicity-and-scope"]!.push({
      externalNotesAfterNull: result,
      freshBase,
      reconciled,
      before,
      after: f.rows(),
    });
  });
  it("restores absent notes atomically and permits the next edit", async () => {
    const f = fixture();
    expect((await f.store.applyContextUpdate(f.request(), f.execution)).accepted).toBe(true);
    const empty = f.store.readContextUpdateView(initialIdentity);
    const replace = f.request({
      operation: "note_replace",
      content: "retained in revision history",
    }) as Record<string, unknown>;
    delete replace.pins;
    expect((await f.store.applyContextUpdate(replace, f.execution)).accepted).toBe(true);
    const withNotes = f.store.readContextUpdateView(initialIdentity);
    const restore = f.request({ operation: "restore", restoreRevision: empty.revision }) as Record<
      string,
      unknown
    >;
    delete restore.pins;
    const beforeRestore = f.rows();
    f.db.exec(
      "CREATE TRIGGER reject_absent_restore BEFORE INSERT ON context_projection_revisions BEGIN SELECT RAISE(ABORT, 'restore_failure'); END",
    );
    const failedRestore = await f.store.applyContextUpdate(restore, f.execution);
    expect(failedRestore.accepted).toBe(false);
    expect(f.rows()).toEqual(beforeRestore);
    f.db.exec("DROP TRIGGER reject_absent_restore");
    const result = await f.store.applyContextUpdate(restore, f.execution);
    expect(result.accepted).toBe(true);
    expect(f.store.readContextUpdateView(initialIdentity).projection.notes).toBeNull();
    expect(f.rows().notes).toEqual([]);
    expect(f.store.readContextUpdateView(initialIdentity, withNotes.revision)).toEqual(withNotes);
    const next = await f.store.applyContextUpdate(f.request(), f.execution);
    expect(next.accepted).toBe(true);
    records["atomicity-and-scope"]!.push({
      absentNotesRestoration: result,
      failedRestore,
      next,
      retained: f.store.readContextUpdateView(initialIdentity, withNotes.revision),
      ownerNotes: f.rows().notes,
    });
  });
  it("persists notes, semantic pins and idempotency receipts across reopening", async () => {
    const f = fixture();
    const note = { ...f.request(), operation: "note_replace", content: "agent claim" } as Record<
      string,
      unknown
    >;
    delete note.pins;
    const first = await f.store.applyContextUpdate(note, f.execution);
    expect(first.accepted).toBe(true);
    const keep = f.request(),
      second = await f.store.applyContextUpdate(keep, f.execution);
    expect(second.accepted).toBe(true);
    const view = f.store.readContextUpdateView(initialIdentity);
    expect(JSON.stringify(view.projection)).not.toContain(f.authority.sources[0]!.content);
    expect(view.projection.items[0]?.item.semantic).toEqual(f.authority.sources[0]!.item.semantic);
    const saved = f.rows();
    f.db.close();
    const reopened = open(f.file);
    expect(await reopened.store.applyContextUpdate(keep, f.execution)).toEqual(second);
    expect(
      await reopened.store.applyContextUpdate(
        { ...keep, operation: "condense", content: "different" },
        f.execution,
      ),
    ).toMatchObject({ accepted: false, reason: "operation_id_conflict" });
    expect(reopened.store.readContextUpdateView(initialIdentity)).toEqual(view);
    expect(reopened.db.prepare("SELECT * FROM context_projection_revisions").all()).toEqual(
      saved.revisions,
    );
    records["context-edit-contract"]!.push({
      first,
      second,
      reopened: reopened.store.readContextUpdateView(initialIdentity),
      notes: saved.notes,
    });
  });
  it("executes condense/offload/restore and restores history as a new revision", async () => {
    const f = fixture();
    expect((await f.store.applyContextUpdate(f.request(), f.execution)).accepted).toBe(true);
    const original = f.store.readContextUpdateView(initialIdentity);
    expect(
      (
        await f.store.applyContextUpdate(
          f.request({ operation: "condense", content: "failure remains unresolved" }),
          f.execution,
        )
      ).accepted,
    ).toBe(true);
    const offload = await f.store.applyContextUpdate(
      f.request({ operation: "offload" }),
      f.execution,
    );
    expect(offload.accepted).toBe(true);
    const archived = f.store.readContextUpdateView(initialIdentity).projection.items[0]!;
    expect(archived.mode).toBe("index_only");
    expect(archived).not.toHaveProperty("text");
    const readback = await verifyContextArchiveHandle(archived.archiveHandle!);
    expect(readback.ok).toBe(true);
    if (readback.ok)
      expect((readback.payload as { content: string }).content).toBe(
        f.authority.sources[0]!.content,
      );
    expect(
      (await f.store.applyContextUpdate(f.request({ operation: "restore" }), f.execution)).accepted,
    ).toBe(true);
    const rollback = f.request({
      operation: "restore",
      restoreRevision: original.revision,
    }) as Record<string, unknown>;
    delete rollback.pins;
    const restored = await f.store.applyContextUpdate(rollback, f.execution);
    expect(restored.accepted).toBe(true);
    expect(f.store.readContextUpdateView(initialIdentity).projection).toEqual(original.projection);
    expect(f.store.readContextUpdateView(initialIdentity, original.revision)).toEqual(original);
    expect(f.db.prepare("SELECT COUNT(*) AS n FROM context_projection_revisions").get()).toEqual({
      n: 5,
    });
    records["archive-readback"]!.push({
      offload,
      readback,
      restored,
      original,
      current: f.store.readContextUpdateView(initialIdentity),
    });
  });
  it("competing connections with the same base publish only one revision", async () => {
    const f = fixture(),
      other = open(f.file),
      one = f.request(),
      two = { ...one, operationId: "other" };
    const outcomes = await Promise.all([
      f.store.applyContextUpdate(one, f.execution),
      other.store.applyContextUpdate(two, f.execution),
    ]);
    expect(outcomes.filter((outcome) => outcome.accepted)).toHaveLength(1);
    expect(outcomes.filter((outcome) => !outcome.accepted)).toEqual([
      { accepted: false, reason: "revision_conflict" },
    ]);
    expect(f.store.readContextUpdateView(initialIdentity).revision).toBe(1);
    records["atomicity-and-scope"]!.push({ outcomes, rows: f.rows() });
  });
  it.each(["write", "verify", "commit"] as const)(
    "leaves no half publication after archive %s failure",
    async (phase) => {
      const f = fixture(),
        before = f.rows();
      if (phase === "commit")
        f.db.exec(
          "CREATE TRIGGER reject_projection BEFORE INSERT ON context_projection_heads BEGIN SELECT RAISE(ABORT, 'injected_commit'); END",
        );
      f.execution.archive = {
        prepare: (input) => {
          if (phase === "write") throw new Error("injected_write");
          return prepareContextArchive(input);
        },
        verify: async (handle) =>
          phase === "verify"
            ? { ok: false, reason: "checksum_mismatch" }
            : verifyContextArchiveHandle(handle),
      };
      const result = await f.store.applyContextUpdate(
        f.request({ operation: "offload" }),
        f.execution,
      );
      expect(result.accepted).toBe(false);
      expect(f.rows()).toEqual(before);
      const directory = join(f.root, "archive", f.execution.sessionId);
      const remainingArchives = existsSync(directory) ? readdirSync(directory) : [];
      expect(remainingArchives).toEqual([]);
      records["atomicity-and-scope"]!.push({
        phase,
        result,
        before,
        after: f.rows(),
        remainingArchives,
      });
    },
  );
  it("rolls back notes when projection publication fails", async () => {
    const f = fixture();
    f.db.exec(
      "CREATE TRIGGER reject_receipt BEFORE INSERT ON context_projection_revisions BEGIN SELECT RAISE(ABORT, 'receipt_failure'); END",
    );
    const request = f.request({ operation: "note_replace", content: "must roll back" }) as Record<
      string,
      unknown
    >;
    delete request.pins;
    const before = f.rows(),
      result = await f.store.applyContextUpdate(request, f.execution);
    expect(result.accepted).toBe(false);
    expect(f.rows()).toEqual(before);
    records["atomicity-and-scope"]!.push({ result, before, after: f.rows() });
  });
  it.each([
    "content",
    "revision",
    "permission",
    "scope",
    "generation",
    "taskRevision",
    "writer",
  ] as const)("re-reads live %s after archive preparation", async (field) => {
    const f = fixture(),
      before = f.rows();
    f.execution.archive = {
      prepare: (input) => {
        const handle = prepareContextArchive(input);
        if (field === "content") f.authority.sources[0]!.content += " changed";
        if (field === "revision") f.authority.sources[0]!.revision = "r2";
        if (field === "permission") f.authority.permission.allowed = false;
        if (field === "scope")
          f.authority.scope = {
            ...scope,
            workspaceId: "elsewhere" as AutonomySessionScope["workspaceId"],
          };
        if (field === "generation") f.authority.scope = { ...scope, sessionGeneration: "g2" };
        if (field === "taskRevision") f.authority.taskRevision++;
        if (field === "writer") f.authority.credential.epoch++;
        return handle;
      },
      verify: verifyContextArchiveHandle,
    };
    const result = await f.store.applyContextUpdate(
      f.request({ operation: "offload" }),
      f.execution,
    );
    expect(result.accepted).toBe(false);
    expect(f.rows()).toEqual(before);
    records["atomicity-and-scope"]!.push({ changedOwnerField: field, result, after: f.rows() });
  });
  it.each([
    "task",
    "facts",
    "cross-session",
    "stale",
    "expired",
    "selector",
    "authority-field",
  ] as const)("rejects %s edits", async (kind) => {
    const f = fixture();
    let request: unknown = f.request();
    if (kind === "task") f.authority.sources[0]!.item.kind = "ledger";
    if (kind === "facts") f.authority.sources[0]!.item.source.type = "memory";
    if (kind === "cross-session") f.authority.sources[0]!.item.source.sessionId = "other";
    if (kind === "stale") f.authority.sources[0]!.revision = "r2";
    if (kind === "expired") f.authority.sources[0]!.expiresAtMs = 999;
    if (kind === "selector") request = { ...f.request(), pins: [{ ...f.pin, length: 9999 }] };
    if (kind === "authority-field") request = { ...f.request(), scope };
    const before = f.rows(),
      result = await f.store.applyContextUpdate(request, f.execution);
    expect(result.accepted).toBe(false);
    expect(f.rows()).toEqual(before);
    records["context-edit-contract"]!.push({ rejected: kind, result });
  });
  it("rejects foreign archive identity even when payload matches", async () => {
    const f = fixture();
    f.execution.archive = {
      prepare: (input) => prepareContextArchive({ ...input, sessionId: "other" }),
      verify: verifyContextArchiveHandle,
    };
    const result = await f.store.applyContextUpdate(
      f.request({ operation: "offload" }),
      f.execution,
    );
    expect(result).toEqual({ accepted: false, reason: "archive_identity_mismatch" });
    expect(f.store.readContextUpdateView(initialIdentity).revision).toBe(0);
    records["archive-readback"]!.push({ result });
  });
  it("rejects oversized input and modified archive readback without publication", async () => {
    const f = fixture();
    const oversized = f.request({
      operation: "condense",
      content: "x".repeat(CONTEXT_UPDATE_LIMITS.textChars + 1),
    });
    expect((await f.store.applyContextUpdate(oversized, f.execution)).accepted).toBe(false);
    f.execution.archive = {
      prepare: prepareContextArchive,
      verify: async (handle) => {
        const result = await verifyContextArchiveHandle(handle);
        return result.ok
          ? { ...result, payload: { ...(result.payload as object), content: "corrupted" } }
          : result;
      },
    };
    const before = f.rows(),
      result = await f.store.applyContextUpdate(f.request({ operation: "offload" }), f.execution);
    expect(result).toEqual({ accepted: false, reason: "archive_payload_mismatch" });
    expect(f.rows()).toEqual(before);
    records["archive-readback"]!.push({ result, after: f.rows() });
  });
  it("refuses broken tool call/result pairs without repairing them", async () => {
    const f = fixture();
    const messages = [
      { role: "assistant", content: [{ type: "toolCall", id: "c1", name: "read", arguments: {} }] },
      {
        role: "toolResult",
        toolCallId: "different",
        toolName: "read",
        content: [{ type: "text", text: "result" }],
      },
    ] as AgentMessage[];
    const source = f.authority.sources[0]!;
    source.messages = messages;
    source.content = JSON.stringify(messages);
    source.item.source.type = "tool_call";
    const pin = {
      ...f.pin,
      digest: stableContentHash(source.content),
      length: source.content.length,
    };
    const result = await f.store.applyContextUpdate(f.request({ pins: [pin] }), f.execution);
    expect(result).toEqual({ accepted: false, reason: "tool_pair_invalid" });
    records["context-edit-contract"]!.push({ result });
  });
  it("keeps old versions at capacity and clears new tables on session deletion", async () => {
    const f = fixture();
    for (let index = 0; index < CONTEXT_UPDATE_LIMITS.revisions - 1; index++)
      expect((await f.store.applyContextUpdate(f.request(), f.execution)).accepted).toBe(true);
    const other = open(f.file);
    const lastRequest = f.request();
    const readAuthority = f.execution.readAuthority;
    let competingWriterBlocked = false;
    f.execution.readAuthority = (pins) => {
      try {
        other.db.exec("BEGIN IMMEDIATE");
        other.db.exec("ROLLBACK");
      } catch {
        competingWriterBlocked = true;
      }
      return readAuthority(pins);
    };
    const first = f.store.applyContextUpdate(lastRequest, f.execution);
    expect(competingWriterBlocked).toBe(true);
    f.execution.readAuthority = readAuthority;
    const outcomes = await Promise.all([
      first,
      other.store.applyContextUpdate(lastRequest, f.execution),
    ]);
    expect(outcomes[0]).toMatchObject({
      accepted: true,
      appliedRevision: CONTEXT_UPDATE_LIMITS.revisions,
    });
    expect(outcomes[1]).toEqual(outcomes[0]);
    expect(await other.store.applyContextUpdate(lastRequest, f.execution)).toEqual(outcomes[0]);
    const before = f.rows();
    expect(await f.store.applyContextUpdate(f.request(), f.execution)).toEqual({
      accepted: false,
      reason: "revision_capacity",
    });
    const prepare = vi.fn(prepareContextArchive);
    f.execution.archive = { prepare, verify: verifyContextArchiveHandle };
    expect(
      await f.store.applyContextUpdate(f.request({ operation: "offload" }), f.execution),
    ).toEqual({ accepted: false, reason: "revision_capacity" });
    expect(prepare).not.toHaveBeenCalled();
    expect(f.rows()).toEqual(before);
    await f.store.deleteBySession("session-1");
    expect(f.rows()).toEqual({ heads: [], revisions: [], notes: [] });
    records["atomicity-and-scope"]!.push({
      capacity: before.revisions.length,
      concurrentReplay: outcomes,
      competingWriterBlocked,
      afterDelete: f.rows(),
    });
  });
  it("reads actual SessionManager groups and rejects branch changes during archive preparation", async () => {
    const f = fixture(),
      manager = SessionManager.inMemory(f.root);
    const rootEntry = manager.appendMessage({
      role: "user",
      content: "inspect result",
      timestamp: 1,
    });
    const assistant = manager.appendMessage({
      role: "assistant",
      content: [{ type: "toolCall", id: "call-a", name: "read", arguments: {} }],
      api: "openai-responses",
      provider: "test",
      model: "test",
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      },
      stopReason: "toolUse",
      timestamp: 2,
    });
    manager.appendCustomEntry("diagnostic", { cache: "metadata" });
    manager.appendLabelChange(assistant, "bookmark");
    manager.appendSessionInfo("renamed");
    manager.appendMessage({
      role: "toolResult",
      toolCallId: "call-a",
      toolName: "read",
      content: [{ type: "text", text: "negative result" }],
      isError: false,
      timestamp: 3,
    });
    const read = createSessionContextUpdateSourceReader(manager);
    const provisional = {
      ...f.pin,
      itemId: "ctx:" + manager.getSessionId() + "/observation/" + assistant,
    };
    const source = read([provisional])[0]!;
    const pin = {
      ...provisional,
      revision: source.revision,
      digest: stableContentHash(source.content),
      length: source.content.length,
    };
    f.execution.sessionId = manager.getSessionId();
    f.authority.sessionId = manager.getSessionId();
    f.execution.readAuthority = (pins) => ({ ...f.authority, sources: read(pins) });
    const first = await f.store.applyContextUpdate(f.request({ pins: [pin] }), f.execution);
    expect(first.accepted).toBe(true);
    expect(JSON.stringify(f.store.readContextUpdateView(initialIdentity).projection)).not.toContain(
      "negative result",
    );
    f.execution.archive = {
      prepare: (input) => {
        const handle = prepareContextArchive(input);
        manager.branch(rootEntry);
        return handle;
      },
      verify: verifyContextArchiveHandle,
    };
    const before = f.rows(),
      result = await f.store.applyContextUpdate(
        f.request({ operation: "offload", pins: [pin] }),
        f.execution,
      );
    expect(result).toEqual({ accepted: false, reason: "source_missing" });
    expect(f.rows()).toEqual(before);
    const compaction = manager.appendCompaction(
      "Constraint: never publish credentials",
      rootEntry,
      10,
    );
    expect(() =>
      read([{ ...pin, itemId: "ctx:" + manager.getSessionId() + "/derived/" + compaction }]),
    ).toThrow("source_protected");
    records["atomicity-and-scope"]!.push({
      owner: "SessionManager",
      first,
      branchChanged: result,
      before,
      after: f.rows(),
    });
  });
  it.each(["task", "revision", "writer"] as const)(
    "preserves history and admits a fresh owner after %s changes",
    async (kind) => {
      const f = fixture();
      expect((await f.store.applyContextUpdate(f.request(), f.execution)).accepted).toBe(true);
      const previousIdentity = f.identity();
      const previousView = f.store.readContextUpdateView(previousIdentity);
      if (kind === "task") f.authority.credential.taskNodeId = "t2" as TaskId;
      if (kind === "revision") f.authority.taskRevision++;
      if (kind === "writer") f.authority.credential.epoch++;
      const before = f.rows();
      const stale = await f.store.applyContextUpdate(f.request(), f.execution);
      expect(stale).toEqual({ accepted: false, reason: "execution_task_changed" });
      expect(f.rows()).toEqual(before);
      f.execution.credential = structuredClone(f.authority.credential);
      f.execution.taskRevision = f.authority.taskRevision;
      expect(f.store.readContextUpdateView(f.identity()).revision).toBe(0);
      const result = await f.store.applyContextUpdate(f.request(), f.execution);
      expect(result).toMatchObject({ accepted: true, appliedRevision: 1 });
      expect(f.store.readContextUpdateView(previousIdentity)).toEqual(previousView);
      records["atomicity-and-scope"]!.push({
        ownerChangedBeforePreparation: kind,
        stale,
        result,
        previousView,
      });
    },
  );
  it.each(["task", "writer", "contractRevision"] as const)(
    "binds first publication to dispatch %s",
    async (kind) => {
      const f = fixture();
      if (kind === "task") f.authority.credential.taskNodeId = "replacement" as TaskId;
      if (kind === "writer") f.authority.credential.epoch++;
      if (kind === "contractRevision") f.authority.taskRevision++;
      const before = f.rows(),
        request = f.request();
      const stale = await f.store.applyContextUpdate(request, f.execution);
      expect(stale).toEqual({ accepted: false, reason: "execution_task_changed" });
      expect(f.rows()).toEqual(before);
      const fresh = await f.store.applyContextUpdate(request, {
        ...f.execution,
        credential: structuredClone(f.authority.credential),
        taskRevision: f.authority.taskRevision,
      });
      expect(fresh.accepted).toBe(true);
      records["atomicity-and-scope"]!.push({
        changedBeforeFirstPublication: kind,
        stale,
        fresh,
        after: f.rows(),
      });
    },
  );
  it("creates notes without overwriting a foreign legacy block ID", async () => {
    const f = fixture();
    const foreignId = "notes:agent-notes:session-1:context-update";
    await f.store.upsert(
      {
        block_id: foreignId,
        block_type: "notes",
        source_system: "agent-notes",
        session_id: "foreign",
        presence: { always_on: false },
        entities: [],
        valid_at: new Date(0),
        mutability: "agent_writable",
        summary: "## Notes",
        full_content: "foreign notes",
        compression_depth: 0,
        entity_extraction_status: "empty",
      },
      { write_origin: "context_write" },
    );
    const request = f.request({ operation: "note_replace", content: "own notes" }) as Record<
      string,
      unknown
    >;
    delete request.pins;
    const result = await f.store.applyContextUpdate(request, f.execution);
    expect(result.accepted).toBe(true);
    expect(f.store.readContextUpdateView(initialIdentity).projection.notes?.blockId).not.toBe(
      foreignId,
    );
    expect(
      f.db
        .prepare("SELECT session_id, full_content FROM context_blocks WHERE block_id = ?")
        .get(foreignId),
    ).toEqual({ session_id: "foreign", full_content: "foreign notes" });
    records["atomicity-and-scope"]!.push({ result, notes: f.rows().notes });
  });
  it("keeps default notes/read/search stable while exposing an explicit factory", async () => {
    const f = fixture();
    const options = {
      sessionId: "session-1",
      role: "implementer",
      blockStore: f.store,
      contextBlockSink: async (writes: readonly ContextBlockWrite[]) =>
        Promise.all(writes.map((write) => f.store.upsert(write.block, write.admission))),
      contextFoldingEnabled: false,
      viewToolsEnabled: false,
    };
    const write = createDcsContextAgentTools(options).find(
      (tool) => tool.name === "context_write",
    )!;
    const written = await write.execute("legacy-call", {
      operation: "replace",
      content: "legacy note",
    });
    const observe = async () => {
      const tools = createDcsContextAgentTools(options);
      const results = await Promise.all(
        ["context_read", "context_search"].map((name) =>
          tools
            .find((tool) => tool.name === name)!
            .execute(
              "legacy-read",
              name === "context_read" ? { block_type: "notes" } : { query: "legacy", limit: 4 },
            ),
        ),
      );
      return {
        names: tools.map((tool) => tool.name),
        results,
        notes: f.db.prepare("SELECT * FROM context_blocks WHERE block_type='notes'").all(),
      };
    };
    const before = await observe(),
      factory = createContextUpdateTool({ blockStore: f.store, execution: () => f.execution }),
      after = await observe();
    expect(factory.name).toBe("context_update");
    expect(() =>
      assertWriteRiskProfileForTool(factory.risk!, factory.writeRiskProfile),
    ).not.toThrow();
    expect(requiresFullFsDiff(factory.writeRiskProfile!)).toBe(true);
    expect(requiresApproval(factory.writeRiskProfile!)).toBe(true);
    expect(after).toEqual(before);
    expect(after.names).not.toContain("context_update");
    records["off-parity"]!.push({ written, before, after, factoryName: factory.name });
  });
  it.each(["user", "custom_message"] as const)(
    "keeps %s as a tool-pair boundary",
    async (boundary) => {
      const f = fixture(),
        manager = SessionManager.inMemory(f.root);
      const first = manager.appendMessage({
        role: "assistant",
        content: [{ type: "toolCall", id: "c", name: "read", arguments: {} }],
        api: "openai-responses",
        provider: "test",
        model: "test",
        usage: {
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: "toolUse",
        timestamp: 1,
      });
      if (boundary === "user")
        manager.appendMessage({ role: "user", content: "interrupt", timestamp: 2 });
      else manager.appendCustomMessageEntry("context", "interrupt", false);
      manager.appendMessage({
        role: "toolResult",
        toolCallId: "c",
        toolName: "read",
        content: [{ type: "text", text: "late result" }],
        isError: false,
        timestamp: 3,
      });
      const read = createSessionContextUpdateSourceReader(manager),
        itemId = "ctx:" + manager.getSessionId() + "/observation/" + first;
      const source = read([{ ...f.pin, itemId }])[0]!,
        pin = {
          ...f.pin,
          itemId,
          revision: source.revision,
          digest: stableContentHash(source.content),
          length: source.content.length,
        };
      f.execution.sessionId = manager.getSessionId();
      f.authority.sessionId = manager.getSessionId();
      f.execution.readAuthority = (pins) => ({ ...f.authority, sources: read(pins) });
      const result = await f.store.applyContextUpdate(f.request({ pins: [pin] }), f.execution);
      expect(result).toEqual({ accepted: false, reason: "tool_pair_invalid" });
      records["context-edit-contract"]!.push({ boundary, result });
    },
  );
  it("admits large original payload into a small offload projection", async () => {
    const f = fixture(),
      source = f.authority.sources[0]!;
    source.content = "x".repeat(400_000);
    const pin = {
      ...f.pin,
      digest: stableContentHash(source.content),
      length: source.content.length,
    };
    const result = await f.store.applyContextUpdate(
      f.request({ operation: "offload", pins: [pin] }),
      f.execution,
    );
    expect(result.accepted).toBe(true);
    const view = f.store.readContextUpdateView(initialIdentity);
    expect(JSON.stringify(view.projection).length).toBeLessThan(10_000);
    expect(
      await verifyContextArchiveHandle(view.projection.items[0]!.archiveHandle!),
    ).toMatchObject({ ok: true });
    records["archive-readback"]!.push({
      result,
      sourceBytes: Buffer.byteLength(source.content),
      projectionBytes: Buffer.byteLength(JSON.stringify(view.projection)),
    });
  });
  it("refuses item and projection byte capacity before preparing archives", async () => {
    const f = fixture(),
      template = f.authority.sources[0]!;
    f.authority.sources = Array.from({ length: CONTEXT_UPDATE_LIMITS.items + 1 }, (_, index) => ({
      ...structuredClone(template),
      item: {
        ...structuredClone(template.item),
        id: ("ctx:c03/observation/item-" + index) as typeof template.item.id,
      },
    }));
    const pins = f.authority.sources.map((source) => ({ ...f.pin, itemId: source.item.id }));
    expect(
      (await f.store.applyContextUpdate(f.request({ pins: pins.slice(0, 16) }), f.execution))
        .accepted,
    ).toBe(true);
    expect(
      (await f.store.applyContextUpdate(f.request({ pins: pins.slice(16, 32) }), f.execution))
        .accepted,
    ).toBe(true);
    const prepare = vi.fn(prepareContextArchive);
    f.execution.archive = { prepare, verify: verifyContextArchiveHandle };
    const tooMany = await f.store.applyContextUpdate(
      f.request({ operation: "offload", pins: pins.slice(32) }),
      f.execution,
    );
    expect(tooMany).toEqual({ accepted: false, reason: "projection_capacity" });
    expect(prepare).not.toHaveBeenCalled();
    // Another scope has room for items but its actual metadata exceeds the byte budget.
    const huge = fixture(),
      bigTemplate = huge.authority.sources[0]!;
    huge.authority.sources = Array.from({ length: 22 }, (_, index) => ({
      ...structuredClone(bigTemplate),
      item: {
        ...structuredClone(bigTemplate.item),
        id: ("ctx:c03/observation/large-" + index) as typeof bigTemplate.item.id,
        metadata: { diagnostic: "m".repeat(index < 6 ? 1 : 3900) },
      },
    }));
    const hugePins = huge.authority.sources.map((source) => ({
      ...huge.pin,
      itemId: source.item.id,
    }));
    expect(
      (
        await huge.store.applyContextUpdate(
          huge.request({
            operation: "condense",
            pins: hugePins.slice(0, 6),
            content: "s".repeat(CONTEXT_UPDATE_LIMITS.textChars),
          }),
          huge.execution,
        )
      ).accepted,
    ).toBe(true);
    const hugePrepare = vi.fn(prepareContextArchive);
    huge.execution.archive = { prepare: hugePrepare, verify: verifyContextArchiveHandle };
    const tooLarge = await huge.store.applyContextUpdate(
      huge.request({
        operation: "offload",
        pins: hugePins.slice(6),
      }),
      huge.execution,
    );
    expect(tooLarge).toEqual({ accepted: false, reason: "projection_too_large" });
    expect(hugePrepare).not.toHaveBeenCalled();
    records["atomicity-and-scope"]!.push({
      tooMany,
      tooLarge,
      archivePreparations: prepare.mock.calls.length + hugePrepare.mock.calls.length,
    });
  });
  it.each([false, true])(
    "refuses publication after concurrent deletion, recreated ownership=%s",
    async (recreate) => {
      const f = fixture();
      const other = open(f.file);
      let deletedHandle: Awaited<ReturnType<typeof prepareContextArchive>>["handle"] | undefined;
      f.execution.archive = {
        prepare: prepareContextArchive,
        verify: async (handle) => {
          const verified = await verifyContextArchiveHandle(handle);
          expect(verified.ok).toBe(true);
          deletedHandle = handle;
          await other.store.deleteBySession(scope.sessionKey);
          if (recreate) {
            const replacement = await other.store.applyContextUpdate(
              f.request({ operation: "offload" }),
              {
                ...f.execution,
                archive: {
                  prepare: () => {
                    throw new Error("new_preparation_interrupted");
                  },
                  verify: verifyContextArchiveHandle,
                },
              },
            );
            expect(replacement).toEqual({ accepted: false, reason: "new_preparation_interrupted" });
          }
          return verified;
        },
      };
      const result = await f.store.applyContextUpdate(
        f.request({ operation: "offload" }),
        f.execution,
      );
      expect(result).toEqual({ accepted: false, reason: "session_ownership_changed" });
      expect(f.store.readContextUpdateView(f.identity()).revision).toBe(0);
      expect(await verifyContextArchiveHandle(deletedHandle!)).toMatchObject({
        ok: false,
        reason: "missing",
      });
      await other.store.deleteBySession(scope.sessionKey);
      expect(f.db.prepare("SELECT * FROM context_projection_cleanup").all()).toEqual([]);
      records["atomicity-and-scope"]!.push({
        scenario: "deleted-during-first-offload",
        recreate,
        result,
      });
    },
  );
  it("stops later archive writes after another connection completes session deletion", async () => {
    const f = fixture(),
      other = open(f.file);
    const second = structuredClone(f.authority.sources[0]!);
    second.item.id = "ctx:c03/observation/e2" as typeof second.item.id;
    f.authority.sources.push(second);
    let writeLockObserved = false;
    const prepare = vi.fn((input: Parameters<typeof prepareContextArchive>[0]) => {
      try {
        other.db.exec("BEGIN IMMEDIATE");
        other.db.exec("ROLLBACK");
      } catch {
        writeLockObserved = true;
      }
      return prepareContextArchive(input);
    });
    f.execution.archive = {
      prepare,
      verify: async (handle) => {
        const verified = await verifyContextArchiveHandle(handle);
        expect(verified.ok).toBe(true);
        await other.store.deleteBySession(scope.sessionKey);
        return verified;
      },
    };
    const result = await f.store.applyContextUpdate(
      f.request({ operation: "offload", pins: [f.pin, { ...f.pin, itemId: second.item.id }] }),
      f.execution,
    );
    expect(result).toEqual({ accepted: false, reason: "session_ownership_changed" });
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(writeLockObserved).toBe(true);
    expect(existsSync(join(f.root, "archive", f.execution.sessionId))).toBe(false);
    expect(f.db.prepare("SELECT * FROM context_projection_cleanup").all()).toEqual([]);
    expect(f.store.readContextUpdateView(f.identity()).revision).toBe(0);
    records["atomicity-and-scope"]!.push({
      scenario: "delete-between-pins",
      result,
      preparedFiles: prepare.mock.calls.length,
      writeLockObserved,
    });
  });
  it.skipIf(process.platform === "win32")(
    "creates private archive directories and files on POSIX",
    async () => {
      const f = fixture();
      const source = f.authority.sources[0]!;
      const input = {
        sessionId: f.execution.sessionId,
        itemId: source.item.id,
        source: source.item.source,
        payload: source.content,
      };
      const directory = join(f.root, "archive", f.execution.sessionId);
      createContextArchiveHandleForPayloadSync(input);
      // Reusing the deterministic legacy path must also close pre-existing permissions.
      fsSync.chmodSync(directory, 0o755);
      for (const file of readdirSync(directory)) fsSync.chmodSync(join(directory, file), 0o644);
      createContextArchiveHandleForPayloadSync(input);
      await prepareContextArchive(input);
      expect(fsSync.statSync(directory).mode & 0o777).toBe(0o700);
      for (const file of readdirSync(directory))
        expect(fsSync.statSync(join(directory, file)).mode & 0o777).toBe(0o600);
      records["archive-readback"]!.push({
        platform: process.platform,
        scenario: "private-archive-modes",
        directoryMode: "0700",
        fileMode: "0600",
      });
    },
  );
  it("retains owned archive cleanup intent when first offload preparation is interrupted", async () => {
    const f = fixture();
    const archiveDir = join(f.root, "archive", f.execution.sessionId);
    f.execution.archive = {
      prepare: (input) => {
        prepareContextArchive(input);
        writeFileSync(join(archiveDir, "interrupted.context-archive.json.pending"), "pending");
        throw new Error("prepare_interrupted");
      },
      verify: verifyContextArchiveHandle,
    };
    const interrupted = await f.store.applyContextUpdate(
      f.request({ operation: "offload" }),
      f.execution,
    );
    expect(interrupted).toEqual({ accepted: false, reason: "prepare_interrupted" });
    expect(f.store.readContextUpdateView(identityFor(f.execution)).revision).toBe(0);
    expect(
      f.db.prepare("SELECT session_key, session_id, state FROM context_projection_cleanup").all(),
    ).toEqual([
      { session_key: scope.sessionKey, session_id: f.execution.sessionId, state: "owned" },
    ]);
    expect(readdirSync(archiveDir)).toHaveLength(2);
    f.db.close();
    const reopened = open(f.file);
    const deleted = await reopened.store.deleteBySession(scope.sessionKey);
    expect(deleted.remaining).toBe(0);
    expect(existsSync(archiveDir)).toBe(false);
    expect(reopened.db.prepare("SELECT * FROM context_projection_cleanup").all()).toEqual([]);
    records["archive-readback"]!.push({
      interrupted,
      deleted,
      reopened: true,
      retainedArchives: 0,
    });
  });
});
