# 上下文、Working Context 与记忆

> 面向问题：模型这一轮到底看到了什么？新 context 候选由谁选择？工作上下文、长期记忆、知识库有什么区别？哪些内容会被注入，哪些只会显示在诊断里？

## 1. 四个概念先分开

| 概念 | 目的 | 当前 owner / entry |
|---|---|---|
| 模型上下文 | 本次 provider 请求的 prompt/messages/tool schemas | Context Orchestrator → PromptPlan → provider request |
| Workspace Context | 最近动作、工具/资源注册表等有界工作现场 | DCS/working-memory/tool-registry sources |
| Memory | 可审核、可失效的 accepted facts/cards | Role Memory + Runtime Memory，经单一 `/memory` 投影 |
| Knowledge | 项目 Wiki、规则、经验与可引用来源 | Knowledge review/retrieval authority |

Knowledge 不是 Memory。Task Ledger Working Context 也不是长期 Memory。Session transcript 也不是上下文本身；每次 turn 只选择其中相关且有界的部分。

内置 Memory Wiki 通过 `openclaw/plugin-sdk/knowledge-retrieval` 使用原来源回读、结构投影及引用校验接口。该入口同时登记于包导出和 Runtime 构建列表，开发检出与编译产物使用同一公开接口。

### 聊天中的上下文详情

输入框旁的 Lobe UI TokenTag 只显示无填充的线条圆环。悬停或键盘聚焦可查看上下文用量与容量，点击圆环可保持展开，按 Esc 或点击外部关闭。标题、用量和关闭入口固定显示，来源列表单独滚动。紧凑分项表格用颜色标记来源，并用2px细线显示所记录字符的组成占比；“查看详细来源”可展开全部来源组。设置 → 通用 → 外观中的“显示上下文用量”开关立即生效，并在重启后保留。

组成详情读取运行时最近一次的 `systemPromptReport`，分项展示系统指令、项目文件、技能、工具定义、当前请求和运行环境上下文。展开来源可以检查名称、路径、字符数及文件截断状态。总用量采用当前运行时计量；陈旧读数保持待测，其他缺失读数可由当前会话最后一次请求的输入与缓存 Token 回填。累计会话消耗用于账单统计。组成大小使用运行时记录的字符数，报告来源和生成时间随详情显示。

Main经运行时已有的只读入口读取每个Agent的SQLite会话元数据。没有数据库时兼容旧JSON索引；数据库存在时，陈旧JSON不会覆盖运行读数或恢复已缺失的会话。

消息数量指当前加载的会话消息；截断与摘要数量只在存在相应计量时提供。来源数据随运行时报告更新，当前文件内容的编辑会在下一份报告生成后反映到详情。

记忆区域列出此会话的近期注入回执、引用和时间，单独于组成统计。已有回执缺少与报告或会话代次的关联标识，因此按会话历史展示；报告生成前已写入的真实回执同样可以查阅。

详情默认宽384px，使用16px圆角、13px正文和12px辅助信息，窄窗口内保留边距。字符数与比例右对齐，较长名称可悬停查看全文；警告与高用量状态在圆环展开后继续保持对应颜色。

报告和记忆记录显示完整的日期与时间，方便辨认历史测量。

记忆回执按需读取，包含来源、引用和预算；读取失败可以重试。尚未产生组成报告的会话显示待测状态。

### 上下文维护预算

`planContextMaintenance` 通过调用方提供的 `readOwner()` 同步读取当前任务、会话代次、writer epoch、修订、模型与 backend 身份，以及原行动、时间、权限、资源和费用状态。任务修订、来源变化、阶段切换、压力、恢复和显式请求可以触发判定；正常短任务返回 `skip`。缺少权限、资源、用量或窗口数据时返回具体的拒绝或回退原因。

维护最多占原任务行动总额的25%；同一缺口最多回读2次、累计32768字节。修订与恢复保留原计数，未结算工具效果先对账。只有身份与来源均匹配的热缓存可以延后非紧急压力整理；权限撤销、任务修订与硬容量事件立即重新判定。

全模型窗口使用 inclusive `promptTokens` 与独立的输出预留，合同、bootstrap和工具schema是输入中的分项，不重复相加。`evaluateTurnContextMaintenance` 将判定附在原turn ledger上，并单独保留增强通道的字符总量、已用量与余量。`LoopContextPack` 的诊断元数据可携带维护原因与阶段，prompt文本和前缀hash只依据原上下文内容。调用方负责消费判定和装配请求。

`accountContextMaintenanceCosts` 从原TaskSystem模型调用回执按callId去重，分别汇总执行、整理、回读、失败和重试的输入、输出、cache、费用与耗时。未知数据保留null，同时显示已知小计；冲突回执不能形成已知总成本。缓存命中率的分母为input + cacheRead + cacheWrite，缺少任一分项时保持未知。

预算接口与指定生产函数回放的规格位于`harness/specs/tasks/autonomy-context-c04.md`；实际工具注册和最终请求接线由`autonomy-context-system-design.md`中的C06管理。

## 2. Context 控制平面

### 有界证据回读

`detectContextWorkingViewEvidenceGaps` 对照调用方从原任务或检查点取得的声明来源 pin 与当前工作视图，找出来源缺失、重复或不明确、版本变化或精确片段尚未保留的情况；无法据此检测的材料损失标记为 `unknown`。`recoverContextWorkingViewEvidenceGap` 从原 transcript owner 或校验通过的 C03 归档取得有界内容，并在读取前后复核视图 revision/digest、来源、任务身份与权限。持久会话的调用方须持有原 transcript owner 锁。

同一来源 pin 的缺口身份不包含视图 revision 或归档 ID，因此视图修订或重新归档后重新检测出的缺口仍沿用原 Task 的回读次数和字节额度。读完后发生撤销或视图变化会拒绝正文，同时保留已读字节；超时且完成状态未知的读取继续占用预留。结果包含来源 pin、视图引用及 `projectionApplied: false`，由后续请求装配处理其使用。

归档路径先校验完整 payload、checksum 与来源 pin，再对原始正文片段施加字符和 UTF8 字节上限。回读正文及 Task 回执计量对应这个片段；归档的结构元数据不占用正文输出额度。

`recoverContextEvidenceGap` 复用原`context_expand`读取已准入的ContextHandle。它在读取前后核对原owner、任务修订、会话代次、权限、资源和来源pins；来源撤销或版本改变时返回未解决缺口。返回状态区分`available`、`partial`、`unresolved`与重复回执；结果自身的`wireObserved`固定为 false，实际请求是否使用结果由后续装配另行记录。

