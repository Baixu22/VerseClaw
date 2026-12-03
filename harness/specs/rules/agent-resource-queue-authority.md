---
id: agent-resource-queue-authority
title: Resource queue ownership and process evidence
type: ai-coding-rule
severity: error
---

# Resource queue ownership and evidence

- Use scripts/resource-queue/resource_queue.py for the local agent execution queue.
  Read status.json or the status command when resuming coordination.
- Identify processes with both PID and creation time. Preserve unknown exits and
  unfinished executions until an agent reconciles their actual artifacts.
- Reserve resources transactionally before launching. Recheck resource and source
  bindings immediately before the command starts. Preserve first-run failures;
  use a new task identity for another command attempt.
- Treat Windows GlobalMemoryStatusEx physical availability and commit headroom as
  the admission measurements. Keep sampling timestamps and concrete wait reasons.
- Existing G4 state is a read-only authority input. Follow currentReadyQueue and
  verify currentReadyQueueSha256. Active ownership blocks new local dispatch.
  Imported requests record their frozen inputs and retain execution authority in
  the original coordinator; a queue entry does not create a grant.
- The monitor may start and stop its own observer. It does not terminate workloads
  to recover resources. Resource pressure and elapsed-budget breaches produce
  recorded attention states.
- Store operational databases, telemetry, receipts and command output on D:.
  Keep secrets in the inherited environment and out of task argv and JSON records.
- Mark records driven_by: agent and keep project acceptance tied to its own
  candidate and receipts.
- Registered workspaces submit commands through the shared queue. The worker
  applies Task Forest memory limits, waits for descendants, and verifies resource
  receipts against the resource database before recording managed success.
- Validate the active task claim and actual execution worktree before admission
  and launch. A separate candidate requires an explicit same-repository commit
  binding. Missing identity or stale ownership fails closed.
- Read task_forest.py work or the execution projection on show/list/todo before
  reporting execution state. Use event cursors for waits. Narrative updates do
  not replace receipts, and resource completion does not close product acceptance.
- Pending executions and unverified receipts prevent task closeout. Old queue
  successes remain labelled legacy_completed with their original evidence scope.
