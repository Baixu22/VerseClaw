# C11 · TF-1012 后端能力驱动上下文策略验收报告

- 源码候选：`3e7683e200640b59a2804cf6d993d78d91e52096`（tree `889ea9ea51b7de6c223e4fb9ef1b171a733c890b`）
- 任务节点：`TF-1012`（父节点 `TF-0967` / C11）
- 执行身份：`driven_by: agent`，`actor: codex/autonomy-c11-01a22829`
- 独立审查与验收模型：`ccs-ai/gpt-6.1-sol`

## 交付要点

- 新增统一策略解析模块 `openclaw_runtime/src/context-engine/backend-capability-policy.ts`，覆盖 `host-editable`、`native-compaction`、`opaque` 与 `unknown` 四类后端，拒绝未声明压缩能力的 native harness 被误判为压缩 owner。
- `shared/types/session-effective-policy.ts` 与 `openclaw_runtime/src/gateway/session-effective-policy.ts` 投影只读 `contextPolicy` 并与 `compatibility` 行保持一致：已注册但未声明 `compact()` 的 native harness（含 `codex`）不再报告 `manual-compaction: effective`，同时读回真实注册的 `ContextEngine` owner、已解析 `ownsCompaction` 与隔离状态。
- `openclaw_runtime/src/agents/harness/context-engine-lifecycle.ts` 与 `openclaw_runtime/src/context-engine/context-orchestrator.ts` 在模型切换、能力代次变化与多模态材料出现时重算预算和可用操作，使旧缓存失效，并阻止同一会话同时运行两个 compaction owner。
- 缺失 wire 时 `appliedOnWire: null`，缺失或未结算 usage 时 `tokens: null`、`costUsd: null`；绝不凭模型名推断 native 能力。
- `openclaw_runtime/src/context-engine/registry.ts` 在插件加载失败、契约非法、运行抛出或 `assemble()` 返回非法结构时隔离并回退至 `legacy`（`compact()` 与 `prepareSubagentSpawn()` 首次失败立即记入隔离并向上抛错，后续调用统一回退 `legacy`；`owner: core`，`permissionExpanded: false`）；按后端设置 `policyDisabled` 时跳过多模态预算扣减与策略过滤，保留原有原生能力与 fallback。

## 历史审查与首次验收记录（保留）

- 独立静态审查 r1（Linnaeus，`ccs-ai/gpt-6.1-sol`）：提出 4 项问题（2 P1、2 P2），已于 `bce70a8f4` 修复。
- 独立验收 r1（Gauss，`ccs-ai/gpt-6.1-sol`，候选 `bce70a8f4`）：返回 **FAIL**，指出 `buildBackendCompatibilityRows` 仍对无 `compact()` 的已注册 `codex` harness 输出 `manual-compaction: effective` 且缺少 `prepareSubagentSpawn()` 单独回归测试。两项均已在候选 `3e7683e20` 修复并补齐测试与矩阵原件。

## r2 验证结果

- 根仓库定向单测：3 文件 26/26 通过（含 11 项 C11 能力矩阵/降级/回退/兼容性用例）。
- Runtime 定向单测：2 文件 25/25 通过（`context-orchestrator` 与 `context-candidate`）。
- 相邻回归（A5/C06）：2 文件 46/46 通过（`autonomy-host-readiness` 与 `autonomy-context-model-call`）。
- 静态与契约门禁：`tsconfig.node.json` 0 错误、本次触及 TS 文件在 `tsconfig.test.json` 与 `openclaw_runtime/tsconfig.json` 中 0 错误；`contract:check`、`comms:replay`、`comms:compare`、`check-no-bom`、ESLint 与 `harness validate` 全部通过。