`TaskSystemStore.reserveContextReadback`和`settleContextReadback`在原Task请求与事件中记录读取预留、实际返回UTF8字节、耗时与摘要hash。原始正文由来源owner保留。重复请求读取原回执，未结算读取继续占用字节额度；换代和重启保留同来源缺口的计量。回读记录与Task效果完成记录分开保存。

执行侧的`readBaseOwner()`提供原行动、回读和费用计量，排除这组新回执；原Task事务传入当前回读累计值，再由维护预算接口判定25%行动份额、同缺口2次和累计32768字节。当前来源handle从`readCurrentHandle()`的原owner回读，模型参数不能提供预算批准或writer身份。

`detectCvkEvidenceGaps`使用既有CVK诊断，只报告声明过的来源与selector缺口。缺失handle、部分读取、校验失败与无法评估的丢失分别记录。C05的当前工作视图接线依赖C03来源owner，实际工具注册与请求装配沿C06实施。

### 2.1 组成

```mermaid
flowchart LR
  SRC["Transcript / Task Ledger / Memory / Knowledge / Tools"] --> ORCH["Context Orchestrator<br/>candidate collection"]
  ORCH --> CAND["ContextCandidate/v1<br/>identity + dedup + target"]
  CAND --> PLAN["ordered selection + budget + kill switch"]
  PLAN --> PROMPT["system prompt / message additions"]
  PROMPT --> GUARD["Provider request guard"]
  GUARD --> MODEL["Model request"]
  PLAN --> LINEAGE["lineage + health + receipts"]
```

关键实现：

- `openclaw_runtime/src/context-engine/context-orchestrator.ts`
- `openclaw_runtime/src/context-engine/context-candidate.ts`
- `openclaw_runtime/src/context-engine/assembler.ts`
- `openclaw_runtime/src/context-engine/turn-injection-budget.ts`
- `openclaw_runtime/src/context-engine/context-health-monitor.ts`
- `openclaw_runtime/src/agents/provider-transport-fetch.ts`
- `shared/types/context-item.ts`

### 2.2 Context Runtime Kit

开发接口 `BlockStore.applyContextUpdate` 支持 `note_replace`、`keep_exact`、`condense`、`offload` 和 `restore`。请求包含 operationId、预期 revision/digest 与来源片段 pins；宿主提供当前会话、任务、权限与下一次调用身份，并在归档准备后、事务提交前重新读取原 owner。

工作视图保存原 ContextItem、来源引用、呈现方式及有界笔记或摘要。移出正文前先写归档并回读 checksum；笔记、投影头、版本与幂等回执由现有 SQLite 事务共同提交。相同操作重放返回原回执，同 ID 异参或陈旧版本返回冲突。任务、合同修订或写入者换代后，新执行身份使用独立版本空间，旧版本仍可按原身份读取；每个空间最多保留 64 个版本，达到容量时拒绝新写。恢复历史视图产生新 revision。

持久会话来源在原会话写锁内只读刷新，锁覆盖归档准备和视图发布；会话身份或文件变化时拒绝提交。归档准备前先保存会话归属标识，使首次准备中断后仍可由原会话删除流程清理正式文件和 pending 文件；删除事务提交后执行文件清理，失败保留重试标识。

显式设置 `runtime.contextFamily.workingView.enabled: true` 后，桌面运行时通过原工具准入注册 `context_update`。默认关闭。会话须绑定原 Workspace、当前代次和活跃 Task writer；`context_read` 返回当前 revision/digest 与最多 16 组完整原始工具调用的 pins，供后续编辑引用。

每次调用由 Context Orchestrator 消费一个工作视图 replacement。笔记以未验证的 user data 呈现；工具观察保留角色、toolCallId 与错误状态。竞争 replacement 在预算扣费前拒绝，注入预算不足时保持原历史；持久 transcript 保存原文。当前试点仅整理文本工具观察，多模态编辑明确拒绝。

Workspace 原文件保存权限版本，权限修改、编辑提交与实际发送共享既有进程锁；Task 提交屏障同时保护任务版本。准备和发送均核对提交时的权限、当前任务与来源，撤销后重新授权须先形成新编辑版本。提供方排队与 DNS 解析后再次核对，响应等待期间释放锁以允许暂停或撤权。

原编辑回执中的 `effectiveFromModelCall` 标记预期调用，`wireObserved` 保持 false。实际调用的 ContextFinalSnapshot 关联原 operation/revision/pins，成功收到提供方响应头后追加独立 wire digest。最终请求预算包含后置 Task 合同、实际工具 schema、输出余量及序列化开销；UTF-8 字节上界用于保守准入，实际 usage 仍从原模型计量读取。缺少请求正文或无法确认发送时保留未观察状态。

### 后端能力驱动的上下文策略消费

`openclaw_runtime/src/context-engine/backend-capability-policy.ts` 为 `SessionEffectivePolicy`、Harness 生命周期、`ContextEngine` 注册表隔离与 `ContextOrchestrator` 提供统一的后端能力策略解析（规格见 `harness/specs/tasks/autonomy-context-c11.md`）：

- **后端分类与单压缩 owner**：依据已注册 Harness、已注册 CLI 后端及 `ContextEngine` 元数据区分 `host-editable`、`native-compaction`、`opaque` 与 `unknown` 后端；原生后端接管时仅消费其声明支持接口，同一会话运行中不同时启用两个 compaction owner。
- **模型、代次与多模态重算**：模型或提供方切换、能力代次变更/过期/不匹配，以及消息中出现 `image` / `audio` / `video` / `document` 等多模态载荷时，重算可用 prompt 预算与允许操作，记录 `ignored` / `unsupported` 原因，并使 Harness 内的上一轮投影缓存失效。
- **禁止按模型名推断与诚实记账**：`nativeMemory`、`nativeContextGating` 与 `ownsNativeCompaction` 仅来自显式能力声明或已注册后端，绝不从 `modelId` 命名推断；缺失 wire 观察时 `appliedOnWire` 为 `null`，缺失或未结算 usage 时 `tokens` 与 `costUsd` 保持 `null`（不记零成本）。
- **损坏插件隔离与按后端回退**：插件引擎在工厂、契约校验、运行抛出或返回非法 `assemble()` 结构时自动隔离并回退到 `legacy`（`compact()` 与 `prepareSubagentSpawn()` 首次失败立即记入隔离并向上抛错，后续调用统一回退 `legacy`；`owner` 回归 `core`，不继承插件 `ownsCompaction` 或扩大权限）；显式关闭某后端策略（`policyDisabled`）时跳过多模态预算扣减、保留其原生能力与既有 fallback，不改变冻结默认。

Context Runtime Kit（CRK）拥有：

