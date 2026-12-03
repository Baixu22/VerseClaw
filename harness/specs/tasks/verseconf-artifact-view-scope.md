---
lifecycleStatus: active
id: verseconf-artifact-view-scope
title: Keep managed artifact views within the current workspace and selection
scenario: gateway-backend-communication
taskType: runtime-bridge
intent: Keep VerseConf list and history results inside their active workspace and selection, and make plugin availability match the runtime registration state.
diffBase: 827051aeb3c137d0caa9452cac4441da7d91a778
touchedAreas:
  - harness/specs/tasks/verseconf-artifact-view-scope.md
  - docs/modules/integrations-and-surfaces.md
  - src/components/file-preview/ArtifactView.tsx
  - electron/services/workspace-permissions.ts
  - tests/unit/artifact-view.test.tsx
  - tests/unit/workspace-permissions.test.ts
  - tests/e2e/chat-artifact-panel.spec.ts
expectedUserBehavior:
  - Changing workspaces or artifact selection never displays a prior list, revision, or output path.
  - The optional structured-artifact section appears only when the Gateway registers VerseConf methods; registered-service failures remain visible and retryable.
  - A mounted artifact view refreshes plugin availability after the Gateway becomes ready following a plugin configuration restart.
  - The real Electron Gateway supports disabled and enabled plugin configurations, while read-only artifact mutations remain permission-gated.
requiredProfiles:
  - fast
  - comms
requiredRules:
  - renderer-main-boundary
  - backend-communication-boundary
  - api-client-transport-policy
  - host-events-fallback-policy
  - gateway-readiness-policy
  - error-governance-boundary
  - comms-regression
  - docs-sync
requiredTests:
  - pnpm harness validate --spec harness/specs/tasks/verseconf-artifact-view-scope.md
  - pnpm exec vitest run tests/unit/artifact-view.test.tsx tests/unit/workspace-permissions.test.ts --maxWorkers=1
  - pnpm exec playwright test tests/e2e/chat-artifact-panel.spec.ts --workers=1
acceptance:
  - List responses update the view only while their workspace request identity is current, including A-to-B-to-A switches and unmount cleanup.
  - History responses update the view only while both workspace and selected-artifact request identities remain current, including selection and workspace switches.
  - An unregistered VerseConf RPC hides the optional section; an error from a registered RPC remains visible and retryable.
  - A disabled-to-enabled plugin restart makes the optional section available without remounting the view.
  - A real Electron window and Gateway verify the plugin disabled and enabled settings paths and their corresponding UI states; mocked RPC tests supplement this integration check.
  - No result from a previous workspace or artifact selection appears in the current view.
docs:
  required: true
  readmeTranslations: not-required
---

This leaf isolates the ArtifactView consumer behavior. It keeps the existing typed host API and Gateway RPC contract, classifies only the read-only list/history methods as safe in every workspace mode, leaves artifact mutations gated, binds asynchronous responses to the active view scope, and hides the optional section when the runtime does not register the VerseConf methods.
