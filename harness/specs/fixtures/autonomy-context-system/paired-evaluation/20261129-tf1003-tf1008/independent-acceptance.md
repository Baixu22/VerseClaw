# TF-1003 至 TF-1008 独立验收

结论：**PASS**。六个开发节点满足本次候选的验收条件，可交主代理合入本地 main。

- 模型：`ccs-ai/gpt-6.1-sol`。本次独立线程为 `01a22720-efac-7431-901f-520593eed707`，运行记录的 `turn_context.model` 已核对。
- 源码提交：`ff040ab4e01cfa85fb0a8d1bf67dbbc80ee50282`。
- 源码 tree：`adf7fc2be97c63ef884b67ca4bb7bb42654bf021`。
- 整合基线：`406b62a406fec4b5785a252479253ba817e48dff`，是候选祖先。
- 核查日期：2026-11-29，Asia/Shanghai。通过 Git、文件和 JSON 只读检查及独立计算完成；执行记录来自磁盘原件。

## 逐节点结论

| 节点 | 判定 | 原件核查结果 |
| --- | --- | --- |
| TF-1003 | PASS | 六次来源尝试与恢复记录逐项一致；独立文件评分保留首败、成功、未知、否定和临时范围，环境换版分组。重复及 remint 导入仍为六条。 |
| TF-1004 | PASS | 父子版本、条件、行动与反例吻合 owner；支持数为 1，互斥条件保留分支。正常 child 为 active，独立污染 owner 中 child 为 archived；撤销重放及来源变更回归通过。 |
| TF-1005 | PASS | 训练 1、开发 24、新族留出 1 按原任务、输入、族及共同来源隔离。72+72 份开发执行、固定选择、空库起点、同题先前尝试、换题重置及迁移污染控制均可回读；C13 保留完整 C10 包。 |
| TF-1006 | PASS | 两模式共 12 份计划：各一四臂主计划和五项独立对照。10 项单因素差异符合合同；主实验每层 26,173 门槛和样本身份去重保持。 |
| TF-1007 | PASS | 76 次诊断 trial 的 86 组 wire、86 次操作、86 份 snapshot、708 条原始 Task 事件逐项核对。四类必需故障正确标出；真实 space-bunny 两臂均自主 inspect 后 write，独立文件评分通过。 |
| TF-1008 | PASS | 原始 calls、usage、operations 与 run events 重建费用及时钟；13 份账本和 65 项阶段汇总一致。缺测与未结算保留 unknown，硬否决与统计不足按合同输出。 |

表中证据路径及源码行号见同目录 `independent-acceptance.json` 的 `nodes`。`policy:` 指同级 `policy-learning/20261129-tf1003-tf1008`，`paired:` 指本目录。

## 最终验证原件

| 阶段 | 版本 | 磁盘结果 |
| --- | --- | --- |
| mechanism | final-r2 | 25 步通过；187/187 单测、0 failed、0 pending；22 项 adapter 篡改及 3 项候选篡改被拒绝。 |
| delayed | final-r2 | 采集、回读两步通过，两臂文件评分通过。 |
| types | final-r3 | 指定入口及依赖的 noEmit 类型检查通过，配置保存在作业绑定中。 |
| Runtime build | final-r4 | `scripts/build-openclaw-runtime.mjs` exit 0。 |
| checks | final-r4 | 20 文件 lint 零错误零警告；Harness validate、run --dry-run、comms replay/compare 通过。 |
| controls | final-r4 | 12 计划、76 trial 的采集、原件回读、重签篡改控制通过。 |
| live | final-r6 | 复用 r5 capture 的离线 verify 与 22 项篡改控制通过；本作业 0 次提供方调用。 |

七阶段共 39 步。封存 `result.json` 均绑定同一干净候选；`resource-jobs.json` 与 `resource-receipts.json` 对应的 commandDigest、原回执哈希及全部 bindings 一致。中央原回执均为 completed、exit 0、commandStarted、treeExited、sourceUnchanged，作业当前进程数均为 0。

## 源码及审查绑定

最终 manifest 的 **3,227 条记录全部重算一致**。29 个变更源码文件逐一与冻结 Git blob 比对，零差异；C10、脚本 adapter、controls 与 live 的额外 source bindings 同样匹配冻结源码。验收时两个新增证据目录尚未提交，源码保持冻结字节。

