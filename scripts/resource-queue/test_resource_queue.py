"""Focused checks with retained, isolated state under D:/tmp on Windows."""

import io
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch
import uuid

import resource_queue as queue


BASE = Path("D:/tmp" if os.name == "nt" else tempfile.gettempdir()).resolve()
BASE.mkdir(parents=True, exist_ok=True)
RUN = BASE / ("resource-queue-tests-" + time.strftime("%Y%m%d-%H%M%S") + "-" + uuid.uuid4().hex[:8])
RUN.mkdir()
SCRIPT = Path(queue.__file__).resolve()


def fake_probe(config, free_mib=8192, processes=None):
    return {"observedAt": time.time(), "cpuPercent": 1, "logicalCpus": 16,
            "memory": {"freeBytes": free_mib * queue.MIB, "commitFreeBytes": 32768 * queue.MIB},
            "disks": {str(Path(config["tempPath"]).resolve()): {"freeBytes": 32768 * queue.MIB}},
            "errors": [], "_processes": processes or {}}


def cli(state, *args):
    result = subprocess.run([sys.executable, "-X", "utf8", "-B", str(SCRIPT), "--state", str(state), *args],
                            capture_output=True, text=True, encoding="utf-8", timeout=20)
    return result.returncode, json.loads(result.stdout), result.stderr


