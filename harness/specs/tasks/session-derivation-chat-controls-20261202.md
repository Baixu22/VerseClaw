---
lifecycleStatus: active
id: session-derivation-chat-controls-20261202
title: Add inline model-driven child-session cards and right-aligned incoming cross-session cards
scenario: session-derivation-ui
taskType: ui
intent: Allow the assistant to emit inline child-session proposal cards and existing child-session jump cards directly inside replies (without adding permanent outer chrome), attach boundary-safe jump cards for referenced/forked/spawned sessions, and align incoming cross-session messages on the right with clear visual distinction from human bubbles.
expectedUserBehavior:
  - No permanent child-session toolbar clutters the top of the conversation canvas; structural lineage stays in the sidebar and existing header menu.
  - Inside an assistant reply, a structured `tool-ui` `child-session` block can either (a) ask the user whether to start a new child session (Handoff, Fork, or Subagent worker) with an inline action button wired to existing confirmation/continuity flows, or (b) present an existing child session as a clickable neutral gray rectangular card showing live status and description.
  - Assistant turns referencing existing child sessions or fork boundaries, plus `sessions_spawn` results with real `childSessionKey` and receipt-backed `sessions_send` calls, provide clickable neutral gray jump cards or pills directly in the message stream without duplicating cards.
  - Incoming cross-session messages appear on the right side like incoming turns, with a dashed border, tinted surface, explicit From session badge, clickable source jump pill, >= 4.5:1 header contrast, and no human edit/resend actions.
touchedAreas:
  - harness/specs/rules/session-derivation-ui-contract.md
  - harness/specs/tasks/session-derivation-chat-controls-20261202.md
  - shared/i18n/locales/en/chat.json
  - shared/i18n/locales/ja/chat.json
  - shared/i18n/locales/ru/chat.json
  - shared/i18n/locales/zh/chat.json
  - src/components/assistant-render/MessageReferences.tsx
  - src/components/assistant-render/ToolActivityGroup.tsx
  - src/components/chat/ChatSessionCards.tsx
  - src/components/chat/session-derivation-matching.ts
  - src/components/layout/Sidebar.tsx
  - src/components/tool-ui/agent-interactions.tsx
  - src/pages/Chat/ChatMessage.tsx
  - src/pages/Chat/ExecutionGraphCard.tsx
  - src/pages/Chat/index.tsx
  - src/pages/Chat/tool-activity-groups.ts
  - src/styles/codex-conversation.css
  - tests/e2e/session-derivation-s1-s4.spec.ts
  - tests/unit/session-send-event.test.tsx
requiredRules:
  - session-derivation-ui-contract
  - i18n-locale-coverage
  - ui-motion-material-system
requiredProfiles:
  - fast
  - e2e
requiredTests:
  - pnpm run i18n:lint
  - pnpm run typecheck
  - pnpm exec vitest run tests/unit/session-send-event.test.tsx tests/unit/conversation-resource-cards.test.tsx tests/unit/session-folder-tree.test.tsx tests/unit/chat-internal-message-filter.test.ts
  - pnpm run test:e2e:run tests/e2e/session-derivation-s1-s4.spec.ts
  - pnpm run test:e2e:run tests/e2e/chat-session-references.spec.ts
acceptance:
  - The chat canvas renders no permanent top child-session toolbar; child-session creation requests and session jump cards live inline inside conversation turns.
  - `tool-ui` `child-session` blocks inside assistant replies render either (a) an inline proposal card with confirm/dismiss actions wired to real existing `prepareHandoff` (prefilling the suggested prompt in the review dialog), `fork`, or `subagent` dispatch handlers, or (b) a clickable neutral gray rectangular jump card for an existing `sessionKey` enriched from existing session/runtime projections without new polling or stores.
  - Prose child-session matching uses boundary-safe, fenced-code-aware matching (`matchReferencedChildSessions`) and deduplicates against explicit `tool-ui` `child-session` cards on the same message.
  - Incoming inter-session messages render on the right side with dashed border, cool-tinted surface, explicit From session badge, clickable source jump pill, >= 4.5:1 secondary header contrast in Light and Dark, and no human edit/resend actions.
  - Sidebar hover tooltip uses an opaque popover surface with no content bleed-through.
  - All added copy is covered in en/zh/ja/ru; unit tests and agent-driven Electron E2E verify inline proposal launch, gray jump-card navigation, alignment, contrast, keyboard dismissal, and zero regression on `.chat-session-reference` and question-fork/handoff flows.
nonGoals:
  - Permanent outer child-session chrome bars, runtime history projection changes, new lineage or receipt stores, per-row activity polling, or changes to inline `.chat-session-reference` DOM structure.
docs:
  required: false
---
