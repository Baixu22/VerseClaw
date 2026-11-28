---
lifecycleStatus: active
id: autoresearch-context-development-plan
title: 从 Autoresearch 对照实验到上下文与经验开发节点
taskType: planning
intent: 细化 C09、C10 和 C13 的实现、实验对照和独立验收，沿用自治上下文既有前置及 C01 协议。
diffBase: 704f565238581d293263ff7e5c39fa7739686ac8
touchedAreas:
  - harness/specs/tasks/autoresearch-context-development-plan.md
  - harness/specs/tasks/autonomy-context-c09.md
  - harness/specs/tasks/autonomy-context-c10.md
  - harness/specs/tasks/autonomy-context-c13.md
requiredProfiles:
  - fast
requiredRules:
  - autonomy-context-system-contract
  - paired-ablation-boundary
  - reliability-aggregation-boundary
  - rsi-experience-attribution-boundary
  - rsi-candidate-evolution-boundary
  - repository-artifact-retention
  - task-forest-autoclose-and-roles
  - disk-temp-policy
expectedUserBehavior:
  - 开发者可以找到每项工作的代码入口、前置、反例、证据文件及回退方法。
requiredTests:
  - node harness/src/cli.mjs context --spec harness/specs/tasks/autoresearch-context-development-plan.md
  - node harness/src/cli.mjs validate --spec harness/specs/tasks/autoresearch-context-development-plan.md
  - node harness/src/cli.mjs run --spec harness/specs/tasks/autoresearch-context-development-plan.md --dry-run
acceptance:
  - 三份开发合同包含九项可独立验收的工作，每项对应唯一父节点、输入、负控和产物。
  - 正式任务图记录九项工作及前置，提案基于当前图，原实现进度和历史可回读。
  - 原四臂判决和附加消融分别预注册，任务内积累和独立新任务族迁移分别测量。
docs:
  required: true
  files:
    - harness/specs/tasks/autoresearch-context-development-plan.md
    - harness/specs/tasks/autonomy-context-c09.md
    - harness/specs/tasks/autonomy-context-c10.md
    - harness/specs/tasks/autonomy-context-c13.md
---

# 让记忆改善下一次行动

交付目标是在相同总预算下检验任务后半程的重复失败和旧经验误用是否减少，以及任务能否取得经独立验证的新进展。最终质量、成本和采用资格沿用 C01 的冻结协议。后半程只是诊断窗口，任务提前成功也计入最终质量。

## 实验依据与本地起点

| 观察 | 开发问题 | 负责节点 |
|---|---|---|
| 论文中折叠与滚动摘要的平均上下文都约 12.1k tokens，逐次目录同时增加了可寻址历史和展开能力 | 分别测量目录组织与按需回读对下一次行动的贡献 | C10 产出逐次记录，C13 实施两个单因素对照 |
| 删除未选技能同时改变目录大小和条目内容，选择器还会漏掉适用条目 | 加入等规模抽样对照，并以独立标注的适用机会衡量漏检 | C09 |
| 论文逐任务重置技能库 | 冻结训练库后，在事先隔离的新任务族上另测迁移 | C10 封存，C13 评分 |
| C01 脚本两臂各通过 24/30，出现否定丢失、临时约束扩大和失效经验采用 | 复用 C02 的语义状态，补连续整理反例和请求时版本重核 | C09、C10 |
| 旧折叠脚本预先应用修复，旧文本评分可在错误行动时命中关键词 | 用真实请求、受控工具操作、文件或测试作为独立评分输入 | C13 |

