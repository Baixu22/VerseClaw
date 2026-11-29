---
lifecycleStatus: active
implementationStatus: in_progress
id: project-rag-evidence-unit-adaptation
title: 按原文结构合并可完整引用的短片段
scenario: gateway-backend-communication
taskType: runtime-bridge
intent: 在固定本地语料和预算下减少列表、步骤及段落碎片，同时保留精确原文和来源权限。
diffBase: d6049a58d0b05f8399fec9ba97d13a3cbb482874
touchedAreas:
  - openclaw_runtime/src/knowledge/retrieval/chunker.ts
  - openclaw_runtime/src/knowledge/retrieval/contracts.ts
  - openclaw_runtime/src/knowledge/retrieval/citation.ts
  - openclaw_runtime/src/knowledge/retrieval/chunker.test.ts
  - openclaw_runtime/packages/markdown-core/src/ir.ts
  - openclaw_runtime/packages/markdown-core/src/ir.test.ts
  - tests/unit/project-rag-evidence-units.test.ts
  - tests/unit/project-rag-citation-locator.test.ts
  - scripts/knowledge-rag-evidence-units.ts
  - docs/dev/project-rag/**
  - docs/modules/knowledge-base.md
  - README*.md
  - harness/specs/tasks/project-rag-evidence-unit-adaptation.md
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
  - tests/unit/project-rag-evidence-units.test.ts
  - tests/unit/project-rag-citation-locator.test.ts
  - openclaw_runtime/src/knowledge/retrieval/chunker.test.ts
  - openclaw_runtime/packages/markdown-core/src/ir.test.ts
expectedUserBehavior:
  - 显式离线策略可把同一小节中的连续短结构合成完整证据，引用仍回到原始字节。
  - 列表与步骤只在所属结构内合并，代码、表格、标题和引用块保持边界。
  - 未选择策略时，当前分块及其身份保持原样。
acceptance:
  - 策略版本与tokenizer进入chunk身份并通过现有SQLite读写往返；保持384/768/2400硬限和overlap0，取消和撤权仍拒绝读取。
  - CRLF、BOM、多字节、重复标题、前缀、表格、代码及否定/数值/单位有反例和精确引用复读。
  - 固定owner快照和问题，比较默认与合并策略的片段分布、原文支持和生产DCS最终保留；分别说明退化与改进。
  - 复用已有owner、FTS、DCS与评分接口；实验不发送provider请求、不改变在线默认或历史盲测身份。
docs:
  required: true
  readmeTranslations: required
  files:
    - docs/dev/project-rag/SOURCE-CHUNK-CONTRACT.md
    - docs/dev/project-rag/EVIDENCE-UNIT-EXPERIMENTS.md
---

对应 TF-0976。开发继承 TF-0975 的冻结实现；最终收口仍要求前置叶完成其原验证与集成条件。