- immutable owner references；
- selectors；
- checksums；
- prompt bundle lifecycle；
- resource revisions。

它不负责：

- 接纳/排序 context candidates；
- 编译 PromptPlan；
- 生成 provider request；
- 授予工具权限。

CRK 是上下文资源生命周期库，不是第二个上下文投影权威。

### 2.3 Context Orchestrator

每轮生产路径只应有一个最终选择 authority。候选先收集，再按稳定顺序排序、去重，最后统一记账。

当前 channel precedence：

1. `knowledge`
2. `working_memory`
3. `tool_registry`
4. `cvk_addition`
5. `vtoken`
6. `memory_pilot`

VToken 的旧配置结构与兼容 channel 仍可读取，但 Python sidecar 和生产装配实现已移除；遗留配置不会重新启用注入。

候选包含：

- 稳定 candidate id；
- authority object id + version + deterministic content digest 形成的 dedup key；
- target：`system_prompt` 或 `message`；
- channel；
- requested/applied chars；
- disposition/reason；
- source/turn/session/run/request/workspace identity。

先 dedup 后 charge，避免同一 authority object 被重复计费。

## 3. 6,000 字符 turn budget

默认 `TURN_INJECTION_CHAR_BUDGET = 6000`，可按配置覆盖：

```json
{
  "runtime": {
    "contextBlock": {
      "injectionBudget": {
        "totalChars": 6000,
        "dropAlertRatio": 0.1,
        "channelDecay": {
          "memory_pilot": 1,
          "vtoken": 2
        }
      }
    }
  }
}
```

预算行为：

- overflow 会 truncate 或 drop；
- 每次实际请求都有 requested/applied/drop/fallback counters；
- source flag 或 kill switch 关闭时，不查询 source、不产生 candidate、不 charge、不注入；
- context enhancement kill switch 是 fail-closed：剩余增强路径直接 no-op，但 agent turn 继续以基线 prompt 运行。

关键配置：

- `runtime.contextEnhancement.killSwitch`
- `VERSE_CONTEXT_ENHANCEMENT_KILL_SWITCH`
- `runtime.contextBlock.injectionBudget.*`

## 4. Context sources 与默认状态

| Source | 作用 | 当前状态/边界 |
|---|---|---|
| Knowledge | 项目 Wiki、规则、经验、显式引用 | 读取可受 scope 控制；不授予持久写权限 |
| Working memory | 最近行动、任务状态、有界工作现场 | Workspace Context 默认 on，可单一开关关闭 |
| Tool registry | 当前工具/资源摘要 | 与 working memory 合并到 Workspace Context |
| CVK addition | embedded context assembly 的 bounded message replacement | 受 kill switch 和预算 |
| VToken | 旧 token packing | **retired**，生产装配和 bridge inert |
| Memory pilot | accepted Runtime Memory 的受限注入 | 默认 `injectPilot=false` |
| COMPASS | 旧配置与排队 payload 兼容读取 | retired，pre-reply、Assembler 写入和 Block 投影均已退役；输入长度压力写入 DCS observability |
| C6 context ladder | 内部显式 assembler 请求 API | internal，不是普通用户 toggle |
| DCS fact tools | context read/search/understand 工具 | disposition default；自动发现需 workspace/FactService/permission 健康，env 可回滚关闭 |
| Native file memory | 原生文件记忆检索 | read-only 内部来源，不归 `/memory` 面板管理 |

Workspace Context 是一个用户概念，覆盖两个内部 implementation flags：

- `runtime.contextBlock.working_memory.enabled`
- `runtime.contextBlock.tool-registry.enabled`

用户入口在 `Settings → General`。Developer DCS 面板是诊断面，不是正常用户开关。

## 4.5 默认 tool-result 截断的可回读引用

默认的 oversized / aggregate tool-result 截断仍由原有阈值和 head+tail 预算决定，不会因为引用投影改变触发时机。变化仅在 replacement 已经获得可用 ArchiveHandle 时发生：模型可见提示会包含 archive_uri、checksum、byte_length 和 context_archive_recall 指令，而不是只写“more characters truncated”。

约束：

- archive 创建或校验失败时退回原来的 truncation notice，不伪造可回读性，也不阻断 turn；
- 引用文本仍受单条 maxChars / aggregate 预算约束；
- lifecycle metadata 继续保存 archiveHandle，prompt 投影不新增持久化 authority；
- 该行为不等于启用 observation masking、Tool Search 或更改 compaction 默认值。

回读保留开关为 `runtime.contextFamily.archiveRecallRetention.enabled`，默认关闭。显式启用后，只有已经通过 checksum 与当前 session 校验的 `context_archive_recall` 成功结果获得来源标记；标记必须带非空、非空白的 call-id 和非负安全整数分页 offset，缺失绑定不能通过 ID 重写获得保护。pruner 和 tool-result replacement 保护 `ageTurns < 4` 的结果，所有保护文本合计最多 16,000 字符。单条/aggregate 预算优先，容纳不了时沿原有裁剪路径；普通工具、用户文本、assistant reasoning 与未回读 archive 不获得额外保护。

年龄从消息序列的后续 assistant 轮推导，重复投影不刷新窗口。相同 archive 页只保护最近一次回读，已经裁剪过的投影不凭残留 metadata 重新获得保护；实现不新增 timer、持久队列或重复注入。达到第四轮或关闭开关后恢复旧路径。完整摘要 compaction 与硬上下文溢出继续由已有 owner 决定，这不是无限保留或无损摘要承诺。

内部 session replay 和 precheck 保留最小已校验来源，调用 ID 规范化同步携带该绑定；原本不匹配的来源不会因 ID 重写变成有效。转换前选择来源，`convertToLlm` 后按最终可见文本规划保留与截断，再移除仅用于规划的标记，provider 消息不包含 `details`。最新回读页无法满足预算或已被裁剪时，不转而保护同页的旧回读。

开启保留时，回读原文仅放在模型可见 `content`，`details` 只保留分页诊断和小型来源标记，以通过现有 8 KiB transcript 元数据上限。评测实际执行 guarded write、磁盘重载和重放，并保留 JSONL。共享计划按实际截断结果核算预算，不为完整保留项预扣 notice；空间不足时从最旧项开始释放保护重新规划，直到恢复无保留的既有路径。

单条上限按每个结果分别判断，多个回读共享 16,000 字符与 aggregate 剩余空间。转换器补入的可见提示也接受最终预算检查；已有 observation-masking 替换在开启保留时通过正常转换和标记移除，保持内部来源不进入 provider 消息。

