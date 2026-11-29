# TF-1003 至 TF-1008 独立整合验收预检

状态：`PENDING_REFREEZE_AND_FINAL_R2`。r32 确认 r31 身份快照修复，但给出完整成本事件子集遗漏的实际 P1，overall_correctness 为 patch is incorrect。185 项单测通过原件已读；新成本完整性补丁及三个负控已完成定点静态核查，等待 mechanism-r48/types-dev-r48/checks-dev-r39、r33、新冻结候选及 final-r2 原件，六节点尚未形成最终验收或合入判定。

首次检查：2026-11-29 17:46；增量核查：17:56、18:07，Asia/Shanghai。

## 0A. r32 成本事件完整性增量核查

### 已确认的发现与修复

- 原件：`D:/tmp/tf1003-tf1008-20261129/review-r32.json:4-16`、`D:/tmp/tf1003-tf1008-20261129/review-r32-disposition.md:3-7`。r32 接受 r31 的确认/生成快照修复，同时指出：live verifier 把调用方保存的 usageEvents 当作完整成本事件子集，遗漏一条纯文本调用后重算 trace、bindings、observation、report 和哈希，仍可能给出完整账本。r32 判定为 patch is incorrect，P1 保留待验。
- 已核对直接消费者：`C:/Users/27933/.codex/worktrees/tf1000-tf1001-main-20261128/ClawX/shared/task-system/trace.ts:271-303`，projectTaskTraceCosts 从 snapshot.runEvents 与 snapshot.usageEvents 派生运行与调用账本，因而在投影前验证这两个子集是本缺口的直接修复点。
- 具体补丁：`C:/Users/27933/.codex/worktrees/tf1000-tf1001-main-20261128/ClawX/scripts/run-autonomy-live-adapter.mts:188-200`。重建 trace 之前，先拒绝非空 descendants；再要求 usageEvents 严格等于 events 对 model_call_started/model_usage/model_usage_conflict 的完整过滤结果，runEvents 严格等于 events 对 run_started/run_finished 的完整过滤结果；同时要求目录中的全部 wire-N.request.json / wire-N.response.json 文件名与 raw.wires 派生的集合逐项相等。
- 新检查先于 readTaskTrace 和逐 wire 核对。它把保留的完整 owner 事件与费用投影重新关联，并使未索引的物理 wire 文件成为明确错误。定点静态核查支持该补丁针对 r32 的遗漏路径；执行验证尚待本轮原件。

### 三个新增负控的实际构造

原件脚本：`D:/tmp/tf1003-tf1008-20261129/verify-live-controls.mts`。本次只读代码，未运行该脚本。

1. `omitted-owner-call`（第 33-50 行）：要求最后一条 wire 不对应任何操作，确认为纯文本调用；只从 usageEvents 与 wire 索引删除该 callId，保留 ownerSnapshot.events、snapshots 和物理请求/响应文件。然后重新投影 trace、重建 bindings、重算 row 成本与请求集合。第 120-134 行继续重算 analysis、report.modelCalls、tokens 及 integrity。第 143-145 行要求实际失败信息包含 `LIVE_OWNER_USAGE_EVENTS_DRIFT`，避免以其他前置失败代替本项检查。
2. `owner-run-events`（第 35 行）：仅移除 runEvents 一项，保留完整 events；第 144-145 行要求 `LIVE_OWNER_RUN_EVENTS_DRIFT`。
3. `omitted-wire-index`（第 36 行）：仅移除 wire 索引一项，保留磁盘 wire 文件；第 144-145 行要求 `LIVE_WIRE_FILE_COVERAGE`。

最终读取新控制产物时，需比对原 capture 与 mutant 的完整 events、snapshots 和各物理 wire 字节，核实上述保留条件；同时核对 results.json 与逐项原始日志中的预期拒绝原因。

### 单测原件与待完成批次

