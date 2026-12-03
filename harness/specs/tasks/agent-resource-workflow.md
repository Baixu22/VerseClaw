---
lifecycleStatus: active
id: agent-resource-workflow
title: Shared execution facts and enforced resource admission
type: task
taskType: harness
intent: Make resource control and inter-session execution facts independent of an agent remembering to wrap commands or rewrite task summaries.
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
  - harness/specs/tasks/agent-resource-workflow.md
  - harness/specs/rules/agent-resource-queue-authority.md
  - harness/specs/fixtures/agent-resource-workflow/**
  - AGENTS.md
  - README.md
  - README.zh-CN.md
  - README.ja-JP.md
expectedUserBehavior:
  - Enqueued commands receive Task Forest memory enforcement and verified reclamation automatically.
  - Task Forest readers see current receipts, waiting reasons and stale narrative markers without another agent sending a message.
  - An unbound command, stale claim or unverifiable receipt cannot silently become a successful managed execution.
requiredTests:
  - python -X utf8 -B scripts/resource-queue/test_workflow.py
  - python -X utf8 -B scripts/resource-queue/test_resource_queue.py
  - node harness/src/cli.mjs validate --spec harness/specs/tasks/agent-resource-workflow.md
  - node harness/src/cli.mjs run --spec harness/specs/tasks/agent-resource-workflow.md --dry-run
  - git diff --check
acceptance:
  - An isolated real command runs once with a queue identity, Task Forest run identity, memory ceiling and verified process/scratch reclamation.
  - Concurrent requests preserve queue ordering and resource admission; refusal never falls back to unmanaged execution.
  - Missing/expired ownership and changed inputs prevent execution; legacy queued commands retain their frozen argv and receive runtime wrapping.
  - Successful and failed receipts are projected automatically into task and session views; missing or mismatched receipts remain unverified.
  - Event cursors and bounded waits expose new facts; stale narrative and unmanaged heavy processes are visible.
  - Live activation preserves running jobs, claims, candidate inputs and product acceptance thresholds.
docs:
  required: true
  files:
    - scripts/resource-queue/README.md
    - README.md
    - README.zh-CN.md
    - README.ja-JP.md
---

Task Forest owns task acceptance and claims. The existing execution queue owns
command scheduling and receipts. Read-time projections join them without
rewriting another owner's narrative or equating a command exit with node acceptance.
The installed Task Forest adapter is maintained in scripts/resource-queue and
installed with source checks and recoverable backups. Operational state stays on D:.
