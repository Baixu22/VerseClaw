import type { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import {
  executeSqliteQuerySync,
  executeSqliteQueryTakeFirstSync,
  getNodeSqliteKysely,
} from "../infra/kysely-sync.js";
import type { DB } from "../state/openclaw-state-db.generated.js";
import { isDeepStrictEqual } from "node:util";
import type { ContextBlock, BlockWriteResult } from "./block.js";
import { runSqliteImmediateTransactionSync } from "../infra/sqlite-transaction.js";
import {
  stableContentHash,
  prepareContextArchive,
  ContextArchivePreparationError,
  type PreparedContextArchive,
} from "./registry/context-item-registry.js";
import {
  CONTEXT_UPDATE_LIMITS,
  assertContextUpdateAuthorityUnchanged,
  contextUpdateBound,
  contextUpdateRefuse,
  normalizeContextUpdateRequest,
  prepareContextUpdateItems,
  planContextUpdateItems,
  readContextUpdateAuthority,
  verifyContextUpdateArchive,
  type ContextUpdateAuthority,
  type ContextUpdateExecution,
  type ContextUpdateIdentity,
  type ContextUpdatePin,
  type ContextUpdateProjection,
  type ContextUpdateReceipt,
  type ContextUpdateResult,
  type ContextUpdateView,
} from "./context-update.js";
import { normalizeArchiveHandle } from "../../../shared/types/context-item.js";

type ProjectionRow = { revision: number; digest: string; projection_json: string };
type RevisionRow = ProjectionRow & { request_digest: string; receipt_json: string };
type ProjectionDatabase = Pick<
  DB,
  "context_projection_heads" | "context_projection_revisions" | "context_projection_cleanup"
>;
type NotesOwner = {
  read(sessionId: string): ContextBlock[];
  idAvailable(blockId: string, sessionId: string): boolean;
  remove(blockId: string, sessionId: string): void;
  write(block: ContextBlock): BlockWriteResult;
};
function scopeKey(identity: ContextUpdateIdentity): string {
  return stableContentHash([
    identity.scope.workspaceId,
    identity.scope.projectId,
    identity.scope.sessionKey,
    identity.scope.sessionGeneration,
    identity.credential.taskNodeId,
    identity.credential.epoch,
    identity.taskRevision,
  ]);
}
function executionIdentity(execution: ContextUpdateExecution): ContextUpdateIdentity {
  return {
    scope: execution.scope,
    sessionId: execution.sessionId,
    credential: execution.credential,
    taskRevision: execution.taskRevision,
  };
}
export function readContextUpdateView(
  db: DatabaseSync,
  identity: ContextUpdateIdentity,
  notesOwner: Pick<NotesOwner, "read">,
  revision?: number,
): ContextUpdateView {
  const sql = getNodeSqliteKysely<ProjectionDatabase>(db);
  if (revision === 0) {
    const initial = executeSqliteQueryTakeFirstSync(
      db,
      sql
        .selectFrom("context_projection_revisions")
        .select(["initial_projection_json", "initial_projection_digest"])
        .where("scope_key", "=", scopeKey(identity))
        .where("revision", "=", 1),
    );
    if (!initial?.initial_projection_json || !initial.initial_projection_digest)
      contextUpdateRefuse("revision_missing");
    const projection = JSON.parse(initial.initial_projection_json) as ContextUpdateProjection;
    if (stableContentHash(projection) !== initial.initial_projection_digest)
      contextUpdateRefuse("projection_corrupt");
    return { revision: 0, digest: initial.initial_projection_digest, projection };
  }
  const row = (
    revision === undefined
      ? executeSqliteQueryTakeFirstSync(
          db,
          sql
            .selectFrom("context_projection_heads")
            .select(["revision", "digest", "projection_json"])
            .where("scope_key", "=", scopeKey(identity)),
        )
      : executeSqliteQueryTakeFirstSync(
          db,
          sql
            .selectFrom("context_projection_revisions")
            .select(["revision", "digest", "projection_json"])
            .where("scope_key", "=", scopeKey(identity))
            .where("revision", "=", revision),
        )
  ) as ProjectionRow | undefined;
  if (!row) {
    if (revision !== undefined) contextUpdateRefuse("revision_missing");
    const projection: ContextUpdateProjection = {
      notes: notesSnapshot(readNotes(notesOwner, identity.sessionId)),
      items: [],
    };
    return { revision: 0, digest: stableContentHash(projection), projection };
  }
  const projection = JSON.parse(row.projection_json) as ContextUpdateProjection;
  if (stableContentHash(projection) !== row.digest) contextUpdateRefuse("projection_corrupt");
  // A live base includes the notes owner's current state. Historical revisions
  // remain immutable; callers can reread and reconcile ordinary context_write edits.
  if (revision === undefined)
    projection.notes = notesSnapshot(readNotes(notesOwner, identity.sessionId));
  const receiptRow = executeSqliteQueryTakeFirstSync(
    db,
    sql
      .selectFrom("context_projection_revisions")
      .select(["receipt_json", "identity_json"])
      .where("scope_key", "=", scopeKey(identity))
      .where("revision", "=", row.revision),
  );
  if (!receiptRow) contextUpdateRefuse("revision_missing");
  return {
    revision: row.revision,
    digest: stableContentHash(projection),
    projection,
    receipt: JSON.parse(receiptRow.receipt_json) as ContextUpdateReceipt,
    permission: (JSON.parse(receiptRow.identity_json) as ContextUpdateAuthority).permission,
  };
}
function replay(
  db: DatabaseSync,
  key: string,
  operationId: string,
  requestDigest: string,
): ContextUpdateReceipt | undefined {
  const sql = getNodeSqliteKysely<ProjectionDatabase>(db);
  const row = executeSqliteQueryTakeFirstSync(
    db,
    sql
      .selectFrom("context_projection_revisions")
      .select(["request_digest", "receipt_json"])
      .where("scope_key", "=", key)
      .where("operation_id", "=", operationId),
  ) as Pick<RevisionRow, "request_digest" | "receipt_json"> | undefined;
  if (!row) return undefined;
  if (row.request_digest !== requestDigest) contextUpdateRefuse("operation_id_conflict");
  return JSON.parse(row.receipt_json) as ContextUpdateReceipt;
}
function readNotes(owner: Pick<NotesOwner, "read">, sessionId: string): ContextBlock | undefined {
  const notes = owner.read(sessionId);
  if (notes.length > 1) contextUpdateRefuse("notes_ambiguous");
  return notes[0];
}
function notesSnapshot(block: ContextBlock | undefined) {
  return block ? { blockId: block.block_id, content: block.full_content ?? "" } : null;
}

export async function applyContextUpdateInStore(
  db: DatabaseSync,
  notesOwner: NotesOwner,
  rawRequest: unknown,
  execution: ContextUpdateExecution,
): Promise<ContextUpdateResult> {
  const archives: PreparedContextArchive[] = [];
  let published = false;
  const result = await (async (): Promise<ContextUpdateResult> => {
    try {
      execution = {
        ...execution,
        scope: structuredClone(execution.scope),
        credential: structuredClone(execution.credential),
        effectiveFromModelCall: structuredClone(execution.effectiveFromModelCall),
      };
      const request = normalizeContextUpdateRequest(rawRequest);
      const identity = executionIdentity(execution);
      const key = scopeKey(identity);
      const requestDigest = stableContentHash(request);
      const sql = getNodeSqliteKysely<ProjectionDatabase>(db);
      const transact = <T>(operation: () => T): T =>
        execution.withOwnerCommit
          ? execution.withOwnerCommit(() => runSqliteImmediateTransactionSync(db, operation))
          : runSqliteImmediateTransactionSync(db, operation);
      const assertNotDeleting = () => {
        const pending = executeSqliteQueryTakeFirstSync(
          db,
          sql
            .selectFrom("context_projection_cleanup")
            .select("session_id")
            .where("state", "=", "pending")
            .where((eb) =>
              eb.or([
                eb.and([
                  eb("session_key", "=", execution.scope.sessionKey),
                  eb("delete_scope", "=", "session"),
                ]),
                eb("session_id", "=", execution.sessionId),
              ]),
            ),
        );
        if (pending) contextUpdateRefuse("session_cleanup_pending");
      };
      const ownership = () =>
        executeSqliteQueryTakeFirstSync(
          db,
          sql
            .selectFrom("context_projection_cleanup")
            .select("ownership_token")
            .where("session_key", "=", execution.scope.sessionKey)
            .where("session_id", "=", execution.sessionId),
        );
      // Replay and capacity/CAS checks share a transaction so concurrent retries
      // see the committed receipt before considering a stale base revision.
      const prepared = transact(() => {
        const accessAuthority = readContextUpdateAuthority(execution, []);
        const current = readContextUpdateView(db, identity, notesOwner);
        assertNotDeleting();
        const headIdentity = executeSqliteQueryTakeFirstSync(
          db,
          sql
            .selectFrom("context_projection_revisions")
            .select(["identity_json", "session_id"])
            .where("scope_key", "=", key)
            .where("revision", "=", current.revision),
        );
        if (headIdentity) {
          if (headIdentity.session_id !== execution.sessionId)
            contextUpdateRefuse("session_identity_changed");
          const identity = JSON.parse(headIdentity.identity_json) as {
            credential: ContextUpdateAuthority["credential"];
            taskRevision: number;
          };
          if (
            !isDeepStrictEqual(identity.credential, accessAuthority.credential) ||
            identity.taskRevision !== accessAuthority.taskRevision
          )
            contextUpdateRefuse("task_identity_changed");
        }
        const previousReceipt = replay(db, key, request.operationId, requestDigest);
        if (previousReceipt) return { replayed: true as const, receipt: previousReceipt };
        const historical =
          request.operation === "restore" && "restoreRevision" in request
            ? readContextUpdateView(db, identity, notesOwner, request.restoreRevision)
            : undefined;
        const requestedPins = "pins" in request ? request.pins : [];
        const changedIds = new Set(requestedPins.map((pin) => pin.itemId));
        const pins: ContextUpdatePin[] = historical
          ? historical.projection.items.map((item) => item.pin)
          : [
              ...current.projection.items
                .filter((item) => !changedIds.has(item.item.id))
                .map((item) => item.pin),
              ...requestedPins,
            ];
        const preparedAuthority = readContextUpdateAuthority(execution, pins);
        const assertRevisionCapacity = () => {
          const count = executeSqliteQueryTakeFirstSync(
            db,
            sql
              .selectFrom("context_projection_revisions")
              .select(({ fn }) => fn.countAll<number>().as("count"))
              .where("scope_key", "=", key),
          )!;
          if (count.count >= CONTEXT_UPDATE_LIMITS.revisions)
            contextUpdateRefuse("revision_capacity");
        };
        assertRevisionCapacity();
        if (current.revision !== request.baseRevision || current.digest !== request.baseDigest)
          contextUpdateRefuse("revision_conflict");
        const preparedNotes = readNotes(notesOwner, execution.sessionId);
        const initialProjection =
          current.revision === 0
            ? { notes: notesSnapshot(preparedNotes), items: current.projection.items }
            : null;
        if (initialProjection)
          contextUpdateBound(
            initialProjection,
            CONTEXT_UPDATE_LIMITS.projectionBytes,
            "projection_too_large",
          );
        if (
          current.revision > 0 &&
          !isDeepStrictEqual(current.projection.notes, notesSnapshot(preparedNotes))
        )
          contextUpdateRefuse("notes_source_changed");
        for (const entry of (historical?.projection ?? current.projection).items) {
          if (!historical && changedIds.has(entry.item.id)) continue;
          const source = preparedAuthority.sources.find(
            (source) => source.item.id === entry.item.id,
          );
          if (!source || !isDeepStrictEqual(source.item, entry.item))
            contextUpdateRefuse("source_changed");
        }
        let projection: ContextUpdateProjection;
        let edits: ReturnType<typeof planContextUpdateItems> = [];
        if (historical) {
          projection = structuredClone(historical.projection);
        } else {
          edits = planContextUpdateItems(request, preparedAuthority, current.projection);
          const changed = new Set(edits.map((entry) => entry.item.id));
          projection = {
            notes: current.revision === 0 ? notesSnapshot(preparedNotes) : current.projection.notes,
            items: [
              ...current.projection.items.filter((entry) => !changed.has(entry.item.id)),
              ...edits,
            ],
          };
          if (request.operation === "note_replace")
            projection.notes = {
              blockId:
                preparedNotes?.block_id ??
                "notes:agent-notes:" + execution.sessionId + ":" + randomUUID(),
              content: request.content,
            };
        }
        if (projection.items.length > CONTEXT_UPDATE_LIMITS.items)
          contextUpdateRefuse("projection_capacity");
        contextUpdateBound(
          projection,
          CONTEXT_UPDATE_LIMITS.projectionBytes,
          "projection_too_large",
        );
        // Reserve only serialized handle metadata; original payload bytes stay in the archive.
        if (request.operation === "offload") {
          const withHandles = structuredClone(projection);
          for (const item of withHandles.items.filter((item) => changedIds.has(item.item.id))) {
            item.archiveHandle = normalizeArchiveHandle({
              uri:
                "context-archive://" +
                encodeURIComponent(execution.sessionId) +
                "/" +
                "0".repeat(36) +
                ".context-archive.json",
              checksum: "sha256:" + "0".repeat(64),
              byteLength: CONTEXT_UPDATE_LIMITS.sourceBytes,
              source: item.item.source,
              createdAt: new Date(0).toISOString(),
            });
          }
          contextUpdateBound(
            withHandles,
            CONTEXT_UPDATE_LIMITS.projectionBytes,
            "projection_too_large",
          );
        }
        // Deletion may finish and a fresh writer may reuse the same session IDs.
        // Retain the original ownership token across every asynchronous preparation.
        executeSqliteQuerySync(
          db,
          sql
            .insertInto("context_projection_cleanup")
            .values({
              session_key: execution.scope.sessionKey,
              session_id: execution.sessionId,
              ownership_token: randomUUID(),
              state: "owned",
            })
            .onConflict((conflict) => conflict.columns(["session_key", "session_id"]).doNothing()),
        );
        return {
          replayed: false as const,
          ownershipToken: ownership()!.ownership_token,
          current,
          historical,
          projection,
          pins,
          preparedAuthority,
          preparedNotes,
          initialProjection,
          edits,
          assertRevisionCapacity,
        };
      });
      if (prepared.replayed) return prepared.receipt;
      const {
        ownershipToken,
        current,
        historical,
        projection,
        pins,
        preparedAuthority,
        preparedNotes,
        initialProjection,
        edits,
        assertRevisionCapacity,
      } = prepared;
      if (historical) {
        for (const entry of projection.items) {
          const source = preparedAuthority.sources.find(
            (source) => source.item.id === entry.item.id,
          )!;
          if (entry.archiveHandle)
            await verifyContextUpdateArchive(entry.archiveHandle, source, entry.pin, execution);
        }
      } else {
        await prepareContextUpdateItems(
          request,
          preparedAuthority,
          edits,
          execution,
          archives,
          (input) =>
            runSqliteImmediateTransactionSync(db, () => {
              // Each bounded file creation shares the deletion owner's database lock.
              // After cleanup retires this token, no later pin may create new payloads.
              assertNotDeleting();
              if (ownership()?.ownership_token !== ownershipToken)
                contextUpdateRefuse("session_ownership_changed");
              return (execution.archive?.prepare ?? prepareContextArchive)(input);
            }),
        );
      }
      contextUpdateBound(projection, CONTEXT_UPDATE_LIMITS.projectionBytes, "projection_too_large");
      const projectionDigest = stableContentHash(projection);
      const receipt: ContextUpdateReceipt = {
        accepted: true,
        operationId: request.operationId,
        appliedRevision: current.revision + 1,
        projectionDigest,
        effectiveFromModelCall: structuredClone(execution.effectiveFromModelCall),
        wireObserved: false,
      };
      const committed = transact(() => {
        assertNotDeleting();
        if (ownership()?.ownership_token !== ownershipToken)
          contextUpdateRefuse("session_ownership_changed");
        readContextUpdateAuthority(execution, []);
        const repeated = replay(db, key, request.operationId, requestDigest);
        if (repeated) return { receipt: repeated, published: false };
        const authority = readContextUpdateAuthority(execution, pins);
        assertContextUpdateAuthorityUnchanged(preparedAuthority, authority);
        const latest = readContextUpdateView(db, identity, notesOwner);
        if (latest.revision !== request.baseRevision || latest.digest !== request.baseDigest)
          contextUpdateRefuse("revision_conflict");
        if (!isDeepStrictEqual(preparedNotes, readNotes(notesOwner, execution.sessionId)))
          contextUpdateRefuse("notes_source_changed");
        assertRevisionCapacity();
        contextUpdateBound(
          projection,
          CONTEXT_UPDATE_LIMITS.projectionBytes,
          "projection_too_large",
        );
        if (
          historical &&
          projection.notes &&
          !notesOwner.idAvailable(projection.notes.blockId, execution.sessionId)
        )
          contextUpdateRefuse("notes_identity_conflict");
        // A recreated owned note may have a different ID. Restore its historical
        // identity atomically; both old versions remain in revision snapshots.
        if (historical && preparedNotes && projection.notes?.blockId !== preparedNotes.block_id) {
          if (!notesOwner.idAvailable(preparedNotes.block_id, execution.sessionId))
            contextUpdateRefuse("notes_identity_conflict");
          notesOwner.remove(preparedNotes.block_id, execution.sessionId);
        }
        if ((request.operation === "note_replace" || historical) && projection.notes) {
          const blockId = projection.notes.blockId;
          if (!notesOwner.idAvailable(blockId, execution.sessionId))
            contextUpdateRefuse("notes_identity_conflict");
          const block: ContextBlock = {
            block_id: blockId,
            block_type: "notes",
            source_system: "agent-notes",
            session_id: execution.sessionId,
            presence: {
              always_on: false,
              on_demand: { expand_tool: "context_search", auto_register: false },
              background: false,
            },
            entities: [],
            valid_at: new Date(execution.now?.() ?? Date.now()),
            ...(preparedNotes?.created_at ? { created_at: preparedNotes.created_at } : {}),
            mutability: "agent_writable",
            summary: "## Notes",
            full_content: projection.notes?.content ?? "",
            compression_depth: 0,
            entity_extraction_status: "empty",
          };
          const written = notesOwner.write(block);
          if (!written.accepted) contextUpdateRefuse(written.reason ?? "notes_write_failed");
        }
        const projectionJson = JSON.stringify(projection);
        const identityJson = JSON.stringify({
          scope: authority.scope,
          credential: authority.credential,
          taskRevision: authority.taskRevision,
          permission: authority.permission,
          run: receipt.effectiveFromModelCall.run,
        });
        contextUpdateBound(identityJson, 16 * 1024, "identity_too_large");
        executeSqliteQuerySync(
          db,
          sql.insertInto("context_projection_revisions").values({
            scope_key: key,
            session_id: execution.sessionId,
            session_key: execution.scope.sessionKey,
            revision: receipt.appliedRevision,
            operation_id: request.operationId,
            request_digest: requestDigest,
            digest: projectionDigest,
            projection_json: projectionJson,
            receipt_json: JSON.stringify(receipt),
            identity_json: identityJson,
            initial_projection_json: initialProjection ? JSON.stringify(initialProjection) : null,
            initial_projection_digest: initialProjection
              ? stableContentHash(initialProjection)
              : null,
          }),
        );
        executeSqliteQuerySync(
          db,
          sql
            .insertInto("context_projection_heads")
            .values({
              scope_key: key,
              session_id: execution.sessionId,
              session_key: execution.scope.sessionKey,
              revision: receipt.appliedRevision,
              digest: projectionDigest,
              projection_json: projectionJson,
            })
            .onConflict((conflict) =>
              conflict.column("scope_key").doUpdateSet({
                revision: receipt.appliedRevision,
                digest: projectionDigest,
                projection_json: projectionJson,
              }),
            ),
        );
        return { receipt, published: true };
      });
      published = committed.published;
      return committed.receipt;
    } catch (error) {
      return {
        accepted: false,
        reason: error instanceof Error ? error.message : "owner_unavailable",
        ...(error instanceof ContextArchivePreparationError && error.cleanupFailures.length
          ? { cleanupFailures: error.cleanupFailures }
          : {}),
      };
    }
  })();
  const cleanupFailures: Array<{ handle: PreparedContextArchive["handle"]; error: string }> = [];
  if (!published)
    for (const archive of archives) {
      try {
        archive.discard();
      } catch (error) {
        cleanupFailures.push({
          handle: archive.handle,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
  return cleanupFailures.length
    ? { ...result, cleanupFailures: [...(result.cleanupFailures ?? []), ...cleanupFailures] }
    : result;
}
