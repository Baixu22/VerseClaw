---
lifecycleStatus: active
id: autonomy-context-c05
title: 复用原任务记录检测缺口并约束证据回读
scenario: gateway-backend-communication
taskType: runtime-bridge
diffBase: 9eccf3626f8ff95c3d5a2a13aabc63f64ad5feeb
intent: 复用TaskSystem请求与事件保存只读回读预留和结果，连接CVK缺口与现有ContextHandle展开，绑定来源、版本、身份和实际字节。
touchedAreas:
  - shared/task-system/context-readback.ts
  - shared/task-system/store.ts
  - openclaw_runtime/src/context-engine/context-maintenance-budget.ts
  - openclaw_runtime/src/context-engine/context-gap-recovery.ts
  - openclaw_runtime/src/context-engine/cvk/recovery.ts
  - openclaw_runtime/src/context-engine/context-folding/expand.ts
  - openclaw_runtime/src/agents/long-conversation-control-signals.ts
  - tests/unit/autonomy-context-gap-recovery.test.ts
  - tests/unit/fixtures/context-readback-process.mjs
  - harness/specs/tasks/autonomy-context-c05.md
  - harness/specs/fixtures/autonomy-context-system/recovery/**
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
  - 可检测缺口按当前来源权限和版本触发最小回读；重复、撤销、损坏和超预算返回明确结果。
  - 回读结果保留实际范围和未解决缺口，原Task控制循环继续决定后续行动。
requiredTests:
  - pnpm exec vitest run tests/unit/autonomy-context-gap-recovery.test.ts tests/unit/context-folding-expand.test.ts tests/unit/context-archive-recall.test.ts --maxWorkers=1 --no-file-parallelism
  - pnpm run comms:replay
  - pnpm run comms:compare
  - pnpm harness validate --spec harness/specs/tasks/autonomy-context-c05.md --since 9eccf3626f8ff95c3d5a2a13aabc63f64ad5feeb
  - pnpm harness run --spec harness/specs/tasks/autonomy-context-c05.md --since 9eccf3626f8ff95c3d5a2a13aabc63f64ad5feeb --dry-run
acceptance:
  - 原Task请求与事件原子保存回读身份、预留、结果和计量；重复请求不重复读取，未结算字节继续占用；不写入Task效果完成或原文正文。
  - 冻结C04的25%行动份额、同缺口2次和32768字节；换代、修订和重启保留原任务累计计量，并发读取不能越额。
  - 复用CVK诊断和context_expand的scope、freshness、checksum与selector校验；回读前后重新读取原owner，来源撤销或换代不返回旧正文。
  - 当前C03工作视图的来源pins经其原owner重新准入；来源失效、错版本、部分回读与预算中止保持未解决；不自动发布投影或重放未知效果。
  - 真实文件、归档与TaskSystem SQLite回放保存gap-detection.json、recall-receipts.json和unresolved-gaps.json；类型、相关lint/Harness/comms与指定模型审查通过。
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

C05分两步实施：先完成原Task预算记录与已存在ContextHandle的有界回读；再消费C03的当前工作视图来源。原C05对C03、C04和TF-0749的依赖及完整验收保持。

当前按所有者要求独立开发：每次执行前读取本机资源，使用有界的定向检查；资源不足的重型验收保存待补记录。未启动的旧排队任务保持取消，后续执行重新冻结实际候选。

回读只提供已验证来源的有界内容和回执。C06负责工具注册与最终请求装配，C05不将回读成功写成任务完成或实际模型使用。
