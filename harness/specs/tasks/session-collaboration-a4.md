---
lifecycleStatus: active
id: session-collaboration-a4
title: A4 系统与项目共用会话协作总览
scenario: gateway-backend-communication
taskType: runtime-bridge
diffBase: f45bae30558ec9f2384bffb41d7647b6e686dbf1
intent: 将有界查询和事件等待挂接到共用面板，保留原会话、任务与 worker 阅读入口和用户选择。
expectedUserBehavior:
  - 系统总览和工作区会话面板共用同一协作列表，独立会话与 worker 保留原身份和关系来源。
  - 每行显示目标、实际动作、会话状态、TaskSystem 结果状态和资源来源状态；选中后可打开原会话、worker 历史、任务回执和资源详情。
  - 后台变化保留筛选、选择、草稿、列表位置和键盘焦点，不自动切换活动会话。
  - 四语、Light/Dark、390/960/1440 宽度、键盘和 reduced-motion 下总览保持可读可操作。
requiredRules:
  - session-collaboration-center-contract
  - identity-scope-boundary
  - renderer-main-boundary
  - backend-communication-boundary
  - api-client-transport-policy
  - contract-first-boundary
  - comms-regression
  - autonomy-object-owner-boundary
  - durable-task-system-boundary
  - i18n-locale-coverage
  - ui-motion-material-system
  - docs-sync
  - repository-artifact-retention
  - task-forest-autoclose-and-roles
  - disk-temp-policy
requiredProfiles:
  - fast
  - comms
touchedAreas:
  - src/components/agents/SessionCollaborationPanel.tsx
  - src/components/agents/SystemPortfolioPanel.tsx
  - src/components/file-preview/WorkspaceAgentsPanel.tsx
  - src/components/file-preview/WorkspaceSubagentPanel.tsx
  - src/stores/session-collaboration.ts
  - tests/unit/session-collaboration-panel.test.tsx
  - tests/e2e/session-collaboration-overview.spec.ts
  - tests/e2e/session-collaboration-watch.spec.ts
  - tests/e2e/fixtures/session-collaboration.ts
  - shared/i18n/locales/**/agents.json
  - harness/specs/tasks/session-collaboration-a4.md
  - harness/specs/scenarios/session-collaboration-center.md
  - docs/modules/sessions.md
  - harness/specs/fixtures/session-collaboration-center/A4/**
requiredTests:
  - pnpm exec vitest run tests/unit/session-collaboration-panel.test.tsx --maxWorkers=1 --no-file-parallelism
  - pnpm run build:vite
  - pnpm run test:e2e tests/e2e/session-collaboration-overview.spec.ts
  - pnpm harness validate --spec harness/specs/tasks/session-collaboration-a4.md
  - pnpm run typecheck
  - pnpm run i18n:lint
  - pnpm run contract:check
  - pnpm run comms:replay
  - pnpm run comms:compare
  - pnpm harness run --spec harness/specs/tasks/session-collaboration-a4.md --dry-run
  - git diff --check
acceptance:
  - 系统和项目入口使用同一面板，读取独立会话和子代理的真实身份、目标、动作、TaskSystem 结果状态及来源关系。
  - 只在选中后加载详情；每行显示任务结果及资源来源状态，not_read/unknown/unavailable 分别保留。后台变化保留筛选、选择、草稿、滚动和键盘焦点，不隐式切换工作区或活动会话。
  - 四语、Light/Dark、390/960/1440 宽度、键盘和 reduced-motion 旅程完整，使用现有设计 token。
docs:
  required: true
  files:
    - docs/modules/sessions.md
  readmeTranslations: not-required
---
# A4 交互

从 Workspace/Session owner 已返回的 scope 发起读取；请求者缺失、来源未读取、空结果和不可用分别显示。列表使用 A2 Query，选中详情使用 A1，事件更新使用 A3。原入口分别打开会话、worker 历史及 Task Ledger 回执。

异步结果绑定完整 scope 和请求序号。筛选和选择属于 UI 状态，当前行的原始来源与任务引用保留；它们不改变工作区、任务或执行资格。普通更新使用一个有上下文的状态消息，保持现有焦点。

TaskSystem 状态和 taskNodeId 来自原 owner；没有引用显示明确的无结果状态，来源未读取、不可用或未知保留各自状态。资源摘要不在列表中轮询，选中会话后沿原 owner 按需读取。

`SessionCollaborationPanel` 的行刷新保持 DOM 列表位置，搜索和选择沿现有 `session-collaboration` UI store 恢复；打开会话或 worker 继续通过既有 Workspace 导航与原历史入口。所有自动场景标记 `driven_by: agent`。

用户于 2026-11-29 要求继续完成会话协作剩余节点，并在开发进入验收时通知。A4 已进入验收阶段；自动场景标记 `driven_by: agent`，通过状态由同候选测试回执和原 owner 证据确认。
