# C10 / TF1003..1005 初步代码审查

发现 6 项可复现问题：5 项 P1、1 项 P2。优先修复候选与 owner 原记录脱钩、独立结果仅靠自述、以及撤销被重复确认覆盖的问题。

审查日期：2026-11-29。分支：`codex/tf1003-tf1008-closeout-20261129`。HEAD：`deb42e331fbb62022ebbd6188ac9797318e54cfe`，审查对象包括尚未提交的指定文件。对照规格：`C:/Users/27933/.codex/worktrees/tf1000-tf1001-main-20261128/ClawX/harness/specs/tasks/autonomy-context-c10.md`。

运行身份：`driven_by: agent`，`actor: codex/c10-initial-review`。这是早期审查；最终独立 PASS 在修复和全门禁完成后另行执行。

## 1. [P1] 重算自摘要的篡改候选能贯穿 screen、confirm 和 freeze

位置：

- `C:/Users/27933/.codex/worktrees/tf1000-tf1001-main-20261128/ClawX/scripts/lib/rsi-candidate-evolution-policy.mjs:116-119`：`verifyCandidate` 仅检查调用方提交的自摘要和 training 标签。
- 同文件 `:86-102`：confirm 重开来源后，只比较来源 digest/identity，随后直接保存提交对象的 conditions/action/counterexamples。
- 同文件 `:149-180`：freeze 使用提交对象和相同版本的 validation/principle，没有读取 `sekb-policy:candidate:<id>` 原候选。
- `C:/Users/27933/.codex/worktrees/tf1000-tf1001-main-20261128/ClawX/scripts/lib/rsi-candidate-evolution.mjs:305-315`：screen 同样直接接受提交候选。

复现：用真实 `recordLearningAttempt` 和 `generateConditionalExperience` 生成并保存一个带成败对的候选；复制候选，将 action.name 改为 `unobserved-action`，把条件 polarity/scope 改为 `positive`/`all-tasks`，清空 counterexamples，并把 independentSupport 改为 999；移除 version 后用 `experiencePolicyDigest(body)` 重算 version。保持全部 sourceAttempts 不变，依次调用 screen、真实 DistillationTool 的 confirm、freeze。验证行沿用现有测试的 24 cases × 3 repeats。

实测输出：

```json
{"probe":"canonical-owner-bypass-all-three","screenEligible":true,"confirmStatus":"active","confirmAction":"unobserved-action","confirmCondition":"[positive; all-tasks] Do not replay pending writes","counterexamples":0,"freezeUsesTampered":true,"ownerStillOriginal":true,"ownerDiffersFromSelected":true}
```

影响：来源记录全部保持原样时，未被观察过的行动、反转条件和缺失反例仍能进入 active 库及冻结迁移。原 owner 候选与实际选中版本相互矛盾。

最小修法：三条路径共用一个从 store 读取原候选的校验函数，检查 envelope 摘要、id/version 和完整 payload 相等；confirm 显式接收 store 或 owner 提供的原候选引用。来源重开后，再校验原候选行动/条件来自成功记录、反例对应失败记录、支持数由来源去重计算。合法修改通过 generate 创建新 id/version 和 parent。现有测试增加“修改后重算摘要”的 action、conditions、counterexamples 三组反例，分别覆盖全部入口。

## 2. [P1] 来源自述可以同时充当独立结果，未观测操作被标成成功

位置：`C:/Users/27933/.codex/worktrees/tf1000-tf1001-main-20261128/ClawX/openclaw_runtime/src/knowledge/sekb/policy-learning.ts:111-121`；重开时同文件 `:181-191` 继续信任同一标签。

复现：在合法 LearningAttemptSource JSON 上加入 `source: 'independent-owner'`、`toolCallId: source.action.toolCallId`、`status: 'success'`。用 mintContextHandle 为这一个记录签发 handle，把同一个 handle 同时传作 `input.source` 和 `input.result`。没有执行工具、没有结果工件，也没有独立评分。真实 record/reopen 均通过。

实测输出：

```json
{"probe":"same-handle-deep-equality","sameHandle":true,"status":"success"}
```

同一方式建立 failure 和 success 两条记录后，真实 generate 也能形成候选。因此仅检查 handle 存在不能满足独立操作或文件结果要求。现有单元测试 `C:/Users/27933/.codex/worktrees/tf1000-tf1001-main-20261128/ClawX/tests/unit/autonomy-context-policy-learning.test.ts:32-38` 也只写入上述标签式结果。

