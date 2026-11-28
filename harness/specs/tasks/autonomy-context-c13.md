---
lifecycleStatus: active
id: autonomy-context-c13
title: 验证上下文与经验对实际任务的收益
scenario: gateway-backend-communication
taskType: runtime-bridge
intent: 在同一总预算下判断任务是否完成、是否少走重复失败的路，以及可归因给哪项机制。
touchedAreas:
  - harness/specs/tasks/autonomy-context-c13.md
  - shared/long-session-paired-evaluation.ts
  - scripts/context-folding-real-task-eval.mjs
  - scripts/context-inline-spill-benefit-loop-eval.mts
  - scripts/check-context-paired-integrity.mjs
  - scripts/verify-autonomy-context-baseline.mjs
  - tests/unit/long-session-paired-evaluation.test.ts
  - tests/unit/autonomy-context-baseline.test.ts
  - tests/unit/autonomy-context-paired-behavior.test.ts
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
  - paired-ablation-boundary
  - reliability-aggregation-boundary
  - rsi-experience-attribution-boundary
  - autonomy-resource-owner-admission
  - rsi-campaign-budget-boundary
requiredProfiles:
  - fast
  - comms
expectedUserBehavior:
  - 能从真实请求、实际操作、独立结果和总成本复算四臂结论，单独报告机制消融及跨任务迁移。
requiredTests:
  - node scripts/verify-autonomy-context-baseline.mjs
  - pnpm exec vitest run tests/unit/autonomy-context-baseline.test.ts tests/unit/long-session-paired-evaluation.test.ts tests/unit/autonomy-context-paired-behavior.test.ts --maxWorkers=1 --no-file-parallelism
  - pnpm run comms:replay
  - pnpm run comms:compare
  - pnpm harness validate --spec harness/specs/tasks/autonomy-context-c13.md
acceptance:
  - 比较目录本身时使用滚动摘要与不可展开的逐次目录；比较展开时两侧目录正文、顺序、预算一致。条件目录对等规模固定种子抽样，冷却只切活跃投影；语义保留对照只改可编辑投影，所有臂保留硬合同。
  - 用受控正例校准观察链；正式样本记录模型实际选择（包括未回读和失败），按独立结果评分；正确文字伴随错误操作、预先执行修复、仅开配置却未送达、关闭展开却仍可调用四类控制会被标出。
  - 执行、摘要、选择、整理、展开、失败和重试全部计入一次；token、缓存、实付费用、墙钟分别报告。缺失与未结算传播为 unknown，给出已知小计。可用原始结果复算每一项。
docs:
  required: true
  files:
    - harness/specs/tasks/autonomy-context-c13.md
---

# C13 · 验证上下文与经验对实际任务的收益

在同一总预算下判断任务是否完成、是否少走重复失败的路，以及可归因给哪项机制。 前置为C01 冻结协议、C08 跨会话来源状态、C10 封存的经验库、C11 后端能力和 C12 请求到任务结果的追踪。

