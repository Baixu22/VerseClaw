---
lifecycleStatus: active
id: autonomy-context-c13-main-live
title: 完成同检查点的真实四臂执行与回放
scenario: gateway-backend-communication
taskType: runtime-bridge
diffBase: ac6c90257e61c52ce8a02ee482b9b514571d6ddc
intent: 在既有 live adapter 上执行四臂开发样本，核对真实历史干预、独立产物和完整调用成本。
touchedAreas:
  - .gitattributes
  - README.md
  - README.zh-CN.md
  - README.ja-JP.md
  - README.ru-RU.md
  - scripts/run-autonomy-live-adapter.mts
  - scripts/lib/autonomy-live-adapter.mts
  - scripts/lib/autonomy-live-history.mts
  - shared/autonomy-context-experiment.ts
  - openclaw_runtime/src/context-engine/registry/context-item-registry.ts
  - openclaw_runtime/src/agents/embedded-agent-runner/run/preemptive-compaction.ts
  - tests/unit/autonomy-live-history.test.ts
  - tests/unit/autonomy-context-paired-behavior.test.ts
  - harness/specs/tasks/autonomy-context-c13.md
  - harness/specs/tasks/autonomy-context-c13-main-live.md
  - harness/specs/fixtures/autonomy-context-system/paired-evaluation/four-arm-live/**
requiredRules:
  - autonomy-context-system-contract
  - autonomy-resource-owner-admission
  - backend-communication-boundary
  - api-client-transport-policy
  - comms-regression
  - paired-ablation-boundary
  - disk-temp-policy
  - repository-artifact-retention
  - task-forest-autoclose-and-roles
  - docs-sync
requiredProfiles:
  - fast
  - comms
expectedUserBehavior:
  - 显式选择 main 后运行四臂；原 relevance 两臂默认保持。
requiredTests:
  - node node_modules/vitest/vitest.mjs run tests/unit/autonomy-live-history.test.ts tests/unit/autonomy-context-paired-behavior.test.ts --maxWorkers=1 --no-file-parallelism
  - node harness/src/cli.mjs validate --spec harness/specs/tasks/autonomy-context-c13-main-live.md
  - pnpm run comms:replay
  - pnpm run comms:compare
acceptance:
  - 四臂使用同一原任务检查点、模型、工具及每臂预算；实际历史和条件目录按冻结计划分别送达。
  - 准备阶段保存原来源及 owner 投影证据，成本包含准备和执行；来源或历史被改写、遗漏臂与重复调用被拒绝。
  - 脚本四臂和有界真实四臂保留原 wire、Context、Task 和独立产物，离线回放及篡改控制通过。
  - 同候选类型、定向回归、Lint、Harness 与通信检查通过，指定模型独立验收 PASS 后集成本地主线。
docs:
  required: true
  files:
    - harness/specs/tasks/autonomy-context-c13.md
    - harness/specs/tasks/autonomy-context-c13-main-live.md
---

# TF-1011

本节点沿用 C13 的 main 计划及 26,173 独立配对门槛，交付现有开发检查点的真实四臂执行能力。每臂最多四次模型请求，总上限十六次，禁自动重试；保持每次调用的未知价格和首次失败。开发样本、agent 驱动的检查点准备、真实提供方执行分别保留身份，统计不足继续输出 `EVIDENCE_INSUFFICIENT`。

同一候选先完成脚本采集与回放，再冻结源码运行有限真实调用。新增历史投影使用现有上下文 owner，原件可重开；不能用四个标签或改写一句提示代替实际干预。独立验收逐项核对源提交、命令回执、原始请求与文件结果后收口本叶；父节点 TF-0970 的正式分层采集按其完整合同继续。
