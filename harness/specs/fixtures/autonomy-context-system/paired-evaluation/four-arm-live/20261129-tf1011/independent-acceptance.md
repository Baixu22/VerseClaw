# TF-1011 最终独立验收

结论：**PASS**。同候选证据满足 TF-1011 的有界真实四臂执行、原 owner 来源保留、成本读回与离线回放开发验收条款。验收日期：2026-11-29。

- 指定模型：`ccs-ai/gpt-6.1-sol`；已核 review-r7 实际 Codex 引擎路由及 CLEAN 原件。
- 源码提交：`f23a9c77e81bf8e411615a0050601963573045fc`。
- 源码 tree：`700297c4942fb1bf9d33469d7f83f3bb6541a3fc`。
- 直接父提交：`ac6c90257e61c52ce8a02ee482b9b514571d6ddc`。
- 阶段映射与 `versions-final-r2.json` 一致；所有最终阶段绑定以上同一 clean 源码候选。

## 身份与封存

签署前逐字节复算原封存的全部 1,055 个文件：verification-manifest 列出 1,054 个文件，清单自身为第 1,055 个。所有列项 SHA256 匹配，无未列入清单的原封存文件或符号链接。新增的两个独立验收文件单独形成验收签署，不改写原封存清单。

通过直接读取并解压 Git loose/pack 对象，验证提交、tree 和基线父子关系，重算 Git 对象身份及源码 blob SHA256。source-bindings 的 15 个变更文件、live candidate 的 32 个执行/验证来源文件全部匹配候选 Git blob，合计 41 个去重路径；签署前工作树对应字节再次匹配。

六阶段中央 job 的 argv/cwd/bindings 重新序列化计算 commandDigest，逐一匹配 receipt。绑定的 22 项文件、原中央 receipt 字节哈希、stdout/stderr 哈希均核对通过；所有最终 job 为 completed/exit0、sourceUnchanged=true、treeExited=true、currentUsage.processCount=0、liveProcesses=[]。已核封存 runner 与 job 绑定一致，并核对保留的 ESLint/TypeScript 配置。

## 最终六阶段

| 阶段 | 版本 | 原件读取结果 |
| --- | --- | --- |
| unit | unit-final-r1 | unit/unit.json 的 114 项与 unit/runtime-unit.json 的 5 项全部通过，失败/待执行均为 0，共 119 项。 |
| types | types-final-r1 | types/result.json 与原 types 日志对应，exit0。 |
| Runtime build | build-final-r1 | 完整 Runtime 构建原日志保留 17/17 串行配置及 postbuild，exit0；外层耗时 35.539 秒。 |
| checks | checks-final-r1 | Lint 8 文件、0 error/0 warning；Harness validate/dry-run 与 comms replay/compare 均通过。 |
| scripted | scripted-final-r1 | main 四臂、relevance 两臂通过；各自 capture integrity 和离线 verify/export 原件匹配；五项篡改均按预期拒绝。 |
| live | live-final-r2 | 四臂全部通过，12 条完整真实请求；owner/Context/wire/usage/操作/独立文件结果相符；离线 verify/export 与五项篡改通过。 |

准备区间与执行区间的六种负向计时回归、并发 masking 重开、显式 archiveRoot 创建/验证/discard、三种 history receipt 重开及变异拒绝均在详细单测断言中为 passed。保留原 Runtime 两文件的 5 项结果。

## 四臂执行与原 owner

四臂共享同一 invoice-checkpoint、initial-import 原任务输入、space-bunny 模型、embedded-agent-session 后端、工具及预算。原始输入始终送达真实 wire。每臂 calls 上限 4、总上限 16、单次输出上限 1024、automaticRetries=0，实际各臂均调用 3 次。显式 main 注册四臂；relevance 继续执行原 random-matched/conditional 两臂，无参数默认的 relevance 分支保持。

前三臂目录原文及顺序一致；conditioned 采用允许的条件目录，工具与其他共同设置匹配。四臂保留相同 observation 原字节与规范化 source/pair 身份；working-projection 和 conditioned 的规范化历史原文完全相同，同时保留各自不同的 Task/Session 身份。

逐臂读取 history-input.json、history-source.json、prepared.json、raw.json、task-cost-readback.json：输入字节、Session 原工具调用/结果对、source revision/pin、inspect receipt 与完整 owner 事件前缀一致。每臂准备阶段具有一个真实记录的 inspect_ledger 操作；其 agent 驱动标记和零 provider usage 保留。

current 使用确定性 fold；simple-masking 的原 archiveBytes/handle/payload 对应原观察；working/conditioned 保留 BlockStore/ContextUpdate/WorkingView 的 accepted receipt、绑定与投影消息。显式 archiveRoot 沿创建、prepare、verify 和 masking 使用，默认根路径仍由原缺省解析分支处理。

所有准备/执行操作保留在原 trace，credential/revision 与所属 run 一致，操作终结时间位于其自身区间，准备结束早于执行开始；未通过删除准备操作补齐计时。四臂准备时长分别为 70/33/68/47 ms，wallClock 原件均包含准备区间。

