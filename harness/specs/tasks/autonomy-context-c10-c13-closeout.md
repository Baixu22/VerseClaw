---
lifecycleStatus: active
id: autonomy-context-c10-c13-closeout
title: 完成条件经验与配对实验的六个开发节点
scenario: gateway-backend-communication
taskType: runtime-bridge
intent: 将 TF-1003 至 TF-1008 的来源记录、条件版本、迁移隔离和实验分析作为同一候选验证并合入主线。
touchedAreas:
  - .gitattributes
  - README.md
  - README.zh-CN.md
  - README.ja-JP.md
  - README.ru-RU.md
  - harness/specs/tasks/autonomy-context-c10-c13-closeout.md
  - harness/specs/tasks/autonomy-context-c10.md
  - harness/specs/tasks/autonomy-context-c13.md
  - harness/specs/rules/autonomy-context-system-contract.md
  - openclaw_runtime/src/knowledge/sekb/policy-learning.ts
  - openclaw_runtime/src/knowledge/sekb/policy-learning-input.mjs
  - openclaw_runtime/src/knowledge/sekb/policy-learning-input.d.mts
  - openclaw_runtime/src/context-engine/context-final-snapshot.ts
  - scripts/autonomy-context-policy-learning.mts
  - scripts/autonomy-context-experiment.mts
  - scripts/capture-autonomy-policy-acceptance.mts
  - scripts/capture-autonomy-experiment-controls.mts
  - scripts/lib/rsi-candidate-evolution*.mjs
  - scripts/lib/rsi-candidate-evolution*.d.mts
  - scripts/lib/autonomy-live-adapter.mts
  - scripts/run-autonomy-live-adapter.mts
  - scripts/rsi-adoption-export.mjs
  - scripts/verify-autonomy-context-baseline.mjs
  - shared/autonomy-context-experiment.ts
  - tests/unit/autonomy-context-policy-learning.test.ts
  - tests/unit/autonomy-context-paired-behavior.test.ts
  - tests/unit/autonomy-context-experiment-controls.test.ts
  - tests/unit/rsi-candidate-evolution.test.ts
  - harness/specs/fixtures/autonomy-context-system/policy-learning/**
  - harness/specs/fixtures/autonomy-context-system/paired-evaluation/**
requiredRules:
  - autonomy-context-system-contract
  - backend-communication-boundary
  - api-client-transport-policy
  - comms-regression
  - disk-temp-policy
  - repository-artifact-retention
  - task-forest-autoclose-and-roles
  - docs-sync
  - rsi-candidate-evolution-boundary
  - rsi-experience-attribution-boundary
  - context-family-boundary
  - paired-ablation-boundary
  - reliability-aggregation-boundary
  - autonomy-resource-owner-admission
  - rsi-campaign-budget-boundary
requiredProfiles:
  - fast
  - comms
  - rsi
expectedUserBehavior:
  - 经验来源与生命周期可回读，候选和迁移分区绑定原 owner；实验结果与完整费用按原请求和实际操作复算。
requiredTests:
  - pnpm exec vitest run tests/unit/autonomy-context-policy-learning.test.ts tests/unit/autonomy-context-paired-behavior.test.ts tests/unit/rsi-candidate-evolution.test.ts tests/unit/rsi-adoption-export.test.ts tests/unit/autonomy-context-baseline.test.ts tests/unit/long-session-paired-evaluation.test.ts --maxWorkers=1 --no-file-parallelism
  - node scripts/rsi-candidate-evolution-integration.mjs
  - node scripts/verify-autonomy-context-baseline.mjs --frozen-source
  - pnpm run comms:replay
  - pnpm run comms:compare
  - pnpm harness validate --spec harness/specs/tasks/autonomy-context-c10-c13-closeout.md
acceptance:
  - C10 三项交付从独立文件及 SEKB 重开复算，重签原件幂等；候选改写、撤销重放和分区回流被拒绝。
  - C13 四臂与单因素计划可复算；真实派发控制验证送达、工具、原操作与独立结果，缺测与不足按原合同判决。
  - 原Task成本、工具与运行墙钟逐身份核对，跨试次重复记账和对报告字段重签的篡改被拒绝。
  - 源码候选完成类型、构建、定向回归及通信检查，指定模型结构化审查无待修发现，独立子代理逐节点给出 PASS 后合入本地主线。
docs:
  required: true
  files:
    - harness/specs/tasks/autonomy-context-c10-c13-closeout.md
    - harness/specs/tasks/autonomy-context-c10.md
    - harness/specs/tasks/autonomy-context-c13.md
---

# 六节点组合候选

本规格合并 C10 与 C13 的变更归属校验，继承各节点原验收要求。开发起点为 `deb42e331fbb62022ebbd6188ac9797318e54cfe`，最终候选整合本地主线 `406b62a406fec4b5785a252479253ba817e48dff`；Harness validate 和 run --dry-run 使用后者作为 `--since`。验证冻结提交、原始输入、工具结果和证据摘要，代码审查发现保留首次失败和修复回归。

C10 交付 `paired-failure-analysis.json`、`strategy-candidate-lineage.json`、`validation-decision.json`、`frozen-transfer-manifest.json`。C13 交付 `preregistered-comparisons.json`、`paired-task-results.json`、`intervention-readback.json`、`full-cost-ledger.json`、`ablation-report.json`、`adoption-verdict.json`。采集及模拟标记 agent 驱动；统计样本不足继续按原门槛输出 `EVIDENCE_INSUFFICIENT`。