论文在同一迭代框架内对三个模型和两个基准分别比较机制。C01 的 24/30 来自无模型调用的工程回放。评测器修复候选 `f20d6b9ebc526527b3b9990f6098718c33bcbf10` 属于独立研究分支，在 C13 用其结果前先比对实际集成版本及负控。 [论文 §3–5](https://arxiv.org/html/2611.28244v1) · [C01 离线读回](../fixtures/autonomy-context-system/baseline/v1/offline-readback.json) · [原自治上下文设计](../guides/autonomy-context-system-design.md)

## 工作顺序与交付

| 父节点与开工条件 | 第一项 | 第二项 | 第三项 |
|---|---|---|---|
| C09 / TF-0965，依赖 C06、TF-0687、TF-0855 | TF-1000 追踪适用机会、提供、选中、实际请求及采用 | TF-1001 比较条件目录与固定种子等规模目录 | TF-1002 按机会冷却与恢复，验证撤销及关闭回退 |
| C10 / TF-0966，依赖 C09、TF-0855、TF-0856 | TF-1003 将成败和未知尝试保留为可回读记录 | TF-1004 生成有反例、版本、父源的可撤销候选 | TF-1005 分开封存任务内库与跨任务只读库 |
| C13 / TF-0970，依赖 C01、C08、C10、C11、C12 | TF-1006 核验评测器并预注册四臂及补充消融 | TF-1007 在实际请求与操作上核实干预和独立评分 | TF-1008 重算分层质量、后半程进展、全成本与判决 |

每组按从左到右的顺序实施。第一项继承父节点的外部前置，后一项消费前项落盘证据；父节点按原验收合同和三个子项收口。C14 消费 C13 的判决。首个关键依赖 C06 将可编辑工作投影接入实际模型请求，从而能查明经验是否真的进入请求。 [C09 开发合同](autonomy-context-c09.md) · [C10 开发合同](autonomy-context-c10.md) · [C13 开发合同](autonomy-context-c13.md)

2026-11-26，九项工作以 `proposed` 登记。规划候选 `45e1d2f7b` 通过四份合同的 context、差异校验与 dry-run；正式图回读确认了 26 条父子及执行依赖边。完整导出与 1,650 个可读快照逐帧一致。

核对历史基线可以直接读取 Git 对象，例如 `git show 704f565238581d293263ff7e5c39fa7739686ac8:harness/specs/fixtures/autonomy-context-system/baseline/v1/frozen-evaluation-policy.json`。同目录的 `offline-readback.json` 保存逐场景结果。

## 实施与判决

1. **先复现能排除错误结论的反例。** 在相同任务修订上分别投放过期经验、错误作用域、摘要正确但实际操作错误、未知费用。保留首次结果；观察链缺失时记为未知。
2. **在开发切片冻结实验。** 冻结来源和候选、任务族、实际提供方与模型、后端、消息/工具摘要、独立评分、样本量、预算及停止规则。所有臂的权限、有效约束与任务合同一致。
3. **分开工程验收与行为测量。** 脚本验证选择、回读、费用和撤销等机制。模型从检查点自主继续并产生可独立评分的行为时，才形成任务质量样本。先核对当次授权和资源上限；未结算调用按原身份对账。
4. **按原始任务结算。** 同题变体、连续尝试和重试归回同一簇。各臂保留首败和实际消耗，报告效应量、区间、费用、延迟和未知项。冻结留出只读；样本或授权预算不足时交付能复算的诊断与 `EVIDENCE_INSUFFICIENT`。硬否决、负效应和零效应同样进入报告。

**怎样解释结果。** 按最初分配的所有任务估计效应。实际回读、引用和采用属于干预后的行为，可用于定位原因。只挑实际使用过经验的任务，会把任务难度和选择器偏差混入收益。如果两个小目录都优于完整目录，条件筛选的额外收益仍由“条件目录对等规模抽样”的区间单独判断。任务内改善与新任务族迁移分别下结论。

每个节点的开发合同列出负责的源码、正反用例、文件名及关闭回退。C13 的行为评测按确认的真实操作和独立任务结果给分，RSI 迁移采用由相应冻结运行裁决。 [C01 冻结判决规则](../fixtures/autonomy-context-system/baseline/v1/frozen-evaluation-policy.json) · [RSI 经验归因边界](../rules/rsi-experience-attribution-boundary.md)
