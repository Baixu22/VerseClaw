# 本地证据单元与父文档配额实验

本记录为 TF-0976、TF-0977 提供策略选择依据。2026-11-27 的回放表明，简单追加短邻块没有提高完整事实覆盖；提高单文档片段配额改善了三个问题的证据覆盖。下一步需要在同模型、同预算下生成两组新答案，测量这些证据是否转成正确且受支持的回答。

**输入与评分**

语料是 agent 构建的项目文档适配库：9 份文档、871 个片段、27 道题，其中 18 道有答案。历史检索候选为 `afac8fe8bd6ecdbbec70ea0cd984bc4eed039d61`；重放实现为 `a7a40deadaf8e1e96ca171927d902263d958aaf4`。快照摘要为 `sha256:b6f998e7acae786bd8624e5ab390265c2d89f153d92eec525b33ca4cac303649`。

远端 embedding 的历史记录绑定 `Qwen/Qwen3-VL-Embedding-8B`。回放复用已捕获向量，不发送 provider 请求。评分沿用 `owner-support-coverage/v3`，核对 owner、原文摘要、UTF-8 范围与冻结 gold 支持区间。完整覆盖表示必需支持区间全部进入证据；回答是否正确仍由独立答案评测判断。

**短邻块**

对不超过 192 字节的命中，追加同来源版本、同节的紧邻下一段，最多追加 256 字节。BM25、dense、hybrid、hybrid+rerank 四路在 18 道可回答题上都没有新增完整覆盖。hybrid+rerank 在 27 题累计增加 4,202 字节正文，因此这一策略尚无采用依据。

历史页面检索在最终 DCS 装配时由 8/18 降为 6/18，缺失发生在 QA-01-1、QA-09-1。其余四路的完整覆盖数在选择和装配之间持平。这要求后续归因使用最终保留清单及模型可见正文。

**父文档配额**

固定候选排序、最终最多 6 个片段和 DCS 6,000 字符预算，将每份文档的片段上限从 2 对照到 4。每个对照先要求 cap 2 的选中引用、DCS 引用与消息正文完全复现历史结果。dense/hybrid 的 QA-01-1 未能复现，因此排除并保留其 partial 状态。

| 路径 | 可比较的有答案题 | cap 2 完整覆盖 | cap 4 完整覆盖 |
| --- | ---: | ---: | ---: |
| BM25 | 18 | 11 | 11 |
| dense | 17 | 13 | 15 |
| hybrid | 17 | 12 | 14 |

| 切片与问题 | 改善路径 | 完整事实覆盖变化 | 历史答案 |
| --- | --- | --- | --- |
| calibration / QA-01-2：默认重叠及引用前缀 | hybrid | 1/2 → 2/2 | 答出 `overlap=0`，漏掉“检索前缀不进入引用正文” |
| validation / QA-08-2：磁盘预警阈值 | dense、hybrid | 0/1 → 1/1 | 未取到“低于 1 GiB”证据，两路均拒答 |
| 历史 held-out / QA-09-2：配置能否恢复退休 VToken | dense | 0/1 → 1/1 | 历史答案已正确且受支持，显示 gold 全区间覆盖与答案质量的差别 |

这里有四组 query/arm 改善、三个不同问题，未观察到覆盖退化。79 组可比较上下文有 18 组相同、61 组不同；四组改善的上下文均已改变。它们的旧答案只用于解释 baseline，不能归为 cap 4 的生成结果。逐题引用及输入摘要见 `harness/specs/fixtures/project-rag/optimization-replay-20261127/readback.json`。

生产 policy 的配额仍为 1–2；cap 4 是离线反事实。历史 held-out 已用于这次诊断，后续晋级需要新的、按来源族隔离的未见题集。

**同节结构合并**

后续结构合并使用显式 `markdown-adjacent-structure-v1` profile，在同一语料上保留原词法检索、每文档 2 段、最终 6 段和 6,000 字符 DCS 预算。策略在同一小节合并相邻段落，并依据解析器的列表容器身份合并列表项；独立列表、嵌套列表、代码、表格和标题保持边界。默认词法 profile 及其全部 871 个 chunk 身份、27 条历史模型输入可逐项复现。

