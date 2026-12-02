---
lifecycleStatus: active
id: knowledge-bot-source-set-catalog
title: Support retryable Source Set cataloging and concurrent optimistic updates
scenario: gateway-backend-communication
taskType: runtime-bridge
diffBase: 4252c5f40b9775d00e2143c7f8c76b5d4ea6c4f9
intent: Persist Source Set ownership, revision, content digest and idempotent operation receipts so retries deduplicate safely, concurrent updates report member diffs, and reference edits preserve underlying sources.
touchedAreas:
  - electron/services/knowledge-source-set-catalog.ts
  - electron/services/knowledge-catalog.ts
  - electron/services/knowledge-delegations.ts
  - electron/services/knowledge-write-lock.ts
  - electron/services/knowledge-api.ts
  - shared/host-api/contract.ts
  - tsconfig.web.json
  - src/lib/host-api.ts
  - src/lib/host-api/knowledge/source-set.ts
  - src/lib/host-api/knowledge/library.ts
  - src/pages/Knowledge/KnowledgeSourceSetStudio.tsx
  - src/pages/Knowledge/index.tsx
  - shared/i18n/locales/en/knowledge.json
  - shared/i18n/locales/zh/knowledge.json
  - shared/i18n/locales/ja/knowledge.json
  - shared/i18n/locales/ru/knowledge.json
  - docs/modules/knowledge-base.md
  - README.md
  - README.zh-CN.md
  - README.ja-JP.md
  - README.ru-RU.md
  - tests/unit/knowledge-api.test.ts
  - tests/unit/knowledge-page.test.tsx
  - tests/e2e/knowledge-hub.spec.ts
  - harness/specs/tasks/knowledge-bot-source-set-catalog.md
  - harness/specs/tasks/knowledge-bot-delegated-authority.md
  - harness/specs/tasks/observability-run-reading.md
  - harness/specs/rules/knowledge-source-set-read-admission.md
  - AGENTS.md
  - harness/specs/fixtures/knowledge-bot-source-set-catalog/**
  - scripts/repository-artifacts.json
  - .gitignore
requiredProfiles:
  - fast
  - comms
requiredRules:
  - knowledge-source-set-read-admission
  - backend-communication-boundary
  - docs-sync
  - disk-temp-policy
  - repository-artifact-retention
requiredTests:
  - pnpm exec vitest run tests/unit/knowledge-api.test.ts tests/unit/knowledge-page.test.tsx --maxWorkers=1 --no-file-parallelism
  - pnpm run contract:check
  - pnpm run i18n:lint
  - pnpm run comms:replay
  - pnpm run comms:compare
  - pnpm exec playwright test tests/e2e/knowledge-hub.spec.ts --workers=1
expectedUserBehavior:
  - Users can add, remove, and reorder Source Set members with a live change preview and save receipt showing revision and content digest.
  - Retrying the same idempotent Source Set save returns the existing collection without duplicating it; reusing an idempotency key with different content returns a conflict.
  - An interrupted write can recover its receipt from the persisted collection operation; a missing or malformed receipt index cannot let a stale create retry overwrite a newer revision.
  - Concurrent updates against the same base revision allow at most one write to succeed; the stale caller sees the member diff and can resubmit against the latest revision.
  - Removing a reference from a Source Set never mutates or deletes underlying Knowledge sources, and undelegated or revoked collections reject delegated updates.
acceptance:
  - Saving three selected manuals and retrying with the same idempotencyKey creates exactly one Source Set and returns a replay receipt; reusing the same key with different content returns an idempotency conflict without writing.
  - When the receipt index is missing, a persisted matching operation is recovered, while a stale create retry conflicts without changing the current revision; a malformed index fails before writing.
  - Two updates against the same expectedRevision succeed at most once; the second returns a revision conflict containing currentSourceSet and structured member diffs (added, removed, reordered, titleChanged) so the caller can inspect and resubmit.
  - Removing a source reference updates only the Source Set record while the underlying source remains readable in its authorized scope and its digest is retained in receipts.
  - Legacy Source Sets lacking revision, contentDigest, or top-level workspaceId remain readable and preserve existing owner read admission checks.
  - Delegated updates and retries enforce workspace, object, action, principal, expiry, and revocation checks inside the governance write lock before returning replay or conflict details.
  - Ordinary Source Set lists admit current members with the catalog owner policy and omit internal recovery history. Stored replay and conflict details, including historical removed members, pass the catalog owner read admission. Idempotent updates require an expectedRevision so a missing receipt index cannot replay a stale update over a newer collection.
  - Four locale label sets are complete and the Electron journey verifies member reorder/removal preview, save receipt, and conflict recovery. Retrying a resubmission after its reply is lost replays the persisted revision with the same idempotency key.
docs:
  required: true
  readmeTranslations: required
  files:
    - docs/modules/knowledge-base.md
    - README.md
    - README.zh-CN.md
    - README.ja-JP.md
    - README.ru-RU.md
---

TF-0992 (K08) builds on TF-0991's object-level delegation authority. Source Sets
remain reference collections owned by the Knowledge API; cataloging writes add
revision, content digest, optimistic concurrency, and idempotency receipts
without mutating underlying Knowledge documents or widening read admission.
