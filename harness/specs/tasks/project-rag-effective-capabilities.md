---
lifecycleStatus: active
implementationStatus: in_progress
id: project-rag-effective-capabilities
title: 显示当前工作区的实际检索组件与请求证据
scenario: gateway-backend-communication
taskType: runtime-bridge
intent: 在现有知识运维入口区分保存配置、运行组件和最近请求，暴露可定位的降级原因。
diffBase: ffcf8da85b7b1508a64eb09b740150f53ce2be90
touchedAreas:
  - shared/knowledge/operations.ts
  - shared/knowledge/observability.ts
  - shared/i18n/locales/*/settings.json
  - openclaw_runtime/extensions/memory-wiki/src/gateway.ts
  - openclaw_runtime/extensions/memory-wiki/src/retrieval/vector-service.ts
  - openclaw_runtime/extensions/memory-wiki/src/retrieval/observability-service.ts
  - openclaw_runtime/src/gateway/server-methods/sessions.run-control.ts
  - src/components/settings/KnowledgeOperations*.tsx
  - tests/unit/project-rag-operations-status.test.ts
  - tests/unit/project-rag-vector-service.test.ts
  - tests/unit/knowledge-operations-settings.test.tsx
  - tests/e2e/project-rag-settings-operations.spec.ts
  - tests/unit/identity-scope.test.ts
  - tests/unit/session-collaboration-message-envelope.test.ts
  - docs/dev/project-rag/**
  - docs/modules/knowledge-base.md
  - README*.md
  - harness/specs/tasks/project-rag-effective-capabilities.md
  - harness/specs/fixtures/project-rag/**
requiredProfiles:
  - fast
  - comms
requiredRules:
  - contract-first-boundary
  - backend-communication-boundary
  - project-rag-long-term-boundary
  - knowledge-source-set-read-admission
requiredTests:
  - tests/unit/identity-scope.test.ts
  - tests/unit/session-collaboration-message-envelope.test.ts
  - tests/unit/project-rag-operations-status.test.ts
  - tests/unit/project-rag-vector-service.test.ts
  - tests/unit/knowledge-operations-settings.test.tsx
  - tests/e2e/project-rag-settings-operations.spec.ts
expectedUserBehavior:
  - 知识运维显示当前 owner 的 embedding、向量索引、重排状态及安全原因。
  - 详情显示已保存方案、模型、维度、空间和当前代际；重排配置不充当实际调用成功。
  - 最近请求显示其实际路径、降级、多个来源域和最终 DCS 保留数，未知值明确显示。
  - 切换工作区或会话后，旧能力和请求回执不会进入新视图。
  - 空 owner 来源库保持 enabled 且 generation 为空；不得据此报告 ready 或伪造来源。
acceptance:
  - vector ready 必须存在当前 embedding space 的活跃代际，状态异常只返回安全原因码。
  - local 方案可独立于可选远端组件工作；读取组件状态失败时只显示安全原因码，quality/research 缺少对应代际时显示降级。
  - 逐项记录配置、运行能力与同 namespace/workspace/session 的历史请求证据；有效空代际、迟到响应、读取失败和恢复有回归。
  - 四语、Host、类型、lint、通信回放和现有 Electron 运维旅程验证当前候选。
docs:
  required: true
  readmeTranslations: required
  files:
    - docs/dev/project-rag/CONFIG-OPERATIONS-CONTRACT.md
    - docs/modules/knowledge-base.md
---

对应 TF-0975。开发继承 TF-0974 的冻结实现；最终收口仍要求前置节点完成 Windows 验证与主线集成。

定向类型检查触达的主线前置修复：会话协作回执使用既有 normalizeRunScope 校验并构造运行身份，保留原目标 scope；独立提交便于其他工作树复用。
