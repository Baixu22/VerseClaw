---
lifecycleStatus: active
implementationStatus: in_progress
id: project-rag-paired-answer-input
title: 冻结双臂答案请求并复核实际输入
scenario: gateway-backend-communication
taskType: runtime-bridge
intent: 将同模型双臂答案绑定到实际DCS消息和完整请求体，阻止输入替换或模型漂移被计入配对结果。
diffBase: 0f04944ca6bfb3cf3e517a35ae2b5a23362183dd
touchedAreas:
  - scripts/knowledge-rag-paired-answers.mjs
  - scripts/knowledge-rag-evidence-units.ts
  - scripts/lib/project-rag-paired-answers.mjs
  - scripts/lib/project-rag-paired-answers.d.mts
  - scripts/lib/project-rag-paired-dispatch.ts
  - scripts/lib/rsi-responses-provider.mjs
  - scripts/lib/rsi-responses-provider.d.mts
  - openclaw_runtime/src/agents/provider-spend-budget.ts
  - tests/unit/project-rag-paired-answers.test.ts
  - docs/dev/project-rag/EVIDENCE-UNIT-EXPERIMENTS.md
  - README*.md
  - harness/specs/tasks/project-rag-paired-answer-input.md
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
  - tests/unit/project-rag-paired-answers.test.ts
expectedUserBehavior:
  - 准备命令将同题两种包装的实际DCS消息冻结为交错请求，保存文件和请求体摘要。
  - 读回器从归档请求和原始响应重建输入、答案、模型及usage，变更输入或模型时拒绝接受。
  - 历史语料的开发请求计划与新来源族的正式质量评测保持独立身份。
  - dispatch 按批准的输入、候选、当前会话、provider 与费用上限执行冻结的请求。
acceptance:
  - 默认两臂同为相邻结构profile，固定top6、每父2、6000字符；模型固定ccs-ai/gpt-6.1-sol，两个源臂的候选和问题逐项一致。
  - 从干净候选准备，复验上下文来源候选的全部源码摘要；生成候选与上下文候选分别绑定，允许仅证据提交或新生成器提交继承相同装配源码。
  - 冻结report、context、request文件和完整plan；report内逐题摘要绑定完整context原件及来源/manifest，读回实际归档body并重新计算input/request摘要，拒绝模型、消息、参数、来源或路径替换。
  - 复用既有Responses构造与解析器，以脚本化本地回包验证；缺失usage保留未知，未完成响应不计为已完成答案。
  - 准备与两种读回均不发送远端请求。dispatch 逐条复验来源与出口授权，发出前在现有 Provider Spend 中锁定费用并保存实际请求。
  - 发送后状态未知时保留原预留和唯一请求 ID，终止运行。真实读回把逐槽请求、原始响应和费用对回账本。
docs:
  required: true
  readmeTranslations: required
  files:
    - docs/dev/project-rag/EVIDENCE-UNIT-EXPERIMENTS.md
---

对应 TF-0977 的答案输入完整性切片。沿用已冻结的 `full-v1` / `source-deduplicated-v1` 包装。当前开发用历史适配数据证明请求身份和配对完整性，正式晋级保持新来源族盲测、费用和原资格合同。
