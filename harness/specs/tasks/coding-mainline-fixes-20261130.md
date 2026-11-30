---
lifecycleStatus: active
id: coding-mainline-fixes-20261130
title: Harden mainline coding writes and process admission
scenario: gateway-backend-communication
taskType: runtime-bridge
diffBase: d9d2f59844ab35eacc27ba6f9063316b280b373a
intent: Close the mainline coding audit findings for file mutation concurrency, stale-write tracking, command execution capacity, background pressure, process-tree termination, and bounded output capture.
touchedAreas:
  - docs/modules/workspace-and-coding.md
  - electron/services/efficiency-orchestrator.ts
  - harness/specs/tasks/coding-mainline-fixes-20261130.md
  - openclaw_runtime/packages/agent-core/src/harness/env/kill-tree.ts
  - openclaw_runtime/src/agents/agent-tools.ts
  - openclaw_runtime/src/agents/apply-patch-batch-lock.ts
  - openclaw_runtime/src/agents/apply-patch-preflight.ts
  - openclaw_runtime/src/agents/bash-raw-output-capture.ts
  - openclaw_runtime/src/agents/bash-tools.exec-runtime.ts
  - openclaw_runtime/src/agents/bash-tools.exec.ts
  - openclaw_runtime/src/agents/coding-mainline-fixes.test.ts
  - openclaw_runtime/src/agents/parse-on-touch.ts
  - openclaw_runtime/src/agents/resource-leases.ts
  - openclaw_runtime/src/agents/session-read-hashes.ts
  - openclaw_runtime/src/agents/sessions/tools/write.ts
  - openclaw_runtime/src/agents/tools/write-journal.ts
  - openclaw_runtime/src/agents/verseshell/managed-process-capacity.ts
  - openclaw_runtime/src/agents/verseshell/managed-process-reservation.ts
  - openclaw_runtime/src/agents/write-side-effects.ts
  - openclaw_runtime/src/resources/background-work-gate.ts
requiredRules:
  - backend-communication-boundary
  - adaptive-resource-pressure
  - resource-bounded-waiting
  - resource-execution-lifecycle
  - comms-regression
  - disk-temp-policy
  - docs-sync
requiredProfiles:
  - fast
  - comms
expectedUserBehavior:
  - Concurrent file mutations use one path-aware lease queue and do not deadlock when a writer enters an already-held patch batch.
  - A session's own write refreshes its stale-write basis; explicit force and allowStaleWrite options bypass the guard and record the allowance.
  - Gateway command execution shares declared host capacity, waits through bounded workspace admission, and retains capacity when process-tree termination is residual or unknown.
  - Main's shared background defer reaches runtime background work while foreground work remains admitted.
  - Failed no-op writes do not leave undo snapshots, and bounded command output preserves complete UTF-8 characters.
  - Windows delayed tree termination matches captured process creation tokens before force-killing survivors.
requiredTests:
  - node scripts/comms/replay.mjs
  - node scripts/comms/compare.mjs
  - node scripts/run-vitest.mjs run --config test/vitest/vitest.agents.config.ts coding-mainline-fixes.test.ts resource-leases.test.ts apply-patch.test.ts sessions/tools/bounded-waiting-lease.test.ts tools/stale-write-guard.test.ts tools/coding-write-admission.test.ts tools/coding-path-identity.test.ts stale-write-guard.false-block.test.ts verseshell/managed-process-pressure.test.ts bash-tools.exec.lifecycle.test.ts bash-tools.process.lifecycle.test.ts bash-tools.exec-generation-guard.test.ts
  - node_modules/.bin/vitest.cmd run tests/unit/resource-metrics-owner.test.ts tests/unit/resource-window-lifecycle.test.ts tests/unit/background-work-gate.test.ts tests/unit/resource-host-capacity-native.test.ts --maxWorkers=1 --no-file-parallelism
  - node_modules/.bin/oxlint.cmd --type-aware --type-check --tsconfig=tsconfig.json packages/agent-core/src/harness/env/kill-tree.ts src/agents/agent-tools.ts src/agents/apply-patch-batch-lock.ts src/agents/apply-patch-preflight.ts src/agents/bash-raw-output-capture.ts src/agents/bash-tools.exec-runtime.ts src/agents/bash-tools.exec.ts src/agents/coding-mainline-fixes.test.ts src/agents/parse-on-touch.ts src/agents/resource-leases.ts src/agents/session-read-hashes.ts src/agents/sessions/tools/write.ts src/agents/tools/write-journal.ts src/agents/verseshell/managed-process-capacity.ts src/agents/verseshell/managed-process-reservation.ts src/agents/write-side-effects.ts src/resources/background-work-gate.ts
  - node scripts/generate-ext-bridge.mjs
  - node_modules/.bin/tsgo.cmd --noEmit -p tsconfig.node.json --composite false
  - node_modules/.bin/eslint.cmd electron/services/efficiency-orchestrator.ts
  - node scripts/check-no-bom.mjs
  - git diff --check
  - node harness/src/cli.mjs validate --spec harness/specs/tasks/coding-mainline-fixes-20261130.md
  - node harness/src/cli.mjs run --spec harness/specs/tasks/coding-mainline-fixes-20261130.md --dry-run
acceptance:
  - Native exec admission acquires workspace and host-process capacity before spawn, transfers its session permit through PTY fallback, and releases known terminal runs once.
  - Residual, unknown, or rejected waits retain the host reservation as unknown so later admission cannot count the process as exited.
  - Same-path and overlapping file leases serialize, queued cancellation releases partial patch leases, and unrelated lease kinds retain independent queue capacity.
  - The write journal retains snapshots only when file effects remain; session read hashes are refreshed from the write result when it supplies an after hash.
  - Parse-on-touch stores the hash returned by the original read and keeps the session/path hash registry bounded.
  - Shared SQLite defer state is published by Main, stale owners are pruned, and Gateway background work resumes after pressure clears.
  - Raw command output is byte-bounded, UTF-8 safe, and spills to a private temporary file after the in-memory threshold.
  - Windows survivor termination uses captured creation tokens to avoid force-killing a PID that has been reused.
docs:
  required: true
  readmeTranslations: not-required
  files:
    - docs/modules/workspace-and-coding.md
  note: README.md, README.zh-CN.md, and README.ja-JP.md retain the existing feature entry points.
---
