---
lifecycleStatus: active
id: autonomy-context-c05-view
title: 按当前工作视图与原来源恢复证据缺口
scenario: gateway-backend-communication
taskType: runtime-bridge
diffBase: 316393c2ae084cdc44478819f0e8ea004baf7fa6
intent: 读取C03原BlockStore与transcript/archive owner，沿原Task回读预算验证当前视图、来源版本和最小片段，返回只读恢复结果。
touchedAreas:
  - openclaw_runtime/src/context-engine/context-working-view-recovery.ts
  - openclaw_runtime/src/context-engine/context-gap-recovery.ts
  - openclaw_runtime/src/context-engine/context-folding/expand.ts
  - tests/unit/autonomy-context-working-view-recovery.test.ts
  - tests/unit/fixtures/context-working-view-checks.ts
  - tests/unit/autonomy-context-gap-recovery.test.ts
  - harness/specs/tasks/autonomy-context-c05-view.md
  - harness/specs/scenarios/autonomy-context-system.md
  - harness/specs/fixtures/autonomy-context-system/recovery/current-view/**
  - harness/specs/fixtures/autonomy-context-system/recovery/development/c03-committed-binding.json
  - docs/modules/context-and-memory.md
  - README.md
  - README.zh-CN.md
  - README.ja-JP.md
  - README.ru-RU.md
requiredRules:
  - autonomy-context-system-contract
  - autonomy-resource-owner-admission
  - durable-task-system-boundary
  - identity-scope-boundary
  - context-family-boundary
  - context-runtime-kit-boundary
  - backend-communication-boundary
  - api-client-transport-policy
  - comms-regression
  - disk-temp-policy
  - repository-artifact-retention
  - task-forest-autoclose-and-roles
  - docs-sync
requiredProfiles:
  - fast
  - comms
expectedUserBehavior:
  - 当前合同声明的来源或精确片段缺失时，从原来源按实际版本回读，并返回部分、失败、重复或可读结果。
  - 回读期间视图、任务、会话、权限或来源变化时不返回旧正文；原Task保留已读取字节和未结算占用。
requiredTests:
  - pnpm exec vitest run tests/unit/autonomy-context-working-view-recovery.test.ts tests/unit/autonomy-context-gap-recovery.test.ts tests/unit/context-folding-expand.test.ts tests/unit/context-archive-recall.test.ts --maxWorkers=1 --no-file-parallelism
  - pnpm run contract:check
  - pnpm run comms:replay
  - pnpm run comms:compare
  - pnpm harness validate --spec harness/specs/tasks/autonomy-context-c05-view.md --since 316393c2ae084cdc44478819f0e8ea004baf7fa6
  - pnpm harness run --spec harness/specs/tasks/autonomy-context-c05-view.md --since 316393c2ae084cdc44478819f0e8ea004baf7fa6 --dry-run
acceptance:
  - 原BlockStore提供当前视图；回读前后核对revision/digest、当前Task身份和C03原来源权限、版本、完整digest与片段范围。
  - 缺口计量绑定原Task和来源pin，视图revision或归档ID变化不重置同缺口次数；回读复用原Task请求、事件和冻结维护限额。
  - C03归档通过原checksum与payload身份校验；无归档的来源通过原transcript reader返回精确片段，未注入该reader时原context_expand仍拒绝transcript owner。
  - 回读后的撤销、视图变更、错误来源、损坏、超预算与部分读取保留未解决结果；已读取字节如实核销，未知完成保留原预留。
  - 结果绑定视图和来源pin，projectionApplied与wireObserved保持false；不注册默认工具，不发布工作投影，不重放工具效果。
  - 冻结场景分别记录声明来源的检测、错误恢复、漏检、部分回读和预算中止；未声明损失保持unknown，自动产物标记driven_by: agent。
  - 正式关闭TF-1010及C05父节点前，C03前置完成且同一最终组合候选的要求检查、指定模型审查与磁盘证据齐备。
docs:
  required: true
  readmeTranslations: required
  files:
    - docs/modules/context-and-memory.md
    - README.md
    - README.zh-CN.md
    - README.ja-JP.md
    - README.ru-RU.md
---

本窄规格承接TF-1010。开发依赖基于C03工作树的稳定快照，身份和逐文件哈希保存在
`harness/specs/fixtures/autonomy-context-system/recovery/development/c03-dependency.json`。
C03的正式验收状态与其原开发owner的提交分别核对；快照不改变任务图中的前置依赖。
已提交的 C03 来源绑定及逐文件等价核对保存在同目录的 `c03-committed-binding.json`。

开发阶段每次执行前检查本机资源，使用有界单进程检查。资源不足的构建、完整类型检查
与Electron验收保存待补记录。C06负责最终模型请求装配与发送前的再次核对。