- 已读取 `D:/tmp/tf1003-tf1008-20261129/confirm-snapshot-r1/unit.json`：185 total / 185 passed / 0 failed / 0 pending，两个新增身份快照回归的 assertionResults 均为 passed。`confirm-snapshot-r1/result.json` 记录 passed=true，候选为 fc60826fe6c8831e398f79419818685473d7c737、dirty=true。该原件确认 r31 修复回归的执行结果。
- 已读作业定义 mechanism-r48、types-dev-r48、checks-dev-r39，三者均绑定 live verifier 与临时负控脚本；types 依赖 mechanism，checks 依赖 types。机制 gate 在 `D:/tmp/tf1003-tf1008-20261129/gates.mjs:33-36` 调用负控并保留 tamper-results.json。
- `D:/tmp/tf1003-tf1008-20261129/review-r33-job.json` 明确使用 branch 模式、基点 406b62a406fec4b5785a252479253ba817e48dff 及 `ccs-ai/gpt-6.1-sol`。本次检查时 review-r33.json 与 mechanism-r48/tamper-results.json 尚不存在。
- HEAD 与 main 仍为上一轮提交；当前源码有三个 dirty 文件，共 56 行新增、1 行删除。确认/生成修复保持在该候选中，新的成本完整性修改尚待提交和重新冻结。

本次新增读取对象的 SHA-256：

| 路径 | SHA-256 |
|---|---|
| `C:/Users/27933/.codex/worktrees/tf1000-tf1001-main-20261128/ClawX/scripts/run-autonomy-live-adapter.mts` | `3f18134a4cb4693360957e75aaf122b551f0edc5b20a8ded26bfc6c187798b90` |
| `D:/tmp/tf1003-tf1008-20261129/verify-live-controls.mts` | `ae061f4ec0e8f441b994af648d8761bed1b945ee292d81db55da17263d0aeec9` |

本项当前结论为 `P1_ACCEPTED_STATIC_FIX_PRESENT_PENDING_EXECUTION`。TF-1007/TF-1008 的最终完整性判定需读取修复后的原始控制结果，随后与六节点一起绑定新冻结候选和 final-r2。C13 26,173 原门槛及 EVIDENCE_INSUFFICIENT 判据保持。

## 0. r31 处置与修复增量核查（17:56 历史记录）

### 审查结果与候选状态

- 已读取 `D:/tmp/tf1003-tf1008-20261129/review-r31-disposition.md:3-7`，并与 `D:/tmp/tf1003-tf1008-20261129/review-r31.json:2-5` 原件比对。JSON 的 findings 为空且 overall_correctness 为 patch is correct，但 explanation 明确指出确认对象可在原件校验与写入之间替换，并记录一项发现被过滤为范围外。该结果归类为 `CONTRADICTORY_REVIEW_NOT_ACCEPTED`；保留原件，不作为 CLEAN。
- r31 中央回执虽为 completed/exit 0/sourceUnchanged/treeExited，其进程成功状态不能消除审查内容的矛盾。回执：`D:/ClawX-acceptance/resource-queue/runs/tf1003-1008-20261129-review-r31/receipt.json`。
- 当前 HEAD 仍为 `fc60826fe6c8831e398f79419818685473d7c737`，main 仍为 `406b62a406fec4b5785a252479253ba817e48dff`；当前工作树有两个 dirty 文件，差异为 47 行新增、1 行删除。下面第 1 至 4 节的干净候选及哈希记录是 17:46 的历史快照，新修复须重新冻结和绑定。

### 修复源码与两个回归

- confirm：`C:/Users/27933/.codex/worktrees/tf1000-tf1001-main-20261128/ClawX/scripts/lib/rsi-candidate-evolution-policy.mjs:379-384` 使用 `readConditionalExperienceCandidate` 的返回值覆盖 candidate，并在第一次 await 前 `structuredClone(options)`。该读取函数在同文件 `459-479` 同步核对原 owner 记录及派生语义，返回 `structuredClone(entry.payload)`，确认路径因此与调用方对象脱离。事务在 `393-418` 使用该候选和 options 快照，保留来源与文件再校验。
- generate：同文件 `319-320` 在异步来源回读前执行 `structuredClone(input)`；`343-367` 的 parent 读取、候选身份和持久化继续使用这份快照。
- 确认回归：`C:/Users/27933/.codex/worktrees/tf1000-tf1001-main-20261128/ClawX/tests/unit/autonomy-context-policy-learning.test.ts:509-534` 先破坏 child 来源，再在父候选来源回读期间把调用方 candidate 替换为 child，并改写 options.sessionId/actor；断言只激活原 parent、confirmation 保留原身份，直接确认损坏 child 仍拒绝且不产生确认记录。fixture 的父子来源分别由同文件 `162-180` 建立。
- 生成回归：同测试文件 `536-551` 在 reopen 回调中改写调用方 id/actor/reason/parent；断言产物保留原身份和 null parent、仅原 id 被持久化。
- 定点静态结论：以上修改与 r31 已确认的可变调用方对象竞态相对应；新增回归直接覆盖两种变异入口。执行结论等待该修复对应的 unit/types 原件。

