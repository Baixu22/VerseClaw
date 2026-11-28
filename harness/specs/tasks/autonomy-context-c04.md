---
lifecycleStatus: active
id: autonomy-context-c04
title: 按任务阶段和原用量回执约束上下文维护
scenario: gateway-backend-communication
taskType: runtime-bridge
diffBase: 89ce35af1bc248a030b86ed2d17e25b6a6d8da81
intent: 复用turn ledger、Task用量owner与波次调度，明确全窗口和增强预算，按阶段、来源版本与全成本给出有界维护决策。
touchedAreas:
  - openclaw_runtime/src/context-engine/context-maintenance-budget.ts
  - openclaw_runtime/src/context-engine/turn-injection-budget.ts
  - openclaw_runtime/src/agents/loop-context-pack.ts
  - openclaw_runtime/src/agents/embedded-agent-runner/prompt-cache-observability.ts
  - tests/unit/autonomy-context-maintenance.test.ts
  - tests/unit/prompt-cache-observability.test.ts
  - tests/unit/prompt-cache-hit-rate.test.ts
  - tests/unit/tf0447-prompt-cache-benchmark.test.ts
  - harness/specs/tasks/autonomy-context-c04.md
  - harness/specs/fixtures/autonomy-context-system/maintenance/**
  - docs/modules/context-and-memory.md
  - README.md
  - README.zh-CN.md
  - README.ja-JP.md
  - README.ru-RU.md
requiredRules:
  - autonomy-context-system-contract
  - autonomy-resource-owner-admission
  - durable-task-system-boundary
  - identity-scope-boundary
  - context-family-boundary
  - context-runtime-kit-boundary
  - backend-communication-boundary
  - api-client-transport-policy
  - comms-regression
  - prompt-cache-observation-boundary
  - disk-temp-policy
  - repository-artifact-retention
  - task-forest-autoclose-and-roles
  - docs-sync
requiredProfiles:
  - fast
  - comms
expectedUserBehavior:
  - 原任务剩余行动、回读次数、费用和时间约束维护；超额保留原流程及失败回执。
  - 修订、撤销和硬容量事件立即重新判定，匹配热缓存只延后非紧急压力整理。
requiredTests:
  - pnpm exec vitest run tests/unit/autonomy-context-maintenance.test.ts tests/unit/loop-context-pack.test.ts tests/unit/resource-aware-wave-scheduler.test.ts tests/unit/prompt-cache-observability.test.ts --maxWorkers=1 --no-file-parallelism
  - pnpm run comms:replay
  - pnpm run comms:compare
  - pnpm harness validate --spec harness/specs/tasks/autonomy-context-c04.md --since 89ce35af1bc248a030b86ed2d17e25b6a6d8da81
  - pnpm harness run --spec harness/specs/tasks/autonomy-context-c04.md --since 89ce35af1bc248a030b86ed2d17e25b6a6d8da81 --dry-run
acceptance:
  - 全模型窗口、合同/bootstrap/tool schema与输出预留来自owner快照，增强注入仍以字符独立核算；缺失数据保留unknown。
  - 整理、回读、失败与重试用量按原调用身份去重，保存已知小计和未知分项，不按字符伪造token/费用。
  - 阶段、任务修订、压力、恢复和显式请求触发有界决策；短任务允许不整理；热缓存不能延迟撤销/修订/硬容量。
  - 相同owner/来源/投影恢复无需重写前缀；新模型/代次/版本重算；已开始或完成的波次保持原调度。
  - 冻结C01维护上限：25%行动份额、相同缺口2次回读、32768字节；超维护预算返回原流程且不重置原owner计数。
  - 真实生产函数定向回放、严格受影响类型检查、相关lint/Harness/comms和指定模型审查通过；budget-ledger.json、maintenance-decisions.json、cache-cost-observations.json绑定源码与回执。
docs:
  required: true
  readmeTranslations: required
  files:
    - docs/modules/context-and-memory.md
    - README.md
    - README.zh-CN.md
    - README.ja-JP.md
    - README.ru-RU.md
---

C04在独立工作树实现，基于包含已验收C02的89ce35af1。C03在另一活动工作树推进。C04只消费原Task、权限、资源和用量owner的当前快照；上下文投影不授予权限、不释放未结算资源。

维护决策以同步owner回读重新核对派发身份；本叶在现有turn ledger和LoopContextPack上提供可调用的预算与解释接口。C06负责显式试点中的工具注册与最终请求装配，关闭时原入口字节保持。原ResourceAwareWaveScheduler按planned/started/completed处理，回放直接核对其波次不变式。

原始日志和故障注入留在D:/tmp/autonomy-context-c04-20261126-01a2136f；精选证据留在harness/specs/fixtures/autonomy-context-system/maintenance/v1。每跑次使用新目录和新资源任务身份，C01冻结输入及其首次失败保持可追溯。