class ResourceQueueTests(unittest.TestCase):
    def setUp(self):
        self.root = RUN / self._testMethodName
        self.root.mkdir()
        self.store = queue.Store(self.root / "state")
        queue.configure(self.store, {"tempPath": str(self.root), "maxCpuPercent": 100,
                                    "minFreeMiB": 0, "minCommitFreeMiB": 0, "minDiskFreeMiB": 0, "cpuSlots": 4})

    def tearDown(self):
        monitor = self.store.get("monitor")
        if monitor:
            with self.store.transaction():
                self.store.put("stopMonitor", monitor["generation"])
            deadline = time.time() + 10
            while queue.alive(monitor) and time.time() < deadline:
                time.sleep(0.1)
        self.store.close()

    def add(self, job_id="one", code="print('ok')", **changes):
        spec = {"id": job_id, "owner": "test-agent", "cwd": str(self.root),
                "argv": [sys.executable, "-c", code], "maxSeconds": 15,
                "resources": {"memoryMiB": 32, "commitMiB": 32, "diskMiB": 1, "heavy": False}}
        spec.update(changes)
        return queue.enqueue(self.store, spec)

    def wait_for(self, job_id, states=queue.TERMINAL, timeout=25):
        deadline = time.time() + timeout
        while time.time() < deadline:
            job = self.store.job(job_id)
            if job["status"] in states:
                return job
            time.sleep(0.1)
        self.fail("job did not settle: " + queue.json_text(self.store.job(job_id)))

    def test_duplicate_ids_and_traversal_are_rejected(self):
        self.add()
        with self.assertRaisesRegex(ValueError, "already exists"):
            self.add()
        with self.assertRaises(ValueError):
            self.add("../escape")
        self.assertEqual(len(self.store.jobs()), 1)

    def test_concurrent_launch_runs_command_once(self):
        marker = self.root / "marker.txt"
        self.add(code=f"from pathlib import Path; import time; Path({str(marker)!r}).open('a').write('once\\n'); time.sleep(1)")
        args = [sys.executable, "-X", "utf8", "-B", str(SCRIPT), "--state", str(self.store.path), "run", "one"]
        processes = [subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, encoding="utf-8") for _ in range(2)]
        outputs = [p.communicate(timeout=20) for p in processes]
        results = [json.loads(o[0]) for o in outputs]
        self.assertEqual(sum(r.get("reserved") is True for r in results), 1, results)
        self.assertEqual(self.wait_for("one")["status"], "completed")
        self.assertEqual(marker.read_text().splitlines(), ["once"])

    def test_explicit_run_cannot_bypass_higher_priority_queued_job(self):
        self.add("high", priority=1)
        self.add("low", priority=9)
        with patch.object(queue, "probe", side_effect=lambda c: fake_probe(c)):
            blocked = queue.reserve(self.store, "low")
            selected = queue.reserve(self.store, "high")
        self.assertFalse(blocked["reserved"])
        self.assertEqual(blocked["reason"], "blocked_by_higher_priority_queued_job")
        self.assertIn("higher_priority_queued", [r["code"] for r in blocked["waiting"][0]["reasons"]])
        self.assertTrue(selected["reserved"])

    def test_explicit_run_may_use_slot_when_higher_priority_is_not_admissible(self):
        self.add("blocked-high", priority=1, resources={"memoryMiB": 16384, "commitMiB": 1, "diskMiB": 1, "heavy": False})
        self.add("low", priority=9, resources={"memoryMiB": 32, "commitMiB": 32, "diskMiB": 1, "heavy": False})
        with patch.object(queue, "probe", side_effect=lambda c: fake_probe(c)):
            allowed = queue.reserve(self.store, "low")
        self.assertTrue(allowed["reserved"], allowed)

    def test_digest_uses_small_bounded_reads(self):
        payload = b"x" * (150 * 1024)
        stream = io.BytesIO(payload)
        reads = []
        original_read = stream.read

        def bounded_read(size=-1):
            reads.append(size)
            return original_read(size)

        stream.read = bounded_read
        with patch.object(Path, "open", return_value=stream):
            self.assertEqual(queue.digest(self.root / "large.bin"), queue.hashlib.sha256(payload).hexdigest())
        self.assertTrue(reads)
        self.assertLessEqual(max(reads), 64 * 1024)

    def test_dependencies_and_exclusive_resources(self):
        queue.configure(self.store, {"maxRunning": 2})
        self.add("first", resources={"memoryMiB": 32, "commitMiB": 32, "diskMiB": 1, "heavy": False, "exclusive": ["task-forest"]})
        self.add("second", resources={"memoryMiB": 32, "commitMiB": 32, "diskMiB": 1, "heavy": False, "exclusive": ["task-forest"]})
        self.add("third", dependsOn=["first"])
        with patch.object(queue, "probe", side_effect=lambda c: fake_probe(c)):
            self.assertTrue(queue.reserve(self.store, "first")["reserved"])
            self.assertIn("exclusive_resource", [r["code"] for r in queue.reserve(self.store, "second")["waiting"][0]["reasons"]])
            self.assertIn("dependency_unfinished", [r["code"] for r in queue.reserve(self.store, "third")["waiting"][0]["reasons"]])

    def test_memory_commit_cpu_and_disk_gates(self):
        job = self.add()
        config = self.store.get("config")
        snapshot = fake_probe(config, free_mib=1)
        snapshot["memory"]["commitFreeBytes"] = queue.MIB
        snapshot["disks"][config["tempPath"]]["freeBytes"] = 0
        snapshot["cpuPercent"] = 99
        config["maxCpuPercent"] = 90
        reasons = queue.admission(job, [job], snapshot, {"active": False, "errors": []}, config)
        self.assertEqual({r["code"] for r in reasons}, {"physical_memory", "commit_headroom", "disk_headroom", "cpu_pressure"})

    def test_observed_memory_is_not_reserved_twice(self):
        queue.configure(self.store, {"maxRunning": 2})
        first = self.add("first", resources={"memoryMiB": 80, "commitMiB": 80, "cpuSlots": 1, "diskMiB": 1, "heavy": False})
        second = self.add("second", resources={"memoryMiB": 70, "commitMiB": 70, "cpuSlots": 1, "diskMiB": 1, "heavy": False})
        first.update(status="running", root={"pid": 99, "createdAt": 1})
        process = {"pid": 99, "createdAt": 1, "parentPid": 1, "rssBytes": 60 * queue.MIB, "commitBytes": 60 * queue.MIB, "heavy": False}
        reasons = queue.admission(second, [first, second], fake_probe(self.store.get("config"), 100, {99: process}),
                                  {"active": False, "errors": []}, self.store.get("config"))
        self.assertNotIn("physical_memory", [r["code"] for r in reasons])

    def test_reused_pid_remains_external_heavy(self):
        queue.configure(self.store, {"maxRunning": 2})
        first = self.add("first")
        second = self.add("second", resources={"heavy": True})
        first.update(status="running", root={"pid": 99, "createdAt": 1}, liveProcesses=[{"pid": 99, "createdAt": 1}])
        process = {"pid": 99, "createdAt": 2, "parentPid": 1, "rssBytes": queue.MIB, "heavy": True}
        reasons = queue.admission(second, [first, second], fake_probe(self.store.get("config"), processes={99: process}),
                                  {"active": False, "errors": []}, self.store.get("config"))
        self.assertIn("heavy_slot", [r["code"] for r in reasons])
        self.assertFalse(queue.matches(process, first["root"]))

    def test_source_binding_changes_stop_admission(self):
        source = self.root / "input.txt"
        source.write_text("frozen")
        self.add(bindings=[str(source)])
        source.write_text("changed")
        with patch.object(queue, "probe", side_effect=lambda c: fake_probe(c)):
            result = queue.reserve(self.store, "one")
        self.assertFalse(result["reserved"])
        self.assertIn("binding_changed", [r["code"] for r in result["waiting"][0]["reasons"]])

    def test_task_forest_apply_is_detected_as_heavy(self):
        fixture = self.root / "task_forest.py"
        fixture.write_text("import time; time.sleep(1)")
        process = subprocess.Popen([sys.executable, str(fixture), "proposal-apply", "fixture-proposal"])
        snapshot = queue.probe(self.store.get("config"))
        self.assertTrue(snapshot["_processes"][process.pid]["heavy"])
        process.wait(timeout=10)

    def legacy_fixture(self, active=False):
        queue_path = self.root / "legacy-queue.json"
        queue.atomic_json(queue_path, {"queueRevision": "r-test", "readyOrder": ["legacy task"], "requests": []})
        grant = self.root / "grant.json"
        queue.atomic_json(grant, {"actor": "original-coordinator"})
        central = self.root / "central.json"
        queue.atomic_json(central, {"schema": "G4ValidationWindow/v1", "owner": "other-agent",
                                    "currentReadyQueue": str(queue_path), "currentReadyQueueSha256": queue.digest(queue_path),
                                    "activeGrantReturned": not active, "activeGrant": str(grant), "activeGrantSha256": queue.digest(grant)})
        return central, queue_path

    def test_legacy_is_read_only_and_blocks_active_window(self):
        central, legacy_queue = self.legacy_fixture(active=True)
        original = {p: p.read_bytes() for p in (central, legacy_queue)}
        queue.configure(self.store, {"legacyPath": str(central)})
        self.add()
        with patch.object(queue, "probe", side_effect=lambda c: fake_probe(c)):
            result = queue.reserve(self.store, "one")
        self.assertFalse(result["reserved"])
        self.assertIn("central_window_active", [r["code"] for r in result["waiting"][0]["reasons"]])
        self.assertTrue(all(p.read_bytes() == value for p, value in original.items()))

    def test_legacy_hash_mismatch_fails_closed(self):
        central, legacy_queue = self.legacy_fixture()
        legacy_queue.write_text('{"requests":[]}')
        state = queue.legacy_state(central)
        self.assertTrue(state["active"])
        self.assertEqual(state["errors"][0]["code"], "legacy_unsettled")

    def test_malformed_legacy_threshold_preserves_monitor_snapshot(self):
        central, legacy_queue = self.legacy_fixture()
        queue.atomic_json(legacy_queue, {"requests": [{"name": "broken", "status": "ready", "grantable": True, "minimumFreeBytes": "bad"}]})
        data = queue.read_json(central)
        data["currentReadyQueueSha256"] = queue.digest(legacy_queue)
        queue.atomic_json(central, data)
        queue.configure(self.store, {"legacyPath": str(central)})
        snapshot = queue.sample(self.store)
        self.assertTrue(snapshot["legacy"]["errors"])
        self.assertTrue((self.store.path / "status.json").exists())
        self.assertIn("invalid legacy resource threshold", snapshot["legacy"]["errors"][0]["detail"])

    def test_corrupt_receipt_keeps_resource_slot_and_snapshot(self):
        self.add()
        claimed = queue.reserve(self.store, "one")
        with self.store.transaction():
            job = self.store.job("one")
            job.update(status="running", managed=True, supervisor={"pid": 99999999, "createdAt": 1})
            self.store.save_job(job)
        path = queue.receipt_path(self.store, job)
        path.parent.mkdir(parents=True)
        path.write_text("{broken")
        snapshot = queue.sample(self.store)
        self.assertEqual(snapshot["jobs"][0]["attentionReason"], "receipt_unreadable")
        self.assertEqual(snapshot["jobs"][0]["status"], "attention")
        self.assertTrue(claimed["reserved"])

    def test_expired_reservation_stays_held(self):
        self.add()
        with patch.object(queue, "probe", side_effect=lambda c: fake_probe(c)):
            result = queue.reserve(self.store, "one")
            with self.store.transaction():
                job = self.store.job("one")
                job["reservedAt"] -= 1000
                self.store.save_job(job)
            queue.sample(self.store)
        self.assertEqual(self.store.job("one")["status"], "attention")
        with self.assertRaises(ValueError):
            queue.reserve(self.store, "one")
        self.assertTrue(result["reserved"])
        exit_code, cancelled, _ = cli(self.store.path, "cancel", "one", "--token", result["leaseToken"])
        self.assertEqual(exit_code, 0)
        self.assertEqual(cancelled["status"], "cancelled")

    def test_external_exit_is_unknown_and_wrong_identity_is_rejected(self):
        process = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(1)"])
        current = queue.identity(process.pid)
        with self.assertRaisesRegex(ValueError, "creation time"):
            queue.track(self.store, "wrong", process.pid, "agent", created=current["createdAt"] - 10)
        queue.track(self.store, "observed", process.pid, "agent", created=current["createdAt"])
        queue.sample(self.store)
        process.wait(timeout=10)
        snapshot = queue.sample(self.store)
        observed = snapshot["tracked"][0]
        self.assertEqual(observed["status"], "exited_unknown")
        self.assertIsNone(observed["exitCode"])

    def test_success_and_failure_receipts_are_retained(self):
        self.add("success", code="print('hello')")
        self.assertTrue(queue.launch(self.store, "success")["reserved"])
        success = self.wait_for("success")
        receipt = queue.read_json(success["receiptPath"])
        self.assertEqual(receipt["exitCode"], 0)
        self.assertTrue(receipt["treeExited"])
        self.assertEqual(queue.digest(receipt["logs"]["stdout.log"]["path"]), receipt["logs"]["stdout.log"]["sha256"])
        self.add("failure", code="import sys; print('first failure', file=sys.stderr); sys.exit(7)")
        queue.launch(self.store, "failure")
        failure = self.wait_for("failure")
        self.assertEqual(failure["exitCode"], 7)
        before = Path(failure["receiptPath"]).read_bytes()
        with self.assertRaises(ValueError):
            queue.launch(self.store, "failure")
        self.assertEqual(Path(failure["receiptPath"]).read_bytes(), before)

    @unittest.skipUnless(os.name == "nt", "Windows Job Object descendant check")
    def test_fast_parent_exit_does_not_release_living_child(self):
        done = self.root / "child-done.txt"
        child = f"from pathlib import Path; import time; data=bytearray(30*1024*1024); time.sleep(2); Path({str(done)!r}).write_text('done')"
        code = "import subprocess,sys; subprocess.Popen([sys.executable,'-c'," + repr(child) + "])"
        self.add(code=code)
        queue.launch(self.store, "one")
        settled = self.wait_for("one")
        self.assertTrue(done.exists())
        receipt = queue.read_json(settled["receiptPath"])
        self.assertGreaterEqual(receipt["peaks"]["rssMiB"], 25)
        self.assertTrue(receipt["treeExited"])
        self.assertGreaterEqual(len(receipt["processes"]), 1)

    def test_budget_breach_records_attention_without_killing(self):
        done = self.root / "finished.txt"
        self.add(code=f"import time; from pathlib import Path; time.sleep(2); Path({str(done)!r}).write_text('finished')", maxSeconds=1)
        queue.launch(self.store, "one")
        job = self.wait_for("one")
        self.assertTrue(done.exists())
        self.assertEqual(job["status"], "failed")
        self.assertTrue(queue.read_json(job["receiptPath"])["budgetExceeded"])

    def test_monitor_is_singleton_and_restart_preserves_queue(self):
        self.add()
        first = queue.start_monitor(self.store, interval=1)
        second = queue.start_monitor(self.store, interval=1)
        self.assertTrue(first["started"])
        self.assertFalse(second["started"])
        deadline = time.time() + 10
        while not (self.store.path / "status.json").exists() and time.time() < deadline:
            time.sleep(0.1)
        self.assertEqual(queue.read_json(self.store.path / "status.json")["jobs"][0]["id"], "one")
        with self.store.transaction():
            self.store.put("stopMonitor", first["monitor"]["generation"])
        while queue.alive(first["monitor"]) and time.time() < deadline:
            time.sleep(0.1)
        restarted = queue.start_monitor(self.store, interval=1)
        self.assertNotEqual(restarted["monitor"]["generation"], first["monitor"]["generation"])
        self.assertEqual(self.store.job("one")["status"], "queued")

    def test_monitor_stop_leaves_workload_running(self):
        done = self.root / "work-completed.txt"
        self.add(code=f"import time; from pathlib import Path; time.sleep(3); Path({str(done)!r}).write_text('ok')")
        monitor = queue.start_monitor(self.store, interval=1)["monitor"]
        queue.launch(self.store, "one")
        self.wait_for("one", {"running", "attention"})
        with self.store.transaction():
            self.store.put("stopMonitor", monitor["generation"])
        job = self.wait_for("one")
        self.assertEqual(job["status"], "completed")
        self.assertTrue(done.exists())

    def test_manual_receipt_requires_identity_and_dead_tree(self):
        self.add(argv=None)
        reserved = queue.reserve(self.store, "one")
        process = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(1)"])
        current = queue.identity(process.pid)
        queue.attach(self.store, "one", reserved["leaseToken"], process.pid, current["createdAt"])
        receipt = self.root / "external-receipt.json"
        queue.atomic_json(receipt, {"jobId": "one", "commandDigest": self.store.job("one")["commandDigest"], "driven_by": "agent", "actor": "test-agent", "exitCode": 0})
        with self.assertRaisesRegex(ValueError, "still running"):
            queue.finish(self.store, "one", reserved["leaseToken"], receipt)
        process.wait(timeout=10)
        self.assertEqual(queue.finish(self.store, "one", reserved["leaseToken"], receipt)["status"], "completed")

    def test_public_status_omits_lease_and_command_lines(self):
        self.add()
        queue.reserve(self.store, "one")
        snapshot = queue.sample(self.store)
        self.assertNotIn("leaseToken", snapshot["jobs"][0])
        self.assertNotIn("cmdline", queue.json_text(queue.read_json(self.store.path / "processes.json")))
        self.assertEqual(snapshot["resources"]["memory"]["method"], queue.memory_status()["method"])


if __name__ == "__main__":
    stream = io.StringIO()
    result = unittest.TextTestRunner(stream=stream, verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(ResourceQueueTests))
    (RUN / "tests.log").write_text(stream.getvalue(), encoding="utf-8")
    summary = {"ok": result.wasSuccessful(), "testsRun": result.testsRun, "failures": len(result.failures), "errors": len(result.errors),
               "skipped": len(result.skipped), "driven_by": "agent", "actor": "resource-queue-tests", "runPath": str(RUN), "logPath": str(RUN / "tests.log")}
    queue.atomic_json(RUN / "report.json", summary)
    print(queue.json_text(summary))
    if not result.wasSuccessful():
        print(stream.getvalue(), file=sys.stderr)
    sys.exit(0 if result.wasSuccessful() else 1)
