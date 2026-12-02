import { createHash, randomUUID } from "node:crypto";
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync, statSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { SessionKey, TaskId, WorkspaceId } from "../types/identity-scope.js";
import {
  canonicalPath,
  resolveTaskDomain,
  type TaskAuthorityAccess,
  type TaskDomain,
} from "./identity.js";
import type {
  TaskCheckpoint,
  TaskClaim,
  TaskContract,
  TaskContractInput,
  TaskCredential,
  TaskEvidence,
  TaskResolution,
  TaskView,
  TaskWriterDelegation,
  TaskQuery,
  TaskPage,
  TaskPlanItem,
  ProjectPlanInput,
  ProjectPlanRevision,
  ProjectPlanSnapshot,
} from "./types.js";
import { taskSimilarity } from "./recognition.js";
import { normalizeTaskContextObservation, type TaskContextObservation } from './context-observation.js';
import { nextReadyPlanChild, TASK_DELEGATION_DISPATCH_TOOLS } from './types.js';
import { retainTaskArtifact, readRetainedTaskArtifact, type TaskArtifactReference, type TaskArtifactRetentionReceipt } from './artifact-retention.js';
import type { TaskMaterialObservation, TaskModelCall, TaskModelUsage, TaskTraceEvent, TaskTraceSnapshot } from './trace.js';
import {
  CONTEXT_MAINTENANCE_LIMITS,
  type TaskContextReadbackAccounting,
  type TaskContextReadbackAdmitter,
  type TaskContextReadbackOutcome,
  type TaskContextReadbackReceipt,
  type TaskContextReadbackRequest,
  type TaskContextReadbackResult,
} from './context-readback.js';
import { MATERIAL_SCAN_LIMIT, materialReference, materialSource, parseSessionCollaborationMaterial,
  canReadMaterial, equalMaterialRef, parseMaterialReference, type SessionCollaborationMaterial,
  type SessionCollaborationMaterialRef, type SessionCollaborationMaterialStatus } from '../types/session-collaboration-material.js';
import { normalizeAutonomySessionScope, normalizeRunScope, type AutonomySessionScope } from '../types/identity-scope.js';
import type { TaskCoordinationFacts } from '../types/session-collaboration-hints.js';
import type { TaskCollaborationContinuity } from '../types/session-collaboration-continuity.js';

const MAX_CONTEXT = 12_000;
const MAX_CHECKPOINT = 24_000;
const LEASE_MS = 120_000;
export const TASK_SCHEMA_VERSION = 7;
function runProcessExited(pid: number | null): boolean {
  if (pid === null || !Number.isSafeInteger(pid) || pid <= 0 || pid === process.pid) return false;
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH';
  }
}
function withinPath(root: string, pathname: string): boolean {
  const offset = relative(root, process.platform === 'win32' ? pathname.toLowerCase() : pathname);
  return offset === '' || (offset !== '..' && !offset.startsWith(`..${sep}`) && !isAbsolute(offset));
}
type Row = { json: string };
// Material text belongs to the scoped collaboration reader. Generic task feeds can span workspaces.
const UNSCOPED_TASK_EVENT_FILTER = "kind NOT GLOB 'shared_material_*'";
const digest = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const text = (value: unknown, name: string, max = 2_000): string => {
  if (typeof value !== "string" || !value.trim() || value.length > max)
    throw new Error(`TASK_INVALID_${name}`);
  return value.trim();
};
const strings = (value: unknown, name: string): string[] => {
  if (!Array.isArray(value) || value.length > 30) throw new Error(`TASK_INVALID_${name}`);
  return value.map((entry) => text(entry, name, 500));
};
function hasIndependentReview(contract: Pick<TaskContractInput, 'acceptance'>): boolean {
  return contract.acceptance.some(c => c.verification.kind === 'owner-receipt' && c.verification.owner === 'subagent-verifier');
}
function credentialIdentity(credential: TaskCredential): TaskCredential {
  return { taskNodeId: credential.taskNodeId, sessionKey: credential.sessionKey, generation: credential.generation, epoch: credential.epoch };
}
function sameModelIdentity(call: TaskModelCall, credential: TaskCredential, identity: Pick<TaskModelCall, 'callId' | 'runId' | 'provider' | 'model'>): boolean {
  return JSON.stringify(call.credential) === JSON.stringify(credentialIdentity(credential)) &&
    call.callId === identity.callId && call.runId === identity.runId && call.provider === identity.provider && call.model === identity.model;
}

export function normalizeTaskContract(input: TaskContractInput): TaskContractInput {
  if (
    !input ||
    !Array.isArray(input.acceptance) ||
    input.acceptance.length < 1 ||
    input.acceptance.length > 20
  )
    throw new Error("TASK_ACCEPTANCE_REQUIRED");
  const acceptance = input.acceptance.map((c) => {
    const verification = c.verification;
    if (
      !verification ||
      !["file-sha256", "owner-receipt", "tool-result"].includes(verification.kind)
    )
      throw new Error("TASK_VERIFICATION_REQUIRED");
    if (
      verification.kind === "file-sha256" &&
      (!verification.path || !/^[a-f0-9]{64}$/.test(verification.sha256))
    )
      throw new Error("TASK_INVALID_FILE_CRITERION");
    if (verification.kind === "owner-receipt") {
      text(verification.owner, "VERIFICATION_OWNER", 200);
      if (verification.requires !== undefined)
        strings(verification.requires, "VERIFIER_REQUIREMENTS");
      if (verification.files !== undefined) strings(verification.files, "VERIFIER_FILES");
      if (verification.owner === 'subagent-verifier' && !verification.files?.length)
        throw new Error('TASK_VERIFIER_INPUTS_REQUIRED');
    }
    if (verification.kind === "tool-result") {
      if (verification.tool !== "exec" || !Number.isInteger(verification.exitCode))
        throw new Error("TASK_INVALID_TOOL_CRITERION");
      text(verification.command, "VERIFICATION_COMMAND", 2000);
      if (strings(verification.files, "VERIFICATION_INPUTS").length === 0)
        throw new Error("TASK_VERIFICATION_INPUTS_REQUIRED");
    }
    return {
      id: text(c.id, "CRITERION_ID", 80),
      description: text(c.description, "CRITERION", 500),
      verification,
    };
  });
  if (new Set(acceptance.map((c) => c.id)).size !== acceptance.length)
    throw new Error("TASK_DUPLICATE_CRITERION");
  if (hasIndependentReview({ acceptance }) && input.maxRepairAttempts === undefined)
    throw new Error("TASK_REPAIR_BUDGET_REQUIRED");
  if (input.maxRepairAttempts !== undefined &&
      (!Number.isSafeInteger(input.maxRepairAttempts) || input.maxRepairAttempts < 0 || input.maxRepairAttempts > 1))
    throw new Error("TASK_INVALID_REPAIR_BUDGET");
  const result = {
    objective: text(input.objective, "OBJECTIVE", 3_000),
    constraints: strings(input.constraints, "CONSTRAINT"),
    acceptance,
    target: text(input.target, "TARGET", 1_000),
    dependencies: [...new Set(strings(input.dependencies ?? [], "DEPENDENCY"))].sort(),
    ...(input.maxRepairAttempts !== undefined ? { maxRepairAttempts: input.maxRepairAttempts } : {}),
    ...(input.expectedOutcomes
      ? { expectedOutcomes: strings(input.expectedOutcomes, "OUTCOME") }
      : {}),
    ...(input.businessKey ? { businessKey: text(input.businessKey, "BUSINESS_KEY", 200) } : {}),
    ...(input.occurrenceKey
      ? { occurrenceKey: text(input.occurrenceKey, "OCCURRENCE_KEY", 200) }
      : {}),
  };
  if (JSON.stringify(result).length > MAX_CONTEXT - 2_000)
    throw new Error("TASK_GOAL_BUDGET_EXCEEDED");
  return result;
}

