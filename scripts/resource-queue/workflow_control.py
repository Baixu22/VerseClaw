"""Queue integration with the installed Task Forest runner."""

from datetime import datetime, timezone
import importlib.util
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import time

from task_forest_workflow import repository, task_id, verify_resource_receipt


def load_module(path, name):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def forest_snapshot(policy):
    """Use the owning CLI's consistent read implementation; never edit canonical data."""
    script = Path(policy["forestScript"])
    if str(script.parent) not in sys.path:
        sys.path.insert(0, str(script.parent))
    forest = load_module(script, "workflow_forest")
    workspace = Path(policy["workspace"])
    store = forest.Store(workspace, forest.state_root(workspace, None))
    _, nodes, _ = store.load_readonly()
    return nodes


def binding(job, policy, nodes=None):
    nodes = forest_snapshot(policy) if nodes is None else nodes
    task = task_id(job)
    session = job.get("threadId")
    if not task and session:
        matches = [n for n in nodes.values() if (n.get("claim") or {}).get("session_id") == session]
        if len(matches) == 1:
            task = matches[0]["id"]
    if not task:
        if job.get("untrackedReason") and session:
            return {"taskId": None, "sessionId": session, "claimWorktree": None}, []
        return None, [{"code": "task_binding_required", "jobId": job["id"]}]
    node = nodes.get(task, {})
    claim = node.get("claim") or {}
    if not session or claim.get("session_id") != session:
        return None, [{"code": "claim_owner_mismatch", "taskId": task, "sessionId": session}]
    try:
        expires = datetime.fromisoformat(claim.get("lease_expires_at", "").replace("Z", "+00:00"))
        if expires <= datetime.now(timezone.utc):
            return None, [{"code": "claim_expired", "taskId": task}]
    except (ValueError, TypeError):
        return None, [{"code": "claim_invalid", "taskId": task}]
    expected = job.get("claimWorktree") or claim.get("worktree")
    if not expected or Path(expected).resolve() != Path(claim["worktree"]).resolve():
        return None, [{"code": "claim_worktree_mismatch", "taskId": task}]
    cwd, claimed = Path(job["cwd"]).resolve(), Path(claim["worktree"]).resolve()
    if cwd != claimed and not cwd.is_relative_to(claimed):
        candidate = job.get("executionCandidate") or {}
        if (candidate.get("claimWorktree") != str(claimed) or candidate.get("worktree") != str(cwd)
            or not candidate.get("commit") or repository(cwd) != repository(claimed)):
            return None, [{"code": "execution_worktree_unbound", "taskId": task, "cwd": str(cwd), "claimWorktree": str(claimed)}]
        try:
            head = subprocess.check_output(["git", "-C", str(cwd), "rev-parse", "HEAD"], text=True, timeout=10).strip()
            if head != candidate["commit"]:
                return None, [{"code": "execution_candidate_changed", "taskId": task}]
        except (OSError, subprocess.SubprocessError):
            return None, [{"code": "execution_candidate_unreadable", "taskId": task}]
    if node.get("status") in {"done", "archived", "deprecated"}:
        return None, [{"code": "task_already_closed", "taskId": task}]
    return {"taskId": task, "sessionId": session, "claimWorktree": claim["worktree"]}, []


def controls(job, policy, run_dir):
    """Preserve frozen argv; normalize an existing TF wrapper only for this launch."""
    argv = list(job["argv"] or [])
    memory = job["resources"]["memoryMiB"]
    disk_floor = 1024
    runner = Path(policy["resourceScript"]).resolve()
    embedded = next((i for i, value in enumerate(argv) if Path(value).name == "task_forest_resources.py"), None)
    if embedded is not None:
        if Path(argv[embedded]).resolve() != runner or "run" not in argv[embedded + 1:] or "--" not in argv:
            raise ValueError("unsupported embedded Task Forest resource runner")
        separator = argv.index("--", embedded)
        flags = argv[embedded + 1:separator]
        def flag(name, default=None):
            return flags[flags.index(name) + 1] if name in flags else default
        memory = int(flag("--memory-mib", memory))
        disk_floor = int(flag("--min-free-disk-mib", 1024))
        if flag("--session-id") != job["threadId"] or flag("--task-id") != job.get("taskId"):
            raise ValueError("embedded runner ownership does not match the queue job")
        if Path(flag("--worktree", "")).resolve() != Path(job["cwd"]).resolve():
            raise ValueError("embedded runner worktree does not match the queue job")
        argv = argv[separator + 1:]
    if memory <= 0 or memory > job["resources"]["memoryMiB"] or not argv:
        raise ValueError("runner memory must be positive and fit the queue reservation")
    receipt = Path(run_dir) / "resource-receipt.json"
    command = [sys.executable, "-X", "utf8", "-B", str(runner), "--db", policy["resourceDb"],
               "run", "--session-id", job["threadId"], "--worktree", job["cwd"],
               "--memory-mib", str(memory), "--min-free-disk-mib", str(disk_floor),
               "--scratch-root", policy["scratchRoot"], "--receipt-file", str(receipt), "--wait-for-tree"]
    if job.get("taskId"):
        command += ["--task-id", job["taskId"]]
    command += ["--", *argv]
    return {"sessionId": job["threadId"], "taskId": job.get("taskId"), "memoryMiB": memory,
            "command": argv, "receiptPath": str(receipt), "resourceDb": policy["resourceDb"],
            "launchArgv": command, "runner": str(runner)}


def snapshot(policy):
    nodes = forest_snapshot(policy)
    # Read reservations without recovery side effects; the runner owns recovery.
    path = Path(policy["resourceDb"])
    reserved = 0
    if path.exists():
        with sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=5) as conn:
            reserved = conn.execute("SELECT COALESCE(SUM(requested_memory_mib),0) FROM runs WHERE status IN ('starting','running','cleanup_failed')").fetchone()[0]
    return {"nodes": nodes, "reservedMiB": reserved}


def admission(job, policy, facts, memory):
    _, errors = binding(job, policy, facts["nodes"])
    candidate = dict(job)
    if not errors:
        candidate.update(binding(job, policy, facts["nodes"])[0])
        try:
            control = controls(candidate, policy, Path(policy["state"]) / "runs" / job["id"])
        except (ValueError, OSError, IndexError, KeyError) as error:
            return [{"code": "resource_wrapper_invalid", "detail": str(error)}]
        available = int(memory["freeBytes"] // (1024 ** 2))
        total = int(memory["totalBytes"] // (1024 ** 2))
        safety = max(0, int(os.environ.get("TF_RESOURCE_SAFETY_MIB", "2048")))
        percent = min(95, max(10, int(os.environ.get("TF_RESOURCE_MAX_MEMORY_PERCENT", "70"))))
        budget = max(0, min(available - safety, total * percent // 100) - facts["reservedMiB"])
        if control["memoryMiB"] > budget:
            errors.append({"code": "task_forest_memory", "availableMiB": budget, "requiredMiB": control["memoryMiB"]})
    return errors


def receipt_result(job, receipt, digest):
    path = job["resourceControl"]["receiptPath"]
    try:
        receipt["resourceReceiptSha256"] = digest(path)
        result = verify_resource_receipt(receipt, job)
    except (OSError, ValueError, KeyError, TypeError, sqlite3.Error) as error:
        result = {"verified": False, "reason": str(error)}
    receipt["resourceControl"] = result
    return result
