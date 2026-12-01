# 真实模型请求验收

2026-11-28，产品模型 `space-bunny`，所有者提供的 loopback `/v1` 端点。凭据仅通过进程标准输入传递。全部执行标为 `driven_by: agent`。

## 结果

两个检查点、四臂目录共八个真实 Session 场景完成，25 次模型请求、33,226 tokens，八份发票产物均与冻结预期一致。模型自行选择工具并提交去重后的 ID 顺序和整数总额；评分器独立读取文件。提供方原始 usage、Task trace、最终请求快照和 ProviderSpend 核销相互匹配。

| 检查点 | 目录 | 请求 | 实际 tokens | 文件评分 |
| --- | --- | ---: | ---: | --- |
| 初始 | 无经验 | 3 | 3848 | 成功 |
| 初始 | 完整 | 4 | 5838 | 成功 |
| 初始 | 条件 | 4 | 5257 | 成功 |
| 初始 | 随机匹配 | 2 | 2630 | 成功 |
| 修订后 | 无经验 | 3 | 3593 | 成功 |
| 修订后 | 完整 | 3 | 4013 | 成功 |
| 修订后 | 条件 | 3 | 4198 | 成功 |
| 修订后 | 随机匹配 | 3 | 3849 | 成功 |

完整目录每检查点有五项请求暴露，条件和随机目录各两项。模型未调用经验采用登记工具，实际登记采用数为 0。该观察保留在结果中。

## 发现与修复

首轮实际响应同时含有真实缓存命中数和补零的兼容别名。旧 `normalizeUsage` 优先读到零值，导致分项与总量不一致，预算 owner 保留 unknown。修复共享用量归一化的字段优先级，新增三种响应形态的失败优先回归。

独立代码复审还修复五项问题：凭据回显在交给 Session 前检查，失败采集始终封存报告，缺失暴露回执保持 unknown，新增源码修改触发候选漂移，以及核对响应实际报告的模型身份。

最终候选 `f1b4e8083aec35799f2df01c579ea8b691d6073cd28ce6e90ecff98acf1bfa86` 的四次请求预算控制成功：首场景三次请求完成，第二场景一次请求后拒绝续调用，后六场景标为未启动。保留 5,195 个已知 tokens，进程退出 1、报告 incomplete，独立回读通过。

完整矩阵采集候选为 `b44a0f5029afd4d622b7f48b754e28eedd79cc03df967a875b8796cc02d3eaac`；最终收集器的修订单列在 `verification.json`。两份采集均通过最终版本的 `--verify`。

## 检查与预算

27 项定向测试、原生类型检查、六文件 ESLint、通信 replay/compare、组合 Harness validate/dry-run 均通过。指定模型 `ccs-ai/gpt-6.1-sol` 最终复审零发现，confidence 0.97。首轮发现、类型/环境失败、修复及审查结果保留。

全轮包含首败的三次请求、完整矩阵的二十五次请求和最终控制的四次请求，累计 32 次，提供方已知总用量 42,131 tokens。提供方 credit 字段保留在原始响应，缺少其货币单位和定价依据，实付金额保持 unknown。

## 节点状态

TF-1000 / TF-1001 维持 in_progress。当前数据是一个开发任务的检查点/目录机制采集，C13 主实验的每层 26,173 独立配对要求保持，判决为 `EVIDENCE_INSUFFICIENT`。后续沿既有节点继续 C09/C10 剩余验收、C06 组合构建与 Electron 验收，以及 C13 独立任务及完整价格输入准备。

回读完整矩阵：`node scripts/run-experience-live-matrix.mjs --verify harness/specs/fixtures/autonomy-context-system/experience-selection/live-matrix/20261128/capture`。

回读预算停止：`node scripts/run-experience-live-matrix.mjs --verify harness/specs/fixtures/autonomy-context-system/experience-selection/live-matrix/20261128/budget-control`。
