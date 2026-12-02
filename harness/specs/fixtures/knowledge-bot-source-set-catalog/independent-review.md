# TF-0992/K08 正式独立验收

**结论：PASS**。候选 `codex/tf0992-main-r8-01a234a9` 的 K08 AC1–AC8、任务合同所列测试和 fast/comms 专属检查均通过。

## 验收身份与候选

| 项目 | 值 |
|---|---|
| Reviewer actor | `/root/k08_final_acceptance` |
| Model route | `ccs-ai/gpt-6.1-sol` |
| 验收时间 | 2026-12-02（Asia/Shanghai） |
| 开发树与分支 | `D:/ClawX-work/tf0992-main-r8-01a234a9`，`codex/tf0992-main-r8-01a234a9` |
| 基点 | `4252c5f40b9775d00e2143c7f8c76b5d4ea6c4f9` |
| 候选 index tree | `6c8212654ed0c80e780e66a290ef05f67d21459f` |
| sourceDigest | `a67e9207b5d0774bb850751e97f6de3db0cdd4dff6f511e5759960fca41c373f` |

以下验收产物路径均相对 `D:/ClawX-acceptance/k08-01a234a9`。我独立读取任务合同、read-admission 规则、候选源码和原始回执。对 27 个清单文件逐一重算 SHA-256，并核对 Git blob、暂存路径集合、HEAD、index tree，以及所有命令回执指向的候选树和日志 SHA-256，结果全部匹配。工作树仅有清单内的 27 项暂存候选。正式交叉校验器在临时副本中运行并通过，输出 `D:/tmp/k08-independent-verified-r10.json`，原始 `verified-r10.json` 未被覆盖。

## AC 验收

| 条目 | 结论 | 直接证据 |
|---|---|---|
| AC1 幂等创建与键冲突 | PASS。同键同内容重放同一集合，同键异内容返回 `idempotency_mismatch`，没有创建第二个集合。 | `unit-r10-1/owner/idempotency.json`；`e2e-r10-1/owner/k08-e2e-receipts-{en,zh,ja,ru}.json` |
| AC2 收据索引恢复与拒绝 | PASS。缺失索引时恢复集合中持久化的匹配操作。旧创建重放不能覆盖较新 revision。损坏索引在写入前被拒绝。丢失索引后的幂等更新要求 `expectedRevision`。 | `unit-r10-1/owner/missing-index.json`、`missing-index-stale-update.json`、`corrupt-index.json` |
| AC3 乐观并发 | PASS。同一 base revision 并发最多一个更新成功。失败响应包含当前集合与成员差异，按当前 revision 重提后到达 revision 3。 | `unit-r10-1/owner/concurrency.json`；四语 Electron receipts |
| AC4 引用保留 | PASS。移除 Source Set 成员只改集合引用。原来源仍可读取，移除前后内容 digest 相同。 | `unit-r10-1/owner/reference-retention.json`；四语 Electron receipts 中的 `removedUnderlyingSource` |
| AC5 旧集合兼容 | PASS。缺 revision、contentDigest 和顶层 workspaceId 的旧集合仍可读取，补齐派生字段并执行 owner admission。未委托的旧集合更新被拒绝。 | `unit-r10-1/owner/reference-retention.json` |
| AC6 写入授权与返回数据授权 | PASS。save handler 在治理写锁内检查 workspace、object、action、principal、expiry、revocation。replay、conflict 及历史移除成员也先通过 owner admission，授权撤销后不泄露结果。锁前后状态摘要相同。 | 候选 `electron/services/knowledge-api.ts:5066`、`5122`、`5161`、`5248`、`5339`；`knowledge-delegations.ts:197`；`unit-r10-1/owner/locked-authority.json`、`owner-read-denials.json`；14 份 delegation evidence |
| AC7 列表及历史读取边界 | PASS。普通列表只返回 owner-admitted 当前成员并剔除 recovery history。历史回执按其成员 pin 重做 admission，身份变化时拒绝。 | 候选 `electron/services/knowledge-api.ts:5053`、`5122`；`unit-r10-1/owner/list-admission.json`、`historical-order-denied.json`、`owner-read-denials.json` |
| AC8 四语 Electron 闭环 | PASS。Windows Electron 40.8.4 的 Playwright 报告为 13 passed、0 failed、0 skipped、0 flaky。英语、中文、日语、俄语各自完成预览、重排/移除、保存、冲突恢复及丢失回复后的同键重放。UI 收据对应磁盘集合、revision 与索引。 | `e2e-r10-1/playwright.json`；`e2e-r10-1/owner/k08-e2e-receipts-{en,zh,ja,ru}.json`；各语言冲突及恢复 PNG |

我查看了英语冲突与恢复截图。前者展示成员移除/重排预览和当前 revision 冲突，后者展示 `Replayed v3`、两个保存成员及保存集合版本。四语测试使用实际 Knowledge API 与文件来源 fixture，Gateway 为测试手册读取提供替身。E2E 进程清理回执为 `passed`，source mutation guard 为 `ok` 且 `sourceChanged=false`。这些均为 `driven_by: agent` 的自动化证据，不包含真人操作、真人数据或真实模型调用结果。

## 门禁与全仓状态

候选 build、unit、E2E、node/web typecheck 的原始 receipt 均为 exit 0。单测 118/118 通过，owner 场景 11 份、delegation 场景 14 份。static-r10-1 的 11 项 ESLint、Harness validate/dry-run、contract、i18n、Comms replay/compare、effects 与分层类型检查均为 exit 0。独立重算的回执和日志摘要均匹配候选身份。

全仓 `pnpm run harness:ci` 为 exit 1，不能记为全仓 CI 通过。重复资产检查发现 19 组、72 个文件，候选写集与这些文件无重叠。候选后的 `catalogs:check` 只报 `/generated/catalogs/tools.md` 过期，`agent-dev:audit` 有 8 项失败，分别为 `evidence-stale:deep-test`、`evidence-stale:deep-test-history`、`evidence-stale:quality`、`evidence-stale:workbench`、`latest-decision-blocked`、`performance-limit:contract`、`performance-limit:playwright-agent-dev`、`performance-limit:typecheck`。基点 `4252c5f40b9775d00e2143c7f8c76b5d4ea6c4f9` 的干净对照复现完全相同的 findings。其余已单独执行的 `docs:policy:validate`、`repo:evidence:check`、`repo:test-coverage:check` 均 exit 0。因此 K08 节点按自身 AC 与专属检查判定 PASS，全仓检查失败单独保留。原始依据在 `harness-ci-r10-1/receipt.json`、`ci-baseline-r10-1/duplicates.json`、`remaining.json`、`baseline-controls.json` 及对应日志。

## 签署

**PASS — TF-0992/K08**
Actor：`/root/k08_final_acceptance`
Model route：`ccs-ai/gpt-6.1-sol`
