---
lifecycleStatus: active
id: autonomy-context-c08
title: 按原材料状态选择跨会话上下文
scenario: gateway-backend-communication
taskType: runtime-bridge
diffBase: ba7e92d38da9cde20fc18bdae98ab313f304e4b7
intent: 在现有材料引用消费者内保留冲突和替代关系，并在发送前按原owner状态拒绝失效内容与歧义引用。
touchedAreas:
  - openclaw_runtime/src/agents/session-collaboration-material-prompt.ts
  - openclaw_runtime/src/agents/tools/session-collaboration-query.ts
  - tests/unit/session-collaboration-material-adoption.test.ts
  - tests/unit/autonomy-context-shared-material.test.ts
  - tests/e2e/session-collaboration-material-reuse.spec.ts
  - harness/specs/tasks/autonomy-context-c08.md
  - docs/modules/context-and-memory.md
  - docs/modules/multi-agent-and-tasks.md
  - README*.md
requiredRules:
  - autonomy-context-system-contract
  - autonomy-object-owner-boundary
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
  - 明确选择的材料在发送前重新读取原owner；原主张、反例、适用条件和证据引用保持完整。
  - 冲突、替代、撤销、过期和未知材料以当前状态及引用提示回读，旧正文不进入请求。
  - 同名任务按原task与scope区分，同工具结果ID的不同引用不以最后写入覆盖。
requiredTests:
  - node node_modules/vitest/vitest.mjs run tests/unit/autonomy-context-shared-material.test.ts tests/unit/session-collaboration-material-adoption.test.ts tests/unit/session-collaboration-material-query.test.ts tests/unit/session-collaboration-material-lifecycle.test.ts --maxWorkers=1 --no-file-parallelism
  - node node_modules/@playwright/test/cli.js test tests/e2e/session-collaboration-material-reuse.spec.ts tests/e2e/session-collaboration-material-lifecycle.spec.ts --workers=1
  - pnpm run typecheck
  - pnpm run contract:check
  - pnpm run comms:replay
  - pnpm run comms:compare
acceptance:
  - 复用session.activitySnapshot与TaskSystem材料事实，发送前批量核对原scope、generation和完整ref。
  - 可复用材料保留原claim/evidence-backed、applicability、证据、supersedes与conflictsWith；冲突和失效项只传状态与引用。
  - 旧代次、跨scope、同ID异引用、重复delivery和失效来源不能变为有效结论；上下文消费不授予writer或完成任务。
  - 同候选运行与指定星驰独立验收在集中验收阶段完成。
docs:
  required: true
  files:
    - docs/modules/context-and-memory.md
    - docs/modules/multi-agent-and-tasks.md
    - harness/specs/tasks/autonomy-context-c08.md
---

开发子项 TF-1014 属于 C08/TF-0964。当前分支包含 TF-0932 的材料生命周期与有界冲突扫描实现（de8db24c 为祖先）；父节点的正式前置验收保持。按所有者开发优先安排，只推进消费者实现并编写回归，运行验收统一延后。

消费沿原 sessions_list 材料引用与 withSessionMaterialPromptUse，不新增自动发现策略、材料存储或调度 owner。停用材料选择时原查询与持久来源保留。每次请求最多四项，正文和序列化预算沿既有边界；冲突关系只保留引用，须通过原查询另行读取双方。
