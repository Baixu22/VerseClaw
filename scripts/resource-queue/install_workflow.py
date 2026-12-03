"""Install the reviewed Task Forest adapter with anchored edits and backups."""

import argparse
import ast
import hashlib
import json
import os
from pathlib import Path
import shutil
import time

from task_forest_workflow import registry_path, repository


def replace_once(text, old, new):
    if new in text:
        return text
    if text.count(old) != 1:
        raise ValueError("Task Forest source changed; review installation anchor: " + old[:100])
    return text.replace(old, new, 1)


def patched_sources(skill):
    cli = (skill / "scripts/task_forest.py").read_text(encoding="utf-8")
    cli = replace_once(cli, "from task_forest_ordering import sibling_order_errors, sort_sibling_ids",
        "from task_forest_ordering import sibling_order_errors, sort_sibling_ids\nfrom task_forest_workflow import annotate, guard_close, register_parser, route_for")
    cli = replace_once(cli, 'def resolve_workspace(raw: str | None) -> Path:\n    return Path(raw or os.getcwd()).expanduser().resolve()',
        'def resolve_workspace(raw: str | None) -> Path:\n    workspace = Path(raw or os.getcwd()).expanduser().resolve()\n    route = route_for(workspace)\n    return Path(route["workspace"]).resolve() if route else workspace')
    cli = replace_once(cli, '        updated = merge_fields(nodes[args.id], fields)',
        '        if fields.get("status") in {"done", "archived", "deprecated"}:\n            guard_close(workspace, args.id)\n        updated = merge_fields(nodes[args.id], fields)')
    cli = replace_once(cli, '            apply_changes(config, nodes, edges, changes)',
        '            for change in changes:\n                if change.get("action") == "deprecate_node" or (change.get("status") or (change.get("fields") or {}).get("status")) in {"done", "archived", "deprecated"}:\n                    guard_close(workspace, str(change.get("id")))\n            apply_changes(config, nodes, edges, changes)')
    cli = replace_once(cli, "    items = enrich_selected_nodes(nodes, edges, selected_ids)",
        "    items = annotate(enrich_selected_nodes(nodes, edges, selected_ids), workspace)")
    cli = replace_once(cli, "    node = enrich_selected_nodes(nodes, edges, [args.id])[0]",
        "    node = annotate(enrich_selected_nodes(nodes, edges, [args.id]), workspace)[0]")
    cli = replace_once(cli, "        todos = available\n    if args.json:",
        "        todos = available\n    todos = annotate(todos, workspace)\n    if args.json:")
    cli = replace_once(cli, '    sub = parser.add_subparsers(dest="command", required=True)',
        '    sub = parser.add_subparsers(dest="command", required=True)\n    register_parser(sub, add_common)')
    cli = replace_once(cli, '    if node.get("summary"):\n        print(f"  摘要：{node[\'summary\']}")',
        '    if node.get("execution"):\n        print("  执行事实：" + json.dumps(node["execution"], ensure_ascii=False))\n    if node.get("summary"):\n        print(f"  摘要：{node[\'summary\']}")')
    runner = (skill / "scripts/task_forest_resources.py").read_text(encoding="utf-8")
    runner = replace_once(runner, "def start_run(args: argparse.Namespace) -> dict[str, Any]:\n    windows_only()",
        "def start_run(args: argparse.Namespace) -> dict[str, Any]:\n    from task_forest_workflow import authorize_run\n    authorize_run(args)\n    windows_only()")
    runner = replace_once(runner, "    result = start_run(args)\n    print(json.dumps(result, ensure_ascii=False, indent=2))",
        "    result = start_run(args)\n    from task_forest_workflow import write_result\n    write_result(args, result)\n    print(json.dumps(result, ensure_ascii=False, indent=2))")
    runner = replace_once(runner, '    run.add_argument("--session-id", required=True)',
        '    run.add_argument("--receipt-file", help="Write an append-only resource receipt for the queue")\n    run.add_argument("--session-id", required=True)')
    runner = replace_once(runner, '    run.add_argument("--receipt-file", help="Write an append-only resource receipt for the queue")',
        '    run.add_argument("--wait-for-tree", action="store_true", help="Wait for managed descendants after the root exits")\n    run.add_argument("--receipt-file", help="Write an append-only resource receipt for the queue")')
    runner = replace_once(runner, '                exit_code = int(code.value)\n                break',
        '                exit_code = int(code.value)\n                if not getattr(args, "wait_for_tree", False) or not job_pids(job):\n                    break\n                time.sleep(0.1)')
    runner = replace_once(runner, '            if result != WAIT_TIMEOUT:\n                raise ctypes.WinError(ctypes.get_last_error())',
        '            if result not in (WAIT_TIMEOUT, WAIT_OBJECT_0):\n                raise ctypes.WinError(ctypes.get_last_error())')
    ast.parse(cli)
    ast.parse(runner)
    sources = {"scripts/task_forest.py": cli, "scripts/task_forest_resources.py": runner,
               "scripts/task_forest_workflow.py": Path(__file__).with_name("task_forest_workflow.py").read_text(encoding="utf-8")}
    instructions = """## Shared execution workflow

For a registered workspace, use the shared queue's `submit` (or existing `enqueue`)
for every heavy local command. The queue applies the Task Forest runner and verifies
its receipt automatically. Read `task_forest.py work --workspace <repo> --session-id
<id>` on continuation and before reporting progress; pass its cursor as `--after`
with `--wait-seconds 60` for changes. Do not create per-chat budget polling scripts.
`show/list/todo` include current execution facts and mark narratives older than
receipts. Queue completion is command evidence; task acceptance retains its contract.
Valid claims and worktree/candidate bindings are checked by the queue. Pending or
unverified execution blocks task closure. A direct runner invocation in a registered
workspace returns the queue entrypoint. Unregistered workspaces keep the per-command
runner workflow below. Arbitrary shell commands are observable but not sandboxed by
this skill; never present them as managed executions.

"""
    for name, anchor in (("SKILL.md", "## Local resource management"), ("references/resource-management.md", "## Model operating policy")):
        path = skill / name
        if path.exists():
            current = path.read_text(encoding="utf-8")
            if "## Shared execution workflow" not in current:
                sources[name] = replace_once(current, anchor, instructions + anchor)
    return sources


