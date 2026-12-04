---
id: autonomy-context-system-contract
title: 自治上下文保留来源、任务状态与实际请求身份
type: ai-coding-rule
severity: error
appliesTo:
  - autonomy-context-system-plan
  - autonomy-context-baseline
  - autonomy-context-system
---

上下文整理消费 TaskSystem、Memory/Knowledge、ContextItem、CRK、归档、资源与权限的现有 owner。Context Orchestrator 保持最终候选选择入口，provider transport 保持实际传输证据边界。

- 任务目标、用户有效约束、验收、完成、writer epoch、权限与未知工具效果不能由上下文编辑改变。每次模型调用继续读取当前 TaskSystem 合同；关键内容超预算保留既有明确拒绝。
- 复用 SemanticAtom 与原 owner 状态。confirmed、verified、agent_approved、stale、superseded、unknown 和生命周期状态分别解释；压缩和接力不得把假设、否定、临时要求或未结算效果改成另一语义。
- 受控编辑绑定 operationId、base revision/digest、source pins 与执行侧提供的完整 scope。旧版本、跨 scope、同 ID 异 payload、撤销来源、未解析 selector、半写入和 tool-call 配对破坏在发布前拒绝。
- offload 先归档并重新校验，再改变活跃投影。原 transcript、源文件和历史回执由原 owner 保留；摘要不能成为源事实的唯一副本。
- 上下文编辑在归档准备后、提交事务内重新读取原owner；执行时的任务凭据与修订必须匹配派发身份。幂等回执、notes和投影版本由同一SQLite事务保存；版本容量满时拒绝新写并保留已有引用。
- 结果分别记录 accepted、appliedRevision、effectiveFromModelCall 和 wireObserved。没有实际传输证据的 backend 只能报告对应投影状态。
- 显式工作视图试点沿原Task准入初始化Workspace权限版本；原Workspace文件与Task提交屏障覆盖编辑发布及物理发送检查。提交时的权限版本随原revision读取，撤销后重新授权不能为旧revision改签。常规关闭路径不读取额外配置或初始化权限版本；会话活动时间不参与权限摘要。
- 多个 message_replacement 候选必须有确定的互斥和优先级，不能最后写入静默覆盖；任务合同后置恢复仍须进入最终请求核算。
- 模型编辑只进入自己的 notes 和获准的 observation/derived 投影；外部内容保持原信任等级，不能变成 system 指令、持久接受事实或新授权。
- 经验消费保留 condition/action、来源版本、适用 scope、有效期和抑制条件。exposure、citation、adoption、operational outcome 与独立任务 grade 分开；检索或自述不证明收益。
- 经验目录的提供回执记录桥接入口提交的条目，最终选中集合从实际保留的完整来源 pin 派生。物理发送前拒绝且零请求为确定未暴露；缺传输回执保留 unknown。发送校验只检查最终保留的版本。
- 冷却仅作用于可选程序经验，关闭时跳过机会历史。已见机会引用由原SEKB owner保存，按回执绑定的执行顺序重建；未知记录暂缓投影，后续完整窗口可解除暂缓。事实、偏好、权限、硬约束、pinned及critical条目由原owner控制，正文与生命周期不因冷却改变。
- 启用冷却的真实目录请求由原请求观察器自动记录适用条件和最终选择；空投影也保留条件观察。机会顺序由SEKB SQLite事务分配，重放同请求去重，关闭策略不写机会记录。
- 条件经验的筛选、确认和迁移封存核对原SQLite候选及来源版本。重新计算摘要不能接受改写的条件、行动或反例；确认重试保留原生命周期和累计计数。训练、开发和已消费留出按输入、原任务、任务族与共同来源隔离。
- 配对分析从原Task完整调用、工具操作和唯一运行区间派生结果与成本；跨试次复用owner调用拒绝，来源不明、漏记和未结算传播unknown。墙钟覆盖工具和等待，不能用模型调用耗时之和代替。计划回读重新验证单因素约束与原冻结统计门槛。
- fork、handoff、负责人换代、restart 与任务 revision 改变时重新读取 owner；继承引用不继承 writer、权限或资源 lease。
- native context/compaction 由 effective backend capability 决定，缺失能力不回退为双重压缩或虚假应用。
- 整理、搜索、摘要、回读和失败重试消耗原任务预算；未知成本不能记零。缓存优化不得延迟约束修订、权限撤销或硬容量拒绝。
- 首次采用走显式试点，flag-off 保持原 prompt、tool、执行、存储、审批和重试行为。关闭策略保留 owner 数据，恢复旧投影流程。已退役 Runtime Memory flags 与旧 self-edit 工具不因本计划恢复。
- 研发 Task Forest 只管理实施进度；产品运行不读取其节点、编号或文件。每叶用实际新候选证据收口；历史已完成节点保持原范围与结论。

验证由版本冲突/跨 scope/撤销/错 toolCallId/未知效果等负例、源到最终请求的身份核对、状态保真继续执行用例、native 降级用例、真实成本配对与关闭回退共同组成。结构回放和脚本模型标记 agent 驱动；长期模型收益另用冻结候选及匹配资源授权验证。


## 自治上下文节点的分层独立验收与交付

实施按单节点的实际能力与既有 owner 边界完成。上下文正确性、真实运行生效和任务收益分别取得对应证据。

- 生命周期节点覆盖每轮及异步提交时的 task/revision/digest/session/generation/worktree/epoch，验证旧 reviewer/执行结果拒收、取消优先、暂停、fork 不继承 writer、未知效果保留和新负责人恢复。按节点合同从独立进程、原 SQLite/checkpoint、事件和受影响 UI 回读。
- 请求装配节点核对 projected 与 wire、effective backend 及单 compaction owner；语义检查保留否定、排除方案、修订、未决项和来源状态。工作视图编辑不推进任务完成、不释放 lease、不改权限或效果终态。
- C13/C14 的收益验收遵循冻结四臂/消融、任务族隔离、实际调用/工具/等待和完整成本。脚本模型、回放、有限 live 及 EVIDENCE_INSUFFICIENT 分别保留；功能实现子项通过不替代父节点收益结论。
- 每节点开发和必需自检后，调用独立星驰子代理 `model: "ccs-ai/gpt-6.1-sol"`、`fork_turns: "none"`。提供候选、节点合同、写集与原件，逐条核对本节点 owner/语义/恢复/回退要求；未通过修复后按新候选同模型复验。
- PASS 且必需门禁完整后，及时提交、安全合入实际本地 main，核对 main 与候选的源码/补丁映射。合并解决改变已验收源码时先补针对性回归和同模型复验；收齐主线证据并更新 Task Forest、validate/export 后再推进下一就绪节点。
