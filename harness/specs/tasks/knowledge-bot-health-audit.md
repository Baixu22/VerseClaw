---
lifecycleStatus: active
id: knowledge-bot-health-audit
title: Audit entrusted Knowledge materials with evidence and coverage
scenario: gateway-backend-communication
taskType: runtime-bridge
diffBase: c33492a313182f9f299841b778a1fadf8c7b27ee
intent: Provide a read-only, workspace-scoped Knowledge health report with explicit evidence, coverage, per-check status, and review handoffs.
touchedAreas:
  - electron/services/knowledge-api.ts
  - electron/services/knowledge-health-audit.ts
  - electron/services/knowledge-catalog.ts
  - openclaw_runtime/extensions/memory-wiki/src/compile.ts
  - openclaw_runtime/extensions/memory-wiki/src/gateway.ts
  - openclaw_runtime/extensions/memory-wiki/src/lint.ts
  - openclaw_runtime/extensions/memory-wiki/src/query.ts
  - openclaw_runtime/test/vitest/vitest.extension-active-memory-paths.mjs
  - openclaw_runtime/src/knowledge/source-catalog.ts
  - openclaw_runtime/src/plugin-sdk/knowledge-retrieval.ts
  - shared/host-api/contract.ts
  - shared/knowledge/catalog.ts
  - src/lib/host-api/knowledge/provenance.ts
  - src/pages/Knowledge/index.tsx
  - shared/i18n/locales/en/knowledge.json
  - shared/i18n/locales/ja/knowledge.json
  - shared/i18n/locales/ru/knowledge.json
  - shared/i18n/locales/zh/knowledge.json
  - docs/modules/knowledge-base.md
  - README.md
  - README.ja-JP.md
  - README.ru-RU.md
  - README.zh-CN.md
  - .gitignore
  - scripts/repository-artifacts.json
  - artifacts/knowledge-bot-health-audit/acceptance-20261130.json
  - tests/unit/knowledge-health-audit.test.ts
  - tests/unit/knowledge-api.test.ts
  - tests/unit/knowledge-page.test.tsx
  - openclaw_runtime/extensions/memory-wiki/src/health-audit-preview.test.ts
  - tests/e2e/knowledge-governance-health.spec.ts
  - harness/specs/tasks/knowledge-bot-health-audit.md
  - harness/specs/rules/knowledge-source-set-read-admission.md
  - harness/specs/scenarios/gateway-backend-communication.md
requiredProfiles:
  - fast
  - comms
  - e2e
requiredRules:
  - knowledge-source-set-read-admission
  - backend-communication-boundary
  - renderer-main-boundary
  - docs-sync
requiredTests:
  - tests/unit/knowledge-health-audit.test.ts
  - tests/unit/knowledge-api.test.ts
  - tests/unit/knowledge-page.test.tsx
  - openclaw_runtime/extensions/memory-wiki/src/health-audit-preview.test.ts
  - tests/e2e/knowledge-governance-health.spec.ts
expectedUserBehavior:
  - Running a health check creates an evidence-backed preview and does not revise Knowledge pages, drafts, or inbox items.
  - Reading the latest report performs no health checks. The user can start a new run explicitly.
  - Exact duplicates, same-body condition variants, near-duplicate candidates, stale items, broken references, missing sources, isolated pages, and real conflicts have distinct findings with applicable evidence and criteria.
  - Same-body items with different applicability conditions remain separate review items and are never merged automatically.
  - Failed or unavailable compile and lint checks remain visible as incomplete, and missing checks never display as zero issues.
  - Index health describes retrieval availability only.
  - An issue enters a draft or proposal workflow only after an explicit user action.
acceptance:
  - Exact duplicate groups are based on a stable normalized content digest and include the criterion, affected objects, versions, and impact scope.
  - Condition variants are reported separately from exact duplicates with applicability evidence, a content digest, and autoMergeAllowed set to false.
  - Near-duplicate candidates include the scoring method, threshold, score, evidence, and a verification requirement. They never authorize automatic changes.
  - Broken references, missing sources, stale or expired material, isolated pages, and real conflicts are separately classified and included in the correct breakdown.
  - Each selected check reports completed, failed, unavailable, or skipped with an issue count only when the check completed.
  - A failed compile or lint run results in partial or unavailable report status, never an empty-success report.
  - Index status is sourced from retrieval/index operations and is not counted as Knowledge governance coverage.
  - Reads use the captured workspace and existing owner admission paths. Cross-workspace and unadmitted objects are excluded from findings and coverage.
  - Project and selected Source Set scopes remain separate. A Source Set report records its admitted revision and cannot be loaded after that set changes or loses workspace admission.
  - A report run leaves source objects unchanged. The persisted latest report is scoped to its workspace, and reading it makes no Gateway health calls.
  - The UI offers explicit, target-aware draft or proposal handoffs and renders all labels in English, Chinese, Japanese, and Russian.
  - Focused unit, contract, communications, and Electron E2E evidence is retained with actor attribution set to agent.
docs:
  required: true
---

TF-0994 implements the K10 Knowledge health audit after K05 source-read governance and K07 delegated authority. The audit reports findings for review. It does not merge, archive, edit, or apply Knowledge material.

Use the existing workspace and owner-read contracts for source access. Treat incomplete reads and failed checks as coverage gaps. Keep retrieval index status distinct from governance findings.

The report must expose its criteria and the evidence used for each finding so an operator can distinguish duplicate candidates, condition variants, stale content, missing provenance, broken references, and actual conflicts.

Curated agent-driven validation results are stored in `artifacts/knowledge-bot-health-audit/acceptance-20261130.json`.
