---
lifecycleStatus: active
implementationStatus: implemented
id: project-rag-research-trace-binding
title: 关联 Research 查询、来源与最终保留证据
scenario: gateway-backend-communication
taskType: runtime-bridge
programKey: RAG-16
intent: 让每一轮 Research 查询都能回读其来源、检索路径、支持判断与 DCS 保留结果。
diffBase: 7e825c6fd76d1a0394f15e89bb6e9c50b57990e9
touchedAreas:
  - openclaw_runtime/src/knowledge/retrieval/research.ts
  - electron/services/knowledge-research.ts
  - shared/knowledge/research.ts
  - docs/dev/project-rag/RESEARCH-CONTRACT.md
  - README.md
  - README.zh-CN.md
  - README.ja-JP.md
  - README.ru-RU.md
  - tests/unit/project-rag-research-controller.test.ts
  - tests/e2e/project-rag-research.spec.ts
  - src/pages/Chat/KnowledgeResearchProgress.tsx
  - shared/i18n/locales/en/knowledge.json
  - shared/i18n/locales/ja/knowledge.json
  - shared/i18n/locales/ru/knowledge.json
  - shared/i18n/locales/zh/knowledge.json
  - harness/specs/tasks/project-rag-research-trace-binding.md
  - openclaw_runtime/scripts/lib/plugin-sdk-entrypoints.json
  - openclaw_runtime/test/vitest/vitest.shared.config.ts
  - openclaw_runtime/tsconfig.json
requiredProfiles:
  - fast
  - comms
  - e2e
requiredRules:
  - contract-first-boundary
  - backend-communication-boundary
  - knowledge-source-set-read-admission
  - project-rag-long-term-boundary
  - docs-sync
requiredTests:
  - tests/unit/project-rag-research-controller.test.ts
plannedTests:
  - tests/unit/project-rag-research-controller.test.ts
plannedE2E:
  - tests/e2e/project-rag-research.spec.ts
expectedUserBehavior:
  - Research 结果可将每条查询与新发现的来源、检索回执、支持判断和最终保留状态关联起来。
  - 可信词法证据覆盖问题并通过独立支持判断时，可选排序组件的降级记录在逐跳检索诊断中，回答可完整交付。
acceptance:
  - ResearchStep/v1 以可选的版本化 trace 扩展，原有累计 sourceIds 字段语义保持不变。
  - 每条 trace 记录查询来源类型、必要的父轮次或父来源、该查询新增来源及逐轮检索路径和退化原因。
  - DCS manifest turn ID、最终保留的来源、语义支持判定、缺口快照与终止原因可关联到对应步骤。
  - Chat Research 进度面板可以展开逐跳诊断，并以完整四语文案显示父来源、来源、检索计划和 generation、通道回执与退化、支持状态及 DCS 留存。
  - owner 或来源身份变化时，清除与证据一同失效的 trace；已完成步骤在普通取消时继续保留。
  - trace 只保留用于诊断的结构化元数据，不复制原始来源正文或模型提示。
  - 定向单测覆盖请求、来源链接、来源新增、DCS 保留、支持判定与终止原因的关联。
  - 正常的可选降级保留 Gateway 的 partial 回执和原因。未知退化、配置中的索引不可用、owner 校验失败和通道取消维持缺口。
docs:
  required: true
  readmeTranslations: required
  files:
    - docs/dev/project-rag/RESEARCH-CONTRACT.md
    - README.md
    - README.zh-CN.md
    - README.ja-JP.md
---

对应 TF-0979 的 Research 逐跳追踪与降级处理。逐跳追踪从 `49b8a583` 开发。本次基于 `7e825c6fd` 修复最终回答的状态，继续使用既有 owner 准入、检索入口、模型预算和 DCS 装配。