该策略将片段数从 871 减少到 445，中位正文长度从 33 增至 95 字符。使用实际 Qwen3-VL 文档输入格式和本地固定 tokenizer，总输入 token 从 35,941 降至 27,847（约减少 22.5%）；这是未发送请求的输入计数。完整候选支持从 11/18 增至 12/18，但最终 DCS 保留仍为 11/18：QA-06-2 的“未完成或失败索引是否激活”支持位于第六候选，被装配预算排除。QA-01-2 新增的部分支持也在装配时丢失。这些是已探索的历史题切片。

结构合并保留为可选择的离线候选。TF-0977 进一步测量了装配包装的占用，结果见下节。

**来源字段去重**

2026-11-27 的四臂对照在两种分块 profile 上分别比较原格式与显式 `source-deduplicated-v1` 格式。每对使用相同 owner 快照、候选顺序、最终 6 段、每文档 2 段和 6,000 字符预算。新格式保留完整来源 JSON、引用 ID、chunk digest、标题、lookup 和原文，只删除 JSON 已经提供的 owner、subjectId、revision 重复展示；原文和排序保持相同。

| 分块及提示格式 | 完整候选支持 | 最终完整支持 | 27 题累计预算丢弃单元 |
| --- | ---: | ---: | ---: |
| 默认结构 / 原格式 | 11/18 | 11/18 | 3 |
| 默认结构 / 来源去重 | 11/18 | 11/18 | 0 |
| 相邻结构 / 原格式 | 12/18 | 11/18 | 6 |
| 相邻结构 / 来源去重 | 12/18 | 12/18 | 1 |

每个分块臂的候选包装累计减少 10,653 字符（原包装约 130,000 字符）；每条引用减少 67 字符。相邻结构臂中，QA-06-2 的六条候选从 6,235 降至 5,833 字符，完整索引激活条件进入最终消息；QA-01-2 从 6,128 降至 5,726 字符，保留的支持从 0/2 增至 1/2。两种分块 profile 的逐题支持覆盖均无退化。最后仍有一条完整单元受预算排除，逐条原因保存在实验 lineage 中。

两个原格式臂的 54 条 selected、manifest 和消息重现 O3 固定报告；默认臂另重现 27 条历史消息。四臂共用生产 owner 读取和 DCS 装配，provider 与 generation 请求均为 0。两种去重臂各有 27 条模型上下文改变；答案评测需要重新生成双臂回答。Token 字段继续区分本地 tokenizer 输入计数、UTF-8/4 估算与 provider usage。该策略仅供显式离线比较，线上默认仍为 `full-v1`。

复跑命令（输出目录须不存在，原始捕获与 tokenizer 须在本机）：

```powershell
$env:TEMP = 'D:/tmp'
$env:TMP = 'D:/tmp'
node openclaw_runtime/node_modules/tsx/dist/cli.mjs --tsconfig openclaw_runtime/tsconfig.json scripts/knowledge-rag-evidence-units.ts D:/tmp/g2-tf0946-20261125-01a21178 D:/tmp/rag-evidence-unit-replay sha256:f50405357241698c6673c333d6aedc5fa56f8f3d956c8d28d84986bf813ebf13 D:/tmp/rag-optimization-plan-20261126-01a215a9/o3-development-74d3d7968/experiment/report.json sha256:46607a92128e076fc83227ed0ee3b0a44253d35200eaf06959cf344d7b8366a6
```

**下一次配对评测**

**冻结答案输入与读回**

`scripts/knowledge-rag-paired-answers.mjs prepare <config.json> <new-directory>` 将相邻结构的两个包装臂冻结为逐题交错的请求；相邻问题轮换先执行的臂。配置提供 `actor`、`reportPath`、`reportDigest` 和 `settings`（`model`、`expectedResponseModel`、`instructions`、`maxOutputTokens`）。请求模型固定为 `ccs-ai/gpt-6.1-sol`，响应模型必须匹配预先声明的实际模型身份。

准备时要求工作树干净，复验上下文报告绑定的装配源码与当前候选的 tracked regular blob 及工作树字节相同。计划分别记录生成器候选和上下文来源候选；证据提交或新生成器代码可以继承此前未变化的装配实现。回放报告的 `contextArtifactDigest` 逐题绑定完整上下文文件，覆盖来源 pin、retained manifest 和消息正文。每个请求保留这些原件、最终请求体，以及文件、消息、input 和 request 摘要。输出目录只能创建一次。