def install(skill, backup):
    sources = patched_sources(skill)
    backup.mkdir(parents=True, exist_ok=False)
    evidence = []
    for name, source in sources.items():
        target = skill / name
        before = target.read_bytes() if target.exists() else None
        if before is not None:
            saved = backup / name
            saved.parent.mkdir(parents=True, exist_ok=True)
            saved.write_bytes(before)
        temporary = target.with_suffix(target.suffix + ".workflow-install")
        temporary.write_text(source, encoding="utf-8", newline="\n")
        os.replace(temporary, target)
        evidence.append({"path": str(target), "before": hashlib.sha256(before).hexdigest() if before is not None else None,
                         "after": hashlib.sha256(target.read_bytes()).hexdigest()})
    (backup / "manifest.json").write_text(json.dumps(evidence, indent=2), encoding="utf-8")
    return evidence


def activate(skill, workspace, state, queue_script, scratch):
    from resource_queue import Store
    policy = {"workspace": str(workspace.resolve()), "state": str(state.resolve()),
              "forestScript": str((skill / "scripts/task_forest.py").resolve()),
              "resourceScript": str((skill / "scripts/task_forest_resources.py").resolve()),
              "resourceDb": str(Path(os.environ.get("TASK_FOREST_RESOURCE_DB") or
                  Path(os.environ.get("LOCALAPPDATA") or Path.home()) / "TaskForest/resources.sqlite3").resolve()),
              "scratchRoot": str(scratch.resolve())}
    store = Store(state)
    try:
        with store.transaction():
            if any(j["status"] in {"reserved", "launching", "running", "attention"} for j in store.jobs()):
                raise ValueError("Active jobs must settle before workflow activation; no jobs were changed")
            store.put("workflow", policy)
            store.event("workflow_enabled", workspace=policy["workspace"], resourceScript=policy["resourceScript"])
    finally:
        store.close()
    path = registry_path()
    routes = json.loads(path.read_text(encoding="utf-8"))["routes"] if path.exists() else []
    key = repository(workspace)
    route = {"repository": key, "workspace": str(workspace.resolve()), "state": str(state.resolve()),
             "queueScript": str(queue_script.resolve())}
    routes = [r for r in routes if r["repository"] != key] + [route]
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    temporary.write_text(json.dumps({"schemaVersion": 1, "routes": routes}, indent=2), encoding="utf-8")
    os.replace(temporary, path)
    return policy


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--skill-dir", required=True, type=Path)
    parser.add_argument("--backup", required=True, type=Path)
    parser.add_argument("--workspace", type=Path)
    parser.add_argument("--state", type=Path)
    parser.add_argument("--scratch-root", type=Path, default=Path("D:/tmp/task-forest-workflow"))
    args = parser.parse_args()
    result = {"installed": install(args.skill_dir, args.backup)}
    if args.workspace and args.state:
        result["workflow"] = activate(args.skill_dir, args.workspace, args.state,
                                      Path(__file__).with_name("resource_queue.py"), args.scratch_root)
    print(json.dumps(result, ensure_ascii=False, indent=2))
