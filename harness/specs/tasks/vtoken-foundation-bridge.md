---
lifecycleStatus: archived
id: vtoken-foundation-bridge
title: Verse Token Working Context assembly (production)
type: ai-coding-task
requiredProfiles:
  - fast
requiredRules:
  - vtoken-foundation-boundary
  - backend-communication-boundary
  - contract-first-boundary
---

## Current status, 2026-12-03

TF-0496 retired VToken after its measured token reduction missed the 10% materiality bar. The package, worker client, production input preparation, and installer payload have been removed. Legacy configuration still parses, but its values cannot enable runtime assembly; the host API methods remain as disabled compatibility responses. Status calls and enable requests identify the retired capability in their response. The goal and implementation details below document the historical feature.

# Verse Token → ClawX Working Context assembly

## Goal

Use `packages/vtoken` as the Working Context assembly layer under existing ClawX structure:

- **Sources**: workspace bootstrap markdown, optional tool schemas / memory outputs (md/jsonl stay on disk).
- **Path**: ingest* → UnifiedStore → assemble(task_hint, budget) → `## Working Context` on `extraSystemPrompt`.
- **Not a flat replace** of md storage, BlockStore, compaction, or business memory.

## Key paths

- packages/vtoken/src/vtoken/**
- packages/vtoken/src/vtoken/host_rpc.py
- openclaw_runtime/src/context-engine/vtoken-rpc-client.ts
- openclaw_runtime/src/context-engine/chat-turn-vtoken-injection.ts
- openclaw_runtime/src/agents/embedded-agent-runner/run/attempt.ts (production injection seam)
- electron/services/vtoken-bridge.ts (diagnostics host-api)
- electron/services/vtoken-api.ts
- electron/gateway/config-sync.ts (VERSE_VTOKEN_PACKAGE_ROOT)
- shared/vtoken/types.ts
- src/components/settings/VtokenBridgePanel.tsx

## Expected behavior

- Product default **OFF** for assembly and the host-api bridge. Both are explicit opt-in capabilities.
- Kill-switch: `VERSE_VTOKEN_ASSEMBLY_ENABLED=0` / `runtime.vtoken.assembly.enabled=false` / `VERSE_VTOKEN_BRIDGE_ENABLED=0`.
- Embedded agent attempts append budgeted Working Context after the runtime has
  resolved hook-adjusted bootstrap files and effective tools; failures never block the turn.
- Enabled DCS working-memory / compass / role-memory Blocks may be projected
  through the existing BlockStore into VT memory inputs. VT must honor the
  corresponding DCS feature flags and must not query a parallel store.
- Renderer never spawns Python; only `hostApi.vtoken.*` for diagnostics.

> **FP-P4-06 correction (2026-07-29):** this active specification previously
> claimed a product default of ON. The default is OFF, as locked by
> `docs/dev/default-config-matrix.md`, `vtoken-foundation-boundary`, and runtime tests.

## Historical test commands

The original Python package, VToken settings panel, and `vtoken:*` scripts were removed with the feature. These commands describe the retired implementation and are not current validation steps.

## Retirement regression tests

- `tests/unit/vtoken-bridge.test.ts` — legacy host API reports retired/disabled state and never starts a worker.
- `tests/unit/vtoken-tf0496-decision.test.ts` — legacy runtime configuration parses and cannot re-enable assembly; frozen A/B records remain consistent.
- `tests/unit/vtoken-default-off-documentation.test.ts` — package, workspace, and installer references match the retired boundary.
- `openclaw_runtime/src/context-engine/chat-turn-vtoken-injection.test.ts` — runtime assembly remains disabled.
