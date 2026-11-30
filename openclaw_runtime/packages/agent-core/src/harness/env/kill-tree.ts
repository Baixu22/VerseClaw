// Agent Core module implements kill tree behavior.
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const DEFAULT_GRACE_MS = 3000;
const MAX_GRACE_MS = 60_000;
const WINDOWS_PROBE_TIMEOUT_MS = 3_000;
const WINDOWS_MAX_TREE_NODES = 512;

export type WindowsProcessEntry = {
  pid: number;
  parentPid: number;
  creationToken: string;
};

export type KillProcessTreeOptions = {
  graceMs?: number;
  detached?: boolean;
  force?: boolean;
  /** Test-only override for Windows process table snapshots. */
  probeWindowsProcesses?: () => Promise<Map<number, WindowsProcessEntry> | null>;
  /** Test-only override for dispatching Windows taskkill invocations. */
  runTaskkillImpl?: (args: string[]) => void;
};

/**
 * Best-effort process-tree termination with graceful shutdown.
 * - Windows: use taskkill /T to include descendants. Sends SIGTERM-equivalent
 *   first (without /F), then force-kills if process survives.
 * - Unix: send SIGTERM to process group first, wait grace period, then SIGKILL.
 *
 * When the child was spawned with `detached: false`, pass `detached: false` to
 * skip the Unix `process.kill(-pid, ...)` group-kill. That avoids signaling the
 * gateway's own process group.
 */
export function killProcessTree(pid: number, opts?: KillProcessTreeOptions): void {
  if (!Number.isFinite(pid) || pid <= 0) {
    return;
  }

  if (process.platform === "win32") {
    if (opts?.force === true) {
      signalProcessTreeWindows(pid, "SIGKILL", opts?.runTaskkillImpl);
      return;
    }
    const graceMs = normalizeGraceMs(opts?.graceMs);
    killProcessTreeWindows(pid, graceMs, opts);
    return;
  }

  const useGroupKill = opts?.detached !== false;
  if (opts?.force === true) {
    signalProcessTreeUnix(pid, "SIGKILL", useGroupKill);
    return;
  }

  const graceMs = normalizeGraceMs(opts?.graceMs);
  signalProcessTreeUnix(pid, "SIGTERM", useGroupKill);
  setTimeout(() => {
    const stillAlive = useGroupKill
      ? isProcessAlive(-pid) || isProcessAlive(pid)
      : isProcessAlive(pid);
    if (!stillAlive) {
      return;
    }
    signalProcessTreeUnix(pid, "SIGKILL", useGroupKill);
  }, graceMs).unref();
}

export function signalProcessTree(
  pid: number,
  signal: "SIGTERM" | "SIGKILL",
  opts?: { detached?: boolean },
): void {
  if (!Number.isFinite(pid) || pid <= 0) {
    return;
  }

  if (process.platform === "win32") {
    signalProcessTreeWindows(pid, signal);
    return;
  }

  signalProcessTreeUnix(pid, signal, opts?.detached !== false);
}

function normalizeGraceMs(value?: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_GRACE_MS;
  }
  return Math.max(0, Math.min(MAX_GRACE_MS, Math.floor(value)));
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function signalProcessTreeUnix(
  pid: number,
  signal: "SIGTERM" | "SIGKILL",
  useGroupKill: boolean,
): void {
  if (useGroupKill) {
    try {
      process.kill(-pid, signal);
      return;
    } catch {
      // Process group does not exist or we lack permission; try direct pid.
    }
  }

  try {
    process.kill(pid, signal);
  } catch {
    // Already gone.
  }
}

function runTaskkill(args: string[], runTaskkillImpl?: (args: string[]) => void): void {
  if (runTaskkillImpl) {
    runTaskkillImpl(args);
    return;
  }
  try {
    spawn("taskkill", args, {
      stdio: "ignore",
      detached: true,
      windowsHide: true,
    });
  } catch {
    // Ignore taskkill spawn failures.
  }
}