eval 入口：`openclaw_runtime/node_modules/.bin/tsx --expose-gc scripts/context-inline-spill-eval.mts --mode deterministic --out D:/tmp/context-inline-spill-eval`。四臂为 `baseline`、`reference-visible`、`recall-stable` 和 `retention-off`，最后一臂必须实际丢失回读证据；工具调用由 agent 驱动，不声称模型自主选择 recall。`--mode live` 按显式 endpoint/model 与进程环境凭据执行第三方模型对照，只提供模型可见文本，不把 oracle 答案或隐藏 details 放入请求。

结果分别记录质量、主上下文字符/token 代理、真实 provider usage、各阶段延迟、成本或 not-run、scope/stale、refs resolution 和原始 transcript。5000 次重复投影的 GC 后 heap 增长门限为 2 MiB，只代表该投影路径的工程测量。当前可回读的 curated 证据与来源索引位于 `harness/specs/fixtures/context-inline-spill/`。

评测经过真实 replay、pruner、precheck 和 provider projection helper，原始 transcript 保存各边界输入与输出。提供方答案不能解析时，失败结果继续保留脱敏原始响应、HTTP 状态和已返回 usage，避免把已消耗 token 错写成未知。

## 4.1 会话起始注入（`session_start` 通道）

一次会话起始最多有四个来源：startup memory 文件、长会话 continuity pack、handoff 稿件、fork 继承上下文。今天它们各自带预算、各自出诊断，"这个会话为什么以这段文字开场"没有单一答案。

`shared/types/session-start-injection.ts` 的 `buildSessionStartInjectionPlan` 给出这个答案：一份 `SessionStartInjectionPlan/v1`。

| 字段 | 含义 |
|---|---|
| `stage` | 计划服务的会话阶段（来自只读 stage 投影） |
| `budgetChars` / `charsApplied` / `charsRemaining` | 单一字符预算与实际占用 |
| `items[]` | 每个来源的 `included`、`charsRequested`、`charsApplied`、`reason`、`detail` |
| `stageExcluded` | 该阶段根本不咨询的来源（显式记录，避免"看不见的省略"） |

优先级（先计费者先得，后者先被降级）：`continuity-pack` → `handoff-draft` → `startup-memory` → `fork-inheritance`。

阶段选择：

| stage | 咨询的来源 |
|---|---|
| fresh / compacted / restored | continuity pack + startup memory |
| forked | continuity pack + fork 继承 |
| handedOff | continuity pack + handoff 稿件 |
| resumed | continuity pack |
| continued | 无（会话已有历史） |
| unknown | 无（fail-closed） |

预算行为：`budget-drop`（完全丢弃，记请求量）、`budget-partial`（部分保留，detail 写明被截掉的字符数）。**不存在静默截断。**

接线与开关（A2b / TF-0642）：

`session_start` 是 turn injection 的正式通道，排在 `knowledge` 之后、`working_memory` 之前（priority 95，不按轮次衰减）。开关默认关闭：`runtime.contextBlock.sessionStartInjection.enabled`，可用 `VERSE_SESSION_START_INJECTION` 覆盖（env 的 off 优先于配置的 on）。

| 条件 | 行为 |
|---|---|
| 开关关闭（默认） | startup prelude 仍按原样拼进本轮 user body；编排器只记一条 `flag-off` 来源决策，prompt 字节不变 |
| 开关打开 | 同一段 owner 文本改由 `ContextCandidate/v1` 承载（channel `session_start`、target `system_prompt`），经去重、同一 turn ledger 计费、按计划 `charsApplied` 截断后进入 system prompt |
| kill switch（`runtime.contextEnhancement.killSwitch`） | 与其余增强通道一起切断，lineage 记 `kill-switch` |
| stage 为 `unknown` / `continued` | 不注入（fail-closed / 该阶段不咨询任何来源） |

边界（仍然成立）：

- **只有一份装配**：计划与 candidate 由 `openclaw_runtime/src/context-engine/session-start-injection.ts` 一处产出；`startup-context.ts`、`context-candidate.ts`、`turn-injection-budget.ts` 都不认识这个计划，`tests/unit/session-start-injection-shadow.test.ts` 以源码扫描守住。
- `LoopContextPack` 与 startup-context 是**投影来源**，不是第二权威。
- 计划本身不带正文（正文在 `SessionStartInjectionRequest.texts` 与 candidate 里）；它只描述意图与尺寸，且不新建来源——每个 `sourceId` 都对应已存在的 owner。
- 不新建写入面：计划是 lineage，不是 state。
- 不改变 compaction 时机与 turn injection 总量上限。
- CLI runner 路径未接线，其行为字节不变。

事实映射：`openclaw_runtime/src/context-engine/session-start-injection-facts.ts` 只把已有 owner 的输出转成事实，自身不做 I/O；"owner 说没有" 与 "没问过 owner" 分别记为 `empty` 与 `not-available`。

## 4.2 上下文丢弃归因（`DiscardAttribution/v1`）

TF-0138 的结论是：丢弃决策本身已经实现，缺的是**活过一次 attempt**。候选表存在内存 Map 里，
attempt 结束即删除；唯一形状正确的落盘载体按 `turnId` / `attemptIndex` / `modelCallIndex` 键控，
而会话 JSONL 里没有这三个字段，所以两源无法 join。

本叶只写归因行，不改变任何决策：

| `discardClass` | 生产触发点 | 行里写什么 |
|---|---|---|
| `budget-drop` | turn injection 账本的 drop / truncate | channel、reason、requested/applied 字符数 |
| `skipChannels` | candidate 的 skip / duplicate | channel、reason（`flag-off` / `kill-switch` / `empty` …） |
| `limitHistoryTurns` | embedded attempt 的历史截断 | 前后消息数、`limit` |
| `compaction` | compaction safeguard 的 chunk 丢弃 | chunk/消息/token 数、预算与 `firstKeptEntryId` 边界 |
| `archived` | 无生产实例（spike 实测为零） | 仅 builder 支持；不伪造生产者 |

规则：

- **只归因**：先有决策，再从决策已产的数写一行；不改预算、不改阈值、不改 prompt 字节。
- **轮次身份**：`turnId` + `attemptIndex` + `modelCallIndex`（有则写），否则行不可 join、没有价值。
- **零 payload**：只写计数、枚举 reason、id 与 candidate 自带的 digest；`reason`/`unitRef` 还会被截断到 160 字符并抹掉
  `sk-…`、`Bearer …`、`api_key=…` 一类凭据形状。
