/**
 * Bash exec runtime.
 * Spawns host/sandbox processes, manages session updates/backgrounding,
 * approval messaging constants, environment safety, and exit outcome shaping.
 */
import path from "node:path";
import { normalizeOptionalString } from "@openclaw/normalization-core/string-coerce";
import { normalizeStringEntries } from "@openclaw/normalization-core/string-normalization";
import { resolveStorePath } from "../config/sessions/paths.js";
import { loadSessionStore } from "../config/sessions/store-load.js";
import type { OpenClawConfig } from "../config/types.openclaw.js";
import { emitDiagnosticEvent } from "../infra/diagnostic-events.js";
import {
  type EventSessionRoutingPolicy,
  resolveEventSessionKeyForPolicy,
  scopedHeartbeatWakeOptionsForPolicy,
} from "../infra/event-session-routing.js";
import {
  DEFAULT_EXEC_APPROVAL_TIMEOUT_MS,
  resolveExecApprovalAllowedDecisions,
  type ExecHost,
  type ExecApprovalDecision,
  type ExecTarget,
} from "../infra/exec-approvals.js";
import { requestHeartbeat } from "../infra/heartbeat-wake.js";
import { isDangerousHostInheritedEnvVarName } from "../infra/host-env-security.js";
import { findPathKey, mergePathPrepend, removePathPrepend } from "../infra/path-prepend.js";
import { enqueueSystemEvent } from "../infra/system-events.js";
import { resolveAgentIdFromSessionKey } from "../routing/session-key.js";
import { isSubagentSessionKey } from "../sessions/session-key-utils.js";
import { acquireSessionAdmissionPermit } from "../sessions/session-admission-registry.js";
import type { ArchiveHandle } from "../../../shared/types/context-item.js";
import type { ProcessSession } from "./bash-process-registry.js";
import { createBashRawOutputCapture } from "./bash-raw-output-capture.js";
import {
  acquireWorkspaceResourceLease,
  normalizeWorkspaceLeaseKey,
  type ResourceLease,
} from "./resource-leases.js";
import {
  admitManagedProcess,
  ManagedProcessCapacityError,
  settleManagedProcessLease,
  type ManagedProcessLease,
} from "./verseshell/managed-process-capacity.js";
import { isExecApprovalFollowupSessionRebound } from "./bash-tools.exec-approval-followup-state.js";
import type { ExecToolDetails } from "./bash-tools.exec-types.js";
import type { BashSandboxConfig } from "./bash-tools.shared.js";
import type { AgentToolResult } from "./runtime/index.js";
import type { PermissionEffectOwnerCheckpointInput } from "../../../shared/permission-effect-contract.js";
import { assertExecPermissionEffect } from "./bash-tools.exec-permission.js";
export { applyPathPrepend, findPathKey, normalizePathPrepend } from "../infra/path-prepend.js";
export {
  normalizeExecAsk,
  normalizeExecHost,
  normalizeExecSecurity,
  normalizeExecTarget,
} from "../infra/exec-approvals.js";
import { logWarn } from "../logger.js";
import type { ManagedRun } from "../process/supervisor/index.js";
import {
  spawnDurableHelperProcess,
  type DurableHelperSpawnHandle,
} from "./goal-wake-helper-host.js";
import { getProcessSupervisor } from "../process/supervisor/index.js";
import type { RunExit, TerminationReason } from "../process/supervisor/types.js";
import {
  normalizeDeliveryContext,
  type DeliveryContext,
} from "../utils/delivery-context.shared.js";
import { resolveSafeTimeoutDelayMs } from "../utils/timer-delay.js";
import {
  addSession,
  appendOutput,
  createSessionSlug,
  markExited,
  tail,
} from "./bash-process-registry.js";
import { renderExecUpdateText } from "./bash-tools.exec-output.js";
import {
  buildDockerExecArgs,
  chunkString,
  clampWithDefault,
  readEnvInt,
} from "./bash-tools.shared.js";
import { buildCursorPositionResponse, stripDsrRequests } from "./pty-dsr.js";
import { maybeWrapCommandWithShellSnapshot } from "./shell-snapshot.js";
import { getShellConfig, sanitizeBinaryOutput } from "./shell-utils.js";
import { resolveVerseShellFoundationRollout } from "./verseshell-foundation-flags.js";
import { verseshellExec } from "./verseshell-runtime.js";
import { startGovernedVerseShellProcess } from "./verseshell/governed-process.js";
import {
  resolveVerseShellCommandPlan,
  type VerseShellCommandPlan,
} from "./verseshell/command-profiles.js";

export { execSchema } from "./bash-tools.schemas.js";

const SMKX = "\x1b[?1h";
const RMKX = "\x1b[?1l";

function resolveExecTimeoutMs(timeoutSec: number | null | undefined): number | undefined {
  if (typeof timeoutSec !== "number" || !Number.isFinite(timeoutSec) || timeoutSec <= 0) {
    return undefined;
  }
  return resolveSafeTimeoutDelayMs(timeoutSec * 1000);
}

/**
 * Detect cursor key mode from PTY output chunk.
 * Uses lastIndexOf to find the *last* toggle in the chunk.
 * Returns "application" if smkx is the last toggle, "normal" if rmkx is last,
 * or null if no toggle is found.
 */
export function detectCursorKeyMode(raw: string): "application" | "normal" | null {
  const lastSmkx = raw.lastIndexOf(SMKX);
  const lastRmkx = raw.lastIndexOf(RMKX);
  if (lastSmkx === -1 && lastRmkx === -1) {
    return null;
  }
  // Whichever appears later in the chunk wins.
  return lastSmkx > lastRmkx ? "application" : "normal";
}

/** Removes dangerous inherited host env vars before non-sandboxed execution. */
export function sanitizeHostBaseEnv(env: Record<string, string>): Record<string, string> {
  const sanitized: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    const upperKey = key.toUpperCase();
    if (upperKey === "PATH") {
      sanitized[key] = value;
      continue;
    }
    if (isDangerousHostInheritedEnvVarName(upperKey)) {
      continue;
    }
    sanitized[key] = value;
  }
  return sanitized;
}
/** Validates caller-provided host env, rejecting dangerous vars and PATH overrides. */
export function validateHostEnv(env: Record<string, string>): void {
  for (const key of Object.keys(env)) {
    const upperKey = key.toUpperCase();

    // 1. Block known dangerous variables (Fail Closed)
    if (isDangerousHostInheritedEnvVarName(upperKey)) {
      throw new Error(
        `Security Violation: Environment variable '${key}' is forbidden during host execution.`,
      );
    }

    // 2. Strictly block PATH modification on host
    // Allowing custom PATH on the gateway/node can lead to binary hijacking.
    if (upperKey === "PATH") {
      throw new Error(
        "Security Violation: Custom 'PATH' variable is forbidden during host execution.",
      );
    }
  }
}
/** Default retained aggregate output cap for exec sessions. */
export const DEFAULT_MAX_OUTPUT = clampWithDefault(
  readEnvInt("OPENCLAW_BASH_MAX_OUTPUT_CHARS", "PI_BASH_MAX_OUTPUT_CHARS"),
  200_000,
  1_000,
  200_000,
);
/** Default pending output cap for poll/update buffers. */
export const DEFAULT_PENDING_MAX_OUTPUT = clampWithDefault(
  readEnvInt("OPENCLAW_BASH_PENDING_MAX_OUTPUT_CHARS"),
  30_000,
  1_000,
  200_000,
);
/** Fallback PATH used when the process environment has no PATH. */
export const DEFAULT_PATH =
  process.env.PATH ?? "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";
/** Tail length used in background completion notifications. */
export const DEFAULT_NOTIFY_TAIL_CHARS = 400;
const DEFAULT_NOTIFY_SNIPPET_CHARS = 180;
/** Default time an approval can remain pending. */
export const DEFAULT_APPROVAL_TIMEOUT_MS = DEFAULT_EXEC_APPROVAL_TIMEOUT_MS;
/** Gateway request timeout for approval registration/wait calls. */
export const DEFAULT_APPROVAL_REQUEST_TIMEOUT_MS = DEFAULT_APPROVAL_TIMEOUT_MS + 10_000;
const DEFAULT_APPROVAL_RUNNING_NOTICE_MS = 10_000;
const APPROVAL_SLUG_LENGTH = 8;

