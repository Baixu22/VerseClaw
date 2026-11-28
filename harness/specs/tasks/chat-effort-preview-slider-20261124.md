---
lifecycleStatus: active
id: chat-effort-preview-slider-20261124
title: Replace the reasoning slider with a text preview slider
scenario: windows-ui-v2
taskType: implementation
intent: Use the supplied Aceternity Preview Slider interaction in the model menu, with localized reasoning text in the floating tooltip.
touchedAreas:
  - src/components/chat/ChatAgentEffortPopover.tsx
  - src/components/chat/EffortPreviewSlider.tsx
  - src/styles/chat-model-settings.css
  - tests/unit/chat-agent-effort-popover.test.tsx
  - tests/e2e/chat-agent-effort.spec.ts
  - tests/e2e/chat-model-settings-card.spec.ts
  - harness/specs/tasks/chat-effort-preview-slider-20261124.md
  - harness/specs/scenarios/windows-ui-v2.md
  - harness/specs/rules/ui-motion-material-system.md
  - docs/dev/chat-model-selection.md
  - README.md
  - README.zh-CN.md
  - README.ja-JP.md
expectedUserBehavior:
  - The model menu uses a 32px neutral track, vertical tick marks and a compact rectangular thumb.
  - The track and progress remain painted before hover, including Auto and both themes; the card exposes a 44px pointer target.
  - Hover, drag and keyboard focus show the selected reasoning level in a floating text tooltip.
  - Pointer movement previews all seven existing reasoning levels; releasing commits the nearest level through the existing agent store.
  - The tooltip follows the thumb with the supplied spring, tilt and elastic edge feedback.
  - Arrow keys, Home and End select levels; disabled controls cannot change or save effort.
  - Reduced motion retains readable previews and removes tilt, elastic deformation and edge shiver.
requiredRules:
  - ui-motion-material-system
  - i18n-locale-coverage
  - docs-sync
requiredProfiles:
  - fast
requiredTests:
  - pnpm exec vitest run tests/unit/chat-agent-effort-popover.test.tsx --maxWorkers=1
  - pnpm run typecheck:web
  - pnpm run build:vite
  - pnpm run test:e2e:run tests/e2e/chat-agent-effort.spec.ts tests/e2e/effort-intensity-smoke.spec.ts
  - pnpm run test:e2e:run tests/e2e/chat-model-settings-card.spec.ts
acceptance:
  - The supplied reference's avatar preview is replaced by localized text, with no image assets or image requests.
  - Real pointer dragging updates the preview before any persistence request and commits exactly once on release.
  - Seven levels remain auto, minimal, low, medium, high, xhigh and max.
  - Keyboard selection, disabled behavior and interrupted pointer interactions have automated coverage.
  - Agent-driven Electron screenshots verify tooltip text, track geometry and narrow layouts in light, dark and reduced motion.
  - Idle-state checks verify a painted track and progress, nine visible ticks and the 12 by 20px thumb before any hover.
docs:
  required: true
  paths:
    - README.md
    - README.zh-CN.md
    - README.ja-JP.md
    - docs/dev/chat-model-selection.md
---

The reference is the owner's local `preview-slider-official-runtime.html`,
derived from https://ui.aceternity.com/interactions/preview-slider. The component
keeps the interaction's motion parameters and replaces the circular image
preview with a compact text tooltip. Existing translations supply every level.