- **失败不致命**：写失败吞掉（诊断不得打断一轮），每轮上限 128 行，文件超过 16 MiB 停止追加。
- **开关**：测试运行器之外默认开启（避免测试写进真实状态目录）；`VERSE_CONTEXT_DISCARD_ATTRIBUTION=0` 关闭、`=1` 强制开启。落盘位置 `<stateDir>/context-discards.jsonl`。

非目标：不自动再注入被丢内容、不改 compaction 触发点、不复活 TF-0129。
## 4.3 checkpoint-first 新上下文（`sessions_new_context`，默认关闭）

普通 reset 会把当前窗口直接丢掉，既无摘要也无恢复点。本原语把顺序倒过来：**先归档、证明归档可读、再重置**。

1. 惰性读取当前会话 transcript（不用工具就不读）。
2. 写 `ContextArchive/v1`（sha256 + payload，文件权限 0600）。
3. 重新读文件，比对 archiveId / 长度 / digest，并用库内 payload 重算 digest。
4. 只有前三步全部通过，才把 reset 排到本轮结束之后。

任一步失败都返回 `refused` 与原因，reset 回调根本不会执行——最坏情况是"什么都没发生"。
工具返回的只有 archiveId / 字符数 / digest / 时间戳，绝不返回 transcript 正文。

开关：`runtime.contextBlock.checkpointedContextReset.enabled` 或 `VERSE_CHECKPOINTED_CONTEXT_RESET=1`，默认关闭。
关闭时**工具根本不注册**（不是执行时再拒绝），所以模型工具清单与 system prompt 字节不变。

非目标：不实现无摘要丢弃、不允许跨会话重置、不改自动 compaction 阈值。
## 4.4 缓存边界修剪的 shadow would-trim（默认关闭）

cache-TTL pruner 是**真改**：TTL 过期后它会重写旧的 tool result。此前没有"只看不改"的读数，
所以"是否安全、是否值得"只能靠打开开关去试。

本叶只加测量，不加改动：

- `buildWouldTrimReport` 对副本跑真实 pruner，产出 `WouldTrimReport/v1`：每项 `ownerRef`
  （`msg:<index>:<tool>:<digest>`）、index、toolName、before/after/saved 字符数、soft-trim/hard-clear，
  以及总量、估算 token 与投影摘要。**不含任何 message 正文。**
- GO/NO-GO：无修剪或 0 项 → NO-GO；保存比例 < 1% → NO-GO；否则 GO 并给出实测节省。
- 开关 `runtime.contextPruning.wouldTrimShadow`（默认 false）只决定是否记录报告。报告放在
  runtime 状态 `lastWouldTrim`，不发送、不落盘；pruner 的返回值与 cache-TTL 判定不变。
- 报告在 cache-age 早退**之前**生成，因此刚触发的轮次也能看到"会修剪什么"；但真正是否修剪仍由原逻辑决定。

非目标：不实现服务端 `cache_edits`、不改任何 compaction 阈值、不默认开启。
## 4.5 上下文折叠：ContextHandle 与有界展开（`context_expand`，默认关闭）

长材料不再只有"整段塞进 prompt"或"生成摘要"两条路。`context-folding-rlm` 支线把它们接成一条受控读面：

```text
owner 资源 -> ContextHandle/v1 -> bounded context_expand -> 父会话只持有 handle + 有界 excerpt
```

- **ContextHandle/v1**（`shared/types/context-folding.ts`）：`handleId`（由 owner、scope、resourceId、selector、checksum、revision 决定，`cfh_` 前缀，可重算）、`owner`、`scope`（workspaceId + sessionId，永不从 session 回退到 workspace）、`selector`（full / lines / chars）、`checksum`、`freshness`、`estimatedChars`、`allowedExpansion`、`revision`。handle 只是读引用，不授予任何工具、写入或跨 scope 权限。
- **`context_expand`**（`openclaw_runtime/src/agents/tools/context-agent-tools.ts` → `context-engine/context-folding/expand.ts`）：三种模式 `excerpt` / `search` / `aggregate`，字符与字节上限分别不超过 20000 / 65536；检查顺序固定为 scope → 模式允许 → range 包含 → freshness ttl → owner 解析 → checksum → 有界读取。已接入的 owner：`workspace-file`、`block-store`、`context-archive`；其余 owner 返回 `owner_unavailable`，不伪装。
- **显式诊断**：`workspace_mismatch`、`session_mismatch`、`stale_checksum`、`missing_resource`、`ambiguous_selector`（glob、目录或多个同 id block）、`expired`、`expansion_not_allowed`、`limit_exceeded`、`scope_violation`（路径穿越）。任何一项都返回 `ok:false` 加 diagnostics，没有静默回退。
- **搜索到展开的读面**：flag 开启时 `context_search` 的每条结果附带一个会话内 handle；模型随后用 `context_expand` 读有界 excerpt 或先 `aggregate` 只看体积。flag 关闭时 `context_search` 输出与基线逐字节相同。
- **`context_fold` 子任务回传**：`context_fold` 通过现有 `sessions_spawn` 启动单层 isolated child，只向 child 下发重新 scope 的 handles、显式工具清单、workspace scope 和预算。child 的完成结果必须是一个 `ContextFoldResult/v1`，含 summary、structuredOutput、evidenceRefs、unresolvedClaims、blockers、failedAttempts、child identity 与 usage；父会话只接收经校验和预算裁剪的投影，缺证据、身份不匹配、重复 delivery、超时/取消状态或 transcript 形状字段均显式拒绝。
- **Host API**：`sessions.contextFoldingStatus` 返回 flag 状态、来源（env / config / default）、限制与 `disable-only` 回退说明；`sessions.contextFoldProjection` 校验 `ContextFoldResult/v1` 并裁到父视图预算，拒绝任何携带 transcript 形状字段的结果。两者均为只读，不触碰 Gateway。

开关：`runtime.contextBlock.contextFolding.enabled`，或环境变量 `VERSE_CONTEXT_FOLDING`（显式 env 值双向覆盖配置，所以回退只需关闭开关）。默认关闭；关闭时不注册任何新工具，prompt、工具清单、compaction 与 subagent 行为与基线一致（`tests/unit/context-folding-result.test.ts` 以 clean-HEAD 基线做字节级比对）。

非目标：不引入任意 Python REPL / pip / shell，不默认开启递归深度大于 1 的子代理，handle、摘要与 FoldedResult 都不是任务验收或 Memory/Knowledge/Task Ledger 的写入权威。

## 5. Context health

`ContextHealthMonitor v1` 是确定性、无 LLM 的四维评分：

| 维度 | 权重 | 说明 |
|---|---:|---|
| injection pressure | 20% | 预算截断/丢弃是否过多 |
| structural fidelity | 30% | compaction 摘要是否保留必要结构 |
| goal alignment | 30% | SessionGoal objective 的语言覆盖 |
| information novelty | 20% | 与近期注入文本的 8-gram Jaccard novelty |

