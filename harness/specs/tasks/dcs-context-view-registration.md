---
lifecycleStatus: active
id: dcs-context-view-registration
title: Align DCS context view tool intent, acknowledgement, and registration
scenario: gateway-backend-communication
taskType: runtime-bridge
diffBase: 836f6136d393e892f00eafef0f299ee7d5e7330c
intent: Make the saved desktop setting, Gateway launch intent, runtime acknowledgement, session registration receipt, and provider tool list agree about the four read-only DCS context view tools.
expectedUserBehavior:
  - Automatic mode registers the four read-only view tools only when their workspace, FactService, context store, and permission prerequisites are available.
  - An explicit desktop choice to disable or enable automatic discovery persists across Gateway launches, while inherited rollback environment disables remain authoritative.
  - Runtime and session diagnostics identify automatic, enabled, disabled, and unavailable states and expose the actual registered view tool names.
  - The provider receives only tools retained by the runtime policy pipeline.
requiredProfiles:
  - fast
  - comms
requiredRules:
  - renderer-main-boundary
  - backend-communication-boundary
  - api-client-transport-policy
  - host-api-fallback-policy
  - host-events-fallback-policy
  - gateway-readiness-policy
  - channel-plugin-migration-guards
  - capability-owner-resolution
  - active-config-guards
  - comms-regression
  - docs-sync
  - error-governance-boundary
  - task-forest-autoclose-and-roles
  - repository-artifact-retention
  - disk-temp-policy
ownedPaths:
  - .gitignore
  - artifacts/dcs-context-view-registration-20261202/REPORT.md
  - artifacts/dcs-context-view-registration-20261202/SHA256SUMS
  - artifacts/dcs-context-view-registration-20261202/credential-scan.json
  - artifacts/dcs-context-view-registration-20261202/run-index.json
  - docs/dev/default-config-matrix.md
  - electron/services/dcs-prod-flags-api.ts
  - electron/utils/dcs-prod-flags-env.ts
  - electron/utils/store.ts
  - harness/specs/tasks/context-orchestrator-authority-closure.md
  - harness/specs/tasks/dcs-context-view-registration.md
  - openclaw_runtime/src/agents/agent-tools.ts
  - openclaw_runtime/src/agents/embedded-agent-runner/run/attempt.ts
  - openclaw_runtime/src/agents/system-prompt-report.ts
  - openclaw_runtime/src/agents/tools/context-view-tool-surface.ts
  - openclaw_runtime/src/config/sessions/types.ts
  - openclaw_runtime/src/context-engine/dcs-context-tools-flags.ts
  - openclaw_runtime/src/context-engine/runtime-flag-ack.test.ts
  - openclaw_runtime/src/context-engine/runtime-flag-ack.ts
  - scripts/repository-artifacts.json
  - shared/dcs/context-view-tools.ts
  - shared/dcs/prod-flags-control.ts
  - shared/i18n/locales/en/settings.json
  - shared/i18n/locales/ja/settings.json
  - shared/i18n/locales/ru/settings.json
  - shared/i18n/locales/zh/settings.json
  - src/components/settings/DcsProdFlagsPanel.tsx
  - tests/e2e/dcs-prod-p0-settings.spec.ts
  - tests/unit/context-view-tool-surface.test.ts
  - tests/unit/dcs-prod-flags-control.test.ts
touchedAreas:
  - .gitignore
  - artifacts/dcs-context-view-registration-20261202/REPORT.md
  - artifacts/dcs-context-view-registration-20261202/SHA256SUMS
  - artifacts/dcs-context-view-registration-20261202/credential-scan.json
  - artifacts/dcs-context-view-registration-20261202/run-index.json
  - docs/dev/default-config-matrix.md
  - electron/services/dcs-prod-flags-api.ts
  - electron/utils/dcs-prod-flags-env.ts
  - electron/utils/store.ts
  - harness/specs/tasks/context-orchestrator-authority-closure.md
  - harness/specs/tasks/dcs-context-view-registration.md
  - openclaw_runtime/src/agents/agent-tools.ts
  - openclaw_runtime/src/agents/embedded-agent-runner/run/attempt.ts
  - openclaw_runtime/src/agents/system-prompt-report.ts
  - openclaw_runtime/src/agents/tools/context-view-tool-surface.ts
  - openclaw_runtime/src/config/sessions/types.ts
  - openclaw_runtime/src/context-engine/dcs-context-tools-flags.ts
  - openclaw_runtime/src/context-engine/runtime-flag-ack.test.ts
  - openclaw_runtime/src/context-engine/runtime-flag-ack.ts
  - scripts/repository-artifacts.json
  - shared/dcs/context-view-tools.ts
  - shared/dcs/prod-flags-control.ts
  - shared/i18n/locales/**
  - src/components/settings/DcsProdFlagsPanel.tsx
  - tests/e2e/dcs-prod-p0-settings.spec.ts
  - tests/unit/context-view-tool-surface.test.ts
  - tests/unit/dcs-prod-flags-control.test.ts
requiredTests:
  - pnpm exec vitest run tests/unit/context-view-tool-surface.test.ts tests/unit/dcs-prod-flags-control.test.ts tests/unit/dcs-flag-ack.test.ts --maxWorkers=1
  - pnpm run test:e2e:run tests/e2e/context-view-tool-surface.spec.ts tests/e2e/dcs-prod-p0-settings.spec.ts --workers=1
  - pnpm run typecheck
  - pnpm run build:vite
  - pnpm run lint:check
  - pnpm run contract:check
  - pnpm run i18n:lint
  - pnpm run comms:replay
  - pnpm run comms:compare
  - pnpm harness validate --spec harness/specs/tasks/dcs-context-view-registration.md
  - pnpm harness run --spec harness/specs/tasks/dcs-context-view-registration.md --dry-run
  - pnpm repo:artifacts:check
  - git diff --check
acceptance:
  - The persisted setting, launch environment, runtime effective mode, and source attribution agree for unset, primary, alias, conflicting, and explicit override configurations.
  - The per-session registration receipt contains exactly the four view tools when prerequisites and permissions pass, and none when a dependency, store, or permission check fails.
  - A loopback provider receives the same policy-filtered tool list shown by the outgoing request report.
  - Legacy profiles with an unset explicit-choice marker retain automatic discovery; an explicit off/on choice persists across launches and an inherited rollback disable wins.
  - All changed files are within this node's declared path set, and the focused desktop and runtime regression gates pass.
docs:
  required: true
  readmeTranslations: not-required
  files:
    - docs/dev/default-config-matrix.md
    - harness/specs/tasks/context-orchestrator-authority-closure.md
    - artifacts/dcs-context-view-registration-20261202/REPORT.md
---

This leaf isolates TF-1026 from the broader context-orchestrator closure. The older umbrella spec keeps its original baseline and remains the authority for TF-0493; this spec binds the DCS registration change to the commit immediately before the TF-1026 candidate.