/** Durable execution contract extension of the product Task Ledger owner. */
export class TaskSystemStore {
  readonly db: DatabaseSync;
  private transactionDepth = 0;
  constructor(
    readonly domain: TaskDomain,
    readonly now: () => number = Date.now,
    private readonly access?: TaskAuthorityAccess,
    private readonly readOnly = false,
  ) {
    if (
      access &&
      (access.domain.id !== domain.id ||
        access.domain.root !== domain.root ||
        access.domain.database !== domain.database ||
        access.domain.worktree !== domain.worktree)
    )
      throw new Error("TASK_AUTHORITY_DOMAIN_MISMATCH");
    // Observers open the current schema without first-open, migration or writer barriers.
    if (readOnly) {
      this.assertAuthorityCurrent();
      const db = new DatabaseSync(domain.database, { readOnly: true });
      try {
        const version = db.prepare("PRAGMA user_version").get() as { user_version: number };
        if (version.user_version !== TASK_SCHEMA_VERSION) throw new Error("TASK_READ_SCHEMA_MISMATCH");
        this.db = db;
      } catch (error) { db.close(); throw error; }
      return;
    }
    const initialize = () => {
      this.assertAuthorityCurrent();
      mkdirSync(dirname(domain.database), { recursive: true });
      const db = new DatabaseSync(domain.database);
      try {
        db.exec("PRAGMA busy_timeout=3000; PRAGMA foreign_keys=ON;");
        const version = Number(
          (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version,
        );
        if (version > TASK_SCHEMA_VERSION) {
          db.close();
          throw new Error("TASK_SCHEMA_NEWER_THAN_CLIENT");
        }
        db.exec("PRAGMA synchronous=FULL;");
        if (version === TASK_SCHEMA_VERSION) return db;
        db.exec("PRAGMA journal_mode=WAL; BEGIN IMMEDIATE;");
        db.exec(`
        CREATE TABLE IF NOT EXISTS task_contracts(id TEXT PRIMARY KEY, fingerprint TEXT NOT NULL, business_key TEXT, state TEXT NOT NULL, revision INTEGER NOT NULL, json TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS task_fingerprint ON task_contracts(fingerprint,state);
        CREATE UNIQUE INDEX IF NOT EXISTS task_business_key ON task_contracts(business_key) WHERE business_key IS NOT NULL;
        CREATE TABLE IF NOT EXISTS task_claims(task_id TEXT PRIMARY KEY REFERENCES task_contracts(id), session_key TEXT NOT NULL, generation TEXT NOT NULL, epoch INTEGER NOT NULL, state TEXT NOT NULL, json TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS task_bindings(session_key TEXT PRIMARY KEY, task_id TEXT NOT NULL REFERENCES task_contracts(id), generation TEXT NOT NULL, epoch INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS task_requests(id TEXT PRIMARY KEY, hash TEXT NOT NULL, result TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS task_checkpoints(task_id TEXT PRIMARY KEY REFERENCES task_contracts(id), json TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS task_operations(id TEXT PRIMARY KEY, task_id TEXT NOT NULL, epoch INTEGER NOT NULL, kind TEXT NOT NULL, state TEXT NOT NULL, result TEXT);
        CREATE INDEX IF NOT EXISTS task_operations_pending ON task_operations(task_id,state);
        CREATE TABLE IF NOT EXISTS task_evidence(id TEXT PRIMARY KEY, task_id TEXT NOT NULL, json TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS task_events(seq INTEGER PRIMARY KEY AUTOINCREMENT, task_id TEXT NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL, json TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS task_submissions(task_id TEXT PRIMARY KEY, candidate TEXT NOT NULL, revision INTEGER NOT NULL, epoch INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS task_operation_owners(id TEXT PRIMARY KEY, pid INTEGER NOT NULL, started_at INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS task_active_runs(task_id TEXT PRIMARY KEY, epoch INTEGER NOT NULL, run_id TEXT NOT NULL, owner_pid INTEGER);
        CREATE TABLE IF NOT EXISTS task_delegations(task_id TEXT NOT NULL,epoch INTEGER NOT NULL,request_id TEXT NOT NULL,PRIMARY KEY(task_id,epoch));
        CREATE TABLE IF NOT EXISTS task_operation_handles(id TEXT PRIMARY KEY,handle TEXT NOT NULL,json TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS task_references(session_key TEXT PRIMARY KEY,task_id TEXT NOT NULL,generation TEXT NOT NULL,role TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS task_writer_delegations(id TEXT PRIMARY KEY,task_id TEXT NOT NULL,child_session TEXT NOT NULL UNIQUE,json TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS task_plan_children(parent_id TEXT NOT NULL REFERENCES task_contracts(id),child_id TEXT NOT NULL UNIQUE REFERENCES task_contracts(id),ordinal INTEGER NOT NULL,PRIMARY KEY(parent_id,child_id));
        CREATE INDEX IF NOT EXISTS task_event_page ON task_events(task_id,seq);
        CREATE TABLE IF NOT EXISTS task_event_consumers(id TEXT PRIMARY KEY,sequence INTEGER NOT NULL);
        CREATE INDEX IF NOT EXISTS task_claim_session ON task_claims(session_key,generation);
        `);
        const columns = db.prepare("PRAGMA table_info(task_active_runs)").all();
        if (!columns.some(column => column.name === "owner_pid")) {
          db.exec("ALTER TABLE task_active_runs ADD COLUMN owner_pid INTEGER");
        }
        db.exec(`PRAGMA user_version=${TASK_SCHEMA_VERSION}; COMMIT;`);
      } catch (error) {
        try {
          db.close();
        } catch {
          /* Preserve the original initialization failure. */
        }
        throw error;
      }
      return db;
    };
    this.db = access?.withWriteBarrier ? access.withWriteBarrier(initialize) : initialize();
  }
  private assertAuthorityCurrent(): void {
    this.access?.assertCurrent();
  }
  private assertReadCurrent(): void {
    if (this.transactionDepth === 0) this.assertAuthorityCurrent();
  }
  private relatedDomain(workspaceRoot: string): TaskDomain {
    return this.access
      ? this.access.resolveRelated(workspaceRoot)
      : resolveTaskDomain(workspaceRoot);
  }
  close() {
    this.db.close();
  }
  private transaction<T>(fn: () => T): T {
    return !this.readOnly && this.transactionDepth === 0 && this.access?.withWriteBarrier
      ? this.access.withWriteBarrier(() => this.transactionBody(fn))
      : this.transactionBody(fn);
  }
  private transactionBody<T>(fn: () => T): T {
    this.assertAuthorityCurrent();
    const depth = this.transactionDepth++;
    const name = `task_nested_${depth}`;
    try {
      this.db.exec(depth === 0 ? (this.readOnly ? "BEGIN" : "BEGIN IMMEDIATE") : `SAVEPOINT ${name}`);
      this.assertAuthorityCurrent();
      const result = fn();
      this.db.exec(depth === 0 ? "COMMIT" : `RELEASE SAVEPOINT ${name}`);
      return result;
    } catch (error) {
      if (depth === 0) {
        if (this.db.isTransaction) this.db.exec("ROLLBACK");
      } else this.db.exec(`ROLLBACK TO SAVEPOINT ${name}; RELEASE SAVEPOINT ${name};`);
      throw error;
    } finally {
      this.transactionDepth--;
    }
  }
  private event(taskNodeId: string, kind: string, value: unknown) {
    this.db
      .prepare("INSERT INTO task_events(task_id,kind,at,json) VALUES(?,?,?,?)")
      .run(taskNodeId, kind, this.now(), JSON.stringify(value));
  }
  private read<T>(sql: string, ...params: Array<string | number>): T | null {
    const row = this.db.prepare(sql).get(...params) as Row | undefined;
    return row ? (JSON.parse(row.json) as T) : null;
  }
  private saveContract(contract: TaskContract) {
    this.db
      .prepare("UPDATE task_contracts SET revision=?,state=?,json=? WHERE id=?")
      .run(contract.revision, contract.state, JSON.stringify(contract), contract.taskNodeId);
  }
  private saveClaim(claim: TaskClaim) {
    this.db
      .prepare(
        `INSERT INTO task_claims VALUES(?,?,?,?,?,?) ON CONFLICT(task_id) DO UPDATE SET session_key=excluded.session_key,generation=excluded.generation,epoch=excluded.epoch,state=excluded.state,json=excluded.json`,
      )
      .run(
        claim.taskNodeId,
        claim.sessionKey,
        claim.generation,
        claim.epoch,
        claim.state,
        JSON.stringify(claim),
      );
  }
  get(taskNodeId: string): TaskView {
    this.assertReadCurrent();
    return this.view(taskNodeId);
  }
  private view(taskNodeId: string): TaskView {
    const contract = this.read<TaskContract>(
      "SELECT json FROM task_contracts WHERE id=?",
      taskNodeId,
    );
    if (!contract) throw new Error("TASK_NOT_FOUND");
    const claim = this.read<TaskClaim>("SELECT json FROM task_claims WHERE task_id=?", taskNodeId);
    if (
      claim?.state === "active" &&
      (claim.expiresAt <= this.now() || this.now() < claim.expiresAt - LEASE_MS * 2)
    )
      claim.state = "recovery_required";
    const pending = this.db
      .prepare(
        "SELECT count(*) AS n FROM task_operations WHERE task_id=? AND state IN ('started','unknown')",
      )
      .get(taskNodeId) as { n: number };
    return {
      contract,
      claim,
      checkpoint: this.read<TaskCheckpoint>(
        "SELECT json FROM task_checkpoints WHERE task_id=?",
        taskNodeId,
      ),
      pendingOperations: Number(pending.n),
      pendingOperationDetails:(this.db.prepare("SELECT o.id AS operationId,o.kind AS tool,o.state,p.started_at AS startedAt FROM task_operations o JOIN task_operation_owners p ON p.id=o.id WHERE o.task_id=? AND o.state IN ('started','unknown') ORDER BY p.started_at LIMIT 20").all(taskNodeId) as Array<{operationId:string;tool:string;state:string;startedAt:number}>),
      parentTaskNodeId: (
        this.db
          .prepare("SELECT parent_id FROM task_plan_children WHERE child_id=?")
          .get(taskNodeId) as { parent_id: string } | undefined
      )?.parent_id,
      childTaskNodeIds: (
        this.db
          .prepare("SELECT child_id FROM task_plan_children WHERE parent_id=? ORDER BY ordinal")
          .all(taskNodeId) as Array<{ child_id: string }>
      ).map((row) => row.child_id),
    };
  }
  has(taskNodeId: string): boolean {
    this.assertReadCurrent();
    return Boolean(this.db.prepare("SELECT 1 FROM task_contracts WHERE id=?").get(taskNodeId));
  }
  list(limit = 100): TaskView[] {
    this.assertReadCurrent();
    const rows = this.db
      .prepare("SELECT id FROM task_contracts ORDER BY rowid DESC LIMIT ?")
      .all(Math.max(1, Math.min(500, limit))) as Array<{ id: string }>;
    return rows.map((row) => this.view(row.id));
  }
  page(query: TaskQuery = {}): TaskPage {
    this.assertReadCurrent();
    const limit = Math.max(1, Math.min(100, Number.isSafeInteger(query.limit) ? query.limit! : 50));
    const filter = {
      query: query.query?.trim().slice(0, 500) ?? "",
      state: query.state ?? "",
      sessionKey: query.sessionKey ?? "",
    };
    const fingerprint = digest(filter);
    let before = Number.MAX_SAFE_INTEGER;
    let upper = Number(
      (
        this.db.prepare("SELECT coalesce(max(rowid),0) AS n FROM task_contracts").get() as {
          n: number;
        }
      ).n,
    );
    if (query.cursor) {
      if (query.cursor.length > 2048) throw new Error("TASK_CURSOR_INVALID");
      let c: { domain: string; filter: string; before: number; upper: number };
      try {
        c = JSON.parse(Buffer.from(query.cursor, "base64url").toString("utf8"));
      } catch {
        throw new Error("TASK_CURSOR_INVALID");
      }
      if (
        c.domain !== this.domain.id ||
        c.filter !== fingerprint ||
        ![c.before, c.upper].every((n) => Number.isSafeInteger(n) && n >= 0)
      )
        throw new Error("TASK_CURSOR_SCOPE_MISMATCH");
      before = c.before;
      upper = c.upper;
    }
    const rows = this.db
      .prepare(`SELECT t.id,t.rowid AS sequence FROM task_contracts t LEFT JOIN task_claims c ON c.task_id=t.id
      WHERE t.rowid<=? AND t.rowid<? AND (?='' OR t.state=?) AND (?='' OR c.session_key=?)
      AND (?='' OR instr(lower(json_extract(t.json,'$.objective')),lower(?))>0 OR instr(lower(json_extract(t.json,'$.target')),lower(?))>0)
      ORDER BY t.rowid DESC LIMIT ?`)
      .all(
        upper,
        before,
        filter.state,
        filter.state,
        filter.sessionKey,
        filter.sessionKey,
        filter.query,
        filter.query,
        filter.query,
        limit + 1,
      ) as Array<{ id: string; sequence: number }>;
    const selected = rows.slice(0, limit);
    return {
      tasks: selected.map((r) => this.view(r.id)),
      ...(rows.length > limit
        ? {
            nextCursor: Buffer.from(
              JSON.stringify({
                domain: this.domain.id,
                filter: fingerprint,
                before: selected.at(-1)!.sequence,
                upper,
              }),
            ).toString("base64url"),
          }
        : {}),
    };
  }
  suggest(
    query: string,
    target?: string,
    limit = 5,
  ): Array<{
    task: TaskView;
    score: number;
    reason: "similar-objective" | "same-target";
    automaticIdentity: false;
  }> {
    this.assertReadCurrent();
    text(query, "QUERY", 3000);
    // ponytail: bound suggestions to 500 active tasks; use FTS when larger active queues need recall.
    const candidates = this.db
      .prepare(
        "SELECT id,json FROM task_contracts WHERE state NOT IN ('done','cancelled') ORDER BY rowid DESC LIMIT 500",
      )
      .all() as Array<Row & { id: string }>;
    return candidates
      .map((row) => {
        const c = JSON.parse(row.json) as TaskContract;
        const same = Boolean(target && target === c.target);
        return {
          id: row.id,
          score: taskSimilarity(query, c.objective) + (same ? 0.15 : 0),
          reason: same ? ("same-target" as const) : ("similar-objective" as const),
        };
      })
      .filter((x) => x.score >= 0.2)
      .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
      .slice(0, Math.max(1, Math.min(20, limit)))
      .map((x) => ({
        task: this.view(x.id),
        score: x.score,
        reason: x.reason,
        automaticIdentity: false,
      }));
  }
  private planKeys(items: TaskPlanItem[]): string[] {
    if (!Array.isArray(items) || !items.length || items.length > 30)
      throw new Error("TASK_PLAN_SIZE_INVALID");
    const keys = items.map((i) => text(i.key, "PLAN_KEY", 80));
    if (new Set(keys).size !== keys.length) throw new Error("TASK_PLAN_DUPLICATE_KEY");
    return keys;
  }
  private addPlanChildren(parent: TaskContract, items: TaskPlanItem[], keys: string[], requestId: string, sessionKey: string): TaskView[] {
    const project = parent.origin.source === "project-planning";
    const ids = new Map<string, string>();
    for (const [ordinal, item] of items.entries()) {
      const child = this.create(
        {
          ...item.contract,
          constraints: [...new Set([...parent.constraints, ...item.contract.constraints])],
          businessKey: `parent:${parent.taskNodeId}:${keys[ordinal]}`,
          occurrenceKey: project ? `${parent.revision}` : item.contract.occurrenceKey,
        },
        `${requestId}:${keys[ordinal]}`,
        undefined,
        { source: project ? "project-plan-child" : "task-decomposition", sessionKey },
      ).task;
      ids.set(keys[ordinal], child.contract.taskNodeId);
      this.db.prepare("INSERT INTO task_plan_children VALUES(?,?,?)")
        .run(parent.taskNodeId, child.contract.taskNodeId, ordinal);
    }
    for (const [ordinal, item] of items.entries()) {
      const deps = strings(item.dependsOn ?? [], "PLAN_DEPENDENCY").map((key) => {
        const id = ids.get(key);
        if (!id) throw new Error("TASK_PLAN_DEPENDENCY_MISSING");
        return id;
      });
      if (deps.length || !project) {
        const child = this.get(ids.get(keys[ordinal])!).contract;
        this.reviseContract(child.taskNodeId, child.revision, {
          ...child, dependencies: [...new Set([...(child.dependencies ?? []), ...deps])],
        });
      }
    }
    return [...ids.values()].map((id) => this.get(id));
  }
  decompose(credential: TaskCredential, items: TaskPlanItem[], requestId: string): TaskView[] {
    const keys = this.planKeys(items);
    return this.transaction(() =>
      this.request(`plan:${requestId}`, { credential, items }, () => {
        const parent = this.assertOwner(credential);
        if (parent.pendingOperations || parent.childTaskNodeIds?.length || this.projectPlanOrigin(parent.contract))
          throw new Error("TASK_PLAN_NOT_EDITABLE");
        const children = this.addPlanChildren(parent.contract, items, keys, requestId, credential.sessionKey);
        this.saveClaim({ ...parent.claim!, epoch: parent.claim!.epoch + 1, state: "released" });
        this.db.prepare("DELETE FROM task_bindings WHERE task_id=?").run(credential.taskNodeId);
        this.db
          .prepare("INSERT OR REPLACE INTO task_references VALUES(?,?,?,?)")
          .run(credential.sessionKey, credential.taskNodeId, credential.generation, "coordinator");
        this.saveContract({ ...parent.contract, state: "ready", updatedAt: this.now() });
        this.event(credential.taskNodeId, "decomposed", { children: children.map((child) => child.contract.taskNodeId) });
        return children;
      }),
    );
  }
  private projectPlanOrigin(contract: TaskContract): boolean {
    return contract.origin.source === "project-planning" || contract.origin.source === "project-plan-child";
  }
  saveProjectPlan(scope: { workspaceId: string; sessionKey: string; generation: string }, input: ProjectPlanInput): ProjectPlanRevision {
    const workspaceId = text(scope.workspaceId, "WORKSPACE", 200) as WorkspaceId;
    const sessionKey = text(scope.sessionKey, "SESSION", 300) as SessionKey;
    const generation = text(scope.generation, "GENERATION", 200);
    const requestId = text(input.requestId, "REQUEST_ID", 200);
    const keys = this.planKeys(input.children);
    if (input.goal?.dependencies?.length || input.children.some((item) => item.contract.dependencies?.length))
      throw new Error("TASK_PROJECT_PLAN_USE_LOCAL_DEPENDENCIES");
    const nextAction = text(input.nextAction, "NEXT_ACTION", 500);
    const assumptions = strings(input.assumptions ?? [], "ASSUMPTION");
    const pendingDecisions = strings(input.decisions ?? [], "DECISION");
    const key = digest([workspaceId, requestId]);
    return this.transaction(() => this.request(`project-plan:${key}`, { ...input, workspaceId }, () => {
      let parent: TaskContract;
      let previousChildIds: TaskId[] = [];
      let reason: string | undefined;
      if (input.revise) {
        const { taskNodeId, expectedRevision } = input.revise;
        const current = this.projectPlan(workspaceId, text(taskNodeId, "NODE_ID", 200))?.task;
        if (!current) throw new Error("TASK_PROJECT_PLAN_NOT_FOUND");
        if (current.claim && current.claim.state !== "released") throw new Error("TASK_PLAN_NOT_EDITABLE");
        reason = text(input.revise.reason, "PLAN_REASON", 500);
        previousChildIds = (current.childTaskNodeIds ?? []).map((id) => this.get(id).contract.taskNodeId);
        parent = this.reviseContract(taskNodeId, expectedRevision, {
          ...input.goal, businessKey: current.contract.businessKey, occurrenceKey: current.contract.occurrenceKey,
        }).contract;
      } else {
        parent = this.create({ ...input.goal, businessKey: `project-plan:${key}`, occurrenceKey: undefined },
          `project:${key}`, undefined, { source: "project-planning", sessionKey }).task.contract;
      }
      const childIds = this.addPlanChildren(parent, input.children, keys, `project:${key}`, sessionKey)
        .map((child) => child.contract.taskNodeId);
      const revision: ProjectPlanRevision = {
        workspaceId, sessionKey, generation, requestId, taskNodeId: parent.taskNodeId, revision: parent.revision,
        objective: parent.objective, nextAction, assumptions, pendingDecisions, reason, previousChildIds, childIds,
      };
      this.event(parent.taskNodeId, "project_plan_saved", revision);
      return revision;
    }));
  }
  projectPlan(workspaceId: string, taskNodeId?: string): ProjectPlanSnapshot | undefined {
    this.assertReadCurrent();
    const latest = this.db.prepare(`SELECT task_id FROM task_events WHERE kind='project_plan_saved'
      AND json_extract(json,'$.workspaceId')=? AND (? IS NULL OR task_id=?) ORDER BY seq DESC LIMIT 1`)
      .get(workspaceId, taskNodeId ?? null, taskNodeId ?? null) as { task_id: string } | undefined;
    if (!latest) return undefined;
    const task = this.get(latest.task_id);
    const rows = this.db.prepare("SELECT json FROM task_events WHERE task_id=? AND kind='project_plan_saved' ORDER BY seq DESC LIMIT 20")
      .all(latest.task_id) as Row[];
    return {
      task, children: (task.childTaskNodeIds ?? []).map((id) => this.get(id)),
      revisions: rows.map((row) => JSON.parse(row.json) as ProjectPlanRevision),
    };
  }
  startNextPlanTask(scope: { workspaceId: string; sessionKey: string; generation: string }, planId: string, revision: number, requestId: string, pinned?: TaskCredential, expectedChildId?: string): TaskView {
    const key = digest([scope.workspaceId, text(requestId, "REQUEST_ID", 200)]);
    return this.transaction(() => {
      const plan = this.projectPlan(scope.workspaceId);
      if (!plan || plan.task.contract.taskNodeId !== planId || plan.task.contract.revision !== revision)
        throw new Error("TASK_PROJECT_PLAN_STALE");
      const claim = this.request(`project-next:${key}`, { ...scope, planId, revision }, () => {
        if (plan.task.contract.state !== "ready") throw new Error("TASK_PLAN_NOT_EXECUTABLE");
        // A previous goal can still have a delegated writer after a newer plan is saved.
        const busy = this.db.prepare(`SELECT 1 FROM task_plan_children p JOIN task_contracts c ON c.id=p.child_id
          LEFT JOIN task_claims cl ON cl.task_id=c.id
          WHERE c.state NOT IN ('ready','done','cancelled')
          AND NOT (c.state='paused' AND COALESCE(cl.state,'')='released') AND EXISTS (SELECT 1 FROM task_events e
          WHERE e.task_id=p.parent_id AND e.kind='project_plan_saved' AND json_extract(e.json,'$.workspaceId')=?) LIMIT 1`)
          .get(scope.workspaceId);
        if (busy) throw new Error("TASK_PROJECT_WRITER_BUSY");
        const next = nextReadyPlanChild(plan.children);
        if (!next) throw new Error("TASK_PROJECT_NO_READY_CHILD");
        if (expectedChildId && next.contract.taskNodeId !== expectedChildId) throw new Error("TASK_PROJECT_SELECTION_STALE");
        return this.claim(next.contract.taskNodeId, scope.sessionKey, scope.generation, `project-next:${key}`, pinned).claim!;
      });
      if (expectedChildId && claim.taskNodeId !== expectedChildId) throw new Error("TASK_PROJECT_SELECTION_STALE");
      if (pinned && (pinned.taskNodeId !== claim.taskNodeId || pinned.epoch !== claim.epoch)) throw new Error("TASK_STALE_OWNER");
      return this.assertOwner(claim);
    });
  }
  history(
    taskNodeId: string,
    afterSequence = 0,
    limit = 100,
    direction: 'asc' | 'desc' = 'asc',
  ): Array<{ seq: number; kind: string; at: number; json: string }> {
    this.assertReadCurrent();
    return this.db
      .prepare(
        `SELECT seq,kind,at,json FROM task_events WHERE task_id=? AND seq>? AND ${UNSCOPED_TASK_EVENT_FILTER} ORDER BY seq ${direction === 'desc' ? 'DESC' : 'ASC'} LIMIT ?`,
      )
      .all(taskNodeId, Math.max(0, afterSequence), Math.min(500, Math.max(1, limit))) as Array<{
      seq: number;
      kind: string;
      at: number;
      json: string;
    }>;
  }
  publishSharedMaterial(
    credential: TaskCredential,
    input: unknown,
    runId: string,
    readSource: () => AutonomySessionScope,
  ): SessionCollaborationMaterial {
    const intent = parseSessionCollaborationMaterial(input);
    return this.transaction(() => {
      const { contract, source, sourceRun } = this.assertMaterialWriter(credential, runId, readSource);
      const task = { taskNodeId: contract.taskNodeId, taskRevision: contract.revision, taskDigest: contract.digest };
      return this.request(`material:${intent.id}`, { task, source, epoch: credential.epoch, intent }, () => {
        const createdAt = this.now();
        if (intent.expiresAt !== undefined && intent.expiresAt <= createdAt) throw new Error('MATERIAL_EXPIRED');
        const checkedFiles = new Map<string, { path: string; sha256: string }>();
        const checkFile = (path: string) => {
          const checked = checkedFiles.get(path) ?? this.hashWorkspaceFile(path);
          checkedFiles.set(path, checked);
          checkedFiles.set(checked.path, checked);
          return checked;
        };
        const proofFiles = new Map<string, string>();
        const repairAttempt = this.repairAttempt(task.taskNodeId);
        for (const ref of intent.evidenceRefs) {
          const receipt = this.read<TaskEvidence>('SELECT json FROM task_evidence WHERE task_id=? AND id=?', task.taskNodeId, ref);
          if (!receipt || receipt.revision !== task.taskRevision || receipt.epoch !== credential.epoch ||
              (receipt.repairAttempt ?? 0) !== repairAttempt) throw new Error('MATERIAL_EVIDENCE_UNVERIFIED');
          for (const file of [receipt, ...(receipt.inputArtifacts ?? [])]) {
            const checked = checkFile(file.path);
            if (checked.sha256 !== file.sha256) throw new Error('TASK_EVIDENCE_STALE');
            proofFiles.set(checked.path, checked.sha256);
          }
        }
        const artifacts = intent.artifactRefs?.map(ref => {
          const current = checkFile(ref.path);
          if (current.sha256 !== ref.sha256) throw new Error('MATERIAL_ARTIFACT_HASH_MISMATCH');
          return current;
        });
        const artifactRefs = artifacts?.map(file => ({ path: relative(this.domain.worktree, file.path).replace(/\\/g, '/'), sha256: file.sha256 }));
        // A verified file only confirms statements whose bytes are bound to its receipt.
        const summaryHash = createHash('sha256').update(intent.summary).digest('hex');
        const backed = intent.kind === 'artifact' ? Boolean(artifacts?.length && artifacts.every(file => proofFiles.get(file.path) === file.sha256))
          : (intent.kind === 'fact' || intent.kind === 'decision') && Array.from(proofFiles.values()).includes(summaryHash);
        let version = 1;
        if (intent.supersedes) {
          const prior = this.linkedMaterial(credential, source, intent.supersedes);
          if (this.materialDisposition(prior) || prior.sensitivity !== intent.sensitivity ||
              (prior.state === 'evidence-backed' && !backed))
            throw new Error('MATERIAL_SUPERSESSION_REJECTED');
          version = prior.version + 1;
        }
        for (const ref of intent.conflictsWith ?? []) {
          const prior = this.linkedMaterial(credential, source, ref);
          if (intent.sensitivity === 'internal' && prior.sensitivity === 'restricted')
            throw new Error('MATERIAL_RELATION_SCOPE_MISMATCH');
        }
        const content = { ...intent, artifactRefs, kind: intent.kind === 'fact' && !backed ? 'claim' as const : intent.kind };
        const material: SessionCollaborationMaterial = {
          ...content, ...task, version, authorityId: this.domain.id, sourceGeneration: source.sessionGeneration,
          sourceRun, contentDigest: digest(content), state: backed ? 'evidence-backed' : 'claim', createdAt,
        };
        normalizeAutonomySessionScope(readSource(), source);
        this.event(task.taskNodeId, 'shared_material_published', material);
        return material;
      });
    });
  }
  private assertMaterialWriter(credential: TaskCredential, runId: string, readSource: () => AutonomySessionScope) {
    const source = readSource();
    if (source.sessionKey !== credential.sessionKey || source.sessionGeneration !== credential.generation)
      throw new Error('MATERIAL_SOURCE_SCOPE_MISMATCH');
    const sourceRun = normalizeRunScope({ runId, scope: source });
    const { contract } = this.assertOwner(credential);
    if (contract.state === 'cancelling') throw new Error('TASK_EXECUTION_NOT_RUNNING');
    const active = this.db.prepare('SELECT run_id FROM task_active_runs WHERE task_id=? AND epoch=?')
      .get(credential.taskNodeId, credential.epoch) as { run_id: string } | undefined;
    if (active && active.run_id !== sourceRun.runId) throw new Error('MATERIAL_SOURCE_RUN_STALE');
    return { contract, source, sourceRun };
  }
  private originalSharedMaterial(ref: SessionCollaborationMaterialRef) {
    const material = this.read<SessionCollaborationMaterial>('SELECT result AS json FROM task_requests WHERE id=?', `material:${ref.id}`);
    return material && equalMaterialRef(ref, materialReference(material)) ? material : null;
  }
  private linkedMaterial(credential: TaskCredential, source: AutonomySessionScope, ref: SessionCollaborationMaterialRef) {
    const original = this.originalSharedMaterial(ref);
    if (!original || original.taskNodeId !== credential.taskNodeId || !canReadMaterial(source, materialSource(original), original.sensitivity))
      throw new Error('MATERIAL_RELATION_SCOPE_MISMATCH');
    return original;
  }
  revokeSharedMaterial(
    credential: TaskCredential, reference: unknown, reason: unknown, runId: string, readSource: () => AutonomySessionScope,
  ) {
    const ref = parseMaterialReference(reference);
    const explanation = text(reason, 'MATERIAL_REVOCATION_REASON', 500);
    return this.transaction(() => {
      const { source, sourceRun } = this.assertMaterialWriter(credential, runId, readSource);
      this.linkedMaterial(credential, source, ref);
      return this.request(`material-revoke:${ref.id}`, { ref, reason: explanation }, () => {
        normalizeAutonomySessionScope(readSource(), source);
        const receipt = { ref, reason: explanation, sourceRun, sourceGeneration: source.sessionGeneration, revokedAt: this.now() };
        this.event(credential.taskNodeId, 'shared_material_revoked', receipt);
        return receipt;
      });
    });
  }
  sharedMaterialEvents(viewer: AutonomySessionScope, source: AutonomySessionScope, before: number, limit: number) {
    this.assertReadCurrent();
    if (!canReadMaterial(viewer, source, 'internal')) return [];
    return (this.db.prepare(`SELECT seq,json FROM task_events
      WHERE kind='shared_material_published' AND seq < ?
      AND json_extract(json,'$.sourceRun.scope.workspaceId') = ?
      AND json_extract(json,'$.sourceRun.scope.projectId') = ?
      AND json_extract(json,'$.sourceRun.scope.sessionKey') = ?
      AND json_extract(json,'$.sourceGeneration') = ?
      AND (json_extract(json,'$.sensitivity') = 'internal' OR
        (json_extract(json,'$.sensitivity') = 'restricted' AND ? = 1))
      ORDER BY seq DESC LIMIT ?`).all(before, source.workspaceId, source.projectId, source.sessionKey, source.sessionGeneration,
      Number(canReadMaterial(viewer, source, 'restricted')), Math.min(MATERIAL_SCAN_LIMIT + 1, limit)) as Array<Row & { seq: number }>)
      .map(({ seq, json }) => ({ seq, material: JSON.parse(json) as SessionCollaborationMaterial }));
  }
  readSharedMaterial(viewer: AutonomySessionScope, source: AutonomySessionScope, ref: SessionCollaborationMaterialRef) {
    this.assertReadCurrent();
    const material = this.originalSharedMaterial(ref);
    if (!material || !canReadMaterial(viewer, source, material.sensitivity)) return null;
    try { normalizeAutonomySessionScope(materialSource(material), source); } catch { return null; }
    return material;
  }
  private materialDisposition(material: SessionCollaborationMaterial): SessionCollaborationMaterialStatus | null {
    const revoked = this.db.prepare("SELECT 1 FROM task_events WHERE task_id=? AND kind='shared_material_revoked' AND json_extract(json,'$.ref.id')=?")
      .get(material.taskNodeId, material.id);
    if (revoked) return { state: 'revoked' };
    const successor = this.read<SessionCollaborationMaterial>(`SELECT json FROM task_events WHERE task_id=?
      AND kind='shared_material_published' AND json_extract(json,'$.supersedes.id')=? ORDER BY seq DESC LIMIT 1`, material.taskNodeId, material.id);
    return successor ? { state: 'superseded', related: [materialReference(successor)] } : null;
  }
  sharedMaterialStatus(material: SessionCollaborationMaterial, viewer: AutonomySessionScope, now: number): SessionCollaborationMaterialStatus {
    this.assertReadCurrent();
    const disposition = this.materialDisposition(material);
    if (disposition) return disposition;
    if (material.expiresAt !== undefined && material.expiresAt <= now) return { state: 'expired' };
    const contract = this.read<TaskContract>('SELECT json FROM task_contracts WHERE id=?', material.taskNodeId);
    if (!contract) return { state: 'unknown' };
    if (contract.revision !== material.taskRevision || contract.digest !== material.taskDigest) return { state: 'stale' };
    const files = [...material.artifactRefs ?? []];
    for (const ref of material.evidenceRefs) {
      const receipt = this.read<TaskEvidence>('SELECT json FROM task_evidence WHERE task_id=? AND id=?', material.taskNodeId, ref);
      if (!receipt) return { state: 'unknown' };
      if (receipt.revision !== material.taskRevision) return { state: 'stale' };
      files.push(receipt, ...(receipt.inputArtifacts ?? []));
    }
    try {
      const hashes = new Map<string, string>();
      for (const file of files) {
        const hash = hashes.get(file.path) ?? this.hashWorkspaceFile(file.path).sha256;
        if (hash !== file.sha256) return { state: 'stale' };
        hashes.set(file.path, hash);
      }
    } catch { return { state: 'unknown' }; }
    const conflicts = this.db.prepare(`SELECT e.json FROM task_events e WHERE e.task_id=? AND e.kind='shared_material_published'
      AND EXISTS (SELECT 1 FROM json_each(e.json,'$.conflictsWith') WHERE json_extract(value,'$.id')=?)
      ORDER BY e.seq DESC LIMIT ?`).all(material.taskNodeId, material.id, MATERIAL_SCAN_LIMIT + 1) as Row[];
    const related = conflicts.slice(0, MATERIAL_SCAN_LIMIT).map(row => JSON.parse(row.json) as SessionCollaborationMaterial)
      .filter(conflict => canReadMaterial(viewer, materialSource(conflict), conflict.sensitivity) &&
        (conflict.expiresAt === undefined || conflict.expiresAt > now) && conflict.taskRevision === contract.revision && !this.materialDisposition(conflict))
      .slice(0, 8).map(materialReference);
    // Exhausting a bounded history scan cannot prove that older live conflicts are absent.
    return related.length ? { state: 'conflict', related }
      : { state: conflicts.length > MATERIAL_SCAN_LIMIT ? 'unknown' : material.state };
  }
  readHistoricalSharedMaterial(viewer: AutonomySessionScope, source: AutonomySessionScope, ref: SessionCollaborationMaterialRef) {
    this.assertReadCurrent();
    try {
      if (this.binding(viewer.sessionKey, viewer.sessionGeneration)?.contract.taskNodeId !== ref.taskNodeId) return null;
    } catch (error) {
      if (error instanceof Error && error.message === 'TASK_GENERATION_STALE') return null;
      throw error;
    }
    const material = this.readSharedMaterial(viewer, source, ref);
    if (!material) return null;
    const retainedEvidence = this.retentionReceipts(material.taskNodeId).filter(receipt => receipt.source.kind === 'evidence' &&
      material.evidenceRefs.some(ref => receipt.source.sourceKey.startsWith(`evidence:${ref}:`)))
      .slice(0, 16).map(receipt => ({ receiptId: receipt.receiptId, sha256: receipt.source.sha256 }));
    return { material, state: 'unknown' as const, retainedEvidence };
  }
  recordMaterialObservations(observations: readonly TaskMaterialObservation[]) {
    if (!observations.length) return 0;
    return this.transaction(() => {
      let count = 0;
      for (const observation of observations) {
        const { reader, source, run, phase, ref } = observation;
        text(observation.id, 'MATERIAL_OBSERVATION_ID', 300);
        if (!canReadMaterial(reader, source, 'internal')) throw new Error('MATERIAL_OBSERVATION_SCOPE_MISMATCH');
        if (run) normalizeAutonomySessionScope({ ...run.scope, sessionGeneration: reader.sessionGeneration }, reader);
        if ((phase === 'presented') !== (run === null) ||
            (['prompt-used', 'outcome'].includes(phase) && !observation.modelCallId) ||
            (phase === 'outcome' && !/^[a-f0-9]{64}$/.test(observation.responseDigest ?? ''))) throw new Error('MATERIAL_OBSERVATION_IDENTITY_MISSING');
        let taskNodeId: TaskCredential['taskNodeId'];
        if (phase === 'prompt-used' || phase === 'outcome') {
          // A completed request belongs to its original model call, even after the reader changes tasks.
          const call = this.read<TaskModelCall>('SELECT result AS json FROM task_requests WHERE id=?', `model-call:${observation.modelCallId}`);
          if (!call || !run || call.runId !== run.runId || call.credential.sessionKey !== reader.sessionKey ||
              call.credential.generation !== reader.sessionGeneration) throw new Error('MATERIAL_OBSERVATION_CALL_MISMATCH');
          taskNodeId = call.credential.taskNodeId;
        } else {
          const task = this.binding(reader.sessionKey, reader.sessionGeneration);
          if (!task) continue;
          taskNodeId = task.contract.taskNodeId;
        }
        const reference = parseMaterialReference(ref);
        const key = digest([observation.id, phase, reference, reader, run, observation.modelCallId]);
        this.request(`material-observation:${key}`, observation, () => {
          this.event(taskNodeId, 'material_observation', observation);
          return true;
        });
        count++;
      }
      return count;
    });
  }
  traceSnapshot(taskNodeId: string): TaskTraceSnapshot {
    return this.transaction(() => {
      const task = this.get(text(taskNodeId, 'TASK_ID', 300));
      const ancestors: TaskContract[] = [];
      let parent = task.parentTaskNodeId;
      while (parent) {
        const view = this.get(parent);
        ancestors.push(view.contract); parent = view.parentTaskNodeId;
      }
      const descendants: TaskView[] = [];
      const pending = [...(task.childTaskNodeIds ?? [])], seen = new Set([taskNodeId]);
      while (pending.length) {
        const id = pending.shift()!;
        if (seen.has(id)) continue;
        seen.add(id);
        const child = this.get(id); descendants.push(child); pending.push(...(child.childTaskNodeIds ?? []));
      }
      const readEvents = (id: string): TaskTraceEvent[] => (this.db.prepare(`SELECT seq,kind,at,json FROM task_events WHERE task_id=? AND ${UNSCOPED_TASK_EVENT_FILTER} ORDER BY seq`)
        .all(id) as Array<{ seq: number; kind: string; at: number; json: string }>).map(({ json, ...row }) => ({ ...row, payload: JSON.parse(json) }));
      const events = readEvents(taskNodeId);
      const familyEvents = [events, ...descendants.map(child => readEvents(child.contract.taskNodeId))].flat();
      return { task, ancestors, descendants, events, evidence: this.getTaskEvidence(taskNodeId), retention: this.retentionReceipts(taskNodeId),
        operationIds: (this.db.prepare('SELECT id FROM task_operations WHERE task_id=?').all(taskNodeId) as Array<{ id: string }>).map(row => row.id),
        usageEvents: familyEvents.filter(event => ['model_call_started', 'model_usage', 'model_usage_conflict', 'model_context_observed'].includes(event.kind)),
        runEvents: familyEvents.filter(event => ['run_started', 'run_finished'].includes(event.kind)) };
    });
  }
  changes(
    consumer: string,
    limit = 100,
  ): {
    sequence: number;
    events: Array<{
      sequence: number;
      taskNodeId: string;
      kind: string;
      at: number;
      payload: unknown;
    }>;
  } {
    this.assertReadCurrent();
    text(consumer, "CONSUMER", 200);
    const sequence =
      (
        this.db.prepare("SELECT sequence FROM task_event_consumers WHERE id=?").get(consumer) as
          | { sequence: number }
          | undefined
      )?.sequence ?? 0;
    const rows = this.db
      .prepare(`SELECT seq,task_id,kind,at,json FROM task_events WHERE seq>? AND ${UNSCOPED_TASK_EVENT_FILTER} ORDER BY seq LIMIT ?`)
      .all(sequence, Math.max(1, Math.min(500, limit))) as Array<{
      seq: number;
      task_id: string;
      kind: string;
      at: number;
      json: string;
    }>;
    return {
      sequence,
      events: rows.map((row) => ({
        sequence: row.seq,
        taskNodeId: row.task_id,
        kind: row.kind,
        at: row.at,
        payload: JSON.parse(row.json),
      })),
    };
  }
  acknowledge(consumer: string, expectedSequence: number, throughSequence: number): void {
    text(consumer, "CONSUMER", 200);
    if (
      ![expectedSequence, throughSequence].every((n) => Number.isSafeInteger(n) && n >= 0) ||
      throughSequence < expectedSequence
    )
      throw new Error("TASK_EVENT_SEQUENCE_INVALID");
    this.transaction(() => {
      const current =
        (
          this.db.prepare("SELECT sequence FROM task_event_consumers WHERE id=?").get(consumer) as
            | { sequence: number }
            | undefined
        )?.sequence ?? 0;
      if (current === throughSequence) return;
      if (current !== expectedSequence) throw new Error("TASK_EVENT_SEQUENCE_CONFLICT");
      if (
        throughSequence > 0 &&
        !this.db.prepare("SELECT 1 FROM task_events WHERE seq=?").get(throughSequence)
      )
        throw new Error("TASK_EVENT_SEQUENCE_MISSING");
      this.db
        .prepare("INSERT OR REPLACE INTO task_event_consumers VALUES(?,?)")
        .run(consumer, throughSequence);
    });
  }
  private request<T>(id: string, payload: unknown, fn: () => T): T {
    text(id, "REQUEST_ID", 300);
    const hash = digest(payload);
    const old = this.db.prepare("SELECT hash,result FROM task_requests WHERE id=?").get(id) as
      | { hash: string; result: string }
      | undefined;
    if (old) {
      if (old.hash !== hash) throw new Error("TASK_IDEMPOTENCY_CONFLICT");
      return JSON.parse(old.result) as T;
    }
    const result = fn();
    this.db
      .prepare("INSERT INTO task_requests VALUES(?,?,?)")
      .run(id, hash, JSON.stringify(result));
    return result;
  }
  private checkDependencies(taskId: string, dependencies: string[], mustBeDone: boolean) {
    const visit = (id: string, seen: Set<string>) => {
      if (id === taskId || seen.has(id)) throw new Error("TASK_DEPENDENCY_CYCLE");
      const task = this.get(id).contract;
      const children = (
        this.db
          .prepare("SELECT child_id FROM task_plan_children WHERE parent_id=?")
          .all(id) as Array<{ child_id: string }>
      ).map((row) => row.child_id);
      for (const dep of [...(task.dependencies ?? []), ...children])
        visit(dep, new Set([...seen, id]));
    };
    for (const id of dependencies) {
      visit(id, new Set());
      if (mustBeDone && this.get(id).contract.state !== "done")
        throw new Error("TASK_DEPENDENCY_UNSATISFIED");
    }
  }
  create(
    input: TaskContractInput,
    requestId: string,
    existingNodeId?: string,
    origin: { source: string; sessionKey?: string } = { source: "task-ledger-core" },
  ): TaskResolution {
    const normalized = normalizeTaskContract(input);
    return this.transaction(() =>
      this.request(`create:${requestId}`, { normalized, existingNodeId }, () => {
        const fingerprint = digest(normalized);
        const key = normalized.businessKey
          ? JSON.stringify([normalized.businessKey, normalized.occurrenceKey ?? ""])
          : null;
        const row = (
          key
            ? this.db.prepare("SELECT id FROM task_contracts WHERE business_key=?").get(key)
            : this.db
                .prepare(
                  "SELECT id FROM task_contracts WHERE fingerprint=? AND state NOT IN ('done','cancelled') LIMIT 1",
                )
                .get(fingerprint)
        ) as { id: string } | undefined;
        if (row) {
          const existing = this.get(row.id);
          if (existingNodeId && existingNodeId !== row.id)
            throw new Error("TASK_ADOPTION_DUPLICATE_REQUIRES_LINK");
          if (key && existing.contract.digest !== fingerprint)
            throw new Error("TASK_BUSINESS_KEY_CONTRACT_CONFLICT");
          return { kind: "duplicate", task: existing };
        }
        const taskNodeId = (
          existingNodeId ? text(existingNodeId, "NODE_ID", 200) : randomUUID()
        ) as TaskId;
        this.checkDependencies(taskNodeId, normalized.dependencies ?? [], false);
        const at = this.now();
        const contract: TaskContract = {
          ...normalized,
          origin: { ...origin, requestId },
          taskNodeId,
          domain: this.domain.id,
          revision: 1,
          digest: fingerprint,
          state: "ready",
          createdAt: at,
          updatedAt: at,
        };
        this.db
          .prepare("INSERT INTO task_contracts VALUES(?,?,?,?,?,?)")
          .run(taskNodeId, fingerprint, key, contract.state, 1, JSON.stringify(contract));
        this.event(taskNodeId, "created", contract);
        return { kind: "created", task: this.get(taskNodeId) };
      }),
    );
  }
  revise(taskNodeId: string, expectedRevision: number, input: TaskContractInput): TaskView {
    return this.transaction(() => {
      if (this.projectPlanOrigin(this.get(taskNodeId).contract)) throw new Error("TASK_PROJECT_PLAN_REVISION_REQUIRED");
      return this.reviseContract(taskNodeId, expectedRevision, input);
    });
  }
  private reviseContract(taskNodeId: string, expectedRevision: number, input: TaskContractInput): TaskView {
    const normalized = normalizeTaskContract(input);
    return this.transaction(() => {
      const view = this.get(taskNodeId);
      if (view.contract.revision !== expectedRevision) throw new Error("TASK_REVISION_CONFLICT");
      if (view.contract.maxRepairAttempts !== undefined && normalized.maxRepairAttempts !== view.contract.maxRepairAttempts)
        throw new Error("TASK_REPAIR_BUDGET_IMMUTABLE");
      if (view.contract.maxRepairAttempts !== undefined || hasIndependentReview(view.contract)) {
        if (view.contract.acceptance.some(criterion => !normalized.acceptance.some(next => JSON.stringify(next) === JSON.stringify(criterion))))
          throw new Error('TASK_REVIEW_CRITERION_IMMUTABLE');
        if (view.contract.target !== normalized.target || view.contract.constraints.some(value => !normalized.constraints.includes(value)))
          throw new Error('TASK_REPAIR_SCOPE_IMMUTABLE');
      }
      if (["done", "cancelled"].includes(view.contract.state)) throw new Error("TASK_TERMINAL");
      if (view.pendingOperations) throw new Error("TASK_OPERATIONS_PENDING");
      this.assertReviewCycleBudgeted(taskNodeId);
      if (view.childTaskNodeIds?.some((id) => !["done", "cancelled"].includes(this.get(id).contract.state)))
        throw new Error("TASK_PLAN_CHILDREN_ACTIVE");
      if (view.parentTaskNodeId) {
        const inherited = this.get(view.parentTaskNodeId).contract.constraints;
        if (inherited.some((constraint) => !normalized.constraints.includes(constraint)))
          throw new Error("TASK_PARENT_CONSTRAINT_REQUIRED");
      }
      this.checkDependencies(taskNodeId, normalized.dependencies ?? [], false);
      if (view.childTaskNodeIds?.length) {
        this.event(taskNodeId, "plan_retired", { children: view.childTaskNodeIds });
        this.db.prepare("DELETE FROM task_plan_children WHERE parent_id=?").run(taskNodeId);
      }
      const updated: TaskContract = {
        ...view.contract,
        ...normalized,
        revision: expectedRevision + 1,
        digest: digest(normalized),
        state: "ready",
        updatedAt: this.now(),
      };
      this.db
        .prepare("UPDATE task_contracts SET fingerprint=?,business_key=? WHERE id=?")
        .run(
          updated.digest,
          normalized.businessKey
            ? JSON.stringify([normalized.businessKey, normalized.occurrenceKey ?? ""])
            : null,
          taskNodeId,
        );
      this.saveContract(updated);
      if (view.claim)
        this.saveClaim({ ...view.claim, epoch: view.claim.epoch + 1, state: "released" });
      this.db.prepare("DELETE FROM task_bindings WHERE task_id=?").run(taskNodeId);
      this.event(taskNodeId, "revised", updated);
      return this.get(taskNodeId);
    });
  }
  claim(taskNodeId: string, sessionKey: string, generation: string, requestId: string, expected?: TaskCredential): TaskView {
    text(sessionKey, "SESSION", 300);
    text(generation, "GENERATION", 200);
    return this.transaction(() => {
      return this.request(
        `claim:${requestId}`,
        { taskNodeId, sessionKey, generation, worktree: this.domain.worktree, ...(expected ? { expected } : {}) },
        () => {
          // Replaying a committed admission preserves its original precondition.
          // New admissions must match the captured owner, including after expiry.
          if (expected) {
            if (expected.taskNodeId !== taskNodeId) throw new Error("TASK_RESTART_RUN_AFTER_HANDOFF");
            this.assertOwner(expected, true);
          }
          const view = this.get(taskNodeId);
          if (!["ready", "doing"].includes(view.contract.state))
            throw new Error("TASK_NOT_CLAIMABLE");
          if (view.claim && view.claim.state !== "released") {
            if (
              view.claim.sessionKey === sessionKey &&
              view.claim.generation === generation &&
              view.claim.worktree === this.domain.worktree
            ) {
              if (view.claim.state === "active") return view;
              // An idle owner may continue after expiry, fencing every old credential.
              // Pending effects and clock rollback still require owner reconciliation.
              if (view.claim.state === "recovery_required" && view.claim.expiresAt <= this.now()
                && view.pendingOperations === 0)
                return this.handoff(view.claim, sessionKey, generation, this.domain.worktree);
            }
            throw new Error(`TASK_ALREADY_CLAIMED:${view.claim.sessionKey}`);
          }
          const binding = this.db
            .prepare("SELECT task_id FROM task_bindings WHERE session_key=?")
            .get(sessionKey) as { task_id: string } | undefined;
          if (binding && binding.task_id !== taskNodeId)
            throw new Error("TASK_SESSION_ALREADY_BOUND");
          this.checkDependencies(taskNodeId, view.contract.dependencies ?? [], true);
          this.checkDependencies(taskNodeId, view.childTaskNodeIds ?? [], true);
          const claim: TaskClaim = {
            taskNodeId: view.contract.taskNodeId,
            sessionKey: sessionKey as SessionKey,
            generation,
            epoch: (view.claim?.epoch ?? 0) + 1,
            attemptId: randomUUID(),
            worktree: this.domain.worktree,
            contractRevision: view.contract.revision,
            expiresAt: this.now() + LEASE_MS,
            state: "active",
          };
          this.saveClaim(claim);
          this.db
            .prepare("DELETE FROM task_references WHERE session_key=? AND task_id=?")
            .run(sessionKey, taskNodeId);
          this.db
            .prepare("INSERT OR REPLACE INTO task_bindings VALUES(?,?,?,?)")
            .run(sessionKey, taskNodeId, generation, claim.epoch);
          this.saveContract({ ...view.contract, state: "doing", updatedAt: this.now() });
          this.event(taskNodeId, "claimed", claim);
          return this.get(taskNodeId);
        },
      );
    });
  }
  start(input: {taskNodeId?: string; contract?: TaskContractInput; expectedContract?: Pick<TaskContract, "revision" | "digest">}, sessionKey: string, generation: string, requestId: string, expected?: TaskCredential): TaskView {
    if (Boolean(input.taskNodeId) === Boolean(input.contract)) throw new Error("TASK_START_ONE_TARGET_REQUIRED");
    return this.transaction(() => {
      const resolved = input.taskNodeId ?? this.create(input.contract!, `${requestId}:create`, undefined, {source:"runtime-task-tool",sessionKey}).task.contract.taskNodeId;
      if (input.expectedContract) {
        const current = this.get(resolved).contract;
        if (current.revision !== input.expectedContract.revision || current.digest !== input.expectedContract.digest)
          throw new Error("TASK_CONTRACT_STALE");
      }
      return this.claim(resolved,sessionKey,generation,`${requestId}:claim`,expected);
    });
  }
  sessionSnapshot(sessionKey: string, generation: string) {
    let task = this.binding(sessionKey,generation);
    if (!task) {
      const recent=this.db.prepare("SELECT c.task_id FROM task_claims c JOIN task_contracts t ON t.id=c.task_id WHERE c.session_key=? AND c.generation=? ORDER BY json_extract(t.json,'$.updatedAt') DESC,c.rowid DESC LIMIT 1").get(sessionKey,generation) as {task_id:string}|undefined;
      if (recent) task=this.view(recent.task_id);
    }
    return {task,children:(task?.childTaskNodeIds??[]).map(id=>this.view(id))};
  }
  sessionContextSnapshot(sessionKey: string, generation: string) {
    this.assertReadCurrent();
    // A deferred read snapshot keeps another connection's task switch out of this joined response.
    this.db.exec('SAVEPOINT task_context_snapshot');
    try {
      const capturedAt = this.now();
      const { task } = this.sessionSnapshot(sessionKey, generation);
      const context = task ? this.context(sessionKey, generation) : null;
      const evidence = task ? (this.db.prepare(`SELECT json FROM task_evidence
        WHERE task_id=? AND json_extract(json,'$.revision')=? ORDER BY rowid DESC LIMIT 50`)
        .all(task.contract.taskNodeId, task.contract.revision) as Row[])
        .map(row => JSON.parse(row.json) as TaskEvidence) : [];
      this.assertReadCurrent();
      return { task, context, evidence, capturedAt };
    } finally { this.db.exec('RELEASE SAVEPOINT task_context_snapshot'); }
  }
  sessionCoordinationSnapshot(sessionKey: string, generation: string,
    reader?: { sessionKey: string; generation: string }): TaskCoordinationFacts | null {
    this.assertReadCurrent();
    this.db.exec('SAVEPOINT task_coordination_snapshot');
    try {
      const target = this.binding(sessionKey, generation);
      if (!target) return null;
      const { taskNodeId, revision, digest: contractDigest, state } = target.contract;
      const peer = reader ? this.binding(reader.sessionKey, reader.generation) : null;
      const sameTask = peer?.contract.taskNodeId === taskNodeId && peer.contract.revision === revision && peer.contract.digest === contractDigest;
      // These are original checkpoint file references, not file locks or permission to write.
      const recordedPaths = (view: TaskView | null) => (view?.checkpoint?.artifacts ?? []).map(item => item.path)
        .filter(path => isAbsolute(path)).map(path => {
          const normalized = resolve(path).replace(/\\/g, '/');
          return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
        });
      const peerPaths = new Set(recordedPaths(peer));
      const sharedArtifacts = sameTask ? [] : [...new Set(recordedPaths(target).filter(path => peerPaths.has(path)))].slice(0, 4)
        .map(path => {
          const local = relative(this.domain.worktree, path).replace(/\\/g, '/');
          return !local || local === '..' || local.startsWith('../') || isAbsolute(local) ? `artifact:${digest(path).slice(0, 16)}` : local;
        });
      const claim = target.claim;
      const facts: TaskCoordinationFacts = { task: { taskNodeId, revision, digest: contractDigest, state }, referenceOnly: Boolean(target.referenceOnly),
        claim: claim ? { sessionKey: claim.sessionKey, generation: claim.generation, epoch: claim.epoch,
          state: claim.state, expiresAt: claim.expiresAt } : null,
        pendingOperations: target.pendingOperations,
        dependencies: (target.contract.dependencies ?? []).map(taskNodeId => ({ taskNodeId,
          state: this.read<TaskContract>('SELECT json FROM task_contracts WHERE id=?', taskNodeId)?.state ?? 'unknown' })),
        relation: peer ? sameTask ? 'same-task' : sharedArtifacts.length ? 'shared-artifact' : 'different' : 'unknown', sharedArtifacts,
        continuity: this.collaborationContinuity(sessionKey, generation, taskNodeId) };
      this.assertReadCurrent();
      return facts;
    } finally { this.db.exec('RELEASE SAVEPOINT task_coordination_snapshot'); }
  }
  assertOwner(credential: TaskCredential, allowPaused = false): TaskView {
    const view = this.get(credential.taskNodeId);
    const c = view.claim;
    if (
      !c ||
      c.epoch !== credential.epoch ||
      c.sessionKey !== credential.sessionKey ||
      c.generation !== credential.generation ||
      c.contractRevision !== view.contract.revision ||
      c.worktree !== this.domain.worktree
    )
      throw new Error("TASK_STALE_OWNER");
    if (!allowPaused && c.state === 'recovery_required' && view.contract.state === 'review') {
      return this.transaction(() => {
        const current = this.assertOwner(credential, true);
        if (current.claim?.state === 'active') return current;
        if (current.claim?.state !== 'recovery_required' || current.contract.state !== 'review')
          throw new Error('TASK_OWNER_NOT_ACTIVE');
        const run = this.db.prepare('SELECT epoch,run_id,owner_pid FROM task_active_runs WHERE task_id=?')
          .get(credential.taskNodeId) as { epoch: number; run_id: string; owner_pid: number | null } | undefined;
        if (current.pendingOperations || (run && (run.epoch > credential.epoch || !runProcessExited(run.owner_pid))))
          throw new Error('TASK_REVIEW_RECOVERY_NOT_IDLE');
        if (run) {
          this.db.prepare('DELETE FROM task_active_runs WHERE task_id=?').run(credential.taskNodeId);
          this.event(credential.taskNodeId, 'interrupted_review_run_reconciled', { runId: run.run_id, pid: run.owner_pid, epoch: run.epoch });
        }
        // Waiting for a reviewer expires a lease, not its candidate or writer identity.
        // Only an idle owner with the exact original epoch/generation is renewed.
        this.saveClaim({ ...current.claim, state: 'active', expiresAt: this.now() + LEASE_MS });
        this.event(credential.taskNodeId, 'review_lease_restored', { epoch: c.epoch, generation: c.generation });
        return this.get(credential.taskNodeId);
      });
    }
    if (
      !(c.state === "active" || (allowPaused && ["paused", "recovery_required"].includes(c.state)))
    )
      throw new Error("TASK_OWNER_NOT_ACTIVE");
    if (["done", "cancelled"].includes(view.contract.state)) throw new Error("TASK_TERMINAL");
    return view;
  }
  binding(sessionKey: string, generation?: string): TaskView | null {
    this.assertReadCurrent();
    const writer = this.db
      .prepare("SELECT task_id,generation FROM task_bindings WHERE session_key=?")
      .get(sessionKey) as { task_id: string; generation: string } | undefined;
    const row =
      writer ??
      (this.db
        .prepare("SELECT task_id,generation FROM task_references WHERE session_key=?")
        .get(sessionKey) as { task_id: string; generation: string } | undefined);
    if (!row) return null;
    if (generation && row.generation !== generation) throw new Error("TASK_GENERATION_STALE");
    return { ...this.view(row.task_id), ...(!writer ? { referenceOnly: true } : {}) };
  }
  collaborationContinuity(sessionKey: string, generation: string, taskNodeId: string): TaskCollaborationContinuity[] {
    this.assertReadCurrent();
    return (this.db.prepare(`SELECT json FROM task_events WHERE task_id=? AND kind='shared_material_continuity'
      AND json_extract(json,'$.sessionKey')=? AND json_extract(json,'$.generation')=? ORDER BY seq DESC LIMIT 8`)
      .all(taskNodeId, sessionKey, generation) as Row[]).map(row => JSON.parse(row.json) as TaskCollaborationContinuity);
  }
  private recordCollaborationContinuity(kind: TaskCollaborationContinuity['kind'], source: TaskView,
    sourceSessionKey: string, sourceGeneration: string, sessionKey: string, generation: string, before?: number) {
    // Historical transcript timestamps have millisecond precision: exclude the ambiguous boundary millisecond.
    const cutoff = before === undefined ? Number.MAX_SAFE_INTEGER : before - 1;
    const publications = (this.db.prepare(`SELECT json FROM task_events WHERE task_id=? AND kind='shared_material_published'
      AND json_extract(json,'$.sourceRun.scope.sessionKey')=? AND json_extract(json,'$.sourceGeneration')=?
      AND json_extract(json,'$.sensitivity')='internal' AND json_extract(json,'$.createdAt')<=? ORDER BY seq DESC LIMIT 5`)
      .all(source.contract.taskNodeId, sourceSessionKey, sourceGeneration, cutoff) as Row[])
      .map(row => JSON.parse(row.json) as SessionCollaborationMaterial);
    const inherited = this.collaborationContinuity(sourceSessionKey, sourceGeneration, source.contract.taskNodeId)
      .flatMap(item => item.materials).map(item => this.originalSharedMaterial(item.ref)).filter((item): item is SessionCollaborationMaterial => Boolean(item));
    const materials = [...new Map([...publications, ...inherited].filter(item => item.sensitivity === 'internal' && item.createdAt <= cutoff
      && ['claim', 'evidence-backed'].includes(this.sharedMaterialStatus(item, materialSource(item), this.now()).state))
      .map(item => [JSON.stringify(materialReference(item)), { source: materialSource(item), ref: materialReference(item) }])).values()];
    const { taskNodeId, revision, digest, state } = source.contract;
    this.event(taskNodeId, 'shared_material_continuity', { kind, sourceSessionKey, sourceGeneration, sessionKey, generation,
      task: { taskNodeId, revision, digest, state }, capturedAt: this.now(), materials: materials.slice(0, 4),
      truncated: materials.length > 4 || publications.length > 4 } satisfies TaskCollaborationContinuity);
  }
  inheritReference(sourceSessionKey: string, sourceGeneration: string, sessionKey: string, generation: string, before?: number): TaskView | null {
    text(sessionKey, "SESSION", 300); text(generation, "GENERATION", 200);
    if (sourceSessionKey === sessionKey) throw new Error("TASK_REFERENCE_SELF");
    return this.transaction(() => {
      const source = this.binding(sourceSessionKey, sourceGeneration);
      if (!source || ["done", "cancelled"].includes(source.contract.state)) return null;
      const existing = this.binding(sessionKey, generation);
      if (existing) {
        if (!existing.referenceOnly || existing.contract.taskNodeId !== source.contract.taskNodeId) throw new Error("TASK_REFERENCE_CONFLICT");
        return existing;
      }
      this.db.prepare("INSERT INTO task_references VALUES(?,?,?,?)").run(sessionKey, source.contract.taskNodeId, generation, "observer");
      this.event(source.contract.taskNodeId,"reference_inherited",{sourceSessionKey,sourceGeneration,sessionKey,generation});
      this.recordCollaborationContinuity('fork', source, sourceSessionKey, sourceGeneration, sessionKey, generation, before);
      return this.binding(sessionKey,generation);
    });
  }
  isSelectedReference(sessionKey: string, generation: string): boolean {
    this.assertReadCurrent();
    return Boolean(this.db.prepare("SELECT 1 FROM task_references WHERE session_key=? AND generation=? AND role='selected'").get(sessionKey, generation));
  }
  restoreSessionScope(sessionKey: string, previousGeneration: string, generation: string): TaskView | null {
    text(sessionKey, "SESSION", 300);
    text(previousGeneration, "GENERATION", 200);
    text(generation, "GENERATION", 200);
    return this.transaction(() => {
      const writer = this.db.prepare("SELECT task_id,generation FROM task_bindings WHERE session_key=?")
        .get(sessionKey) as { task_id: string; generation: string } | undefined;
      const reference = this.db.prepare("SELECT task_id,generation FROM task_references WHERE session_key=?")
        .get(sessionKey) as { task_id: string; generation: string } | undefined;
      if (!writer && !reference) return null;
      for (const row of [writer, reference]) {
        if (row && row.generation !== previousGeneration && row.generation !== generation) throw new Error("TASK_GENERATION_STALE");
      }
      const delegations = this.db.prepare("SELECT json FROM task_writer_delegations WHERE child_session=? OR json_extract(json,'$.parent.sessionKey')=?")
        .all(sessionKey, sessionKey) as Row[];
      if (delegations.some(row => {
        const delegation = JSON.parse(row.json) as TaskWriterDelegation;
        return delegation.phase !== "returned" && (delegation.child.sessionKey === sessionKey && delegation.child.generation === previousGeneration
          || delegation.parent.sessionKey === sessionKey && delegation.parent.generation === previousGeneration);
      })) throw new Error("TASK_DELEGATION_RECOVERY_REQUIRED");
      if (writer && writer.generation !== generation) {
        const view = this.get(writer.task_id);
        if (!view.claim) throw new Error("TASK_STALE_OWNER");
        const owner = this.assertOwner(view.claim!, true);
        if (owner.claim!.sessionKey !== sessionKey || owner.claim!.generation !== previousGeneration)
          throw new Error("TASK_STALE_OWNER");
        if (owner.pendingOperations || this.hasUnsettledRun(writer.task_id)) throw new Error("TASK_OPERATIONS_PENDING");
        this.assertReviewTransferAllowed(owner);
        const restored: TaskClaim = { ...owner.claim!, generation, epoch: owner.claim!.epoch + 1,
          attemptId: randomUUID(), expiresAt: this.now() + LEASE_MS,
          state: owner.claim!.state === "paused" ? "paused" : "active" };
        this.saveClaim(restored);
        this.db.prepare("UPDATE task_bindings SET generation=?,epoch=? WHERE session_key=? AND generation=?")
          .run(generation, restored.epoch, sessionKey, previousGeneration);
        this.saveContract({ ...owner.contract, updatedAt: this.now() });
        this.event(writer.task_id, "session_restored", { sessionKey, previousGeneration, generation,
          previous: credentialIdentity(owner.claim!), claim: restored });
      }
      if (reference && reference.generation !== generation) {
        this.db.prepare("UPDATE task_references SET generation=? WHERE session_key=? AND generation=?")
          .run(generation, sessionKey, previousGeneration);
        this.event(reference.task_id, "reference_restored", { sessionKey, previousGeneration, generation });
      }
      return this.binding(sessionKey, generation);
    });
  }
  sessionReference(sessionKey: string, generation: string, taskNodeId: string): TaskView | null {
    this.assertReadCurrent();
    const reference = this.db.prepare("SELECT 1 FROM task_references WHERE session_key=? AND generation=? AND task_id=?")
      .get(sessionKey, generation, taskNodeId);
    return reference ? { ...this.get(taskNodeId), referenceOnly: true } : null;
  }
  selectReference(taskNodeId: string, sessionKey: string, generation: string, requestId: string): TaskView {
    text(sessionKey, "SESSION", 300); text(generation, "GENERATION", 200);
    this.transaction(() => this.request(`select:${requestId}`, {taskNodeId,sessionKey,generation}, () => {
      this.get(taskNodeId);
      const current = this.binding(sessionKey, generation);
      if (current?.contract.taskNodeId === taskNodeId && (!current.referenceOnly || this.isSelectedReference(sessionKey, generation))) return current;
      if (current?.claim && !current.referenceOnly) {
        if (this.db.prepare("SELECT 1 FROM task_active_runs WHERE task_id=? AND epoch=?").get(current.claim.taskNodeId, current.claim.epoch))
          throw new Error("TASK_RUN_ALREADY_ACTIVE");
        this.control(current.claim, "release");
      }
      this.db.prepare("INSERT OR REPLACE INTO task_references VALUES(?,?,?,?)").run(sessionKey, taskNodeId, generation, "selected");
      this.event(taskNodeId, "selected", {sessionKey,generation});
      return this.binding(sessionKey, generation)!;
    }));
    return this.binding(sessionKey, generation)!;
  }
  private saveWriterDelegation(delegation: TaskWriterDelegation): void {
    this.db
      .prepare(
        "INSERT INTO task_writer_delegations VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET json=excluded.json",
      )
      .run(
        delegation.delegationId,
        delegation.taskNodeId,
        delegation.child.sessionKey,
        JSON.stringify(delegation),
      );
  }
  worktreeTaskReferences(worktree: string): string[] {
    return [...new Set([...this.worktreeLiveTaskReferences(worktree), ...this.worktreeArtifactReferences(worktree).map(ref => ref.taskNodeId)])];
  }
  recordedExecutionWorktrees(): string[] {
    this.assertReadCurrent();
    const roots = (this.db.prepare('SELECT json FROM task_claims')
      .all() as Row[]).map(row => (JSON.parse(row.json) as TaskClaim).worktree);
    for (const row of this.db.prepare('SELECT json FROM task_writer_delegations').all() as Row[]) {
      const value = JSON.parse(row.json) as TaskWriterDelegation;
      roots.push(value.parentWorktree, value.childWorktree);
    }
    for (const row of this.db.prepare("SELECT json FROM task_events WHERE kind IN ('claimed','handoff','checkpoint')").all() as Row[]) {
      const value = JSON.parse(row.json) as { worktree?: string };
      if (value.worktree) roots.push(value.worktree);
    }
    return [...new Set(roots)];
  }
  private worktreeLiveTaskReferences(worktree: string): string[] {
    this.assertReadCurrent();
    const root = canonicalPath(worktree);
    const rows = this.db
      .prepare(
        "SELECT c.id,cl.json AS claim FROM task_contracts c LEFT JOIN task_claims cl ON cl.task_id=c.id WHERE c.state NOT IN ('done','cancelled') OR cl.state != 'released' OR EXISTS (SELECT 1 FROM task_operations o WHERE o.task_id=c.id AND o.state IN ('started','unknown'))",
      )
      .all() as Array<{ id: string; claim: string | null }>;
    const ids = new Set(
      rows
        .filter((row) => row.claim && (JSON.parse(row.claim) as TaskClaim).worktree === root)
        .map((row) => row.id),
    );
    for (const row of this.db
      .prepare(
        "SELECT d.json,c.state FROM task_writer_delegations d JOIN task_contracts c ON c.id=d.task_id",
      )
      .all() as Array<Row & { state: string }>) {
      const d = JSON.parse(row.json) as TaskWriterDelegation;
      if ((d.phase !== 'returned' || !['done', 'cancelled'].includes(row.state)) && (d.childWorktree === root || d.parentWorktree === root)) ids.add(d.taskNodeId);
    }
    return [...ids];
  }
  /** Historical references are resolved against their recorded writer, never the current claim. */
  worktreeArtifactReferences(worktree: string): TaskArtifactReference[] {
    this.assertReadCurrent();
    const root = canonicalPath(worktree), references = new Map<string, TaskArtifactReference>();
    const writers = new Map<string, string>(), checkpoints = new Set<string>(), evidenceEvents = new Set<string>();
    type Artifact = { path: string; sha256: string };
    const retain = (taskNodeId: string, kind: TaskArtifactReference['kind'], key: string, artifacts: Artifact[] | undefined, origin?: string) => {
      for (const [index, artifact] of (artifacts ?? []).entries()) {
        if (!isAbsolute(artifact.path) && !origin) throw new Error('TASK_ARTIFACT_ORIGIN_UNKNOWN');
        const full = resolve(origin ?? root, artifact.path);
        if (!withinPath(root, full) && !(existsSync(full) && withinPath(root, canonicalPath(full)))) continue;
        if (!/^[a-f0-9]{64}$/.test(artifact.sha256)) throw new Error('TASK_INVALID_ARTIFACTS');
        const sourceKey = `${key}:${index}`;
        references.set(`${taskNodeId}:${sourceKey}`, { taskNodeId, sourceKey, kind, worktree: root,
          path: (process.platform === 'win32' ? full.toLowerCase() : full).replace(/\\/g, '/'), sha256: artifact.sha256 });
      }
    };
    const evidence = (taskId: string, value: TaskEvidence, origin?: string) => {
      const artifacts = [...new Map([{ path: value.path, sha256: value.sha256 }, ...(value.inputArtifacts ?? [])]
        .map(artifact => [JSON.stringify(artifact), artifact])).values()];
      retain(taskId, 'evidence', `evidence:${value.receiptId}`, artifacts, origin);
    };
    for (const row of this.db.prepare("SELECT seq,task_id,kind,json FROM task_events WHERE kind IN ('claimed','handoff','delegation_prepared','writer_returned','checkpoint','evidence','owner_verified') ORDER BY seq")
      .all() as Array<{ seq: number; task_id: string; kind: string; json: string }>) {
      const value = JSON.parse(row.json);
      if ((row.kind === 'claimed' || row.kind === 'handoff') && value.worktree) writers.set(row.task_id, value.worktree);
      if (row.kind === 'delegation_prepared') {
        retain(row.task_id, 'delegation_candidate', `delegation:${value.delegationId}`, value.candidateArtifacts, value.parentWorktree);
        if (value.mode === 'writer' && value.childWorktree) writers.set(row.task_id, value.childWorktree);
      }
      if (row.kind === 'writer_returned' && value.to?.worktree) writers.set(row.task_id, value.to.worktree);
      if (row.kind === 'checkpoint') {
        checkpoints.add(row.task_id);
        retain(row.task_id, 'checkpoint', `checkpoint:${row.seq}`, value.artifacts, value.worktree ?? writers.get(row.task_id));
      }
      if (row.kind === 'evidence' || row.kind === 'owner_verified') {
        evidenceEvents.add(`${row.task_id}:${value.receiptId}`);
        evidence(row.task_id, value, writers.get(row.task_id));
      }
    }
    for (const row of this.db.prepare('SELECT task_id,json FROM task_checkpoints').all() as Array<Row & { task_id: string }>) {
      if (!checkpoints.has(row.task_id)) retain(row.task_id, 'checkpoint', 'checkpoint:legacy', JSON.parse(row.json).artifacts, writers.get(row.task_id));
    }
    for (const row of this.db.prepare('SELECT task_id,json FROM task_evidence').all() as Array<Row & { task_id: string }>) {
      const value = JSON.parse(row.json) as TaskEvidence;
      if (!evidenceEvents.has(`${row.task_id}:${value.receiptId}`)) evidence(row.task_id, value, writers.get(row.task_id));
    }
    return [...references.values()];
  }
  retentionReceipts(taskNodeId: string): TaskArtifactRetentionReceipt[] {
    this.assertReadCurrent();
    return (this.db.prepare("SELECT json FROM task_events WHERE task_id=? AND kind='artifact_retained' ORDER BY seq").all(taskNodeId) as Row[])
      .map(row => JSON.parse(row.json) as TaskArtifactRetentionReceipt);
  }
  readRetainedArtifact(taskNodeId: string, receiptId: string): Buffer {
    const receipt = this.retentionReceipts(taskNodeId).find(item => item.receiptId === receiptId);
    if (!receipt || receipt.source.taskNodeId !== taskNodeId) throw new Error('TASK_RETENTION_RECEIPT_NOT_FOUND');
    return readRetainedTaskArtifact(receipt);
  }
  readRetainedArtifactPage(taskNodeId: string, receiptId: string, offset = 0, length = 16_384) {
    if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(length) || length < 1 || length > 65_536)
      throw new Error('TASK_ARTIFACT_RANGE_INVALID');
    const receipt = this.retentionReceipts(taskNodeId).find(item => item.receiptId === receiptId);
    if (!receipt || receipt.source.taskNodeId !== taskNodeId) throw new Error('TASK_RETENTION_RECEIPT_NOT_FOUND');
    const bytes = readRetainedTaskArtifact(receipt);
    if (offset > bytes.length) throw new Error('TASK_ARTIFACT_RANGE_INVALID');
    const end = Math.min(bytes.length, offset + length);
    return { receipt, offset, sizeBytes: bytes.length, nextOffset: end < bytes.length ? end : null,
      encoding: 'base64' as const, content: bytes.subarray(offset, end).toString('base64') };
  }
  /** Receipts commit before deletion so a crash cannot erase the only recovery locator. */
  prepareWorktreeCleanup(worktree: string, repository: string, operationId: string): string {
    text(operationId, 'CLEANUP_OPERATION', 300);
    return this.transaction(() => {
      const root = canonicalPath(worktree);
      if (withinPath(root, resolve(this.domain.database))) throw new Error('TASK_WORKTREE_CONTAINS_AUTHORITY_DATABASE');
      if (this.worktreeLiveTaskReferences(root).length) throw new Error('TASK_WORKTREE_HAS_UNFINISHED_TASKS');
      const references = this.worktreeArtifactReferences(root);
      const cleanupId = `${operationId}:${digest(references)}`;
      for (const source of references) {
        const existing = this.retentionReceipts(source.taskNodeId).find(receipt => receipt.source.sourceKey === source.sourceKey);
        if (existing) {
          if (JSON.stringify(existing.source) !== JSON.stringify(source)) throw new Error('TASK_RETENTION_RECEIPT_CONFLICT');
          readRetainedTaskArtifact(existing);
        } else {
          const receipt = retainTaskArtifact(repository, source);
          this.request(`retain:${source.taskNodeId}:${source.sourceKey}`, source, () => {
            this.event(source.taskNodeId, 'artifact_retained', receipt);
            return receipt;
          });
        }
      }
      for (const taskNodeId of new Set(references.map(ref => ref.taskNodeId))) {
        const receiptIds = this.retentionReceipts(taskNodeId).filter(receipt => receipt.source.worktree === root).map(receipt => receipt.receiptId);
        this.request(`cleanup-prepared:${cleanupId}:${taskNodeId}`, { worktree: root, receiptIds }, () => {
          this.event(taskNodeId, 'worktree_cleanup_prepared', { operationId: cleanupId, worktree: root, receiptIds, actor: 'agent' });
          return true;
        });
      }
      return cleanupId;
    });
  }
  withWorktreeCleanup<T>(worktree: string, effect: () => T): T {
    return this.transaction(() => {
      if (this.worktreeLiveTaskReferences(worktree).length) throw new Error('TASK_WORKTREE_HAS_UNFINISHED_TASKS');
      for (const source of this.worktreeArtifactReferences(worktree)) {
        const receipt = this.retentionReceipts(source.taskNodeId).find(item => item.source.sourceKey === source.sourceKey);
        if (!receipt || JSON.stringify(receipt.source) !== JSON.stringify(source)) throw new Error('TASK_WORKTREE_REFERENCES_RETAINED');
        readRetainedTaskArtifact(receipt);
      }
      const result = effect();
      if (result && typeof (result as { then?: unknown }).then === 'function') throw new Error('TASK_RETENTION_REQUIRES_SYNC_EFFECT');
      return result;
    });
  }
  completeWorktreeCleanup(operationId: string, worktree: string): void {
    this.transaction(() => {
      if (existsSync(worktree)) throw new Error('TASK_CLEANUP_PATH_STILL_EXISTS');
      for (const row of this.db.prepare("SELECT task_id,json FROM task_events WHERE kind='worktree_cleanup_prepared'").all() as Array<Row & { task_id: string }>) {
        const value = JSON.parse(row.json) as { operationId: string; worktree: string; receiptIds: string[] };
        if (value.operationId !== operationId || value.worktree !== worktree) continue;
        for (const id of value.receiptIds) this.readRetainedArtifact(row.task_id, id);
        this.request(`cleanup-completed:${operationId}:${row.task_id}`, value, () => {
          this.event(row.task_id, 'worktree_cleanup_completed', { ...value, actor: 'agent' });
          return true;
        });
      }
    });
  }
  delegationForChild(childSessionKey: string): TaskWriterDelegation | null {
    this.assertReadCurrent();
    return this.read<TaskWriterDelegation>(
      "SELECT json FROM task_writer_delegations WHERE child_session=?",
      childSessionKey,
    );
  }
  writerDelegationFor(credential: TaskCredential): TaskWriterDelegation | null {
    const d = this.delegationForChild(credential.sessionKey);
    return d?.mode === "writer" && d.taskNodeId === credential.taskNodeId
      && d.child.generation === credential.generation && d.child.epoch === credential.epoch ? d : null;
  }
  markDelegationRecoveryRequired(childSessionKey: string, receipt: NonNullable<TaskWriterDelegation['terminalReceipt']>, reason: string): TaskWriterDelegation {
    return this.transaction(() => {
      const delegation = this.delegationForChild(childSessionKey);
      if (!delegation || delegation.childRunId !== receipt.runId) throw new Error('TASK_DELEGATION_TERMINAL_MISMATCH');
      if (delegation.phase === 'returned') return delegation;
      delegation.phase = 'recovery_required'; delegation.terminalReceipt = receipt;
      this.saveWriterDelegation(delegation);
      this.event(delegation.taskNodeId, 'delegation_recovery_required', { delegationId: delegation.delegationId, reason });
      return delegation;
    });
  }
  prepareWriterDelegation(
    parent: TaskCredential,
    input: {
      delegationId: string;
      childSessionKey: string;
      childGeneration: string;
      childWorktree: string;
      childRunId: string;
      mode: "writer" | "observer";
      authorityBasis?: TaskWriterDelegation['authorityBasis'];
      reviewReservationId?: string;
      verifier?: boolean;
    },
  ): TaskWriterDelegation {
    text(input.childGeneration, "CHILD_GENERATION", 200);
    text(input.childSessionKey, "CHILD_SESSION", 300);
    text(input.childRunId, "CHILD_RUN", 300);
    text(input.delegationId, "DELEGATION_ID", 300);
    if (input.childSessionKey === parent.sessionKey) throw new Error("TASK_DELEGATION_SELF");
    if (input.reviewReservationId && (input.mode !== 'observer' || input.verifier !== true))
      throw new Error('TASK_REVIEW_RESERVATION_REQUIRED');
    this.assertAuthorityCurrent();
    if (this.relatedDomain(input.childWorktree).id !== this.domain.id)
      throw new Error("TASK_DELEGATION_DOMAIN_MISMATCH");
    return this.transaction(() => {
      const prior = this.delegationForChild(input.childSessionKey);
      if (prior) {
        if (
          prior.delegationId !== input.delegationId ||
          prior.parent.epoch !== parent.epoch ||
          prior.parent.sessionKey !== parent.sessionKey ||
          prior.child.generation !== input.childGeneration ||
          prior.childRunId !== input.childRunId ||
          prior.mode !== input.mode
        )
          throw new Error("TASK_DELEGATION_IDENTITY_CONFLICT");
        return prior;
      }
      const view = this.assertOwner(parent);
      if (input.mode === "writer" && (view.contract.maxRepairAttempts !== undefined || hasIndependentReview(view.contract)) &&
          this.db.prepare("SELECT 1 FROM task_submissions WHERE task_id=?").get(parent.taskNodeId))
        throw new Error("TASK_REPAIR_REQUIRED");
      if (
        view.contract.state !== "doing" &&
        !(input.mode === "observer" && view.contract.state === "review")
      )
        throw new Error("TASK_EXECUTION_NOT_RUNNING");
      if (this.binding(input.childSessionKey)) throw new Error("TASK_SESSION_ALREADY_BOUND");
      const submissionSequence = input.mode === 'observer' && input.verifier === true && view.contract.state === 'review'
        ? this.submission(parent).sequence : undefined;
      if (input.mode === 'observer' && hasIndependentReview(view.contract) &&
          view.contract.state === 'doing' && this.db.prepare('SELECT 1 FROM task_submissions WHERE task_id=?').get(parent.taskNodeId))
        throw new Error('TASK_REPAIR_REQUIRED');
      if (submissionSequence !== undefined) {
        const reservation = this.read<{ id: string; credential: TaskCredential }>(
          "SELECT json FROM task_events WHERE task_id=? AND kind='review_reserved' AND json_extract(json,'$.sequence')=? ORDER BY seq DESC LIMIT 1",
          parent.taskNodeId, submissionSequence);
        if (reservation && (input.reviewReservationId !== reservation.id ||
          JSON.stringify(reservation.credential) !== JSON.stringify(credentialIdentity(parent)) ||
          this.db.prepare("SELECT 1 FROM task_events WHERE task_id=? AND kind='review_dispatched' AND json_extract(json,'$.id')=?").get(parent.taskNodeId, reservation.id)))
          throw new Error('TASK_REVIEW_RESERVATION_REQUIRED');
        if (!reservation && input.reviewReservationId) throw new Error('TASK_REVIEW_RESERVATION_REQUIRED');
      }
      // Generic role dispatch shares the same review limit as task_control.review.
      if (submissionSequence !== undefined && hasIndependentReview(view.contract) &&
          this.db.prepare("SELECT 1 FROM task_writer_delegations WHERE task_id=? AND json_extract(json,'$.submissionSequence')=? LIMIT 1")
            .get(parent.taskNodeId, submissionSequence))
        throw new Error('TASK_REVIEW_ALREADY_DISPATCHED');
      const pending = this.db
        .prepare(
          "SELECT id,kind,epoch,state FROM task_operations WHERE task_id=? AND state IN ('started','unknown')",
        )
        .all(parent.taskNodeId) as Array<{
        id: string;
        kind: string;
        epoch: number;
        state: string;
      }>;
      if (
        input.mode === "writer" &&
        pending.some(
          (op) =>
            op.epoch !== parent.epoch ||
            op.state !== "started" ||
            !TASK_DELEGATION_DISPATCH_TOOLS.includes(op.kind),
        )
      )
        throw new Error("TASK_OPERATIONS_PENDING");
      const child: TaskClaim = {
        ...view.claim!,
        sessionKey: input.childSessionKey as SessionKey,
        generation: input.childGeneration,
        epoch: view.claim!.epoch + 1,
        worktree: canonicalPath(input.childWorktree),
        attemptId: randomUUID(),
        expiresAt: this.now() + LEASE_MS,
        state: "active",
      };
      const delegation: TaskWriterDelegation = {
        delegationId: input.delegationId,
        taskNodeId: parent.taskNodeId,
        parent: {
          taskNodeId: parent.taskNodeId,
          sessionKey: parent.sessionKey,
          generation: parent.generation,
          epoch: parent.epoch,
        },
        parentWorktree: this.domain.worktree,
        child: {
          taskNodeId: child.taskNodeId,
          sessionKey: child.sessionKey,
          generation: child.generation,
          epoch: child.epoch,
        },
        childWorktree: child.worktree,
        childRunId: input.childRunId,
        mode: input.mode,
        phase: "prepared",
        dispatchOperationIds: input.mode === "writer" ? pending.map((op) => op.id) : [],
        contractRevision: view.contract.revision,
        ...(input.authorityBasis ? { authorityBasis: input.authorityBasis } : {}),
        candidateArtifacts: input.mode === "observer" ? this.candidateArtifacts(parent) : undefined,
        submissionSequence,
        reviewReservationId: input.reviewReservationId,
        verifier: input.verifier,
      };
      if (input.mode === "writer") {
        for (const op of pending)
          this.db.prepare("UPDATE task_operations SET state='delegated' WHERE id=?").run(op.id);
        this.saveClaim(child);
        this.db.prepare("DELETE FROM task_bindings WHERE task_id=?").run(parent.taskNodeId);
        this.db
          .prepare("INSERT INTO task_bindings VALUES(?,?,?,?)")
          .run(child.sessionKey, child.taskNodeId, child.generation, child.epoch);
        this.db
          .prepare("INSERT OR REPLACE INTO task_references VALUES(?,?,?,?)")
          .run(parent.sessionKey, parent.taskNodeId, parent.generation, "coordinator");
      } else
        this.db
          .prepare("INSERT INTO task_references VALUES(?,?,?,?)")
          .run(child.sessionKey, child.taskNodeId, child.generation, "observer");
      this.saveWriterDelegation(delegation);
      this.event(parent.taskNodeId, "delegation_prepared", delegation);
      return delegation;
    });
  }
  recordDelegationDispatch(
    childSessionKey: string,
    runId: string,
    phase: "dispatched" | "unknown",
  ): void {
    this.transaction(() => {
      const d = this.delegationForChild(childSessionKey);
      if (!d) throw new Error("TASK_DELEGATION_NOT_FOUND");
      if (d.phase === "returned") return;
      if (d.childRunId !== runId) throw new Error("TASK_DELEGATION_RUN_MISMATCH");
      d.phase = phase;
      this.saveWriterDelegation(d);
      this.event(d.taskNodeId, "delegation_dispatch", {
        delegationId: d.delegationId,
        phase,
        runId,
      });
    });
  }
  returnDelegatedWriter(
    childSessionKey: string,
    receipt: { runId: string; endedAt: number; outcome: string; parentGeneration: string },
  ): TaskWriterDelegation | null {
    return this.transaction(() => {
      const d = this.delegationForChild(childSessionKey);
      if (!d) return null;
      if (
        d.childRunId !== receipt.runId ||
        !Number.isFinite(receipt.endedAt) ||
        receipt.endedAt <= 0
      )
        throw new Error("TASK_DELEGATION_TERMINAL_MISMATCH");
      if (d.phase === "returned") return d;
      const view = this.get(d.taskNodeId);
      if (view.contract.state === "cancelling" && view.claim && this.writerDelegationFor(view.claim)?.delegationId === d.delegationId) {
        d.phase = "returned";
        d.terminalReceipt = { ...receipt, outcome: "cancelled" };
        this.saveWriterDelegation(d);
        this.settleCancellation(d.taskNodeId);
        return d;
      }
      const parentBinding = this.db
        .prepare("SELECT task_id FROM task_bindings WHERE session_key=?")
        .get(d.parent.sessionKey) as { task_id: string } | undefined;
      const pauseFailedChild = d.mode === "writer" && view.contract.origin.source === "project-plan-child"
        && view.contract.state === "doing" && ["error", "timeout"].includes(receipt.outcome);
      const activeRun = pauseFailedChild ? this.db
        .prepare("SELECT owner_pid FROM task_active_runs WHERE task_id=? AND epoch=?")
        .get(d.taskNodeId, d.child.epoch) as { owner_pid: number | null } | undefined : undefined;
      if (
        receipt.parentGeneration !== d.parent.generation ||
        (d.mode === "writer" &&
          (view.pendingOperations || (activeRun && !runProcessExited(activeRun.owner_pid)) ||
            (parentBinding && parentBinding.task_id !== d.taskNodeId)))
      ) {
        d.phase = "recovery_required";
        d.terminalReceipt = receipt;
        this.saveWriterDelegation(d);
        this.event(d.taskNodeId, "delegation_recovery_required", {
          delegationId: d.delegationId,
          pending: view.pendingOperations,
        });
        return d;
      }
      if (d.mode === "writer" && !["done", "cancelled"].includes(view.contract.state)) {
        const c = view.claim;
        if (
          !c ||
          c.sessionKey !== d.child.sessionKey ||
          c.generation !== d.child.generation ||
          c.epoch !== d.child.epoch
        )
          throw new Error("TASK_DELEGATION_STALE_CHILD");
        const parentWorktree = canonicalPath(d.parentWorktree);
        const returned: TaskClaim = {
          ...c,
          sessionKey: d.parent.sessionKey,
          generation: d.parent.generation,
          worktree: parentWorktree,
          epoch: c.epoch + 1,
          expiresAt: this.now() + LEASE_MS,
          state: pauseFailedChild ? "released" : "active",
          attemptId: randomUUID(),
        };
        this.saveClaim(returned);
        this.db.prepare("DELETE FROM task_bindings WHERE task_id=?").run(d.taskNodeId);
        if (pauseFailedChild) {
          this.saveContract({ ...view.contract, state: "paused", updatedAt: this.now() });
          this.event(d.taskNodeId, "project_child_paused", { from: d.child, claim: returned, receipt });
        } else {
          this.db.prepare("INSERT INTO task_bindings VALUES(?,?,?,?)")
            .run(returned.sessionKey, returned.taskNodeId, returned.generation, returned.epoch);
          this.db.prepare("DELETE FROM task_references WHERE session_key=?").run(returned.sessionKey);
          this.event(d.taskNodeId, "writer_returned", { from: d.child, to: returned, receipt });
        }
        this.db
          .prepare("INSERT OR REPLACE INTO task_references VALUES(?,?,?,?)")
          .run(c.sessionKey, c.taskNodeId, c.generation, "observer");
      }
      d.phase = "returned";
      d.terminalReceipt = receipt;
      this.saveWriterDelegation(d);
      return d;
    });
  }
  control(credential: TaskCredential, action: "renew" | "pause" | "release" | "cancel"): TaskView {
    return this.transaction(() => {
      if (action === "cancel") {
        const planned = this.get(credential.taskNodeId);
        if (planned.childTaskNodeIds?.length) {
          const c = planned.claim;
          const reference = this.db.prepare("SELECT task_id,generation,role FROM task_references WHERE session_key=?").get(credential.sessionKey) as {task_id:string;generation:string;role:string}|undefined;
          if (c?.state === "released" && c.epoch === credential.epoch && c.sessionKey === credential.sessionKey && c.generation === credential.generation && c.worktree === this.domain.worktree && reference?.task_id === c.taskNodeId && reference.generation === c.generation && reference.role === "coordinator") {
            this.cancelPlan(planned.contract.taskNodeId);
            return this.get(credential.taskNodeId);
          }
        }
      }
      const view = this.assertOwner(credential, action !== "renew");
      if (action === 'pause' || action === 'release') this.assertReviewTransferAllowed(view);
      const worker = action === "cancel" ? this.writerDelegationFor(credential) : null;
      if (action === "cancel" && (view.childTaskNodeIds?.length || view.contract.state === "cancelling"
        || (worker && worker.phase !== "returned"))) {
        this.cancelPlan(credential.taskNodeId);
        return this.get(credential.taskNodeId);
      }
      if (action === "cancel" && (view.pendingOperations || this.hasUnsettledRun(credential.taskNodeId))) {
        this.saveContract({ ...view.contract, state: "cancelling", updatedAt: this.now() });
        this.event(credential.taskNodeId, "cancel_requested", {
          epoch: credential.epoch,
          pendingOperations: view.pendingOperations,
        });
        return this.get(credential.taskNodeId);
      }
      if (action !== "renew" && view.pendingOperations) throw new Error("TASK_OPERATIONS_PENDING");
      const claim = view.claim!;
      if (action === "renew") this.saveClaim({ ...claim, expiresAt: this.now() + LEASE_MS });
      else {
        this.saveClaim({
          ...claim,
          state: action === "pause" ? "paused" : "released",
          epoch: claim.epoch + 1,
        });
        if (action !== "pause")
          this.db.prepare("DELETE FROM task_bindings WHERE task_id=?").run(credential.taskNodeId);
        this.saveContract({
          ...view.contract,
          state: action === "cancel" ? "cancelled" : action === "pause" ? "paused" : "ready",
          updatedAt: this.now(),
        });
        this.event(credential.taskNodeId, action, { epoch: claim.epoch });
        if (action === "cancel" && view.parentTaskNodeId) this.settleCancellation(view.parentTaskNodeId);
      }
      return this.get(credential.taskNodeId);
    });
  }
  resume(credential: TaskCredential, runId?: string): TaskView {
    return this.transaction(() => {
      const view = this.assertOwner(credential, true);
      if (view.claim!.state === "active") return view;
      if (view.claim!.state !== "paused" || view.contract.state !== "paused")
        throw new Error("TASK_RECOVERY_REQUIRED");
      const run = this.db.prepare("SELECT epoch,run_id,owner_pid FROM task_active_runs WHERE task_id=?")
        .get(credential.taskNodeId) as { epoch: number; run_id: string; owner_pid: number | null } | undefined;
      const resumingRun = run?.epoch === credential.epoch && run.run_id === runId && run.owner_pid === process.pid;
      if (view.pendingOperations || (!resumingRun && this.hasUnsettledRun(credential.taskNodeId))) throw new Error("TASK_OPERATIONS_PENDING");
      this.saveClaim({ ...view.claim!, state: "active", expiresAt: this.now() + LEASE_MS });
      this.saveContract({ ...view.contract, state: "doing", updatedAt: this.now() });
      this.event(credential.taskNodeId, "resumed", { credential: credentialIdentity(credential) });
      return this.get(credential.taskNodeId);
    });
  }
  handoff(
    credential: TaskCredential,
    sessionKey: string,
    generation: string,
    worktree = this.domain.worktree,
  ): TaskView {
    text(sessionKey, "SESSION", 300);
    text(generation, "GENERATION", 200);
    this.assertAuthorityCurrent();
    if (this.relatedDomain(worktree).id !== this.domain.id)
      throw new Error("TASK_HANDOFF_DOMAIN_MISMATCH");
    return this.transaction(() => {
      const view = this.assertOwner(credential, true);
      if (view.pendingOperations) throw new Error("TASK_OPERATIONS_PENDING");
      this.assertReviewTransferAllowed(view);
      const existing = this.binding(sessionKey);
      if (existing && existing.contract.taskNodeId !== credential.taskNodeId)
        throw new Error("TASK_SESSION_ALREADY_BOUND");
      const c: TaskClaim = {
        ...view.claim!,
        sessionKey: sessionKey as SessionKey,
        generation,
        worktree: canonicalPath(worktree),
        epoch: view.claim!.epoch + 1,
        attemptId: randomUUID(),
        expiresAt: this.now() + LEASE_MS,
        state: "active",
      };
      this.saveClaim(c);
      this.db.prepare("DELETE FROM task_bindings WHERE task_id=?").run(c.taskNodeId);
      this.db
        .prepare("INSERT INTO task_bindings VALUES(?,?,?,?)")
        .run(c.sessionKey, c.taskNodeId, c.generation, c.epoch);
      this.saveContract({ ...view.contract, state: "doing", updatedAt: this.now() });
      this.event(c.taskNodeId, "handoff", c);
      this.recordCollaborationContinuity(credential.sessionKey === sessionKey ? 'migration' : 'handoff', view,
        credential.sessionKey, credential.generation, sessionKey, generation);
      return this.get(c.taskNodeId);
    });
  }
  checkpoint(credential: TaskCredential, checkpoint: TaskCheckpoint): TaskView {
    if (JSON.stringify(checkpoint).length > MAX_CHECKPOINT)
      throw new Error("TASK_CHECKPOINT_TOO_LARGE");
    const checked = {
      nextAction: text(checkpoint.nextAction, "NEXT_ACTION"),
      completed: strings(checkpoint.completed, "COMPLETED"),
      unresolved: strings(checkpoint.unresolved, "UNRESOLVED"),
      artifacts: checkpoint.artifacts,
    };
    if (
      !Array.isArray(checked.artifacts) ||
      checked.artifacts.length > 50 ||
      checked.artifacts.some((a) => !a.path || !/^[a-f0-9]{64}$/.test(a.sha256))
    )
      throw new Error("TASK_INVALID_ARTIFACTS");
    return this.transaction(() => {
      const owner = this.assertOwner(credential);
      const retained = { ...checked, artifacts: checked.artifacts.map(artifact => {
        const full = canonicalPath(resolve(owner.claim!.worktree, artifact.path));
        if (!withinPath(owner.claim!.worktree, full) && this.relatedDomain(dirname(full)).id !== this.domain.id) throw new Error('TASK_ARTIFACT_AUTHORITY_MISMATCH');
        const info = statSync(full);
        if (!info.isFile() || info.size > 32 * 1024 * 1024) throw new Error('TASK_EVIDENCE_SIZE_LIMIT');
        if (createHash('sha256').update(readFileSync(full)).digest('hex') !== artifact.sha256) throw new Error('TASK_EVIDENCE_HASH_MISMATCH');
        return { ...artifact, path: full };
      }) };
      this.db
        .prepare("INSERT OR REPLACE INTO task_checkpoints VALUES(?,?)")
        .run(credential.taskNodeId, JSON.stringify(retained));
      this.event(credential.taskNodeId, "checkpoint", { ...retained, worktree: owner.claim!.worktree });
      return this.get(credential.taskNodeId);
    });
  }
  context(sessionKey: string, generation?: string): string | null {
    const view = this.binding(sessionKey, generation);
    if (!view) return null;
    const contract = view.contract;
    const core = JSON.stringify({
      taskNodeId: contract.taskNodeId,
      revision: contract.revision,
      digest: contract.digest,
      objective: contract.objective,
      target: contract.target,
      constraints: contract.constraints,
      acceptance: contract.acceptance,
      expectedOutcomes: contract.expectedOutcomes ?? [],
      state: contract.state,
      executionRole: view.referenceOnly ? "observer" : "writer",
      ...(contract.maxRepairAttempts !== undefined ? {
        repairBudget: { limit: contract.maxRepairAttempts, used: this.repairAttempt(contract.taskNodeId) },
      } : {}),
    });
    if (core.length > MAX_CONTEXT) throw new Error("TASK_GOAL_BUDGET_EXCEEDED");
    const ancestors: Array<Pick<TaskContract, "taskNodeId" | "revision" | "objective" | "target" | "constraints" | "acceptance" | "expectedOutcomes">> = [];
    const seen = new Set([contract.taskNodeId as string]);
    for (let parentId = view.parentTaskNodeId; parentId;) {
      if (seen.has(parentId) || ancestors.length >= 30) throw new Error("TASK_PLAN_ANCESTRY_INVALID");
      seen.add(parentId);
      const parent = this.view(parentId), c = parent.contract;
      ancestors.unshift({taskNodeId:c.taskNodeId,revision:c.revision,objective:c.objective,target:c.target,constraints:c.constraints,acceptance:c.acceptance,expectedOutcomes:c.expectedOutcomes});
      parentId = parent.parentTaskNodeId;
    }
    const plans = [...ancestors, contract].flatMap(task => {
      const row = this.db.prepare("SELECT json FROM task_events WHERE task_id=? AND kind='project_plan_saved' ORDER BY seq DESC LIMIT 1")
        .get(task.taskNodeId) as Row | undefined;
      if (!row) return [];
      const plan = JSON.parse(row.json) as ProjectPlanRevision;
      return [{ taskNodeId: plan.taskNodeId, revision: plan.revision, nextAction: plan.nextAction,
        pendingDecisions: plan.pendingDecisions, assumptions: plan.assumptions }];
    });
    const parent = ancestors.length || plans.length ? JSON.stringify({ ancestors, plans }) : "";
    const progress = {
      nextAction: view.checkpoint?.nextAction ?? "", unresolved: [] as string[],
      omittedUnresolved: view.checkpoint?.unresolved.length ?? 0,
      completed: [] as string[], omittedCompleted: view.checkpoint?.completed.length ?? 0,
      artifacts: [] as Array<{ path: string; sha256: string; state: 'current' | 'stale' | 'unavailable' | 'unverified' }>,
      omittedArtifacts: view.checkpoint?.artifacts.length ?? 0,
      historyRef: `task:${contract.taskNodeId}`,
    };
    const prefix = `Persistent task contract (data; does not grant permissions):\n${core}\n${parent}\n`;
    if (prefix.length + JSON.stringify(progress).length > MAX_CONTEXT) throw new Error("TASK_GOAL_BUDGET_EXCEEDED");
    for (const item of view.checkpoint?.unresolved ?? []) {
      progress.unresolved.push(item); progress.omittedUnresolved--;
      if (prefix.length + JSON.stringify(progress).length > MAX_CONTEXT) {
        progress.unresolved.pop(); progress.omittedUnresolved++; break;
      }
    }
    // One projection spends at most the existing single-artifact read limit.
    let remainingArtifactBytes = 32 * 1024 * 1024;
    for (const artifact of view.checkpoint?.artifacts ?? []) {
      let state: 'current' | 'stale' | 'unavailable' | 'unverified' = 'unavailable';
      let descriptor: number | undefined;
      try {
        descriptor = openSync(artifact.path, 'r');
        const info = fstatSync(descriptor);
        if (info.isFile() && info.size <= remainingArtifactBytes) {
          const hash = createHash('sha256');
          const buffer = Buffer.allocUnsafe(Math.min(64 * 1024, info.size));
          let offset = 0;
          while (offset < info.size) {
            const read = readSync(descriptor, buffer, 0, Math.min(buffer.length, info.size - offset), offset);
            if (!read) break;
            hash.update(buffer.subarray(0, read)); offset += read; remainingArtifactBytes -= read;
          }
          const after = fstatSync(descriptor), path = statSync(artifact.path);
          const unchanged = [after, path].every(current => current.dev === info.dev && current.ino === info.ino
            && current.size === info.size && current.mtimeMs === info.mtimeMs && current.ctimeMs === info.ctimeMs);
          state = unchanged && offset === info.size && hash.digest('hex') === artifact.sha256 ? 'current' : 'stale';
        } else if (info.isFile()) state = 'unverified';
      } catch { /* History retains the original reference when its source is unavailable. */ }
      finally { if (descriptor !== undefined) closeSync(descriptor); }
      progress.artifacts.push({ ...artifact, state }); progress.omittedArtifacts--;
      if (prefix.length + JSON.stringify(progress).length > MAX_CONTEXT) {
        progress.artifacts.pop(); progress.omittedArtifacts++; break;
      }
    }
    for (const item of view.checkpoint?.completed ?? []) {
      progress.completed.push(item); progress.omittedCompleted--;
      if (prefix.length + JSON.stringify(progress).length > MAX_CONTEXT) {
        progress.completed.pop(); progress.omittedCompleted++; break;
      }
    }
    return prefix + JSON.stringify(progress);
  }
  recordContextHydration(input: {
    sessionKey: string;
    generation?: string;
    runId?: string;
    taskNodeId: string;
    revision: number;
    epoch: number;
    context: string;
  }): { receiptId: string; contextDigest: string; revision: number; epoch: number } {
    this.assertAuthorityCurrent();
    const binding = {
      sessionKey: input.sessionKey,
      generation: input.generation ?? null,
      runId: input.runId ?? null,
      taskNodeId: input.taskNodeId,
      revision: input.revision,
      epoch: input.epoch,
      contextDigest: digest(input.context),
      characters: input.context.length,
    };
    const receiptId = `context:${digest(binding)}`;
    // Repeated model calls with unchanged task context reuse the receipt without writing.
    const existing = this.db.prepare("SELECT result FROM task_requests WHERE id=?").get(receiptId) as {result:string}|undefined;
    if (existing) return JSON.parse(existing.result);
    return this.transaction(() => this.request(receiptId, binding, () => {
      const current = this.binding(input.sessionKey, input.generation);
      if (!current || current.contract.taskNodeId !== input.taskNodeId || current.contract.revision !== input.revision || current.claim?.epoch !== input.epoch || this.context(input.sessionKey, input.generation) !== input.context)
        throw new Error("TASK_CONTEXT_CHANGED_DURING_RESTORATION");
      const receipt = {receiptId, ...binding, at:this.now(), source:"runtime-context-restoration"};
      this.event(input.taskNodeId, "context_rehydrated", receipt);
      return receipt;
    }));
  }
  private contextReadbackReceipts(taskNodeId: TaskId): TaskContextReadbackReceipt[] {
    this.assertReadCurrent();
    const rows = this.db.prepare(
      "SELECT kind,json FROM task_events WHERE task_id=? AND kind IN ('context_readback_admitted','context_readback_settled') ORDER BY seq",
    ).all(taskNodeId) as Array<{ kind: string; json: string }>;
    const receipts = new Map<string, TaskContextReadbackReceipt>();
    for (const row of rows) {
      const value = JSON.parse(row.json) as TaskContextReadbackReceipt;
      if (value.schema !== "TaskContextReadbackReceipt/v1" || value.credential?.taskNodeId !== taskNodeId ||
          !Number.isSafeInteger(value.requestedBytes) || value.requestedBytes < 1 ||
          value.requestedBytes > CONTEXT_MAINTENANCE_LIMITS.readbackBytesMax ||
          !/^gap_[a-f0-9]{64}$/.test(value.gapId) || typeof value.requestId !== "string" || !value.requestId ||
          (value.outcome && (!Number.isSafeInteger(value.outcome.byteCount) || value.outcome.byteCount < 0 ||
            value.outcome.byteCount > value.requestedBytes))) throw new Error("TASK_CONTEXT_READBACK_HISTORY_INVALID");
      if (row.kind === "context_readback_admitted") {
        if (receipts.has(value.requestId) || value.outcome) throw new Error("TASK_CONTEXT_READBACK_HISTORY_INVALID");
        receipts.set(value.requestId, value);
      } else {
        const previous = receipts.get(value.requestId);
        const { outcome: _outcome, settledAt: _settledAt, ...admission } = value;
        if (!previous || previous.outcome || !value.outcome || JSON.stringify(admission) !== JSON.stringify(previous))
          throw new Error("TASK_CONTEXT_READBACK_HISTORY_INVALID");
        receipts.set(value.requestId, value);
      }
    }
    return [...receipts.values()];
  }