规则：

- 分数 0–100；
- 低于阈值会附 reason；
- `noDataDimensions` 明确哪些维度没有数据；
- “没有数据”不能用 100 分伪装成“完美”；
- 评分可投影到 observability scorecard，但不自动改变模型行为；
- v1 不调用 LLM，也不新增持久行为。

告警阈值：

- injectionPressure、structuralFidelity、goalAlignment `< 70`；
- informationNovelty `< 50`。

## 6. 长期连续性与长会话 context pack

显式 coordinator session 在发送前排一个 `ContinuityContextPack/v1`，来源包括：

- Task Ledger Working Context；
- CompressionArtifact metadata；
- current model-visible accepted Memory refs；
- typed Knowledge refs；
- binding revision / session generation；
- active Task Ledger node。

只有 accepted、未过期、未被撤销/替代、scope 匹配、fresh 的 refs 才可能进入 pack。Pending/candidate/derived cache/unverified model claims 被排除。

pack 是现有 owner 的 projection，不创建：

- 第二 task list；
- 第二 memory store；
- 第二 injection authority。

原始历史保存在 owner refs 后，按需展开，而不是把全部长会话塞入每次 prompt。

## 7. Memory 的单一产品概念

用户入口：`/memory`。

`shared/memory/control-plane.ts` 是机器可读 `MemoryControlPlaneManifest/v1`。产品界面把多个内部域投影成一个 review surface，但它们仍各有存储和写入路径：

| 数据域 | Owner | 检索/注入 | 删除/失效 |
|---|---|---|---|
| Role memory card | role-memory governance | accepted-only | tombstone/review |
| Runtime fact | Runtime Memory store | accepted-only | TTL/eviction/invalidation |
| Runtime timeline/episode | Runtime Memory store | accepted-only | session/run lifecycle / invalidation |
| Candidate | candidate queue | never / not injectable | reject/tombstone/stale |
| Embedding index | embedding provider | derived internal | source delete/model change rebuild |
| Native file query | native retrieval | transient internal | request-bounded |
| Dreaming cache | derived cache | internal derived | repair/reset/input change |

### 7.1 Accepted

Accepted 视图显示：

- Role cards；
- accepted Runtime facts；
- scope；
- source；
- timestamps；
- sensitivity；
- evidence count；
- 当前是否 model-visible。

### 7.2 Candidates

Candidates 包括：

- persisted Role proposals；
- Runtime fact candidates。

每个 candidate 都必须是：

- `retrievable=false`
- `injectable=false`
- `modelVisible=false`

Candidate 持久化不等于接受。

### 7.3 操作

- **Approve**：交给 Role Memory review 或 `memory.proposeFacts.confirm`，不直接写 card/fact。
- **Delete**：交给对应 owner；Role card tombstone，Runtime fact invalidated with `retracted`。
- **Export**：从同一 surface projection 生成 owner-neutral JSON，写到 Electron `userData/exports/memory`，脱敏 secret/secret-adjacent 内容，并返回精确字节的 SHA-256。
- **Remember this**：调用既有 gatekeeper/policy/evidence/conflict path；可以被接受，也可以成为 persisted candidate；UI 不绕过审核。

### 7.4 关闭语义

- 关闭 Role Memory 会关闭 Role 读写 gate 和 Role prompt retrieval，但不删除已有 card。
- Runtime capture/persist/provider/injection pilot 是独立 flags。
- 关闭 `/memory` 的 Role/Runtime gate 不代表关闭所有 native OpenClaw memory source。
- Runtime Memory 默认 injection pilot 为 false；candidate 列表不是模型可见列表。

## 8. Memory policy 与证据

Memory proposal 的治理包括：

- scope（global/workspace/project/session/run）；
- sensitivity（public/workspace/secret-adjacent/secret）；
- evidence refs；
- confidence；
- conflict detection；
- duplicate detection；
- merge/reject/supersede/needs-review；
- TTL；
- owner-specific invalidation。

Memory policy 会拒绝或要求 review 的典型场景：

- 角色写 workspace/user scope；
- 角色写 project scope；
- trace/session summary 覆盖已有记忆；
- system 写 global；
- 无 evidence 的高重要内容；
- secret/secret-adjacent 内容不当暴露。

## 9. Task Ledger Working Context

Task-scoped working context 是任务运行的工作集，不是长期 Memory。

八个字段：

- Objective
- Constraints
- ConfirmedFacts
- Decisions
- OpenRisks
- ActiveFiles
- Evidence
- NextAction

每次变更是 versioned proposal：

- proposalId；
- field；
- value；
- version；
- evidence refs；
- issuedAt/expiresAt；
- sensitivity；
- trust；
- actor；
- policy digest。

只有 accepted proposal 进入当前 projection。Evidence 只存 refs，不允许 raw payload 常驻。接受后的字段可以生成 `MemPromotionCandidate/v1`，但是否晋升长期 Memory 仍走 Memory owner，而不是 Task Ledger 直接写入。

## 10. 产品默认与退役状态

来自 `docs/dev/default-config-matrix.md` 的当前锁定事实：

| 能力 | 默认 |
|---|---|
| Workspace Context | on，可由单一 Settings toggle 关闭 |
| working-memory / tool-registry 内部 flags | on |
| DCS Fact tools | auto（prerequisites 健康），env override off |
| Context enhancement kill switch | off |
| Runtime Memory injection pilot | false |
| Runtime Memory shadow/provider/persist | false |
| SEKB master | false |
| SEKB auto writeback | off |
| VToken assembly/bridge | retired / always off |
| Browser private network | deny |

这些默认值由测试锁定，不能通过改 README 翻转。

## 11. 可观测与诊断

任务报告的“上下文决策”按原模型调用展示来源取舍、工作视图版本、字符预算和实际用量。请求、投影与传输摘要可展开回查；缺少传输观察时显示未知，旧任务修订显示为历史。元数据保存在原 Task 事件表，调用开始即保留投影，返回后补充传输观察。重复读取不新增调用或费用，原正文由各来源 owner 保留。

开发验证入口 `node scripts/verify-autonomy-context-long-run.mjs --cycles 12 --output-dir <D盘新目录>` 冻结源码及轮次，串行记录任务修订、暂停交接、材料撤销、后端策略切换和独立进程中断恢复。原 SQLite、未结算操作与 dirty 产物留在输出目录，`long-run-report.json` 记录生命周期控制结果。C13 的真实收益与指定模型最终验收另行判定。

