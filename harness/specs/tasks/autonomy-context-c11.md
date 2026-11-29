---
lifecycleStatus: active
id: autonomy-context-c11
title: 按实际后端能力消费上下文策略
scenario: gateway-backend-communication
taskType: runtime-bridge
diffBase: 682da755d2fd4a048f483eb12466fa210de5cd48
intent: 区分主机可编辑请求、原生 compaction 与不透明 backend，按实际声明能力消费上下文策略，避免双重压缩、模型名推断、缺 wire/usage 误报及插件降级扩权。
touchedAreas:
  - shared/types/session-effective-policy.ts
  - openclaw_runtime/src/context-engine/backend-capability-policy.ts
  - openclaw_runtime/src/gateway/session-effective-policy.ts
  - openclaw_runtime/src/agents/harness/context-engine-lifecycle.ts
  - openclaw_runtime/src/context-engine/registry.ts
  - openclaw_runtime/src/context-engine/context-orchestrator.ts
  - tests/unit/autonomy-context-backend-capabilities.test.ts
  - scripts/generate-autonomy-c11-evidence.mts
  - harness/specs/tasks/autonomy-context-c11.md
  - harness/specs/fixtures/autonomy-context-system/backend-capabilities/**
  - docs/modules/context-and-memory.md
  - README.md
  - README.zh-CN.md
  - README.ja-JP.md
  - README.ru-RU.md
requiredRules:
  - autonomy-context-system-contract
  - context-family-boundary
  - context-runtime-kit-boundary
  - identity-scope-boundary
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
  - 主机可编辑请求、原生 compaction 与不透明/未知 backend 按各自实际声明能力消费上下文策略，并在模型切换、能力代次变化与多模态材料出现时重算预算和可用操作。
  - 缺失 wire/usage 观察时不报已应用或零成本，不凭模型名称推断 native 能力，不同时运行两个 compaction owner，损坏插件按既有隔离机制降级到 legacy 且不扩大权限。
requiredTests:
  - node node_modules/vitest/vitest.mjs run tests/unit/autonomy-context-backend-capabilities.test.ts tests/unit/long-session-effective-policy.test.ts tests/unit/context-engine-registry-default-on.test.ts --maxWorkers=1 --no-file-parallelism
  - node openclaw_runtime/node_modules/tsx/dist/cli.mjs --tsconfig tsconfig.test.json scripts/generate-autonomy-c11-evidence.mts
  - node harness/src/cli.mjs validate --spec harness/specs/tasks/autonomy-context-c11.md
  - node harness/src/cli.mjs run --spec harness/specs/tasks/autonomy-context-c11.md --dry-run
  - pnpm run contract:check
  - pnpm run comms:replay
  - pnpm run comms:compare
acceptance:
  - 逐 backend 声明并验证 effective 能力，原生 owner 接管时仅消费其支持接口。
  - 模型切换、能力代次变化和多模态材料均重算预算和可用操作，记录 ignored/unsupported 原因。
  - 缺失 wire/usage 不报已应用或零成本；不凭模型名称推断 native 能力。
  - 不同时运行两个 compaction owner；损坏插件走现有隔离/fallback，不扩大权限。
  - 按 backend 关闭新策略后保留原生能力及原 fallback，冻结默认不变；同候选通过定向回归、类型、契约、通信、Harness 与指定模型 ccs-ai/gpt-6.1-sol 独立验收。
docs:
  required: true
  files:
    - harness/specs/tasks/autonomy-context-c11.md
    - docs/modules/context-and-memory.md
---

# C11 · TF-1012 按实际后端能力消费上下文策略

本窄规格对应任务图 `TF-0967`（C11）下的可执行实现子节点 `TF-1012`。前置 `TF-0674` 与 `TF-0960` 已完成，C06（`TF-0961`）源码与开发验收已合入本地主线，其正式任务图状态按原 `TF-0950` 集成流程保留。

## 边界与回退

- 仅复用现有 `SessionEffectivePolicy`、Harness 生命周期、`ContextEngine` 注册表隔离与 `ContextOrchestrator` 入口，不创建平行能力数据库或第二套调度权威。
- 原生能力只能由已注册 Harness、已注册 CLI 后端或显式能力声明提供，绝不根据 `modelId` 命名模式推断 `nativeMemory`、`nativeContextGating` 或 `ownsNativeCompaction`。
- 缺失 wire 回执时 `wireObserved=false` 且 `appliedOnWire=null`；缺失 usage 时 `tokens=null`、`costUsd=null`、`usageStatus="unknown"`，禁止记为已应用或零成本。
- 同一会话运行中至多存在一个活跃 compaction owner；原生后端接管时禁止叠加主机或插件自动压缩。
- 损坏的插件上下文引擎在加载、契约校验、运行抛出或返回非法 `assemble()` 形状时走既有隔离与 `legacy` 回退（其中 `compact()` / `prepareSubagentSpawn()` 首次失败立即记入隔离并向调用方传播失败以避免掩盖压缩/派生失败，后续调用均路由到 `legacy`），`owner` 回归 `core`，不继承插件权限或 `ownsCompaction`。
- 按 backend 关闭新策略（`policyDisabled` / 未传入策略）时保持原路径、原原生能力与原 fallback，不改变冻结默认。
