---
lifecycleStatus: active
id: autonomy-context-c06
title: 将版本化工作视图接入每次模型调用
scenario: gateway-backend-communication
taskType: runtime-bridge
diffBase: ed3475decbd04ff0153fd072cdf17d6f07a1c85b
intent: 以显式试点把原Context owner的编辑投影送入唯一装配与实际请求，在发送前核对Task合同、来源权限和最终预算。
touchedAreas:
  - README.ja-JP.md
  - README.md
  - README.ru-RU.md
  - README.zh-CN.md
  - docs/modules/context-and-memory.md
  - electron/services/workspaces-api.ts
  - harness/specs/rules/autonomy-context-system-contract.md
  - harness/specs/scenarios/autonomy-context-system.md
  - harness/specs/tasks/autonomy-context-c06.md
  - openclaw_runtime/src/agents/agent-tools.ts
  - openclaw_runtime/src/agents/embedded-agent-runner/context-working-view-runtime.ts
  - openclaw_runtime/src/agents/embedded-agent-runner/dcs-extension-deps.ts
  - openclaw_runtime/src/agents/embedded-agent-runner/extensions.ts
  - openclaw_runtime/src/agents/embedded-agent-runner/run/attempt.ts
  - openclaw_runtime/src/agents/openai-transport-stream.ts
  - openclaw_runtime/src/agents/provider-transport-fetch.ts
  - openclaw_runtime/src/agents/session-task-scope.ts
  - openclaw_runtime/src/agents/sessions/extensions/runner.ts
  - openclaw_runtime/src/agents/tools/context-agent-tools.ts
  - openclaw_runtime/src/agents/transport-stream-shared.ts
  - openclaw_runtime/src/config/runtime-feature-leaves.ts
  - openclaw_runtime/src/config/schema.help.ts
  - openclaw_runtime/src/config/schema.labels.ts
  - openclaw_runtime/src/config/types.openclaw.ts
  - openclaw_runtime/src/config/zod-schema.ts
  - openclaw_runtime/src/context-engine/context-candidate.ts
  - openclaw_runtime/src/context-engine/context-final-snapshot.ts
  - openclaw_runtime/src/context-engine/context-update-store.ts
  - openclaw_runtime/src/context-engine/context-update.ts
  - openclaw_runtime/src/context-engine/context-working-view-projection.ts
  - openclaw_runtime/src/context-engine/context-working-view-request.ts
  - openclaw_runtime/src/context-engine/prompt-contribution-authority.ts
  - openclaw_runtime/src/context-engine/rc03-seal-hook.ts
  - openclaw_runtime/src/gateway/server-methods/session-task-scope.ts
  - openclaw_runtime/src/infra/net/fetch-guard.ts
  - shared/session-task-scope.ts
  - shared/task-system/context-authority.ts
  - shared/types/workspace.ts
  - tests/unit/autonomy-context-model-call.test.ts
  - tests/unit/autonomy-context-permission.test.ts
  - tests/unit/autonomy-context-runtime-loop.test.ts
  - harness/specs/fixtures/autonomy-context-system/model-call/**
requiredRules:
  - autonomy-context-system-contract
  - autonomy-resource-owner-admission
  - context-family-boundary
  - context-runtime-kit-boundary
  - identity-scope-boundary
  - durable-task-system-boundary
  - backend-communication-boundary
  - api-client-transport-policy
  - comms-regression
  - disk-temp-policy
  - repository-artifact-retention
  - task-forest-autoclose-and-roles
  - docs-sync
requiredProfiles:
  - fast
  - comms
expectedUserBehavior:
  - 显式启用工作视图试点后，模型可通过context_update整理当前会话；成功编辑在下一次模型调用消费。
  - 每次调用读取当前任务合同；陈旧视图、来源撤销、权限失效及多替换冲突拒绝发送。
requiredTests:
  - node node_modules/vitest/vitest.mjs run tests/unit/autonomy-context-model-call.test.ts tests/unit/autonomy-context-runtime-loop.test.ts tests/unit/autonomy-context-permission.test.ts tests/unit/autonomy-context-update.test.ts tests/unit/autonomy-context-working-view-recovery.test.ts --maxWorkers=1 --no-file-parallelism
  - node openclaw_runtime/scripts/run-vitest.mjs src/context-engine/context-candidate.test.ts src/agents/openai-transport-stream.test.ts src/infra/net/fetch-guard.redirect.test.ts --maxWorkers=1 --no-file-parallelism
  - node harness/src/cli.mjs validate --spec harness/specs/tasks/autonomy-context-c06.md
  - node harness/src/cli.mjs run --spec harness/specs/tasks/autonomy-context-c06.md --dry-run
  - pnpm run contract:check
  - pnpm run comms:replay
  - pnpm run comms:compare
acceptance:
  - 显式试点沿原工具准入注册context_update，关闭时工具、prompt顺序、审批、错误、重试和存储副作用保持原行为。
  - 每次模型调用由Context Orchestrator产生唯一replacement；竞争候选、迟到编辑、任务修订、generation/epoch变化和来源pin失效按原owner拒绝。
  - 原TaskSystem合同后置恢复和全部工具schema、输出余量计入最终请求预算；未知计量保持unknown。
  - operation、revision、source pins、ContextBundle、modelCall和实际wire摘要可关联；投影与wire观察分别记账。
  - 真实本地runtime与脚本provider多工具循环、负例、关闭回退、类型和静态检查有同候选磁盘证据；场景标记driven_by agent。
  - 星驰ccs-ai/gpt-6.1-sol独立子代理回读实现与产物后给出验收结论；首次失败与未知状态保留。
docs:
  required: true
  readmeTranslations: required
  files:
    - README.md
    - README.zh-CN.md
    - README.ja-JP.md
    - README.ru-RU.md
    - docs/modules/context-and-memory.md
---

从已验收C03/C04/C05原owner接入。TF-0950的开发已有独立验收，完整集成门禁按其原记录保留；本节点开发继续，最终收口重新核对依赖和组合候选。

每项执行冻结源码与命令，检查实际资源后串行运行。临时产物位于D盘。正式节点收口读取原始回执并校验哈希。
