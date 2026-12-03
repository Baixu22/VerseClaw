"""Task Forest's read-only execution view and queue capability check (stdlib only)."""

from datetime import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import time


ACTIVE = {"queued", "reserved", "launching", "running", "attention"}


def read_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))


def sha256(path):
    h = hashlib.sha256()
    with Path(path).open("rb") as stream:
        for block in iter(lambda: stream.read(65536), b""):
            h.update(block)
    return h.hexdigest()


def repository(path):
    path = Path(path).resolve()
    for root in (path, *path.parents):
        git = root / ".git"
        if git.is_file():
            raw = git.read_text(encoding="utf-8").strip()
            if not raw.startswith("gitdir: "):
                continue
            git = (root / raw[8:]).resolve()
        if git.is_dir():
            common = git / "commondir"
            return str((git / common.read_text().strip()).resolve() if common.exists() else git.resolve()).casefold()
    return str(path).casefold()


def registry_path():
    return Path(os.environ.get("TASK_FOREST_WORKFLOW_REGISTRY") or
                Path(os.environ.get("LOCALAPPDATA") or Path.home()) / "TaskForest" / "workflows.json")


def route_for(workspace):
    path = registry_path()
    if not path.exists():
        return None
    routes = read_json(path)["routes"]
    key = repository(workspace)
    return next((r for r in routes if r["repository"] == key), None)


def connection(state):
    path = Path(state).resolve() / "queue.sqlite3"
    conn = sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=5)
    conn.row_factory = sqlite3.Row
    return conn


def task_id(job):
    if job.get("taskId"):
        return job["taskId"]
    argv = job.get("argv") or []
    if "--task-id" in argv:
        index = argv.index("--task-id") + 1
        if index < len(argv):
            return argv[index]
    # Legacy owners and job IDs already carry these explicit task references.
    match = re.search(r"(?i)\bTF-?(\d{4,})\b", job.get("owner", "") + " " + job.get("id", ""))
    return "TF-" + match[1] if match else None


def verify_resource_receipt(receipt, job):
    control = job.get("resourceControl")
    if not control:
        return {"verified": False, "reason": "legacy_execution_without_tf_receipt"}
    path = Path(control["receiptPath"])
    if receipt.get("resourceReceiptSha256") != sha256(path):
        return {"verified": False, "reason": "resource_receipt_changed"}
    data = read_json(path)
    verified = (data.get("reclamation_verified") is True and data.get("process_reclaimed") is True
                and data.get("scratch_reclaimed") is True and bool(data.get("run_id"))
                and data.get("session_id") == control["sessionId"] and data.get("task_id") == control.get("taskId")
                and Path(data.get("worktree", "")).resolve() == Path(job["cwd"]).resolve()
                and data.get("queue_job_id") == job["id"]
                and data.get("requested_memory_mib") == control["memoryMiB"])
    with sqlite3.connect(Path(control["resourceDb"]).resolve().as_uri() + "?mode=ro", uri=True, timeout=5) as conn:
        conn.row_factory = sqlite3.Row
        row = conn.execute("SELECT * FROM runs WHERE run_id=?", (data.get("run_id"),)).fetchone()
        if row is None:
            verified = False
        else:
            details = json.loads(row["details_json"] or "{}")
            verified &= (row["session_id"] == control["sessionId"] and row["task_id"] == control.get("taskId")
                and row["requested_memory_mib"] == control["memoryMiB"]
                and row["process_reclaimed"] == 1 and row["scratch_reclaimed"] == 1
                and details.get("verified") is True and details.get("exit_code") == data.get("exit_code")
                and row["status"] == data.get("status") and data.get("queue_job_id") == job["id"])
    return {"verified": verified, "reason": None if verified else "resource_receipt_mismatch",
            "runId": data.get("run_id"), "exitCode": data.get("exit_code"),
            "status": data.get("status"), "memoryMiB": data.get("requested_memory_mib"),
            "peakMiB": data.get("peak_job_memory_mib"), "path": str(path)}


