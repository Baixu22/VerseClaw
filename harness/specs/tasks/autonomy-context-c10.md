---
lifecycleStatus: active
id: autonomy-context-c10
title: 从成败轨迹形成可迁移的条件经验
scenario: gateway-backend-communication
taskType: runtime-bridge
intent: 把一次尝试和可复用的经验分别表示，使训练形成的策略能够在新的任务族中独立受测。
touchedAreas:
  - harness/specs/tasks/autonomy-context-c10.md
  - openclaw_runtime/src/knowledge/sekb/**
  - scripts/lib/rsi-candidate-evolution*.mjs
  - scripts/rsi-adoption-export.mjs
  - tests/unit/rsi-adoption-export.test.ts
  - tests/unit/rsi-candidate-evolution.test.ts
  - tests/unit/autonomy-context-policy-learning.test.ts
  - harness/specs/fixtures/autonomy-context-system/policy-learning/**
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
requiredProfiles:
  - fast
  - comms
  - rsi
expectedUserBehavior:
  - 每条策略可追溯至带条件和反例的尝试，可撤销，并能输出一个供新任务只读使用的固定版本。
requiredTests:
  - pnpm exec vitest run tests/unit/rsi-candidate-evolution.test.ts tests/unit/rsi-adoption-export.test.ts tests/unit/autonomy-context-policy-learning.test.ts --maxWorkers=1 --no-file-parallelism
  - node scripts/rsi-candidate-evolution-integration.mjs
  - pnpm run comms:replay
  - pnpm run comms:compare
  - pnpm harness validate --spec harness/specs/tasks/autonomy-context-c10.md
acceptance:
  - 从每份摘要重开原记录，逐项核对来源、版本和执行结果。否定、临时有效范围、已知失败和未结算效果经连续整理及恢复后语义一致。
  - 从一组成败对生成候选，读回父子摘要、原操作及反例；在相符与相反条件上分别重放。相似正文但条件互斥时保留两个分支，或记录拒绝合并的理由。
  - 登记库、拆分、来源版本、输入及评分器摘要。新任务臂开跑前与结束后库摘要相同；同一原题、近重复、变体或重试只能属于同一分区。
docs:
  required: true
  files:
    - harness/specs/tasks/autonomy-context-c10.md
---

# C10 · 从成败轨迹形成可迁移的条件经验

把一次尝试和可复用的经验分别表示，使训练形成的策略能够在新的任务族中独立受测。 前置为C09 的选择与采用回执、TF-0855 的归因和 TF-0856 的版本化候选演化。

论文在每道任务开始时重建技能库。任务内的后半程改善提供了形成经验的假设；跨任务结论需要在来源独立的新任务族上另测。既有候选演化将训练、验证和最终留出分区，并由独立评测器决定结果。[论文 §3 与局限](https://arxiv.org/html/2611.28244v1) · [候选演化规则](../rules/rsi-candidate-evolution-boundary.md)

## 训练与迁移交接

同一来源、同构变体、修改版及重试分到同组。为真正的新族迁移另封存未参与生成和选优的任务族；C01 同族不同样例的留出只支撑其原比较。开发阶段可以比较候选并登记被淘汰版本。首次读取最终结果前封存训练源、开发选择记录、任务族划分及库内容，附原始摘要和执行身份。后续修改候选使用新的版本与留出集合。

任务内实验在每题起点重置库，各臂从同一状态开始。跨任务比较使用相同历史表示和预算；实验库或空库分别只读挂载，任务间隔离缓存。独立结果由 C13 产生，C10 交付可重复校验的封存和污染负控。

## 开发节点

按以下依赖顺序交付。每项验收都从同一源码候选、原始输入与证据文件复算。

### 1. 把成功与失败尝试整理为可回读的记录

让后续尝试能找到已经失败的行动、成立条件及尚未查清的问题。

从训练轨迹中取同一原任务、环境版本、检查点的可比尝试，包含成功、首次失败和未知操作结果。沿 ContextItem/ContextHandle 回读源记录。

在现有 SEKB 轨迹投影保存条件、行动、观察、未知项、相对前次的变化和证据引用。摘要与经验候选保持独立；只给有独立操作或文件结果的对照标记成功或失败。

验收与反例

- 从每份摘要重开原记录，逐项核对来源、版本和执行结果。否定、临时有效范围、已知失败和未结算效果经连续整理及恢复后语义一致。
- 同输入但环境换版的尝试单列，错误引用、反转否定、扩大临时范围、把未知写成成功均被拒绝。保留第一次失败，重复导入按原尝试身份去重。

交付 `paired-failure-analysis.json`。停用尝试摘要投影，既有轨迹引用继续可读。

### 2. 生成带反例且可撤销的经验版本

让有效建议保留适用边界，避免把偶然成功提升为普遍规则。

使用上一项可比的成败对以及训练分区的版本化采用记录，引用独立操作结果。

通过 `scripts/lib/rsi-candidate-evolution.mjs` 生成条件、建议行动、理由、反例、适用范围、父版本和来源引用。区分避免重复失败和引导新尝试的建议；合并、接受、撤销走 SEKB 原生命周期。

验收与反例

- 从一组成败对生成候选，读回父子摘要、原操作及反例；在相符与相反条件上分别重放。相似正文但条件互斥时保留两个分支，或记录拒绝合并的理由。
- 来源被替代、缺反例支持、只有自述采用或重复导入时，不得增加独立支持数或自动晋升。撤销后旧版本退出新请求；旧运行仍按原始版本可复算。

交付 `strategy-candidate-lineage.json`。停止选择新版本并切回上一已接受版本，保留谱系和首次结果。

### 3. 分开封存任务内学习与跨任务迁移

让新任务的结果独立检验过去学到的经验。

沿用候选演化的训练、开发验证和最终留出规则。先按任务族及共同来源去重，再冻结拆分、训练生成的库、候选、选择规则和独立评分器。

为任务内实验逐任务初始化空库，只允许从本任务先前尝试积累。迁移实验对新任务族分别装入冻结经验库和对应的无经验对照，两者都关闭回写；候选修改仅使用训练，筛选仅使用开发验证。

验收与反例

- 登记库、拆分、来源版本、输入及评分器摘要。新任务臂开跑前与结束后库摘要相同；同一原题、近重复、变体或重试只能属于同一分区。
- 用重复族、留出结果回流、迟到写入、写回缓存和测试后重新挑选赢家作负控。发现污染保留原尝试并隔离该版本；任务内与迁移各自输出独立报告，封存交给 C13。

交付 `validation-decision.json`、`frozen-transfer-manifest.json`。撤回受污染候选，在新开发版本重做拆分并保留已消费的留出身份。

## 开工与交接

从集成前置的候选运行 `pnpm harness context --spec harness/specs/tasks/autonomy-context-c10.md`。沿现有定向用例补齐上述反例，新增用例归入 `tests/unit/autonomy-context-policy-learning.test.ts`。实现时用当次起点作为 `--since` 运行 Harness validate 和 run --dry-run，并按通信路径运行回放与对比。

证据留在 `harness/specs/fixtures/autonomy-context-system/policy-learning/`，记录 `driven_by: agent`、actor、commit/tree、运行与尝试 ID、工件摘要、命令退出码和首次失败。真实调用另绑定授权与回执；离线演练记录实际调用数。C13 获得只读库、成对任务和污染控制结果。
