// @vitest-environment node
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceProfile, WorkspaceCoordinatorBinding } from "../../shared/types/workspace";
import {
  normalizeAutonomySessionScope,
  normalizeRunScope,
  normalizeTaskReference,
  type AutonomySessionScope,
} from "../../shared/types/identity-scope";
import { canonicalPath } from "../../shared/task-system/identity";
import { resolveTaskDomain } from "../../shared/task-system/identity";
import { TaskSystemStore } from "../../shared/task-system/store";
import { closeOpenClawStateDatabaseForTest } from "../../openclaw_runtime/src/state/openclaw-state-db";
import {
  readWorkspaceContextPermission,
  withWorkspaceContextAuthority,
  workspaceContextPolicyKey,
} from "../../shared/task-system/context-authority";
import { taskLedgerLockPath } from "../../shared/task-ledger-journal-lock";
import { BlockStore } from "../../openclaw_runtime/src/context-engine/block-store";
import { OPENCLAW_STATE_SCHEMA_SQL } from "../../openclaw_runtime/src/state/openclaw-state-schema.generated";
import type { ContextUpdateExecution } from "../../openclaw_runtime/src/context-engine/context-update";
import {
  assertContextWorkingViewCurrent,
  prepareContextWorkingView,
} from "../../openclaw_runtime/src/context-engine/context-working-view-projection";

const owner = vi.hoisted(() => ({
  path: "",
  readRuntimeConfig: vi.fn(() => {
    throw new Error("RUNTIME_CONFIG_CORRUPT");
  }),
}));
vi.mock("electron-store", async () => {
  const fs = await import("node:fs");
  return {
    default: class WorkspaceStore {
      get path() {
        return owner.path;
      }
      get(key: string) {
        return JSON.parse(fs.readFileSync(this.path, "utf8"))[key];
      }
      set(key: string | Record<string, unknown>, value?: unknown) {
        const document = JSON.parse(fs.readFileSync(this.path, "utf8"));
        Object.assign(document, typeof key === "string" ? { [key]: value } : key);
        fs.writeFileSync(this.path, JSON.stringify(document));
      }
    },
  };
});
vi.mock("@electron/utils/channel-config", () => ({ readOpenClawConfig: owner.readRuntimeConfig }));
vi.mock("@electron/services/workspace-runtime-sync", () => ({
  syncActiveWorkspacePermissionToRuntime: vi.fn(async () => undefined),
  syncActiveWorkspaceRootToRuntime: vi.fn(async () => undefined),
}));
vi.mock("@electron/services/permissions-api", () => ({
  recordPermissionDecisionEvent: vi.fn(async () => undefined),
}));
vi.mock("@electron/utils/counted-child-process", () => ({
  exec: vi.fn(async () => ({ stdout: "", stderr: "" })),
}));
vi.mock("@electron/utils/paths", () => ({
  getOpenClawConfigDir: () => root,
  expandPath: (value: string) => value,
  getResourcesDir: () => resolve("resources"),
}));
vi.mock("@electron/utils/clawx-harness-template", () => ({
  ensureVerseClawWorkspaceHarness: vi.fn(async () => undefined),
}));

const sessionKey = "agent:main:context-permission";
const generation = "context-generation";
let root: string;
const databases: DatabaseSync[] = [];
type Document = {
  activeWorkspaceId: string;
  profiles: WorkspaceProfile[];
  systemControl?: unknown;
};
const document = (): Document => JSON.parse(readFileSync(owner.path, "utf8"));
const persist = (value: Document) => writeFileSync(owner.path, JSON.stringify(value));
function mutateProfile(change: (profile: WorkspaceProfile) => void) {
  const value = document();
  change(value.profiles[0]!);
  persist(value);
}
const permission = () =>
  readWorkspaceContextPermission(owner.path, {
    workspaceId: "workspace",
    workspaceDir: root,
    sessionKey,
    generation,
  });
function binding(key = sessionKey): WorkspaceCoordinatorBinding {
  return {
    schemaVersion: 1,
    workspaceId: "workspace",
    agentId: "main",
    sessionKey: key,
    sessionGeneration: generation,
    state: "active",
    taskLedgerReferences: [],
    bindingRevision: 1,
    invalidationReason: null,
    archiveRestorePolicy: "none",
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
    environment: {
      kind: "local",
      canonicalRoot: root,
      backend: "local-workspace",
      branch: null,
      detachedHead: false,
      setupProfile: null,
    },
  };
}

