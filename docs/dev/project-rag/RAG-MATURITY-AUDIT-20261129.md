# Project RAG 成熟度盘点

审计日期为 2026-11-29。审计对象是集成候选 `3ceb2a807e487a6135b4a93f4487b2210702e3b8`、其 G2 来源提交、仓库内评测合同和离线回放证据。

本报告读取候选源码、冻结评测输入和离线回执。运行中用户工作区的索引代际、已选 provider 和实时请求没有进入本次快照，相关产品行为据源代码默认值及能力读回合同判断。

## 结论

Project RAG 的工程设计成熟度高，已具备来源 owner、权限和版本复验、结构切块、精确引用、混合检索、可选重排、预算化 DCS 和有界 Research 等完整组件。整体端到端成熟度尚未达到教科书级，主要缺口在真实任务效果、跨来源族泛化和当前候选的系统验收证据。

最强证据集中在安全与来源完整性。每个候选绑定 namespace、来源版本、digest 和 policy epoch。检索候选在交付前复验 owner。引用通过原文版本和 UTF-8 范围重新读取。DCS 收据从模型实际可见消息中回读。重排失败、取消和 Research 预算耗尽都有结构化状态。

效果证据仍来自较小的 agent 构建语料。近期四臂离线回放在 27 道题、9 份文档上，将最终 DCS 完整证据支持由 11/18 提高到 12/18。答案正确性、忠实度、拒答质量和真实服务延迟没有随这次回放测量。配对答案实验尚未派发，来源族隔离的未见题集尚未执行，晋级标记仍为 `promotion: false`。

## 用户实际路径

