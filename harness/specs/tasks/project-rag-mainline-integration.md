---
lifecycleStatus: active
implementationStatus: in_progress
id: project-rag-mainline-integration
title: 将 G2 六项 RAG 开发交付接入同一主线候选
scenario: gateway-backend-communication
taskType: runtime-bridge
intent: 将 G2 检索修复、生效能力、证据单元、配对评测、记忆经验和 Research 接入同一源码候选。
diffBase: 90cf4f18755a1413efdf97f58f09015fd70a479c
touchedAreas:
  - eslint.config.mjs
  - openclaw_runtime/src/knowledge/retrieval/**
  - openclaw_runtime/tsdown.config.ts
  - openclaw_runtime/src/plugin-sdk/knowledge-retrieval.ts
  - openclaw_runtime/src/agents/provider-spend-budget.ts
  - openclaw_runtime/src/agents/embedded-agent-runner/experience-catalog-runtime.ts
  - openclaw_runtime/src/context-engine/chat-knowledge-intent.ts
  - openclaw_runtime/src/context-engine/chat-knowledge-source-adapters.ts
  - openclaw_runtime/src/context-engine/project-rag-packing*.ts
  - openclaw_runtime/src/context-engine/source-set.ts
  - openclaw_runtime/src/context-engine/source-set.test.ts
  - openclaw_runtime/src/acp/control-plane/manager.turn-runner.ts
  - openclaw_runtime/src/agents/agent-bundle-mcp-runtime.ts
  - openclaw_runtime/src/gateway/server-methods/role-orchestration-methods.ts
  - openclaw_runtime/src/knowledge/sekb/retrieval-engine.ts
  - openclaw_runtime/src/memory/native-memory-source.ts
  - openclaw_runtime/src/plugin-sdk/memory-host-search.ts
  - openclaw_runtime/src/plugins/memory-runtime.ts
  - openclaw_runtime/src/gateway/server-methods/sessions.run-control.ts
  - openclaw_runtime/src/plugins/*embedding*.ts
  - openclaw_runtime/extensions/memory-wiki/**
  - openclaw_runtime/extensions/memory-core/src/memory-search-cancellation.test.ts
  - openclaw_runtime/extensions/memory-core/src/memory/manager*.ts
  - openclaw_runtime/extensions/memory-core/src/memory/qmd-manager*.ts
  - openclaw_runtime/extensions/memory-core/src/memory-search-cancellation.test.ts
  - openclaw_runtime/extensions/memory-core/src/memory/search-manager.ts
  - openclaw_runtime/extensions/memory-core/src/tools*.ts
  - openclaw_runtime/packages/markdown-core/src/ir*.ts
  - openclaw_runtime/test/setup.extensions.ts
  - openclaw_runtime/packages/memory-host-sdk/src/host/qmd-process.ts
  - openclaw_runtime/packages/memory-host-sdk/src/host/types.ts
  - openclaw_runtime/scripts/lib/plugin-sdk-entrypoints.json
  - openclaw_runtime/test/vitest/vitest.shared.config.ts
  - openclaw_runtime/tsconfig.json
  - tsconfig.test.json
  - openclaw_runtime/pnpm-workspace.yaml
  - electron/services/knowledge*.ts
  - electron/services/project-configuration-operator.ts
  - shared/knowledge/**
  - shared/task-system/tool-policy.ts
  - shared/host-api/contract.ts
  - shared/host-api/host-action-timeouts.ts
  - shared/i18n/locales/*/knowledge.json
  - shared/i18n/locales/*/settings.json
  - src/components/settings/KnowledgeOperationsDiagnostics.tsx
  - src/components/settings/KnowledgeOperationsSettings.tsx
  - src/pages/Chat/KnowledgeResearchProgress.tsx
  - src/lib/host-api/knowledge/library.ts
  - src/lib/knowledge-research.ts
  - src/stores/session-collaboration.ts
  - tests/unit/project-rag-*.test.ts
  - tests/unit/knowledge-source-set-answer.test.ts
  - tests/unit/session-task-review-fixes.test.ts
  - tests/unit/chat-api-workspace-fingerprint.test.ts
  - tests/unit/execution-migration-process.test.ts
  - tests/unit/project-configuration-operator.test.ts
  - tests/unit/session-collaboration-boundary-retention.test.ts
  - tests/unit/runtime-memory-interleaved-read-write.test.ts
  - tests/unit/runtime-memory-long-conversation-real.test.ts
  - tests/unit/runtime-memory-persistence.test.ts
  - tests/unit/runtime-memory-read-hydration-limited-production-opt-in-readiness.test.ts
  - tests/unit/runtime-memory-read-hydration-shadow-command.test.ts
  - tests/unit/runtime-memory-write-path-semantic-real.test.ts
  - tests/unit/host-action-timeouts.test.ts
  - tests/unit/knowledge-evidence-qa.test.ts
  - tests/unit/knowledge-operations-settings.test.tsx
  - tests/e2e/project-rag-*.spec.ts
  - scripts/knowledge-rag-*
  - scripts/lib/project-rag-*
  - scripts/lib/rsi-responses-provider.d.mts
  - scripts/lib/rsi-responses-provider.mjs
  - scripts/build-rag-policy-verifier.mjs
  - scripts/build-openclaw-runtime.mjs
  - scripts/bundle-openclaw-runtime.mjs
  - scripts/download-bundled-node.mjs
  - scripts/verify-bundled-node.mjs
  - harness/specs/fixtures/project-rag/**
  - harness/specs/tasks/project-rag-*.md
  - harness/specs/rules/knowledge-source-set-read-admission.md
  - harness/specs/rules/project-rag-long-term-boundary.md
  - docs/dev/project-rag/**
  - docs/modules/knowledge-base.md
  - README*.md
  - scripts/repository-artifacts.json
  - .gitignore
requiredProfiles:
  - fast
  - comms
requiredRules:
  - contract-first-boundary
  - backend-communication-boundary
  - project-rag-long-term-boundary
  - knowledge-source-set-read-admission
requiredTests:
  - tests/unit/project-rag-rerank-provider.test.ts
  - tests/unit/project-rag-plan-owner.test.ts
  - tests/unit/project-rag-plan-fusion.test.ts
  - tests/unit/project-rag-research-controller.test.ts
  - tests/unit/project-rag-operations-status.test.ts
  - tests/unit/project-rag-evidence-units.test.ts
  - tests/unit/knowledge-source-set-answer.test.ts
  - tests/unit/project-rag-corpus-integrity.test.ts
  - tests/unit/session-task-review-fixes.test.ts
  - tests/unit/chat-api-workspace-fingerprint.test.ts
  - tests/unit/execution-migration-process.test.ts
  - tests/unit/project-configuration-operator.test.ts
  - tests/unit/session-collaboration-boundary-retention.test.ts
  - openclaw_runtime/src/acp/control-plane/manager.recovery.flow.test.ts
  - openclaw_runtime/src/agents/agent-bundle-mcp-runtime.test.ts
  - tests/unit/runtime-memory-interleaved-read-write.test.ts
  - tests/unit/runtime-memory-long-conversation-real.test.ts
  - tests/unit/runtime-memory-persistence.test.ts
  - tests/unit/runtime-memory-read-hydration-limited-production-opt-in-readiness.test.ts
  - tests/unit/runtime-memory-read-hydration-shadow-command.test.ts
  - tests/unit/runtime-memory-write-path-semantic-real.test.ts
  - tests/unit/project-rag-paired-answers.test.ts
  - tests/unit/project-rag-sekb-attribution.test.ts
  - openclaw_runtime/extensions/memory-core/src/memory/qmd-manager.cancellation.test.ts
  - openclaw_runtime/extensions/memory-wiki/src/query.native-memory.test.ts
  - openclaw_runtime/src/context-engine/source-set.test.ts
  - tests/e2e/project-rag-settings-operations.spec.ts
  - tests/e2e/project-rag-research.spec.ts
expectedUserBehavior:
  - 查询期间失去读取权限的来源退出当前候选。
  - 同 namespace/subject 的不同 authority 保持独立，owner 拒绝只屏蔽对应来源身份。
  - 只读代码关系查询不申请 Task Scope 写入准入。
  - 取消、替换或禁用模型后，旧请求停止发送并丢弃迟到结果。
  - 多轮检索给出可核对的证据支持与费用状态。
  - 部分问题有冲突时保留其他已获支持的问题，并继续显示未解决的缺口。
  - 知识设置读回当前工作区的有效检索能力，Research 步骤关联实际 DCS 保留证据。
acceptance:
  - 重排成功、失败、缺少模型、超时和撤权都有明确结果。原始来源及兄弟片段一同接受复验。
  - 预算、语义支持及最终保留源在对应集成路径有效，查询、语料、成本与来源的读回绑定候选。
  - 代码与定向回归对齐 G2 来源提交并通过当前候选的 Harness 和通信检查。
docs:
  required: true
  readmeTranslations: required
  files:
    - docs/dev/project-rag/OPTIMIZATION-20261126.md
    - docs/dev/project-rag/RAG-MATURITY-AUDIT-20261129.md
    - docs/dev/project-rag/RESEARCH-CONTRACT.md
---

对应 TF-0974。集成范围包含 TF-0975 至 TF-0979 各自的开发交付，逐项行为和评测仍以各节点的任务规范为准。主线合入与 G2 的 Windows 完整验收分别按同候选的磁盘产物记录。

集成前置修复使用现有 `normalizeRunScope` 构造会话协作收据的 RunId，覆盖 `sessions.run-control.ts`，并随本候选执行类型检查。
