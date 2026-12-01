---
lifecycleStatus: active
id: chat-session-references
title: Conversation references with direct navigation, archive states and readable context
scenario: gateway-backend-communication
taskType: runtime-bridge
diffBase: 75c45214892288f08a004410282604aac62b0143
intent: Resolve exact conversation references through the session owner, open active or archived conversations, and read referenced messages for the current turn with explicit receipts.
touchedAreas:
  - src/components/assistant-render/**
  - src/components/chat/**
  - src/components/layout/SessionFolderTree.tsx
  - src/pages/Chat/**
  - src/lib/**
  - src/stores/chat.ts
  - src/stores/session-collaboration.ts
  - src/styles/codex-conversation.css
  - src/styles/codex-composer-shell.css
  - shared/chat/**
  - shared/types/session-reference.ts
  - shared/host-api/**
  - shared/i18n/locales/**/chat.json
  - electron/services/**
  - openclaw_runtime/src/gateway/**
  - openclaw_runtime/src/agents/tools/sessions-history-tool.ts
  - openclaw_runtime/src/agents/user-message-queue.ts
  - openclaw_runtime/src/config/sessions/**
  - openclaw_runtime/src/sessions/user-turn-transcript.ts
  - openclaw_runtime/src/plugins/session-entry-slot-keys.ts
  - openclaw_runtime/packages/gateway-protocol/src/schema/**
  - src/App.tsx
  - tests/unit/**
  - tests/e2e/chat-session-references.spec.ts
  - docs/dev/chat-session-references-design.md
  - docs/dev/chat-session-references-acceptance.md
  - README*.md
  - harness/specs/tasks/chat-session-references.md
  - harness/specs/rules/session-reference-identity.md
  - harness/specs/scenarios/session-reference-navigation.md
  - harness/specs/fixtures/session-references/**
  - scripts/repository-artifacts.json
  - .gitignore
expectedUserBehavior:
  - Exact conversation identifiers render the current title and open the target while retaining the source draft.
  - Dragging a sidebar conversation into the composer inserts its exact generation reference; sent references display a truncated, clickable @title.
  - Archived conversations open a read-only detail page with restore; deleted references open a missing page.
  - Sending a reference supplies permitted bounded history to the current model and reports the actual read result.
requiredRules:
  - session-reference-identity
  - renderer-main-boundary
  - backend-communication-boundary
  - api-client-transport-policy
  - session-collaboration-center-contract
  - comms-regression
  - i18n-locale-coverage
  - docs-sync
  - disk-temp-policy
requiredProfiles:
  - fast
  - e2e
  - comms
requiredTests:
  - pnpm exec vitest run tests/unit/session-references.test.ts tests/unit/session-reference-page.test.tsx tests/unit/session-reference-lifecycle.test.ts tests/unit/composer-references.test.ts
  - pnpm run contract:check
  - pnpm run i18n:lint
  - pnpm run typecheck
  - pnpm run build:vite
  - pnpm run test:e2e:run tests/e2e/chat-session-references.spec.ts
  - pnpm run comms:replay
  - pnpm run comms:compare
acceptance:
  - Exact IDs resolve without fuzzy matches; ambiguous, missing, unavailable and stale states remain distinct.
  - Sidebar drag-and-drop preserves the dragged conversation generation in the composer and its sent @title opens the same conversation.
  - Restore follows the same logical conversation with generation checks; delete and recreate never reuse a pinned reference.
  - Archived history remains read-only and restoring failure stays on the archive page with retry.
  - Reading uses the runtime session-tool permission path and a bounded transcript, with source identity and actual receipt.
  - Agent-driven Electron journeys verify navigation, source draft retention, archive restore and missing states in light, dark and narrow layouts.
docs:
  required: true
  paths:
    - README.md
    - README.zh-CN.md
    - README.ja-JP.md
    - docs/dev/chat-session-references-design.md
---

Implementation follows the design in docs/dev/chat-session-references-design.md. Visual evidence and synthetic data are labelled agent-driven. Frozen permission defaults remain owned by the existing runtime configuration.
