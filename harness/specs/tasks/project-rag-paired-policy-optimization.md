---
lifecycleStatus: active
implementationStatus: in_progress
id: project-rag-paired-policy-optimization
title: 在固定预算下保留完整的最终知识证据
scenario: gateway-backend-communication
taskType: runtime-bridge
intent: 先减少重复来源元数据占用，在相同候选和预算下比较最终DCS证据，为配对答案评测提供版本化候选。
diffBase: f4eebff90e7d9fe7d4bdd1dd261ef3f00dd4f50b
touchedAreas:
  - openclaw_runtime/src/context-engine/chat-knowledge-intent.ts
  - openclaw_runtime/src/context-engine/project-rag-packing.ts
  - openclaw_runtime/src/context-engine/project-rag-packing.test.ts
  - scripts/knowledge-rag-evidence-units.ts
  - docs/dev/project-rag/**
  - docs/modules/knowledge-base.md
  - README*.md
  - harness/specs/tasks/project-rag-paired-policy-optimization.md
  - harness/specs/rules/project-rag-long-term-boundary.md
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
  - openclaw_runtime/src/context-engine/project-rag-packing.test.ts
  - openclaw_runtime/src/context-engine/chat-knowledge-intent.test.ts
  - openclaw_runtime/src/context-engine/project-rag-owner-adapters.test.ts
expectedUserBehavior:
  - 显式离线装配策略只去掉来源JSON中已经提供的owner、subjectId和revision重复展示。
  - 来源完整身份、精确范围、引用ID、片段摘要与原文继续进入同一DCS预算和保留清单。
  - 未选择策略时保持当前检索排序、提示文本和冻结默认。
acceptance:
  - 同一owner校验覆盖默认和新格式，缺失快照、撤权、过期与正文篡改均不能通过新格式进入上下文。
  - 固定6候选、每父2条与6000字符，保持准入顺序及冲突组原子性；精确预算边界、CRLF、多字节、正文摘要和二次调用清单有行为回归。
  - 保留两个旧臂，新增两种chunk profile各自的包装单因素对照；默认27条历史消息逐字复现，按实际retained manifest统计正文、包装、字节和完整支持。
  - 冻结评估摘要与源码身份，所有输出标记agent驱动；当前离线实验provider与generation请求均为0。
  - 线上晋级继续要求新来源族隔离题集、同模型双臂新答案、冻结费用和运行计划；TF-0976及原完整验收保持其条件。
docs:
  required: true
  readmeTranslations: required
  files:
    - docs/dev/project-rag/EVIDENCE-UNIT-EXPERIMENTS.md
    - docs/dev/project-rag/DCS-EVIDENCE-PACKING-CONTRACT.md
---

对应 TF-0977。本次开发切片是最终装配的重复元数据成本；两个历史发现题用于回归诊断。新格式使用显式 `source-deduplicated-v1` 标识，仅离线调用。最终答案质量、融合重排晋级与新盲测继续由同节点的配对评测合同承担。