export function collectWindowsSubtree(
  rootPid: number,
  processes: ReadonlyMap<number, WindowsProcessEntry>,
): Map<number, string> {
  const captured = new Map<number, string>();
  const root = processes.get(rootPid);
  if (!root) {
    return captured;
  }
  const childrenByParent = new Map<number, WindowsProcessEntry[]>();
  for (const entry of processes.values()) {
    const list = childrenByParent.get(entry.parentPid);
    if (list) {
      list.push(entry);
    } else {
      childrenByParent.set(entry.parentPid, [entry]);
    }
  }
  const queue: WindowsProcessEntry[] = [root];
  while (queue.length > 0 && captured.size < WINDOWS_MAX_TREE_NODES) {
    const current = queue.shift()!;
    if (captured.has(current.pid)) {
      continue;
    }
    captured.set(current.pid, current.creationToken);
    const children = childrenByParent.get(current.pid);
    if (children) {
      for (const child of children) {
        if (!captured.has(child.pid)) {
          queue.push(child);
        }
      }
    }
  }
  return captured;
}

export function selectMatchingWindowsSurvivors(
  capturedTree: ReadonlyMap<number, string>,
  currentProcesses: ReadonlyMap<number, WindowsProcessEntry>,
): number[] {
  const survivors: number[] = [];
  for (const [pid, expectedToken] of capturedTree.entries()) {
    const current = currentProcesses.get(pid);
    if (current && current.creationToken === expectedToken) {
      survivors.push(pid);
    }
  }
  return survivors;
}

async function probeWindowsProcessTable(): Promise<Map<number, WindowsProcessEntry> | null> {
  try {
    const { stdout } = await execFileAsync(
      "powershell",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "$ErrorActionPreference = 'Stop'; Get-CimInstance -ClassName Win32_Process -Property ProcessId,ParentProcessId,CreationDate | ForEach-Object { \"{0}`t{1}`t{2}\" -f $_.ProcessId, $_.ParentProcessId, $_.CreationDate.ToFileTimeUtc() }",
      ],
      { windowsHide: true, timeout: WINDOWS_PROBE_TIMEOUT_MS, maxBuffer: 8 * 1024 * 1024 },
    );
    const processes = new Map<number, WindowsProcessEntry>();
    for (const rawLine of stdout.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line) continue;
      const [pidText, parentText, tokenText] = line.split("\t");
      const pid = Number.parseInt(pidText ?? "", 10);
      const parentPid = Number.parseInt(parentText ?? "", 10);
      const creationToken = (tokenText ?? "").trim();
      if (!Number.isInteger(pid) || pid <= 0 || !/^\d+$/u.test(creationToken)) continue;
      processes.set(pid, {
        pid,
        parentPid: Number.isInteger(parentPid) ? parentPid : -1,
        creationToken,
      });
    }
    return processes.size > 0 ? processes : null;
  } catch {
    return null;
  }
}

function killProcessTreeWindows(
  pid: number,
  graceMs: number,
  opts?: KillProcessTreeOptions,
): void {
  const probe = opts?.probeWindowsProcesses ?? probeWindowsProcessTable;
  const runKill = opts?.runTaskkillImpl;
  // Capture root + descendants with creation tokens before/alongside graceful stop
  // so we can force-kill orphaned descendants without killing a reused PID.
  const initialSnapshotPromise = probe()
    .then((table) => (table ? collectWindowsSubtree(pid, table) : null))
    .catch(() => null);

  signalProcessTreeWindows(pid, "SIGTERM", runKill);

  setTimeout(() => {
    void (async () => {
      const capturedTree = await initialSnapshotPromise;
      if (capturedTree && capturedTree.size > 0) {
        const currentTable = await probe().catch(() => null);
        if (currentTable) {
          const survivors = selectMatchingWindowsSurvivors(capturedTree, currentTable);
          for (const survivorPid of survivors) {
            signalProcessTreeWindows(survivorPid, "SIGKILL", runKill);
          }
          return;
        }
      }
      if (!isProcessAlive(pid)) {
        return;
      }
      signalProcessTreeWindows(pid, "SIGKILL", runKill);
    })();
  }, graceMs).unref();
}

function signalProcessTreeWindows(
  pid: number,
  signal: "SIGTERM" | "SIGKILL",
  runTaskkillImpl?: (args: string[]) => void,
): void {
  const args =
    signal === "SIGKILL" ? ["/F", "/T", "/PID", String(pid)] : ["/T", "/PID", String(pid)];
  runTaskkill(args, runTaskkillImpl);
}
