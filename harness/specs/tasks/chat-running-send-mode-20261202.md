---
id: chat-running-send-mode-20261202
title: 会话运行中发送模式开关与前后端直连引导
lifecycleStatus: active
scenario: gateway-backend-communication
scenarios:
  - windows-ui-v2
taskType: runtime-bridge
diffBase: 9ba522f91c82e14423de01169ed720c231e229d3
intent: 在设置中引入运行中发送模式开关（默认直接发出引导对话 guide，可选排队待发 queue），统一输入框运行中发送交互，无需不同快捷键分流，并同步打通 Electron Main 配置同步与 OpenClaw Gateway 普通会话及长任务会话的引导注入。
requiredRules:
  - backend-communication-boundary
  - renderer-main-boundary
  - i18n-locale-coverage
  - ui-motion-material-system
  - comms-regression
  - docs-sync
  - disk-temp-policy
requiredProfiles:
  - fast
  - comms
touchedAreas:
  - shared/host-api/contract.ts
  - shared/i18n/locales/*/settings.json
  - shared/i18n/locales/*/chat.json
  - electron/utils/store.ts
  - electron/utils/openclaw-running-send.ts
  - electron/gateway/config-sync.ts
  - electron/services/settings-api.ts
  - electron/services/chat-api.ts
  - openclaw_runtime/src/gateway/server-methods/chat.ts
  - src/stores/settings.ts
  - src/stores/chat.ts
  - src/pages/Chat/ChatInput.tsx
  - src/pages/Settings/index.tsx
  - src/pages/Settings/sections/RecoverySettingsSection.tsx
  - src/lib/mock-host-bridge.ts
  - tests/unit/chat-input.test.tsx
  - tests/unit/chat-pending-message-queue.test.ts
  - tests/unit/chat-send-input-mode.test.ts
  - tests/unit/openclaw-running-send.test.ts
  - tests/e2e/chat-run-state-events.spec.ts
  - README.md
  - README.zh-CN.md
  - README.ja-JP.md
  - harness/specs/scenarios/gateway-backend-communication.md
  - harness/specs/tasks/chat-running-send-mode-20261202.md
expectedUserBehavior:
  - 设置通用偏好与会话恢复页提供运行中发送方式选项（直接引导 / 排队待发），默认值为直接引导，修改立即持久化生效。
  - 当选择直接引导时，会话运行期间按 Enter、Ctrl/Cmd+Enter 或点击发送按钮均直接把消息作为用户对话发出并注入当前运行进行非中断引导，保留当前流式文本、工具进度与活跃 runId。
  - 当选择排队待发时，会话运行期间发送消息统一进入待发队列（普通会话本地队列、/loop 会话长任务队列），待当前运行结束后按序自动发出。
  - 待发队列行仍保留点击编辑、打断并立即发送、移除及异常态幂等重试能力。
acceptance:
  - AppSettings、SettingsSnapshot 与 Zustand settings store 统一定义 chatRunningSendMode（默认 guide），经 typed host-api 持久化，并由 Main 进程同步至 OpenClaw 配置 messages.queue.mode（steer / followup）。
  - OpenClaw Gateway chat.send 在普通会话与 /loop 长任务会话中均接受显式 inputMode=guide，注入嵌入式运行引导队列并返回 steered 回执；非 /loop 会话的 interrupt / revise-goal 门禁保持拒绝。
  - Renderer ChatStore 在运行中发送 guide 消息时保留正在进行的流式文本、工具状态与 activeRunId，不会误清空当前回合输出。
  - 四语词条（en / zh / ja / ru）完整同步，所有自动化验收产物如实标注 driven_by: agent。
requiredTests:
  - node node_modules/vitest/vitest.mjs run tests/unit/chat-input.test.tsx tests/unit/chat-pending-message-queue.test.ts tests/unit/openclaw-running-send.test.ts --maxWorkers=2
  - node scripts/contract-check.mjs
  - node scripts/comms/replay.mjs
  - node scripts/comms/compare.mjs
  - node node_modules/@playwright/test/cli.js test tests/e2e/chat-run-state-events.spec.ts --workers=1 --retries=0
docs:
  required: true
  files:
    - README.md
    - README.zh-CN.md
    - README.ja-JP.md
---

将运行中发送决策从隐式快捷键分流收敛为用户显式持久化配置 `chatRunningSendMode`（默认 `'guide'`），前后端协同完成运行期实时引导或排队待发。