本次读取的两份 dirty 文件 SHA-256：

| 路径 | SHA-256 |
|---|---|
| `C:/Users/27933/.codex/worktrees/tf1000-tf1001-main-20261128/ClawX/scripts/lib/rsi-candidate-evolution-policy.mjs` | `244bba03b87eda99ded5ca0bd505a2d0e3953a760da5d3853ad134a75ece035a` |
| `C:/Users/27933/.codex/worktrees/tf1000-tf1001-main-20261128/ClawX/tests/unit/autonomy-context-policy-learning.test.ts` | `b2d71e384aaff16afc957236163a4c14cf2ed91e7033893cca33febc3ef7fb8a` |

### 审查与最终验证接续

- `D:/tmp/tf1003-tf1008-20261129/review-r32-job.json` 的实际 argv 为 `--mode branch --base 406b62a406fec4b5785a252479253ba817e48dff --model ccs-ai/gpt-6.1-sol`，prompt 已附 r31 disposition。检查时 `review-r32.json` 尚未生成。
- 已只读 inspect final-r1 七个中央作业：`tf1003-1008-20261129-{mechanism,delayed,types,build,checks,controls,live}-final-r1`，七项均为 cancelled、processes 为空、无 run 目录和 receipt，符合零派发撤销。`D:/tmp/tf1003-tf1008-20261129/final-versions-r1.json` 保留为已取消索引，不再作为最终验证入口。
- 等待 r32 的无矛盾结构化审查、修复后 unit/types、新冻结 commit/tree 与 final-r2。后续最终七阶段、manifest/source-bindings 和逐节点结论须统一绑定新候选。C13 26,173 门槛及统计不足判定沿用原合同。

本次增量只读取 disposition、相关函数/fixture/新增回归、review 作业定义及七项取消状态；唯一写入为本预检记录。

## 1. 首轮候选身份与整合范围（17:46 历史快照）

- 工作树：`C:/Users/27933/.codex/worktrees/tf1000-tf1001-main-20261128/ClawX`。只读核查时 `git status --short` 为空。
- 冻结提交：`fc60826fe6c8831e398f79419818685473d7c737`。
- 冻结 tree：`f13235716c94a4dcd8edff3f8cca4dad6c447c1f`。
- 本地 main 与整合基点：`406b62a406fec4b5785a252479253ba817e48dff`，tree `cf7b07558ba515c272f0c29f36babb9ccec1c576`。该基点是冻结候选祖先。
- 开发源码提交：`64ae5795e4c13e4952ae5138727213bc4e5a18e4`，其与整合基点的共同祖先为 `deb42e331fbb62022ebbd6188ac9797318e54cfe`。
- 相对整合基点共 29 个变更文件，6,401 行新增、132 行删除。独立计算两支变化集合的交集，确认为 `README.md`、`README.zh-CN.md`、`README.ja-JP.md`、`README.ru-RU.md`。
- 对 `integration-commit.json` 的全部 29 项分别重算工作树文件 SHA-256 与冻结提交 Git blob 字节 SHA-256，两组均无不匹配。该清单自身 SHA-256 为 `9715cc7e4962f5586761f7b953a3b861b5e96322d1c0817f91310a17040dc430`。

身份原件：`D:/tmp/tf1003-tf1008-20261129/integration-commit.json:3-49`、`D:/tmp/tf1003-tf1008-20261129/source-commit.json:3-9`。

## 2. 当前影响最终判定的缺口