## 请求、用量和独立产物

独立解析 12 条 SSE 的完整结束帧、模型、usage 和工具调用碎片，并与原 Task model_call_started/model_usage 事件、ContextFinalSnapshot、requestContexts、逐条 wire 文件、cost binding 及 provider spend 核对。输入 token 已扣除下表单列的 cacheRead，合计不重复计费。

| 臂 | 请求 | input | output | cacheRead | total tokens | 独立写入结果 |
| --- | ---: | ---: | ---: | ---: | ---: | --- |
| current | 3 | 2830 | 241 | 1408 | 4479 | B、A；1500 minor units |
| simple-masking | 3 | 3466 | 300 | 1873 | 5639 | B、A；1500 minor units |
| working-projection | 3 | 3575 | 372 | 1922 | 5869 | B、A；1500 minor units |
| conditioned | 3 | 3587 | 162 | 1982 | 5731 | B、A；1500 minor units |
| 合计 | 12 | 13458 | 1075 | 7185 | 21718 | 四臂均匹配冻结 oracle |

逐一重算 request body、Context system/messages/providerRequest、工具参数 actionDigest、操作 owner receipt 及 artifact 文件 SHA256。实际 provider 工具动作与执行操作一一对应；每臂先 inspect 再 write，独立文件中 invoiceIds=[B,A]、totalMinorUnits=1500。初始 artifact 为空，无预写修复；四臂冻结经验库相同且无 writeback。单价、priceVersion 与货币费用继续为 null/unknown。

scripted/live 各读取五组真实变异 clone、重新生成的 integrity、日志与 results，共十组：omitted-arm、history-mode、history-text、history-source、history-owner 均 exit1，并分别出现对应的 LIVE_EXECUTION_COVERAGE、LIVE_HISTORY_MODE_DRIFT、LIVE_HISTORY_PROJECTION_DRIFT、LIVE_HISTORY_OBSERVATION_BYTES、LIVE_HISTORY_ORIGINAL_OWNER_DRIFT。三组 main/relevance/live 导出清单、来源 integrity 和 exporter 源码哈希匹配。

## 指定模型与历史失败

autoreview.json 与 review-history/review-r7.json 相同，findings=[]、overall_correctness=patch is correct。review-r7 job、中央 frozen-job、receipt 与 engine-route 的 commandDigest 相同。实测 codex.exe 命令行含 --model ccs-ai/gpt-6.1-sol 和 -s read-only；PID 36284、父 PID 19908 与 receipt 进程成员对应，creationFileTime100ns 原字符串为 `134404363780319900`，与该 PID 的创建时间匹配。review-r7 为 completed/exit0、treeExited/sourceUnchanged，清理进程数 0。

历史 r1 的原 P1 准备操作计时发现及 Windows 路径校验失败、r2 的原 P2 全局 archive-root 竞态，均保留 frozen-job/receipt/stdout/stderr 与可用 JSON/TXT；最终修复源码绑定及相关回归已核。r3/r4 保留未启动失败 receipt，r5/r6 保留取消的中央 frozen-job，未把这些状态写成审查通过。开发 types 的 scope/ContextItemId 首次失败日志亦保留。

首次 live-final-r1 与当前源码候选相同，保留 first-failures 与 queue-history 两处原件。其四臂各发生一次 fetch failed，status=null、响应为空，Task usage=null、terminal=error；阶段为 failed/exit1、sourceUnchanged/treeExited，清理进程数 0。原件可证明传输失败及未知用量，未提供更细的 ECONNREFUSED 原因。后续 live-final-r2 使用新 job/run/plan 身份，未覆盖 r1。两次运行共保留 16 次尝试：r1 的 4 次失败与 r2 的 12 次完成；21,718 tokens 是 r2 的实测值，含 r1 的历史总用量继续为 unknown。

## 统计合同与签署

live plan 的 minimumPairs=26173，三个主比较各只有一个独立任务配对；analysis、report、export 均保留 EVIDENCE_INSUFFICIENT，费用及收益比率未知。本次 PASS 对应 TF-1011 有界四臂执行/回放开发合同；父 TF-0970/C13 继续按原完整任务集、backend、价格及每层 26,173 独立配对合同判断。

本次验收通过直接文件读取、哈希/JSON/SSE 计算及 Git 对象解析完成；未启动 shell 命令、测试、构建、模型 endpoint 请求、合并或 Task Forest 修改。最终仅新增 independent-acceptance.json 和本文件。签署前再次核对原 1,054 项清单文件、41 项源码字节及 HEAD 未变；没有待补的本叶验收证据。

independent-acceptance.json 的 candidate 仅含 commit/tree；node 为 TF-1011；evidenceHashes 精确绑定 verification-manifest.json、verification.json、source-bindings.json、resource-jobs.json、resource-receipts.json 五个文件名及其 SHA256。集成入口可据此复核后处理本地主线。