beforeEach(() => {
  mkdirSync("D:/tmp", { recursive: true });
  root = mkdtempSync("D:/tmp/c06-permission-");
  owner.path = join(root, "workspaces.json");
  vi.stubEnv("OPENCLAW_STATE_DIR", join(root, "runtime-state"));
  vi.stubEnv("CLAWX_EXECUTION_STATE_PATH", join(root, "execution.sqlite"));
  owner.readRuntimeConfig.mockClear();
  persist({
    activeWorkspaceId: "workspace",
    profiles: [
      {
        id: "workspace",
        name: "Context project",
        rootPath: root,
        agentId: "main",
        activeSessionKey: sessionKey,
        permissionMode: "acceptEdits",
        contextPermissionRevision: 0,
        coordinatorBindings: { [sessionKey]: binding() },
        state: {},
        sessionStates: { [sessionKey]: {} },
        createdAt: 0,
        updatedAt: 0,
        lastOpenedAt: 0,
      },
    ],
  });
});
afterEach(() => {
  closeOpenClawStateDatabaseForTest();
  for (const db of databases.splice(0)) db.close();
  rmSync(root, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

async function notesView() {
  const db = new DatabaseSync(join(root, "context.sqlite"));
  databases.push(db);
  db.exec(OPENCLAW_STATE_SCHEMA_SQL);
  const store = new BlockStore(db);
  const rawScope = {
    workspaceId: "workspace",
    projectId: "workspace",
    sessionKey,
    sessionGeneration: generation,
  };
  const scope = normalizeAutonomySessionScope(rawScope, rawScope as AutonomySessionScope);
  const task = normalizeTaskReference({ kind: "ledger", taskNodeId: "context-task" });
  if (task.kind !== "ledger") throw new Error("Fixture task identity is invalid");
  const credential = {
    taskNodeId: task.taskNodeId,
    sessionKey: scope.sessionKey,
    generation,
    epoch: 1,
  };
  const execution: ContextUpdateExecution = {
    scope,
    sessionId: "context-session",
    credential,
    taskRevision: 1,
    role: "implementer",
    effectiveFromModelCall: {
      run: normalizeRunScope({ runId: "context-run", scope }),
      callId: "context-call",
      modelCallIndex: 0,
    },
    readAuthority: () => ({
      scope,
      sessionId: "context-session",
      credential,
      taskRevision: 1,
      permission: permission(),
      sources: [],
    }),
  };
  const initial = store.readContextUpdateView(execution);
  const result = await withWorkspaceContextAuthority(owner.path, () =>
    store.applyContextUpdate(
      {
        operation: "note_replace",
        operationId: "notes-update",
        baseRevision: initial.revision,
        baseDigest: initial.digest,
        content: "Retain rejected evidence.",
      },
      execution,
    ),
  );
  expect(result).toMatchObject({ accepted: true });
  const prepare = () => prepareContextWorkingView({ store, execution, messages: [] });
  const prepared = await prepare();
  expect(prepared).toBeDefined();
  return { store, execution, prepare, prepared: prepared! };
}

describe("C06 original Workspace permission owner", () => {
  it("reads current owner bytes and requires an initialized permission epoch", () => {
    expect(permission()).toMatchObject({
      allowed: true,
      decisionRef: "workspace:workspace:context:0",
      revocationEpoch: "0:0",
    });
    mutateProfile((profile) => {
      delete profile.contextPermissionRevision;
    });
    expect(permission).toThrow("CONTEXT_PERMISSION_OWNER_NOT_INITIALIZED");
  });

  it.each(["readOnly", "plan"] as const)("refuses %s from the persisted owner", (mode) => {
    mutateProfile((profile) => {
      profile.permissionMode = mode;
    });
    expect(permission().allowed).toBe(false);
  });

  it("refuses archived and globally paused sessions", () => {
    mutateProfile((profile) => {
      profile.archivedSessionKeys = [sessionKey];
    });
    expect(permission().allowed).toBe(false);
    mutateProfile((profile) => {
      profile.archivedSessionKeys = [];
    });
    const value = document();
    value.systemControl = {
      revision: 1,
      paused: true,
      inFlightPolicy: "settle-admitted-effects",
      updatedAt: null,
      recentRequests: [],
    };
    persist(value);
    expect(permission()).toMatchObject({ allowed: false, revocationEpoch: "0:1" });
  });

  it("refuses missing workspace, changed execution root and stale session generation", () => {
    expect(() =>
      readWorkspaceContextPermission(owner.path, {
        workspaceId: "foreign",
        workspaceDir: root,
        sessionKey,
        generation,
      }),
    ).toThrow("CONTEXT_WORKSPACE_OWNER_MISSING");
    const other = join(root, "other");
    mkdirSync(other);
    expect(() =>
      readWorkspaceContextPermission(owner.path, {
        workspaceId: "workspace",
        workspaceDir: other,
        sessionKey,
        generation,
      }),
    ).toThrow("CONTEXT_WORKSPACE_SCOPE_CHANGED");
    mutateProfile((profile) => {
      profile.coordinatorBindings![sessionKey]!.sessionGeneration = "replaced-generation";
    });
    expect(permission).toThrow("CONTEXT_WORKSPACE_BINDING_CHANGED");
  });

  it("ignores own activity timestamps and unrelated sibling binding activity", () => {
    const before = permission();
    const policy = workspaceContextPolicyKey(document().profiles);
    mutateProfile((profile) => {
      profile.updatedAt = 99;
      profile.coordinatorBindings![sessionKey]!.updatedAt = new Date(99).toISOString();
      const sibling = binding("agent:main:sibling");
      sibling.bindingRevision = 999;
      sibling.updatedAt = new Date(999).toISOString();
      profile.coordinatorBindings![sibling.sessionKey] = sibling;
      profile.sessionStates![sibling.sessionKey] = { draftInput: "background task" };
    });
    expect(workspaceContextPolicyKey(document().profiles)).toBe(policy);
    expect(permission()).toEqual(before);
  });

  it("retains current-session binding fences in the policy digest", () => {
    const before = permission();
    mutateProfile((profile) => {
      profile.coordinatorBindings![sessionKey]!.bindingRevision++;
    });
    expect(permission().policyDigest).not.toBe(before.policyDigest);
    mutateProfile((profile) => {
      profile.coordinatorBindings![sessionKey]!.state = "paused";
    });
    expect(permission).toThrow("CONTEXT_WORKSPACE_BINDING_CHANGED");
  });

  it("lets Main save flag-off Workspace state without reading runtime configuration or creating an epoch", async () => {
    mutateProfile((profile) => {
      delete profile.contextPermissionRevision;
    });
    const { createWorkspacesApi } = await import("@electron/services/workspaces-api");
    const api = createWorkspacesApi();
    await api.saveState({ id: "workspace", sessionKey, state: { draftInput: "retained draft" } });
    await api.setSystemControl({ expectedRevision: 0, requestId: "off-pause", paused: true });
    expect(document().profiles[0]!.sessionStates![sessionKey]).toMatchObject({
      draftInput: "retained draft",
    });
    expect(document().profiles[0]!.contextPermissionRevision).toBeUndefined();
    expect(owner.readRuntimeConfig).not.toHaveBeenCalled();
  });

  it("increments the original epoch through Main mode changes and never resets it on reauthorization", async () => {
    const { createWorkspacesApi } = await import("@electron/services/workspaces-api");
    const api = createWorkspacesApi();
    await api.update({ id: "workspace", name: "Renamed only" });
    expect(permission().revocationEpoch).toBe("0:0");
    await api.update({ id: "workspace", permissionMode: "readOnly" });
    expect(permission()).toMatchObject({ allowed: false, revocationEpoch: "1:0" });
    await api.update({ id: "workspace", permissionMode: "acceptEdits" });
    expect(permission()).toMatchObject({ allowed: true, revocationEpoch: "2:0" });
  });

  it("does not initialize an epoch when real Main task admission refuses read-only permissions", async () => {
    mutateProfile((profile) => {
      profile.permissionMode = "readOnly";
      delete profile.contextPermissionRevision;
    });
    const { createWorkspacesApi } = await import("@electron/services/workspaces-api");
    const gatewayManager = {
      rpc: vi.fn(async () => ({
        runId: "context-run",
        sessionKey,
        sessionGeneration: generation,
        currentGeneration: generation,
        workspaceId: "workspace",
        active: true,
      })),
    };
    const api = createWorkspacesApi({ gatewayManager: gatewayManager as never });
    await expect(
      api.admitTaskEffect({
        requestId: "denied-context-admission",
        runId: "context-run",
        sessionKey,
        sessionGeneration: generation,
        workspaceDir: root,
        toolName: "context_update",
        contextWorkingView: true,
      }),
    ).rejects.toThrow("TASK_SCOPE_PERMISSION_REVOKED");
    expect(document().profiles[0]!.contextPermissionRevision).toBeUndefined();
  });

  it("does not initialize an unrelated workspace when a sibling has enabled the pilot", async () => {
    const saved = document();
    const sibling = { ...saved.profiles[0]!, id: "without-pilot", name: "Ordinary workspace" };
    delete sibling.contextPermissionRevision;
    saved.profiles.push(sibling);
    persist(saved);
    const { createWorkspacesApi } = await import("@electron/services/workspaces-api");
    await createWorkspacesApi().saveState({
      id: "workspace",
      sessionKey,
      state: { draftInput: "same policy" },
    });
    expect(
      document().profiles.find((profile) => profile.id === "without-pilot")!
        .contextPermissionRevision,
    ).toBeUndefined();
    expect(
      document().profiles.find((profile) => profile.id === "workspace")!.contextPermissionRevision,
    ).toBe(0);
  });

  it.each(["workspace-mode", "system-pause"] as const)(
    "refuses the old persisted view after %s is revoked and reauthorized",
    async (change) => {
      const f = await notesView();
      const original = f.store.readContextUpdateView(f.execution);
      expect(original.permission).toEqual(permission());
      const { createWorkspacesApi } = await import("@electron/services/workspaces-api");
      const api = createWorkspacesApi();
      if (change === "workspace-mode") {
        await api.update({ id: "workspace", permissionMode: "readOnly" });
        await expect(f.prepare()).rejects.toThrow("permission_denied");
        await api.update({ id: "workspace", permissionMode: "acceptEdits" });
      } else {
        await api.setSystemControl({ expectedRevision: 0, requestId: "pause", paused: true });
        await expect(f.prepare()).rejects.toThrow("permission_denied");
        await api.setSystemControl({ expectedRevision: 1, requestId: "resume", paused: false });
      }
      expect(permission().allowed).toBe(true);
      expect(() =>
        assertContextWorkingViewCurrent(f.prepared.binding, f.store, f.execution),
      ).toThrow("working_view_authority_changed");
      await expect(f.prepare()).rejects.toThrow("working_view_permission_changed");
      expect(f.store.readContextUpdateView(f.execution).permission).toEqual(original.permission);
    },
  );

  it("persists the first pilot epoch through successful Main admission and preserves it for the same writer", async () => {
    mutateProfile((profile) => {
      delete profile.contextPermissionRevision;
      delete profile.coordinatorBindings;
    });
    const tasks = new TaskSystemStore(resolveTaskDomain(root));
    try {
      const task = tasks.start(
        {
          contract: {
            objective: "Initialize the original permission owner",
            target: ".",
            constraints: [],
            acceptance: [
              {
                id: "receipt",
                description: "Original owner receipt",
                verification: { kind: "owner-receipt", owner: "fixture" },
              },
            ],
          },
        },
        sessionKey,
        generation,
        "start-context",
      );
      const { createTaskLedgerApi } = await import("@electron/services/task-ledger-api");
      const ledger = createTaskLedgerApi();
      await ledger.linkSession({
        workspaceId: "workspace",
        sessionKey,
        sessionGeneration: generation,
        nodeId: task.contract.taskNodeId,
      });
      const { createWorkspacesApi } = await import("@electron/services/workspaces-api");
      const api = createWorkspacesApi({
        taskLedgerApi: ledger,
        gatewayManager: {
          rpc: vi.fn(async (method: string, input: Record<string, string>) =>
            method === "sessions.describe"
              ? { session: { key: sessionKey, sessionId: generation } }
              : {
                  ...input,
                  currentGeneration: generation,
                  workspaceId: "workspace",
                  active: true,
                  quiescent: false,
                  inFlightEffects: 0,
                  inFlightProcesses: 0,
                },
          ),
        } as never,
        gitApi: {
          status: async () => ({
            success: true,
            status: { isRepository: false, workspaceRoot: root },
          }),
          worktrees: async () => ({ success: true, worktrees: [] }),
        } as never,
      });
      const request = {
        requestId: "pilot-first",
        runId: "pilot-run",
        sessionKey,
        sessionGeneration: generation,
        workspaceDir: root,
        toolName: "context_read",
        contextWorkingView: true as const,
      };
      expect(await api.admitTaskEffect(request)).toMatchObject({ status: "granted" });
      expect(document().profiles[0]!.contextPermissionRevision).toBe(0);
      const first = permission();
      expect(first.allowed).toBe(true);
      expect(await api.admitTaskEffect({ ...request, requestId: "pilot-second" })).toMatchObject({
        status: "granted",
      });
      expect(permission()).toEqual(first);
    } finally {
      tasks.close();
    }
  });

  it("keeps an old view revoked after Main archives and restores the same session generation", async () => {
    mutateProfile((profile) => {
      profile.coordinatorBindings![sessionKey]!.archiveRestorePolicy = "restore";
    });
    const f = await notesView();
    const { createWorkspacesApi } = await import("@electron/services/workspaces-api");
    const api = createWorkspacesApi({
      gatewayManager: {
        rpc: vi.fn(async () => ({ session: { key: sessionKey, sessionId: generation } })),
      } as never,
      gitApi: {
        status: vi.fn(async () => ({
          success: true,
          status: { workspaceRoot: root, isRepository: false },
        })) as never,
        worktrees: vi.fn(async () => ({ success: true, worktrees: [] })) as never,
      },
    });
    await api.coordinatorLifecycle({ type: "archive", workspaceId: "workspace", sessionKey });
    await expect(f.prepare()).rejects.toThrow("CONTEXT_WORKSPACE_BINDING_CHANGED");
    await api.coordinatorLifecycle({ type: "restore", workspaceId: "workspace", sessionKey });
    expect(permission().allowed).toBe(true);
    expect(document().profiles[0]!.coordinatorBindings![sessionKey]!.bindingRevision).toBe(3);
    await expect(f.prepare()).rejects.toThrow("working_view_permission_changed");
  });

  it("serializes runtime and another process on the same original owner lock", async () => {
    const moduleUrl = pathToFileURL(resolve("shared/task-system/context-authority.ts")).href;
    const script = `import { withWorkspaceContextAuthority } from ${JSON.stringify(moduleUrl)};
      await withWorkspaceContextAuthority(process.argv[1], async () => {
        process.stdout.write('locked');
        await new Promise(resolve => { process.stdin.once('data', resolve); process.stdin.resume(); });
      }); process.exit(0);`;
    const child = spawn(
      process.execPath,
      ["--import", "tsx", "--input-type=module", "--eval", script, owner.path],
      {
        cwd: resolve("openclaw_runtime"),
        windowsHide: true,
        stdio: ["pipe", "pipe", "pipe"],
      },
    );
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    const exited = new Promise<number | null>((resolveExit, reject) => {
      child.once("exit", resolveExit);
      child.once("error", reject);
    });
    const ready = new Promise<void>((resolveReady, reject) => {
      child.stdout.once("data", () => resolveReady());
      child.once("error", reject);
      child.once("exit", () =>
        reject(new Error("Context owner exited before lock receipt: " + stderr)),
      );
    });
    let entered = false;
    let waiting: Promise<void> | undefined;
    try {
      await ready;
      waiting = withWorkspaceContextAuthority(owner.path, async () => {
        entered = true;
        expect(permission().allowed).toBe(true);
      });
      await vi.waitFor(() =>
        expect(
          readdirSync(taskLedgerLockPath(`${canonicalPath(owner.path)}.context-authority`)).filter(
            (name) => name.endsWith(".json"),
          ),
        ).toHaveLength(2),
      );
      expect(entered).toBe(false);
      child.stdin.write("release\n");
      await waiting;
      expect(entered).toBe(true);
      expect(await exited).toBe(0);
    } finally {
      if (child.exitCode === null) child.stdin.end("release\n");
      await exited;
      await waiting?.catch(() => undefined);
    }
  }, 30_000);
});