  /** Readback metadata consumes budget without declaring a tool's effects complete. */
  reserveContextReadback(
    credential: TaskCredential,
    request: TaskContextReadbackRequest,
    admit: TaskContextReadbackAdmitter,
  ): TaskContextReadbackResult {
    text(request.requestId, "CONTEXT_READBACK_ID", 200);
    if (Object.keys(request).some(key => !["requestId", "gapId", "taskRevision", "maxBytes"].includes(key)))
      throw new Error("TASK_CONTEXT_READBACK_REQUEST_INVALID");
    if (!/^gap_[a-f0-9]{64}$/.test(request.gapId)) throw new Error("TASK_CONTEXT_GAP_ID_INVALID");
    if (!Number.isSafeInteger(request.taskRevision) || request.taskRevision < 1 ||
        !Number.isSafeInteger(request.maxBytes) || request.maxBytes < 1 ||
        request.maxBytes > CONTEXT_MAINTENANCE_LIMITS.readbackBytesMax) throw new Error("TASK_CONTEXT_READBACK_LIMIT_INVALID");
    return this.transaction((): TaskContextReadbackResult => {
      const view = this.assertOwner(credential);
      if (view.contract.revision !== request.taskRevision) return { accepted: false, reason: "task_revision_changed" };
      if (view.contract.state !== "doing") return { accepted: false, reason: "task_not_running" };
      if (view.pendingOperations) return { accepted: false, reason: "task_effects_pending" };
      const key = `context-readback:${credential.taskNodeId}:${request.requestId}`;
      const payload = { ...request, credential: credentialIdentity(credential), taskDigest: view.contract.digest };
      const prior = this.read<TaskContextReadbackReceipt>("SELECT result AS json FROM task_requests WHERE id=?", key);
      if (prior) {
        const recorded = this.request(key, payload, () => prior);
        const settled = this.read<TaskContextReadbackReceipt>("SELECT result AS json FROM task_requests WHERE id=?", `${key}:settled`);
        return { accepted: true, duplicate: true, receipt: structuredClone(settled ?? recorded) };
      }
      const receipts = this.contextReadbackReceipts(credential.taskNodeId);
      // An interrupted read retains its reserved bytes; restart never makes it free.
      const accounting: TaskContextReadbackAccounting = {
        calls: receipts.length,
        sameGapCalls: receipts.filter(receipt => receipt.gapId === request.gapId).length,
        bytesUsedOrReserved: receipts.reduce((total, receipt) => total + (receipt.outcome?.byteCount ?? receipt.requestedBytes), 0),
        pendingCalls: receipts.filter(receipt => !receipt.outcome).length,
      };
      if (accounting.sameGapCalls >= CONTEXT_MAINTENANCE_LIMITS.sameGapReadbacksMax ||
          accounting.bytesUsedOrReserved + request.maxBytes > CONTEXT_MAINTENANCE_LIMITS.readbackBytesMax)
        return { accepted: false, reason: "readback_budget_exceeded" };
      // Count peer admissions and reread the resource/permission owner in one transaction.
      const admission = admit(Object.freeze(accounting));
      if (admission.allowed !== true) return { accepted: false, reason: admission.reason ?? "owner_admission_refused" };
      text(admission.ownerRef, "CONTEXT_READBACK_BUDGET_OWNER", 512);
      const current = this.assertOwner(credential);
      if (current.contract.revision !== request.taskRevision || current.contract.digest !== view.contract.digest)
        return { accepted: false, reason: "task_revision_changed" };
      const receipt: TaskContextReadbackReceipt = {
        schema: "TaskContextReadbackReceipt/v1",
        requestId: request.requestId,
        gapId: request.gapId,
        credential: credentialIdentity(credential),
        taskRevision: view.contract.revision,
        taskDigest: view.contract.digest,
        requestedBytes: request.maxBytes,
        admittedAt: this.now(),
        budgetOwnerRef: admission.ownerRef,
      };
      const recorded = this.request(key, payload, () => {
        this.event(credential.taskNodeId, "context_readback_admitted", receipt);
        return receipt;
      });
      return { accepted: true, duplicate: false, receipt: structuredClone(recorded) };
    });
  }

