---
lifecycleStatus: active
id: autonomy-context-c12
title: 关联上下文决策与原任务调用记录
scenario: gateway-backend-communication
taskType: runtime-bridge
diffBase: 8f85066ec4f0a9a2406019303ca55db86673eee2
intent: 将既有上下文快照的有界元数据绑定原 Task 模型调用持久化，并在现有任务报告按需展示投影、传输、来源与用量。
touchedAreas:
  - shared/task-system/context-observation.ts
  - shared/task-system/trace.ts
  - shared/task-system/runtime.ts
  - shared/task-system/store.ts
  - openclaw_runtime/src/context-engine/context-final-snapshot.ts
  - openclaw_runtime/src/context-engine/context-orchestrator.ts
  - openclaw_runtime/src/agents/embedded-agent-runner/run/attempt.ts
  - src/components/task-ledger/TaskTracePanel.tsx
  - shared/i18n/locales/*/taskLedger.json
  - tests/unit/autonomy-context-observation.test.ts
  - tests/unit/task-trace-panel.test.tsx
  - tests/e2e/autonomous-task-traceability.spec.ts
  - harness/specs/tasks/autonomy-context-c12.md
  - docs/modules/context-and-memory.md
  - README*.md
requiredRules:
  - autonomy-context-system-contract
  - durable-task-system-boundary
  - identity-scope-boundary
  - backend-communication-boundary
  - api-client-transport-policy
  - comms-regression
  - disk-temp-policy
  - docs-sync
requiredProfiles:
  - fast
  - comms
expectedUserBehavior:
  - 从任务报告按调用查看上下文来源选择、编辑版本、投影和传输身份、字符预算与原用量。
  - 历史修订与缺失传输回执明确显示，重复读取不新增调用或费用。
requiredTests:
  - node node_modules/vitest/vitest.mjs run tests/unit/autonomy-context-observation.test.ts tests/unit/task-trace-panel.test.tsx tests/unit/task-traceability.test.ts --maxWorkers=1 --no-file-parallelism
  - node node_modules/@playwright/test/cli.js test tests/e2e/autonomous-task-traceability.spec.ts --workers=1
  - pnpm run typecheck
  - pnpm run contract:check
  - pnpm run comms:replay
  - pnpm run comms:compare
acceptance:
  - 上下文观察绑定原 call/run/session/attempt 与 Task 修订，不接受跨调用和跨会话元数据。
  - 元数据只包含标识、摘要、计数和枚举；原正文和来源状态仍由原 owner 保存。
  - 缺 wire 保留 unknown，usage 和成本读取原调用结算，不从字符预算估算实际 tokens 或重复累计费用。
  - 任务报告通过既有 Host trace 按需加载；四语、键盘与迟到响应覆盖后集中验收。
docs:
  required: true
  files:
    - harness/specs/tasks/autonomy-context-c12.md
    - docs/modules/context-and-memory.md
---

C12 开发子项 TF-1013 复用 C07 开发候选与 C09/C11 已完成实现。按所有者 2026-12-01 后续要求优先开发，完整运行门禁与星驰独立验收集中执行；父节点 TF-0969 保留原验收依赖。

存储沿原 Task 事件表的 model_context_observed 观察，查询沿原 taskLedger.trace。投影在调用开始时记录，传输观察在返回时补充；调用中断仍可回读初始投影。usage 与费用继续由原 model_usage 结算。新增字段为可选，旧记录显示“未记录”。投影来源选择只说明当次组装，不提升原文信任或改变任务、权限和效果状态。
