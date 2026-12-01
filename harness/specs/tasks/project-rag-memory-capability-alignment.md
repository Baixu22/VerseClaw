---
lifecycleStatus: active
implementationStatus: implemented
id: project-rag-memory-capability-alignment
title: 对齐记忆与经验检索的当前来源和生命周期
scenario: gateway-backend-communication
taskType: runtime-bridge
intent: 让原生记忆和已确认经验始终使用当前owner，及时结束取消等待，并保持检索结果与原文版本一致。
diffBase: a863d4f2fc494c16751bedd2dcda487e8bde773d
touchedAreas:
  - openclaw_runtime/src/memory/native-memory-source.ts
  - openclaw_runtime/src/plugins/memory-runtime.ts
  - openclaw_runtime/src/plugin-sdk/memory-host-search.ts
  - openclaw_runtime/src/context-engine/chat-knowledge-source-adapters.ts
  - openclaw_runtime/src/gateway/server-methods/role-orchestration-methods.ts
  - openclaw_runtime/packages/memory-host-sdk/src/host/types.ts
  - openclaw_runtime/packages/memory-host-sdk/src/host/qmd-process.ts
  - openclaw_runtime/extensions/memory-core/src/memory/manager-async-state.ts
  - openclaw_runtime/extensions/memory-core/src/memory/manager-embedding-ops.ts
  - openclaw_runtime/extensions/memory-core/src/memory/manager.ts
  - openclaw_runtime/extensions/memory-core/src/memory/qmd-manager.ts
  - openclaw_runtime/extensions/memory-core/src/memory/qmd-manager.cancellation.test.ts
  - openclaw_runtime/extensions/memory-core/src/memory/search-manager.ts
  - openclaw_runtime/extensions/memory-core/src/tools.shared.ts
  - openclaw_runtime/extensions/memory-core/src/tools.ts
  - openclaw_runtime/extensions/memory-core/src/memory-search-cancellation.test.ts
  - openclaw_runtime/extensions/memory-wiki/src/query.ts
  - openclaw_runtime/extensions/memory-wiki/src/gateway.ts
  - openclaw_runtime/extensions/memory-wiki/src/query.native-memory.test.ts
  - openclaw_runtime/extensions/memory-wiki/src/retrieval/plan-service.ts
  - openclaw_runtime/src/knowledge/sekb/retrieval-engine.ts
  - electron/services/knowledge-api.ts
  - electron/services/knowledge-research.ts
  - shared/knowledge/memory.ts
  - shared/knowledge/experience.ts
  - docs/dev/project-rag/MEMORY-SOURCE-CONTRACT.md
  - docs/dev/project-rag/EXPERIENCE-LANE-CONTRACT.md
  - docs/dev/project-rag/RESEARCH-CONTRACT.md
  - docs/modules/knowledge-base.md
  - tests/unit/project-rag-research-controller.test.ts
  - tests/unit/project-rag-plan-owner.test.ts
  - tests/unit/project-rag-sekb-attribution.test.ts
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
  - openclaw_runtime/extensions/memory-core/src/memory-search-cancellation.test.ts
  - openclaw_runtime/extensions/memory-core/src/memory/qmd-manager.cancellation.test.ts
  - openclaw_runtime/extensions/memory-wiki/src/query.native-memory.test.ts
  - tests/unit/project-rag-memory-domains.test.ts
  - tests/unit/project-rag-sekb-attribution.test.ts
  - openclaw_runtime/src/context-engine/project-rag-owner-adapters.test.ts
  - tests/unit/project-rag-research-controller.test.ts
  - tests/unit/project-rag-plan-owner.test.ts
expectedUserBehavior:
  - Chat的memory范围携带当前backend身份进入检索，非默认agent按当前会话选择搜索manager和可见会话。
  - 记忆slot切换或禁用后，检索和读取使用当前owner，不返回先前provider的内容。
  - 配置版本或会话在读取期间改变时返回身份失效；角色卡及经验的固定引用在会话检查后同步复读。
  - 取消原生记忆读取时及时释放本地等待，迟到正文不会进入结果。
  - Research 取消或到达期限时，Gateway 停止等待记忆与全部来源搜索，迟到候选不会触发新的 owner 复读。
  - Research 取消及 `memory_search` 取消或到达工具期限时，支持取消的远端 query embedding 客户端请求结束。
  - Research 的 memory/all 搜索使用带预算的检索入口；共享 Memory Manager 只用当前 FTS/QMD lexical 索引，不启动远端 embedding 或后台重建。
  - QMD 使用当前会话键检查查询范围。取消结束本次 QMD 或 MCPorter 查询进程。
  - 经验候选的标题、条件、操作、版本与最终读取的当前原文一致；撤回或停用后候选退出。
acceptance:
  - 复用现有MemorySearchManager、owner snapshot、SEKB store及DCS路径，不新增长期存储或默认开关。
  - slot/runtime替换、取消、来源更新/删除和会话变化保持拒绝与撤回；旧hybrid/pre-reply旁路保持退休。
  - Research 词法搜索沿用同一 owner 取消入口。取消标记拒绝同一请求的迟到搜索，Wiki 页读取与逐条原生记忆复读接收当前信号。
  - memory/all Research 请求绑定单次 4,000 token / USD 0.0125 检索预算，并回传 Provider Spend 收据；共享记忆结果明确标记 keyword-only 降级，绝不触发无收据的远端 embedding。
  - 取消的 Memory Core 搜索停止重试、恢复和结果交付。内置共享本地 embedding worker 继续处理已开始的工作，其他请求可继续使用该 worker。
  - 已取消的 QMD 查询跳过命令重试和集合修复。共享索引维护和 MCPorter daemon 独立管理其生命周期。
  - 已确认经验按任务类型、显式条件标签和正文筛选。候选检索只读原则及计数，UI 展示、DCS 保留与采用归因分别记录。
  - 用户恢复测试验收后，按新候选运行既有回归与Windows路径；本轮先完成实现及静态类型核对。
docs:
  required: true
  readmeTranslations: required
  files:
    - docs/dev/project-rag/MEMORY-SOURCE-CONTRACT.md
    - docs/dev/project-rag/EXPERIENCE-LANE-CONTRACT.md
    - docs/dev/project-rag/RESEARCH-CONTRACT.md
---

对应 TF-0978。2026-11-28 的记忆与经验能力实现从 `56f7e176a` 开发至 `49b8a583`。取消链路以 `a863d4f2f` 为基线，`b5e79b713` 接通 Gateway 和来源读取，`82529e2c7` 将取消传到内置索引和模型客户端。本次交付 QMD 会话准入、子进程取消及已确认经验只读检索。完整资格和适用性配对验收按用户安排延后。