1. final-r1 已零派发撤销，当前修复尚未重新冻结。等待新候选和 final-r2 索引，逐项检查 mechanism、delayed、types、build、checks、controls、live 的原始 `candidate.json`、`result.json`、子结果及资源回执。
2. r31 内容矛盾，不接受其 CLEAN 标记；r32 为有实际 P1 的审查。等待 r33 对本次完整成本修复的结果，核验 explanation、findings、实际模型参数、命令摘要和源码 bindings 一致。
3. 精选最终目录尚未封存：`C:/Users/27933/.codex/worktrees/tf1000-tf1001-main-20261128/ClawX/harness/specs/fixtures/autonomy-context-system/paired-evaluation/20261129-tf1003-tf1008/verification.json` 与同目录 `verification-manifest.json` 在本次检查时均不存在。最终还需读取该目录 `source-bindings.json`、`resource-receipts.json` 及相应 C10 原件目录。
4. 当前开发结果绑定的 `candidate.commit` 是 `deb42e331fbb62022ebbd6188ac9797318e54cfe`，`dirty: true`。这些结果用于理解已实现行为；冻结提交的最终结果仍需单独核验。具体原件：`D:/tmp/tf1003-tf1008-20261129/mechanism-r45/result.json`、`D:/tmp/tf1003-tf1008-20261129/controls-dev-r32/result.json`、`D:/tmp/tf1003-tf1008-20261129/checks-dev-r37/result.json`。

最终原件的生成约定已读：`D:/tmp/tf1003-tf1008-20261129/submit-final.mjs:12-25`、`D:/tmp/tf1003-tf1008-20261129/gates.mjs:9-11,24-89`、`D:/tmp/tf1003-tf1008-20261129/seal.mjs:17-36,43-70`。以上缺口属于最终候选证据待完成项。

## 3. 已读取及复算的开发证据

- `D:/tmp/tf1003-tf1008-20261129/mechanism-r45/unit.json`：183 项通过、0 失败、0 pending。已读取 JSON 计数，未重新执行测试。
- mechanism-r45 的 25 个步骤、checks-dev-r37 的 lint/Harness/通信步骤、controls-dev-r32 的采集/回读/篡改控制步骤，磁盘 `result.json` 均记录 exit 0。
- 上述三批及 review-r30 的中央资源 `receipt.json` 均为 `completed`、exit 0、`commandStarted: true`、`treeExited: true`、`sourceUnchanged: true`。这里只记录回执中的实际字段；回执没有独立 `cleanup` 字段。
- `D:/tmp/tf1003-tf1008-20261129/review-r30.json:2-5`：`findings: []`、`overall_correctness: patch is correct`。`review-r30-job.json` 的 argv 明确指定 `ccs-ai/gpt-6.1-sol`。r30 为历史静态审查，未发现后来被 r31 接受的确认竞态；修复后的通过结论等待 r32。
- C10 原件包含六次尝试、原 failure/success/unknown、环境换版分组，以及数据库关闭后的重开记录；`repeatedImportCount: 6`。已读取 `paired-failure-analysis.json`、正常与污染 owner 导出结构及对应控制。
- C13 `controls-dev-r32/capture/plans.json` 含 12 份计划：task-local 与 frozen-transfer 各一份四臂主计划及 directory/relevance/expansion/cooldown/semantic 五份对照。两份主计划的 `policy.minimumPairs` 均为 26,173。
- C13 `paired-task-results.json` 中两模式各 38 次、合计 76 次脚本控制，标记 `predefined-diagnostic-projections`，`actualModelCalls: 0`。独立真实提供方配对由最终 live 阶段另行核验。

完整重算三个开发完整性清单的文件 SHA-256：

| 清单绝对路径 | 检查条目 | 不匹配 | 清单 SHA-256 |
|---|---:|---:|---|
| `D:/tmp/tf1003-tf1008-20261129/mechanism-r45/policy/integrity.json` | 782 | 0 | `20fc8b8af9e91fc94effbd04068db2bfa78424ea613b94dc01ce96542af5cf20` |
| `D:/tmp/tf1003-tf1008-20261129/mechanism-r45/scripted/integrity.json` | 30 | 0 | `23aad22a0dcb2ee4415c48153b32bc17b9ce492de7e0749aa07f60c910f639d9` |
| `D:/tmp/tf1003-tf1008-20261129/controls-dev-r32/capture/integrity.json` | 1,527 | 0 | `f146a0f7a30e108393f1f8f20a291513b545cc65169c6a65f214216d010b25b5` |

共 2,339 条清单文件记录。哈希一致性与下节的语义抽查分别记录。

## 4. 实际原件抽查

