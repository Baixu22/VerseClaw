---
lifecycleStatus: active
id: knowledge-bot-delegated-authority
title: Bind delegated Knowledge writes to object authority and expiry
scenario: gateway-backend-communication
taskType: runtime-bridge
diffBase: 9dc818eac3ef50edab4b65e0a9ab24f39f4637e8
intent: Let explicit user delegations authorize exact Knowledge object actions without widening source reads or formal governance authority.
touchedAreas:
  - electron/services/knowledge-delegations.ts
  - electron/services/knowledge-api.ts
  - electron/services/knowledge-write-lock.ts
  - docs/modules/knowledge-base.md
  - README.md
  - README.zh-CN.md
  - README.ja-JP.md
  - README.ru-RU.md
  - shared/host-api/contract.ts
  - src/lib/host-api/knowledge/source-set.ts
  - src/pages/Knowledge/index.tsx
  - shared/i18n/locales/en/knowledge.json
  - shared/i18n/locales/ja/knowledge.json
  - shared/i18n/locales/ru/knowledge.json
  - shared/i18n/locales/zh/knowledge.json
  - tests/unit/knowledge-api.test.ts
  - tests/e2e/knowledge-hub.spec.ts
  - harness/specs/tasks/knowledge-bot-delegated-authority.md
  - harness/specs/fixtures/knowledge-bot-delegated-authority/**
  - harness/specs/fixtures/knowledge-bot-field-extraction/**
  - harness/specs/fixtures/knowledge-bot-scoped-acceptance/**
  - harness/specs/fixtures/knowledge-source-version-impact/**
  - tests/fixtures/knowledge-bot-baseline/**
  - tests/fixtures/knowledge-bot-field-extraction/**
  - tests/fixtures/knowledge-bot-scoped-acceptance/**
residualPaths:
  - electron/services/knowledge-evidence-qa.ts
  - electron/services/knowledge-github-connector.ts
  - electron/services/knowledge-source-set-answer.ts
  - artifacts/agent-dev-workbench/evidence.json
  - harness/specs/rules/knowledge-source-set-read-admission.md
  - harness/specs/scenarios/gateway-backend-communication.md
  - harness/specs/tasks/knowledge-bot-field-extraction.md
  - harness/specs/tasks/knowledge-bot-scoped-acceptance.md
  - harness/specs/tasks/knowledge-source-version-impact.md
  - scripts/knowledge-bot-baseline.mjs
  - shared/knowledge/answer.ts
  - src/lib/host-api/knowledge/provenance.ts
  - src/lib/knowledge-librarian.ts
  - src/pages/Chat/ChatInput.tsx
  - src/pages/Chat/KnowledgeChat.tsx
  - src/pages/Knowledge/KnowledgeAssistant.tsx
  - src/pages/Knowledge/KnowledgeSourceChange.tsx
  - src/pages/Knowledge/knowledge-bot-run.ts
  - src/pages/Knowledge/knowledge-question-targets.ts
  - src/pages/Knowledge/knowledge-view-utils.ts
  - tests/e2e/project-rag-chat-modes.spec.ts
  - tests/unit/chat-input.test.tsx
  - tests/unit/knowledge-bot-baseline.test.tsx
  - tests/unit/knowledge-chat.test.tsx
  - tests/unit/knowledge-evidence-qa.test.ts
  - tests/unit/knowledge-github-connector.test.ts
  - tests/unit/knowledge-question-targets.test.tsx
  - tests/unit/knowledge-source-change.test.tsx
requiredProfiles:
  - fast
  - comms
requiredRules:
  - knowledge-source-set-read-admission
  - backend-communication-boundary
requiredTests:
  - tests/unit/knowledge-api.test.ts
  - tests/unit/permission-effect-wiring.test.ts
  - tests/e2e/knowledge-hub.spec.ts
expectedUserBehavior:
  - Create a delegation only from the explicit Host grant path; source text, model output, old conversations and likes cannot mint one.
  - Delegated writes match a persisted workspace, object, action, principal, issuedAt and expiresAt, and stop immediately after revocation or expiry.
  - The explicit Review and Apply action grants one proposal for one minute, then revokes that grant after the apply attempt.
  - The Governance page shows the tool-effect matrix, host routes, required-delegation flags and the active delegation count.
acceptance:
  - Missing or invalid periods, missing principal, cross-workspace, cross-object, cross-action, unknown, revoked and expired delegations fail closed before the business write.
  - Legacy grants without a principal remain inspectable and cannot authorize writes; malformed delegation identifiers cannot enter the explicit-request write path.
  - Delegated Source Set updates and deletes derive workspace ownership from the persisted object and reject unassigned or missing objects.
  - Proposal apply requires a proposal-scoped delegation; the review UI revokes its short-lived grant after each apply attempt.
  - Concurrent delegation mutation and delegated Knowledge writes share one writer queue, so a preceding revocation blocks a queued write.
  - Source Set persistence, proposal creation and the final Wiki operation recheck expiry after asynchronous preparation.
  - All other listed actions remain explicit-request writes and never widen source read admission.
  - The delegation effect matrix is the sole declared write surface; document reads, model egress, main-chat delivery, operations and formal governance stay on their existing owners.
  - Four locale label sets are complete and the focused Electron journey verifies the matrix and required-delegation boundary.
docs:
  required: true
---

TF-0991 follows TF-0990. Delegations are derived object authority, not read permission, not provider egress permission and not a replacement for review/apply governance.
