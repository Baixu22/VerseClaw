---
id: chat-composer-model-context-polish-20261125
title: 模型强度卡片与真实上下文来源统一优化
lifecycleStatus: active
scenario: gateway-backend-communication
scenarios:
  - windows-ui-v2
taskType: runtime-bridge
diffBase: cf2963e7494ff0fb87f63c54dd36f34a19982124
intent: 紧凑排列模型与强度滑块，移除搜索内框，用纯线条呈现上下文用量和真实来源；Codex完成数据和初版后由Carbon直接优化视觉代码。
requiredRules:
  - backend-communication-boundary
  - identity-scope-boundary
  - i18n-locale-coverage
  - ui-motion-material-system
  - docs-sync
  - disk-temp-policy
requiredProfiles:
  - fast
  - comms
  - e2e
touchedAreas:
  - src/pages/Chat/ChatInput.tsx
  - src/components/chat/ChatContextIndicator.tsx
  - src/components/chat/ChatModelSettingsCard.tsx
  - src/components/chat/ChatModelPicker.tsx
  - src/styles/chat-model-settings.css
  - src/styles/codex-composer-material.css
  - src/styles/codex-composer-menu.css
  - src/styles/codex-responsive.css
  - src/styles/codex-composer-shell.css
  - scripts/repository-artifacts.json
  - scripts/duplicate-assets-allowlist.json
  - .gitignore
  - electron/services/usage-api.ts
  - electron/utils/session-context.ts
  - shared/i18n/locales/*/chat.json
  - tests/unit/usage-live-scope.test.ts
  - tests/unit/session-context.test.ts
  - tests/unit/chat-context-indicator.test.tsx
  - tests/e2e/chat-context-display.spec.ts
  - tests/e2e/chat-composer-popovers.spec.ts
  - tests/e2e/chat-planning-composer-ux.spec.ts
  - tests/unit/chat-input.test.tsx
  - tests/e2e/knowledge-conversation-relay.spec.ts
  - tests/e2e/knowledge-ux-cdp.spec.ts
  - tests/e2e/project-rag-chat-modes.spec.ts
  - tests/e2e/project-rag-research.spec.ts
  - tests/e2e/chat-model-settings-card.spec.ts
  - tests/e2e/chat-composer-model-context.spec.ts
  - tests/e2e/fixtures/composer-context-report.ts
  - harness/specs/tasks/chat-context-display-20261124.md
  - harness/specs/tasks/chat-model-effort-picker-20261124.md
  - harness/specs/tasks/chat-composer-model-context-polish-20261125.md
  - harness/specs/scenarios/windows-ui-v2.md
  - README.md
  - README.zh-CN.md
  - harness/specs/rules/ui-motion-material-system.md
  - harness/specs/fixtures/chat-composer-model-context/**
  - docs/dev/chat-model-selection.md
  - docs/modules/context-and-memory.md
  - README*.md
expectedUserBehavior:
  - Composer toolbar controls have transparent resting surfaces, 28px height, 9px corners, and regular-weight labels; hover/open uses a subtle neutral wash without borders or shadows, while keyboard focus remains visible.
  - Permission, knowledge, model, and context popovers share an opaque neutral surface with a thin edge and soft outer elevation; nested inset borders and decorative gradients are absent.
  - Provider marks and context source composition use neutral grays; semantic color remains on risk and context threshold states.
  - The Knowledge menu groups scope in a segmented control, keeps runtime lessons at the first level, and opens mode, profile, attachment, and assistant as separate destinations. Back and Escape return from subviews; the composer + menu opens the per-message attachment search directly.
  - 强度Tooltip显示在模型行上层；模型和滑块间距不超过16px，覆盖处模型仍可点击。
  - 模型列表覆盖强度卡片时滑块和Tooltip隐藏且不可交互，搜索输入在聚焦时没有内框。
  - 上下文入口仅有纯线条圆环，详情组成进度为2px细线，标题、用量和关闭入口固定。
  - 展开的文件、工具和技能计量来自当前会话运行报告，字符份额与Token用量明确区分。
  - 模型卡片和上下文详情在明暗主题、375px与桌面窗口中保持边界、字号和间距比例。
  - 模型卡片宽度最多304px、圆角18px，模型按钮最小高度28px且与滑块相距约10px；上下文详情使用384px宽度、16px圆角与右对齐数值。
  - 模型列表较长时底部保持在模型卡片边界内，上下文入口始终可直接点击。
acceptance:
  - Light/dark composer E2E verifies the 28px/9px ghost controls, shared opaque popover material, neutral typography, and visible focus behavior without changing existing interaction contracts.
  - Knowledge composer E2E verifies scope selection, mode/profile subviews, Escape return, assistant history nesting, and direct attachment entry from the + menu.
  - 真实文件经运行时报告生成器、生产SQLite写入器、Main只读接口和Renderer显示；文件修改后计量变化有来源哈希与截图。
  - 当前SQLite元数据优先于陈旧JSON；数据库中缺少的会话不会由旧JSON复活，读取保持数据库字节不变。
  - 实际运行时中观测到的历史快照用于只读验收；计量与原生成日期保持一致，历史读数不改写成新运行。
  - 生产接口不把缺少测量的计数写成0，缺少用量或报告时显示未知状态。
  - 记忆回执按会话来源和真实时间展示；报告生成前已记录的注入可查阅，未提供报告关联标识时不声称其属于当前报告。
  - 按2026-11-25用户指定路径，以ego-browser操作实际前端构建，检查纯线条、搜索无框、Tooltip点击穿透、来源展开和相邻菜单切换，保存明暗、四语及375/1280px截图与测量。
  - Carbon看图后直接修改CSS或JSX，保存真实修改、守卫记录和usage；Codex复核diff并重新截图验收。
  - 定向单测、完整类型、四语、contract、comms、构建及所选Harness通过；后续仅前端变更可复用同源Main构建，重新验证Web与Test类型并构建Renderer。
requiredTests:
  - pnpm exec playwright test tests/e2e/chat-composer-popovers.spec.ts --workers=1 --retries=0
  - pnpm exec vitest run tests/unit/session-context.test.ts tests/unit/usage-live-scope.test.ts tests/unit/chat-context-indicator.test.tsx tests/unit/chat-model-settings-card.test.tsx tests/unit/chat-agent-effort-popover.test.tsx tests/unit/chat-input.test.tsx tests/unit/chat-model-selection.test.ts --maxWorkers=1
  - pnpm run typecheck
  - pnpm run typecheck:test
  - pnpm run i18n:lint
  - pnpm run contract:check
  - pnpm run comms:replay
  - pnpm run comms:compare
  - pnpm run build:vite
  - pnpm exec playwright test tests/e2e/chat-composer-model-context.spec.ts tests/e2e/chat-model-settings-card.spec.ts tests/e2e/chat-context-display.spec.ts tests/e2e/chat-agent-effort.spec.ts --workers=1 --retries=0
docs:
  required: true
  files:
    - docs/dev/chat-model-selection.md
    - docs/modules/context-and-memory.md
    - README.md
    - README.zh-CN.md
    - README.ja-JP.md
---

本轮接续模型选择与上下文展示的已落地实现。报告展示沿用现有只读Main接口，保留身份、代次与陈旧读数校验。验收记录明确区分agent生成的文件输入、实际Main投影和生产会话的安全元数据。

2026-11-25用户将本次前端验收指定为ego-browser。浏览器加载实际Renderer构建，模型与导航通过已有mock Host通道驱动；上下文由隔离Node进程执行生产SQLite写入器和Main只读函数，再交给真实Renderer展示。保留Electron回归spec供后续桌面测试，本轮实际执行以浏览器交互、截图和来源链回读为准。
