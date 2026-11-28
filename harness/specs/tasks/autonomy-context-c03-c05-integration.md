---
lifecycleStatus: active
id: autonomy-context-c03-c05-integration
title: 验证版本化工作视图与原任务回读的组合候选
scenario: gateway-backend-communication
taskType: runtime-bridge
diffBase: f46f83aecea97ba26d3ee2d4c02bee905a0511b7
intent: 在同一源码候选核对C03版本编辑与C05回读，验证真实Host删除与原owner边界，按磁盘证据完成独立验收。
touchedAreas:
  - harness/specs/fixtures/autonomy-context-system/recovery/development/c03-dependency.json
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
  - openclaw_runtime/src/context-engine/context-working-view-recovery.ts
  - openclaw_runtime/src/context-engine/context-gap-recovery.ts
  - openclaw_runtime/src/context-engine/context-folding/expand.ts
  - tests/unit/autonomy-context-working-view-recovery.test.ts
  - tests/unit/fixtures/context-working-view-checks.ts
  - tests/unit/autonomy-context-gap-recovery.test.ts
  - harness/specs/tasks/autonomy-context-c05-view.md
  - harness/specs/fixtures/autonomy-context-system/recovery/current-view/**
  - harness/specs/fixtures/autonomy-context-system/recovery/development/c03-committed-binding.json
  - harness/specs/tasks/autonomy-context-c03-c05-integration.md
  - harness/specs/fixtures/autonomy-context-system/integration/**
  - openclaw_runtime/package.json
  - openclaw_runtime/scripts/lib/plugin-sdk-entrypoints.json
  - openclaw_runtime/scripts/lib/plugin-sdk-doc-metadata.ts
  - openclaw_runtime/test/vitest/vitest.shared.config.ts
  - tests/unit/autonomy-context-sdk-integration.test.ts
requiredRules:
  - autonomy-context-system-contract
  - autonomy-resource-owner-admission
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
  - 工作视图保持版本、来源和原任务身份，精确回读在原预算内返回正文；过期或撤销来源拒绝。
  - 通过实际Host删除会话后，原SQLite上下文投影与该会话归档完成清理。
requiredTests:
  - pnpm exec vitest run tests/unit/autonomy-context-sdk-integration.test.ts --maxWorkers=1 --no-file-parallelism
  - pnpm exec vitest run tests/unit/autonomy-context-update.test.ts tests/unit/autonomy-context-transcript-update.test.ts tests/unit/r0-2-sessions-delete-fail.test.ts tests/unit/session-cascade-delete.test.ts tests/unit/session-lifecycle-tail.test.ts tests/unit/context-folding-contract.test.ts tests/unit/context-folding-expand.test.ts tests/unit/session-files.test.ts tests/unit/autonomy-context-working-view-recovery.test.ts tests/unit/autonomy-context-gap-recovery.test.ts tests/unit/context-archive-recall.test.ts tests/unit/autonomy-context-maintenance.test.ts --maxWorkers=1 --no-file-parallelism
  - pnpm --dir openclaw_runtime exec node scripts/run-vitest.mjs src/context-engine/block-store.test.ts src/context-engine/tools/context-write-tool.test.ts src/context-engine/registry/context-item-registry.test.ts src/agents/tools/context-agent-tools.test.ts src/agents/embedded-agent-runner/dcs-extension-deps.test.ts --maxWorkers=1 --no-file-parallelism
  - pnpm --dir openclaw_runtime db:kysely:check
  - pnpm run contract:check
  - pnpm run comms:replay
  - pnpm run comms:compare
  - pnpm run build:vite
  - node scripts/build-openclaw-runtime.mjs
  - pnpm exec playwright test tests/e2e/long-session-lifecycle-faults.spec.ts --grep "real Host deletion removes C03" --workers=1 --retries=0
  - pnpm harness validate --spec harness/specs/tasks/autonomy-context-c03-c05-integration.md
  - pnpm harness run --spec harness/specs/tasks/autonomy-context-c03-c05-integration.md --dry-run
acceptance:
  - C03与C05的实现和源测试由逐文件hash绑定同一组合候选，原始失败和旧候选记录保留；原规格的验收条件保持。
  - 版本CAS、operationId、notes原子性、来源权限与会话锁、归档校验及清理的原owner回归通过。
  - 当前视图缺口检测、精确归档正文、部分读取、预算耗尽、撤销和视图变化后的字节结算通过；无法检测的损失记unknown。
  - 重新构建的Electron与Gateway在隔离profile执行实际Host删除，SQLite行及归档文件清理回执落盘，测试进程均退出。
  - 受影响类型、格式、静态检查、schema、contract、comms及Harness通过；平台不适用项与仓库基线失败单独记录。
  - 指定星驰模型的独立子代理回读原始产物与提交并验收；问题修复后重跑受影响检查和审查。
  - C03证据齐备后关闭TF-0958，组合回读证据齐备后关闭TF-1010与C05；C06继续检查TF-0950前置。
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

本规格串联已有C03、C04与C05的组合验收，当前工作树提供各原owner的实现。
C03初始依赖源为d8c67e84acf5174178ae994981521cb6ec30ddda，C05源为c29df73ef162f4e2d4c8e3a8dbc783588839c04f。
每次执行重新冻结实际提交及来源摘要；已提交证据的旧hash不随新候选改写。

检查串行运行，资源不足时保存准入记录。临时产物与隔离profile位于D盘；完整构建与Electron必须有本候选回执。
结果和自动场景标记driven_by: agent。开发任务图只记录验收进度，产品运行继续从原Task/Context/Session owner读取。

组合验收发现memory-wiki已消费的knowledge-retrieval facade在SDK构建列表和包导出登记中遗漏。补齐原入口登记并验证解析，不改变现有SDK函数及其权限契约。

Runtime测试按markdown-core包自身的exports生成源码别名，确保链接依赖的工作树读取本候选源码。
