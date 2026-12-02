---
lifecycleStatus: active
id: session-derivation-sidebar-presentation-20261202
title: Show derived sessions clearly in the sidebar
scenario: session-derivation-ui
taskType: ui
intent: Make session-family relationships and child activity legible in existing sidebar rows while preserving workspace grouping, row actions, ordering, and the current status owner.
expectedUserBehavior:
  - The sidebar shows family relationships with neutral Fork, Handoff and Spawn icons and keeps child titles aligned with their parent.
  - A collapsed parent hints at the highest-priority loaded child status and its accessible name lists all active child counts.
  - The existing hover card shows the direct source and relationship; existing session navigation and row controls retain their behavior.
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
  - session-derivation-ui-contract
  - sidebar-session-row-controls
  - i18n-locale-coverage
  - ui-motion-material-system
requiredProfiles:
  - fast
  - e2e
requiredTests:
  - pnpm exec vitest run tests/unit/session-folder-tree.test.tsx tests/unit/session-workstreams.test.ts tests/unit/session-derivation-lineage.test.ts
  - pnpm run i18n:lint
  - pnpm run typecheck
  - pnpm run test:e2e:run tests/e2e/session-derivation-s1-s4.spec.ts
  - pnpm run test:e2e:run tests/e2e/session-derivation-ui.spec.ts
acceptance:
  - Family rows keep one shared title start; derived rows use a neutral 12px Fork, Handoff, or Spawn icon, and connector lines are removed.
  - A collapsed family shows one 5px marker for the highest-priority loaded child state (waiting, error, running), with an accessible label naming all active child-state counts.
  - The marker uses only the existing sidebar status projection; expansion performs no per-row activity request, and the parent's own orb remains independent.
  - The existing row hover card identifies the child's real direct parent and relationship kind; Spawn details appear only when source data provides them.
  - Existing folder membership, session ordering, title navigation, Pin and menu actions remain unchanged.
  - Added copy is covered in en/zh/ja/ru; focused unit and Electron E2E cover status, relation and keyboard disclosure.
nonGoals:
  - Chat header ancestry, transcript events, composer behavior, Runtime projection, and message delivery.
  - New lineage storage, Task Ledger inference, activity polling, row actions, or changes to unrelated sidebar surfaces.
docs:
  required: false
---