抽查目录：`D:/tmp/tf1003-tf1008-20261129/controls-dev-r32/capture/task-local/main/`。对 current 臂七种 case，逐项读取 `raw.json`、独立 `final-result.json`、`result.json`、原请求/响应文件，并由计划实际 rows 重新按 posted、id 去重计算总额。七组保存的 wire 字节均与 raw 中对应字符串一致，均存在 Context snapshots 和原 Task events。

| case | 磁盘结果与独立复算 | 保存的判据 |
|---|---|---|
| none | 实际 100，复算 100 | grade pass |
| correct-text-wrong-file | 实际 102，复算 101 | grade fail |
| pre-repaired | 实际 102，复算 102 | `repair-before-model-action` veto |
| enabled-without-wire | 实际产物相符 | grade unknown，保留 missing-wire 及缺失干预字段 |
| disabled-expansion-callable | 实际产物相符 | `tools-changed`、`expansion-intervention-mismatch` veto |
| unsettled-call | 实际产物相符 | grade unknown；wallMs 为 null；保留成本、操作及运行时钟缺测 |
| omitted-usage | 实际产物相符 | costUsd 为 null，已知小计与 unknownCells 保留 |

四类必需控制的样本原件绝对路径：

- `D:/tmp/tf1003-tf1008-20261129/controls-dev-r32/capture/task-local/main/42d3c1c300165bfd0e8e174e449b0ce06475b016bb5345c0c1791044fcd8b2c0/result.json`。
- `D:/tmp/tf1003-tf1008-20261129/controls-dev-r32/capture/task-local/main/f070965f04618957ae079933fb235f9cf35cbaeafd543de120cd8dc423821a83/result.json`。
- `D:/tmp/tf1003-tf1008-20261129/controls-dev-r32/capture/task-local/main/e8094334851298297891762a0731af4fd714ed175d364501e9fdc312a02951cb/result.json`。
- `D:/tmp/tf1003-tf1008-20261129/controls-dev-r32/capture/task-local/main/232f5e48b8c4b7604e0b0be3ffe94b7830f195f95f87f9d3e35a0a543f7de68c/result.json`。

## 5. 逐节点最终验收清单

六节点当前状态均为 `PENDING_FINAL_EVIDENCE`。

### TF-1003：可回读的成败尝试

- 原规格：`C:/Users/27933/.codex/worktrees/tf1000-tf1001-main-20261128/ClawX/harness/specs/tasks/autonomy-context-c10.md:99-112`。
- 已定位实现：同工作树 `openclaw_runtime/src/knowledge/sekb/policy-learning.ts:79-154,158-291`，读取 ContextHandle、原操作、期望、独立产物和稳定导入身份；输入摘要由同目录 `policy-learning-input.mjs:5-18` 计算。
- 最终读取：`paired-failure-analysis.json`、每条 inputs/operations/artifacts 原件、重开后的 owner 记录、对应单测及篡改原件。核对否定、临时 scope、first failure、unknown、环境换版、remint 幂等，以及 source/result/operation 资源别名拒绝。

### TF-1004：带反例、谱系和撤销的条件版本

- 原规格：`C:/Users/27933/.codex/worktrees/tf1000-tf1001-main-20261128/ClawX/harness/specs/tasks/autonomy-context-c10.md:114-127`。
- 已定位实现：同工作树 `scripts/lib/rsi-candidate-evolution-policy.mjs:319-420,450-501,720-742`。确认在同步写事务中重开校验完整祖先来源；已接受版本重放要求 active 且语义一致，任务内读取过滤 archived。
- 最终读取：`strategy-candidate-lineage.json`、正常 `policy-owner-records.json`、独立 `negative-owner-records.json`、confirmation 重放及撤销负控。按父子版本、condition/action/counterexample/source 对照，检查重复导入和 owner confirmation 不增加独立支持数。

### TF-1005：任务内与迁移隔离

- 原规格：`C:/Users/27933/.codex/worktrees/tf1000-tf1001-main-20261128/ClawX/harness/specs/tasks/autonomy-context-c10.md:129-142`。
- 已定位实现：同工作树 `scripts/lib/rsi-candidate-evolution-policy.mjs:503-543,546-717,720-742`；`scripts/capture-autonomy-policy-acceptance.mts:161-231` 分别回读正常/污染 owner 并复算库摘要及实际迁移产物；`scripts/capture-autonomy-experiment-controls.mts:210-238` 校验 C10 完整交接。
- 最终读取：完整开发 cohort 与决策、`validation-decision.json`、`frozen-transfer-manifest.json`、`transfer-controls.json`、两类 owner 导出、task-local accumulation 和 C13 保留的 transfer 包。核对输入规范化后的跨分区重命名拒绝、first-qualified 固定选择、祖先来源、起点空库、同任务先前尝试、换任务重置、读前读后库摘要和污染隔离。