def execution_fact(job):
    fact = {"jobId": job["id"], "taskId": task_id(job), "sessionId": job.get("threadId"),
            "status": job["status"], "title": job.get("title"), "worktree": job.get("cwd"),
            "commandDigest": job.get("commandDigest"), "updatedAt": job.get("updatedAt"),
            "startedAt": job.get("startedAt"), "waitReasons": job.get("waitReasons", []),
            "receiptPath": job.get("receiptPath"), "exitCode": job.get("exitCode"),
            "receiptVerified": False, "resourceControl": None}
    if fact["receiptPath"]:
        try:
            receipt = read_json(fact["receiptPath"])
            fact["receiptVerified"] = (sha256(fact["receiptPath"]) == job.get("receiptSha256")
                and receipt.get("jobId") == job["id"] and receipt.get("commandDigest") == job["commandDigest"]
                and receipt.get("actor") == job["owner"] and receipt.get("driven_by") == "agent"
                and receipt.get("treeExited") is True and receipt.get("status") == job["status"]
                and receipt.get("exitCode") == job.get("exitCode"))
            fact["endedAt"] = receipt.get("endedAt")
            fact["resourceControl"] = verify_resource_receipt(receipt, job)
            if job["status"] == "completed":
                fact["receiptVerified"] &= (receipt.get("exitCode") == 0 and receipt.get("commandStarted") is True
                    and receipt.get("sourceUnchanged") is True and not receipt.get("budgetExceeded") and not receipt.get("error"))
            if job.get("resourceControl") and not fact["resourceControl"]["verified"]:
                fact["receiptVerified"] = False
        except (OSError, ValueError, KeyError, TypeError, sqlite3.Error) as error:
            fact["receiptVerified"] = False
            fact["receiptError"] = str(error)
    if job["status"] in {"completed", "failed"} and not fact["receiptVerified"]:
        fact["status"] = "unverified"
    fact["managedExecutionVerified"] = bool(fact["receiptVerified"] and (fact["resourceControl"] or {}).get("verified"))
    if job["status"] == "completed" and fact["receiptVerified"] and not job.get("resourceControl"):
        fact["status"] = "legacy_completed"
    fact["nextAction"] = ({"queued": "等待调度；按 waitReasons 处理失效绑定或失败前置，避免重复提交。",
        "running": "等待此作业回执。", "reserved": "等待调度器启动。", "launching": "等待调度器启动。",
        "attention": "核对进程身份与缺失回执，保留资源占用。", "failed": "读取失败回执；修复后用新作业 ID 提交。",
        "completed": "消费此候选的回执，继续独立验收或后续依赖。",
        "legacy_completed": "旧队列回执已核验；此执行未提供 TF 内存和回收回执，按原证据范围消费。",
        "unverified": "回执缺失或失配，先恢复证据。", "cancelled": "使用替代作业或重新评估待办。"}.get(fact["status"], "核对作业状态。"))
    return fact


def view(route, session_id=None, task=None, after=0, limit=20):
    with connection(route["state"]) as conn:
        conn.execute("BEGIN")
        metadata = conn.execute("SELECT id,status,created,json_extract(data,'$.threadId') AS threadId,"
            "json_extract(data,'$.taskId') AS taskId,json_extract(data,'$.owner') AS owner,"
            "json_extract(data,'$.argv') AS argv FROM jobs ORDER BY created DESC")
        selected = []
        for row in metadata:
            job = dict(row)
            if session_id and job["threadId"] != session_id:
                continue
            job["argv"] = json.loads(job["argv"] or "[]")
            if not task or task_id(job) == task:
                selected.append(job)
        ids = {j["id"] for j in selected}
        visible = [j for j in selected if j["status"] in ACTIVE]
        visible += [j for j in selected if j["status"] not in ACTIVE][:limit]
        visible = [json.loads(conn.execute("SELECT data FROM jobs WHERE id=?", (j["id"],)).fetchone()[0]) for j in visible]
        cursor = conn.execute("SELECT COALESCE(MAX(seq),0) FROM events").fetchone()[0]
        events = []
        if ids:
            placeholders = ",".join("?" for _ in ids)
            events = [dict(r) for r in conn.execute(
                "SELECT seq,at,kind,subject,data FROM events WHERE seq>? AND subject IN (" + placeholders + ") ORDER BY seq LIMIT 201",
                (after, *sorted(ids)))]
        has_more = len(events) > 200
        events = events[:200]
        if has_more:
            cursor = events[-1]["seq"]
        meta = conn.execute("SELECT data FROM meta WHERE key='snapshot'").fetchone()
        snapshot = json.loads(meta[0]) if meta else {}
    return {"schemaVersion": 1, "driven_by": "agent", "source": str(Path(route["state"]) / "queue.sqlite3"),
            "observedAt": time.time(), "cursor": cursor, "sessionId": session_id, "taskId": task,
            "monitorFresh": snapshot.get("validUntil", 0) >= time.time(),
            "monitorObservedAt": snapshot.get("observedAt"),
            "jobs": [execution_fact(j) for j in visible],
            "events": [{**e, "data": json.loads(e["data"])} for e in events], "hasMore": has_more,
            "unmanagedHeavyProcesses": snapshot.get("workflow", {}).get("unmanagedHeavyProcesses", [])}


