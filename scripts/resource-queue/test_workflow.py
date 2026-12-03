"""Workflow contract checks using isolated Task Forest/queue state and real workers."""

from datetime import datetime, timedelta, timezone
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

import install_workflow
import resource_queue as queue
import task_forest_workflow as workflow
import workflow_control


ROOT = Path(tempfile.mkdtemp(prefix="tf-workflow-tests-", dir="D:/tmp" if os.name == "nt" else None))
SOURCE_SKILL = Path(os.environ.get("TASK_FOREST_TEST_SKILL", str(Path.home() / ".codex/skills/task-forest")))


class WorkflowTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.skill = ROOT / "skill"
        (cls.skill / "scripts").mkdir(parents=True)
        for source in (SOURCE_SKILL / "scripts").glob("task_forest*.py"):
            shutil.copy2(source, cls.skill / "scripts" / source.name)
        install_workflow.install(cls.skill, ROOT / "install-backup")

    def setUp(self):
        self.root = ROOT / self._testMethodName
        self.root.mkdir()
        self.cli = self.skill / "scripts/task_forest.py"
        self.run_cli("init")
        self.run_cli("add-node", "--title", "执行一个本地命令", "--status", "ready")
        self.run_cli("claim", "TF-0001", "--session-id", "owner", "--worktree", str(self.root))
        self.store = queue.Store(self.root / "queue")
        queue.configure(self.store, {"tempPath": str(self.root), "maxCpuPercent": 100,
            "minFreeMiB": 0, "minCommitFreeMiB": 0, "minDiskFreeMiB": 0})
        self.policy = {"workspace": str(self.root), "state": str(self.store.path),
            "forestScript": str(self.cli), "resourceScript": str(self.skill / "scripts/task_forest_resources.py"),
            "resourceDb": str(self.root / "resources.sqlite3"), "scratchRoot": str(self.root / "scratch")}
        self.store.put("workflow", self.policy)

    def tearDown(self):
        self.store.close()

    def run_cli(self, *args):
        result = subprocess.run([sys.executable, "-X", "utf8", "-B", str(self.cli), *args,
                                 "--workspace", str(self.root)], capture_output=True, encoding="utf-8", timeout=20)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        return result.stdout

    def add(self, name="one", **extra):
        spec = {"id": name, "owner": "agent/owner", "threadId": "owner", "taskId": "TF-0001",
                "cwd": str(self.root), "argv": [sys.executable, "-c", "print('managed result')"],
                "resources": {"memoryMiB": 128, "commitMiB": 128, "diskMiB": 1, "heavy": False}}
        spec.update(extra)
        return queue.enqueue(self.store, spec)

    def test_expired_or_wrong_claim_and_manual_attach_are_rejected(self):
        with self.assertRaisesRegex(ValueError, "claim_owner_mismatch"):
            self.add(threadId="another-owner")
        self.run_cli("update-node", "TF-0001", "--fields-json", json.dumps({"claim": {
            "session_id": "owner", "worktree": str(self.root), "lease_expires_at": "2000-01-01T00:00:00Z"}}))
        with self.assertRaisesRegex(ValueError, "claim_expired"):
            self.add()
        with self.assertRaisesRegex(ValueError, "externally launched"):
            queue.attach(self.store, "none", "none", os.getpid(), time.time())

    def test_missing_binding_and_explicit_untracked_reason(self):
        with self.assertRaisesRegex(ValueError, "task_binding_required"):
            self.add(threadId="untracked", taskId=None)
        job = self.add(threadId="untracked", taskId=None, untrackedReason="本地工具冒烟检查")
        self.assertIsNone(job["taskId"])

    def test_execution_directory_must_match_claim_or_bound_candidate(self):
        with self.assertRaisesRegex(ValueError, "execution_worktree_unbound"):
            self.add(cwd=str(ROOT))

    def test_prelaunch_refusal_is_visible_with_immutable_receipt(self):
        self.add()
        with patch.dict(os.environ, {"TF_RESOURCE_SAFETY_MIB": "0"}):
            reserved = queue.reserve(self.store, "one")
        self.assertTrue(reserved["reserved"])
        self.run_cli("update-node", "TF-0001", "--fields-json", json.dumps({"claim": {
            "session_id": "owner", "worktree": str(self.root), "lease_expires_at": "2000-01-01T00:00:00Z"}}))
        queue.worker(self.store, "one", reserved["leaseToken"])
        fact = workflow.view({"state": str(self.store.path)})["jobs"][0]
        self.assertEqual(fact["status"], "failed")
        self.assertIsNotNone(fact["receiptPath"])
        self.assertTrue(fact["receiptVerified"])

    def test_closure_rejects_pending_or_unverified_execution(self):
        self.add()
        with patch.object(workflow, "route_for", return_value={"state": str(self.store.path)}):
            with self.assertRaisesRegex(ValueError, "未结算"):
                workflow.guard_close(self.root, "TF-0001")
        with patch.object(workflow, "route_for", return_value={"state": str(self.store.path)}), patch.object(workflow, "view", return_value={"jobs": [
            {"jobId": "old", "status": "completed", "receiptVerified": True},
            {"jobId": "new", "status": "unverified", "receiptVerified": False}]}):
            with self.assertRaisesRegex(ValueError, "未结算"):
                workflow.guard_close(self.root, "TF-0001")

    def test_archive_and_deprecate_proposal_cannot_bypass_pending_execution(self):
        self.add()
        registry = self.root / "registry.json"
        registry.write_text(json.dumps({"routes": [{"repository": workflow.repository(self.root), "workspace": str(self.root),
            "state": str(self.store.path), "queueScript": str(Path(queue.__file__))}]}), encoding="utf-8")
        env = dict(os.environ, TASK_FOREST_WORKFLOW_REGISTRY=str(registry))
        command = [sys.executable, "-X", "utf8", str(self.cli), "update-node", "TF-0001", "--status", "archived",
                   "--workspace", str(self.root), "--session-id", "owner", "--worktree", str(self.root)]
        result = subprocess.run(command, env=env, capture_output=True, encoding="utf-8", timeout=20)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("未结算", result.stderr)
        proposal = self.root / "deprecate.json"
        proposal.write_text(json.dumps({"proposal_id": "TFP-deprecate", "session_id": "owner", "worktree": str(self.root),
            "changes": [{"action": "deprecate_node", "id": "TF-0001"}]}), encoding="utf-8")
        self.run_cli("proposal-save", "--proposal-file", str(proposal))
        result = subprocess.run([sys.executable, "-X", "utf8", str(self.cli), "proposal-apply", "TFP-deprecate", "--yes",
            "--workspace", str(self.root), "--session-id", "owner", "--worktree", str(self.root)], env=env,
            capture_output=True, encoding="utf-8", timeout=20)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("未结算", result.stderr)

    def test_existing_wrapper_is_normalized_without_mutating_frozen_argv(self):
        original = [sys.executable, str(self.skill / "scripts/task_forest_resources.py"), "run",
            "--session-id", "owner", "--task-id", "TF-0001", "--worktree", str(self.root),
            "--memory-mib", "64", "--", sys.executable, "-c", "print(1)"]
        job = self.add(argv=original)
        control = workflow_control.controls(job, self.policy, self.store.path / "runs/one")
        self.assertEqual(job["argv"], original)
        self.assertEqual(control["memoryMiB"], 64)
        self.assertEqual(control["command"], original[-3:])
        self.assertEqual(sum(Path(a).name == "task_forest_resources.py" for a in control["launchArgv"]), 1)

    def test_shared_budget_refuses_without_starting_command(self):
        self.add(resources={"memoryMiB": 65536, "commitMiB": 65536, "diskMiB": 1, "heavy": False})
        result = queue.reserve(self.store, "one")
        self.assertFalse(result["reserved"])
        self.assertIn("task_forest_memory", [r["code"] for r in result["waiting"][0]["reasons"]])
        self.assertFalse((self.store.path / "runs/one/receipt.json").exists())

    def test_registered_workspace_rejects_direct_runner(self):
        registry = self.root / "registry.json"
        registry.write_text(json.dumps({"routes": [{"repository": workflow.repository(self.root),
            "state": str(self.store.path), "queueScript": str(Path(queue.__file__))}]}), encoding="utf-8")
        env = dict(os.environ, TASK_FOREST_WORKFLOW_REGISTRY=str(registry))
        env.pop("RESOURCE_QUEUE_JOB_ID", None)
        env.pop("RESOURCE_QUEUE_LEASE_TOKEN", None)
        command = [sys.executable, str(self.skill / "scripts/task_forest_resources.py"), "run", "--session-id", "owner",
            "--task-id", "TF-0001", "--worktree", str(self.root), "--memory-mib", "64", "--", sys.executable, "-c", "print('bypassed')"]
        result = subprocess.run(command, env=env, capture_output=True, encoding="utf-8", timeout=10)
        self.assertNotEqual(result.returncode, 0)
        self.assertNotIn("bypassed", result.stdout)
        self.assertIn("统一资源队列", result.stderr)

    def test_runtime_receipt_overrides_stale_narrative_without_closing_node(self):
        job = self.add()
        path = self.store.path / "runs/one/receipt.json"
        path.parent.mkdir(parents=True)
        receipt = {"jobId": job["id"], "actor": job["owner"], "driven_by": "agent", "commandDigest": job["commandDigest"],
                   "status": "completed", "exitCode": 0, "treeExited": True, "sourceUnchanged": True,
                   "commandStarted": True, "endedAt": time.time()}
        queue.atomic_json(path, receipt)
        job.update(status="completed", receiptPath=str(path), receiptSha256=queue.digest(path), exitCode=0)
        self.store.save_job(job)
        node = {"id": "TF-0001", "status": "in_progress", "summary": "still queued", "next_action": "wait",
                "updated_at": "2020-01-01T00:00:00Z"}
        with patch.object(workflow, "route_for", return_value={"state": str(self.store.path)}):
            result = workflow.annotate([node], self.root)[0]
        self.assertEqual(result["status"], "in_progress")
        self.assertTrue(result["execution"]["narrativeNeedsRefresh"])
        self.assertTrue(result["execution"]["jobs"][0]["receiptVerified"])
        self.assertFalse(result["execution"]["jobs"][0]["managedExecutionVerified"])
        self.assertEqual(result["execution"]["jobs"][0]["status"], "legacy_completed")
        self.assertNotEqual(result["next_action"], "wait")
        job["resourceControl"] = {"receiptPath": str(self.root / "missing-resource.json")}
        with patch.object(workflow, "verify_resource_receipt", side_effect=FileNotFoundError("missing resource receipt")):
            self.assertEqual(workflow.execution_fact(job)["status"], "unverified")
        with patch.object(workflow, "verify_resource_receipt", side_effect=ValueError("invalid resource JSON")):
            self.assertFalse(workflow.execution_fact(job)["receiptVerified"])
        import sqlite3
        with patch.object(workflow, "verify_resource_receipt", side_effect=sqlite3.DatabaseError("corrupt resource database")):
            self.assertFalse(workflow.execution_fact(job)["receiptVerified"])
        path.write_text("{}")
        self.assertEqual(workflow.view({"state": str(self.store.path)})["jobs"][0]["status"], "unverified")

    def test_events_resume_from_cursor_without_repeating_prior_events(self):
        self.add()
        before = workflow.view({"state": str(self.store.path)}, "owner")
        self.store.event("attention", "one", reason="test")
        after = workflow.view({"state": str(self.store.path)}, "owner", after=before["cursor"])
        self.assertEqual([e["kind"] for e in after["events"]], ["attention"])
        self.assertFalse(workflow.view({"state": str(self.store.path)}, "owner", after=after["cursor"])["events"])

    def test_concurrent_enqueue_does_not_advance_cursor_past_unseen_job(self):
        self.add()
        original = workflow.connection
        test = self
        class InterleavedRead:
            def __init__(self, state):
                self.conn = original(state)
            def __enter__(self):
                self.conn.__enter__()
                return self
            def __exit__(self, *args):
                result = self.conn.__exit__(*args)
                self.conn.close()
                return result
            def execute(self, sql, *args):
                if "SELECT COALESCE(MAX(seq)" in sql:
                    test.add("concurrent")
                return self.conn.execute(sql, *args)
        with patch.object(workflow, "connection", InterleavedRead):
            before = workflow.view({"state": str(self.store.path)}, "owner")
        after = workflow.view({"state": str(self.store.path)}, "owner", after=before["cursor"])
        self.assertEqual([e["subject"] for e in after["events"]], ["concurrent"])

    def test_event_pagination_keeps_all_events(self):
        self.add()
        for number in range(205):
            self.store.event("observed", "one", number=number)
        first = workflow.view({"state": str(self.store.path)}, "owner")
        self.assertTrue(first["hasMore"])
        second = workflow.view({"state": str(self.store.path)}, "owner", after=first["cursor"])
        self.assertFalse(second["hasMore"])
        self.assertEqual(len(first["events"]) + len(second["events"]), 206)

    @unittest.skipUnless(os.name == "nt", "Windows Job Object enforcement")
    def test_real_worker_runs_once_and_verifies_memory_receipt(self):
        marker = self.root / "executed.txt"
        self.add(argv=[sys.executable, "-c", f"from pathlib import Path; Path({str(marker)!r}).write_text('once')"])
        # The test process is itself admitted under the production runner. Its nested
        # isolated pool checks Job Object/receipt behavior inside that outer ceiling.
        with patch.dict(os.environ, {"TF_RESOURCE_SAFETY_MIB": "0"}):
            result = queue.launch(self.store, "one")
        self.assertTrue(result["reserved"], result)
        with self.assertRaisesRegex(ValueError, "already been claimed"):
            queue.launch(self.store, "one")
        deadline = time.time() + 25
        while time.time() < deadline and self.store.job("one")["status"] not in queue.TERMINAL | {"attention"}:
            time.sleep(0.1)
        job = self.store.job("one")
        self.assertEqual(job["status"], "completed", job)
        self.assertEqual(marker.read_text(), "once")
        receipt = queue.read_json(job["receiptPath"])
        self.assertTrue(receipt["resourceControl"]["verified"])
        self.assertEqual(receipt["resourceControl"]["memoryMiB"], 128)
        self.assertTrue(workflow.execution_fact(job)["receiptVerified"])

    @unittest.skipUnless(os.name == "nt", "Windows Job Object descendants")
    def test_managed_wrapper_waits_for_child_after_parent_exit(self):
        marker = self.root / "child-finished.txt"
        child = f"import time; from pathlib import Path; time.sleep(2); Path({str(marker)!r}).write_text('finished')"
        self.add(argv=[sys.executable, "-c", "import subprocess,sys; subprocess.Popen([sys.executable,'-c'," + repr(child) + "])"])
        with patch.dict(os.environ, {"TF_RESOURCE_SAFETY_MIB": "0"}):
            self.assertTrue(queue.launch(self.store, "one")["reserved"])
        deadline = time.time() + 25
        while time.time() < deadline and self.store.job("one")["status"] not in queue.TERMINAL | {"attention"}:
            time.sleep(0.1)
        self.assertEqual(self.store.job("one")["status"], "completed")
        self.assertEqual(marker.read_text(), "finished")

    def test_installer_is_idempotent_and_rejects_changed_source_anchors(self):
        sources = install_workflow.patched_sources(self.skill)
        self.assertEqual(sources["scripts/task_forest.py"], (self.skill / "scripts/task_forest.py").read_text())
        with self.assertRaisesRegex(ValueError, "source changed"):
            install_workflow.replace_once("another source", "expected", "replacement")


if __name__ == "__main__":
    stream = io.StringIO()
    result = unittest.TextTestRunner(stream=stream, verbosity=2).run(unittest.defaultTestLoader.loadTestsFromTestCase(WorkflowTests))
    (ROOT / "tests.log").write_text(stream.getvalue(), encoding="utf-8")
    summary = {"ok": result.wasSuccessful(), "testsRun": result.testsRun, "failures": len(result.failures),
               "errors": len(result.errors), "skipped": len(result.skipped), "driven_by": "agent", "runPath": str(ROOT)}
    queue.atomic_json(ROOT / "report.json", summary)
    print(json.dumps(summary))
    if not result.wasSuccessful():
        print(stream.getvalue(), file=sys.stderr)
    sys.exit(0 if result.wasSuccessful() else 1)