/** Failure categories used to explain exec process exits. */
export type ExecProcessFailureKind =
  | "shell-command-not-found"
  | "shell-not-executable"
  | "overall-timeout"
  | "no-output-timeout"
  | "signal"
  | "aborted"
  | "runtime-error";

type ExecExitFailureKind = Exclude<ExecProcessFailureKind, "runtime-error">;

/** Normalized result of a spawned exec process. */
export type ExecProcessOutcome =
  | {
      status: "completed";
      exitCode: number;
      exitSignal: NodeJS.Signals | number | null;
      durationMs: number;
      aggregated: string;
      archiveHandle?: ArchiveHandle;
      timedOut: false;
    }
  | {
      status: "failed";
      exitCode: number | null;
      exitSignal: NodeJS.Signals | number | null;
      durationMs: number;
      aggregated: string;
      archiveHandle?: ArchiveHandle;
      timedOut: boolean;
      failureKind: ExecProcessFailureKind;
      reason: string;
    };

/** Live handle returned after an exec process has started. */
export type ExecProcessHandle = {
  session: ProcessSession;
  startedAt: number;
  pid?: number;
  promise: Promise<ExecProcessOutcome>;
  kill: () => void;
  /** Immediately suppress all future `onUpdate` calls for this handle. */
  disableUpdates: () => void;
};

function normalizeExecExitSignal(signal: NodeJS.Signals | number | null): string | undefined {
  if (signal === null) {
    return undefined;
  }
  return String(signal);
}

function emitExecProcessCompleted(params: {
  command: string;
  mode: "child" | "pty";
  outcome: ExecProcessOutcome;
  sessionKey?: string;
  target: "host" | "sandbox";
  selectedHost: ExecHost;
  executionHost: ExecHost;
  lifecycleOwner: "native" | "sandbox" | "node" | "verseshell" | "legacy-verseshell" | "durable-helper";
  cohortRoute?: "verseshell-single-plane";
  nativeFallback: boolean;
  recoveryState: "none" | "start-failed" | "exited" | "killed" | "lost" | "runtime-error";
}): void {
  const exitSignal = normalizeExecExitSignal(params.outcome.exitSignal);
  emitDiagnosticEvent({
    type: "exec.process.completed",
    target: params.target,
    selectedHost: params.selectedHost,
    executionHost: params.executionHost,
    lifecycleOwner: params.lifecycleOwner as
      | "native"
      | "sandbox"
      | "node"
      | "verseshell"
      | "legacy-verseshell",
    ...(params.cohortRoute ? { cohortRoute: params.cohortRoute } : {}),
    nativeFallback: params.nativeFallback,
    recoveryState: params.recoveryState,
    mode: params.mode,
    outcome: params.outcome.status,
    durationMs: params.outcome.durationMs,
    commandLength: params.command.length,
    ...(params.sessionKey?.trim() ? { sessionKey: params.sessionKey.trim() } : {}),
    ...(typeof params.outcome.exitCode === "number" ? { exitCode: params.outcome.exitCode } : {}),
    ...(exitSignal ? { exitSignal } : {}),
    ...(params.outcome.status === "failed"
      ? {
          timedOut: params.outcome.timedOut,
          failureKind: params.outcome.failureKind,
        }
      : {}),
  });
}

/** Renders a host label for user-facing exec policy messages. */
export function renderExecHostLabel(host: ExecHost) {
  if (host === "sandbox") return "sandbox";
  if (host === "gateway") return "gateway";
  if (host === "node") return "node";
  return "verseshell";
}

/** Renders an exec target label, preserving `auto`. */
export function renderExecTargetLabel(target: ExecTarget) {
  return target === "auto" ? "auto" : renderExecHostLabel(target);
}

/** Returns true when a per-call target override is allowed by configured policy. */
export function isRequestedExecTargetAllowed(params: {
  configuredTarget: ExecTarget;
  requestedTarget: ExecTarget;
  sandboxAvailable?: boolean;
}) {
  if (params.requestedTarget === params.configuredTarget) {
    return true;
  }
  if (params.configuredTarget === "auto") {
    if (
      params.sandboxAvailable &&
      (params.requestedTarget === "gateway" || params.requestedTarget === "node")
    ) {
      return false;
    }
    return true;
  }
  return false;
}

/** Resolves configured/requested/elevated exec target into an effective host. */
export function resolveExecTarget(params: {
  configuredTarget?: ExecTarget;
  requestedTarget?: ExecTarget | null;
  elevatedRequested: boolean;
  sandboxAvailable: boolean;
}) {
  const configuredTarget = params.configuredTarget ?? "auto";
  const requestedTarget = params.requestedTarget ?? null;
  if (
    requestedTarget &&
    !isRequestedExecTargetAllowed({
      configuredTarget,
      requestedTarget,
      sandboxAvailable: params.sandboxAvailable,
    })
  ) {
    const allowedConfig = Array.from(
      new Set(
        configuredTarget === "auto" &&
          params.sandboxAvailable &&
          (requestedTarget === "gateway" || requestedTarget === "node")
          ? [renderExecTargetLabel(requestedTarget)]
          : requestedTarget === "gateway" && !params.sandboxAvailable
            ? ["gateway", "auto"]
            : [renderExecTargetLabel(requestedTarget), "auto"],
      ),
    ).join(" or ");
    throw new Error(
      `exec host not allowed (requested ${renderExecTargetLabel(requestedTarget)}; ` +
        `configured host is ${renderExecTargetLabel(configuredTarget)}; ` +
        `set tools.exec.host=${allowedConfig} to allow this override).`,
    );
  }
  const selectedTarget = requestedTarget ?? configuredTarget;
  const resolvedTarget = params.elevatedRequested
    ? selectedTarget === "node"
      ? "node"
      : "gateway"
    : selectedTarget;
  const effectiveHost =
    resolvedTarget === "auto" ? (params.sandboxAvailable ? "sandbox" : "gateway") : resolvedTarget;
  return {
    configuredTarget,
    requestedTarget,
    selectedTarget: resolvedTarget,
    effectiveHost,
  };
}

