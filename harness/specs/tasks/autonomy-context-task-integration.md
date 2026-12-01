---
lifecycleStatus: active
id: autonomy-context-task-integration
title: 在当前上下文候选中集成会话与持久任务修复
scenario: gateway-backend-communication
taskType: runtime-bridge
diffBase: 97367c73dbf901db61f4a0aaa59dfbbddb5b275f
intent: 保留已验收工作视图和Task回读能力，增量集成TF0950取消、恢复、只读工具及草稿作用域修复。
touchedAreas:
  - scripts/session_task_serial_validation.py
  - scripts/session_task_serial_validation_test.py
  - README*.md
  - docs/dev/durable-task-system/DESIGN.md
  - docs/modules/multi-agent-and-tasks.md
  - electron/services/sessions-api.ts
  - electron/services/task-ledger-service.ts
  - electron/services/task-system-service.ts
  - electron/services/workspaces-api.ts
  - shared/task-system/**
  - openclaw_runtime/src/agents/agent-tools.ts
  - openclaw_runtime/src/agents/tool-mutation.ts
  - openclaw_runtime/src/agents/tool-mutation.test.ts
  - openclaw_runtime/src/agents/execution-task-barrier.ts
  - openclaw_runtime/src/agents/workspace.ts
  - openclaw_runtime/src/agents/tools/persistent-task-tool.ts
  - src/pages/Chat/index.tsx
  - src/pages/TaskLedger/ManagedTasks.tsx
  - src/stores/chat.ts
  - tests/unit/**
  - tests/e2e/session-task-review-fixes.spec.ts
  - tests/e2e/long-session-lifecycle-faults.spec.ts
  - harness/specs/tasks/autonomy-context-task-integration.md
  - harness/specs/tasks/session-task-review-fixes-20261125.md
  - harness/specs/rules/durable-task-system-boundary.md
  - harness/specs/scenarios/durable-task-system.md
  - harness/specs/fixtures/autonomy-context-system/task-integration/**
requiredRules:
  - backend-communication-boundary
  - durable-task-system-boundary
  - autonomy-context-system-contract
  - identity-scope-boundary
  - comms-regression
  - docs-sync
  - disk-temp-policy
  - repository-artifact-retention
  - task-forest-autoclose-and-roles
requiredProfiles:
  - fast
  - comms
expectedUserBehavior:
  - 取消等待原模型运行和未知效果结算；会话恢复保留Task绑定及正确代次。
  - 只读工具沿同一准入判定；迟到操作只更新原会话的消息和草稿。
  - 原C04/C05回读预算和C06工作视图继续使用同一Task与Workspace权限owner。
requiredTests:
  - node node_modules/vitest/vitest.mjs run tests/unit/session-task-review-fixes.test.ts tests/unit/session-task-workspace-bootstrap.test.ts tests/unit/chat-pending-message-queue.test.ts tests/unit/session-task-state-guidance.test.tsx tests/unit/session-task-scope-completion.test.ts --maxWorkers=1 --no-file-parallelism
  - node node_modules/vitest/vitest.mjs run tests/unit/autonomy-context-runtime-loop.test.ts tests/unit/autonomy-context-permission.test.ts tests/unit/autonomy-context-working-view-recovery.test.ts --maxWorkers=1 --no-file-parallelism
  - node node_modules/vitest/vitest.mjs run tests/unit/autonomy-context-update.test.ts tests/unit/autonomy-context-transcript-update.test.ts tests/unit/r0-2-sessions-delete-fail.test.ts tests/unit/session-lifecycle-tail.test.ts tests/unit/context-folding-contract.test.ts tests/unit/context-folding-expand.test.ts --maxWorkers=1 --no-file-parallelism
  - pnpm --dir openclaw_runtime db:kysely:check
  - node node_modules/@playwright/test/cli.js test tests/e2e/session-task-review-fixes.spec.ts --workers=1 --retries=0
  - node node_modules/@playwright/test/cli.js test tests/e2e/long-session-lifecycle-faults.spec.ts --grep "real Host deletion removes C03" --workers=1 --retries=0
  - pnpm run contract:check
  - pnpm run comms:replay
  - pnpm run comms:compare
  - node harness/src/cli.mjs validate --spec harness/specs/tasks/autonomy-context-task-integration.md
acceptance:
  - 按原提交增量集成并记录冲突解决，保留当前上下文来源、权限、Task回读预算及新模型调用身份。
  - C03 工作视图编辑、归档回读、会话删除清理和 flag-off parity 在最终组合候选上复验，并以当前源码、原C03来源绑定及独立审查完成正式验收。
  - 原会话取消、归档恢复、只读、暂停、工作区首次初始化及草稿作用域回归通过，首次失败保留。
  - 同候选类型、静态、构建、真实Electron及上下文HTTP循环有原始磁盘回执。
  - ccs-ai/gpt-6.1-sol独立验收回读原owner与证据，任务状态对应实际依赖及未完成检查。
docs:
  required: true
  readmeTranslations: required
  files:
    - README.md
    - README.zh-CN.md
    - README.ja-JP.md
    - README.ru-RU.md
    - docs/modules/multi-agent-and-tasks.md
    - docs/dev/durable-task-system/DESIGN.md
---

组合基线是C06源码62f92b5b2与证据97367c73d。TF0950来源为123cd2c62及其草稿、工具分类、首次工作区初始化后续提交。三方合并保留当前TaskSystemStore上下文读取与Workspace权限版本，代码和证据分别绑定新的组合候选。