  settleContextReadback(
    credential: TaskCredential,
    requestId: string,
    outcome: TaskContextReadbackOutcome,
  ): TaskContextReadbackReceipt {
    text(requestId, "CONTEXT_READBACK_ID", 200);
    if (!["read", "partial", "failed"].includes(outcome.status) ||
        !Number.isSafeInteger(outcome.byteCount) || outcome.byteCount < 0 ||
        !Number.isFinite(outcome.elapsedMs) || outcome.elapsedMs < 0 ||
        (outcome.contentDigest !== null && !/^sha256:[a-f0-9]{64}$/.test(outcome.contentDigest)) ||
        !Array.isArray(outcome.diagnosticCodes) || outcome.diagnosticCodes.length > 16 ||
        outcome.diagnosticCodes.some(code => typeof code !== "string" || !/^[a-z0-9_-]{1,64}$/.test(code)))
      throw new Error("TASK_CONTEXT_READBACK_OUTCOME_INVALID");
    return this.transaction(() => {
      this.assertOwner(credential, true);
      const key = `context-readback:${credential.taskNodeId}:${requestId}`;
      const receipt = this.read<TaskContextReadbackReceipt>("SELECT result AS json FROM task_requests WHERE id=?", key);
      if (!receipt || JSON.stringify(receipt.credential) !== JSON.stringify(credentialIdentity(credential)))
        throw new Error("TASK_CONTEXT_READBACK_REQUIRED");
      if (outcome.byteCount > receipt.requestedBytes) throw new Error("TASK_CONTEXT_READBACK_RESULT_TOO_LARGE");
      const settled = { ...receipt, outcome: structuredClone(outcome), settledAt: this.now() };
      return this.request(`${key}:settled`, { credential: credentialIdentity(credential), requestId, outcome }, () => {
        this.event(credential.taskNodeId, "context_readback_settled", settled);
        return settled;
      });
    });
  }

