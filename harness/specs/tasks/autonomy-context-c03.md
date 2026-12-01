---
lifecycleStatus: active
id: autonomy-context-c03
title: 在上下文owner中原子执行带版本校验的整理操作
scenario: gateway-backend-communication
taskType: runtime-bridge
diffBase: 704f56523
intent: 用现有BlockStore SQLite事务保存有界工作投影、版本与幂等回执，保留来源和语义状态。
touchedAreas:
  - openclaw_runtime/src/context-engine/context-update.ts
  - openclaw_runtime/src/context-engine/context-update-store.ts
  - openclaw_runtime/src/agents/sessions/session-manager.ts
  - openclaw_runtime/src/agents/session-write-lock.ts
  - openclaw_runtime/src/agents/embedded-agent-runner/run/attempt.session-lock.ts
  - openclaw_runtime/src/agents/embedded-agent-runner/dcs-extension-deps.ts
  - openclaw_runtime/src/agents/embedded-agent-runner/run/attempt.ts
  - openclaw_runtime/src/agents/embedded-agent-runner/compact.ts
  - openclaw_runtime/src/agents/embedded-agent-runner/extensions.ts
  - electron/utils/session-files.ts
  - electron/services/sessions-api.ts
  - electron/services/session-cascade-delete.ts
  - openclaw_runtime/src/context-engine/block.ts
  - openclaw_runtime/src/context-engine/block-store.ts
  - openclaw_runtime/src/context-engine/registry/context-item-registry.ts
  - openclaw_runtime/src/agents/tools/context-agent-tools.ts
  - openclaw_runtime/src/state/openclaw-state-schema.sql
  - openclaw_runtime/src/state/openclaw-state-schema.generated.ts
  - openclaw_runtime/src/state/openclaw-state-db.generated.d.ts
  - tests/unit/autonomy-context-update.test.ts
  - tests/unit/autonomy-context-transcript-update.test.ts
  - tests/unit/r0-2-sessions-delete-fail.test.ts
  - tests/e2e/long-session-lifecycle-faults.spec.ts
  - harness/specs/tasks/autonomy-context-c03.md
  - harness/specs/rules/autonomy-context-system-contract.md
  - harness/specs/scenarios/autonomy-context-system.md
  - harness/specs/fixtures/autonomy-context-system/context-edit/**
  - README.md
  - README.zh-CN.md
  - README.ja-JP.md
  - README.ru-RU.md
  - docs/modules/context-and-memory.md
requiredRules:
  - autonomy-context-system-contract
  - context-family-boundary
  - context-runtime-kit-boundary
  - identity-scope-boundary
  - durable-task-system-boundary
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
  - 获准整理以新版本保存工作视图，旧原文、归档和操作回执保持可读。
  - 版本或权限变化时返回拒绝原因，失败操作不发布部分结果。
requiredTests:
  - pnpm exec vitest run tests/unit/autonomy-context-update.test.ts tests/unit/autonomy-context-transcript-update.test.ts tests/unit/r0-2-sessions-delete-fail.test.ts tests/unit/session-lifecycle-tail.test.ts tests/unit/context-folding-contract.test.ts tests/unit/context-folding-expand.test.ts --maxWorkers=1 --no-file-parallelism
  - pnpm --dir openclaw_runtime db:kysely:check
  - pnpm run contract:check
  - pnpm exec playwright test tests/e2e/long-session-lifecycle-faults.spec.ts --grep "real Host deletion removes C03" --workers=1 --retries=0
  - pnpm run comms:replay
  - pnpm run comms:compare
  - pnpm harness validate --spec harness/specs/tasks/autonomy-context-c03.md
  - pnpm harness run --spec harness/specs/tasks/autonomy-context-c03.md --dry-run
acceptance:
  - note_replace、keep_exact、condense、offload、restore有闭合输入合同；operationId持久幂等，base revision与digest采用CAS。
  - offload先归档并回读验证完整内容和来源；失败不改变notes、投影头、版本和回执；重启与并发连接可复算。
  - 来源与当前执行scope、generation、task revision、writer epoch和权限在prepare及commit重新读取；合同、持久接受事实、跨会话和工具配对破坏均拒绝。
  - 持久来源在原会话锁内只读刷新并核对文件身份；合法新任务身份使用独立版本空间，旧执行仍拒绝；首次归档中断也能在重启后通过原会话删除流程清理。
  - 成功回执区分accepted、appliedRevision、effectiveFromModelCall和wireObserved；撤回产生新revision并保留旧版本，容量达到上限时明确拒绝。
  - 独立factory由host注入执行身份；C06之前不加入默认工具目录；原notes/read/search结果和副作用保持兼容。
  - context-edit-contract.json、atomicity-and-scope.json、archive-readback.json与off-parity.json绑定同一源码候选、实际输入、命令及资源回执，经指定模型子代理独立验收。
docs:
  required: true
  readmeTranslations: required
  files:
    - README.md
    - README.zh-CN.md
    - README.ja-JP.md
    - README.ru-RU.md
    - docs/modules/context-and-memory.md
---

C03承接已验收C02。工作投影与notes写入由现有BlockStore及共享SQLite owner持有，原transcript与archive owner保留原文。模型参数只声明操作、来源pins及预期版本；scope、来源分类、权限及预期调用身份由host读取。

每个归档文件在短SQLite事务内校验归属并同步写入，文件回读校验在事务外异步完成；这样会话删除完成后，下一片段不能继续生成无归属文件。提交事务内重读当前owner身份、权限及来源版本。Registry的shadow快照没有权威epoch，不能作为commit重核结果；只能使用当前原owner同步读接口。仅有异步读取且没有可核对epoch的owner返回owner_unavailable。工具调用及结果作为完整结构单元校验，不能以自动补齐修复非法编辑。

版本保存有界快照和幂等回执，达到容量上限时拒绝新写，保留已有引用。恢复历史视图也产生新revision，并核对当前来源可读性。实际模型请求装配和wire观测由C06接线；本叶回执保留预期生效身份，wireObserved为false。

归档准备前先持久保存会话键与运行时ID的归属标识。删除会话时，同一SQLite事务删除投影正文并将各代会话的归档标识转为待清理状态，提交后由原archive owner清理文件。失败或重启后，原删除操作可凭会话键或运行时ID重试；待清理状态拒绝该会话的新上下文写入。清理记录仅保留标识，完成后删除。

Main收到匹配的Runtime删除回执后，先用回执中的会话身份调用原派生清理owner；没有legacy sessions.json也执行。清理失败保留同一个operationId及回执，重试成功后才完成本地删除阶段。持久来源只读刷新保留owner显式选择的分支或空叶，新追加消息继续连接该父节点。

永久删除回收站条目时只按归档快照的运行时会话ID清理该代数据；同一逻辑会话键上的新代笔记、投影、回执和归档继续保留。逻辑会话删除仍清理该键关联的各代数据。
