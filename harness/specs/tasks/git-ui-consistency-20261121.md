---
lifecycleStatus: active
id: git-ui-consistency-20261121
title: Unify Git review, workspace audit and worktree controls
scenario: windows-ui-v2
taskType: runtime-bridge
intent: Give conversation Git cards, repository review, audit and worktree management the shared neutral material and clear progressive actions.
touchedAreas:
  - src/components/file-preview/WorkspaceGitPanel.tsx
  - src/components/file-preview/ArtifactPanel.tsx
  - src/components/file-preview/WorkspaceReviewPanel.tsx
  - src/components/file-preview/WorkspaceAuditPanel.tsx
  - src/components/file-preview/MonacoDiffViewer.tsx
  - src/components/file-preview/GeneratedFilesPanel.tsx
  - src/components/layout/Sidebar.tsx
  - src/components/ai-elements/commit.tsx
  - src/components/assistant-render/GitHubCard.tsx
  - src/components/chat/SessionWorkspacePicker.tsx
  - src/lib/mock-host-bridge.ts
  - src/pages/Chat/ComposerGitStrip.tsx
  - src/pages/Chat/index.tsx
  - src/pages/Chat/SessionActivityPanel.tsx
  - src/pages/Settings/sections/StorageSection.tsx
  - src/stores/settings.ts
  - electron/utils/store.ts
  - electron/services/session-storage-api.ts
  - shared/session-storage-cleanup.ts
  - shared/types/session-storage.ts
  - src/styles/globals.css
  - src/styles/codex-git-surfaces.css
  - src/styles/codex-session-activity.css
  - src/styles/codex-workspace-panel.css
  - harness/specs/scenarios/windows-ui-v2.md
  - harness/specs/tasks/chat-output-visual-hierarchy.md
  - README.md
  - README.zh-CN.md
  - README.ja-JP.md
  - README.ru-RU.md
  - docs/modules/workspace-and-coding.md
  - docs/dev/session-worktree-storage.md
  - shared/types/workspace.ts
  - shared/types/git.ts
  - shared/host-api/contract.ts
  - src/lib/host-api.ts
  - electron/services/git-api.ts
  - shared/i18n/locales/*/chat.json
  - shared/i18n/locales/*/settings.json
  - src/lib/session-pull-request.ts
  - tests/unit/workspace-git-panel.test.tsx
  - tests/unit/session-storage-cleanup.test.ts
  - tests/unit/session-pull-request.test.ts
  - tests/unit/session-activity-pull-request.test.tsx
  - tests/unit/github-card.test.tsx
  - tests/unit/workspace-audit-panel.test.tsx
  - tests/e2e/workspace-git-panel.spec.ts
  - tests/e2e/session-worktree-storage.spec.ts
  - tests/e2e/git-ui-consistency.spec.ts
  - harness/specs/tasks/git-ui-consistency-20261121.md
  - harness/specs/fixtures/git-ui-consistency-20261121/**
expectedUserBehavior:
  - Git surfaces share semantic theme colors, compact type, line icons and clear secondary actions.
  - Audit entries can be searched and expanded to read full subjects, commands and paths; stale workspace responses never replace the active audit.
  - Worktree context, protection and path remain readable; filtering separates removable and protected checkouts.
  - The chat header and sidebar hover details show the branch from that conversation's coordinator binding. Storage shows linked workspaces and conversation names for each worktree, highlights running conversations, and can start a new session directly in an available worktree.
  - Pull requests created in Git review are persisted to the conversation; observing the current branch refreshes the latest draft/open/closed/merged state in the conversation and sidebar. Bound conversations in Storage navigate to their owner workspace and session.
  - The GitHub panel lists up to eight open issues as keyboard-operable links through the typed host API; the issue list is read-only.
  - Storage can persist a disabled-by-default worktree cleanup retention preference. It marks only clean, unbound, unprotected non-primary worktrees after the selected observed-age window; removal continues through host approval.
  - Review modes expose selection state and adapt to narrow panels; host approval and cleanup protections remain authoritative.
requiredProfiles:
  - fast
requiredRules:
  - renderer-main-boundary
  - ui-motion-material-system
  - i18n-locale-coverage
  - docs-sync
requiredTests:
  - tests/unit/workspace-git-panel.test.tsx
  - tests/unit/session-storage-cleanup.test.ts
  - tests/unit/session-pull-request.test.ts
  - tests/unit/session-activity-pull-request.test.tsx
  - tests/unit/workspace-audit-panel.test.tsx
  - tests/e2e/git-ui-consistency.spec.ts
  - tests/e2e/workspace-git-panel.spec.ts
acceptance:
  - Verify dark/light, narrow layout, keyboard focus, search, disclosures, worktree filters and approval feedback in a real renderer.
  - Verify PR lifecycle state projection, the read-only Issues list and storage-to-session navigation with controlled host responses.
  - Verify cleanup preference persistence, candidate age boundaries and protection resets without bypassing removal approval.
  - Preserve full paths and commit identity in expanded details and copy actions.
  - Label controlled inputs and agent-driven evidence; keep raw screenshots and first failures.
docs:
  required: true
---

Inventory: conversation GitHub cards and composer Git strip; Workspace Git file groups, diffs, branch history, commit form and tools; Workspace Audit permission/reflog timeline; SessionWorkspacePicker; Settings Storage worktree management.