新聊天会话默认 `knowledgeScope=none`、`knowledgeMode=suggest` 和 `profile=local`。因此普通聊天默认不触发知识检索。用户为会话选择 Wiki、Memory 或混合范围后，Suggest 才为足够长的输入提出候选。用户可以确认候选，或选择 Auto-read。Research 需要用户选用 Research profile 并显式发起搜索。`local` 为项目默认配置，答案模式为 strict，索引预算为 512 MiB。来源分别见 [Chat 页面默认值](../../../src/pages/Chat/index.tsx#L787)、[ChatInput 路由与 profile](../../../src/pages/Chat/ChatInput.tsx#L1075) 和 [Project RAG 配置默认值](../../../shared/knowledge/operations.ts#L12)。

聊天设置按会话保存范围和交互模式。Knowledge Operations 面板分别读回保存配置、实际运行组件和最近请求，并展示 generation、embedding space、向量索引、重排和失败原因。能力快照绑定 workspace、session 和 namespace，配置存在不会自动算作向量能力已就绪。来源见 [知识能力快照契约](../../../shared/knowledge/operations.ts#L80) 和 [Knowledge Operations 诊断实现](../../../src/components/settings/KnowledgeOperationsDiagnostics.tsx#L1)。

## 能力链路

```mermaid
flowchart LR
  A[会话范围与检索 profile] --> B[Host / Gateway owner 准入]
  B --> C[精确、词法、向量召回]
  C --> D[RRF 融合与可选重排]
  D --> E[owner 与来源版本复验]
  E --> F[DCS 预算、冲突组与保留清单]
  F --> G[严格回答、引用和语义支持]
  G --> H[请求收据、Research 逐跳记录与评测]
```

| 能力面 | 当前实现 | 成熟度判断 |
| --- | --- | --- |
| 来源与权限 | SourceRef 绑定 owner、namespace、revision、digest 和 policy epoch。读取与重排后都可复验当前来源。 | 强 |
| 切块与引用 | Markdown 结构 profile 合并同节连续短块。chunk identity 绑定 tokenizer 和原始范围。CitationLocator 复读 owner 原文，检索前缀不进入引用正文。 | 强 |
| 召回与排序 | Exact、BM25 和 dense lane 通过 RRF 融合，记录 rank signal、来源过滤与降级。Cross-encoder 重排按候选数、字符数、deadline 和费用预算执行。 | 强，实际配置仍需按 workspace 读回 |
| 上下文装配 | DCS 按最终消息预算保留证据单元和冲突组。RetainedEvidenceManifest 关联消息投影、引用和 token 估算。 | 强 |
| 答案支持 | Knowledge QA 和 Research 把来源引用、语义支持和未知项分开。Research 只接受通过 owner 复验且由 DCS 保留的证据。 | 设计强，答案质量证据不足 |
| 记忆与经验 | Wiki Memory 复用当前 session owner 并传播取消。已确认 SEKB 原则只读筛选，不写回 canonical memory。通用 chat memory injection 默认关闭，Runtime Memory 不在默认 provider 集合。 | 分域治理良好，日常自动注入仍为 opt-in |
| 运行观测 | 能力读回区分配置、运行状态和最近请求，并按 workspace/session 显示实际 lane、generation、降级和 DCS 数量。 | 设计和开发交付已具备，Windows UI 旅程待验证 |

核心实现见 [RetrievalPlan 与 RRF](../../../openclaw_runtime/src/knowledge/retrieval/plan.ts#L46)、[结构切块](../../../openclaw_runtime/src/knowledge/retrieval/chunker.ts#L292)、[精确引用复验](../../../openclaw_runtime/src/knowledge/retrieval/citation.ts#L53)、[DCS 装配与保留清单](../../../openclaw_runtime/src/context-engine/project-rag-packing.ts#L30)、[Memory Wiki 检索](../../../openclaw_runtime/extensions/memory-wiki/src/retrieval/plan-service.ts#L45)、[SEKB 检索](../../../openclaw_runtime/src/knowledge/sekb/retrieval-engine.ts#L37) 和 [memory injection 默认策略](../../../openclaw_runtime/src/context-engine/chat-turn-memory-injection.ts#L41)。

## 当前质量证据

agent 构建的适配语料包含 9 份文档、871 个旧片段和 27 道题，其中 18 道有答案。结构切块将片段数降至 445，中位正文从 33 增至 95 字符。本地固定 tokenizer 对实际 Qwen3-VL 输入格式的计数从 35,941 降至 27,847。该计数来自离线格式化输入，没有发送 embedding 或 generation 请求。

最终 DCS 支持结果如下。计数衡量冻结 gold 所需完整支持区间是否实际保留在模型上下文中，不衡量模型回答是否正确。

| 分块与提示格式 | 完整候选支持 | 最终 DCS 完整支持 | 预算丢弃单元 |
| --- | ---: | ---: | ---: |
| 默认结构与原格式 | 11/18 | 11/18 | 3 |
| 默认结构与来源字段去重 | 11/18 | 11/18 | 0 |
| 相邻结构与原格式 | 12/18 | 11/18 | 6 |
| 相邻结构与来源字段去重 | 12/18 | 12/18 | 1 |

最新离线回放保持生产默认 `full-v1`，没有 provider 或 generation 调用，且没有晋级策略。完整的 240-query/64 safety negative/60-task 三臂 540-slot 评测合同已冻结，实际完整验收仍未运行。已用历史 held-out 只用于诊断，晋级还需要新的来源族隔离未见题集。答案配对实验配置为 `ccs-ai/gpt-6.1-sol`，读回文件明确记录 `state: not-dispatched`、`newCalls: 0`。依据见 [证据单元实验记录](EVIDENCE-UNIT-EXPERIMENTS.md#L1)、[配对答案回放结果](../../../harness/specs/fixtures/project-rag/paired-input-20261128/RESULTS.md#L1) 和 [独立评测合同](EVALUATION-CONTRACT.md#L1)。

## G2 节点状态

TF-0974 至 TF-0979 的开发提交已进入统一候选 `3ceb2a807`。当前候选上的定向本地回归已通过 15 个 ClawX 测试文件、333 项测试，4 个 OpenClaw Runtime 核心测试文件、44 项测试，以及 3 个 Memory 扩展测试文件、8 项测试。Windows QMD 测试夹具路径和扩展测试 SQLite 清理已作跨平台修正。

这些节点仍保持 `in_progress`。2026-11-30 对六项独立验收问题完成补全，并在工作树当前源码和 Index 快照上重跑定向回归：22 个测试文件、410/410 通过；原先只有汇总、没有逐文件结果和源码快照的 385 项记录由本次运行回执替代。Runtime 改动文件范围的 TypeScript、Oxlint，ClawX ESLint、Host contract、i18n，以及 comms replay/compare 均已复跑。Research 叶规范已将 Electron E2E 列为 requiredTests；当前 Windows Electron Research 用例 1/1 通过，agent 驱动的本地 scripted provider 产生零模型网络调用，进程清理及源码保护回执通过。完整输出、输入和源码 SHA-256、冻结 fixture 清单及 Index/Git tree 快照记录在 `D:/tmp/g2-rag-six-fixes-20261130-01a22795/test-input-manifest-r6.json`。

本轮六项修复分别覆盖三臂匿名输入配对、held-out calibration 原件绑定、385 项测试原件补齐、SourceSet 同父来源兄弟片段查询内撤权、memory/all Research 费用预算，以及 Research 叶 E2E 准入。最终 Harness validate 与 dry-run 因工作树已有的 `openclaw_runtime/pnpm-workspace.yaml` 修改未被 integration spec `touchedAreas` 覆盖而返回 FAIL；该预存修改保持不变。聚焦 ClawX TypeScript 检查还受仓库现有 tar 声明、Web ReadableStream async iterator 与 Window.verseClaw 声明缺失影响，错误位于非本次变更文件。Research 规范所列 E2E 已运行通过。正式验收 Issue #281、540 槽配对效果、来源族 holdout 和其余完整资格仍按原门槛执行。

原完整验收 Issue #281、Windows Electron 旅程、同模型双臂答案、held-out 来源族评测、单轮与多轮 Research 配对质量、费用和稳定性结果仍未完成。Research 的模型请求有 Provider Spend 预留与费用收据合同，当前状态没有真实派发记录。相关节点规范见 [G2 集成任务](../../../harness/specs/tasks/project-rag-mainline-integration.md#L1)、[记忆能力对齐](../../../harness/specs/tasks/project-rag-memory-capability-alignment.md#L1) 和 [Research 逐跳合同](../../../harness/specs/tasks/project-rag-research-trace-binding.md#L1)。

## 成熟度判断

RAG 的来源治理、检索路径和证据装配已经达到成熟工程设计水平。当前系统仍处于受控、默认 opt-in 的产品阶段。有限适配语料的离线支持覆盖改善清晰可见，真实答案质量、未见来源泛化和运行稳定性尚无匹配候选的完整结果。当前证据支持“工程基础扎实、效果验证早期”的判断，尚不支持“教科书级端到端 RAG”。
