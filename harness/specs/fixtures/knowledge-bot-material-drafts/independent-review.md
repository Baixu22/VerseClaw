# TF-0993 / K09 最终独立验收报告

## 结论

**PASS**。候选 dfb32d2ad4fff597aba5cc8fc4ebb5d0198fdfc5、tree b8aec4ce7cc17b6045b96522cdeddd6b123084dc 满足 TF-0993/K09 三条 acceptance criteria。独立核验范围包含候选源码、单测与 owner 记录、类型和静态门禁、Windows Electron 14/14、SQLite 前后快照、构建复用绑定、源码变更保护、进程清理和主线 projection。

- 候选工作树：D:/ClawX-work/tf0992-main-r8-01a234a9
- 分支：codex/tf0993-traceable-material-drafts
- 基点：8f85066ec4f0a9a2406019303ca55db86673eee2
- 候选状态：candidate-r2.json 标记 dirty=false，候选 HEAD 为指定 commit。
- 验收 actor：/root/k09_independent。provider：ccs-ai。model：gpt-6.1-sol。所有模拟证据 driven_by: agent。

## Acceptance 1

**通过。** 单文件选择、capture、FactTable 预览和落盘都保留了来源、版本、coverage 与创建者。

- electron/services/knowledge-materials.ts 对 attachment/capture/field-table 分流，预览阶段只构造结果，不写业务记录。
- electron/services/knowledge-api.ts 在 capture 读取时核对 updatedAt 和 catalog admission，在 FactTable 读取时核对 citation source pin、workspace/session、content digest 和 quote。
- unit-r2/owner/attachment.json、capture.json、field-table.json 保存了三种输入的前后状态和 agent owner 记录。
- e2e-r2/selected-material-owner.json 显示预览前 drafts/inbox/proposals 均为 0，首次保存后仅有 1 个 draft，内容只包含选中的 steps.md 两行，未选中的 unselected.md 未进入记录。metadata 保存 sourceVersion、coverage、original、actor 和 driven_by。

## Acceptance 2

**通过。** 丢失响应后的保存和 promotion 会返回同一对象，已有草稿编辑要求委托和 base revision。

- openclaw_runtime/src/knowledge/governance-store.ts 在 SQLite 写事务内按 operation journal 回放，原 ID/revision 返回 replayed=true，并按 expected revision 检查并发写入。
- unit-r2/owner/capture.json 记录了缺失委托的实际错误 delegation denied: delegation_not_found、有效委托编辑 revision 2、旧 revision 拒绝以及撤销后的 delegation_revoked。
- e2e-r2/selected-material-owner.json 的 trace 只有同一 draft ID 的 replayed=false 和 replayed=true 两条记录，前后 draft 数量保持 1，没有第二个 draft/proposal。
- e2e-r2/playwright.json 的 14 项 Electron 测试为 expected=14、skipped=0、unexpected=0、flaky=0，K09 选材保存与丢失响应恢复旅程通过。

## Acceptance 3

**通过。** 草稿可回查原始证据，Inbox promotion 返回 draft/proposal 身份，并保持正式知识页不被静默修改。

- electron/services/knowledge-api.ts 的 FactTable citation 校验要求原文 quote、source pin、revision 和 digest 全部匹配，引用失效时拒绝保存并隐藏候选。
- unit-r2/owner/field-table.json 保存了 sourceRef、revision、contentDigest、quote 与原始 FactTable。单测覆盖引用撤销后的拒绝和恢复读取。
- unit-r2/owner/attachment.json 的 promotion 结果包含 Inbox、draft、proposal 三个身份与稳定计数。正式 wiki 写入未出现在该路径，Electron owner trace 也没有 wiki.ingest 调用。

## 门禁与原始回执

- unit-r2/receipt.json：134/134 tests，exit code 0。
- types-r2/receipt.json：5 个 node/web/electron 类型检查，全部 exit code 0。
- static-r2/receipt.json：Harness validate、dry-run、contract check、i18n lint、comms replay、comms compare 和 ESLint 全部 exit code 0。
- build-r1/receipt.json：候选前一版 8757d9aa7494c5a1803eeaab73043f44c8d2299d、tree ff4765804e97531f64be00d831c400bbbd7aec89 的 build:vite exit code 0。
- build-reuse-r2.json：测试候选为 dfb32d2ad4fff597aba5cc8fc4ebb5d0198fdfc5、tree b8aec4ce7cc17b6045b96522cdeddd6b123084dc，复用构建候选为上一版 commit/tree，差异路径只有 tests/e2e/knowledge-hub.spec.ts 与 tests/unit/knowledge-api.test.ts。复用绑定与 r2 增量变更一致。
- e2e-r2/receipt.json：候选 commit/tree 精确匹配，exit code 0，sourceUnchanged=true。e2e-r2/playwright.json 报告 Windows Electron 14/14，0 skipped、0 retry、0 failure。
- e2e-r2/results/source-mutation-guard.json：运行前后 tracked files SHA 相同，sourceChanged=false。
- e2e-r2/results/electron-process-cleanup.json：status=passed，owned=[]、remaining=[]、survivors=[]、pendingLaunches=0。
- e2e-r2-queue-reconciliation.json：复用 E2E 子进程 exit code 0，实际回执 SHA 9a00c8fb8978d7fd6e0bc47a6f557dedba2e1242a029d397dbd60a7a02444161 与 e2e-r2/receipt.json 一致。监督器自身记录了 supervisor_exited_without_receipt，但 child exit evidence、实际回执和 Playwright 报告均完整，最终运行结果以实际回执为准。

## 主线 projection

projected-dfb32d2ad.json 绑定：

- main 前置：042adf6c37740df324de0495f8da4c8144de74ae
- projection merge tree：61ee2889c90b2e0dddeb53ccb7941ce46e3e97cd
- independent patch application tree：61ee2889c90b2e0dddeb53ccb7941ce46e3e97cd
- 候选变更路径：24
- 与候选字节一致的路径：21
- 合并文档：README.md、README.zh-CN.md、README.ja-JP.md

21 个匹配路径覆盖 K09 的实现、合同、四语 knowledge locale、任务 spec、测试和文档模块。projection 中没有把其他并行文档修改计入 K09 候选源码映射。最终 tree 与独立 patch application tree 相同，满足候选到集成树的映射核对。

{"node":"TF-0993","status":"PASS","candidate":"dfb32d2ad4fff597aba5cc8fc4ebb5d0198fdfc5","tree":"b8aec4ce7cc17b6045b96522cdeddd6b123084dc","projectionMainBefore":"042adf6c37740df324de0495f8da4c8144de74ae","projectionTree":"61ee2889c90b2e0dddeb53ccb7941ce46e3e97cd","electron":"14/14","driven_by":"agent"}
