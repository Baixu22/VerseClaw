---
id: autonomy-worktree-integration
title: 工作树成果只由原整合owner应用并验证
severity: error
type: ai-coding-rule
---

- 整合使用WorktreeService持久registry和checkout writer；同目标操作串行，代次、实例及写入资格在效果前复验。
- 可执行权限变更明确返回worktree_merge_mode_unsupported；不得将未应用的权限变更报告为merged。
- 删除、重命名和二进制内容通过现有Coding journal应用；目标漂移或回滚无法确认时保留recovery-required与原日志引用。
- 重复完成读取原整合回执，重启不能丢失已使用的基线或把未知效果当作未执行。
- 合并后的检查绑定新candidate及实际验证目录；旧worker检查和模型自述不能使任务验收完成。
- registry决定实际后端；Git检查绑定冻结候选，进程内工作树检查绑定整合目标。未知后端不得绕过候选检查，脏Git基线返回冲突并保留双方成果。
- 混合后端按registry记录分别冻结和整合；候选目录沿原native identity校验根实例、Git反向引用和所属仓库，派发前拒绝替换及重定向。
- 回收沿用现有Task、资源与工作树owner，保留未推送成果、活动引用和唯一证据。
- 当前整合只应用受控文件后像；Git 多父/octopus merge、自动 `git gc` 和 `worktree prune` 未实现，必须明确不可用，不得用普通文件合并结果冒充支持。
- 争抢拒绝同时回读持久副作用；claim无claimed事件及claim，checkpoint无checkpoint事件，登记保持独立。正式回执保存实际错误码、阶段、输入与清理耗时。
- Electron Main内联的media-core根入口及子路径沿现有源码alias解析，不以被忽略的包dist作为构建前提。


## G5 并发整链节点的独立验收与交付

TF-0867 及后续自治整链节点复用既有 owner、runner 和冻结测量合同，以实际迁移、恢复、追溯和回收效果验收。

- 两会话争抢、迁移崩溃、接续、旧资格拒绝及引用解除后的回收要形成同候选整链；claim/delete 竞争、未登记 clone、外部编辑、路径复用和回执重复/缺失/冲突分别核对实际状态与副作用。
- 来源、候选、测试输入、构建 manifest、原工具二进制和安装包身份分别冻结；源码构建旅程与安装包旅程分别保留。旧冻结源和基线保持原身份，新修复使用新候选及新请求绑定。
- U6 与混合负载按原两臂、任务与阈值计算操作负担、尾延迟、资源和恢复指标；原始失败、unknown 和 baseline unsupported 原样保留，所需槽缺失时不宣称完整配对通过。
- 每节点完成开发和必需自检后，由星驰 `ccs-ai/gpt-6.1-sol` 子代理独立验收，调用显式包含 `model` 和 `fork_turns: "none"`。验收从磁盘复算哈希、AC 覆盖与配对原件；缺必需包、槽或退出码保持未通过，修复后按新候选同模型复验。
- PASS 且必需门禁完整后立即提交、安全合入实际本地 main，回读主线与候选/源码对应关系。合并解决改变验收源码时补回归和同模型复验；完成主线证据和 Task Forest validate/export 后才推进下一节点。