/** Normalizes notification snippets to a compact single-line form. */
export function normalizeNotifyOutput(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

function compactNotifyOutput(value: string, maxChars = DEFAULT_NOTIFY_SNIPPET_CHARS) {
  const normalized = normalizeNotifyOutput(value);
  if (!normalized) {
    return "";
  }
  if (normalized.length <= maxChars) {
    return normalized;
  }
  const safe = Math.max(1, maxChars - 1);
  return `${normalized.slice(0, safe)}…`;
}

/** Merges shell-discovered PATH entries into an exec environment. */
export function applyShellPath(env: Record<string, string>, shellPath?: string | null) {
  if (!shellPath) {
    return;
  }
  const entries = normalizeStringEntries(shellPath.split(path.delimiter));
  if (entries.length === 0) {
    return;
  }
  const pathKey = findPathKey(env);
  const merged = mergePathPrepend(env[pathKey], entries);
  if (merged) {
    env[pathKey] = merged;
  }
}

/**
 * TF-0087 generation guard for background-exit notifications.
 *
 * A backgrounded exec is pinned at spawn time to the requester session
 * generation (`lifecycleExpectedSessionId`). If the session key has since been
 * reset/forked to a new generation, injecting the old generation's exit
 * notification into the new generation's system-event queue (and waking it)
 * leaks stale content across generations. This mirrors the exec-approval
 * followup rebind check (#59349): resolve the key's current sessionId from
 * the start-time session store template and drop on mismatch.
 *
 * Fail-open conventions (matching the chain-wide guard precedents in
 * session-lifecycle-state.ts and subagent-announce-delivery.ts):
 * - no real pin (absent, blank, or equal to the canonical-key fallback the
 *   spawn site substitutes when no generation is known) passes through;
 * - an unresolvable current generation passes through;
 * - store resolution failures pass through so a real exit notification is
 *   never silently swallowed by an unreadable store.
 */
function isStaleGenerationExitNotification(
  session: ProcessSession,
  sessionKey: string,
): boolean {
  const pinned = normalizeOptionalString(session.lifecycleExpectedSessionId);
  const canonicalKey = normalizeOptionalString(session.lifecycleCanonicalSessionKey);
  if (!pinned || pinned === canonicalKey) {
    return false;
  }
  try {
    const storePath = resolveStorePath(
      normalizeOptionalString(session.lifecycleSessionStoreTemplate),
      { agentId: resolveAgentIdFromSessionKey(sessionKey) },
    );
    const resolvedSessionId = normalizeOptionalString(
      loadSessionStore(storePath, { clone: false })?.[sessionKey]?.sessionId,
    );
    return isExecApprovalFollowupSessionRebound({
      expectedSessionId: pinned,
      resolvedSessionId,
    });
  } catch {
    return false;
  }
}

function maybeNotifyOnExit(session: ProcessSession, status: "completed" | "failed") {
  if (!session.backgrounded || !session.notifyOnExit || session.exitNotified) {
    return;
  }
  const sessionKey = session.sessionKey?.trim();
  if (!sessionKey) {
    return;
  }
  session.exitNotified = true;
  const exitLabel = session.exitSignal
    ? `signal ${session.exitSignal}`
    : `code ${session.exitCode ?? 0}`;
  const output = compactNotifyOutput(
    tail(session.tail || session.aggregated || "", DEFAULT_NOTIFY_TAIL_CHARS),
  );
  if (status === "failed" && session.exitReason === "manual-cancel" && !output) {
    return;
  }
  if (status === "completed" && !output && session.notifyOnExitEmptySuccess !== true) {
    return;
  }
  if (isStaleGenerationExitNotification(session, sessionKey)) {
    // exitNotified stays set above: the drop decision is final for this exit.
    logWarn(
      "exec exit notification dropped: session generation changed " +
        `(sessionKey=${sessionKey}, pinnedGeneration=${session.lifecycleExpectedSessionId})`,
    );
    return;
  }
  const summary = output
    ? `Exec ${status} (${session.id.slice(0, 8)}, ${exitLabel}) :: ${output}`
    : `Exec ${status} (${session.id.slice(0, 8)}, ${exitLabel})`;
  const eventRouting = session.eventRouting ?? {
    mainKey: session.mainKey,
    sessionScope: session.sessionScope,
  };
  enqueueSystemEvent(summary, {
    sessionKey: resolveEventSessionKeyForPolicy(sessionKey, eventRouting),
    deliveryContext: session.notifyDeliveryContext,
  });
  // Subagent sessions receive exec results via process poll and announce flow;
  // the heartbeat would fall back to the main session and cause spurious wakes.
  if (!isSubagentSessionKey(sessionKey)) {
    requestHeartbeat(
      scopedHeartbeatWakeOptionsForPolicy(
        sessionKey,
        {
          source: "exec-event",
          intent: "event",
          reason: "exec-event",
          coalesceMs: 0,
        },
        eventRouting,
      ),
    );
  }
}

/** Creates the short approval id shown in `/approve` prompts. */
export function createApprovalSlug(id: string) {
  return id.slice(0, APPROVAL_SLUG_LENGTH);
}

/** Builds the user-facing approval-pending message for foreground exec. */
export function buildApprovalPendingMessage(params: {
  warningText?: string;
  approvalSlug: string;
  approvalId: string;
  allowedDecisions?: readonly ExecApprovalDecision[];
  command: string;
  cwd: string | undefined;
  host: "gateway" | "node";
  nodeId?: string;
}) {
  let fence = "```";
  while (params.command.includes(fence)) {
    fence += "`";
  }
  const commandBlock = `${fence}sh\n${params.command}\n${fence}`;
  const lines: string[] = [];
  const allowedDecisions = params.allowedDecisions ?? resolveExecApprovalAllowedDecisions();
  const decisionText = allowedDecisions.join("|");
  const warningText = params.warningText?.trim();
  if (warningText) {
    lines.push(warningText, "");
  }
  lines.push(`Approval required (id ${params.approvalSlug}, full ${params.approvalId}).`);
  lines.push(`Host: ${params.host}`);
  if (params.nodeId) {
    lines.push(`Node: ${params.nodeId}`);
  }
  lines.push(`CWD: ${params.cwd ?? "(node default)"}`);
  lines.push("Command:");
  lines.push(commandBlock);
  lines.push("Mode: foreground (interactive approvals available).");
  lines.push(
    allowedDecisions.includes("allow-always")
      ? "Background mode requires pre-approved policy (allow-always or ask=off)."
      : "Background mode requires an effective policy that allows pre-approval (for example ask=off).",
  );
  lines.push(`Reply with: /approve ${params.approvalSlug} ${decisionText}`);
  if (!allowedDecisions.includes("allow-always")) {
    lines.push(
      "The effective approval policy requires approval every time, so Allow Always is unavailable.",
    );
  }
  lines.push("If the short code is ambiguous, use the full id in /approve.");
  return lines.join("\n");
}

/** Normalizes the delay before showing a running approval notice. */
export function resolveApprovalRunningNoticeMs(value?: number) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_APPROVAL_RUNNING_NOTICE_MS;
  }
  if (value <= 0) {
    return 0;
  }
  return Math.floor(value);
}

/** Emits an exec system event and wakes the routed session when appropriate. */
export function emitExecSystemEvent(
  text: string,
  opts: {
    sessionKey?: string;
    contextKey?: string;
    deliveryContext?: DeliveryContext;
    /** `session.mainKey` from the runtime config; pass-through of `undefined`
     *  falls back to the literal "main" default in `resolveEventSessionKey`. */
    mainKey?: string;
    /** `session.scope` from the runtime config; needed so global-scope
     *  agents route cron-run events to the "global" queue. */
    sessionScope?: "per-sender" | "global";
    eventRouting?: EventSessionRoutingPolicy;
  },
) {
  const sessionKey = opts.sessionKey?.trim();
  if (!sessionKey) {
    return;
  }
  const eventRouting = opts.eventRouting ?? {
    mainKey: opts.mainKey,
    sessionScope: opts.sessionScope,
  };
  enqueueSystemEvent(text, {
    sessionKey: resolveEventSessionKeyForPolicy(sessionKey, eventRouting),
    contextKey: opts.contextKey,
    deliveryContext: opts.deliveryContext,
  });
  // Subagent sessions receive exec results via process poll and announce flow;
  // the heartbeat would fall back to the main session and cause spurious wakes.
  if (!isSubagentSessionKey(sessionKey)) {
    requestHeartbeat(
      scopedHeartbeatWakeOptionsForPolicy(
        sessionKey,
        {
          source: "exec-event",
          intent: "event",
          reason: "exec-event",
          coalesceMs: 0,
        },
        eventRouting,
      ),
    );
  }
}

export { renderExecUpdateText } from "./bash-tools.exec-output.js";

function joinExecFailureOutput(aggregated: string, reason: string) {
  return aggregated ? `${aggregated}\n\n${reason}` : reason;
}

function classifyExecFailureKind(params: {
  exitReason: TerminationReason;
  exitCode: number;
  isShellFailure: boolean;
  exitSignal: NodeJS.Signals | number | null;
}): ExecExitFailureKind {
  if (params.isShellFailure) {
    return params.exitCode === 127 ? "shell-command-not-found" : "shell-not-executable";
  }
  if (params.exitReason === "overall-timeout") {
    return "overall-timeout";
  }
  if (params.exitReason === "no-output-timeout") {
    return "no-output-timeout";
  }
  if (params.exitSignal != null) {
    return "signal";
  }
  return "aborted";
}

/** Formats a user-facing reason for a failed exec process exit. */
export function formatExecFailureReason(params: {
  failureKind: ExecExitFailureKind;
  exitSignal: NodeJS.Signals | number | null;
  timeoutSec: number | null | undefined;
}): string {
  switch (params.failureKind) {
    case "shell-command-not-found":
      return "Command not found";
    case "shell-not-executable":
      return "Command not executable (permission denied)";
    case "overall-timeout":
      return typeof params.timeoutSec === "number" && params.timeoutSec > 0
        ? `Command timed out after ${params.timeoutSec} seconds. If this command is expected to take longer, re-run with a higher timeout (e.g., exec timeout=300). If it should keep running, start it with exec background=true or yieldMs so OpenClaw can register a pollable process session. Do not rely on shell backgrounding with a trailing &.`
        : "Command timed out. If this command is expected to take longer, re-run with a higher timeout (e.g., exec timeout=300). If it should keep running, start it with exec background=true or yieldMs so OpenClaw can register a pollable process session. Do not rely on shell backgrounding with a trailing &.";
    case "no-output-timeout":
      return "Command timed out waiting for output";
    case "signal":
      return `Command aborted by signal ${params.exitSignal}`;
    case "aborted":
      return "Command aborted before exit code was captured";
  }
  throw new Error("Unsupported exec failure kind");
}