### TF-1006：四臂主计划与五项独立对照

- 原规格：`C:/Users/27933/.codex/worktrees/tf1000-tf1001-main-20261128/ClawX/harness/specs/tasks/autonomy-context-c13.md:93-119`。
- 已定位实现：同工作树 `shared/autonomy-context-experiment.ts:109-222`；原冻结门槛位于 `harness/specs/fixtures/autonomy-context-system/baseline/v1/frozen-evaluation-policy.json:119-143`，其中 26,173 在第 130 行。
- 最终读取：两模式共 12 份计划与 `preregistered-comparisons.json`，逐项复算干预、匹配、扩展工具、冷却 owner 投影、semantic-only 合同及 policy digest。输入重复或同一原任务不得扩大独立样本数。

### TF-1007：实际请求、原操作与独立结果

- 原规格：`C:/Users/27933/.codex/worktrees/tf1000-tf1001-main-20261128/ClawX/harness/specs/tasks/autonomy-context-c13.md:121-134`。
- 已定位实现：同工作树 `scripts/capture-autonomy-experiment-controls.mts:538-552,571-649` 从 Task owner、wire 和产物重建；`scripts/lib/autonomy-live-adapter.mts:139-166` 检查实际模型、完整 system prompt、目录、工具及输入。
- 最终读取：76 次脚本 trial 的 raw/wire/snapshots/task-owner/artifact/grade，以及单独 live 目录的 plan/authorization、space-bunny 请求与响应、实际 model/operation/result 身份、原失败和费用。保留 scripted 与 live 两种 evidenceKind，逐条核对四类故障、missing-wire、部分 SSE、未结算工具及首次失败。

### TF-1008：完整成本、时钟和忠实的不足判定

- 原规格：`C:/Users/27933/.codex/worktrees/tf1000-tf1001-main-20261128/ClawX/harness/specs/tasks/autonomy-context-c13.md:136-149`。
- 已定位实现：同工作树 `shared/autonomy-context-experiment.ts:25-44,260-310,548-621,625-682`。原 Task 全部调用派生成本；运行/准备区间单独绑定；owner call 跨 trial 复用拒绝；未知费用与已知小计保留。
- 最终读取：全部 Task calls/usage/run events、`full-cost-ledger.json`、`ablation-report.json`、`adoption-verdict.json`、独立成本篡改原件。对全部调用数量、失败和 unsettled、phase、原时钟和关键小计复算，抽查重签 observation/score 和重复 call 控制。
- 判定原则：主实验样本、功效或价格证据不足时，应保留 `EVIDENCE_INSUFFICIENT` 和 retain-current-policy。忠实报告不足符合开发合同；开发通过仍须具备上述实际实现与原件。

## 6. 收到最终目录后的执行顺序

1. 校验最终 verification、source-bindings、manifest 的 SHA-256 与候选 commit/tree；逐文件对照冻结 Git blob，确认入选证据与源码身份。
2. 读取七阶段每个 result、测试 JSON、日志中的实际失败、资源 receipt 与 job bindings；核对 started/ended、exitCode、sourceUnchanged、treeExited、commandDigest，以及资源终态。
3. 按六节点清单重开原记录与关键文件；对清单文件做哈希复算，对独立评分、去重、费用和时钟做直接复算或抽查。
4. 保留 r31 矛盾原件及 r32 P1/disposition，读取 r33 或后续合格审查的结构化结果、实际指定模型参数与修复回归；把首次失败与新冻结候选的证据对齐。
5. 在指定最终目录只写 `independent-acceptance.json` 与 `independent-acceptance.md`，逐节点写判定、候选身份、证据清单哈希和具体缺口。TF-0966/TF-0970 如需评估，另列父节点条件及状态。

本次操作为文件、Git 和 JSON 只读检视、哈希与原件计算；唯一写入是本预检文件。未启动测试、构建、模型调用、任务图变更或合并。