最小修法：结果契约增加可回读的原操作或工件引用及摘要，由结果 owner 核实 action/toolCall、参数摘要和实际输出，再给出状态。至少拒绝来源与结果指向同一资源；单纯分成两个 JSON 文件仍不能建立独立性。没有可核实的操作结果时保持 unknown。

## 3. [P1] 重复 confirm 会恢复已撤销版本并清零累计计数

位置：`C:/Users/27933/.codex/worktrees/tf1000-tf1001-main-20261128/ClawX/scripts/lib/rsi-candidate-evolution-policy.mjs:93-103`，尤其 `:95` 的固定 principle_id。

调用链依据：`C:/Users/27933/.codex/worktrees/tf1000-tf1001-main-20261128/ClawX/openclaw_runtime/src/knowledge/sekb/distillation-tool.ts:205-224` 每次创建 active/零计数对象；`C:/Users/27933/.codex/worktrees/tf1000-tf1001-main-20261128/ClawX/openclaw_runtime/src/knowledge/sekb/knowledge-store.ts:505-535` 按 principle_id UPSERT 覆盖 status 和计数。

复现：真实 confirm 保存候选；把 owner principle 标为 archived，并设 retrieval_count=7；对同一候选、同一版本、同一确认身份重放 confirm。

实测输出：

```json
{"probe":"confirm-replay-after-revocation","status":"active","retrievalCount":0}
```

影响：确认重试使已撤销的旧版本重新进入新请求，同时覆盖历史累计状态。CLI 的 confirm 入口也直接走此路径。

最小修法：确认前按候选 id/version 查询现有 owner。已接受的相同版本幂等返回，保留计数、时间和 provenance；已撤销或隔离的版本拒绝普通确认重放。恢复采用新版本及显式生命周期记录。

## 4. [P1] 同一训练来源族进入开发筛选仍然 eligible，冻结时可省略开发集

位置：`C:/Users/27933/.codex/worktrees/tf1000-tf1001-main-20261128/ClawX/scripts/lib/rsi-candidate-evolution.mjs:309-313`；`C:/Users/27933/.codex/worktrees/tf1000-tf1001-main-20261128/ClawX/scripts/lib/rsi-candidate-evolution-policy.mjs:163-168`。

复现：保留不同 training/validation caseId，把一个 validation case 的 originalTaskId/familyId 设为候选训练来源的 originalTaskId/familyId；保留正常 validation 输入和 24 × 3 成对结果。freezeEvolutionRun 和 screen 都接受，measurementEligible=true。随后 freeze 的 cases 只提交训练和全新留出，省略所有 development cases；已保存的 validation 决策仍被采用。

实测输出：

```json
{"probe":"training-development-family-overlap","measurementEligible":true,"overlap":"family"}
{"probe":"overlap-survives-freeze","measurementEligible":true,"developmentCases":0,"validationCaseCount":72}
```

根因：plan 校验只禁止重复 caseId；screen 要求来源组字段存在，但没有比较来源组。freeze 的 verifyExperienceSplit 仅检查调用方提交的 cases，随后仅检查 validation 与 held-out 的交叉，不检查 training 与 validation，也不要求完整登记开发案例。

最小修法：screen 前用候选训练来源加完整 plan 分区执行统一的 originalTaskId/familyId/inputDigest/sourceGroups 隔离检查；冻结时从已保存 plan/decision 导出 development 分区，并核对传入 cases 完整一致。不能通过省略或改名消除已消费的开发身份。

## 5. [P1] 已消费留出改名后可再次封存相同输入

位置：`C:/Users/27933/.codex/worktrees/tf1000-tf1001-main-20261128/ClawX/scripts/lib/rsi-candidate-evolution-policy.mjs:144-147`；生成端同文件 `:42-45` 也没有比较输入摘要。

复现：冻结一条 held-out case，调用 withFrozenExperienceTransfer 完成一次运行。新 manifest 保留该 case 的 inputDigest，只更改 id/originalTaskId/familyId/sourceGroups，再调用 freezeExperienceTransfer。第二次封存通过。

实测输出：

```json
{"probe":"consumed-input-renamed","accepted":"m2","sameInputDigest":true}
```

影响：已经读取结果的完全相同输入可以重新充当新留出；同一输入若重新标记为 training，也缺少输入摘要级的生成端防回流检查。verifyExperienceSplit 本来会在单次 manifest 内按 inputDigest 拒绝跨区重复，但跨 manifest 的消费账本没有沿用该身份维度。