/** Converts a supervisor exit record into a normalized exec process outcome. */
export function buildExecExitOutcome(params: {
  exit: RunExit;
  aggregated: string;
  durationMs: number;
  timeoutSec: number | null | undefined;
}): ExecProcessOutcome {
  const exitCode = params.exit.exitCode ?? 0;
  const isNormalExit = params.exit.reason === "exit";
  const isShellFailure = exitCode === 126 || exitCode === 127;
  const status: ExecProcessOutcome["status"] =
    isNormalExit && !isShellFailure ? "completed" : "failed";
  if (status === "completed") {
    const exitMsg = exitCode !== 0 ? `\n\n(Command exited with code ${exitCode})` : "";
    return {
      status: "completed",
      exitCode,
      exitSignal: params.exit.exitSignal,
      durationMs: params.durationMs,
      aggregated: params.aggregated + exitMsg,
      timedOut: false,
    };
  }
  const failureKind = classifyExecFailureKind({
    exitReason: params.exit.reason,
    exitCode,
    isShellFailure,
    exitSignal: params.exit.exitSignal,
  });
  const reason = formatExecFailureReason({
    failureKind,
    exitSignal: params.exit.exitSignal,
    timeoutSec: params.timeoutSec,
  });
  return {
    status: "failed",
    exitCode: params.exit.exitCode,
    exitSignal: params.exit.exitSignal,
    durationMs: params.durationMs,
    aggregated: params.aggregated,
    timedOut: params.exit.timedOut,
    failureKind,
    reason: joinExecFailureOutput(params.aggregated, reason),
  };
}

/** Converts spawn/runtime errors into a normalized failed exec outcome. */
export function buildExecRuntimeErrorOutcome(params: {
  error: unknown;
  aggregated: string;
  durationMs: number;
}): ExecProcessOutcome {
  return {
    status: "failed",
    exitCode: null,
    exitSignal: null,
    durationMs: params.durationMs,
    aggregated: params.aggregated,
    timedOut: false,
    failureKind: "runtime-error",
    reason: joinExecFailureOutput(params.aggregated, String(params.error)),
  };
}

/**
 * Apply PATH prepends inside the shell command.
 * This ensures our paths take precedence even if user RC files (e.g. ~/.zshenv)
 * prepend their own entries to PATH during shell startup.
 */
function wrapPosixCommandWithPathPrepend(
  command: string,
  env: Record<string, string>,
  pathPrepend?: string[],
): string {
  if (process.platform === "win32") {
    return command;
  }

  if (!pathPrepend || pathPrepend.length === 0) {
    return command;
  }

  // Strip prepended entries from the base env.PATH to avoid duplicate segments.
  // The wrapper will re-apply them after shell startup.
  const pathKey = findPathKey(env);
  const currentPath = env[pathKey];
  if (currentPath) {
    const newPath = removePathPrepend(currentPath, pathPrepend);
    if (newPath !== undefined) {
      env[pathKey] = newPath;
    }
  }

  // Pass the prepend string safely via a temporary environment variable.
  env.OPENCLAW_PREPEND_PATH = pathPrepend.join(path.delimiter);

  return `export PATH="\${OPENCLAW_PREPEND_PATH}\${PATH:+:$PATH}"; unset OPENCLAW_PREPEND_PATH; ${command}`;
}