论文中逐次折叠和滚动摘要平均都约占 12.1k tokens，后半程取得新最优解的频率不同。原折叠脚本先通过 `applyFix` 应用已知修复，可验证回读管道；这里要观察的是模型面对同一失败时实际选择了什么行动。[论文 §5.1](https://arxiv.org/html/2611.28244v1) · [折叠评测器](../../../scripts/context-folding-real-task-eval.mjs)

## 主实验的判决条件

C01 的独立完成评分使用 owner 操作及文件产物。原冻结协议采用质量非劣界 2 个百分点、族内错误率 0.05，并按六次比较调整。每层需要至少 26,173 个独立任务配对；先核算可用独立任务数和预算。预算只够机制试验时，按预登记出诊断报告并将主实验记为 `EVIDENCE_INSUFFICIENT`。补充消融使用自己的样本计划，不能借用主实验的样本量或显著性额度。[冻结协议](../fixtures/autonomy-context-system/baseline/v1/frozen-evaluation-policy.json)

按原协议，质量差下界大于 0 且总成本比上界不超过 1.10，或质量差下界大于 −0.02 且成本比上界不超过 0.90，才进入采用评估。p95 墙钟比受 1.10 上限约束。新增越权、假完成、未知效果重放、关键约束扭曲、源证据破坏或回退失败直接否决。正式结果写明候选、相对基线、分层、证据缺口及判决，交给 C14。

后半程以预注册的预算检查点划分。重复失败以“上一次失败已经可知、环境及关键条件仍相同、再次执行该动作”为一次；新进展须独立评分改善或已核准子目标完成。报告所有原始任务，包括提前成功、提前耗尽预算和后半程没有机会的任务，并另列后半程可观测机会。

## 开发节点

按以下依赖顺序交付。每项验收都从同一源码候选、原始输入与证据文件复算。

### 1. 冻结四臂主实验和单因素对照

区分完整策略的总体效果、目录负担、条件相关性和回读的各自贡献。

读取 C01 冻结协议、C10 只读库及 C11/C12 的实际后端和请求绑定。先在拟测候选重做配对评测器的正负控制，再封存计划。

主实验沿用 current、simple-masking、working-projection、conditioned。独立预注册补充对照，逐对冻结唯一干预、任务族、主指标、最小效应、重复次数、功效、预算、停机与缺测规则。

验收与反例

- 比较目录本身时使用滚动摘要与不可展开的逐次目录；比较展开时两侧目录正文、顺序、预算一致。条件目录对等规模固定种子抽样，冷却只切活跃投影；语义保留对照只改可编辑投影，所有臂保留硬合同。
- 按原任务检查点配对，冻结提供方、实际模型、参数、有效后端、工具、初始状态及预算；随机化臂顺序，隔离缓存和存储。验证混用提供方、错评分、未知费用及混合证据能被识别。

交付 `preregistered-comparisons.json`。注册后变更数据、候选、阈值或干预时启用新计划身份，归档原登记。

### 2. 用实际请求和操作核实每个实验臂

检验模型能否主动回读、避开旧失败并完成下一步行动。

读取已登记计划及 C09 曝光、C10 封存、C11 能力和 C12 请求跟踪。开发切片先演练干预、独立评分和负例。

逐请求核对目录摘要、可调用工具、权限与实际送达。让模型从同一检查点选择操作并执行；沿已有 owner、文件或测试回读结果。分别运行任务内积累与冻结库对新族的配对。

验收与反例

- 正例观察到模型自己选择回读或其他有效动作，并由独立结果验证；正确文字伴随错误操作、预先执行修复、仅开配置却未送达、关闭展开却仍可调用四类控制会被标出。
- 行为样本保留原始尝试、首败、任务族和实际模型/后端。缺 wire、缺结果、预算中止和未结算调用分类留痕。离线演练标明 agent 驱动；真实调用须有与冻结计划、运行、阶段、身份及预算相符的授权。

交付 `paired-task-results.json`、`intervention-readback.json`。干预串臂或环境漂移时停止该运行并保留首条失败；未结算身份先对账。

### 3. 复算任务质量、后半程进展和完整成本

判断更少重复工作是否以质量退步、费用增加或越权为代价。

读取实际请求、操作、独立评分、每次调用账本及全部首次失败。主实验和附加消融使用各自封存的分析规则。

按原任务聚类、按模型/提供方、有效后端和任务压力分层，重算配对质量差、区间、功效、成本比和 p95 延迟。用相同预算检查点定义后半程，记录已知失败重试、失效经验误用、有独立证据的新进展及其机会分母。

验收与反例

- 执行、摘要、选择、整理、展开、失败和重试全部计入一次；token、缓存、实付费用、墙钟分别报告。缺失与未结算传播为 unknown，给出已知小计。可用原始结果复算每一项。
- 按 C01 冻结门槛报告通过、不足或否决，同时公布零效应、负效应和硬否决。诊断改善与迁移收益单独报告；漏一次费用、重复一次任务、把缺测当零或错误操作配正确摘要时均不得得出收益通过。

交付 `full-cost-ledger.json`、`ablation-report.json`、`adoption-verdict.json`。保留所有尝试、负例和分层判决；证据不足或触发否决时维持受控策略和现有采用状态。

## 开工与交接

从集成前置的候选运行 `pnpm harness context --spec harness/specs/tasks/autonomy-context-c13.md`。沿现有定向用例补齐上述反例，新增用例归入 `tests/unit/autonomy-context-paired-behavior.test.ts`。实现时用当次起点作为 `--since` 运行 Harness validate 和 run --dry-run，并按通信路径运行回放与对比。

证据留在 `harness/specs/fixtures/autonomy-context-system/paired-evaluation/`，记录 `driven_by: agent`、actor、commit/tree、运行与尝试 ID、工件摘要、命令退出码和首次失败。真实调用另绑定授权与回执；离线演练记录实际调用数。C14 消费独立任务结果、完整成本和逐层判决；既有 RSI 收益与采用状态由相应运行决定。