`check <directory> <plan-digest> <candidate> <manifest-relative-path> <manifest-digest> <new-report.json>` 读取 `scripted-provider` 的 `RagPairedAnswerResults/v1` 清单。每个 slot 的收据绑定计划、唯一请求 ID、实际发送的 JSON body、原始响应和答案文件。读回器重建预期请求，再核对实际请求、响应模型和答案。请求归档保存 transport 使用的 `JSON.stringify(body)` 原始字节，其摘要必须等于冻结的 requestDigest。缺失 usage、未完成或 unknown 请求返回 `partial`。`complete` 表示全体请求完成且用量已知，答案正确性由独立评分提供。

`dispatch <directory> <plan-digest> <candidate> <approved-plan.json> <approved-plan-digest>` 执行已批准的配对请求。使用项目的 TypeScript loader 运行该命令，例如从仓库执行 `pnpm --dir openclaw_runtime exec tsx ../scripts/knowledge-rag-paired-answers.mjs dispatch ...`。

批准文件的 schema 为 `RagPairedAnswerDispatch/v1`。它绑定生成候选 `candidate`、输入计划摘要 `planDigest`、本次 `runId` 和截止时间 `expiresAt`（epoch 毫秒）。`ownerConfig` 提供生效配置的绝对 `path` 与 `digest`，`workspaceId`、`workspaceDir`、`sessionKey` 和 `sessionId` 确定当前 owner。`providerRef` 为 `ccs-ai`，`endpoint` 与生效配置的 Responses 地址一致，`apiKeyEnv` 只记录凭据环境变量名。`prices` 固定每百万 token 的 `input`、`output`、`cacheRead`、`cacheWrite` 费率，`timeoutMs`、`maxTokens` 和 `maxCostUsd` 约束实际派发。

发送前重新核对当前候选、owner 会话、保留引用和 provider 出口。Provider Spend 按实际请求摘要和批准文件摘要预留，并通过稳定的请求 ID 拒绝重复派发。发送后状态未知的请求保留预留并结束该批。组织后续运行时保留原负债和请求原件。

`check-live <directory> <plan-digest> <candidate> <manifest-digest> <approved-plan-digest> <new-report.json>` 读取 `dispatch/results.json`，用同一 Provider Spend 账本逐槽复算请求、原始响应、token 和费用。低于全部槽完成且费用已知的结果为 `partial`。准备和核对文件均不发送请求。历史 27 题生成的 54-slot 计划属于开发诊断，新来源族的晋级评测使用独立的数据和运行计划。

TF-0975 的能力读回与 TF-0976/0977 的离线候选已具备开发证据；Windows 前置验证继续排队。答案评测提前固定新题集、模型、提示、采样参数、请求与来源身份、成本预留、超时与评分。按当前模型约定使用 `ccs-ai/gpt-6.1-sol`；历史生成器不同，因此两臂均生成新回答。保持相同的 6,000 字符证据预算，交错执行两个策略；未知请求不重发。

报告正确且受支持答案、可回答题拒答、无答案题正确拒答、最终证据完整性、P95、实际用量与未知费用，并按来源族和切片给出配对结果。三个发现题进入回归集，新的 held-out 在策略冻结后只评一次。默认晋级沿既有离线合同进行。

**研究依据与本地采用方式**

- *Sufficient Context: A New Lens on Retrieval Augmented Generation Systems*（ICLR 2025）把上下文是否足以作答与模型能否利用上下文分开诊断。这里采用其分层思路，用最终 DCS 内容判断证据，再独立评答案。官方论文：`https://proceedings.iclr.cc/paper_files/paper/2025/hash/33dffa2e3d2ab74a783d1a8c292f66d9-Abstract-Conference.html`；作者仓库读回提交 `801b465eb3be5bf5216fbe3301e61daee85ff99c`。
- *RAGChecker: A Fine-grained Framework for Diagnosing Retrieval-Augmented Generation*（NeurIPS 2024）分别度量检索与生成，并检查 claim recall、上下文利用与支持。这里将失败定位到召回、配额、DCS 和生成阶段，复用现有评分及引用合同。官方仓库：`https://github.com/amazon-science/RAGChecker`，读回提交 `6091f08c00e676e87a970f2aeb4a23a484746348`。

两项来源于 2026-11-27 经 VerseSearch 的 AnySearch 学术检索和原站内容抽取核对。采用诊断方法即可完成当前实验，无需引入新的检索框架。