跨会话材料在每次发送前从原 owner 回读。可用材料保留主张状态、适用条件、证据与冲突/替代关系；失效正文被移除，状态及来源引用供后续回查。关系超过当前请求预算时显示省略数量。同一工具结果 ID 对应不同引用时拒绝使用，重复投递保持去重。

Context 相关诊断：

- candidate source/id/channel/target；
- dedup key；
- selected/omitted；
- requested/applied chars；
- budget reason；
- kill switch hits；
- source query count；
- ContextOrchestrator chars added；
- RequestEnvelope/lineage/receipt；
- ContextHealth scorecard；
- injection receipts（Memory）；
- problem aggregation。

看到“context candidate 被产生”不代表它被注入；看到“已注入”也不代表 provider 实际使用或据此产出正确结果。

## 12. 当前缺口

- Workspace Context 的默认开启只覆盖声明过的受控路径，不是所有插件/backend。
- DCS Fact tools 依赖 workspace、FactService 与 permission 健康。
- Runtime Memory 注入仍是 diagnostics/opt-in 边界。
- SEKB 自动写回未开放。
- VToken 退役后不能通过旧环境变量恢复。
- Long-session 连续压缩/剪枝/摘要树策略未默认启用；需要新的 live-provider fidelity/safety/cost/latency 证据。
- Context health 是启发式确定性评分，不是语义真值。
- 不同 backend 的 context budget/compaction 消费能力不同；configured 与 effective 必须分开读。

## 13. 源码索引

- `openclaw_runtime/src/context-engine/`
- `openclaw_runtime/src/agents/embedded-agent-runner/extensions.ts`
- `openclaw_runtime/src/agents/embedded-agent-runner/run/attempt.ts`
- `openclaw_runtime/src/runtime-core/memory-*.ts`
- `openclaw_runtime/src/memory/`
- `electron/services/memory-api.ts`
- `shared/memory/control-plane.ts`
- `shared/task-ledger-working-context.ts`
- `shared/types/context-item.ts`
- `shared/types/context-runtime-kit.ts`
- `shared/types/memory.ts`
- `src/pages/Memory/index.tsx`
- `docs/dev/context-orchestrator.md`
- `docs/dev/memory-control-plane.md`
- `docs/dev/default-config-matrix.md`
- `docs/dev/vtoken-retirement-decision.md`

延伸阅读：[Context Runtime Kit](../context-runtime-kit/README.md)、[产品语义](../clawx-product-semantics.md)、[上下文权威边界 ADR](../dev/adr/2026-08-16-context-authority-boundaries.md)。

## 14. Inline/Spill 真实任务收益评测（agent 驱动外循环）

机制证据（引用可见、回读可达、窗口内有界保留）不等于任务收益。为回答“真实收益是否存在”，
`scripts/context-inline-spill-benefit-loop-eval.mts` 建立一个可复算的评测：

- **模型自主决策**：harness 只执行模型返回的 function call，是否回读、何时回读、分页多少由模型决定；
  脚本不替模型发起 recall。
- **真实组件**：`truncateOversizedToolResultsInMessages`、`pruneContextMessages`、
  `createContextArchiveRecallTool`、`ArchiveHandle` 校验与 archive 存储全部是生产实现。
- **四臂对照**：`baseline-no-reference`、`reference-visible`、`recall-stable`、
  `retention-off`（负对照）使用同一语料、oracle 与评分器。第二轮原始请求确认：两压力臂的
  archive URI/session 不同，且原始工具历史独立附加，当前不能视为严格的单变量对照。
- **冻结口径**：指标定义、B1–B7 判据、失败分类与判定输出以
  [inline-spill-benefit-quantification](../../harness/specs/rules/inline-spill-benefit-quantification.md) 为准，
  运行前不得改阈值。

第二轮 live 覆盖 96 次运行（4 臂 × 8 任务 × 3 次）：`decision.status=mechanism-only`。
recall-stable 证据任务 11/18，通过 B1/B2/B5；B3/B4/B6 未通过，token 相对
reference-visible 增长 38.62%。原始请求、逐次记录、复算与实验限制见
[收益评测交付记录](../../harness/specs/fixtures/context-inline-spill-benefit/DELIVERY.md)。

第三轮按[输入修复任务](../../harness/specs/tasks/inline-spill-real-benefit-eval-round3.md)推进：协议工具输出只来自当轮生产投影，正文不重复列出回读结果；两压力臂使用同一 archive/session 身份，主上下文按实际发送的 input JSON 计量。第三轮结果单独封存，不重写第二轮数据；B1–B7 与语料、压力和输出预算保持冻结，任务收益仍以新实测判定。

第三轮实测已完成：96次运行/360次provider调用，24对初始请求相同，原始历史回退和oracle泄漏均为0。`decision.status=mechanism-only`；recall-stable证据0/18，token相对reference-visible增长59.61%。原评分器B3=true仅来自一个控制任务差异，不表示证据还原收益。53次响应因900输出token预算返回incomplete，下一步需处理评测页预算与模型工具说明的适配，详见[第三轮交付记录](../../harness/specs/fixtures/context-inline-spill-benefit-round3/DELIVERY.md)。

2026-11-08 从封存请求、响应与归档重新复算，两轮 84 份证据清单和 1605 个归档均通过。收益判定为 NO-GO，TF-0749 保持 in_progress/80：B2/B4/B5/B6 未通过，第三轮证据任务的保留正向配对为 0。本轮新增 provider 调用为 0；完整复算与页适配实验设计见[收益证据复核](../../harness/specs/fixtures/context-inline-spill-benefit-closeout-20261108/REPORT.md)。
2026-11-13 第五轮低推理对照已执行：96 次运行、438 次 provider 调用，436 次 completed、0 次 incomplete。stable 证据 0/18、控制 6/6，B1/B5 通过，B2/B3/B4/B6 失败；token 相对 reference-visible 增长 94.88%，判定 mechanism-only/NO_GO。原始记录保留 dirty 候选身份限制和 2 次 transport error，详见[第五轮真实收益证据](../../harness/specs/fixtures/context-inline-spill-benefit-round5/REPORT.md)。TF-0749 的收益目标未因此完成。

第六轮按[clean 候选复核任务](../../harness/specs/tasks/inline-spill-real-benefit-eval-round6.md)
执行。冻结设计先于候选单独提交，保持 900 输出 token、低推理、8 轮、5500 字符页
和原 B1–B7 阈值。`--freeze` 在 provider 请求前拒绝 dirty、预算变更和源码漂移，
结束后再次绑定 commit/tree 与源码；逐调用记录、归档和 SHA256 可由
`scripts/context-inline-spill-benefit-round6-verify.mjs <run-directory> <output.json> --seal`
复验。B2/B3 使用证据任务配对，控制配对与原目标归档选择单独报告。
`incomplete` 的 token 全部记录并判该次运行失败，8 轮耗尽记 `loop_budget_exceeded`。
冻结设计与第五轮原始字节封存包位于
`harness/specs/fixtures/context-inline-spill-benefit-round6/`。

