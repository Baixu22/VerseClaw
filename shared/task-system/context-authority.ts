import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { WorkspaceProfile } from "../types/workspace.js";
import { normalizeSystemControl } from "../types/system-control.js";
import { withTaskLedgerJournalLock } from "../task-ledger-journal-lock.js";
import { canonicalPath } from "./identity.js";

/** Shares the existing Workspace document with Main; it stores no permission cache. */
export function withWorkspaceContextAuthority<T>(
  path: string,
  execute: () => Promise<T>,
): Promise<T> {
  return withTaskLedgerJournalLock(`${canonicalPath(path)}.context-authority`, execute, {
    timeoutMs: 3000,
  });
}

export function workspaceContextPolicyKey(profiles: WorkspaceProfile[]): string {
  return JSON.stringify(
    profiles
      .map((profile) => ({
        id: profile.id,
        rootPath: profile.rootPath,
        permissionMode: profile.permissionMode,
        // Session generation/binding and membership are read for the exact consumer below.
        // Activity timestamps and sibling sessions cannot revoke this workspace's policy.
      }))
      .sort((left, right) => left.id.localeCompare(right.id)),
  );
}

export function readWorkspaceContextPermission(
  path: string,
  input: {
    workspaceId: string;
    workspaceDir: string;
    sessionKey: string;
    generation: string;
  },
) {
  const document = JSON.parse(readFileSync(path, "utf8")) as {
    profiles?: WorkspaceProfile[];
    systemControl?: unknown;
  };
  const matches = document.profiles?.filter((profile) => profile.id === input.workspaceId) ?? [];
  if (matches.length !== 1) throw new Error("CONTEXT_WORKSPACE_OWNER_MISSING");
  const profile = matches[0]!;
  const binding = profile.coordinatorBindings?.[input.sessionKey];
  const member =
    binding ||
    profile.activeSessionKey === input.sessionKey ||
    Object.hasOwn(profile.sessionStates ?? {}, input.sessionKey) ||
    Object.values(profile.agentBindings ?? {}).some(
      (agent) => agent.sessionKey === input.sessionKey,
    );
  if (
    !member ||
    canonicalPath(binding?.environment.canonicalRoot ?? profile.rootPath) !==
      canonicalPath(input.workspaceDir)
  )
    throw new Error("CONTEXT_WORKSPACE_SCOPE_CHANGED");
  if (
    binding &&
    (binding.state !== "active" ||
      binding.invalidationReason ||
      binding.sessionGeneration !== input.generation)
  )
    throw new Error("CONTEXT_WORKSPACE_BINDING_CHANGED");
  const control = normalizeSystemControl(document.systemControl);
  const revision = profile.contextPermissionRevision;
  if (!Number.isSafeInteger(revision) || revision === undefined || revision < 0)
    throw new Error("CONTEXT_PERMISSION_OWNER_NOT_INITIALIZED");
  const policyDigest = `sha256:${createHash("sha256")
    .update(
      JSON.stringify({
        workspaceId: profile.id,
        rootPath: profile.rootPath,
        permissionMode: profile.permissionMode,
        binding: binding && {
          workspaceId: binding.workspaceId,
          sessionKey: binding.sessionKey,
          state: binding.state,
          invalidationReason: binding.invalidationReason,
          generation: binding.sessionGeneration,
          revision: binding.bindingRevision,
          environment: binding.environment,
        },
        archived: profile.archivedSessionKeys?.includes(input.sessionKey) === true,
        controlRevision: control.revision,
        revision,
      }),
    )
    .digest("hex")}`;
  return {
    allowed:
      !control.paused &&
      !profile.archivedSessionKeys?.includes(input.sessionKey) &&
      ["acceptEdits", "fullAccess"].includes(profile.permissionMode),
    decisionRef: `workspace:${profile.id}:context:${revision}`,
    policyDigest,
    revocationEpoch: `${revision}:${control.revision}`,
  };
}
