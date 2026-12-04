# 可持续开发手册（COMPASS + Harness）

## 当前状态与成果接续入口

本地统一台账入口为 `docs/dev/handoffs/CURRENT-STATE.md`。台账由 Task Forest、Git 工作树、队列回执和独立验收记录派生，记录观察时间；接续前重新读取这些来源。任务图和会话记录按源码保留规则存放本地。

| 信息 | 权威来源 | 台账记录 |
|---|---|---|
| 节点目标、依赖、状态、认领 | Task Forest CLI | 节点、执行线、owner、下一动作 |
| 实际源码与未提交内容 | Git 分支、工作树、索引 | 绝对路径、HEAD、写集摘要、恢复提交 |
| 检查的执行结果 | 资源队列及磁盘回执 | 候选、退出码、回执路径、未结算门禁 |
| 独立验收 | 对应节点的验收报告 | actor/provider/model、精确候选、结论 |
| 合入与同步 | 实际 main 和远端引用 | 来源提交、main 前后 SHA、远端 SHA |

接续时先核对已有候选及其门禁，再按节点合同完成剩余验收与合入。一次推进一个就绪节点，复用台账指定的开发树；需要新的隔离检出时登记用途和候选身份。合入后回读 main 和远端，更新台账及 Task Forest。代码已提交、检查已通过、已合入和已推送分别记录。

整理历史工作时，将完成且通过所需验收的变更提交到所属分支并合入 main。尚需验收的写集先固定恢复提交，记录与当前候选的关系；本地恢复引用使用 `refs/preservation/<日期>/<来源>/`，不加入业务分支列表。保留原索引、合并现场、原始失败及冻结证据，按台账逐项接续。公开远端仅同步核对后的源码与持久文档。


> **候选 Runtime 收敛主线（2026-08-02）**：涉及 Run/Workflow/Context/Memory/Tool/Effect/Telemetry 的后续开发，先读 `docs/dev/unified-agent-system/runtime-convergence/README.md`。Task Forest proposal 应用前，本控制包和旧 runtime-family 路线都不授权新实现；应用后挂在 `TF-0010` 下，一次只推进一个 ready 节点。`TF-0021` UI 迁移是独立主线，不得并行混入 Runtime 收敛。

> 状态：Active
> 生效日期：2026-07-19
> 适用范围：ClawX / Verse Claw 成熟度推进、DCS/MEM/Context/SEKB/Browser 相关开发
> 本地权威任务图：.agent-workbench/task-forest/；精简 JSON 导出位于 exports/，不再随源码提交。
> 源码与私有归档边界：`docs/dev/repository-artifact-retention.md`。新检出不要求具备旧任务图或交接；续接历史时从私有归档恢复，当前规范与最终证据仍跟踪。
> 配套 skills: task-forest / session-handoff-prompt / task-clarifier / user-profile-keeper

---

## 1. 为什么需要这份文档

过去多轮补缺口仍被审计否决，根因不是组件空壳，而是：

1. **横向加宽组件**，审计却量 **纵向系统联通 + 生产证据层级**
2. 进度只活在对话里，**换会话就丢上下文**
3. 没有单一当前该做什么的权威任务图，容易平行开面

本手册规定：**以后所有相关开发任务都必须以本文 + task-forest 为入口**，不允许再开无父节点的平行大工程。

---

## 2. 当前战略定位（冻结）

**可以：**

- Coding 基础工具：受控生产
- BlockStore / working-memory：指定 workspace canary
- VToken：灰度 / opt-in + kill switch
- SEKB：shadow capture + 人工确认
- Browser：内部可信用户、域名 allowlist、私网默认关闭
- Runtime Memory：受控 corpus / diagnostics-only

**不可以（当前 NO-GO）：**

- DCS/MEM 全量 default-on
- SEKB 自动经验写回
- Runtime Memory prompt injection 全量启用
- Browser 无人监督 / 私网默认开放
- 多 agent 高并发 workspace 自动修改
- 把 Agent Dev / maturity 绿灯外推为联合系统 GA

官方 residual: accept-with-residuals; readyForDefaultFlagGraduation=false; liveReady=false.
再写 honesty residual pack 不会把 NO-GO 变成 GA。

---

## 3. 历史 P0 主线（2026-07-19 快照）

本节只解释既有 `TF-0001..TF-0006` 的来源，不再授权 Runtime 收敛实施。Runtime 工作以 `runtime-convergence/STATUS.md` 和已应用的 Task Forest proposal 为准；提案未应用时不得启动任何 RC。

| ID | 节点 | 优先级 | 目标 |
|---|---|---:|---|
| TF-0001 | 全局目标：受控可运营（非全量 GA） | P1 | 可运营闭环 |
| TF-0002 | P0-1 统一 Context Orchestrator | P1 | 拆除最大组件孤岛 |
| TF-0003 | P0-2 默认策略对齐与熔断 | P1 | 默认策略不再自相矛盾 |
| TF-0004 | P0-3 SEKB 半自动黄金闭环 E2E | P2 | 一条可验收闭环 |
| TF-0005 | P0-4 Browser 安全与任务恢复 | P2 | 内部灰度门槛 |
| TF-0006 | M2/M3 证据升级 | P3 blocked | 真实 corpus / live A/B |

### 推荐执行顺序

```text
Sprint 1: TF-0003 + TF-0002
Sprint 2: TF-0004 + TF-0005
Sprint 3+: TF-0006
```

任何新想法必须先回答：1) 服务哪个 TF？ 2) 不挂父节点就不做； 3) 是否误当系统 GA？

---

## 4. 会话工作流

### 4.1 新会话开始（必做）

