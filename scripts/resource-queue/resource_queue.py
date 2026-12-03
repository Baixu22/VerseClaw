"""Persistent local resource admission and process observations. All CLI results are JSON."""

import argparse
import contextlib
import ctypes
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import re
import sqlite3
import subprocess
import sys
import time
import uuid

import psutil

import workflow_control
from task_forest_workflow import verify_resource_receipt, view as workflow_view

if os.name == "nt":
    from windows_processes import process_snapshot


MIB = 1024 ** 2
ACTIVE = {"reserved", "launching", "running", "attention"}
TERMINAL = {"completed", "failed", "cancelled"}
ID_PATTERN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,119}$")
HEAVY_PATTERN = re.compile(
    r"playwright.+test|vitest.+run|vite.+build|build-openclaw|bundle-openclaw|"
    r"collect-p6|run-typecheck|typecheck|rsi-(?:isolated|library|supplemental|derived|calibration)|"
    r"g5-test-review|admitted-run|run-remaining-e2e|run-task-e2e|run-validation|"
    r"task_forest[.]py.+(?:init|export|proposal-apply)", re.I)
PREVIOUS_PROCESSES = {}
PREVIOUS_AT = None


def json_text(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def read_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))


def digest(path):
    h = hashlib.sha256()
    with Path(path).open("rb") as stream:
        # ponytail: small blocks avoid low-memory failures while hashing large artifacts.
        for block in iter(lambda: stream.read(64 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def atomic_json(path, value):
    path = Path(path)
    temporary = path.with_name(path.name + ".tmp-" + uuid.uuid4().hex)
    try:
        temporary.write_text(json_text(value) + "\n", encoding="utf-8")
        for attempt in range(4):
            try:
                os.replace(temporary, path)
                break
            except PermissionError:
                if attempt == 3:
                    raise
                time.sleep(0.03)
    finally:
        if temporary.exists():
            temporary.unlink()


def identity(pid):
    process = psutil.Process(pid)
    return {"pid": pid, "createdAt": process.create_time()}


def matches(process, expected):
    return bool(process and expected and process["pid"] == expected["pid"]
                and process.get("createdAt") is not None and expected.get("createdAt") is not None
                and abs(process["createdAt"] - expected["createdAt"]) < 0.001)


def alive(expected):
    if not expected:
        return False
    try:
        return matches(identity(expected["pid"]), expected) and (os.name == "nt" or psutil.Process(expected["pid"]).status() != psutil.STATUS_ZOMBIE)
    except psutil.NoSuchProcess:
        return False
    except psutil.AccessDenied:
        return True


class MemoryStatus(ctypes.Structure):
    _fields_ = [("length", ctypes.c_ulong), ("load", ctypes.c_ulong)] + [
        (name, ctypes.c_ulonglong) for name in
        ("totalPhys", "availPhys", "totalPageFile", "availPageFile",
         "totalVirtual", "availVirtual", "availExtendedVirtual")]


def memory_status():
    if os.name == "nt":
        status = MemoryStatus()
        status.length = ctypes.sizeof(status)
        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel.GlobalMemoryStatusEx.argtypes = [ctypes.POINTER(MemoryStatus)]
        kernel.GlobalMemoryStatusEx.restype = ctypes.c_int
        if status.length != 64 or not kernel.GlobalMemoryStatusEx(ctypes.byref(status)):
            raise ctypes.WinError(ctypes.get_last_error())
        return {"totalBytes": status.totalPhys, "freeBytes": status.availPhys,
                "commitLimitBytes": status.totalPageFile, "commitFreeBytes": status.availPageFile,
                "method": "GlobalMemoryStatusEx.ullAvailPhys/ullAvailPageFile"}
    memory, swap = psutil.virtual_memory(), psutil.swap_memory()
    return {"totalBytes": memory.total, "freeBytes": memory.available,
            "commitLimitBytes": memory.total + swap.total,
            "commitFreeBytes": memory.available + swap.free,
            "method": "psutil.available + swap.free (non-Windows estimate)"}


def probe(config, disk_paths=()):
    global PREVIOUS_PROCESSES, PREVIOUS_AT
    cpu = psutil.cpu_percent(interval=0.15)
    now = time.time()
    processes, errors = {}, []
    if os.name == "nt":
        entries = process_snapshot()
    else:
        entries = []
        for process in psutil.process_iter(["pid", "ppid", "name", "create_time", "memory_info", "cpu_times", "status", "io_counters"], ad_value=None):
            info = process.info
            if info["create_time"] is None or info["status"] == psutil.STATUS_ZOMBIE:
                continue
            times, memory, io = info["cpu_times"], info["memory_info"], info["io_counters"]
            entries.append({"pid": info["pid"], "parentPid": info["ppid"], "name": info["name"], "createdAt": info["create_time"],
                            "rssBytes": memory.rss if memory else 0, "commitBytes": memory.rss if memory else 0,
                            "cpuSeconds": times.user + times.system if times else 0,
                            "readBytes": io.read_bytes if io else 0, "writeBytes": io.write_bytes if io else 0})
    for item in entries:
        name = (item["name"] or "unknown").lower()
        heavy = name in {"tsgo.exe", "cargo.exe", "rustc.exe", "electron.exe", "tsgo", "cargo", "rustc", "electron"}
        if name in {"node.exe", "python.exe", "pythonw.exe", "uv.exe", "node", "python", "python3", "uv"}:
            try:
                process = psutil.Process(item["pid"])
                if matches(identity(item["pid"]), item):
                    heavy = bool(HEAVY_PATTERN.search(" ".join(process.cmdline())))
            except psutil.NoSuchProcess:
                continue
            except psutil.AccessDenied:
                errors.append({"code": "workload_identity_unreadable", "pid": item["pid"], "name": item["name"]})
        item.update(cpuPercent=None, heavy=heavy, identityAvailable=item["createdAt"] is not None)
        previous = PREVIOUS_PROCESSES.get(item["pid"])
        if matches(previous, item) and PREVIOUS_AT and now > PREVIOUS_AT:
            item["cpuPercent"] = round(max(0, item["cpuSeconds"] - previous["cpuSeconds"]) / (now - PREVIOUS_AT) * 100, 2)
        # Command lines are inspected for classification, never included in telemetry.
        processes[item["pid"]] = item
    PREVIOUS_PROCESSES, PREVIOUS_AT = processes, now
    pending = {pid for pid, p in processes.items() if p["heavy"]}
    while True:
        descendants = {pid for pid, p in processes.items() if p["parentPid"] in pending}
        if descendants <= pending:
            break
        pending |= descendants
    for pid in pending:
        processes[pid]["heavy"] = True
    disks = {}
    paths = {config["tempPath"], *disk_paths}
    if os.name == "nt" and Path("C:/").exists():
        paths.add("C:/")
    for path in paths:
        try:
            usage = psutil.disk_usage(path)
            disks[str(Path(path).resolve())] = {"freeBytes": usage.free, "totalBytes": usage.total}
        except OSError as error:
            errors.append({"code": "disk_probe_failed", "path": str(path), "detail": str(error)})
    return {"observedAt": now, "cpuPercent": cpu, "logicalCpus": psutil.cpu_count(),
            "memory": memory_status(), "disks": disks, "errors": errors, "_processes": processes}


def members(root, known, processes, job_pids=()):
    selected = {pid for pid in job_pids if pid in processes}
    for expected in [root, *known]:
        if expected and matches(processes.get(expected["pid"]), expected):
            selected.add(expected["pid"])
    parent_ids = set(selected)
    if root and (root["pid"] not in processes or matches(processes[root["pid"]], root)):
        parent_ids.add(root["pid"])
    while True:
        found = {pid for pid, p in processes.items()
                 if p["createdAt"] is not None and p["parentPid"] in parent_ids and (not root or p["createdAt"] >= root["createdAt"])}
        if found <= selected:
            break
        selected |= found
        parent_ids |= found
    return [processes[pid] for pid in sorted(selected)]


def update_observation(record, tree):
    seen = {(p["pid"], p["createdAt"]) for p in record.get("processes", [])}
    for p in tree:
        if (p["pid"], p["createdAt"]) not in seen:
            record.setdefault("processes", []).append({"pid": p["pid"], "createdAt": p["createdAt"], "name": p["name"]})
    values = {"rssMiB": round(sum(p["rssBytes"] for p in tree) / MIB, 3),
              "commitMiB": round(sum(p.get("commitBytes", p["rssBytes"]) for p in tree) / MIB, 3), "processCount": len(tree),
              "cpuPercent": round(sum(p["cpuPercent"] or 0 for p in tree), 2),
              "cpuSecondsObserved": round(sum(p["cpuSeconds"] for p in tree), 3),
              "readBytesObserved": sum(p["readBytes"] for p in tree), "writeBytesObserved": sum(p["writeBytes"] for p in tree)}
    peaks = record.setdefault("peaks", {})
    for key, value in values.items():
        peaks[key] = max(peaks.get(key, 0), value)
    record["currentUsage"] = values
    record["liveProcesses"] = [{k: p[k] for k in ("pid", "createdAt", "name")} for p in tree]


def frozen_errors(bindings):
    errors = []
    for binding in bindings:
        try:
            if digest(binding["path"]) != binding["sha256"].lower():
                errors.append({"code": "binding_changed", "path": binding["path"]})
        except FileNotFoundError:
            errors.append({"code": "binding_missing", "path": binding["path"]})
        except OSError as error:
            errors.append({"code": "binding_unreadable", "path": binding["path"], "detail": str(error)})
    return errors


def legacy_state(path):
    if not path:
        return {"enabled": False, "active": False, "errors": [], "requests": []}
    try:
        central_path = Path(path)
        for attempt in range(3):
            central_bytes = central_path.read_bytes()
            central = json.loads(central_bytes.decode("utf-8-sig"))
            if central.get("schema") != "G4ValidationWindow/v1" or type(central.get("activeGrantReturned")) is not bool:
                raise ValueError("central schema or activeGrantReturned is invalid")
            queue_path = Path(central["currentReadyQueue"])
            if not queue_path.is_absolute():
                queue_path = central_path.parent / queue_path
            queue_bytes = queue_path.read_bytes()
            queue_sha = hashlib.sha256(queue_bytes).hexdigest()
            if queue_sha != central["currentReadyQueueSha256"]:
                raise ValueError("currentReadyQueueSha256 mismatch")
            if central_path.read_bytes() == central_bytes:
                break
        else:
            raise ValueError("central window changed during read")
        queue = json.loads(queue_bytes.decode("utf-8-sig"))
        active = central.get("activeGrantReturned") is not True
        active = active and bool(central.get("activeGrant") or central.get("activeGrantSha256"))
        errors = []
        if active:
            grant_path = central.get("activeGrant") or central.get("activeGrantPath")
            if not grant_path or digest(grant_path) != central.get("activeGrantSha256"):
                errors.append({"code": "active_grant_hash_mismatch"})
        requests = []
        for position, row in enumerate(queue.get("requests", [])):
            status = str(row.get("status", "unknown"))
            if row.get("grantable") is not True and not status.startswith(("ready", "granted", "pending", "active", "running")):
                continue
            bindings = []
            for name in ("minimumFreeBytes", "minimumFreeCommitBytes"):
                if type(row.get(name, 0)) is not int or row.get(name, 0) < 0:
                    raise ValueError("invalid legacy resource threshold: " + name)
            for prefix in ("plan", "driver", "request", "ready", "dispatcher", "sourceReconciliation"):
                if row.get(prefix + "Path") and row.get(prefix + "Sha256"):
                    bindings.append({"path": row[prefix + "Path"], "sha256": row[prefix + "Sha256"]})
            requests.append({"name": row.get("name"), "status": status, "position": position,
                             "owner": row.get("owner"), "threadId": row.get("receivingThread"),
                             "grantable": row.get("grantable", False), "candidate": row.get("candidate"),
                             "minimumFreeBytes": row.get("minimumFreeBytes", 0),
                             "minimumCommitFreeBytes": row.get("minimumFreeCommitBytes", 0),
                             "requireNoHeavy": row.get("requireNoHeavy", False),
                             "maximumWindowSeconds": row.get("maximumWindowSeconds"),
                             "bindings": bindings, "bindingErrors": frozen_errors(bindings), "dispatchAuthority": "original-coordinator"})
        return {"enabled": True, "readOnly": True, "centralPath": str(central_path),
                "centralSha256": hashlib.sha256(central_bytes).hexdigest(), "queuePath": str(queue_path),
                "queueSha256": queue_sha, "revision": queue.get("queueRevision"),
                "owner": central.get("owner"), "active": active, "activeGrant": central.get("activeGrant"),
                "activeGrantStatus": central.get("activeGrantStatus"), "readyOrder": queue.get("readyOrder", []),
                "errors": errors, "requests": requests}
    except (OSError, ValueError, KeyError, TypeError) as error:
        return {"enabled": True, "readOnly": True, "active": True,
                "errors": [{"code": "legacy_unsettled", "detail": str(error)}], "requests": []}


class Store:
    def __init__(self, path):
        self.path = Path(path).resolve()
        if os.name == "nt" and self.path.drive.upper() != "D:":
            raise ValueError("Windows queue state and command output must be on D:")
        self.path.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(self.path / "queue.sqlite3", timeout=15, isolation_level=None)
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.execute("PRAGMA synchronous=FULL")
        self.db.executescript("""
            CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, data TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, status TEXT NOT NULL, created REAL NOT NULL, data TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS tracked (id TEXT PRIMARY KEY, data TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY AUTOINCREMENT, at REAL NOT NULL, kind TEXT NOT NULL, subject TEXT, data TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS samples (seq INTEGER PRIMARY KEY AUTOINCREMENT, at REAL NOT NULL, data TEXT NOT NULL);
        """)
        defaults = {"maxRunning": 1, "cpuSlots": max(1, (psutil.cpu_count(logical=False) or 2) - 1),
                    "minFreeMiB": 512, "minCommitFreeMiB": 512, "minDiskFreeMiB": 2048,
                    "maxCpuPercent": 85, "intervalSeconds": 5, "sampleRetention": 720,
                    "reservationSeconds": 120, "tempPath": "D:/tmp" if os.name == "nt" else "/tmp",
                    "legacyPath": None}
        self.db.execute("INSERT OR IGNORE INTO meta VALUES ('config', ?)", (json_text(defaults),))

    def close(self):
        self.db.close()

    @contextlib.contextmanager
    def transaction(self):
        self.db.execute("BEGIN IMMEDIATE")
        try:
            yield
            self.db.execute("COMMIT")
        except BaseException:
            self.db.execute("ROLLBACK")
            raise

    def get(self, key, default=None):
        row = self.db.execute("SELECT data FROM meta WHERE key=?", (key,)).fetchone()
        return json.loads(row[0]) if row else default

    def put(self, key, data):
        self.db.execute("INSERT INTO meta VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET data=excluded.data", (key, json_text(data)))

    def event(self, kind, subject=None, **data):
        data.setdefault("driven_by", "agent")
        data.setdefault("actor", "resource-queue")
        self.db.execute("INSERT INTO events(at,kind,subject,data) VALUES (?,?,?,?)", (time.time(), kind, subject, json_text(data)))

    def jobs(self, unfinished=False):
        query = "SELECT data FROM jobs"
        if unfinished:
            query += " WHERE status NOT IN ('completed','failed','cancelled')"
        return [json.loads(row[0]) for row in self.db.execute(query + " ORDER BY created,id")]

    def job(self, job_id):
        row = self.db.execute("SELECT data FROM jobs WHERE id=?", (job_id,)).fetchone()
        if not row:
            raise ValueError("unknown job: " + job_id)
        return json.loads(row[0])

    def scheduling_jobs(self):
        jobs = self.jobs(unfinished=True)
        needed = {dep for j in jobs for dep in j["dependsOn"]} - {j["id"] for j in jobs}
        for dep in needed:
            row = self.db.execute("SELECT id,status FROM jobs WHERE id=?", (dep,)).fetchone()
            if row:
                jobs.append({"id": row[0], "status": row[1]})
        return jobs

    def save_job(self, job):
        job["updatedAt"] = time.time()
        self.db.execute("UPDATE jobs SET status=?,data=? WHERE id=?", (job["status"], json_text(job), job["id"]))

    def events(self, limit=20):
        return [{"seq": r[0], "at": r[1], "kind": r[2], "subject": r[3], **json.loads(r[4])}
                for r in self.db.execute("SELECT seq,at,kind,subject,data FROM events ORDER BY seq DESC LIMIT ?", (limit,))][::-1]


def integer(value, name, low=0, high=1000000):
    if type(value) is not int or not low <= value <= high:
        raise ValueError(f"{name} must be an integer in [{low}, {high}]")
    return value


def configure(store, updates):
    config = store.get("config")
    if set(updates) - set(config):
        raise ValueError("unknown policy keys: " + ",".join(set(updates) - set(config)))
    config.update(updates)
    for key in set(config) - {"legacyPath", "tempPath"}:
        integer(config[key], key, 1 if key in {"cpuSlots", "maxRunning", "intervalSeconds", "sampleRetention", "reservationSeconds"} else 0)
    if not 1 <= config["maxCpuPercent"] <= 100 or config["intervalSeconds"] > 60:
        raise ValueError("maxCpuPercent must be 1..100; intervalSeconds must be 1..60")
    config["tempPath"] = str(Path(config["tempPath"]).resolve())
    if os.name == "nt" and Path(config["tempPath"]).drive.upper() != "D:":
        raise ValueError("Windows temporary output must be on D:")
    Path(config["tempPath"]).mkdir(parents=True, exist_ok=True)
    if config["legacyPath"]:
        config["legacyPath"] = str(Path(config["legacyPath"]).resolve())
    with store.transaction():
        store.put("config", config)
        store.event("configured", policy=config)
    return config


def enqueue(store, spec):
    job_id = spec.get("id", "")
    if not isinstance(job_id, str) or not ID_PATTERN.fullmatch(job_id):
        raise ValueError("id must be 1..120 ASCII letters, digits, dots, underscores or hyphens")
    if not isinstance(spec.get("owner"), str) or not spec["owner"].strip():
        raise ValueError("owner is required")
    argv = spec.get("argv")
    if argv is not None and (not isinstance(argv, list) or not argv or any(not isinstance(a, str) or not a or "\0" in a for a in argv)):
        raise ValueError("argv must be a nonempty string array")
    cwd = str(Path(spec.get("cwd", os.getcwd())).resolve())
    if not Path(cwd).is_dir():
        raise ValueError("cwd must exist")
    resources = {"memoryMiB": 256, "commitMiB": 256, "cpuSlots": 1, "diskMiB": 64, "heavy": True, "exclusive": []}
    if set(spec.get("resources", {})) - set(resources):
        raise ValueError("unknown resource keys")
    resources.update(spec.get("resources", {}))
    for key in ("memoryMiB", "commitMiB", "cpuSlots", "diskMiB"):
        integer(resources[key], key, 1 if key == "cpuSlots" else 0)
    if type(resources["heavy"]) is not bool or not isinstance(resources["exclusive"], list) or any(not isinstance(k, str) or not k for k in resources["exclusive"]):
        raise ValueError("heavy must be boolean; exclusive must be a string array")
    dependencies = spec.get("dependsOn", [])
    if not isinstance(dependencies, list) or any(not isinstance(d, str) or not ID_PATTERN.fullmatch(d) or d == job_id for d in dependencies):
        raise ValueError("dependsOn must contain other job ids")
    bindings = []
    for binding in spec.get("bindings", []):
        binding = {"path": binding} if isinstance(binding, str) else dict(binding)
        binding["path"] = str(Path(binding["path"]).resolve())
        if "sha256" not in binding:
            binding["sha256"] = digest(binding["path"])
        if not re.fullmatch(r"[a-fA-F0-9]{64}", binding["sha256"]):
            raise ValueError("binding sha256 must contain 64 hex characters")
        bindings.append(binding)
    errors = frozen_errors(bindings)
    if errors:
        raise ValueError(json_text(errors))
    now = time.time()
    job = {"id": job_id, "owner": spec["owner"], "threadId": spec.get("threadId"), "title": spec.get("title", job_id),
           "argv": argv, "cwd": cwd, "resources": resources, "dependsOn": dependencies,
           "priority": integer(spec.get("priority", 5), "priority", 0, 9),
           "maxSeconds": integer(spec.get("maxSeconds", 3600), "maxSeconds", 1, 604800),
           "bindings": bindings, "status": "queued", "createdAt": now, "updatedAt": now,
           "driven_by": "agent", "processes": [], "peaks": {}, "waitReasons": []}
    for field in ("taskId", "claimWorktree", "untrackedReason", "executionCandidate"):
        if spec.get(field):
            job[field] = spec[field]
    policy = store.get("workflow")
    if policy:
        if not argv:
            raise ValueError("managed workflow requires argv; submit the command instead of attaching it later")
        owner, errors = workflow_control.binding(job, policy)
        if errors:
            raise ValueError(json_text(errors))
        job.update(owner)
        workflow_control.controls(job, policy, store.path / "runs" / job_id)
    job["commandDigest"] = hashlib.sha256(json_text({k: job[k] for k in ("argv", "cwd", "bindings")}).encode()).hexdigest()
    with store.transaction():
        try:
            store.db.execute("INSERT INTO jobs VALUES (?,?,?,?)", (job_id, "queued", now, json_text(job)))
        except sqlite3.IntegrityError:
            raise ValueError("job id already exists; use a new identity for another attempt") from None
        store.event("enqueued", job_id, owner=job["owner"], commandDigest=job["commandDigest"])
    return job


def admission(job, jobs, snapshot, legacy, config):
    reasons = list(snapshot["errors"]) + list(legacy["errors"]) + frozen_errors(job["bindings"])
    if snapshot.get("_workflow"):
        control = snapshot["_workflow"]
        reasons += workflow_control.admission(job, control["policy"], control["facts"], snapshot["memory"])
    if legacy["active"]:
        reasons.append({"code": "central_window_active", "owner": legacy.get("owner")})
    by_id = {j["id"]: j for j in jobs}
    for dependency in job["dependsOn"]:
        if by_id.get(dependency, {}).get("status") != "completed":
            reasons.append({"code": "dependency_unfinished", "jobId": dependency, "status": by_id.get(dependency, {}).get("status", "missing")})
    active = [j for j in jobs if j["status"] in ACTIVE and j["id"] != job["id"]]
    if len(active) >= config["maxRunning"]:
        reasons.append({"code": "running_slots", "used": len(active), "limit": config["maxRunning"]})
    slots = sum(j["resources"]["cpuSlots"] for j in active)
    if slots + job["resources"]["cpuSlots"] > config["cpuSlots"]:
        reasons.append({"code": "cpu_slots", "used": slots, "requested": job["resources"]["cpuSlots"], "limit": config["cpuSlots"]})
    if snapshot["cpuPercent"] > config["maxCpuPercent"]:
        reasons.append({"code": "cpu_pressure", "actual": snapshot["cpuPercent"], "limit": config["maxCpuPercent"]})
    held = {lock for j in active for lock in j["resources"]["exclusive"]}
    if held & set(job["resources"]["exclusive"]):
        reasons.append({"code": "exclusive_resource", "names": sorted(held & set(job["resources"]["exclusive"]))})
    active_trees = {j["id"]: members(j.get("root"), j.get("processes", []), snapshot["_processes"]) for j in active}
    owned = {p["pid"] for tree in active_trees.values() for p in tree}
    external_heavy = [p["pid"] for p in snapshot["_processes"].values() if p["heavy"] and p["pid"] not in owned]
    if job["resources"]["heavy"] and (external_heavy or any(j["resources"]["heavy"] for j in active)):
        reasons.append({"code": "heavy_slot", "externalPids": external_heavy, "activeJobs": [j["id"] for j in active if j["resources"]["heavy"]]})
    memory = sum(max(0, j["resources"]["memoryMiB"] - sum(p["rssBytes"] for p in active_trees[j["id"]]) / MIB) for j in active)
    commit = sum(max(0, j["resources"]["commitMiB"] - sum(p.get("commitBytes", p["rssBytes"]) for p in active_trees[j["id"]]) / MIB) for j in active)
    checks = [("physical_memory", snapshot["memory"]["freeBytes"], memory + job["resources"]["memoryMiB"] + config["minFreeMiB"]),
              ("commit_headroom", snapshot["memory"]["commitFreeBytes"], commit + job["resources"]["commitMiB"] + config["minCommitFreeMiB"])]
    disk = snapshot["disks"].get(str(Path(config["tempPath"]).resolve()))
    if disk:
        checks.append(("disk_headroom", disk["freeBytes"], sum(j["resources"]["diskMiB"] for j in active) + job["resources"]["diskMiB"] + config["minDiskFreeMiB"]))
    for code, actual, required in checks:
        if actual < required * MIB:
            reasons.append({"code": code, "availableMiB": round(actual / MIB, 3), "requiredMiB": round(required, 3)})
    return reasons


def managed_probe(store, config):
    result = probe(config)
    policy = store.get("workflow")
    if policy:
        try:
            result["_workflow"] = {"policy": policy, "facts": workflow_control.snapshot(policy)}
        except (OSError, ValueError, KeyError, sqlite3.Error) as error:
            result["errors"].append({"code": "workflow_unavailable", "detail": str(error)})
    return result


def reserve(store, job_id=None):
    config = store.get("config")
    # BEGIN IMMEDIATE covers the fresh probe and reservation, so readers cannot double-admit.
    with store.transaction():
        snapshot, legacy = managed_probe(store, config), legacy_state(config["legacyPath"])
        jobs = store.scheduling_jobs()
        queued = sorted((j for j in jobs if j["status"] == "queued"), key=lambda j: (j["priority"], j["createdAt"], j["id"]))
        if job_id:
            selected = store.job(job_id)
            if selected["status"] != "queued":
                raise ValueError("job has already been claimed: " + selected["status"])
            for higher in queued:
                if higher["id"] == selected["id"]:
                    break
                if not admission(higher, jobs, snapshot, legacy, config):
                    reasons = admission(selected, jobs, snapshot, legacy, config)
                    reasons.append({"code": "higher_priority_queued", "jobId": higher["id"], "priority": higher["priority"]})
                    selected["waitReasons"] = reasons
                    store.save_job(selected)
                    return {"reserved": False, "waiting": [{"id": selected["id"], "reasons": reasons}],
                            "reason": "blocked_by_higher_priority_queued_job"}
            candidates = [selected]
        else:
            candidates = queued
        waiting = []
        for job in candidates:
            if job["status"] != "queued":
                raise ValueError("job has already been claimed: " + job["status"])
            reasons = admission(job, jobs, snapshot, legacy, config)
            if reasons:
                job["waitReasons"] = reasons
                store.save_job(job)
                waiting.append({"id": job["id"], "reasons": reasons})
                continue
            if snapshot.get("_workflow"):
                owner, _ = workflow_control.binding(job, snapshot["_workflow"]["policy"], snapshot["_workflow"]["facts"]["nodes"])
                job.update(owner)
            job.update(status="reserved", leaseToken=uuid.uuid4().hex, reservedAt=time.time(), waitReasons=[])
            store.save_job(job)
            store.event("reserved", job["id"], owner=job["owner"], resources=job["resources"], bypassed=[w["id"] for w in waiting])
            return {"reserved": True, "jobId": job["id"], "leaseToken": job["leaseToken"], "bypassed": waiting}
        return {"reserved": False, "waiting": waiting, "reason": "no_runnable_job"}


def check_token(job, token):
    if not token or job.get("leaseToken") != token:
        raise ValueError("lease token mismatch")


def track(store, tracked_id, pid, owner, thread_id=None, created=None):
    if not ID_PATTERN.fullmatch(tracked_id):
        raise ValueError("invalid tracking id")
    current = identity(pid)
    if created is not None and not matches(current, {"pid": pid, "createdAt": created}):
        raise ValueError("PID creation time changed")
    record = {"id": tracked_id, "owner": owner, "threadId": thread_id, "identity": current,
              "status": "running", "processes": [], "peaks": {}, "driven_by": "agent"}
    with store.transaction():
        try:
            store.db.execute("INSERT INTO tracked VALUES (?,?)", (tracked_id, json_text(record)))
        except sqlite3.IntegrityError:
            raise ValueError("tracking id already exists") from None
        store.event("process_tracked", tracked_id, owner=owner, identity=current)
    return record


def attach(store, job_id, token, pid, created):
    if store.get("workflow"):
        raise ValueError("managed workflow does not accept externally launched commands; use submit")
    with store.transaction():
        job = store.job(job_id)
        check_token(job, token)
        if job["status"] != "reserved" or job.get("supervisor"):
            raise ValueError("attach requires an unstarted reservation")
        current = identity(pid)
        if not matches(current, {"pid": pid, "createdAt": created}):
            raise ValueError("PID creation time changed")
        job.update(status="running", root=current, managed=False, startedAt=time.time())
        store.save_job(job)
        store.event("process_attached", job_id, identity=current)
    return public_job(job)


def public_job(job):
    return {k: v for k, v in job.items() if k != "leaseToken"}


def wait_signature(reasons):
    return [{k: r[k] for k in ("code", "path", "jobId", "status", "names", "owner", "externalPids") if k in r} for r in reasons]


def receipt_path(store, job):
    return store.path / "runs" / job["id"] / "receipt.json"


def recoverable_receipt(store, job, receipt):
    if not isinstance(receipt, dict) or receipt.get("status") not in {"completed", "failed"}:
        return False
    if any(receipt.get(key) != expected for key, expected in
           (("jobId", job["id"]), ("commandDigest", job["commandDigest"]), ("leaseToken", job.get("leaseToken")),
            ("actor", job["owner"]), ("driven_by", "agent"), ("treeExited", True))):
        return False
    if job.get("root") and not matches(receipt.get("root"), job["root"]):
        return False
    if receipt["status"] == "completed" and (receipt.get("exitCode") != 0 or receipt.get("commandStarted") is not True
                                               or receipt.get("sourceUnchanged") is not True or receipt.get("budgetExceeded") or receipt.get("error")):
        return False
    if receipt.get("commandStarted"):
        logs = receipt.get("logs", {})
        if set(logs) != {"stdout.log", "stderr.log"}:
            return False
        for name, log in logs.items():
            if Path(log.get("path", "")).resolve() != (receipt_path(store, job).parent / name).resolve():
                return False
        if frozen_errors(list(logs.values())):
            return False
    if job.get("resourceControl"):
        try:
            if not verify_resource_receipt(receipt, job)["verified"]:
                return False
        except (OSError, ValueError, KeyError, TypeError, sqlite3.Error):
            return False
    return True


def sample(store):
    config = store.get("config")
    snapshot, legacy = managed_probe(store, config), legacy_state(config["legacyPath"])
    with store.transaction():
        jobs = store.jobs(unfinished=True)
        for job in jobs:
            if job["status"] not in ACTIVE:
                continue
            tree = members(job.get("root"), job.get("processes", []), snapshot["_processes"])
            update_observation(job, tree)
            problem = None
            if job["status"] == "reserved" and time.time() - job["reservedAt"] > config["reservationSeconds"]:
                problem = "reservation_expired_requires_reconciliation"
            elif job.get("startedAt") and time.time() - job["startedAt"] > job["maxSeconds"]:
                problem = "elapsed_budget_exceeded"
            elif job.get("managed") and not alive(job.get("supervisor")):
                path = receipt_path(store, job)
                if path.exists():
                    try:
                        receipt = read_json(path)
                    except (ValueError, OSError):
                        receipt = None
                    if recoverable_receipt(store, job, receipt) and not tree:
                        job.update(status=receipt["status"], receiptPath=str(path), receiptSha256=digest(path), exitCode=receipt["exitCode"])
                        store.event("receipt_recovered", job["id"], receiptSha256=job["receiptSha256"])
                    else:
                        problem = "receipt_unreadable" if receipt is None else "receipt_mismatch"
                else:
                    problem = "supervisor_exited_without_receipt"
            elif job.get("root") and not tree:
                problem = "process_exited_result_unknown"
            if problem and job.get("attentionReason") != problem:
                job.update(status="attention", attentionReason=problem)
                store.event("attention", job["id"], reason=problem)
            store.save_job(job)
        for row in store.db.execute("SELECT id,data FROM tracked").fetchall():
            record = json.loads(row[1])
            tree = members(record["identity"], record["processes"], snapshot["_processes"])
            update_observation(record, tree)
            if not tree and record["status"] == "running":
                record.update(status="exited_unknown", observedExitedAt=time.time(), exitCode=None)
                store.event("tracked_process_exited", record["id"], exitCode=None)
            store.db.execute("UPDATE tracked SET data=? WHERE id=?", (json_text(record), row[0]))
        jobs = store.scheduling_jobs()
        for job in jobs:
            if job["status"] == "queued":
                reasons = admission(job, jobs, snapshot, legacy, config)
                if reasons != job["waitReasons"]:
                    if wait_signature(reasons) != wait_signature(job["waitReasons"]):
                        store.event("admission_changed", job["id"], reasons=reasons)
                    job["waitReasons"] = reasons
                    store.save_job(job)
        source_key = {k: legacy.get(k) for k in ("centralSha256", "queueSha256", "errors")}
        if source_key != store.get("legacyVersion"):
            store.event("legacy_observed", revision=legacy.get("revision"), **source_key)
            store.put("legacyVersion", source_key)
        heavy = [p for p in snapshot["_processes"].values() if p["heavy"]]
        for request in legacy["requests"]:
            reasons = list(request["bindingErrors"])
            if legacy["active"]:
                reasons.append({"code": "central_window_active", "owner": legacy.get("owner")})
            for code, actual, required in (("physical_memory", snapshot["memory"]["freeBytes"], request["minimumFreeBytes"]),
                                           ("commit_headroom", snapshot["memory"]["commitFreeBytes"], request["minimumCommitFreeBytes"])):
                if actual < required:
                    reasons.append({"code": code, "availableMiB": round(actual / MIB, 3), "requiredMiB": round(required / MIB, 3)})
            if request["requireNoHeavy"] and heavy:
                reasons.append({"code": "external_heavy", "pids": [p["pid"] for p in heavy]})
            request["waitReasons"] = reasons
        resources = {k: v for k, v in snapshot.items() if not k.startswith("_")}
        resources["heavyProcesses"] = heavy
        resources["topProcesses"] = sorted(snapshot["_processes"].values(), key=lambda p: p["rssBytes"], reverse=True)[:10]
        result = {"schemaVersion": 1, "driven_by": "agent", "actor": "resource-queue", "observedAt": snapshot["observedAt"],
                  "observedAtISO": datetime.fromtimestamp(snapshot["observedAt"], timezone.utc).isoformat(),
                  "validUntil": snapshot["observedAt"] + max(15, config["intervalSeconds"] * 3),
                  "statePath": str(store.path), "policy": config, "monitor": store.get("monitor"), "resources": resources,
                  "jobs": [public_job(j) for j in store.jobs(unfinished=True)],
                  "tracked": [json.loads(r[0]) for r in store.db.execute("SELECT data FROM tracked")],
                  "legacy": legacy, "recentEvents": store.events(8)}
        owned = {p["pid"] for j in jobs if j["status"] in ACTIVE
                 for p in members(j.get("root"), j.get("processes", []), snapshot["_processes"])}
        result["workflow"] = {"enabled": bool(store.get("workflow")),
                              "unmanagedHeavyProcesses": [p for p in heavy if p["pid"] not in owned]}
        store.put("snapshot", result)
        store.db.execute("INSERT INTO samples(at,data) VALUES (?,?)", (snapshot["observedAt"], json_text(resources)))
        store.db.execute("DELETE FROM samples WHERE seq <= (SELECT COALESCE(MAX(seq),0)-? FROM samples)", (config["sampleRetention"],))
    atomic_json(store.path / "processes.json", {"observedAt": snapshot["observedAt"], "processes": list(snapshot["_processes"].values())})
    atomic_json(store.path / "status.json", result)
    return result


class WindowsJob:
    """Observe every descendant, including children whose parent exits between samples."""
    def __init__(self):
        from ctypes import wintypes
        self.kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        self.kernel.CreateJobObjectW.argtypes = [ctypes.c_void_p, wintypes.LPCWSTR]
        self.kernel.CreateJobObjectW.restype = wintypes.HANDLE
        self.kernel.AssignProcessToJobObject.argtypes = [wintypes.HANDLE, wintypes.HANDLE]
        self.kernel.AssignProcessToJobObject.restype = wintypes.BOOL
        self.kernel.QueryInformationJobObject.argtypes = [wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD, ctypes.c_void_p]
        self.kernel.QueryInformationJobObject.restype = wintypes.BOOL
        self.kernel.CloseHandle.argtypes = [wintypes.HANDLE]
        self.handle = self.kernel.CreateJobObjectW(None, None)
        if not self.handle:
            raise ctypes.WinError(ctypes.get_last_error())

    def assign(self, process):
        if not self.kernel.AssignProcessToJobObject(self.handle, int(process._handle)):
            raise ctypes.WinError(ctypes.get_last_error())

    def pids(self):
        capacity = 64
        while capacity <= 65536:
            buffer = ctypes.create_string_buffer(8 + capacity * ctypes.sizeof(ctypes.c_size_t))
            if self.kernel.QueryInformationJobObject(self.handle, 3, buffer, len(buffer), None):
                count = ctypes.c_ulong.from_buffer(buffer, 4).value
                return list((ctypes.c_size_t * count).from_buffer(buffer, 8))
            if ctypes.get_last_error() != 234:
                raise ctypes.WinError(ctypes.get_last_error())
            capacity *= 2
        raise ValueError("process tree exceeds 65536 members")

    def close(self):
        if self.handle:
            self.kernel.CloseHandle(self.handle)
            self.handle = None


def background_options():
    return {"creationflags": subprocess.CREATE_NO_WINDOW | subprocess.CREATE_NEW_PROCESS_GROUP} if os.name == "nt" else {"start_new_session": True}


def launch(store, job_id=None):
    result = reserve(store, job_id)
    if not result["reserved"]:
        return result
    job = store.job(result["jobId"])
    if not job["argv"]:
        return {**result, "nextAction": "attach an externally started process using the lease token"}
    run_dir = store.path / "runs" / job["id"]
    run_dir.mkdir(parents=True, exist_ok=True)
    with (run_dir / "supervisor.log").open("ab") as log:
        try:
            process = subprocess.Popen([sys.executable, "-X", "utf8", "-B", str(Path(__file__).resolve()), "--state", str(store.path),
                                        "_worker", job["id"], "--token", result["leaseToken"]], stdout=log, stderr=log, stdin=subprocess.DEVNULL, **background_options())
        except OSError as error:
            with store.transaction():
                job = store.job(job["id"])
                job.update(status="failed", attentionReason="supervisor_launch_failed")
                store.save_job(job)
                store.event("launch_failed", job["id"], detail=str(error))
            raise
    return {**result, "supervisorPid": process.pid, "runPath": str(run_dir)}


def worker(store, job_id, token):
    config = store.get("config")
    run_dir = store.path / "runs" / job_id
    run_dir.mkdir(parents=True, exist_ok=True)
    with store.transaction():
        job = store.job(job_id)
        check_token(job, token)
        if job["status"] != "reserved" or job.get("supervisor"):
            raise ValueError("reservation has already been consumed")
        reasons = admission(job, store.scheduling_jobs(), managed_probe(store, config), legacy_state(config["legacyPath"]), config)
        if reasons:
            job.update(status="failed", waitReasons=reasons, attentionReason="prelaunch_admission_changed")
            atomic_json(run_dir / "receipt.json", {"jobId": job_id, "commandDigest": job["commandDigest"], "leaseToken": token,
                                                  "actor": job["owner"], "driven_by": "agent", "status": "failed", "commandStarted": False, "exitCode": None, "treeExited": True, "endedAt": time.time(), "reasons": reasons})
            job.update(receiptPath=str(run_dir / "receipt.json"), receiptSha256=digest(run_dir / "receipt.json"), exitCode=None)
            store.save_job(job)
            store.event("unstarted_return", job_id, reasons=reasons, receiptSha256=job["receiptSha256"])
            return
        if store.get("workflow"):
            job["resourceControl"] = workflow_control.controls(job, store.get("workflow"), run_dir)
        job.update(status="launching", managed=True, supervisor=identity(os.getpid()))
        store.save_job(job)
    env = dict(os.environ, TEMP=config["tempPath"], TMP=config["tempPath"], TMPDIR=config["tempPath"],
               RESOURCE_QUEUE_JOB_ID=job_id, RESOURCE_QUEUE_STATE=str(store.path), RESOURCE_QUEUE_LEASE_TOKEN=token)
    windows_job, process, started = None, None, False
    exit_code, failure, budget_exceeded = None, None, False
    try:
        with (run_dir / "stdout.log").open("xb") as stdout, (run_dir / "stderr.log").open("xb") as stderr:
            if os.name == "nt":
                windows_job = WindowsJob()
            options = background_options()
            if os.name == "nt":
                options["creationflags"] |= 0x00000004  # CREATE_SUSPENDED: assign the Job Object before any command runs.
            argv = job.get("resourceControl", {}).get("launchArgv", job["argv"])
            process = subprocess.Popen(argv, cwd=job["cwd"], env=env, stdin=subprocess.DEVNULL, stdout=stdout, stderr=stderr, **options)
            root = identity(process.pid)
            if windows_job:
                windows_job.assign(process)
            with store.transaction():
                job = store.job(job_id)
                job.update(root=root, startedAt=time.time(), status="running")
                store.save_job(job)
                store.event("command_started", job_id, root=root, commandDigest=job["commandDigest"])
            if windows_job:
                psutil.Process(process.pid).resume()
            started = True
            while True:
                snapshot = probe(config)
                job_pids = windows_job.pids() if windows_job else []
                tree = members(root, job.get("processes", []), snapshot["_processes"], job_pids)
                with store.transaction():
                    job = store.job(job_id)
                    update_observation(job, tree)
                    if time.time() - job["startedAt"] > job["maxSeconds"]:
                        budget_exceeded = True
                        if job.get("attentionReason") != "elapsed_budget_exceeded":
                            job.update(status="attention", attentionReason="elapsed_budget_exceeded")
                            store.event("attention", job_id, reason="elapsed_budget_exceeded")
                    store.save_job(job)
                exit_code = process.poll()
                if exit_code is not None and not tree and not job_pids:
                    break
                time.sleep(0.5)
    except Exception as error:
        failure = str(error)
        if process and not started:
            # Only the tool's own suspended, unstarted command can be terminated here.
            process.terminate()
            process.wait(timeout=10)
        elif started:
            with store.transaction():
                job = store.job(job_id)
                job.update(status="attention", attentionReason="supervisor_observation_failed")
                store.save_job(job)
                store.event("attention", job_id, reason="supervisor_observation_failed", detail=failure)
            return
    finally:
        if windows_job:
            windows_job.close()  # No kill-on-close or resource-recovery termination policy.
    with store.transaction():
        job = store.job(job_id)
        errors = frozen_errors(job["bindings"])
        status = "completed" if started and exit_code == 0 and not failure and not budget_exceeded and not errors else "failed"
        receipt = {"schemaVersion": 1, "jobId": job_id, "actor": job["owner"], "driven_by": "agent", "leaseToken": token,
                   "commandDigest": job["commandDigest"], "commandStarted": started, "status": status,
                   "startedAt": job.get("startedAt"), "endedAt": time.time(), "exitCode": exit_code,
                   "treeExited": True, "root": job.get("root"), "processes": job.get("processes", []), "peaks": job["peaks"],
                   "budgetExceeded": budget_exceeded, "sourceUnchanged": not errors, "bindingErrors": errors, "error": failure,
                   "logs": {name: {"path": str(run_dir / name), "sha256": digest(run_dir / name)}
                            for name in ("stdout.log", "stderr.log") if (run_dir / name).exists()}}
        if job.get("resourceControl"):
            control = workflow_control.receipt_result(job, receipt, digest)
            if not control["verified"]:
                status = "attention"
                receipt["status"] = status
                job["attentionReason"] = "resource_reclamation_unverified"
            elif control.get("exitCode") != 0 or control.get("status") not in {"released", "reconciled"}:
                status = "failed"
                receipt["status"] = status
        atomic_json(run_dir / "receipt.json", receipt)
        job.update(status=status, exitCode=exit_code, receiptPath=str(run_dir / "receipt.json"), receiptSha256=digest(run_dir / "receipt.json"))
        store.save_job(job)
        store.event("command_finished", job_id, status=status, exitCode=exit_code, receiptSha256=job["receiptSha256"])


def finish(store, job_id, token, path):
    if store.get("workflow"):
        raise ValueError("managed workflow accepts only worker receipts with verified Task Forest reclamation")
    receipt = read_json(path)
    with store.transaction():
        job = store.job(job_id)
        check_token(job, token)
        if job["status"] not in ACTIVE:
            raise ValueError("job is already terminal")
        if receipt.get("jobId") != job_id or receipt.get("commandDigest") != job["commandDigest"] or receipt.get("driven_by") != "agent" or receipt.get("actor") != job["owner"] or type(receipt.get("exitCode")) is not int:
            raise ValueError("receipt must bind jobId, commandDigest, agent actor and integer exitCode")
        if alive(job.get("supervisor")):
            raise ValueError("supervisor is still running")
        snapshot = probe(store.get("config"))
        if members(job.get("root"), job.get("processes", []), snapshot["_processes"]):
            raise ValueError("process tree is still running")
        if frozen_errors(job["bindings"]):
            raise ValueError("frozen source bindings changed")
        job.update(status="completed" if receipt["exitCode"] == 0 else "failed", exitCode=receipt["exitCode"],
                   receiptPath=str(Path(path).resolve()), receiptSha256=digest(path))
        store.save_job(job)
        store.event("receipt_attached", job_id, status=job["status"], receiptSha256=job["receiptSha256"])
    return public_job(job)


@contextlib.contextmanager
def monitor_lock(store):
    with (store.path / "monitor.lock").open("a+b") as stream:
        if stream.tell() == 0:
            stream.write(b"0")
            stream.flush()
        stream.seek(0)
        if os.name == "nt":
            import msvcrt
            msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
        else:
            import fcntl
            fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
        try:
            yield
        finally:
            stream.seek(0)
            if os.name == "nt":
                msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(stream, fcntl.LOCK_UN)


def watch(store, dispatch=False, interval=None):
    with monitor_lock(store):
        generation = uuid.uuid4().hex
        monitor = {**identity(os.getpid()), "generation": generation, "dispatch": dispatch,
                   "startedAt": time.time(), "status": "running"}
        with store.transaction():
            store.put("monitor", monitor)
            store.event("monitor_started", identity=monitor)
        try:
            while store.get("stopMonitor") != generation:
                cycle_started = time.monotonic()
                try:
                    sample(store)
                    if dispatch:
                        launch(store)
                    with store.transaction():
                        monitor["heartbeatAt"] = time.time()
                        store.put("monitor", monitor)
                except (OSError, ValueError, KeyError, TypeError, sqlite3.Error, psutil.Error) as error:
                    with store.transaction():
                        store.event("monitor_error", detail=str(error))
                deadline = cycle_started + (interval or store.get("config")["intervalSeconds"])
                while time.monotonic() < deadline and store.get("stopMonitor") != generation:
                    time.sleep(0.2)
        finally:
            with store.transaction():
                monitor.update(status="stopped", stoppedAt=time.time())
                store.put("monitor", monitor)
                store.event("monitor_stopped", generation=generation)
                last = store.get("snapshot")
                if last:
                    last["monitor"] = monitor
                    store.put("snapshot", last)
            if last:
                atomic_json(store.path / "status.json", last)


def start_monitor(store, dispatch=False, interval=None):
    existing = store.get("monitor")
    if existing and existing.get("status") == "running" and alive(existing):
        return {"started": False, "reason": "already_running", "monitor": existing}
    before = existing.get("generation") if existing else None
    args = [sys.executable, "-X", "utf8", "-B", str(Path(__file__).resolve()), "--state", str(store.path), "watch"]
    if dispatch:
        args.append("--dispatch")
    if interval:
        args.extend(["--interval", str(interval)])
    with (store.path / "monitor.log").open("ab") as log:
        process = subprocess.Popen(args, stdout=log, stderr=log, stdin=subprocess.DEVNULL, **background_options())
    for _ in range(100):
        monitor = store.get("monitor")
        if monitor and monitor.get("generation") != before and alive(monitor):
            return {"started": monitor["pid"] == process.pid, "monitor": monitor, "statusPath": str(store.path / "status.json")}
        if process.poll() is not None:
            raise ValueError("monitor failed to start; read " + str(store.path / "monitor.log"))
        time.sleep(0.05)
    raise ValueError("monitor startup not yet observed; inspect the existing PID before another start")


class Parser(argparse.ArgumentParser):
    def error(self, message):
        raise ValueError(message)


def main():
    default_state = os.environ.get("RESOURCE_QUEUE_STATE", "D:/ClawX-acceptance/resource-queue" if os.name == "nt" else str(Path.cwd() / ".agent-workbench/resource-queue"))
    parser = Parser(description=__doc__)
    parser.add_argument("--state", default=default_state)
    commands = parser.add_subparsers(dest="command", required=True)
    init = commands.add_parser("init")
    init.add_argument("--legacy")
    init.add_argument("--policy")
    status = commands.add_parser("status")
    status.add_argument("--refresh", action="store_true")
    commands.add_parser("sample")
    jobs = commands.add_parser("jobs")
    jobs.add_argument("--all", action="store_true")
    inspect = commands.add_parser("inspect")
    inspect.add_argument("id")
    events = commands.add_parser("events")
    events.add_argument("--limit", type=int, default=20)
    processes = commands.add_parser("processes")
    processes.add_argument("--limit", type=int, default=30)
    processes.add_argument("--name")
    add = commands.add_parser("enqueue")
    add.add_argument("--file", required=True)
    submit = commands.add_parser("submit", help="Bind and enqueue one command; the monitor owns waiting and execution")
    submit.add_argument("--id")
    submit.add_argument("--session-id", default=os.environ.get("CODEX_SESSION_ID"))
    submit.add_argument("--worktree", required=True)
    submit.add_argument("--task-id")
    submit.add_argument("--untracked-reason")
    submit.add_argument("--memory-mib", type=int, required=True)
    submit.add_argument("--disk-mib", type=int, default=64)
    submit.add_argument("--priority", type=int, default=5)
    submit.add_argument("--max-seconds", type=int, default=3600)
    submit.add_argument("--bind", action="append", default=[])
    submit.add_argument("--depends-on", action="append", default=[])
    submit.add_argument("argv", nargs=argparse.REMAINDER)
    work = commands.add_parser("work", help="Read execution facts and changes for a session")
    work.add_argument("--session-id")
    work.add_argument("--task-id")
    work.add_argument("--after", type=int, default=0)
    work.add_argument("--wait-seconds", type=int, default=0)
    for name in ("reserve", "run", "cancel"):
        command = commands.add_parser(name)
        command.add_argument("id")
        if name == "cancel":
            command.add_argument("--token")
    commands.add_parser("run-next")
    attaching = commands.add_parser("attach")
    attaching.add_argument("id")
    attaching.add_argument("--token", required=True)
    attaching.add_argument("--pid", type=int, required=True)
    attaching.add_argument("--created", type=float, required=True)
    finishing = commands.add_parser("finish")
    finishing.add_argument("id")
    finishing.add_argument("--token", required=True)
    finishing.add_argument("--receipt", required=True)
    tracking = commands.add_parser("track")
    tracking.add_argument("--id", required=True)
    tracking.add_argument("--pid", type=int, required=True)
    tracking.add_argument("--created", type=float)
    tracking.add_argument("--owner", required=True)
    tracking.add_argument("--thread-id")
    for name in ("start", "watch"):
        command = commands.add_parser(name)
        command.add_argument("--dispatch", action="store_true")
        command.add_argument("--interval", type=int)
    commands.add_parser("stop")
    internal = commands.add_parser("_worker")
    internal.add_argument("id")
    internal.add_argument("--token", required=True)
    args = parser.parse_args()
    if getattr(args, "interval", None) is not None and not 1 <= args.interval <= 60:
        raise ValueError("interval must be 1..60 seconds")
    store = Store(args.state)
    try:
        if args.command == "init":
            updates = read_json(args.policy) if args.policy else {}
            if args.legacy:
                updates["legacyPath"] = args.legacy
            result = {"statePath": str(store.path), "policy": configure(store, updates)}
        elif args.command in {"status", "sample"}:
            result = sample(store) if args.command == "sample" or args.refresh or not store.get("snapshot") else store.get("snapshot")
            result["ageSeconds"] = round(time.time() - result["observedAt"], 3)
            result["fresh"] = result["ageSeconds"] <= max(15, store.get("config")["intervalSeconds"] * 3)
            result["monitor"] = store.get("monitor")
            if result["monitor"]:
                result["monitor"]["alive"] = alive(result["monitor"])
        elif args.command == "jobs":
            result = [public_job(j) for j in store.jobs() if args.all or j["status"] not in TERMINAL]
        elif args.command == "inspect":
            result = public_job(store.job(args.id))
        elif args.command == "events":
            result = store.events(integer(args.limit, "limit", 1, 1000))
        elif args.command == "processes":
            result = read_json(store.path / "processes.json") if (store.path / "processes.json").exists() else {"observedAt": None, "processes": []}
            values = result["processes"]
            if args.name:
                values = [p for p in values if args.name.lower() in (p["name"] or "").lower()]
            result["processes"] = sorted(values, key=lambda p: p["rssBytes"], reverse=True)[:integer(args.limit, "limit", 1, 10000)]
        elif args.command == "enqueue":
            result = public_job(enqueue(store, read_json(args.file)))
        elif args.command == "submit":
            argv = args.argv[1:] if args.argv and args.argv[0] == "--" else args.argv
            if not args.session_id or not argv:
                raise ValueError("session-id and a command after -- are required")
            result = public_job(enqueue(store, {"id": args.id or "run-" + uuid.uuid4().hex,
                "owner": "codex/" + args.session_id, "threadId": args.session_id, "taskId": args.task_id,
                "untrackedReason": args.untracked_reason, "cwd": args.worktree, "argv": argv,
                "resources": {"memoryMiB": args.memory_mib, "commitMiB": args.memory_mib, "diskMiB": args.disk_mib},
                "priority": args.priority, "maxSeconds": args.max_seconds, "bindings": args.bind, "dependsOn": args.depends_on}))
        elif args.command == "work":
            deadline = time.monotonic() + min(60, max(0, args.wait_seconds))
            while True:
                result = workflow_view({"state": str(store.path)}, args.session_id, args.task_id, args.after)
                if result["events"] or time.monotonic() >= deadline:
                    break
                time.sleep(min(2, max(0, deadline - time.monotonic())))
        elif args.command == "reserve":
            result = reserve(store, args.id)
        elif args.command in {"run", "run-next"}:
            result = launch(store, args.id if args.command == "run" else None)
        elif args.command == "attach":
            result = attach(store, args.id, args.token, args.pid, args.created)
        elif args.command == "finish":
            result = finish(store, args.id, args.token, args.receipt)
        elif args.command == "track":
            result = track(store, args.id, args.pid, args.owner, args.thread_id, args.created)
        elif args.command == "cancel":
            with store.transaction():
                job = store.job(args.id)
                if job["status"] == "reserved" or (job["status"] == "attention" and job.get("attentionReason") == "reservation_expired_requires_reconciliation"):
                    check_token(job, args.token)
                elif job["status"] != "queued":
                    raise ValueError("cancel only accepts queued or unstarted reserved jobs")
                if job.get("supervisor") or job.get("root"):
                    raise ValueError("job has already started")
                job["status"] = "cancelled"
                store.save_job(job)
                store.event("cancelled", job["id"])
                result = public_job(job)
        elif args.command == "start":
            result = start_monitor(store, args.dispatch, args.interval)
        elif args.command == "watch":
            watch(store, args.dispatch, args.interval)
            result = {"monitor": store.get("monitor")}
        elif args.command == "stop":
            monitor = store.get("monitor")
            with store.transaction():
                if monitor:
                    store.put("stopMonitor", monitor["generation"])
                    store.event("monitor_stop_requested", generation=monitor["generation"])
            result = {"stopRequested": bool(monitor), "monitor": monitor}
        elif args.command == "_worker":
            worker(store, args.id, args.token)
            result = public_job(store.job(args.id))
        print(json_text(result))
    finally:
        store.close()


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8")
    try:
        main()
    except (ValueError, KeyError, TypeError, OSError, sqlite3.Error, psutil.Error) as error:
        print(json_text({"ok": False, "error": str(error)}))
        sys.exit(1)