第六轮 clean 候选 `eb93671ab` 已完成 96 次运行、399 次调用：394 completed、5 transport error、0 incomplete。
stable 证据 3/18、控制 6/6，证据保留正向配对 3、反向 0；B3/B4/B5/B7 通过，B1/B2/B6 失败，
判定 no-benefit/NO_GO。成功回读率 17/18（94.44%）低于 95%，任务收益 McNemar p=0.25，
总 token 相对 reference-visible 增长 87.78%。verifier 接受 clean 候选并核验 555 个归档；
详见[第六轮收益复核](../../harness/specs/fixtures/context-inline-spill-benefit-round6/REPORT.md)。

第七轮按[原归档锚定与工具压力修复](../../harness/specs/tasks/inline-spill-real-benefit-eval-round7.md)
推进。评测显式选择 `--strategy anchored --pressure-source tool --provider-timeout-ms 240000`：
初始可见 exec 归档的 URI/checksum 用于连续翻页，健康检查日志保留原字节并作为工具观测
进入生产投影，user/assistant 回合节奏保留。模型、四臂、语料、页尺寸、输出预算与
B1–B7 阈值保持原值。deterministic 来源对照先验证机制，真实收益由独立冻结后的
clean 候选实测及 `context-inline-spill-benefit-round7-verify.mjs` 复核。

第七轮 clean 候选 `89dff8ebd` 完成96次运行、416次调用，全部completed。
stable证据1/18、控制6/6；B1/B3/B5/B6/B7通过，B2/B4失败，判定mechanism-only/NO_GO。
token相对reference减少22.56%，但原归档选择仍有39次原目标、49次其他归档，原工具content命中1次。
本轮结果与原始失败单独封存，见[第七轮收益复核](../../harness/specs/fixtures/context-inline-spill-benefit-round7/REPORT.md)。

第八轮按[可见归档导航任务](../../harness/specs/tasks/inline-spill-real-benefit-eval-round8.md)推进。
`--strategy navigated`从当前请求的可见引用或首个recall参数确定原归档，按可见页长度或
被淘汰页的请求参数给出下一页建议。完整private_evidence字段只给出可见调用位置，
模型读取当前工具内容并自行输出最终value。导航没有oracle或原始工具历史参数；四臂
同用提示，原页/输出预算、模型、压力字节和B1–B7阈值保持原值。

第八轮clean候选f8d41ddb2完成96次/349次调用，全部completed，stable证据14/18、reference16/18、控制6/6。
B2/B3/B5/B7通过，B1/B4/B6失败；成功回读17/18，token增幅25.027526%超过25%，判定NO_GO。
模型曾把URI文件名16位摘要扩写成64位checksum并沿用错误目标。原始失败保留于[第八轮报告](../../harness/specs/fixtures/context-inline-spill-benefit-round8/REPORT.md)。

第九轮按[可见书签恢复任务](../../harness/specs/tasks/inline-spill-real-benefit-eval-round9.md)推进。
最初可见exec引用的URI/checksum作为最多512字符的书签放入既有agent问题，当前投影
持续提供这份元数据，使模型可从错误首次URI恢复。书签不包含payload或字段值，
执行器继续使用模型返回的原始参数；生产默认和全部收益阈值保持原值。

第九轮 clean 候选 `27c1a91dd228369ca1427d2b30f39dd6222cee37` 完成96次真实运行、324份completed响应。稳定证据17/18、reference13/18、baseline与retention-off0/18，控制6/6；保留正向17、反向0，总token相对reference下降5.694417567%。B1–B7全部通过，同候选clean检出的未改动verifier接受归集证据。

TF-0749已按严格收益条件收口为done/100，七个子节点验收回读完成。原汇总退出码未观测，
冻结源码恢复没有新增provider调用或修改模型输出；原第五至第八轮失败与dirty拒绝均保留。
本轮产物标记`driven_by: agent`、`actor: codex-g7-inline-spill-tf0749-01a1d34c`、
`realHumanEvidence: false`；完整证据见[第九轮收益报告](../../harness/specs/fixtures/context-inline-spill-benefit-round9/REPORT.md)。


[第四轮评测](../../harness/specs/tasks/inline-spill-real-benefit-eval-round4.md)要求每次回读显式提供 1–5500 的 `max_chars`，缺失或超界参数返回 `invalid_arguments`。工具说明引导模型用 `offset + content.length` 翻页，取得精确值后输出最终 JSON。页尺寸与 6000 字符生产投影预算共同校验，收益按原 96 次样本与 900 输出 token 预算实测。

第四轮 96 次实测、367 次模型调用已完成：最大序列化页 5944 字符，超页为 0；stable 证据正确率 0/18、控制有效 null 为 3/6，56 次响应耗尽 900 输出 token。B1–B6 均未通过，判定为 NO-GO，token 相对 reference-visible 增长 51.56%。[第四轮报告](../../harness/specs/fixtures/context-inline-spill-benefit-round4/REPORT.md)提供完整配对、原始请求/响应与复算命令。

复算：

```powershell
$env:TEMP='D:\tmp'; $env:TMP='D:\tmp'
openclaw_runtime/node_modules/.bin/tsx scripts/context-inline-spill-benefit-loop-eval.mts --mode deterministic --out D:/tmp/context-inline-spill-benefit
$env:CONTEXT_INLINE_SPILL_API_KEY='<owner provided>'
$env:CONTEXT_INLINE_SPILL_BASE_URL='http://127.0.0.1:3065/v1'
$env:CONTEXT_INLINE_SPILL_MODEL='space-bunny'
openclaw_runtime/node_modules/.bin/tsx scripts/context-inline-spill-benefit-loop-eval.mts --mode live --out D:/tmp/context-inline-spill-benefit
```

边界：

- 这是 agent 驱动的评测器外循环，不是 Electron/Gateway 的完整产品回合；Gateway 审批、system prompt、
  bootstrap 与多 agent 编排不在覆盖内。
- deterministic 模式使用脚本策略，只能证明 harness 自身正确，不能当作模型自主性的证据。
- 费用只有 provider 返回计费单位时才记录，否则 `not-run`；token 用量逐次记录。
- 结论只覆盖该语料与该模型，不外推为产品质量、GA 或发布批准。