```text
1. docs/dev/Sustained-Development-Playbook.md
2. task-forest work / todo 与本地 CURRENT-STATE.md（重新核对当前来源）
3. docs/dev/handoffs/LATEST.md（本地存在时）
4. read the active program STATUS; advance only its one ready node
5. 新检出先读当前 task spec；续接历史再恢复私有归档，不把缺图当作完成或失败。
```

### 4.2 高歧义时：task-clarifier
### 4.3 执行中：harness context / E2E / i18n / AGENTS.md
### 4.4 会话结束（必做）

1. 本地 task-forest proposal -> evidence gate -> apply -> validate -> export
2. session-handoff-prompt -> 本地 docs/dev/handoffs/LATEST.md
3. optional run-history-skill-builder
4. code + harness + durable docs + curated final evidence same PR；任务图、快照和交接不入 Git

---

## 5. 权威文件地图

| 类型 | 路径 |
|---|---|
| playbook | docs/dev/Sustained-Development-Playbook.md |
| handoff | docs/dev/handoffs/LATEST.md |
| task forest | .agent-workbench/task-forest/ |
| 统一台账 | docs/dev/handoffs/CURRENT-STATE.md |
| JSON 导出 | .agent-workbench/task-forest/exports/task-forest.graph.json 与 task-forest.todos.json |
| harness | harness/specs/** |
| agent entry | AGENTS.md |
| audit evidence | artifacts/**/report.json |

禁止平行第二任务真源。可复用约束 promote 到 harness/specs/**。

---

## 6. COMPASS Skills

Source: https://github.com/dongshuyan/compass-skills
Install: %USERPROFILE%\.codex\skills\

| Skill | Use |
|---|---|
| task-forest | task DAG / progress / JSON exports |
| session-handoff-prompt | session handoff |
| task-clarifier | requirement alignment |
| user-profile-keeper | local profile (no secrets) |
| run-history-skill-builder | pack workflows into skills |
| run-history-skill-upgrader | upgrade skills with approval |
| academic-humanizer | academic tone (not mainline) |

```powershell
$tf = "$env:USERPROFILE\.codex\skills\task-forest\scripts\task_forest.py"
$ws = "$env:USERPROFILE\Desktop\clawx\ClawX-maturity-p0"
$env:PYTHONUTF8 = "1"
python $tf todo --workspace $ws
python $tf list --workspace $ws
python $tf export --workspace $ws
python $tf validate --workspace $ws
```

Windows: prefer --fields-file UTF-8 JSON for Chinese fields.

---

## 7. 历史 P0 anchors（参考证据）

### TF-0002 Context Orchestrator
- openclaw_runtime/src/context-engine/context-orchestrator.ts
- docs/dev/context-orchestrator.md
- openclaw_runtime/src/context-engine/chat-turn-memory-injection.ts
- openclaw_runtime/src/agents/embedded-agent-runner/run/attempt.ts
- openclaw_runtime/src/gateway/server-methods/agent.ts
- Accept: single entry + flag matrix + lineage diagnostics

### TF-0003 defaults
- electron/utils/openclaw-auth.ts (dangerouslyAllowPrivateNetwork)
- harness/specs/rules/vtoken-foundation-boundary.md
- docs/dev/default-config-matrix.md
- Accept: default matrix tests + kill switch

### TF-0004 SEKB
- one golden path E2E; no auto writeback worker
- evidence: write -> recall -> behavior delta

### TF-0005 Browser
- private network default false; approval gate; task persistence; vault corruption distinguishable
- one real workflow E2E

---

## 8. Definition of Done

1. code/tests pass node acceptance
2. task-forest node updated
3. handoff LATEST.md usable by next session
4. docs/rules updated if behavior changed
5. no unauthorized scope expansion to TF-0006 / full GA

---

## 9. Hard bans

1. broad gap-filling mega-tasks without TF parent
2. default-on while liveReady=false
3. synthetic canary claimed as productApproved
4. end session without task-forest/handoff update
5. treat Agent Dev existence proof as production effect proof

---

## 10. Next-session bootstrap prompt

```text
Follow docs/dev/Sustained-Development-Playbook.md strictly.
1. Read docs/dev/handoffs/LATEST.md if present
2. For Runtime work, read runtime-convergence/STATUS.md and README.md
3. Run task-forest todo; advance only the active program's one ready node
4. No parallel mega-surfaces; no full-system GA discussion
5. Before end: verify evidence and update local task-forest; write local handoff LATEST.md;
   summarize done / evidence / next first step; commit durable decisions, not local history
```

---

## 11. Changelog

| Date | Change |
|---|---|
| 2026-07-19 | Initial: audit NO-GO + COMPASS install + task-forest seed TF-0001..0006 |
| 2026-08-02 | Mark the July P0 sequence historical; route candidate Runtime work through the non-authorizing convergence control pack until its proposal is applied. |

---

## 7. TF-0001 P0 close-out (2026-07-19)

P0 controlled-operable baseline is **accept-with-residuals**:

- TF-0002..TF-0005: done (orchestrator, defaults, SEKB golden path, Browser recovery)
- TF-0001 close-out doc: docs/dev/tf0001-controlled-operable-closeout.md
- Evidence: rtifacts/tf0001-closeout/evidence.json
- **Still NO-GO**: joint-system GA, default-on graduation, SEKB auto writeback
- TF-0006 remains blocked until real corpus / live A/B

---

## 8. TF-0006 unblock criteria (2026-07-19)

TF-0006 remains **blocked**. Clarified decision: **keep-blocked**.

- Doc: docs/dev/tf0006-evidence-upgrade-unblock.md
- Lock: artifacts/tf0006-evidence-upgrade/status.json
- Required before any unblock discussion: real corpus manifest, human live A/B report, soak report, product approval
- Synthetic / P0 green must not set liveReady=true or flip default-on
