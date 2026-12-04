---
id: knowledge-source-set-read-admission
title: Source selection preserves owner admission policy
type: ai-coding-rule
appliesTo:
  - gateway-backend-communication
pathPatterns:
  - electron/services/knowledge-source-set-answer.ts
  - electron/services/knowledge-api.ts
  - openclaw_runtime/src/context-engine/source-set.ts
  - openclaw_runtime/src/context-engine/source-set.test.ts
requiredTests:
  - tests/unit/knowledge-source-set-answer.test.ts
  - tests/unit/knowledge-api.test.ts
---

Explicit Source Set selection does not authorize a rejected source. Lexical,
semantic, and Studio paths must use the existing SourceSet admission rules before
source text enters an answer or an embedding batch. Do not replace owner status,
trust, revision, permissions, or freshness with stronger synthesized values.

Preserve supplied version pins, return owner-bound read-range citations, and
disclose rejections, known conflicts, truncation, and unknown freshness. An empty
admitted set remains empty after every fallback. Source excerpts alone are a
partial response and must not acquire a numeric answer-confidence score.

Propagate a same-query owner denial across spans of that source using its full
SourceRef identity: schema, domain, authority, namespace, and subject. A matching
namespace and subject from another authority remains an independent source.

Source reads and artifact generation do not confer apply authority. Keep the
existing review and apply boundary and label verification as agent-driven.

Health audits enumerate through the owner-admitted catalog. Workspace and Source Set reports bind to the captured workspace, session and source-set revision. Each document read revalidates its owner version pin. Excluded or unreadable entries do not enter findings or coverage, and report reads do not rerun checks or change source records.


## Bot 资料管理节点的独立验收与交付

适用于知识库 Bot 的受托资料管理节点。开发以来源可追溯、对象级委托和实际 owner 副作用为核心，沿现有 Knowledge API 与治理执行器推进。

- 来源集编目验收必须回读首次/重复/冲突回执、集合 revision/content digest、前后成员及底层来源摘要；同键异内容、并发旧版本、索引缺失/损坏、未受托与撤销后请求分别验证。
- 委托核验位于真实写入边界，重放或冲突详情不得泄露已撤权对象。集合成员操作只改引用。草稿/候选生成、Steward 审阅与正式知识应用分别取得原 owner 的版本和回执。
- 持续维护验证撤销、取消、迟到结果和逐项部分失败恢复；UI 旅程同时核对持久副作用与可见保存/冲突结果。检索质量和容量专项按其独立合同消费证据。
- 每节点完成开发和必需自检后，使用独立星驰子代理验收：`model: "ccs-ai/gpt-6.1-sol"`、`fork_turns: "none"`。传递节点合同、精确候选、写集和原始回执；验收须逐条给出证据与 PASS/未通过结论，修复后按新候选复验，重试不换模型。
- PASS 且必需门禁完整后立即提交并安全合入实际本地 main；合并解决改变验收源码时先补回归和同模型复验。回读主线提交、来源/候选对应关系及副作用证据后，按权限更新 Task Forest 并 validate/export，再推进下一节点。
