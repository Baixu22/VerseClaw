---
lifecycleStatus: active
implementationStatus: implemented
id: project-rag-memory-capability-alignment
title: 对齐记忆与经验检索的当前来源和生命周期
scenario: gateway-backend-communication
taskType: runtime-bridge
intent: 让原生记忆和已确认经验始终使用当前owner，及时结束取消等待，并保持检索结果与原文版本一致。
diffBase: 56f7e176a1d6470133415606d3e57bdcff6351d4
touchedAreas:
  - openclaw_runtime/src/memory/native-memory-source.ts
  - openclaw_runtime/src/plugins/memory-runtime.ts
  - openclaw_runtime/src/plugin-sdk/memory-host-search.ts
  - openclaw_runtime/src/context-engine/chat-knowledge-source-adapters.ts
  - openclaw_runtime/src/gateway/server-methods/role-orchestration-methods.ts
  - openclaw_runtime/extensions/memory-wiki/src/query.ts
  - openclaw_runtime/extensions/memory-wiki/src/gateway.ts
  - openclaw_runtime/extensions/memory-wiki/src/query.native-memory.test.ts
  - electron/services/knowledge-api.ts
  - shared/knowledge/memory.ts
  - shared/knowledge/experience.ts
  - docs/dev/project-rag/MEMORY-SOURCE-CONTRACT.md
  - docs/dev/project-rag/EXPERIENCE-LANE-CONTRACT.md
  - docs/modules/knowledge-base.md
  - README*.md
  - harness/specs/tasks/project-rag-memory-capability-alignment.md
requiredProfiles:
  - fast
  - comms
requiredRules:
  - contract-first-boundary
  - backend-communication-boundary
  - project-rag-long-term-boundary
  - knowledge-source-set-read-admission
requiredTests:
  - openclaw_runtime/extensions/memory-wiki/src/query.native-memory.test.ts
  - tests/unit/project-rag-memory-domains.test.ts
  - tests/unit/project-rag-sekb-attribution.test.ts
  - openclaw_runtime/src/context-engine/project-rag-owner-adapters.test.ts
expectedUserBehavior:
  - Chat的memory范围携带当前backend身份进入检索，非默认agent按当前会话选择搜索manager和可见会话。
  - 记忆slot切换或禁用后，检索和读取使用当前owner，不返回先前provider的内容。
  - 配置版本或会话在读取期间改变时返回身份失效；角色卡及经验的固定引用在会话检查后同步复读。
  - 取消原生记忆读取时及时释放本地等待，迟到正文不会进入结果。
  - 经验候选的标题、条件、操作、版本与最终读取的当前原文一致；撤回或停用后候选退出。
acceptance:
  - 复用现有MemorySearchManager、owner snapshot、SEKB store及DCS路径，不新增长期存储或默认开关。
  - slot/runtime替换、取消、来源更新/删除和会话变化保持拒绝与撤回；旧hybrid/pre-reply旁路保持退休。
  - 只读检索不改变canonical内容，UI展示、DCS保留与采用归因继续分别记录。
  - 用户恢复测试验收后，按新候选运行既有回归与Windows路径；本轮先完成实现及静态类型核对。
docs:
  required: true
  readmeTranslations: required
  files:
    - docs/dev/project-rag/MEMORY-SOURCE-CONTRACT.md
    - docs/dev/project-rag/EXPERIENCE-LANE-CONTRACT.md
---

对应TF-0978。用户于2026-11-28要求先完成基本开发，测试验收暂缓；已撤销本会话三项待执行任务。前置叶源码继承自56f7e176a，完整资格条件保留在原节点；开发期间只做必要的源码、语法与类型核对。
