---
lifecycleStatus: active
id: autonomy-context-c09-main-integration
title: 验收请求归因与四臂目录并集成到主线
scenario: gateway-backend-communication
taskType: runtime-bridge
diffBase: f249ac29ec947fda7daf9f81b9e459cd085701f1
intent: 在主线候选复验TF-1000和TF-1001，保留必需的C01至C06来源并由独立子代理验收。
touchedAreas:
  - .gitattributes
  - README.ja-JP.md
  - README.md
  - README.ru-RU.md
  - README.zh-CN.md
  - docs/dev/durable-task-system/DESIGN.md
  - docs/modules/context-and-memory.md
  - docs/modules/multi-agent-and-tasks.md
  - electron/services/chat-api.ts
  - electron/services/session-cascade-delete.ts
  - electron/services/sessions-api.ts
  - electron/services/task-ledger-service.ts
  - electron/services/task-system-service.ts
  - electron/services/workspaces-api.ts
  - electron/utils/session-files.ts
  - harness/specs/fixtures/autonomy-context-system/**
  - harness/specs/guides/autonomy-context-system-design.md
  - harness/specs/rules/autonomy-context-system-contract.md
  - harness/specs/rules/durable-task-system-boundary.md
  - harness/specs/rules/rsi-experience-attribution-boundary.md
  - harness/specs/scenarios/autonomy-context-system.md
  - harness/specs/scenarios/durable-task-system.md
  - harness/specs/tasks/autonomy-context-baseline.md
  - harness/specs/tasks/autonomy-context-c02-integration.md
  - harness/specs/tasks/autonomy-context-c02.md
  - harness/specs/tasks/autonomy-context-c03-c05-integration.md
  - harness/specs/tasks/autonomy-context-c03.md
  - harness/specs/tasks/autonomy-context-c04.md
  - harness/specs/tasks/autonomy-context-c05-view.md
  - harness/specs/tasks/autonomy-context-c05.md
  - harness/specs/tasks/autonomy-context-c06.md
  - harness/specs/tasks/autonomy-context-c09-main-integration.md
  - harness/specs/tasks/autonomy-context-c09.md
  - harness/specs/tasks/autonomy-context-c10.md
  - harness/specs/tasks/autonomy-context-c13.md
  - harness/specs/tasks/autonomy-context-system-plan.md
  - harness/specs/tasks/autonomy-context-task-integration.md
  - harness/specs/tasks/autoresearch-context-development-plan.md
  - harness/specs/tasks/session-task-review-fixes-20261125.md
  - openclaw_runtime/package.json
  - openclaw_runtime/packages/agent-core/src/harness/compaction/compression-artifact.ts
  - openclaw_runtime/scripts/lib/plugin-sdk-doc-metadata.ts
  - openclaw_runtime/scripts/lib/plugin-sdk-entrypoints.json
  - openclaw_runtime/src/agents/agent-hooks/compaction-addressability.ts
  - openclaw_runtime/src/agents/agent-tools.ts
  - openclaw_runtime/src/agents/embedded-agent-runner/compact.ts
  - openclaw_runtime/src/agents/embedded-agent-runner/context-working-view-runtime.ts
  - openclaw_runtime/src/agents/embedded-agent-runner/dcs-extension-deps.ts
  - openclaw_runtime/src/agents/embedded-agent-runner/experience-catalog-runtime.ts
  - openclaw_runtime/src/agents/embedded-agent-runner/extensions.ts
  - openclaw_runtime/src/agents/embedded-agent-runner/prompt-cache-observability.ts
  - openclaw_runtime/src/agents/embedded-agent-runner/run.ts
  - openclaw_runtime/src/agents/embedded-agent-runner/run/attempt.session-lock.ts
  - openclaw_runtime/src/agents/embedded-agent-runner/run/attempt.ts
  - openclaw_runtime/src/agents/embedded-agent-runner/run/params.ts
  - openclaw_runtime/src/agents/embedded-agent-runner/sekb-runtime.ts
  - openclaw_runtime/src/agents/execution-task-barrier.ts
  - openclaw_runtime/src/agents/loop-context-pack.ts
  - openclaw_runtime/src/agents/openai-transport-stream.ts
  - openclaw_runtime/src/agents/provider-transport-fetch.ts
  - openclaw_runtime/src/agents/session-task-scope.ts
  - openclaw_runtime/src/agents/session-write-lock.ts
  - openclaw_runtime/src/agents/sessions/extensions/runner.ts
  - openclaw_runtime/src/agents/sessions/session-manager.ts
  - openclaw_runtime/src/agents/tool-mutation.test.ts
  - openclaw_runtime/src/agents/tool-mutation.ts
  - openclaw_runtime/src/agents/tools/context-agent-tools.ts
  - openclaw_runtime/src/agents/tools/persistent-task-tool.ts
  - openclaw_runtime/src/agents/transport-stream-shared.ts
  - openclaw_runtime/src/agents/usage.ts
  - openclaw_runtime/src/agents/workspace.ts
  - openclaw_runtime/src/config/runtime-feature-leaves.ts
  - openclaw_runtime/src/config/schema.help.ts
  - openclaw_runtime/src/config/schema.labels.ts
  - openclaw_runtime/src/config/types.openclaw.ts
  - openclaw_runtime/src/config/zod-schema.ts
  - openclaw_runtime/src/context-engine/block-store.ts
  - openclaw_runtime/src/context-engine/block.ts
  - openclaw_runtime/src/context-engine/context-candidate.ts
  - openclaw_runtime/src/context-engine/context-final-snapshot.ts
  - openclaw_runtime/src/context-engine/context-folding/expand.ts
  - openclaw_runtime/src/context-engine/context-gap-recovery.ts
  - openclaw_runtime/src/context-engine/context-maintenance-budget.ts
  - openclaw_runtime/src/context-engine/context-orchestrator.ts
  - openclaw_runtime/src/context-engine/context-update-store.ts
  - openclaw_runtime/src/context-engine/context-update.ts
  - openclaw_runtime/src/context-engine/context-working-view-projection.ts
  - openclaw_runtime/src/context-engine/context-working-view-recovery.ts
  - openclaw_runtime/src/context-engine/context-working-view-request.ts
  - openclaw_runtime/src/context-engine/experience-request.ts
  - openclaw_runtime/src/context-engine/prompt-contribution-authority.ts
  - openclaw_runtime/src/context-engine/rc03-seal-hook.ts
  - openclaw_runtime/src/context-engine/registry/context-item-registry.ts
  - openclaw_runtime/src/context-engine/turn-injection-budget.ts
  - openclaw_runtime/src/gateway/server-methods/role-orchestration-methods.ts
  - openclaw_runtime/src/gateway/server-methods/session-task-scope.ts
  - openclaw_runtime/src/infra/net/fetch-guard.ts
  - openclaw_runtime/src/knowledge/sekb/experience-block-bridge.ts
  - openclaw_runtime/src/knowledge/sekb/experience-cooldown.ts
  - openclaw_runtime/src/knowledge/sekb/harness-integration.ts
  - openclaw_runtime/src/knowledge/sekb/knowledge-store.ts
  - openclaw_runtime/src/knowledge/sekb/types.ts
  - openclaw_runtime/src/state/openclaw-state-db.generated.d.ts
  - openclaw_runtime/src/state/openclaw-state-schema.generated.ts
  - openclaw_runtime/src/state/openclaw-state-schema.sql
  - openclaw_runtime/test/vitest/vitest.shared.config.ts
  - scripts/experience-live-case.mts
  - scripts/lib/experience-live-evidence.mjs
  - scripts/replay-experience-catalog-arms.ts
  - scripts/replay-experience-selection.mjs
  - scripts/run-experience-live-matrix.mjs
  - scripts/run-experience-request-matrix.mjs
  - scripts/session_task_serial_validation.py
  - scripts/session_task_serial_validation_test.py
  - scripts/verify-autonomy-context-baseline.mjs
  - shared/host-api/contract.ts
  - shared/knowledge/experience.ts
  - shared/long-session-continuity.ts
  - shared/long-session-paired-evaluation.ts
  - shared/session-task-scope.ts
  - shared/task-ledger-working-context.ts
  - shared/task-system/context-authority.ts
  - shared/task-system/context-readback.ts
  - shared/task-system/runtime.ts
  - shared/task-system/store.ts
  - shared/task-system/tool-policy.ts
  - shared/types/context-item.ts
  - shared/types/workspace.ts
  - src/pages/Chat/index.tsx
  - src/pages/TaskLedger/ManagedTasks.tsx
  - src/stores/chat.ts
  - tests/e2e/long-session-continuity-context.spec.ts
  - tests/e2e/long-session-lifecycle-faults.spec.ts
  - tests/e2e/session-task-review-fixes.spec.ts
  - tests/unit/autonomy-context-baseline.test.ts
  - tests/unit/autonomy-context-experience-catalog-runtime.test.ts
  - tests/unit/autonomy-context-experience-request.test.ts
  - tests/unit/autonomy-context-experience-selection.test.ts
  - tests/unit/autonomy-context-gap-recovery.test.ts
  - tests/unit/autonomy-context-maintenance.test.ts
  - tests/unit/autonomy-context-model-call.test.ts
  - tests/unit/autonomy-context-permission.test.ts
  - tests/unit/autonomy-context-runtime-loop.test.ts
  - tests/unit/autonomy-context-sdk-integration.test.ts
  - tests/unit/autonomy-context-semantic-state.test.ts
  - tests/unit/autonomy-context-transcript-update.test.ts
  - tests/unit/autonomy-context-update.test.ts
  - tests/unit/autonomy-context-working-view-recovery.test.ts
  - tests/unit/chat-pending-message-queue.test.ts
  - tests/unit/chat-store-history-retry.test.ts
  - tests/unit/compression-artifact.test.ts
  - tests/unit/deepseek-prompt-cache-runtime.test.ts
  - tests/unit/experience-live-evidence.test.ts
  - tests/unit/experience-request-matrix.test.ts
  - tests/unit/fixtures/autonomy-context-baseline.v2.json
  - tests/unit/fixtures/autonomy-context-c02-predecessor.json
  - tests/unit/fixtures/context-readback-process.mjs
  - tests/unit/fixtures/context-working-view-checks.ts
  - tests/unit/long-session-continuity-context.test.ts
  - tests/unit/project-rag-sekb-attribution.test.ts
  - tests/unit/prompt-cache-hit-rate.test.ts
  - tests/unit/r0-2-sessions-delete-fail.test.ts
  - tests/unit/rsi-adoption-attribution.test.ts
  - tests/unit/session-lifecycle-tail.test.ts
  - tests/unit/session-task-review-fixes.test.ts
  - tests/unit/session-task-scope-completion.test.ts
  - tests/unit/session-task-state-guidance.test.tsx
  - tests/unit/session-task-workspace-bootstrap.test.ts
  - tests/unit/tf0447-prompt-cache-benchmark.test.ts
requiredRules:
  - autonomy-context-system-contract
  - backend-communication-boundary
  - api-client-transport-policy
  - comms-regression
  - identity-scope-boundary
  - context-family-boundary
  - rsi-experience-attribution-boundary
  - disk-temp-policy
  - repository-artifact-retention
  - task-forest-autoclose-and-roles
  - docs-sync
requiredProfiles:
  - fast
  - comms
expectedUserBehavior:
  - 按任务、运行、检查点、尝试、请求及经验版本回读提供、最终保留、实际暴露、采用及独立评分。
requiredTests:
  - node scripts/run-experience-request-matrix.mjs --output-dir artifacts/experience-request-matrix-main
  - node node_modules/vitest/vitest.mjs run tests/unit/experience-request-matrix.test.ts tests/unit/autonomy-context-experience-selection.test.ts tests/unit/autonomy-context-experience-catalog-runtime.test.ts tests/unit/experience-live-evidence.test.ts tests/unit/deepseek-prompt-cache-runtime.test.ts tests/unit/rsi-adoption-attribution.test.ts tests/unit/project-rag-sekb-attribution.test.ts --maxWorkers=1 --no-file-parallelism
  - node node_modules/vitest/vitest.mjs run tests/unit/autonomy-context-runtime-loop.test.ts tests/unit/autonomy-context-permission.test.ts tests/unit/autonomy-context-working-view-recovery.test.ts tests/unit/session-task-review-fixes.test.ts tests/unit/session-task-workspace-bootstrap.test.ts tests/unit/chat-pending-message-queue.test.ts tests/unit/session-task-state-guidance.test.tsx tests/unit/session-task-scope-completion.test.ts --maxWorkers=1 --no-file-parallelism
  - pnpm run build:vite
  - node node_modules/@playwright/test/cli.js test tests/e2e/session-task-review-fixes.spec.ts --workers=1 --retries=0
  - pnpm run comms:replay
  - pnpm run comms:compare
  - node harness/src/cli.mjs validate --spec harness/specs/tasks/autonomy-context-c09-main-integration.md
acceptance:
  - TF-1000原两项标准逐项映射到冻结候选的请求矩阵、原owner回执、文件评分与版本/重放负控。
  - TF-1001原两项标准逐项映射到四臂目录、种子及长度配对、真实usage和过期/撤销/越域负控。
  - 先前真实模型采集保留原候选身份；新候选验证运行路径与投影变化，并明确继承依据。
  - C01至C06必需依赖保留原接受证据，组合运行和Windows构建/Electron在本候选复验。
  - 指定ccs-ai/gpt-6.1-sol子代理回读同候选代码和磁盘产物，明确PASS后合并主线并记录节点状态。
docs:
  required: true
  readmeTranslations: required
  files:
    - README.md
    - README.zh-CN.md
    - README.ja-JP.md
    - README.ru-RU.md
---

本次从主线 f249ac29 集成请求归因与目录分支 1e7b62998 及其必要依赖。前置实现及历史证据继续按原规格解释；本规格覆盖合并差异的组合检查。C10/C13后续实现留在原开发工作树。

TF-1000/TF-1001按C09前两项机制标准判决，C13统计收益使用自身冻结计划。旧证据不重签。新的阶段报告区分提供、最终保留与传输暴露，实际模型usage和脚本provider计数分别保存。依赖复用沿现有安装目录，验证临时产物写D盘。

主线工作目录的既有修改和删除须保留；集成先在隔离工作树完成并绑定提交及文件摘要，再由独立验收决定是否推进主线。

