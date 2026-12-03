---
lifecycleStatus: active
id: knowledge-bot-material-drafts
title: Save selected material as a traceable candidate or draft
scenario: gateway-backend-communication
taskType: runtime-bridge
diffBase: 35b53b3a15d32388ef147b7c2c266887177d5b1e
intent: Preview one selected attachment, capture or field table and persist the explicitly requested artifact through the governance owner.
touchedAreas:
  - electron/services/knowledge-api.ts
  - electron/services/knowledge-materials.ts
  - electron/services/knowledge-catalog.ts
  - openclaw_runtime/src/knowledge/governance-store.ts
  - shared/host-api/contract.ts
  - shared/knowledge/answer.ts
  - src/lib/host-api/knowledge/source-set.ts
  - src/lib/knowledge-librarian.ts
  - src/pages/Knowledge/KnowledgeMaterialStudio.tsx
  - src/pages/Knowledge/KnowledgeReviewDetail.tsx
  - src/pages/Knowledge/KnowledgeUtilityPanel.tsx
  - src/pages/Knowledge/index.tsx
  - src/pages/Knowledge/knowledge-bot-run.ts
  - src/pages/Chat/KnowledgeChat.tsx
  - src/pages/Knowledge/KnowledgeAssistant.tsx
  - shared/i18n/locales/*/knowledge.json
  - tests/unit/knowledge-api.test.ts
  - tests/unit/knowledge-page.test.tsx
  - tests/unit/knowledge-librarian.test.ts
  - tests/e2e/knowledge-hub.spec.ts
  - harness/specs/tasks/knowledge-bot-material-drafts.md
  - harness/specs/fixtures/knowledge-bot-material-drafts/**
  - scripts/repository-artifacts.json
  - docs/modules/knowledge-base.md
  - README*.md
requiredProfiles:
  - fast
  - comms
requiredRules:
  - backend-communication-boundary
  - knowledge-source-set-read-admission
  - docs-sync
  - repository-artifact-retention
  - disk-temp-policy
requiredTests:
  - pnpm exec vitest run tests/unit/knowledge-api.test.ts tests/unit/knowledge-page.test.tsx --maxWorkers=1 --no-file-parallelism
  - pnpm exec vitest run tests/unit/knowledge-librarian.test.ts --maxWorkers=1 --no-file-parallelism
  - pnpm run contract:check
  - pnpm run i18n:lint
  - pnpm run comms:replay
  - pnpm run comms:compare
  - pnpm exec playwright test tests/e2e/knowledge-hub.spec.ts --workers=1
expectedUserBehavior:
  - Users preview the selected material, choose Inbox or a draft format, and receive the persisted object identity after saving.
  - Users can inspect the source version and coverage, retry an interrupted response and recover both objects created by an Inbox promotion.
  - Librarian answers show known conflicts and readable rejection reasons; saved drafts preserve those details with admitted-source lineage.
acceptance:
  - One file selection reads only that file. Preview creates zero business records. Explicit saves of attachments, captures and field tables preserve their source, version, coverage and creator.
  - Retrying a save or promotion after a lost result returns the same objects. Editing an existing draft requires its delegated authority and matching base revision.
  - Drafts can be checked against original evidence. Promotion returns both the draft and proposal identities and preserves formal knowledge pages.
  - Known conflict stances and rejected-source visible reasons stay in the answer and are retained when the answer is saved as a draft.
docs:
  required: true
  readmeTranslations: required
  files:
    - README.md
    - README.zh-CN.md
    - README.ja-JP.md
    - README.ru-RU.md
    - docs/modules/knowledge-base.md
---

TF-0993 implements K09 of the Knowledge Bot plan. The Inbox and draft owners
retain the selected material and its lineage. Steward owns formal changes.