最小修法：已消费留出检查和生成回流检查均加入 inputDigest，沿用统一来源组件身份；读取 prior manifest 的 held-out 项后核对所有身份维度。增加“全部标签改名但输入摘要相同”的回归。

## 6. [P2] 相同原尝试重新签发 handle 后不能幂等导入

位置：`C:/Users/27933/.codex/worktrees/tf1000-tf1001-main-20261128/ClawX/openclaw_runtime/src/knowledge/sekb/policy-learning.ts:123-139`。

复现：完成一次 capture，原记录、原结果和原尝试身份全部不变；将 deps.now 向后推进一秒，重新 mint 来源/结果 handle，再次调用 recordLearningAttempt。源 checksum 相同，但 handle 的 freshness/签发身份不同，完整 attempt 的 deepEqual 报冲突。

实测输出：

```json
{"probe":"reminted-identical-import","error":"LEARNING_ATTEMPT_CONFLICT","sameChecksum":true}
```

影响：重新读取原始材料或恢复会话后的正常重复导入失败。现有 acceptance 在重复导入时复用原 handle，没有覆盖重新签发。

最小修法：按原 task/run/attempt 身份去重，比较原材料内容、语义字段及结果摘要的稳定绑定；在重新回读成功后容许 handle freshness 更新，保留首次记录。环境、参数、状态或源内容真的变化仍应报冲突。

## 验证记录

- 已读取指定实现、声明、单元测试、C10 规格及直接相关 owner/ContextHandle 调用链。
- 已在当前 Node v24.22.1 中执行 5 次短 Node stdin 探针，全部进程退出码为 0；前三次覆盖候选、分区、生命周期、导入，第四次覆盖 unknown 与同 handle，最后一次验证篡改候选贯穿 screen/confirm/freeze。TS 路径使用本地 `--import ./openclaw_runtime/node_modules/tsx/dist/loader.mjs`。
- 探针使用进程内 MemoryStore 和 transcript owner 适配器；调用真实策略函数、mint/expand/record/reopen 和 DistillationTool。SQLite 的 UPSERT 行为以 owner 源码核对，本轮没有重跑 SQLite 集成门禁。
- unknown 无结果 handle 的实测负控被拒绝，错误为 `LEARNING_INDEPENDENT_RESULT_REQUIRED`。
- 已重新读取主 agent 调整后的 capture：移除了 C09 cooldown 和历史 capture 输入；requiredSources 使用 C10 清单并加入当前 changedSourcePaths。该调整未改变上述 6 项复现所涉及的核心源码。
- 未执行 Vitest 套件、capture 生成及 verify、RSI integration、Harness validate/run、comms replay/compare、构建、全量类型检查或 E2E；未调用外部服务。
- 仓库源码保持只读；本报告是本审查唯一新建文件。

## 审查文件摘要

以下 SHA-256 绑定报告结论所对应的工作树文件：

```text
bd019ecdfe7ca22735990b2a15d08b7360a626400f5e90c0848b4edc6b9eb69a  openclaw_runtime/src/knowledge/sekb/policy-learning.ts
7c224af3b8e3c82cbabb74acf8b55b7d72f8d94881ae3a1949c728b118e8e40d  scripts/lib/rsi-candidate-evolution-policy.mjs
59dcdc9c0fb0c40d9fae5568572c9200e3311ee58391938853a4a5f25a9635a6  scripts/lib/rsi-candidate-evolution-policy.d.mts
124b889bddb733529df13b8ff96e25f4cf89475eaa68ce96f65561f37814b8a8  scripts/lib/rsi-candidate-evolution.mjs
d1ffdaed489894e7ae5af2b0b9b3e1df3340b112ea7fa3d0b7e2a59975329510  scripts/autonomy-context-policy-learning.mts
1ccebc1ffcada5d8c929d23d227f7ea485a149de175d02a6ca8f5e493b4a3afa  scripts/capture-autonomy-policy-acceptance.mts
9899c8f7ed8938eabeebe602c2e1c5610b7bc1f69b700cdc3d67dd7a3703de94  tests/unit/autonomy-context-policy-learning.test.ts
3f025ac75e34616ec50df85f79191180ecc26e42ae1043e978860da68467e8d7  harness/specs/tasks/autonomy-context-c10.md
```
