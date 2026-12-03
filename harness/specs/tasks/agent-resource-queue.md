---
lifecycleStatus: active
id: agent-resource-queue
title: Persistent resource queue for local coding agents
type: task
taskType: harness
intent: Give the resource-coordination chat a persistent CLI queue, process identities, native resource observations and atomic admission decisions.
requiredRules:
  - agent-resource-queue-authority
  - disk-temp-policy
  - repository-artifact-retention
  - docs-sync
requiredProfiles:
  - fast
touchedAreas:
  - scripts/resource-queue/**
  - harness/specs/tasks/agent-resource-queue.md
  - harness/specs/rules/agent-resource-queue-authority.md
  - harness/specs/fixtures/agent-resource-queue/**
  - README.md
  - README.zh-CN.md
  - README.ja-JP.md
expectedUserBehavior:
  - An agent reads JSON to recover the current queue, process owners, resource gates and pending actions.
  - The monitor refreshes a durable snapshot without requiring conversation activity.
  - Concurrent agents cannot launch the same queued command twice or reserve the same exclusive resource.
  - Existing G4 windows appear through a hash-checked read-only adapter.
requiredTests:
  - python -X utf8 -B scripts/resource-queue/test_resource_queue.py
  - pnpm harness validate --spec harness/specs/tasks/agent-resource-queue.md
  - pnpm harness run --spec harness/specs/tasks/agent-resource-queue.md --dry-run
  - git diff --check
acceptance:
  - Queue mutations and reservations are transactional; duplicate task identities are rejected.
  - Admission evaluates fresh native free physical memory, commit headroom, CPU, disk, dependencies, exclusive resources and existing central ownership.
  - Process identity includes PID and creation time; a vanished externally tracked process is recorded with an unknown exit result.
  - Managed executions retain stdout, stderr, exit receipts and observed process-tree peaks across monitor restarts.
  - A stale, missing or mismatched central queue or frozen input prevents admission; imported requests are never dispatched automatically.
  - Source files and tests are retained; database, telemetry, logs and handoffs stay on D: outside the source tree.
docs:
  required: true
  files:
    - scripts/resource-queue/README.md
    - README.md
    - README.zh-CN.md
    - README.ja-JP.md
---

# Local resource queue

This is development-host tooling for coding agents. SQLite owns the local execution
queue and event journal. The G4 adapter derives observations from the existing
central window and its exact queue hash. Task Forest remains the project progress
source of truth.

Validation uses short local subprocesses and isolated databases under D:/tmp.
The live monitor observes the current host and G4 records. Product verification
continues through each product task's own frozen plan and grant.
