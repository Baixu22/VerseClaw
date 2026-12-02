---
lifecycleStatus: active
id: session-derivation-cross-session-messages-20261202
title: Render cross-session messages with their true source
scenario: gateway-backend-communication
taskType: runtime-bridge
intent: Preserve sessions_send source and message role through Runtime history projection and render sourced incoming messages and receipt-backed outgoing events in Chat.
expectedUserBehavior:
  - Incoming sessions_send messages appear as a distinct inter-session block with the source, purpose and message body.
  - Source, collaboration id, reply target and trust details are available from the block disclosure when the structured metadata provides them.
  - Outgoing sessions_send calls become delivery events only when a paired structured collaboration receipt exists; other calls keep the generic tool row.
touchedAreas:
  - harness/specs/rules/session-derivation-ui-contract.md
  - harness/specs/scenarios/session-derivation-ui.md
  - harness/specs/tasks/session-derivation-sidebar-presentation-20261202.md
  - harness/specs/tasks/session-derivation-cross-session-messages-20261202.md
  - src/components/assistant-render/ToolActivityGroup.tsx
  - src/components/layout/SessionFolderTree.tsx
  - src/components/layout/Sidebar.tsx
  - src/styles/codex-sidebar.css
  - openclaw_runtime/src/gateway/chat-display-projection.ts
  - openclaw_runtime/src/gateway/chat-display-projection.test.ts
  - shared/chat/types.ts
  - shared/i18n/locales/en/chat.json
  - shared/i18n/locales/zh/chat.json
  - shared/i18n/locales/ja/chat.json
  - shared/i18n/locales/ru/chat.json
  - src/pages/Chat/ChatMessage.tsx
  - src/pages/Chat/ExecutionGraphCard.tsx
  - src/pages/Chat/tool-activity-groups.ts
  - src/stores/chat.ts
  - src/stores/chat/helpers.ts
  - tests/e2e/session-derivation-ui.spec.ts
  - tests/e2e/session-derivation-s1-s4.spec.ts
  - tests/e2e/sidebar-session-family-connectors.spec.ts
  - tests/unit/session-folder-tree.test.tsx
  - tests/unit/chat-internal-message-filter.test.ts
  - tests/unit/session-send-event.test.tsx
requiredRules:
  - backend-communication-boundary
  - renderer-main-boundary
  - api-client-transport-policy
  - comms-regression
  - session-derivation-ui-contract
  - session-collaboration-center-contract
  - i18n-locale-coverage
  - ui-motion-material-system
requiredProfiles:
  - fast
  - comms
  - e2e
requiredTests:
  - pnpm run contract:check
  - pnpm run comms:replay
  - pnpm run comms:compare
  - pnpm run typecheck
  - tests/unit/chat-internal-message-filter.test.ts
  - tests/unit/session-send-event.test.tsx
  - openclaw_runtime/src/gateway/chat-display-projection.test.ts
  - pnpm run test:e2e:run tests/e2e/session-derivation-s1-s4.spec.ts
  - pnpm run test:e2e:run tests/e2e/session-derivation-ui.spec.ts
acceptance:
  - A sessions_send inter_session user message remains a user message through Runtime history projection and carries sourceSessionKey, source label, purpose, collaboration id and replyTo only when those facts exist at the existing provenance owner.
  - Renderer visibility uses structural provenance for live and historical messages; message prefixes do not determine visibility or trust.
  - A received message is visibly distinct from both user bubbles and assistant answers, shows its source and body, and exposes its source details and inter-session-data trust statement on demand.
  - An outgoing sessions_send call is rendered as a distinct event only when a matching structured collaboration receipt exists; absent receipts preserve the generic tool row and no delivery state is inferred.
  - Existing session collaboration receipts remain owned by their current store and API; this change adds no receipt store, transport, or writer.
  - All added copy is covered in en/zh/ja/ru; focused unit and agent-driven Electron E2E cover history/live visibility and message ownership.
  - Runtime communication changes pass contract and comms regression checks.
nonGoals:
  - Sidebar presentation, Chat header/fork boundaries, composer, Spawn, subagent announcements, and unrelated collaboration UI.
  - New protocol fields unless the existing structured provenance owner already emits them; no direct renderer IPC or Gateway access.
  - Rewriting demo artifacts or simplifying unrelated components.
docs:
  required: false
---