def annotate(items, workspace):
    route = route_for(workspace)
    if not route:
        return items
    try:
        shared = view(route, limit=200)
        facts = shared["jobs"]
        for item in items:
            jobs = [j for j in facts if j["taskId"] == item["id"]]
            if not jobs:
                continue
            # A receipt newer than the narrative is visible even when the owner forgets to update it.
            updated = datetime.fromisoformat(item.get("updated_at", "1970-01-01T00:00:00Z").replace("Z", "+00:00")).timestamp()
            newer = any((j.get("endedAt") or j.get("startedAt") or 0) > updated for j in jobs)
            item["execution"] = {"jobs": jobs, "cursor": shared["cursor"], "monitorFresh": shared["monitorFresh"],
                                 "narrativeNeedsRefresh": newer, "source": shared["source"]}
            if newer:
                item["reported_next_action"] = item.get("next_action")
                item["next_action"] = "执行记录比摘要更新；先消费 execution.jobs 中的回执和等待原因。"
    except (OSError, sqlite3.Error, ValueError, KeyError, TypeError) as error:
        for item in items:
            item["execution"] = {"available": False, "error": str(error)}
    return items


def guard_close(workspace, task):
    route = route_for(workspace)
    if not route:
        return
    facts = view(route, task=task, limit=10000)
    pending = [j["jobId"] for j in facts["jobs"] if j["status"] in ACTIVE | {"unverified"}]
    if pending:
        raise ValueError("任务仍有未结算或未验证执行：" + ", ".join(pending) + "；先运行 task_forest.py work --task-id " + task)
    # Failures stay in history. A new attempt can supersede them, but an all-failed
    # execution set cannot be used as a machine-verified closeout.
    if facts["jobs"] and not any(j["status"] in {"completed", "legacy_completed"} and j["receiptVerified"] for j in facts["jobs"]):
        raise ValueError("当前任务没有已核验的成功执行回执。")


def authorize_run(args):
    """Only a live queue worker may launch commands in a registered workspace."""
    route = route_for(args.worktree)
    state = os.environ.get("RESOURCE_QUEUE_STATE")
    job_id = os.environ.get("RESOURCE_QUEUE_JOB_ID")
    token = os.environ.get("RESOURCE_QUEUE_LEASE_TOKEN")
    if state and job_id and token:
        with connection(state) as conn:
            row = conn.execute("SELECT data FROM jobs WHERE id=?", (job_id,)).fetchone()
            if not row:
                raise ValueError("资源队列作业不存在。")
            job = json.loads(row[0])
        control = job.get("resourceControl", {})
        if (job.get("leaseToken") != token or job.get("status") not in {"launching", "running"}
            or control.get("sessionId") != args.session_id or control.get("taskId") != args.task_id
            or Path(job["cwd"]).resolve() != Path(args.worktree).resolve()
            or control.get("memoryMiB") != args.memory_mib or control.get("command") != args.command
            or (route and Path(route["state"]).resolve() != Path(state).resolve())):
            raise ValueError("资源队列租约或命令身份不匹配。")
        return
    if route:
        raise ValueError("此工作区必须通过统一资源队列提交；使用 python " + route["queueScript"]
                         + " submit --session-id " + args.session_id + " --worktree " + str(args.worktree)
                         + (" --task-id " + args.task_id if args.task_id else " --untracked-reason <原因>")
                         + " --memory-mib " + str(args.memory_mib) + " -- <原命令>；通过 task_forest.py work 读取结果。")


def write_result(args, result):
    path = getattr(args, "receipt_file", None)
    if not path:
        return
    result.update(session_id=args.session_id, queue_job_id=os.environ.get("RESOURCE_QUEUE_JOB_ID"))
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    # A run receipt is append-only; a repeated invocation cannot replace prior evidence.
    with path.open("x", encoding="utf-8") as stream:
        json.dump(result, stream, ensure_ascii=False, indent=2)
        stream.flush()
        os.fsync(stream.fileno())


def cmd_work(args):
    route = route_for(args.workspace or os.getcwd())
    if not route:
        raise ValueError("工作区尚未接入资源队列。")
    deadline = time.monotonic() + min(60, max(0, args.wait_seconds))
    while True:
        result = view(route, args.session_id, args.task_id, args.after)
        if result["events"] or time.monotonic() >= deadline:
            break
        time.sleep(min(2, max(0, deadline - time.monotonic())))
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


def register_parser(sub, add_common):
    parser = sub.add_parser("work", help="读取共享执行回执、等待原因和会话状态变化")
    add_common(parser)
    parser.add_argument("--session-id")
    parser.add_argument("--task-id")
    parser.add_argument("--after", type=int, default=0)
    parser.add_argument("--wait-seconds", type=int, default=0)
    parser.set_defaults(func=cmd_work)