/** Starts a host or sandbox exec process and registers it for polling/backgrounding. */
export async function runExecProcess(opts: {
  command: string;
  // Execute this instead of `command` (which is kept for display/session/logging).
  // Used to sanitize safeBins execution while preserving the original user input.
  execCommand?: string;
  /** OpenClaw's pre-approval, immutable VerseShell command plan. */
  executionPlan?: VerseShellCommandPlan;
  /** The execution host to use. "verseshell" routes through ae --serve. */
  execHost?: ExecHost;
  /** Set only after the OpenClaw exec policy allowed this exact command. */
  hostPolicyApproved?: boolean;
  /** Evidence prepared by the exec policy owner; the executor cannot mint it. */
  permissionEffect: PermissionEffectOwnerCheckpointInput;
  config?: OpenClawConfig;
  workdir: string;
  env: Record<string, string>;
  pathPrepend?: string[];
  sandbox?: BashSandboxConfig;
  containerWorkdir?: string | null;
  usePty: boolean;
  warnings: string[];
  maxOutput: number;
  pendingMaxOutput: number;
  notifyOnExit: boolean;
  notifyOnExitEmptySuccess?: boolean;
  scopeKey?: string;
  sessionKey?: string;
  /** Host/runtime parent trace for the complete exec lifecycle. */
  traceId?: string;
  /** Lifecycle identity additions. scopeKey is NOT identity. */
  agentId?: string;
  expectedSessionId?: string;
  /** Exact agent run owning this process lifecycle. */
  runId?: string;
  /** `session.store` template from the runtime config; snapshotted onto the
   *  ProcessSession alongside `mainKey` so the exit-time generation guard can
   *  resolve the key's current sessionId without an ambient config load. */
  sessionStore?: string;
  /** `session.mainKey` from the runtime config; snapshotted onto the
   *  ProcessSession so background-exit notifications can remap cron-run
   *  keys without an ambient config load. Long-running background exits use
   *  this start-time value even if config changes while the process runs. */
  mainKey?: string;
  /** `session.scope` from the runtime config; snapshotted alongside
   *  `mainKey` so the cron-run remap can route global-scope agents to
   *  the "global" queue instead of agent-main. */
  sessionScope?: "per-sender" | "global";
  /** Start-time routing policy for detached exec system events. */
  eventRouting?: EventSessionRoutingPolicy;
  notifyDeliveryContext?: DeliveryContext;
  timeoutSec: number | null;
  onUpdate?: (partialResult: AgentToolResult<ExecToolDetails>) => void;
  signal?: AbortSignal;
  /** Phase 4 durable-helper gate. Only `wait="goal"` callers pass this. */
  durableHelper?: {
    runId: string;
    nonce: string;
    ownerEpoch: string;
    rootDir: string;
    commandDigest: string;
  };
}): Promise<ExecProcessHandle> {
  const startedAt = Date.now();
  const sessionId = createSessionSlug();
  const execCommand = opts.execCommand ?? opts.command;
  const diagnosticTarget = opts.sandbox ? "sandbox" : "host";
  const selectedHost = opts.execHost ?? (opts.sandbox ? "sandbox" : "gateway");
  assertExecPermissionEffect(opts.permissionEffect);
  let compatibilityNativeFallbackUsed = false;
  const supervisor = getProcessSupervisor();
  const shellRuntimeEnv: Record<string, string> = {
    ...opts.env,
    OPENCLAW_SHELL: "exec",
  };

  const lifecycleCanonicalSessionKey = opts.sessionKey?.trim() || sessionId;
  const lifecycleExpectedSessionId = opts.expectedSessionId ?? lifecycleCanonicalSessionKey;
  const session: ProcessSession = {
    id: sessionId,
    command: opts.command,
    scopeKey: opts.scopeKey,
    sessionKey: opts.sessionKey,
    lifecycleOwner: opts.sandbox ? "sandbox" : "native",
    lifecycleAgentId: opts.agentId,
    lifecycleCanonicalSessionKey,
    lifecycleExpectedSessionId,
    lifecycleSessionStoreTemplate: opts.sessionStore,
    mainKey: opts.mainKey,
    sessionScope: opts.sessionScope,
    eventRouting: opts.eventRouting,
    notifyDeliveryContext: normalizeDeliveryContext(opts.notifyDeliveryContext),
    notifyOnExit: opts.notifyOnExit,
    notifyOnExitEmptySuccess: opts.notifyOnExitEmptySuccess === true,
    exitNotified: false,
    child: undefined,
    stdin: undefined,
    pid: undefined,
    startedAt,
    cwd: opts.workdir,
    maxOutputChars: opts.maxOutput,
    pendingMaxOutputChars: opts.pendingMaxOutput,
    totalOutputChars: 0,
    pendingStdout: [],
    pendingStderr: [],
    pendingStdoutChars: 0,
    pendingStderrChars: 0,
    aggregated: "",
    tail: "",
    exited: false,
    exitCode: undefined as number | null | undefined,
    exitSignal: undefined as NodeJS.Signals | number | null | undefined,
    truncated: false,
    backgrounded: false,
    cursorKeyMode: opts.usePty ? "unknown" : "normal",
  };
  const rawOutput = createBashRawOutputCapture({
    sessionId: lifecycleExpectedSessionId,
    itemKey: sessionId,
  });
  session.captureRawOutput = rawOutput.append;
  session.finalizeRawOutput = rawOutput.finalize;
  session.disposeRawOutput = rawOutput.dispose;
  addSession(session);

  // Tracks whether the exec run's promise has settled (process exited or
  // spawn failed).  Once settled the agent-loop no longer expects
  // tool_execution_update events, so emitUpdate must become a no-op to
  // prevent calling into a disposed agent run (the "Agent listener invoked
  // outside active run" crash — see #62520).
  let updatesDisabled = false;

  const emitUpdate = () => {
    if (!opts.onUpdate) {
      return;
    }
    if (session.backgrounded || session.exited || updatesDisabled) {
      return;
    }
    const tailText = session.tail || session.aggregated;
    // Note: opts.onUpdate() is provided by agent runtime's agent-loop and
    // internally pushes Promise.resolve(emit(event)) into an updateEvents
    // array.  Because emit → processEvents is async, any failure (e.g.
    // activeRun cleared) produces a *rejected Promise*, not a synchronous
    // throw — so a try-catch here would be ineffective.  Instead we rely
    // on the `updatesDisabled` flag being set proactively: by the promise
    // chain on process exit (Layer 1) and by `disableUpdates()` on abort
    // signal (Layer 2) — both of which prevent this call from ever being
    // reached after the agent run has ended.
    opts.onUpdate({
      content: [
        { type: "text", text: renderExecUpdateText({ tailText, warnings: opts.warnings }) },
      ],
      details: {
        status: "running",
        sessionId,
        pid: session.pid ?? undefined,
        startedAt,
        cwd: session.cwd,
        tail: session.tail,
      },
    });
  };

  const handleStdout = (data: string) => {
    const raw = data;
    // Detect smkx/rmkx BEFORE sanitizeBinaryOutput strips ESC sequences.
    // Note: PTY chunking is arbitrary, but smkx/rmkx sequences are typically short (4-5 bytes)
    // and sent atomically by terminals. Split across chunks is rare in practice.
    const mode = detectCursorKeyMode(raw);
    if (mode) {
      session.cursorKeyMode = mode;
    }
    const str = sanitizeBinaryOutput(raw);
    for (const chunk of chunkString(str)) {
      appendOutput(session, "stdout", chunk);
      emitUpdate();
    }
  };

  const handleStderr = (data: string) => {
    const str = sanitizeBinaryOutput(data);
    for (const chunk of chunkString(str)) {
      appendOutput(session, "stderr", chunk);
      emitUpdate();
    }
  };

  const timeoutMs = resolveExecTimeoutMs(opts.timeoutSec);
  let sandboxFinalizeToken: unknown;

  // ── VerseShell Branch ──────────────────────────────────────────────────
  // When the configured exec host is "verseshell", execute the command via
  // the ae --serve JSON-RPC bridge instead of spawning a native shell.
  // Governed lifecycle mode fails closed; only the separately gated legacy
  // compatibility route may opt into native fallback.
  if (opts.execHost === "verseshell") {
    // The legacy bridge is not a governed ACI route: it historically starts
    // `ae --serve --policy permissive --cap all`. Keep it explicitly opt-in
    // while the typed process manager is default-off. Failure on the selected
    // VerseShell host is fail-closed unless a separate compatibility flag opts in.
    const rollout = resolveVerseShellFoundationRollout({ config: opts.config });
    const resolvedExecutionPlan =
      opts.executionPlan ??
      resolveVerseShellCommandPlan({
        command: execCommand,
        cwd: opts.workdir,
        env: shellRuntimeEnv,
        platform: process.platform,
        allowExplicitShell: true,
      });
    const failClosedVerseShell = (error: unknown): ExecProcessHandle => {
      const message = String(error);
      for (const chunk of chunkString(message)) {
        appendOutput(session, "stderr", chunk);
      }
      markExited(session, null, null, "failed");
      maybeNotifyOnExit(session, "failed");
      const outcome = buildExecRuntimeErrorOutcome({
        error,
        aggregated: session.aggregated.trim(),
        durationMs: Date.now() - startedAt,
      });
      emitExecProcessCompleted({
        command: opts.command,
        mode: "child",
        outcome,
        sessionKey: opts.sessionKey,
        target: "host",
        selectedHost,
        executionHost: "verseshell",
        lifecycleOwner: rollout.enabled.governedExec ? "verseshell" : "legacy-verseshell",
        ...(rollout.enabled.governedExec ? { cohortRoute: "verseshell-single-plane" as const } : {}),
        nativeFallback: false,
        recoveryState: "start-failed",
      });
      return {
        session,
        startedAt,
        pid: undefined,
        promise: Promise.resolve(outcome),
        kill: () => {},
        disableUpdates: () => {},
      };
    };
    const completeVerseShell = (vsResult: {
      stdout: string;
      stderr: string;
      success: boolean;
      exitCode: number;
      timedOut?: boolean;
    }): ExecProcessHandle => {
      const aggregated = [vsResult.stdout, vsResult.stderr].filter(Boolean).join("\n");
      for (const chunk of chunkString(vsResult.stdout)) appendOutput(session, "stdout", chunk);
      for (const chunk of chunkString(vsResult.stderr)) appendOutput(session, "stderr", chunk);

      const durationMs = Date.now() - startedAt;
      const exitSignal: NodeJS.Signals | number | null = null;
      const status: "completed" | "failed" =
        vsResult.success && vsResult.exitCode === 0 ? "completed" : "failed";
      markExited(session, vsResult.exitCode, exitSignal, status, "exit");
      maybeNotifyOnExit(session, status);
      const outcome: ExecProcessOutcome =
        status === "completed"
          ? {
              status,
              exitCode: vsResult.exitCode,
              exitSignal,
              durationMs,
              aggregated: aggregated.trim(),
              timedOut: false,
            }
          : {
              status,
              exitCode: vsResult.exitCode,
              exitSignal,
              durationMs,
              aggregated: aggregated.trim(),
              timedOut: vsResult.timedOut === true,
              failureKind: vsResult.timedOut ? "overall-timeout" : "aborted",
              reason: vsResult.timedOut
                ? "VerseShell command timed out"
                : `Command exited with code ${vsResult.exitCode}`,
            };
      emitExecProcessCompleted({
        command: opts.command,
        mode: "child",
        outcome,
        sessionKey: opts.sessionKey,
        target: "host",
        selectedHost,
        executionHost: "verseshell",
        lifecycleOwner: "legacy-verseshell",
        nativeFallback: false,
        recoveryState: "exited",
      });
      return {
        session,
        startedAt,
        pid: undefined,
        promise: Promise.resolve(outcome),
        kill: () => {},
        disableUpdates: () => {},
      };
    };
    if (rollout.enabled.governedExec) {
      const required = ["verifiedRuntime", "typedAci", "facade"] as const;
      const missing = required.filter((flag) => !rollout.enabled[flag]);
      if (missing.length > 0) {
        return failClosedVerseShell(
          Object.assign(
            new Error(`VerseShell governed execution requires enabled flags: ${missing.join(", ")}`),
            { code: "E_VERSESHELL_GOVERNED_FLAGS" },
          ),
        );
      }
      let releaseVerseShellPermit = (): void => {};
      try {
        releaseVerseShellPermit = acquireSessionAdmissionPermit(
          {
            agentId: opts.agentId,
            canonicalSessionKey: lifecycleCanonicalSessionKey,
            expectedSessionId: lifecycleExpectedSessionId,
          },
          "verseshell-spawn",
        );
        const lifecycle = await startGovernedVerseShellProcess({
          command: execCommand,
          executionPlan: resolvedExecutionPlan,
          cwd: opts.workdir,
          processEnv: shellRuntimeEnv,
          timeoutMs,
          maxOutputBytes: Math.min(64 * 1024 * 1024, Math.max(1, opts.maxOutput * 4)),
          usePty: opts.usePty,
          agentId: opts.scopeKey?.trim() || "openclaw",
          sessionId: opts.sessionKey?.trim() || sessionId,
          ...(opts.runId?.trim()
            ? { identity: {
                sessionKey: lifecycleCanonicalSessionKey,
                sessionGeneration: lifecycleExpectedSessionId,
                runId: opts.runId.trim(),
              } }
            : {}),
          traceId: opts.traceId,
          hostPolicyApproved: opts.hostPolicyApproved === true,
          onStdout: handleStdout,
          onStderr: handleStderr,
        });
        releaseVerseShellPermit();
        session.stdin = lifecycle.stdin;
        session.pid = lifecycle.pid;
        session.lifecycleOwner = "verseshell";
        session.lifecycleExitPromise = lifecycle.wait().then(
          () => undefined,
          () => undefined,
        );
        const cancelLifecycle = (reason: TerminationReason) => {
          void lifecycle.kill(reason).catch((error) => {
            handleStderr(`VerseShell lifecycle cancel failed: ${String(error)}\n`);
          });
        };
        session.lifecycleCancel = cancelLifecycle;

        const promise = lifecycle
          .wait()
          .then((exit): ExecProcessOutcome => {
            updatesDisabled = true;
            for (const artifact of exit.artifacts) {
              handleStderr(`[VerseShell process artifact: ${artifact}]\n`);
            }
            const durationMs = Date.now() - startedAt;
            const completed = exit.state === "exited" && exit.exitCode === 0 && !exit.timedOut;
            const exitReason: TerminationReason = exit.timedOut
              ? "overall-timeout"
              : exit.terminationReason === "manual-cancel" || exit.terminationReason === "agent_abort"
                ? "manual-cancel"
                : exit.state === "lost"
                  ? "signal"
                  : "exit";
            const outcome: ExecProcessOutcome = completed
              ? {
                  status: "completed",
                  exitCode: 0,
                  exitSignal: null,
                  durationMs,
                  aggregated: session.aggregated.trim(),
                  timedOut: false,
                }
              : {
                  status: "failed",
                  exitCode: exit.exitCode,
                  exitSignal: null,
                  durationMs,
                  aggregated: session.aggregated.trim(),
                  timedOut: exit.timedOut,
                  failureKind: exit.timedOut
                    ? "overall-timeout"
                    : exit.state === "lost"
                      ? "runtime-error"
                      : exit.state === "killed"
                        ? "signal"
                        : "aborted",
                  reason: exit.timedOut
                    ? "VerseShell command timed out"
                    : exit.state === "lost"
                      ? `VerseShell process ownership was lost (${exit.terminationReason ?? "runtime restart"})`
                      : exit.state === "killed"
                        ? `VerseShell process tree was killed (${exit.terminationReason ?? "cancel"})`
                        : `Command exited with code ${exit.exitCode ?? 1}`,
                };
            markExited(
              session,
              exit.exitCode,
              null,
              exit.state === "killed" ? "killed" : outcome.status,
              exitReason,
            );
            maybeNotifyOnExit(session, outcome.status);
            emitExecProcessCompleted({
              command: opts.command,
              mode: lifecycle.mode === "pty" ? "pty" : "child",
              outcome,
              sessionKey: opts.sessionKey,
              target: "host",
              selectedHost,
              executionHost: "verseshell",
              lifecycleOwner: "verseshell",
              cohortRoute: "verseshell-single-plane",
              nativeFallback: false,
              recoveryState: exit.state,
            });
            return outcome;
          })
          .catch((error: unknown): ExecProcessOutcome => {
            updatesDisabled = true;
            markExited(session, null, null, "failed", "signal");
            maybeNotifyOnExit(session, "failed");
            const outcome = buildExecRuntimeErrorOutcome({
              error,
              aggregated: session.aggregated.trim(),
              durationMs: Date.now() - startedAt,
            });
            emitExecProcessCompleted({
              command: opts.command,
              mode: lifecycle.mode === "pty" ? "pty" : "child",
              outcome,
              sessionKey: opts.sessionKey,
              target: "host",
              selectedHost,
              executionHost: "verseshell",
              lifecycleOwner: "verseshell",
              cohortRoute: "verseshell-single-plane",
              nativeFallback: false,
              recoveryState: "runtime-error",
            });
            return outcome;
          });
        return {
          session,
          startedAt,
          pid: lifecycle.pid,
          promise,
          kill: () => cancelLifecycle("manual-cancel"),
          disableUpdates: () => {
            updatesDisabled = true;
          },
        };
      } catch (error) {
        releaseVerseShellPermit();
        return failClosedVerseShell(error);
      }
    }
    if (!rollout.enabled.legacyEval) {
      const error = Object.assign(
        new Error("VerseShell governed ACI and legacy eval are disabled"),
        { code: "E_VERSESHELL_DISABLED" },
      );
      return failClosedVerseShell(error);
    }
    const releaseLegacyVerseShellPermit = acquireSessionAdmissionPermit(
      {
        agentId: opts.agentId,
        canonicalSessionKey: opts.sessionKey?.trim() || sessionId,
        expectedSessionId: opts.expectedSessionId ?? (opts.sessionKey?.trim() || sessionId),
      },
      "verseshell-spawn",
    );
    try {
      const vsResult = await verseshellExec(execCommand, {
        timeoutMs,
        cwd: opts.workdir,
      });
      releaseLegacyVerseShellPermit();
      return completeVerseShell(vsResult);
    } catch (err) {
      releaseLegacyVerseShellPermit();
      if (!rollout.enabled.compatibilityNativeFallback) {
        return failClosedVerseShell(err);
      }
      logWarn(
        `exec: VerseShell legacy exec failed (${String(err)}); explicit compatibility fallback is enabled for "${opts.command.slice(0, 80)}".`,
      );
      compatibilityNativeFallbackUsed = true;
      // The compatibility fallback is explicitly default-off.
    }
  }

  const spawnSpec:
    | {
        mode: "child";
        argv: string[];
        env: NodeJS.ProcessEnv;
        stdinMode: "pipe-open" | "pipe-closed";
      }
    | {
        mode: "pty";
        ptyCommand: string;
        childFallbackArgv: string[];
        env: NodeJS.ProcessEnv;
        stdinMode: "pipe-open";
      } = await (async () => {
    if (opts.sandbox) {
      const backendExecSpec = await opts.sandbox.buildExecSpec?.({
        command: execCommand,
        workdir: opts.containerWorkdir ?? opts.sandbox.containerWorkdir,
        env: shellRuntimeEnv,
        usePty: opts.usePty,
      });
      sandboxFinalizeToken = backendExecSpec?.finalizeToken;
      return {
        mode: "child" as const,
        argv: backendExecSpec?.argv ?? [
          "docker",
          ...buildDockerExecArgs({
            containerName: opts.sandbox.containerName,
            command: execCommand,
            workdir: opts.containerWorkdir ?? opts.sandbox.containerWorkdir,
            env: shellRuntimeEnv,
            tty: opts.usePty,
          }),
        ],
        env: backendExecSpec?.env ?? process.env,
        stdinMode:
          backendExecSpec?.stdinMode ??
          (opts.usePty ? ("pipe-open" as const) : ("pipe-closed" as const)),
      };
    }
    const { shell, args: shellArgs } = getShellConfig();

    // Wrap the command to enforce PATH prepend precedence over shell RC overrides.
    const commandWithPathPrepend = wrapPosixCommandWithPathPrepend(
      execCommand,
      shellRuntimeEnv,
      opts.pathPrepend,
    );
    const commandWithShellSnapshot = await maybeWrapCommandWithShellSnapshot({
      command: commandWithPathPrepend,
      shell,
      shellArgs,
      cwd: opts.workdir,
      env: shellRuntimeEnv,
    });

    const childArgv = [shell, ...shellArgs, commandWithShellSnapshot];
    if (opts.usePty) {
      return {
        mode: "pty" as const,
        ptyCommand: commandWithShellSnapshot,
        childFallbackArgv: childArgv,
        env: shellRuntimeEnv,
        stdinMode: "pipe-open" as const,
      };
    }
    return {
      mode: "child" as const,
      argv: childArgv,
      env: shellRuntimeEnv,
      stdinMode: "pipe-closed" as const,
    };
  })();

  let managedRun: ManagedRun | null = null;
  let usingPty = spawnSpec.mode === "pty";
  const cursorResponse = buildCursorPositionResponse();

  const onSupervisorStdout = (chunk: string) => {
    if (usingPty) {
      const { cleaned, requests } = stripDsrRequests(chunk);
      if (requests > 0 && managedRun?.stdin) {
        for (let i = 0; i < requests; i += 1) {
          managedRun.stdin.write(cursorResponse);
        }
      }
      handleStdout(cleaned);
      return;
    }
    handleStdout(chunk);
  };

  if (opts.durableHelper) {
    let durableHandle: DurableHelperSpawnHandle;
    try {
      durableHandle = await spawnDurableHelperProcess({
        runId: opts.durableHelper.runId,
        rootDir: opts.durableHelper.rootDir,
        nonce: opts.durableHelper.nonce,
        ownerEpoch: opts.durableHelper.ownerEpoch,
        commandDigest: opts.durableHelper.commandDigest,
        argv: spawnSpec.mode === "child" ? spawnSpec.argv : spawnSpec.childFallbackArgv,
        env: spawnSpec.env,
        cwd: opts.workdir,
        timeoutMs,
      });
    } catch (error) {
      markExited(session, null, null, "failed");
      const runtimeOutcome = buildExecRuntimeErrorOutcome({
        error,
        aggregated: session.aggregated.trim(),
        durationMs: Date.now() - startedAt,
      });
      return {
        session,
        startedAt,
        promise: Promise.resolve(runtimeOutcome),
        kill: () => {},
        disableUpdates: () => {
          updatesDisabled = true;
        },
      };
    }
    session.pid = durableHandle.helperPid || undefined;
    session.lifecycleOwner = "durable-helper";
    session.lifecycleCancel = (reason) => {
      void durableHandle.cancel(reason ?? "manual-cancel").catch(() => undefined);
    };
    session.lifecycleExitPromise = durableHandle.exit.then(
      () => undefined,
      () => undefined,
    );

    let lastDurableTail = "";
    const stopTail = durableHandle.onTail((nextTail) => {
      if (nextTail === lastDurableTail) return;
      const delta = nextTail.startsWith(lastDurableTail)
        ? nextTail.slice(lastDurableTail.length)
        : nextTail;
      lastDurableTail = nextTail;
      for (const chunk of chunkString(delta)) {
        appendOutput(session, "stdout", chunk);
        emitUpdate();
      }
    });
    const stopStarted = durableHandle.onStarted((started) => {
      if (started.childPid > 0) session.pid = started.childPid;
    });

    const promise = durableHandle.exit.then((exit) => {
      updatesDisabled = true;
      stopTail();
      stopStarted();
      durableHandle.dispose();
      const durationMs = Date.now() - startedAt;
      if (!exit) {
        const lostOutcome = buildExecRuntimeErrorOutcome({
          error: "durable helper exited without exit.json; command will not be replayed",
          aggregated: session.aggregated.trim(),
          durationMs,
        });
        markExited(session, null, null, "failed");
        maybeNotifyOnExit(session, "failed");
        emitExecProcessCompleted({
          command: opts.command,
          mode: "child",
          outcome: lostOutcome,
          sessionKey: opts.sessionKey,
          target: "host",
          selectedHost,
          executionHost: "gateway",
          lifecycleOwner: "durable-helper",
          nativeFallback: false,
          recoveryState: "lost",
        });
        return lostOutcome;
      }
      const completed = !exit.timedOut && exit.exitCode !== null && exit.signal === null;
      const exitCode = exit.exitCode ?? 0;
      const exitMsg = completed && exitCode !== 0
        ? `\n\n(Command exited with code ${exitCode})`
        : "";
      const outcome: ExecProcessOutcome = completed
        ? {
            status: "completed",
            exitCode,
            exitSignal: exit.signal as NodeJS.Signals | null,
            durationMs,
            aggregated: `${session.aggregated}${exitMsg}`.trim(),
            timedOut: false,
          }
        : {
            status: "failed",
            exitCode: exit.exitCode,
            exitSignal: exit.signal as NodeJS.Signals | null,
            durationMs,
            aggregated: session.aggregated.trim(),
            timedOut: exit.timedOut,
            failureKind: exit.timedOut
              ? "overall-timeout"
              : exit.signal !== null
                ? "signal"
                : "runtime-error",
            reason: exit.timedOut
              ? formatExecFailureReason({
                  failureKind: "overall-timeout",
                  exitSignal: null,
                  timeoutSec: opts.timeoutSec,
                })
              : exit.signal !== null
                ? formatExecFailureReason({
                    failureKind: "signal",
                    exitSignal: exit.signal as NodeJS.Signals | null,
                    timeoutSec: opts.timeoutSec,
                  })
                : "Durable helper exited without a recoverable exit code",
          };
      markExited(
        session,
        exit.exitCode,
        exit.signal as NodeJS.Signals | null,
        completed ? "completed" : exit.signal !== null ? "killed" : "failed",
        exit.timedOut
          ? "overall-timeout"
          : exit.signal !== null
            ? "signal"
            : "exit",
      );
      maybeNotifyOnExit(session, completed ? "completed" : "failed");
      emitExecProcessCompleted({
        command: opts.command,
        mode: "child",
        outcome,
        sessionKey: opts.sessionKey,
        target: "host",
        selectedHost,
        executionHost: "gateway",
        lifecycleOwner: "durable-helper",
        nativeFallback: false,
        recoveryState: "exited",
      });
      return outcome;
    });

    return {
      session,
      startedAt,
      pid: session.pid,
      promise,
      kill: () => {
        session.lifecycleCancel?.("manual-cancel");
      },
      disableUpdates: () => {
        updatesDisabled = true;
      },
    };
  }

  let workspaceExecLease: ResourceLease | undefined;
  let capacityLease: ManagedProcessLease | undefined;
  let releaseNativeSpawnPermit: (() => void) | undefined;
  let processTreeTermination: RunExit["termination"] | undefined;
  const releaseNativeResources = () => {
    const cap = capacityLease;
    capacityLease = undefined;
    if (cap) {
      if (!processTreeTermination || processTreeTermination === "verified") {
        settleManagedProcessLease(cap);
      } else {
        try {
          cap.markUnknown(`process-tree-${processTreeTermination}`);
        } catch (error) {
          logWarn(`exec: unable to mark managed process reservation unknown (${String(error)})`);
        }
      }
    }
    const wsLease = workspaceExecLease;
    workspaceExecLease = undefined;
    wsLease?.release();
  };
  try {
    workspaceExecLease = await acquireWorkspaceResourceLease(
      "workspaceExec",
      normalizeWorkspaceLeaseKey(opts.workdir),
      {
        signal: opts.signal,
        ...(timeoutMs !== undefined ? { timeoutMs: Math.min(30_000, timeoutMs) } : {}),
      },
    );
    const capacityIdentity =
      opts.sessionKey?.trim() && opts.runId?.trim() && lifecycleExpectedSessionId.trim()
        ? {
            sessionKey: opts.sessionKey.trim(),
            sessionGeneration: lifecycleExpectedSessionId.trim(),
            runId: opts.runId.trim(),
          }
        : undefined;
    const admission = admitManagedProcess({
      owner: opts.sandbox ? "exec-sandbox" : "exec-host",
      ...(capacityIdentity ? { identity: capacityIdentity } : {}),
    });
    if (!admission.ok) {
      throw new ManagedProcessCapacityError(admission.live, admission.limit);
    }
    capacityLease = admission.lease;
    capacityLease.markDispatched();
    releaseNativeSpawnPermit = acquireSessionAdmissionPermit(
      {
        agentId: opts.agentId,
        canonicalSessionKey: lifecycleCanonicalSessionKey,
        expectedSessionId: lifecycleExpectedSessionId,
      },
      "exec-spawn",
    );
  } catch (admissionErr) {
    releaseNativeSpawnPermit?.();
    releaseNativeSpawnPermit = undefined;
    releaseNativeResources();
    rawOutput.dispose();
    markExited(session, null, null, "failed");
    maybeNotifyOnExit(session, "failed");
    emitExecProcessCompleted({
      command: opts.command,
      mode: spawnSpec.mode,
      outcome: buildExecRuntimeErrorOutcome({
        error: admissionErr,
        aggregated: session.aggregated.trim(),
        durationMs: Date.now() - startedAt,
      }),
      sessionKey: opts.sessionKey,
      target: diagnosticTarget,
      selectedHost,
      executionHost: opts.sandbox ? "sandbox" : "gateway",
      lifecycleOwner: opts.sandbox ? "sandbox" : "native",
      nativeFallback: compatibilityNativeFallbackUsed,
      recoveryState: "runtime-error",
    });
    throw admissionErr;
  }

  try {
    const spawnBase = {
      runId: sessionId,
      sessionId: opts.sessionKey?.trim() || sessionId,
      backendId: opts.sandbox ? "exec-sandbox" : "exec-host",
      scopeKey: opts.scopeKey,
      lifecycleAgentId: opts.agentId,
      lifecycleCanonicalSessionKey: lifecycleCanonicalSessionKey,
      lifecycleExpectedSessionId: lifecycleExpectedSessionId,
      cwd: opts.workdir,
      env: spawnSpec.env,
      timeoutMs,
      captureOutput: false,
      onStdout: onSupervisorStdout,
      onStderr: handleStderr,
    };
    try {
      managedRun =
        spawnSpec.mode === "pty"
          ? await supervisor.spawn({
              ...spawnBase,
              mode: "pty",
              ptyCommand: spawnSpec.ptyCommand,
            })
          : await supervisor.spawn({
              ...spawnBase,
              mode: "child",
              argv: spawnSpec.argv,
              stdinMode: spawnSpec.stdinMode,
            });
    } catch (err) {
      if (spawnSpec.mode === "pty") {
        const warning = `Warning: PTY spawn failed (${String(err)}); retrying without PTY for \`${opts.command}\`.`;
        logWarn(
          `exec: PTY spawn failed (${String(err)}); retrying without PTY for "${opts.command}".`,
        );
        opts.warnings.push(warning);
        usingPty = false;
        try {
          managedRun = await supervisor.spawn({
            runId: sessionId,
            sessionId: opts.sessionKey?.trim() || sessionId,
            backendId: "exec-host",
            scopeKey: opts.scopeKey,
            lifecycleAgentId: opts.agentId,
            lifecycleCanonicalSessionKey: lifecycleCanonicalSessionKey,
            lifecycleExpectedSessionId: lifecycleExpectedSessionId,
            mode: "child",
            argv: spawnSpec.childFallbackArgv,
            cwd: opts.workdir,
            env: spawnSpec.env,
            stdinMode: "pipe-open",
            timeoutMs,
            captureOutput: false,
            onStdout: handleStdout,
            onStderr: handleStderr,
          });
        } catch (retryErr) {
          releaseNativeResources();
          rawOutput.dispose();
          markExited(session, null, null, "failed");
          maybeNotifyOnExit(session, "failed");
          emitExecProcessCompleted({
            command: opts.command,
            mode: "child",
            outcome: buildExecRuntimeErrorOutcome({
              error: retryErr,
              aggregated: session.aggregated.trim(),
              durationMs: Date.now() - startedAt,
            }),
            sessionKey: opts.sessionKey,
            target: diagnosticTarget,
            selectedHost,
            executionHost: opts.sandbox ? "sandbox" : "gateway",
            lifecycleOwner: opts.sandbox ? "sandbox" : "native",
            nativeFallback: compatibilityNativeFallbackUsed,
            recoveryState: "runtime-error",
          });
          throw retryErr;
        }
      } else {
        releaseNativeResources();
        rawOutput.dispose();
        markExited(session, null, null, "failed");
        maybeNotifyOnExit(session, "failed");
        emitExecProcessCompleted({
          command: opts.command,
          mode: spawnSpec.mode,
          outcome: buildExecRuntimeErrorOutcome({
            error: err,
            aggregated: session.aggregated.trim(),
            durationMs: Date.now() - startedAt,
          }),
          sessionKey: opts.sessionKey,
          target: diagnosticTarget,
          selectedHost,
          executionHost: opts.sandbox ? "sandbox" : "gateway",
          lifecycleOwner: opts.sandbox ? "sandbox" : "native",
          nativeFallback: compatibilityNativeFallbackUsed,
          recoveryState: "runtime-error",
        });
        throw err;
      }
    }
  } finally {
    releaseNativeSpawnPermit?.();
    releaseNativeSpawnPermit = undefined;
  }
  if (typeof managedRun.pid === "number" && managedRun.pid > 0) {
    void capacityLease?.observeProcess(managedRun.pid).catch(() => {});
  }
  session.stdin = managedRun.stdin;
  session.pid = managedRun.pid;
  session.lifecycleCancel = (reason: TerminationReason) => {
    managedRun?.cancel(reason);
  };
  session.lifecycleExitPromise = managedRun.wait().then(
    () => undefined,
    () => undefined,
  );

  const promise = managedRun
    .wait()
    .then(async (exit): Promise<ExecProcessOutcome> => {
      processTreeTermination = exit.termination;
      // Disable updates *before* markExited so that any late stdout/stderr
      // data events queued in the same event-loop tick cannot sneak through
      // the `session.exited` guard before it flips to true.
      updatesDisabled = true;

      const durationMs = Date.now() - startedAt;
      const outcome = buildExecExitOutcome({
        exit,
        aggregated: session.aggregated.trim(),
        durationMs,
        timeoutSec: opts.timeoutSec,
      });

      markExited(session, exit.exitCode, exit.exitSignal, outcome.status, exit.reason);
      maybeNotifyOnExit(session, outcome.status);
      if (!session.child && session.stdin) {
        session.stdin.destroyed = true;
      }
      if (opts.sandbox?.finalizeExec) {
        await opts.sandbox.finalizeExec({
          status: outcome.status,
          exitCode: exit.exitCode ?? null,
          timedOut: exit.timedOut,
          token: sandboxFinalizeToken,
        });
      }
      emitExecProcessCompleted({
        command: opts.command,
        mode: usingPty ? "pty" : "child",
        outcome,
        sessionKey: opts.sessionKey,
        target: diagnosticTarget,
        selectedHost,
        executionHost: opts.sandbox ? "sandbox" : "gateway",
        lifecycleOwner: opts.sandbox ? "sandbox" : "native",
        nativeFallback: compatibilityNativeFallbackUsed,
        recoveryState: "exited",
      });
      return outcome;
    })
    .catch((err: unknown): ExecProcessOutcome => {
      updatesDisabled = true;
      processTreeTermination ??= "unknown";
      markExited(session, null, null, "failed");
      maybeNotifyOnExit(session, "failed");
      const outcome = buildExecRuntimeErrorOutcome({
        error: err,
        aggregated: session.aggregated.trim(),
        durationMs: Date.now() - startedAt,
      });
      emitExecProcessCompleted({
        command: opts.command,
        mode: usingPty ? "pty" : "child",
        outcome,
        sessionKey: opts.sessionKey,
        target: diagnosticTarget,
        selectedHost,
        executionHost: opts.sandbox ? "sandbox" : "gateway",
        lifecycleOwner: opts.sandbox ? "sandbox" : "native",
        nativeFallback: compatibilityNativeFallbackUsed,
        recoveryState: "runtime-error",
      });
      return outcome;
    })
    .finally(() => {
      releaseNativeResources();
    });

  return {
    session,
    startedAt,
    pid: session.pid ?? undefined,
    promise: promise.then((outcome) => ({
      ...outcome,
      ...(session.rawOutputCapture?.handle ? { archiveHandle: session.rawOutputCapture.handle } : {}),
    })),
    kill: () => {
      managedRun?.cancel("manual-cancel");
    },
    disableUpdates: () => {
      updatesDisabled = true;
    },
  };
}

/** Test-only seams for the exit-notification generation guard. */
export const testing = {
  maybeNotifyOnExit,
  isStaleGenerationExitNotification,
};
export { testing as __testing };