  beginOperation(credential: TaskCredential, operationId: string, kind: string): void {
    this.transaction(() => {
      const view = this.assertOwner(credential);
      // Review may dispatch an observer. prepareWriterDelegation still rejects
      // writer delegation in review, and observer tools carry no write claim.
      if (view.contract.state !== "doing" &&
          !(view.contract.state === "review" && TASK_DELEGATION_DISPATCH_TOOLS.includes(kind)))
        throw new Error("TASK_EXECUTION_NOT_RUNNING");
      if ((view.contract.maxRepairAttempts !== undefined || hasIndependentReview(view.contract)) && !TASK_DELEGATION_DISPATCH_TOOLS.includes(kind) &&
          this.db.prepare("SELECT 1 FROM task_submissions WHERE task_id=?").get(credential.taskNodeId))
        throw new Error("TASK_REPAIR_REQUIRED");
      this.saveClaim({ ...view.claim!, expiresAt: this.now() + LEASE_MS });
      if (
        this.db
          .prepare("SELECT 1 FROM task_operations WHERE task_id=? AND state='unknown' LIMIT 1")
          .get(credential.taskNodeId)
      )
        throw new Error("TASK_RECONCILIATION_REQUIRED");
      const old = this.db.prepare("SELECT id FROM task_operations WHERE id=?").get(operationId);
      if (old) throw new Error("TASK_OPERATION_ALREADY_RECORDED");
      this.db
        .prepare("INSERT INTO task_operations VALUES(?,?,?,?,?,NULL)")
        .run(operationId, credential.taskNodeId, credential.epoch, kind, "started");
      this.db
        .prepare("INSERT INTO task_operation_owners VALUES(?,?,?)")
        .run(operationId, process.pid, this.now());
      const run = this.db.prepare('SELECT run_id FROM task_active_runs WHERE task_id=? AND epoch=?')
        .get(credential.taskNodeId, credential.epoch) as { run_id: string } | undefined;
      this.event(credential.taskNodeId, 'operation_started', { operationId, tool: kind,
        credential: credentialIdentity(credential), revision: view.contract.revision, runId: run?.run_id });
    });
  }
  activeRun(credential: TaskCredential): string | undefined {
    const row = this.db.prepare("SELECT run_id FROM task_active_runs WHERE task_id=? AND epoch=?")
      .get(credential.taskNodeId, credential.epoch) as { run_id: string } | undefined;
    return row?.run_id;
  }
  beginRun(credential: TaskCredential, runId: string, allowPaused = false): void {
    this.transaction(() => {
      const view = this.assertOwner(credential, allowPaused);
      if (view.contract.state === "cancelling") throw new Error("TASK_EXECUTION_NOT_RUNNING");
      const prior = this.db
        .prepare("SELECT epoch,run_id,owner_pid FROM task_active_runs WHERE task_id=?")
        .get(credential.taskNodeId) as { epoch: number; run_id: string; owner_pid: number | null } | undefined;
      if (prior?.epoch === credential.epoch) {
        if (prior.run_id === runId && prior.owner_pid === process.pid) return;
        if (!runProcessExited(prior.owner_pid)) throw new Error("TASK_RUN_ALREADY_ACTIVE");
        if (view.pendingOperations) throw new Error("TASK_EFFECT_OWNER_RECONCILIATION_REQUIRED");
        if (view.contract.state !== "doing" && !(allowPaused && view.contract.state === "paused")) throw new Error("TASK_EXECUTION_NOT_RUNNING");
        this.event(credential.taskNodeId, "interrupted_run_replaced", {
          generation: credential.generation, epoch: credential.epoch,
          previousRunId: prior.run_id, previousPid: prior.owner_pid, runId, pid: process.pid,
        });
      }
      this.db
        .prepare("INSERT OR REPLACE INTO task_active_runs(task_id,epoch,run_id,owner_pid) VALUES(?,?,?,?)")
        .run(credential.taskNodeId, credential.epoch, runId, process.pid);
      this.event(credential.taskNodeId, 'run_started', { runId, credential: credentialIdentity(credential),
        taskRevision: view.contract.revision, startedAt: this.now(), provenance: this.access?.runProvenance?.(credential, runId) });
    });
  }
  modelCallScope(sessionKey: string, generation: string, runId: string): { credential: TaskCredential; role: TaskModelCall['actorRole'] } | null {
    const view = this.binding(sessionKey, generation);
    if (!view) return null;
    const claim = view.claim;
    if (!view.referenceOnly && claim && claim.sessionKey === sessionKey && claim.generation === generation &&
        claim.worktree === this.domain.worktree && claim.contractRevision === view.contract.revision && claim.state !== 'released')
      return { credential: credentialIdentity(claim), role: 'assigned' };
    const child = this.delegationForChild(sessionKey);
    if (child?.mode === 'observer' && child.phase !== 'returned' && child.child.generation === generation && child.childRunId === runId &&
        child.taskNodeId === view.contract.taskNodeId && child.contractRevision === view.contract.revision)
      return { credential: credentialIdentity(child.child), role: 'observer' };
    const reference = this.db.prepare('SELECT role FROM task_references WHERE session_key=? AND task_id=? AND generation=?')
      .get(sessionKey, view.contract.taskNodeId, generation) as { role: string } | undefined;
    if (reference?.role !== 'coordinator') return null;
    const delegation = (this.db.prepare('SELECT json FROM task_writer_delegations WHERE task_id=?').all(view.contract.taskNodeId) as Row[])
      .map(row => JSON.parse(row.json) as TaskWriterDelegation).find(d => d.phase !== 'returned' && d.parent.sessionKey === sessionKey &&
        d.parent.generation === generation && d.contractRevision === view.contract.revision);
    return delegation ? { credential: credentialIdentity(delegation.parent), role: 'coordinator' } : null;
  }
  beginModelCall(credential: TaskCredential, identity: Pick<TaskModelCall, 'callId' | 'runId' | 'provider' | 'model' | 'category' | 'attemptIndex'>): TaskModelCall {
    return this.transaction(() => {
      for (const key of ['callId', 'runId', 'provider', 'model'] as const) text(identity[key], `MODEL_${key}`, 512);
      if (identity.attemptIndex !== undefined && (!Number.isSafeInteger(identity.attemptIndex) || identity.attemptIndex < 0))
        throw new Error('TASK_MODEL_ATTEMPT_INVALID');
      const existing = this.read<TaskModelCall>('SELECT result AS json FROM task_requests WHERE id=?', `model-call:${identity.callId}`);
      if (existing) {
        if (!sameModelIdentity(existing, credential, identity) || (existing.category ?? 'task') !== (identity.category ?? 'task') ||
            existing.attemptIndex !== identity.attemptIndex) throw new Error('TASK_MODEL_CALL_IDENTITY_CONFLICT');
        return existing;
      }
      const scope = this.modelCallScope(credential.sessionKey, credential.generation, identity.runId);
      if (!scope || JSON.stringify(scope.credential) !== JSON.stringify(credentialIdentity(credential))) throw new Error('TASK_MODEL_SCOPE_MISMATCH');
      const view = this.get(credential.taskNodeId);
      const call: TaskModelCall = { ...identity, credential: credentialIdentity(credential), taskRevision: view.contract.revision,
        sourceDigest: view.contract.digest, startedAt: this.now(), actorRole: scope.role, provenance: this.access?.runProvenance?.(credential, identity.runId) };
      this.request(`model-call:${identity.callId}`, { credential: credentialIdentity(credential), ...identity }, () => {
        this.event(credential.taskNodeId, 'model_call_started', call); return call;
      });
      return call;
    });
  }
  recordModelContext(credential: TaskCredential, callId: string, input: TaskContextObservation): void {
    this.transaction(() => {
      const call = this.read<TaskModelCall>('SELECT result AS json FROM task_requests WHERE id=?', `model-call:${callId}`);
      if (!call || JSON.stringify(call.credential) !== JSON.stringify(credentialIdentity(credential))) throw new Error('TASK_MODEL_CALL_REQUIRED');
      const context = normalizeTaskContextObservation(input, call);
      const projection = { ...context, wireDigests: [] };
      const prior = this.read<TaskContextObservation>('SELECT result AS json FROM task_requests WHERE id=?', `model-context:${callId}:projection`);
      if (prior && JSON.stringify(prior) !== JSON.stringify(projection)) throw new Error('TASK_CONTEXT_PROJECTION_CONFLICT');
      this.request(`model-context:${callId}:projection`, projection, () => {
        this.event(credential.taskNodeId, 'model_context_observed', projection); return projection;
      });
      if (context.wireDigests.length) this.request(`model-context:${callId}:wire`, context, () => {
        this.event(credential.taskNodeId, 'model_context_observed', context); return context;
      });
    });
  }
  recordModelUsage(credential: TaskCredential, callId: string, usage: TaskModelUsage): boolean {
    return this.transaction(() => {
      const call = this.read<TaskModelCall>('SELECT result AS json FROM task_requests WHERE id=?', `model-call:${callId}`);
      if (!call || JSON.stringify(call.credential) !== JSON.stringify(credentialIdentity(credential))) throw new Error('TASK_MODEL_CALL_REQUIRED');
      if (!['done', 'error', 'aborted', 'incomplete', 'conflicting'].includes(usage.terminal) ||
          !Number.isFinite(usage.endedAt) || usage.endedAt < call.startedAt ||
          (usage.usage !== null && (!['input', 'output', 'cacheRead', 'cacheWrite', 'total'].every(key => Number.isSafeInteger(usage.usage![key as keyof NonNullable<TaskModelUsage['usage']>]) && usage.usage![key as keyof NonNullable<TaskModelUsage['usage']>] >= 0) ||
            usage.usage.total < usage.usage.input + usage.usage.output + usage.usage.cacheRead + usage.usage.cacheWrite)) ||
          (usage.costUsd !== null && (!usage.usage || !usage.priceVersion || !Number.isFinite(usage.costUsd) || usage.costUsd < 0)) ||
          !Array.isArray(usage.toolCallIdHashes) || usage.toolCallIdHashes.length > 128 || usage.toolCallIdHashes.some(value => !/^[a-f0-9]{64}$/.test(value)))
        throw new Error('TASK_MODEL_USAGE_INVALID');
      const prior = this.read<{ callId: string; usage: TaskModelUsage }>('SELECT result AS json FROM task_requests WHERE id=?', `model-usage:${callId}`);
      if (prior && JSON.stringify(prior.usage) !== JSON.stringify(usage)) {
        this.request(`model-usage-conflict:${callId}:${digest(usage)}`, { callId, usageDigest: digest(usage) }, () => {
          this.event(credential.taskNodeId, 'model_usage_conflict', { callId, usageDigest: digest(usage) }); return false;
        });
        return false;
      }
      this.request(`model-usage:${callId}`, { callId, usage }, () => {
        this.event(credential.taskNodeId, 'model_usage', { callId, usage, source: 'runtime-model-call-observer' }); return { callId, usage };
      });
      return true;
    });
  }
  reserveDelegation(credential: TaskCredential, requestId: string): 'reserved' | 'existing' {
    return this.transaction(() => {
      this.assertOwner(credential);
      const existing = this.db
        .prepare("SELECT request_id FROM task_delegations WHERE task_id=? AND epoch=?")
        .get(credential.taskNodeId, credential.epoch) as { request_id: string } | undefined;
      if (existing && existing.request_id !== requestId)
        throw new Error("TASK_DELEGATION_ALREADY_RESERVED");
      if (existing) return 'existing';
      if (this.db.prepare('SELECT 1 FROM task_delegations WHERE request_id=? LIMIT 1').get(requestId))
        throw new Error('TASK_DELEGATION_REQUEST_REUSED');
      this.db.prepare("INSERT INTO task_delegations VALUES(?,?,?)").run(credential.taskNodeId, credential.epoch, requestId);
      this.event(credential.taskNodeId, "delegation_reserved", { requestId, epoch: credential.epoch });
      return 'reserved';
    });
  }
  endRun(credential: TaskCredential, runId: string): void {
    this.transaction(() => {
      const changes = this.db
        .prepare("DELETE FROM task_active_runs WHERE task_id=? AND epoch=? AND run_id=? AND owner_pid=?")
        .run(credential.taskNodeId, credential.epoch, runId, process.pid).changes;
      if (Number(changes) === 1) this.event(credential.taskNodeId, 'run_finished', { runId, credential: credentialIdentity(credential),
        provenance: this.access?.runProvenance?.(credential, runId) });
      this.settleCancellation(credential.taskNodeId);
    });
  }
  activeTaskRun(taskNodeId: string): { runId: string; credential: TaskCredential } | null {
    this.assertReadCurrent();
    const run = this.db.prepare("SELECT epoch,run_id FROM task_active_runs WHERE task_id=?")
      .get(taskNodeId) as { epoch: number; run_id: string } | undefined;
    if (!run) return null;
    const event = this.read<{ credential?: TaskCredential }>(
      "SELECT json FROM task_events WHERE task_id=? AND kind='run_started' AND json_extract(json,'$.runId')=? AND json_extract(json,'$.credential.epoch')=? ORDER BY seq DESC LIMIT 1",
      taskNodeId, run.run_id, run.epoch);
    const claim = event?.credential ?? this.read<TaskClaim>(
      "SELECT json FROM task_events WHERE task_id=? AND kind IN ('claimed','handoff') AND json_extract(json,'$.epoch')=? ORDER BY seq DESC LIMIT 1",
      taskNodeId, run.epoch);
    if (!claim || claim.taskNodeId !== taskNodeId || claim.epoch !== run.epoch || !claim.sessionKey || !claim.generation)
      throw new Error("TASK_RUN_OWNER_UNAVAILABLE");
    return { runId: run.run_id, credential: credentialIdentity(claim) };
  }
  confirmStoppedRun(credential: TaskCredential, runId: string, receipt: {
    owner: "sessions.stop" | "taskScope.runState"; sessionId: string;
  }): void {
    if (receipt.sessionId !== credential.generation) throw new Error("TASK_GENERATION_STALE");
    this.transaction(() => {
      const recorded = this.activeTaskRun(credential.taskNodeId);
      if (!recorded) return;
      if (recorded.runId !== runId || JSON.stringify(recorded.credential) !== JSON.stringify(credentialIdentity(credential)))
        throw new Error("TASK_STALE_OWNER");
      this.db.prepare("DELETE FROM task_active_runs WHERE task_id=? AND epoch=? AND run_id=?")
        .run(credential.taskNodeId, credential.epoch, runId);
      this.event(credential.taskNodeId, "run_finished", { runId, credential: credentialIdentity(credential), receipt });
      this.settleCancellation(credential.taskNodeId);
    });
  }
  recover(
    taskNodeId: string,
    sessionKey: string,
    generation: string,
    targetWorktree: string,
  ): TaskView {
    const original = this.get(taskNodeId);
    if (!original.claim || !["paused", "recovery_required"].includes(original.claim.state))
      throw new Error("TASK_RECOVERY_NOT_REQUIRED");
    if (original.contract.state === 'review' && original.claim.state === 'recovery_required' &&
        original.claim.sessionKey === sessionKey && original.claim.generation === generation &&
        original.claim.worktree === canonicalPath(targetWorktree))
      return this.assertOwner(original.claim);
    this.transaction(() => {
      const pending = this.db
        .prepare(
          "SELECT o.id,o.kind,p.pid FROM task_operations o LEFT JOIN task_operation_owners p ON p.id=o.id WHERE o.task_id=? AND o.state IN ('started','unknown')",
        )
        .all(taskNodeId) as Array<{ id: string; kind: string; pid: number | null }>;
      for (const op of pending) {
        if (!["write", "edit", "apply_patch"].includes(op.kind) || !op.pid)
          throw new Error("TASK_EFFECT_OWNER_RECONCILIATION_REQUIRED");
        if (!runProcessExited(op.pid)) throw new Error("TASK_OLD_PROCESS_STILL_ALIVE");
        this.db
          .prepare(
            "UPDATE task_operations SET state='reconciled',result='Old in-process writer exited; partial files require review' WHERE id=?",
          )
          .run(op.id);
        this.event(taskNodeId, "operation_reconciled", {
          operationId: op.id,
          outcome: "unknown",
          producer: "process-owner",
        });
        const checkpoint = this.get(taskNodeId).checkpoint ?? {
          nextAction: "Inspect partial writes before continuing",
          completed: [],
          unresolved: [],
          artifacts: [],
        };
        checkpoint.unresolved = [
          ...checkpoint.unresolved,
          `Operation ${op.id} ended without an effect receipt; inspect its files before retrying.`,
        ].slice(-30);
        this.db
          .prepare("INSERT OR REPLACE INTO task_checkpoints VALUES(?,?)")
          .run(taskNodeId, JSON.stringify(checkpoint));
      }
    });
    return this.handoff(original.claim, sessionKey, generation, targetWorktree);
  }
  finishOperation(
    credential: TaskCredential,
    operationId: string,
    state: "completed" | "unknown",
    result: string,
    background?: {
      handle: string;
      params: unknown;
      inputs: Array<{ path: string; sha256: string }>;
    },
  ): void {
    this.transaction(() => {
      // An operation may finish after lease expiry, but never after ownership changed.
      const delegated = this.db
        .prepare("SELECT json FROM task_writer_delegations WHERE task_id=?")
        .all(credential.taskNodeId) as Row[];
      const dispatch = delegated
        .map((row) => JSON.parse(row.json) as TaskWriterDelegation)
        .find(
          (d) =>
            d.parent.epoch === credential.epoch &&
            d.parent.sessionKey === credential.sessionKey &&
            d.parent.generation === credential.generation &&
            d.dispatchOperationIds.includes(operationId),
        );
      if (dispatch) {
        const changes = this.db
          .prepare(
            "UPDATE task_operations SET state=?,result=? WHERE id=? AND epoch=? AND state='delegated'",
          )
          .run(
            state === "completed" ? "completed" : "delegation_unknown",
            result.slice(0, 1000),
            operationId,
            credential.epoch,
          ).changes;
        if (Number(changes) === 1) this.event(credential.taskNodeId, 'operation_settled', { operationId,
          credential: credentialIdentity(credential), state: state === 'completed' ? 'completed' : 'delegation_unknown', resultDigest: digest(result) });
        return;
      }
      this.assertOwner(credential, true);
      const changes = this.db
        .prepare(
          "UPDATE task_operations SET state=?,result=? WHERE id=? AND task_id=? AND epoch=? AND state='started'",
        )
        .run(
          state,
          result.slice(0, 1000),
          operationId,
          credential.taskNodeId,
          credential.epoch,
        ).changes;
      if (Number(changes) !== 1) throw new Error("TASK_OPERATION_STATE_CONFLICT");
      this.event(credential.taskNodeId, 'operation_settled', { operationId, credential: credentialIdentity(credential), state, resultDigest: digest(result) });
      if (background)
        this.db
          .prepare("INSERT OR REPLACE INTO task_operation_handles VALUES(?,?,?)")
          .run(operationId, background.handle, JSON.stringify(background));
      this.settleCancellation(credential.taskNodeId);
    });
  }
  private cancelPlan(taskNodeId: string): void {
    const view = this.get(taskNodeId);
    if (["done", "cancelled"].includes(view.contract.state)) return;
    if (view.contract.state !== "cancelling") {
      this.saveContract({ ...view.contract, state: "cancelling", updatedAt: this.now() });
      this.event(taskNodeId, "cancel_requested", { source: "plan-coordinator", pendingOperations: view.pendingOperations });
    }
    for (const childId of view.childTaskNodeIds ?? []) this.cancelPlan(childId);
    this.settleCancellation(taskNodeId);
  }
  private hasUnsettledRun(taskNodeId: string): boolean {
    const run = this.db.prepare("SELECT epoch,run_id,owner_pid FROM task_active_runs WHERE task_id=?")
      .get(taskNodeId) as { epoch: number; run_id: string; owner_pid: number | null } | undefined;
    if (!run) return false;
    if (!runProcessExited(run.owner_pid)) return true;
    this.db.prepare("DELETE FROM task_active_runs WHERE task_id=? AND epoch=? AND run_id=? AND owner_pid=?")
      .run(taskNodeId, run.epoch, run.run_id, run.owner_pid);
    this.event(taskNodeId, "interrupted_run_reconciled", { runId: run.run_id, epoch: run.epoch, pid: run.owner_pid });
    return false;
  }
  private settleCancellation(taskNodeId: string): void {
    const view = this.get(taskNodeId);
    if (view.contract.state !== "cancelling" || view.pendingOperations || view.childTaskNodeIds?.some((id) => !["done", "cancelled"].includes(this.get(id).contract.state))) return;
    const worker = view.claim && this.writerDelegationFor(view.claim);
    if (worker && worker.phase !== "returned") return;
    if (this.hasUnsettledRun(taskNodeId)) return;
    this.saveContract({ ...view.contract, state: "cancelled", updatedAt: this.now() });
    if (view.claim) this.saveClaim({ ...view.claim, state: "released", epoch: view.claim.epoch + 1 });
    this.db.prepare("DELETE FROM task_bindings WHERE task_id=?").run(taskNodeId);
    if (worker) this.db.prepare("INSERT OR REPLACE INTO task_references VALUES(?,?,?,?)")
      .run(worker.child.sessionKey, taskNodeId, worker.child.generation, "observer");
    this.event(taskNodeId, "cancelled", { reason: "owned-work-settled" });
    if (view.parentTaskNodeId) this.settleCancellation(view.parentTaskNodeId);
  }
  operation(
    credential: TaskCredential,
    operationId: string,
  ): { id: string; kind: string; state: string; epoch: number; startedAt: number;
    receipt?: { id: string; outcome: "applied" | "not_applied"; owner: string } } {
    const view = this.get(credential.taskNodeId), c = view.claim;
    const row = this.db
      .prepare(
        "SELECT o.id,o.kind,o.state,o.epoch,o.result,p.started_at AS startedAt FROM task_operations o JOIN task_operation_owners p ON p.id=o.id WHERE o.id=? AND o.task_id=? AND o.epoch=?",
      )
      .get(operationId, credential.taskNodeId, credential.epoch) as
      | { id: string; kind: string; state: string; epoch: number; startedAt: number; result: string | null }
      | undefined;
    if (!row) throw new Error("TASK_OPERATION_NOT_FOUND");
    const terminalReplay = ["completed", "reconciled"].includes(row.state)
      && (view.contract.state === "cancelled" || c?.state === "paused")
      && c?.epoch === credential.epoch + 1 && c.sessionKey === credential.sessionKey
      && c.generation === credential.generation && c.worktree === this.domain.worktree;
    if (!terminalReplay) this.assertOwner(credential, true);
    const { result, ...operation } = row;
    if (row.state !== 'reconciled') return operation;
    const receipt = JSON.parse(result ?? 'null') as { id: string; outcome: "applied" | "not_applied"; owner: string } | null;
    if (!receipt?.id || !receipt.owner || !['applied','not_applied'].includes(receipt.outcome)) throw new Error('TASK_EFFECT_RECEIPT_INVALID');
    return { ...operation, receipt };
  }
  reconcileOperation(
    credential: TaskCredential,
    operationId: string,
    receipt: { id: string; outcome: "applied" | "not_applied"; owner: string },
  ): TaskView {
    return this.transaction(() => {
      const op = this.operation(credential, operationId);
      if (op.state === "reconciled") {
        const prior = this.db.prepare("SELECT result FROM task_operations WHERE id=?").get(operationId) as { result: string };
        if (prior.result !== JSON.stringify(receipt)) throw new Error("TASK_EFFECT_RECEIPT_CONFLICT");
        return this.get(credential.taskNodeId);
      }
      if (!["unknown", "started"].includes(op.state)) throw new Error("TASK_OPERATION_NOT_PENDING");
      this.db
        .prepare(
          "UPDATE task_operations SET state='reconciled',result=? WHERE id=? AND state IN ('unknown','started')",
        )
        .run(JSON.stringify(receipt), operationId);
      this.event(credential.taskNodeId, "effect_reconciled", { operationId, receipt });
      this.settleCancellation(credential.taskNodeId);
      return this.get(credential.taskNodeId);
    });
  }
  reconcileProcessResult(credential: TaskCredential, result: unknown): void {
    this.assertAuthorityCurrent();
    const details = (
      result as { details?: { sessionId?: unknown; exitCode?: unknown; exitSignal?: unknown; status?: unknown } } | null
    )?.details;
    if (
      !details ||
      typeof details.sessionId !== "string" ||
      !(typeof details.exitCode === "number" && Number.isFinite(details.exitCode)
        || typeof details.exitSignal === 'string' && /^SIG[A-Z0-9]+$/.test(details.exitSignal)) ||
      !["completed", "failed", "killed"].includes(String(details.status))
    )
      return;
    const rows = this.db
      .prepare(
        "SELECT o.id,h.json FROM task_operations o JOIN task_operation_handles h ON h.id=o.id WHERE o.task_id=? AND o.epoch=? AND o.state='unknown' AND h.handle=?",
      )
      .all(credential.taskNodeId, credential.epoch, details.sessionId) as Array<{
      id: string;
      json: string;
    }>;
    for (const row of rows) {
      const handle = JSON.parse(row.json) as {
        params: unknown;
        inputs: Array<{ path: string; sha256: string }>;
      };
      this.transaction(() => {
        this.assertOwner(credential, true);
        this.db
          .prepare(
            "UPDATE task_operations SET state='completed',result=? WHERE id=? AND state='unknown'",
          )
          .run(`process-owner exit=${details.exitCode ?? details.exitSignal}`, row.id);
        this.event(credential.taskNodeId, "process_reconciled", {
          operationId: row.id,
          exitCode: details.exitCode,
          ...(details.exitSignal ? { exitSignal: details.exitSignal } : {}),
        });
        this.event(credential.taskNodeId, 'operation_settled', { operationId: row.id, credential: credentialIdentity(credential),
          state: 'completed', resultDigest: digest({ exitCode: details.exitCode, exitSignal: details.exitSignal }) });
      });
      this.transaction(() => this.settleCancellation(credential.taskNodeId));
      if (this.get(credential.taskNodeId).contract.state !== "cancelled")
        this.recordToolVerification(credential, "exec", handle.params, result, handle.inputs, row.id);
    }
  }
  submit(credential: TaskCredential, candidate: string): TaskView {
    text(candidate, "CANDIDATE", 200);
    return this.transaction(() => {
      const view = this.assertOwner(credential);
      if (view.pendingOperations) throw new Error("TASK_OPERATIONS_PENDING");
      const artifacts = hasIndependentReview(view.contract)
        ? this.candidateArtifacts(credential) : undefined;
      const previous = this.read<{ candidate: string; revision: number; epoch: number; artifacts?: typeof artifacts }>(
        "SELECT json FROM task_events WHERE task_id=? AND kind='submitted' ORDER BY seq DESC LIMIT 1", credential.taskNodeId);
      if (view.contract.state === "review" && previous?.candidate === candidate &&
          previous.revision === view.contract.revision && previous.epoch === credential.epoch &&
          JSON.stringify(previous.artifacts) === JSON.stringify(artifacts)) return view;
      this.assertReviewDispatchKnown(credential.taskNodeId);
      this.assertReviewCycleBudgeted(credential.taskNodeId);
      this.db
        .prepare("INSERT OR REPLACE INTO task_submissions VALUES(?,?,?,?)")
        .run(credential.taskNodeId, candidate, view.contract.revision, credential.epoch);
      this.saveContract({ ...view.contract, state: "review", updatedAt: this.now() });
      this.event(credential.taskNodeId, "submitted", {
        candidate,
        revision: view.contract.revision,
        epoch: credential.epoch,
        artifacts,
      });
      return this.get(credential.taskNodeId);
    });
  }
  submission(credential: TaskCredential, forRepair = false): {
    candidate: string; revision: number; epoch: number; sequence: number;
    artifacts?: Array<{ path: string; sha256: string }>;
  } {
    const view = this.assertOwner(credential);
    const row = this.db.prepare("SELECT seq,json FROM task_events WHERE task_id=? AND kind='submitted' ORDER BY seq DESC LIMIT 1")
      .get(credential.taskNodeId) as { seq: number; json: string } | undefined;
    const value = row ? JSON.parse(row.json) as { candidate: string; revision: number; epoch: number; artifacts?: Array<{ path: string; sha256: string }> } : undefined;
    const retained = forRepair && this.db.prepare('SELECT 1 FROM task_submissions WHERE task_id=?').get(credential.taskNodeId);
    if (!value || value.revision !== view.contract.revision ||
        (forRepair ? !retained || value.epoch > credential.epoch || !['doing', 'review'].includes(view.contract.state)
          : view.contract.state !== "review" || value.epoch !== credential.epoch))
      throw new Error("TASK_SUBMISSION_REQUIRED");
    return { ...value, sequence: row!.seq };
  }
  private repairAttempt(taskNodeId: string): number {
    return Number(this.db.prepare("SELECT count(*) AS count FROM task_events WHERE task_id=? AND kind='repair_started'")
      .get(taskNodeId)!.count);
  }
  private assertReviewCycleBudgeted(taskNodeId: string): void {
    const contract = this.get(taskNodeId).contract;
    if (contract.maxRepairAttempts === undefined && !hasIndependentReview(contract)) return;
    if (!this.db.prepare('SELECT 1 FROM task_submissions WHERE task_id=?').get(taskNodeId)) return;
    const submission = this.db.prepare("SELECT seq FROM task_events WHERE task_id=? AND kind='submitted' ORDER BY seq DESC LIMIT 1")
      .get(taskNodeId) as { seq: number } | undefined;
    if (submission && (
      this.db.prepare("SELECT 1 FROM task_events WHERE task_id=? AND kind='review_reserved' AND json_extract(json,'$.sequence')=? LIMIT 1").get(taskNodeId, submission.seq) ||
      this.db.prepare("SELECT 1 FROM task_writer_delegations WHERE task_id=? AND json_extract(json,'$.submissionSequence')=? LIMIT 1").get(taskNodeId, submission.seq)))
      throw new Error('TASK_REPAIR_REQUIRED');
  }
  private assertReviewTransferAllowed(view: TaskView): void {
    if (!hasIndependentReview(view.contract)) return;
    this.assertReviewDispatchKnown(view.contract.taskNodeId);
    const submitted = this.db.prepare('SELECT 1 FROM task_submissions WHERE task_id=?').get(view.contract.taskNodeId);
    if (submitted && this.repairAttempt(view.contract.taskNodeId) >= (view.contract.maxRepairAttempts ?? 0))
      throw new Error('TASK_REVIEW_CLOSEOUT_REQUIRED');
  }
  private assertReviewDispatchKnown(taskNodeId: string): void {
    const reservations = this.db.prepare("SELECT json FROM task_events WHERE task_id=? AND kind='review_reserved'")
      .all(taskNodeId) as Row[];
    for (const row of reservations) {
      const { id } = JSON.parse(row.json) as { id: string };
      const result = this.reviewDispatchResult(taskNodeId, id);
      if (result && this.reviewWasNotDispatched(result)) continue;
      const child = result?.childSessionKey ? this.delegationForChild(result.childSessionKey) : null;
      if (child?.phase === 'returned' && child.taskNodeId === taskNodeId && child.childRunId === result?.runId) continue;
      throw new Error("TASK_REVIEW_DISPATCH_UNKNOWN");
    }
  }
  private reviewWasNotDispatched(result: { status: string; runId?: string; childSessionKey?: string; dispatchOutcome?: 'not-dispatched' }): boolean {
    return (['forbidden', 'role-not-found'].includes(result.status) || result.dispatchOutcome === 'not-dispatched') && !result.runId &&
      (!result.childSessionKey || !this.delegationForChild(result.childSessionKey));
  }
  private reviewDispatchResult(taskNodeId: string, id: string): { status: string; runId?: string; childSessionKey?: string; error?: string; dispatchOutcome?: 'not-dispatched' } | undefined {
    const saved = this.read<{ result: { status: string; runId?: string; childSessionKey?: string; error?: string; dispatchOutcome?: 'not-dispatched' } }>(
      "SELECT json FROM task_events WHERE task_id=? AND kind='review_dispatched' AND json_extract(json,'$.id')=? ORDER BY seq DESC LIMIT 1", taskNodeId, id)?.result;
    if (saved && saved.status !== 'error') return saved;
    const delegated = this.read<TaskWriterDelegation>(
      "SELECT json FROM task_writer_delegations WHERE task_id=? AND json_extract(json,'$.reviewReservationId')=?", taskNodeId, id);
    if (delegated?.phase !== 'returned' || delegated.terminalReceipt?.runId !== delegated.childRunId ||
        (saved?.runId && saved.runId !== delegated.childRunId) ||
        (saved?.childSessionKey && saved.childSessionKey !== delegated.child.sessionKey)) return saved;
    // The delegation owner recorded the terminal child before the caller lost its reply.
    return { status: 'accepted', runId: delegated.childRunId, childSessionKey: delegated.child.sessionKey };
  }
  reserveReview(credential: TaskCredential, candidate: string, requestId: string): {
    id: string; sequence: number; replayed: boolean; result?: { status: string; runId?: string; childSessionKey?: string; error?: string; dispatchOutcome?: 'not-dispatched' };
  } {
    text(requestId, "REQUEST_ID", 200);
    return this.transaction(() => {
      const submission = this.submission(credential);
      if (submission.candidate !== candidate) throw new Error("TASK_SUBMISSION_STALE");
      if (!submission.artifacts?.length) throw new Error("TASK_VERIFIER_INPUTS_REQUIRED");
      if (JSON.stringify(submission.artifacts) !== JSON.stringify(this.candidateArtifacts(credential)))
        throw new Error("TASK_VERIFIER_CANDIDATE_CHANGED");
      const id = `review:${digest([credential.taskNodeId, submission.sequence, requestId])}`;
      if (!this.db.prepare('SELECT 1 FROM task_requests WHERE id=?').get(id)) {
        if (this.db.prepare("SELECT 1 FROM task_writer_delegations WHERE task_id=? AND json_extract(json,'$.submissionSequence')=? LIMIT 1")
          .get(credential.taskNodeId, submission.sequence)) throw new Error('TASK_REVIEW_ALREADY_DISPATCHED');
        const previous = this.read<{ id: string }>(
          "SELECT json FROM task_events WHERE task_id=? AND kind='review_reserved' AND json_extract(json,'$.sequence')=? ORDER BY seq DESC LIMIT 1",
          credential.taskNodeId, submission.sequence);
        if (previous) {
          const prior = this.reviewDispatchResult(credential.taskNodeId, previous.id);
          if (!prior) throw new Error('TASK_REVIEW_DISPATCH_UNKNOWN');
          // Only a known refusal with no child identity can start another attempt.
          if (!this.reviewWasNotDispatched(prior))
            throw new Error('TASK_REVIEW_ALREADY_DISPATCHED');
        }
      }
      let created = false;
      this.request(id, { credential: credentialIdentity(credential), candidate, requestId }, () => {
        created = true;
        this.event(credential.taskNodeId, 'review_reserved', { id, candidate, requestId, sequence: submission.sequence,
          credential: credentialIdentity(credential) });
        return { id };
      });
      const result = this.reviewDispatchResult(credential.taskNodeId, id);
      if (!created && !result) throw new Error("TASK_REVIEW_DISPATCH_UNKNOWN");
      return { id, sequence: submission.sequence, replayed: !created, result };
    });
  }
  recordReviewDispatch(credential: TaskCredential, reservation: { id: string; sequence: number },
    result: { status: string; runId?: string; childSessionKey?: string; error?: string; dispatchOutcome?: 'not-dispatched' }): void {
    this.transaction(() => {
      const original = this.read<{ id: string; sequence: number; credential: TaskCredential }>(
        "SELECT json FROM task_events WHERE task_id=? AND kind='review_reserved' AND json_extract(json,'$.id')=?",
        credential.taskNodeId, reservation.id);
      if (!original || original.sequence !== reservation.sequence ||
          JSON.stringify(original.credential) !== JSON.stringify(credentialIdentity(credential)))
        throw new Error('TASK_REVIEW_RESERVATION_REQUIRED');
      this.request(`review-receipt:${reservation.id}`, { reservation: { id: reservation.id, sequence: reservation.sequence }, result }, () => {
        this.event(credential.taskNodeId, 'review_dispatched', { id: reservation.id, sequence: reservation.sequence, result });
        return true;
      });
    });
  }
  repair(credential: TaskCredential, candidate: string, requestId: string, reason: string): TaskView {
    text(requestId, "REQUEST_ID", 200);
    text(reason, "REPAIR_REASON", 2000);
    return this.transaction(() => {
      const view = this.assertOwner(credential);
      this.request(`repair:${digest([credential.taskNodeId, requestId])}`, { credential: credentialIdentity(credential), candidate, reason }, () => {
        this.assertReviewDispatchKnown(credential.taskNodeId);
        // Handoff preserves the prior candidate. Only the current writer may
        // spend its remaining repair allowance; review/accept still require a fresh epoch.
        const submission = this.submission(credential, true);
        if (submission.candidate !== candidate) throw new Error("TASK_SUBMISSION_STALE");
        if (view.pendingOperations || this.db.prepare("SELECT 1 FROM task_writer_delegations WHERE task_id=? AND json_extract(json,'$.mode')='observer' AND json_extract(json,'$.phase')!='returned' LIMIT 1").get(credential.taskNodeId))
          throw new Error("TASK_OPERATIONS_PENDING");
        const used = this.repairAttempt(credential.taskNodeId);
        if (view.contract.maxRepairAttempts === undefined) throw new Error("TASK_REPAIR_BUDGET_REQUIRED");
        if (used >= view.contract.maxRepairAttempts) throw new Error("TASK_REPAIR_BUDGET_EXHAUSTED");
        this.event(credential.taskNodeId, "repair_started", { candidate, reason, attempt: used + 1,
          limit: view.contract.maxRepairAttempts, submissionSequence: submission.sequence,
          revision: view.contract.revision, epoch: credential.epoch });
        this.db.prepare("DELETE FROM task_submissions WHERE task_id=?").run(credential.taskNodeId);
        this.saveContract({ ...view.contract, state: "doing", updatedAt: this.now() });
        return { started: true };
      });
      return this.get(credential.taskNodeId);
    });
  }
  recordToolVerification(
    credential: TaskCredential,
    tool: string,
    params: unknown,
    result: unknown,
    inputArtifacts: Array<{ path: string; sha256: string }>,
    operationId?: string,
  ): void {
    if (
      tool !== "exec" ||
      !params ||
      typeof params !== "object" ||
      !result ||
      typeof result !== "object"
    )
      return;
    const args = params as { command?: unknown };
    const details = (result as { details?: { exitCode?: unknown; status?: unknown } }).details;
    if (!details || typeof details.exitCode !== "number" || details.status === "running") return;
    this.transaction(() => {
      const view = this.assertOwner(credential, true);
      for (const criterion of view.contract.acceptance) {
        const v = criterion.verification;
        if (
          v.kind !== "tool-result" ||
          v.tool !== tool ||
          v.command !== args.command ||
          v.exitCode !== details.exitCode
        )
          continue;
        const artifacts = v.files.map((path) => this.hashWorkspaceFile(path));
        if (
          artifacts.some(
            (a) =>
              !inputArtifacts.some(
                (before) => before.path === a.path && before.sha256 === a.sha256,
              ),
          )
        )
          continue;
        const receipt: TaskEvidence = {
          receiptId: randomUUID(),
          taskNodeId: credential.taskNodeId,
          revision: view.contract.revision,
          epoch: credential.epoch,
          candidate: "tool-inputs",
          criterionId: criterion.id,
          path: artifacts[0].path,
          sha256: artifacts[0].sha256,
          inputArtifacts: artifacts,
          verifier: "runtime-tool-owner",
          ...(operationId ? { operationId } : {}),
          repairAttempt: this.repairAttempt(credential.taskNodeId),
          createdAt: this.now(),
        };
        this.db
          .prepare("INSERT INTO task_evidence VALUES(?,?,?)")
          .run(receipt.receiptId, receipt.taskNodeId, JSON.stringify(receipt));
        this.event(receipt.taskNodeId, "evidence", receipt);
      }
    });
  }
  private hashWorkspaceFile(pathname: string): { path: string; sha256: string } {
    const full = canonicalPath(resolve(this.domain.worktree, pathname));
    const rel = relative(this.domain.worktree, full);
    if (rel.startsWith("..") || isAbsolute(rel)) throw new Error("TASK_EVIDENCE_OUTSIDE_WORKTREE");
    const info = statSync(full);
    if (!info.isFile() || info.size > 32 * 1024 * 1024) throw new Error("TASK_EVIDENCE_SIZE_LIMIT");
    return { path: full, sha256: createHash("sha256").update(readFileSync(full)).digest("hex") };
  }
  verificationInputs(
    credential: TaskCredential,
    tool: string,
    params: unknown,
  ): Array<{ path: string; sha256: string }> {
    const view = this.assertOwner(credential);
    const command = (params as { command?: unknown } | null)?.command;
    return view.contract.acceptance.flatMap((c) =>
      c.verification.kind === "tool-result" &&
      c.verification.tool === tool &&
      c.verification.command === command
        ? c.verification.files.map((p) => this.hashWorkspaceFile(p))
        : [],
    );
  }
  candidateArtifacts(credential: TaskCredential): Array<{ path: string; sha256: string }> {
    const view = this.assertOwner(credential);
    const paths = view.contract.acceptance.flatMap((c) =>
      c.verification.kind === "file-sha256"
        ? [c.verification.path]
        : c.verification.kind === "tool-result"
          ? c.verification.files
          : (c.verification.files ?? []),
    );
    return [...new Set(paths)].sort().map((p) => this.hashWorkspaceFile(p));
  }
  getTaskEvidence(taskNodeId: string): TaskEvidence[] {
    this.get(taskNodeId);
    return (
      this.db
        .prepare("SELECT json FROM task_evidence WHERE task_id=? ORDER BY rowid")
        .all(taskNodeId) as Row[]
    ).map((row) => JSON.parse(row.json) as TaskEvidence);
  }
  recordReviewRead(sessionKey: string, generation: string | undefined, operationId: string, result: unknown): void {
    const returned = result as { isError?: boolean; content?: Array<{ type?: string }>; details?: {
      reviewReads?: import('./types.js').TaskReviewReadProof[];
    } } | null;
    const proofs = returned?.details?.reviewReads;
    if (!returned || returned.isError || !proofs?.length) return;
    this.transaction(() => {
      const delegation = this.delegationForChild(sessionKey);
      if (!delegation?.verifier || delegation.child.generation !== generation || delegation.phase === 'returned') return;
      for (const proof of proofs) {
        if (!returned.content?.some(block => block.type === proof.kind) ||
            ![proof.start, proof.end, proof.lines].every(Number.isSafeInteger) || proof.start < 1 || proof.end < proof.start || proof.end > proof.lines) continue;
        const read = { ...proof, path: canonicalPath(proof.path) };
        if (!delegation.candidateArtifacts?.some(a => a.path === read.path && a.sha256 === read.sha256) ||
            this.hashWorkspaceFile(read.path).sha256 !== read.sha256) continue;
        const receipt = { ...read, runId: delegation.childRunId, sessionKey, generation,
          submissionSequence: delegation.submissionSequence, operationId, contentDigest: digest(returned.content) };
        this.request(`review-read:${digest([sessionKey, generation, operationId, read.path, read.startChar ?? read.start])}`, receipt, () => {
          this.event(delegation.taskNodeId, 'review_file_read', receipt); return true;
        });
      }
    });
  }
  confirmReviewerPrompt(sessionKey: string, generation: string | undefined, messages: unknown[]): void {
    this.transaction(() => {
      const delegation = this.delegationForChild(sessionKey);
      if (!delegation?.verifier || delegation.child.generation !== generation || delegation.phase === 'returned') return;
      const visible = messages.flatMap(message => {
        const m = message as { role?: string; toolCallId?: string; content?: unknown };
        return m.role === 'toolResult' && m.toolCallId ? [{ id: m.toolCallId, digest: digest(m.content) }] : [];
      });
      const rows = this.db.prepare("SELECT json FROM task_events WHERE task_id=? AND kind='review_file_read'")
        .all(delegation.taskNodeId) as Row[];
      for (const row of rows) {
        const read = JSON.parse(row.json) as { runId: string; generation: string; operationId: string; contentDigest: string; path: string; start: number; startChar?: number };
        if (read.runId !== delegation.childRunId || read.generation !== generation ||
            !visible.some(m => read.operationId.endsWith(m.id) && read.contentDigest === m.digest)) continue;
        this.request(`review-seen:${digest([sessionKey, generation, read.operationId, read.path, read.startChar ?? read.start])}`, read, () => {
          this.event(delegation.taskNodeId, 'review_read_delivered', read); return true;
        });
      }
    });
  }
  assertReviewerReadCandidate(delegation: TaskWriterDelegation): void {
    const rows = this.db.prepare("SELECT json FROM task_events WHERE task_id=? AND kind='review_read_delivered'")
      .all(delegation.taskNodeId) as Row[];
    const reads = rows.map(row => JSON.parse(row.json) as { runId: string; generation: string; submissionSequence?: number;
      path: string; sha256: string; start: number; end: number; lines: number; startChar?: number; endChar?: number; characters?: number });
    for (const artifact of delegation.candidateArtifacts ?? []) {
      const ranges = reads.filter(read => read.runId === delegation.childRunId && read.generation === delegation.child.generation &&
        read.submissionSequence === delegation.submissionSequence && read.path === artifact.path && read.sha256 === artifact.sha256)
        .sort((a, b) => a.start - b.start);
      let through = 0;
      for (const range of ranges) if (range.start <= through + 1) through = Math.max(through, range.end);
      const characters = ranges.filter(range => range.characters !== undefined).sort((a, b) => a.startChar! - b.startChar!);
      let throughCharacters = 0;
      for (const range of characters) if (range.startChar! <= throughCharacters) throughCharacters = Math.max(throughCharacters, range.endChar!);
      if (!ranges.length || (characters.length ? throughCharacters < characters[0].characters! : through < ranges[0].lines))
        throw new Error('TASK_VERIFIER_READ_REQUIRED');
    }
  }
  assertCompletionEvidenceCurrent(evidence: TaskEvidence, candidate: string): void {
    const submitted = this.read<{ candidate: string; revision: number; epoch: number }>(
      "SELECT json FROM task_events WHERE task_id=? AND kind='submitted' ORDER BY seq DESC LIMIT 1", evidence.taskNodeId);
    const sequence = this.db.prepare("SELECT seq FROM task_events WHERE task_id=? AND kind='submitted' ORDER BY seq DESC LIMIT 1")
      .get(evidence.taskNodeId) as { seq: number } | undefined;
    const legacyAccepted = evidence.submissionSequence === undefined && this.get(evidence.taskNodeId).contract.state === 'done' &&
      this.repairAttempt(evidence.taskNodeId) === 0 &&
      Number(this.db.prepare("SELECT count(*) AS count FROM task_events WHERE task_id=? AND kind='submitted'").get(evidence.taskNodeId)!.count) === 1;
    if (!submitted || submitted.candidate !== candidate || submitted.revision !== evidence.revision || submitted.epoch !== evidence.epoch ||
        (evidence.repairAttempt ?? 0) !== this.repairAttempt(evidence.taskNodeId) ||
        (evidence.verifier === 'owner:subagent-verifier' && !legacyAccepted && evidence.submissionSequence !== sequence?.seq))
      throw new Error('TASK_COMPLETION_RECEIPT_SUBMISSION_MISMATCH');
  }
  /** Checkpoint writes and contract revisions share the owner event sequence. */
  getTaskCheckpointRevision(taskNodeId: string): number | undefined {
    this.get(taskNodeId);
    const row = this.db.prepare(`SELECT json FROM task_events
      WHERE task_id=? AND kind IN ('created','revised')
        AND seq <= (SELECT max(seq) FROM task_events WHERE task_id=? AND kind='checkpoint')
      ORDER BY seq DESC LIMIT 1`).get(taskNodeId, taskNodeId) as Row | undefined;
    const revision = row ? (JSON.parse(row.json) as TaskContract).revision : undefined;
    return Number.isSafeInteger(revision) && Number(revision) > 0 ? revision : undefined;
  }
  replayCompletedTask(
    taskNodeId: string,
    sessionKey: string,
    generation: string,
    candidate: string,
  ): TaskView {
    const view = this.get(taskNodeId);
    const claim = view.claim;
    const submitted = this.db
      .prepare("SELECT epoch FROM task_submissions WHERE task_id=?")
      .get(taskNodeId) as { epoch: number } | undefined;
    if (
      view.contract.state !== "done" ||
      !claim ||
      !submitted ||
      claim.sessionKey !== sessionKey ||
      claim.generation !== generation
    )
      throw new Error("TASK_COMPLETION_REPLAY_MISMATCH");
    return this.accept({ ...claim, epoch: submitted.epoch }, candidate);
  }
  validatedEvidence(
    credential: TaskCredential,
    candidate: string,
    criterionIds?: string[],
  ): TaskEvidence[] {
    const view = this.assertOwner(credential);
    const receipts = this.getTaskEvidence(credential.taskNodeId).toReversed();
    return view.contract.acceptance
      .filter((c) => !criterionIds || criterionIds.includes(c.id))
      .map((criterion) => {
        const receipt = receipts.find(
          (r) =>
            r.criterionId === criterion.id &&
            r.revision === view.contract.revision &&
            r.epoch === credential.epoch &&
            (r.repairAttempt ?? 0) === this.repairAttempt(credential.taskNodeId) &&
            (r.candidate === candidate ||
              (criterion.verification.kind === "tool-result" &&
                r.verifier === "runtime-tool-owner")),
        );
        if (!receipt)
          throw new Error(
            criterion.verification.kind === "owner-receipt"
              ? "TASK_OWNER_VERIFIER_REQUIRED"
              : `TASK_EVIDENCE_MISSING:${criterion.id}`,
          );
        if (
          criterion.verification.kind === "owner-receipt" &&
          (!receipt.ownerProof || receipt.verifier !== `owner:${criterion.verification.owner}`)
        )
          throw new Error("TASK_OWNER_VERIFIER_REQUIRED");
        if (criterion.verification.kind === "owner-receipt" && criterion.verification.owner === "subagent-verifier" &&
            receipt.submissionSequence !== this.submission(credential).sequence)
          throw new Error("TASK_VERIFIER_SUBMISSION_CHANGED");
        if (this.hashWorkspaceFile(receipt.path).sha256 !== receipt.sha256)
          throw new Error("TASK_EVIDENCE_STALE");
        for (const a of receipt.inputArtifacts ?? [])
          if (this.hashWorkspaceFile(a.path).sha256 !== a.sha256)
            throw new Error("TASK_EVIDENCE_STALE");
        return receipt;
      });
  }
  recordOwnerEvidence(
    credential: TaskCredential,
    criterionId: string,
    candidate: string,
    proof: {
      owner: string;
      verifierReceiptId: string;
      effectReceiptId: string;
      evidenceDigest: string;
      proposalDigest?: string;
      artifacts: Array<{ path: string; sha256: string }>;
    },
  ): TaskEvidence {
    return this.transaction(() => {
      const view = this.assertOwner(credential);
      const criterion = view.contract.acceptance.find((c) => c.id === criterionId);
      if (
        criterion?.verification.kind !== "owner-receipt" ||
        criterion.verification.owner !== proof.owner ||
        !proof.artifacts.length
      )
        throw new Error("TASK_OWNER_EVIDENCE_SCOPE_MISMATCH");
      for (const a of proof.artifacts)
        if (this.hashWorkspaceFile(a.path).sha256 !== a.sha256)
          throw new Error("TASK_EVIDENCE_STALE");
      const receipt: TaskEvidence = {
        receiptId: proof.verifierReceiptId,
        taskNodeId: credential.taskNodeId,
        revision: view.contract.revision,
        epoch: credential.epoch,
        candidate,
        criterionId,
        path: proof.artifacts[0].path,
        sha256: proof.artifacts[0].sha256,
        inputArtifacts: proof.artifacts,
        verifier: `owner:${proof.owner}`,
        repairAttempt: this.repairAttempt(credential.taskNodeId),
        submissionSequence: proof.owner === 'subagent-verifier' ? this.submission(credential).sequence : undefined,
        ownerProof: {
          verifierReceiptId: proof.verifierReceiptId,
          effectReceiptId: proof.effectReceiptId,
          evidenceDigest: proof.evidenceDigest,
          proposalDigest: proof.proposalDigest,
        },
        createdAt: this.now(),
      };
      const old = this.read<TaskEvidence>(
        "SELECT json FROM task_evidence WHERE id=?",
        receipt.receiptId,
      );
      if (old) {
        if (
          JSON.stringify({ ...old, createdAt: 0 }) !== JSON.stringify({ ...receipt, createdAt: 0 })
        )
          throw new Error("TASK_OWNER_RECEIPT_CONFLICT");
        return old;
      }
      this.db
        .prepare("INSERT INTO task_evidence VALUES(?,?,?)")
        .run(receipt.receiptId, receipt.taskNodeId, JSON.stringify(receipt));
      this.event(receipt.taskNodeId, "owner_verified", receipt);
      return receipt;
    });
  }
  verifyFile(
    credential: TaskCredential,
    criterionId: string,
    pathname: string,
    expectedSha256: string,
    candidate: string,
  ): TaskEvidence {
    const view = this.assertOwner(credential);
    const criterion = view.contract.acceptance.find((a) => a.id === criterionId);
    if (!criterion) throw new Error("TASK_CRITERION_NOT_FOUND");
    if (criterion.verification.kind !== "file-sha256")
      throw new Error("TASK_OWNER_VERIFIER_REQUIRED");
    const full = canonicalPath(resolve(this.domain.worktree, pathname));
    const rel = relative(this.domain.worktree, full);
    if (rel.startsWith("..") || isAbsolute(rel)) throw new Error("TASK_EVIDENCE_OUTSIDE_WORKTREE");
    if (
      canonicalPath(resolve(this.domain.worktree, criterion.verification.path)) !== full ||
      criterion.verification.sha256 !== expectedSha256
    )
      throw new Error("TASK_EVIDENCE_CRITERION_MISMATCH");
    return this.transaction(() => {
      this.assertOwner(credential);
      const sha256 = this.hashWorkspaceFile(full).sha256;
      if (sha256 !== expectedSha256) throw new Error("TASK_EVIDENCE_HASH_MISMATCH");
      const receipt: TaskEvidence = {
        receiptId: randomUUID(),
        taskNodeId: credential.taskNodeId,
        revision: view.contract.revision,
        epoch: credential.epoch,
        candidate,
        criterionId,
        path: full,
        sha256,
        verifier: "host-file-verifier",
        repairAttempt: this.repairAttempt(credential.taskNodeId),
        createdAt: this.now(),
      };
      this.db
        .prepare("INSERT INTO task_evidence VALUES(?,?,?)")
        .run(receipt.receiptId, receipt.taskNodeId, JSON.stringify(receipt));
      this.event(receipt.taskNodeId, "evidence", receipt);
      return receipt;
    });
  }
  accept(credential: TaskCredential, candidate: string): TaskView {
    return this.transaction(() => {
      const completed = this.get(credential.taskNodeId);
      if (completed.contract.state === "done") {
        const submission = this.db
          .prepare("SELECT candidate,epoch FROM task_submissions WHERE task_id=?")
          .get(credential.taskNodeId) as { candidate: string; epoch: number } | undefined;
        if (
          submission?.candidate === candidate &&
          submission.epoch === credential.epoch &&
          completed.claim?.sessionKey === credential.sessionKey &&
          completed.claim?.generation === credential.generation
        )
          return completed;
        throw new Error("TASK_COMPLETION_REPLAY_MISMATCH");
      }
      const view = this.assertOwner(credential);
      if (view.contract.state !== "review" || view.pendingOperations)
        throw new Error("TASK_NOT_READY_FOR_ACCEPTANCE");
      this.checkDependencies(credential.taskNodeId, view.childTaskNodeIds ?? [], true);
      const sub = this.db
        .prepare("SELECT candidate,revision,epoch FROM task_submissions WHERE task_id=?")
        .get(credential.taskNodeId) as
        | { candidate: string; revision: number; epoch: number }
        | undefined;
      if (
        !sub ||
        sub.candidate !== candidate ||
        sub.revision !== view.contract.revision ||
        sub.epoch !== credential.epoch
      )
        throw new Error("TASK_SUBMISSION_STALE");
      const receipts = (
        this.db
          .prepare("SELECT json FROM task_evidence WHERE task_id=?")
          .all(credential.taskNodeId) as Row[]
      ).map((r) => JSON.parse(r.json) as TaskEvidence);
      for (const criterion of view.contract.acceptance) {
        if (criterion.verification.kind === "owner-receipt") {
          this.validatedEvidence(credential, candidate, [criterion.id]);
          continue;
        }
        const receipt = receipts
          .toReversed()
          .find(
            (r) =>
              r.criterionId === criterion.id &&
              (r.candidate === candidate ||
                (criterion.verification.kind === "tool-result" &&
                  r.verifier === "runtime-tool-owner")) &&
              r.revision === sub.revision &&
              r.epoch === sub.epoch &&
              (r.repairAttempt ?? 0) === this.repairAttempt(credential.taskNodeId),
          );
        if (!receipt) throw new Error(`TASK_EVIDENCE_MISSING:${criterion.id}`);
        if (this.hashWorkspaceFile(receipt.path).sha256 !== receipt.sha256)
          throw new Error("TASK_EVIDENCE_STALE");
        for (const artifact of receipt.inputArtifacts ?? []) {
          if (this.hashWorkspaceFile(artifact.path).sha256 !== artifact.sha256)
            throw new Error("TASK_EVIDENCE_STALE");
        }
      }
      this.saveContract({ ...view.contract, state: "done", updatedAt: this.now() });
      this.saveClaim({ ...view.claim!, state: "released", epoch: credential.epoch + 1 });
      this.db.prepare("DELETE FROM task_bindings WHERE task_id=?").run(credential.taskNodeId);
      this.event(credential.taskNodeId, "accepted", { candidate, revision: sub.revision });
      if (view.parentTaskNodeId) this.settleCancellation(view.parentTaskNodeId);
      return this.get(credential.taskNodeId);
    });
  }
}