r31 的矛盾 CLEAN 原件保留；其确认及生成输入快照问题、r32 的完整成本事件遗漏 P1、r33 的任务族/共同来源去重 P2，均核对 disposition、修复源码与最终执行原件。r34 对完整 29 文件分支给出无发现 CLEAN；其中 28 文件与最终候选完全相同。剩余测试文件仅第 541 行 parent 的初值及类型修正，逆向还原后 SHA-256 为 `ea1b3aea9e66e304d062aeb12483b419c234a2e789e3083f76382ed574b1db57`，精确等于 r34 绑定。r35 覆盖当前 29 文件并给出 CLEAN。两次作业均明确使用指定模型，回执完整。

特别核对 omitted-owner-call 负控：保留完整 owner events、snapshots 和物理 wire 字节，将索引调用从 3 减为 2 并重算派生结果后，被 `LIVE_OWNER_USAGE_EVENTS_DRIFT` 拒绝。mechanism 与 live 的各 22 个篡改结果均与原始逐项日志中的实际拒绝原因吻合。

## 真实调用及判决

r5 的真实请求原件为 **6 calls / 7,714 tokens / 4 次工具操作**，响应模型逐次为 `space-bunny`。两臂均由模型选择 `inspect_ledger`、`write_ledger`，产物为参考顺序 `[B, A]`、总额 1,500 minor units，独立评分均通过。

Task owner 原时钟复算执行 18,769 ms、准备 45 ms，合计 **18,814 ms**，与账本一致；六次调用自身累计墙钟为 17,689 ms。input/output/cacheRead/cacheWrite 为 4,882/448/2,384/0。六次调用均无可核实价格，`costUsd=null`、unknownCells.costUsd=6，已知费用小计 0 按小计保留。

r4 连接失败原件及 failed/exit 1 回执保留。r5 的 capture 和 verify 均 exit 0，随后 preparation 篡改子进程读取 zod package 发生 `ERR_INVALID_PACKAGE_CONFIG`；其恢复回执保持 failed、exitCode=null、exitCodeObserved=false、treeExited。r6 对 r5 的 38 份 capture 原件逐字节复用，provenance 对应 r5 result、失败回执及原 integrity；r6 为 completed/exit 0 的离线验证。

C13 诊断主计划因注入硬故障输出 NO_GO，正常补充对照与 live 输出 EVIDENCE_INSUFFICIENT；原始失败、未结算与不足均保留，采用动作仍为 `retain-current-policy`。

## 父节点

| 父节点 | 判定 | 完整条件核查 |
| --- | --- | --- |
| TF-0966 | PASS | 只读 Task Forest show 的七项 C10 条件均有同候选实现与原件：成败来源、条件反例、原 owner 接受和撤销、归因分离、训练/开发筛选、留出及污染控制。RSI hold/NO_GO 与默认策略保持。 |
| TF-0970 | EVIDENCE_INSUFFICIENT | 真实提供方仅一个独立任务的两臂 relevance 配对；完整真实四臂、每层至少 26,173 对及统计功效尚未具备，live 对照自身最低 2 对及价格证据也不足。 |

父节点读取时的 Task Forest 状态均为 proposed。本验收只形成结论文件。

## 封存摘要

| 文件 | SHA-256 |
| --- | --- |
| verification-manifest.json | `763f666401065e9e1d09dfe57e094ee19db4fa3ef6fefe81a81959c2c1703ae1` |
| verification.json | `f7ff3c55a8294a599b7cfa3f4568102842191d230ebcff5d6e96bc2a582f68cc` |
| source-bindings.json | `c0ace1f1ba65554045942d050a3449a2e193d2188ede890dc9656718d8812d00` |
| resource-jobs.json | `ac6fba6d50daaa9bb68067827c58b41422dbd18635356dd9b8884586a86fc51e` |
| resource-receipts.json | `6b58e79d4acafe14c949124d82c10d82408022bcb586e625e069dd9dfc0ecb20` |

manifest 不包含其自身。本次两份独立验收文件在封存后写入，并通过上述摘要绑定被验收的全部原件。
