# TF-1002 冷却与恢复验收

源码候选 `542d298f10c2dbfc21950a972f80f8c4bca075bd`，tree `98c96117959923806f2896944f7fba752d8c7870`。运行时工作树干净，资源回执确认源码未变和执行进程树退出。产物均为agent驱动。

真实目录请求自动记录适用条件、最终提供与选中集合，绑定原Task的任务、尝试及请求身份。原SEKB SQLite事务分配单调顺序并保留不可覆盖记录；调用方传空历史仍能积累机会，重放同请求去重。三次有效未选机会后冷却，条件消失的实际请求被记录，条件重现后恢复。数据库重开保持历史；关闭策略跳过机会读写。

五种轨迹分别核算：连续无适用机会、从未提供、提供未选、机会充分后冷却、条件重现后恢复。冷却与恢复保持原件摘要，撤销版本不恢复。事实、偏好、权限、硬约束及pinned/critical条目由原owner控制。

## 验证

- 定向回归：91通过，包含连续HTTP请求自动积累、数据库重开、重放和关闭路径。
- 冷却Session采集：17项通过，15场景41次本地脚本HTTP；冻结控制核算漏检1、恢复后采用1、反条件误用0。
- 原C09请求矩阵：14通过；目录及原件owner回归：36通过。
- 15项篡改控制重算完整性清单后仍被语义校验拒绝。
- 原生类型检查、完整Runtime构建、Lint、Harness validate/dry-run、通信回放与比较均exit 0。
- 结构化代码复审无发现；独立验收子代理使用ccs-ai/gpt-6.1-sol，明确PASS。

维护账本保存机会回读、原件读取、写入次数和单调耗时。已观测返回字节逐项保留，磁盘写入量和货币费用为null。本节点provider为local-scripted-http，实际模型tokens为null；C13负责统计收益实验。

## 回读

`cooldown-recovery.json`为节点交付；`mechanism/capture`保留原始请求、快照、owner回执、工具文件和完整性清单。运行`node --import ./openclaw_runtime/node_modules/tsx/dist/loader.mjs scripts/run-experience-cooldown.mts --verify <mechanism/capture目录>`可独立复算。

`verification.json`记录命令与首次运行身份，`resource-receipts.json`记录准入与退出，`source-bindings.json`固定源码摘要。`first-review.json`保留最初发现的生产机会采集缺口，红控报告保留早期失败。`independent-acceptance.json`给出逐项验收依据。
