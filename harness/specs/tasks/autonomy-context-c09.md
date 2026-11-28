---
lifecycleStatus: active
id: autonomy-context-c09
title: 验证经验如何进入当前任务
scenario: gateway-backend-communication
taskType: runtime-bridge
intent: 找出正确经验在哪一步被漏掉，并检验条件筛选及可逆冷却能否减少误用。
touchedAreas:
  - harness/specs/rules/autonomy-context-system-contract.md
  - scripts/run-experience-cooldown.mts
  - tests/unit/autonomy-context-cooldown.test.ts
  - openclaw_runtime/src/agents/usage.ts
  - tests/unit/deepseek-prompt-cache-runtime.test.ts
  - scripts/run-experience-live-matrix.mjs
  - scripts/experience-live-case.mts
  - scripts/lib/experience-live-evidence.mjs
  - tests/unit/experience-live-evidence.test.ts
  - scripts/run-experience-request-matrix.mjs
  - openclaw_runtime/src/context-engine/context-candidate.ts
  - tests/unit/experience-request-matrix.test.ts
  - harness/specs/tasks/autonomy-context-c09.md
  - shared/knowledge/experience.ts
  - openclaw_runtime/src/knowledge/sekb/types.ts
  - openclaw_runtime/src/knowledge/sekb/knowledge-store.ts
  - openclaw_runtime/src/knowledge/sekb/harness-integration.ts
  - openclaw_runtime/src/agents/embedded-agent-runner/extensions.ts
  - openclaw_runtime/src/agents/embedded-agent-runner/run/attempt.ts
  - openclaw_runtime/src/agents/provider-transport-fetch.ts
  - openclaw_runtime/src/context-engine/context-final-snapshot.ts
  - openclaw_runtime/src/context-engine/experience-request.ts
  - openclaw_runtime/src/context-engine/turn-injection-budget.ts
  - openclaw_runtime/src/agents/embedded-agent-runner/experience-catalog-runtime.ts
  - openclaw_runtime/src/agents/embedded-agent-runner/run.ts
  - openclaw_runtime/src/agents/embedded-agent-runner/run/params.ts
  - openclaw_runtime/src/knowledge/sekb/experience-cooldown.ts
  - tests/unit/autonomy-context-experience-catalog-runtime.test.ts
  - tests/unit/autonomy-context-experience-request.test.ts
  - README*.md
  - harness/specs/rules/rsi-experience-attribution-boundary.md
  - openclaw_runtime/package.json
  - openclaw_runtime/scripts/lib/plugin-sdk-entrypoints.json
  - openclaw_runtime/test/vitest/vitest.shared.config.ts
  - openclaw_runtime/src/knowledge/sekb/experience-block-bridge.ts
  - openclaw_runtime/src/knowledge/sekb/experience-block-bridge.test.ts
  - openclaw_runtime/src/agents/embedded-agent-runner/sekb-runtime.ts
  - openclaw_runtime/src/agents/embedded-agent-runner/sekb-runtime.test.ts
  - openclaw_runtime/src/gateway/server-methods/role-orchestration-methods.ts
  - tests/unit/project-rag-sekb-attribution.test.ts
  - openclaw_runtime/src/context-engine/context-orchestrator.ts
  - tests/unit/rsi-adoption-attribution.test.ts
  - tests/unit/autonomy-context-experience-selection.test.ts
  - scripts/replay-experience-selection.mjs
  - scripts/replay-experience-catalog-arms.ts
  - harness/specs/fixtures/autonomy-context-system/experience-selection/**
requiredRules:
  - autonomy-context-system-contract
  - backend-communication-boundary
  - api-client-transport-policy
  - comms-regression
  - disk-temp-policy
  - repository-artifact-retention
  - task-forest-autoclose-and-roles
  - docs-sync
  - rsi-experience-attribution-boundary
  - identity-scope-boundary
  - context-family-boundary
requiredProfiles:
  - fast
  - comms
expectedUserBehavior:
  - 在同一经验库上可解释一次提供、请求暴露、采用或抑制，并能撤销筛选或恢复冷却条目。
requiredTests:
  - node scripts/run-experience-request-matrix.mjs --output-dir artifacts/experience-request-matrix
  - node scripts/replay-experience-selection.mjs
  - node scripts/replay-experience-selection.mjs --task-outputs harness/specs/fixtures/autonomy-context-system/experience-selection/task-outputs
  - pnpm --dir openclaw_runtime exec tsx ../scripts/replay-experience-catalog-arms.ts
  - pnpm exec vitest run tests/unit/rsi-adoption-attribution.test.ts tests/unit/autonomy-context-experience-selection.test.ts --maxWorkers=1 --no-file-parallelism
  - pnpm exec vitest run tests/unit/project-rag-sekb-attribution.test.ts --maxWorkers=1 --no-file-parallelism
  - node node_modules/vitest/vitest.mjs run tests/unit/autonomy-context-experience-request.test.ts --maxWorkers=1 --no-file-parallelism
  - pnpm --dir openclaw_runtime exec vitest run src/knowledge/sekb/experience-block-bridge.test.ts src/agents/embedded-agent-runner/sekb-runtime.test.ts --maxWorkers=1
  - pnpm run comms:replay
  - pnpm run comms:compare
  - pnpm harness validate --spec harness/specs/tasks/autonomy-context-c09.md
acceptance:
  - 从冻结清单复算适用数、适用但未提供数、提供未选数和选中未进入请求数。公布各分子、分母和 unknown；同一请求重放不重复计数。
  - 每个检查点可重建抽样种子、抽中 ID、排序、展示/注入数、条目长度和实际 token。两个小目录匹配条目数、长度分层和预算上限；无法匹配的配对单列。
  - 连续无适用机会、从未提供、提供但未选、机会充分后冷却、条件重现后恢复五种轨迹可区分。冷却和恢复前后原件摘要一致；已撤销版本即使再次命中也不恢复。
docs:
  required: true
  files:
    - harness/specs/tasks/autonomy-context-c09.md
    - README.md
    - README.zh-CN.md
    - README.ja-JP.md
    - README.ru-RU.md
---

# C09 · 验证经验如何进入当前任务

## 有限真实模型采集

`node scripts/run-experience-live-matrix.mjs --output-dir <新目录>` 从标准输入读取一次 JSON，字段为 `endpoint`、`model`、`key`。当前入口绑定所有者提供的 loopback `/v1` 服务与 `space-bunny`。凭据只在运行进程内传递，不写入参数、配置和证据。`--verify <采集目录>` 独立回读原始请求、响应、Task usage、经验回执及实际工具文件。

采集固定为两个检查点的四臂开发样本，每臂最多四次请求、每次最多 1024 输出 tokens，串行执行，最多 32 次实际模型请求。输入字节上界和输出上界交给原 ProviderSpend owner 预留，首次失败和未结算用量保留；上游物理重试拒绝。模型通过 `write_ledger` 提交自行计算的结果，评分器回读文件并比较冻结预期。工具不预先修复产物。费用缺价格证据时保持 unknown；主实验沿 C13 的独立任务与功效合同输出 `EVIDENCE_INSUFFICIENT`。

TF-1000/TF-1001 按请求阶段及四臂目录的机制合同验收；跨任务收益由 C13 的独立实验判决。

找出正确经验在哪一步被漏掉，并检验条件筛选及可逆冷却能否减少误用。 前置为C06 的实际请求装配、TF-0687 的自治经验消费和 TF-0855 的采用归因。

C01 冻结候选 `5e8c2e2861bb87d33149a2a284430fe204bb1f63` 的离线回放中，current 和 simple-masking 各通过 24/30。失效经验被采用是本节点的回归入口。论文对各项任务各自建立技能库；选择器能看见什么会影响使用频率。[C01 回读](../fixtures/autonomy-context-system/baseline/v1/offline-readback.json) · [论文 §4–5](https://arxiv.org/html/2611.28244v1)

## 选择链的核算

以同一检查点、同一请求、同一经验版本为单位，先从冻结的合规库和任务条件独立标注适用机会，再与选择器实际收到的目录比对。筛选召回率用“已提供的适用经验 / 全部适用经验”，采用率另按“有操作证据的采用 / 已确认进入请求的经验”报告。零分母标为不适用；未知请求暴露单列。重试使用新尝试身份，回执重放按原身份去重。冻结种子与候选排序后，在同一个符合权限及来源状态要求的库中抽样。

目录整理发生在可选经验上。恢复冷却条目时重读当前 owner 的版本、范围和撤销状态；每次恢复的额外检索、展开和 token 计入 C13 成本。

## 开发节点

按以下依赖顺序交付。每项验收都从同一源码候选、原始输入与证据文件复算。

### 1. 追踪经验从适用机会到实际采用的每一步

定位选择器漏检、请求装配丢失和采用证据缺失各自发生在哪一步。

从相同任务检查点读取 SEKB 已接受且可读的经验库快照、独立标注的适用条件和 C06 的最终请求身份。先覆盖阶段相反、版本替代和缺少症状的例子。

在 `shared/knowledge/experience.ts` 与 `sekb-runtime.ts` 对齐任务、运行、尝试、请求和经验 ID、版本、内容摘要。经验 owner、选择器、传输、操作与独立评分器分别记录可用、适用、提供、选中、进入请求、采用和任务结果。引用保留为独立观察。

验收与反例

- 从冻结清单复算适用数、适用但未提供数、提供未选数和选中未进入请求数。公布各分子、分母和 unknown；同一请求重放不重复计数。
- 留出一个已知适用但未提供的条目、一个只被引用的条目及一个缺请求回执的条目，分别落入漏检、仅引用、暴露未知。修改来源版本后旧采用记录无法归给新版本。
- Gateway 提供排序阶段选出的经验版本。若同一经验在排序与 owner 回读之间更新，这次查询跳过该项并保留同批的有效项；下次检索可提供重新排名的新版本。

交付 `versioned-exposure.json`。关闭新增观察字段后，原 SEKB 查询、采用回执和值守权限照原接口工作。

**离线回归。** `experience-selection/frozen-opportunities.json` 冻结开发样本的任务输入、独立预期产物、owner 版本与逐检查点适用性标注。`offline-receipts.json` 绑定该清单的摘要，单独保存各阶段的模拟回执。运行 `node scripts/replay-experience-selection.mjs` 可重算逐请求明细。相同身份与内容的回执只计一次，同身份冲突会中止复算。覆盖不全的最终请求记为 unknown，确定分子、完整分母和未知数分别列出。输出产物按冻结的发票顺序和总额独立评分。C06 集成后，用最终发送边界的实际回执验收请求暴露。

**独立任务产物。** 运行 `node scripts/replay-experience-selection.mjs --task-outputs <目录>`，评分器从该目录回读每次请求产出的 UTF-8 JSON，并与已冻结的 `expectedArtifact` 比较。目录中的 `receipts.json` 使用 `ExperienceTaskOutputReceipts/v1`，含原账本的 `frozenSampleSha256` 及 `captures` 数组。每条采集回执保存请求的 `scope` 和产物原始字节的十六进制 `sha256`。文件名为 `<请求身份摘要>.json`，摘要是依次含 taskId、runId、sessionId、checkpointId、attemptId、requestId 的数组经 `JSON.stringify` 编码后的 SHA-256。相同回执可重放，身份不在冻结清单内、同一身份宣告两个摘要或文件字节已改变时，评分中止。

文件内容与冻结预期不符，任务结果为 failure。产物必须是有效的 UTF-8 JSON，同一对象内每个字段名只能出现一次；转义解码后的同名字段也算重复。产物违反此规则时，该请求记为 failure，产物状态为 `invalid-json`。采集清单违反此规则时，整次评分中止。缺采集回执或缺对应文件时，任务结果为 unknown。文件评分独立于经验暴露及采用。即使存在正确的任务产物，缺最终发送回执的请求仍保留未知暴露。

仓库中的 `experience-selection/task-outputs/` 保存 agent 驱动的离线对照。首个请求缺产物回执，重试的产物按参考顺序列出两个发票 ID 并正确合计 1500，最后一个产物重复计入同一张发票，合计 2700。上面的文件评分命令应依次给出 unknown、success、failure。

**实际请求观察。** 显式 working-view 试点的已解析经验引用，由原 Context Orchestrator 的最终保留清单确定。嵌入式运行时读取 Task owner 的任务、claim attempt 和 checkpoint，将它们与最终快照的 run、session、attemptIndex、requestId 绑定。provider transport 收到 HTTP 响应头后，核对消息正文中的完整投影，并记录原始请求摘要。元数据、工具定义、截断内容和未发送请求不产生经验暴露回执。未覆盖的传输保留未知。

`request-exposure`、操作、引用、采用和独立评分复用 `sekb_attribution_events`。请求级证据按 checkpoint、attempt、request 和内容摘要隔离；原 run 级检索及投影回执不能作为请求级采用依据。工具行动在调用时保存产生它的请求，迟到结果和后续的采用声明仍回到原请求。来源在记录时重新核对 namespace、版本、正文与策略摘要。关闭 working-view 试点保持原接口。

`autonomy-context-experience-request.test.ts` 使用真实 Session、TaskSystem、Context Orchestrator、SEKB owner 和 guarded HTTP transport，驱动本地脚本 provider 完成发票工具、采用记录和独立文件评分。设置 `CLAWX_EXPERIENCE_REQUEST_OUTPUT` 后保存原始请求、最终快照与 owner 回执。脚本返回的 usage 标记为 fixture，实际模型 token 保持 null。

`node scripts/run-experience-request-matrix.mjs --output-dir <新目录>` 串行运行冻结的两个检查点与四臂目录，以及仅引用、缺响应回执、发送前撤销三个控制。目录场景使用 Memory Pilot 允许的主会话，且必须生成真实目录请求；每场景独立保存 raw.json、report.json 和实际工具产物 artifact.json。脚本从原始快照、来源 pin、owner 回执和产物复算汇总，按完整分母保留 unknown；随机/条件臂的种子、长度分层及无法匹配项保持原样。所有请求发往隔离回环 HTTP 服务，提供方为 local-scripted-http，actualModelTokens=null。

输出目录须未存在，失败尝试保留日志与已生成文件。`--verify <已有目录>` 检查完整性摘要并重新回读报告；字节改变、缺场景、错来源版本或请求身份会失败。相同旧经验 ID 的新版本单独核算，旧版本不会继承新请求的采用记录。该入口交付 TF-1000/TF-1001 的请求采集与复算工具，真实模型收益沿 C13 的原冻结实验执行。

当前矩阵使用 `request-matrix.v2.json`。`offered` 保存四臂目录实际提交给 Context Orchestrator 的版本化条目；`selected` 从最终保留清单按完整来源 pin 核对；`enteredRequest` 来自物理传输回执。报告分别列出适用未提供、提供未选及选中未进入请求的分子、分母和 unknown。发送前撤销同时具有零请求和拒绝回执时记为确定未暴露，收到请求但缺响应头仍记为未知。新增整体预算淘汰控制验证提供与选中可以不同；旧 v1 采集继续按原格式复算。

### 2. 用等规模随机目录检验条件筛选

区分只缩小目录带来的收益与选中更相关经验带来的收益。

使用上一项的同一经验快照和适用性标注，复用同一选择器、模型、工具、历史表示和总预算。

在经验桥接和 Context Orchestrator 的既有消费入口实现无经验、完整合规目录、条件目录和固定种子抽样目录。完整目录遵从总预算的既定裁剪；随机对照与条件目录采用相同的展示、选择、注入规则。

验收与反例

- 每个检查点可重建抽样种子、抽中 ID、排序、展示/注入数、条目长度和实际 token。两个小目录匹配条目数、长度分层和预算上限；无法匹配的配对单列。
- 过期、撤销、越域条目在四种路径均不可注入；无经验臂请求中无可选经验，任务合同一致。阶段相反的有效经验可作干扰项；从请求回执复核各臂真正送达的内容。

交付 `experience-selection.json`、`irrelevant-experience-controls.json`。切回原选择模式，重放同一输入核对原请求投影和注入结果。

开发回放通过 `computeContextExtraSystemPrompt` 的可选 `experienceCatalog` 输入，消费当前请求的命名空间、读准入身份和完整 owner 快照。版本、正文摘要、来源策略、会话及有效期在筛选前复核。相同身份重复回执去重，当前合规目录中同 ID 的冲突版本拒绝。该输入遵守 Memory Pilot 的会话范围、增强关闭开关和原总预算，普通 memory 贡献先占用预算，目录使用剩余额度。

条件筛选只读取来源阶段、症状和标签。冻结清单的适用标注用于独立评分。随机臂从完整合规池固定种子抽样，允许与条件目录重叠，逐项记录长度匹配及无法匹配的原因。预算按最终拼接文本的字符估算执行，实际模型 token 从传输与 usage 回执取得。

运行 `pnpm --dir openclaw_runtime exec tsx ../scripts/replay-experience-catalog-arms.ts --output-dir <目录>` 可重建离线投影。当前回放以 350 个估算 token 为共同上限，条件和随机目录各选至多两项。产物保存源码摘要、原样本摘要、请求身份、选择次序、投影摘要与独立标注核对结果。最终 provider 请求的消费与成本回执沿 C06 集成验证。

### 3. 按适用机会冷却经验并验证恢复

生产入口使用内部 `RunEmbeddedAgentParams.experienceCatalog`。调用方明确指定 arm、checkpointId、phase、symptoms、预算及可选冻结 source pins。入口从 SEKB owner 回读目录，复用 Memory Pilot 与 working-view 试点门控；最终候选按整体保留并记录来源 pin，避免截断后仍计完整暴露。封签前再读 owner，版本或权限变化拒绝发送。原生上下文与总关闭开关继续生效。

冷却输入使用 `ExperienceOpportunity`，每项绑定请求 scope、完整 source pin、独立条件证据及选择器回执。只有明确标记 procedural 的经验投影可冷却。相同请求重放去重，同身份冲突拒绝；未知选择不计未选择。达到窗口阈值后冷却，条件消失后重现才恢复。恢复读取经过原 owner，耗时来自单调时钟，实际 token 保持未知直到 usage 回执到达。`catalogCondition` 与 `experienceKind` 参与新经验版本摘要；未包含这些字段的历史经验版本保持原算法。

最终快照记录合规可用集合、选中次序、固定种子、长度分层和估算预算；实际请求 usage 从原诊断回调关联到 `requestUsage`，Task owner 仍保存原成本账本。整个请求的实际 usage 与可选目录的估算费用分别记录。网络等待后的发送检查在原 Task 临界区内同步回读经验版本及策略，避免异步校验使 Task checkpoint 再次漂移。

目录校验从当前模型调用最终保留的来源 pin 取得检查集合。Memory Pilot 扣除其他贡献后可能改选更短条目；异步 owner 回读和同步发送检查均使用最终集合，未保留的条目变化不阻断请求，保留条目的归档、换版或权限变化拒绝发送。

物理发送前重新检查SEKB总开关的当前配置及环境覆盖。异步owner回读成功后，同步发送检查使用新准入快照的有效期，保持冻结的来源pin和原投影不变；新准入本身过期仍拒绝发送。

冷却机会的 `receipts.condition` 和 `receipts.selection` 使用原 ContextHandle。回读内容为 `ExperienceOpportunityReceipt/v1`，分别标记 kind=condition/selection，绑定相同 scope 和完整 source pin，并记录 applicable 或 offered/selected。运行时沿 owner 验证句柄、作用域、版本和内容后重建机会；声明中的布尔值不作为证据。缺记录、错身份、截断或字节漂移记为 unknown，不据此冷却或恢复。

TF-1002机会回执另绑定执行器单调`sequence`，按序重建状态。原SEKB SQLite以不可覆盖的trajectory保存已见机会引用，同一workspace/session/namespace随后从owner回读；调用方漏行或传空集不会删除历史。同scope的已知与未知值合并，两个已知矛盾值拒绝。无法重建状态时暂缓可选投影并标记`unknown-opportunity-history`；后续完整窗口能够重新建立冷却及恢复状态，旧unknown保留在计数中。

后续窗口需要owner回执证明新旧顺序。两份顺序回执都失效时保持暂缓；恢复顺序回执后重新按原执行顺序复算，布尔观察仍可为unknown。顺序已知的旧unknown可由后续完整窗口收敛，不使用调用方声明或数组位置猜测顺序。

旧历史顺序不可读时，自动机会采集标记`unknown-history-order`并暂缓分配序号，避免与修复后的原序号冲突；恢复顺序回执后自动序号从已验证历史最大值继续。顺序已知的未知观察，可由后续已核实的条件消失与重现解除暂缓，原unknown计数保留。

导入历史先沿owner回读并检查合并冲突，通过后才持久保存；会被脱敏改写的引用在写入前拒绝。已验证的最大顺序保存在原SEKB，自动编号在事务中读取当前最大值，避免较早准备的目录使用过期序号。维护账本分别记录导入、顺序记录及请求观察的写入。完整已知窗口即使包含选中机会也能解除旧unknown暂缓。

真实目录请求收到HTTP响应头后，原请求观察器将任务、尝试、请求身份以及最终目录的提供/选中集合交给SEKB owner，自动保存本次适用条件与选择回执。数据库事务分配单调顺序，重放同请求保留首份记录；后续调用传空历史也能从原owner累计机会。冷却条目仍记录条件消失的请求，供下一次条件重现时恢复；关闭策略不生成这些记录。维护账本包含写入次数和耗时，磁盘写入字节未观察时为null。

关闭冷却策略跳过机会读取。事实、偏好、权限、硬约束以及pinned/critical条目保持原owner路径。维护账本分别保存ContextHandle回读、owner正文读取的返回字节和单调耗时；未观察到的读取量与货币费用为unknown，维护没有模型调用时调用数为0。

运行`node --import ./openclaw_runtime/node_modules/tsx/dist/loader.mjs scripts/run-experience-cooldown.mts --output-dir <新目录>`采集15个真实Session场景，输出`cooldown-recovery.json`、原请求、来源及操作回执、独立产物与完整性清单。`--verify <目录>`从文件复算。提供方为本地脚本HTTP，实际模型tokens保持null；分别报告冷却漏检、恢复耗时、恢复后采用、反条件误用及维护开销。冻结政策为3次有效机会和3项窗口，不改产品默认值。

降低当前选择负担，同时保留罕用经验在以后真正适用时恢复的能力。

读取已确认适用且确实提供过的选择机会、当前来源状态和下一阶段的新症状。先在开发切片冻结最少机会数、窗口、进入和恢复条件。

对可选程序经验维护可撤销的活跃目录投影，沿原 owner 回读原件；对照冷却开启与关闭，同一版本复用相同选择器和预算。

验收与反例

- 连续无适用机会、从未提供、提供但未选、机会充分后冷却、条件重现后恢复五种轨迹可区分。冷却和恢复前后原件摘要一致；已撤销版本即使再次命中也不恢复。
- 单列冷却造成的漏检、恢复耗时、恢复后采用、误用和实际维护费用。关闭策略后原查询可回读；事实、偏好、权限和硬约束只接受原 owner 的生命周期变更。

交付 `cooldown-recovery.json`。恢复基准活跃目录，保留来源版本、撤销记录和历史回执。

## 开工与交接

从集成前置的候选运行 `pnpm harness context --spec harness/specs/tasks/autonomy-context-c09.md`。沿现有定向用例补齐上述反例，新增用例归入 `tests/unit/autonomy-context-experience-selection.test.ts`。实现时用当次起点作为 `--since` 运行 Harness validate 和 run --dry-run，并按通信路径运行回放与对比。

证据留在 `harness/specs/fixtures/autonomy-context-system/experience-selection/`，记录 `driven_by: agent`、actor、commit/tree、运行与尝试 ID、工件摘要、命令退出码和首次失败。真实调用另绑定授权与回执；离线演练记录实际调用数。C10 消费版本化经验和采用回执，C13 消费各对照的目录及请求暴露证据。
