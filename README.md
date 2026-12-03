<p align="center">
  <img src="src/assets/logo.png" width="96" height="96" alt="Verse Claw logo" />
</p>

Review Center includes a collapsed, opt-in Change Context view for four comparison modes, digest-anchored comments and explicit review verdicts. Pull Changes uses the existing approval, Git and Coding journal owners; review approval never completes a task or merges code. See [Workspace and coding](docs/modules/workspace-and-coding.md). The Windows source-host acceptance and feature-gate rollback are documented in [Controlled rollout](docs/dev/change-context-review-loop/rollout.md).

Provider spend limits can be enabled explicitly with `runtime.providerBudget` for host, project and session scopes. Child calls inherit the session owner's workspace; reservations and unknown costs are retained by the runtime owner. See [Resources and observability](docs/modules/resources-and-observability.md) for coverage and accounting limits.

# Verse Claw

Task reports include context decisions per recorded model call: source selection, working-view revisions, character budgets, actual usage and request digests. Missing transport observations remain unknown. See [Context and memory](docs/modules/context-and-memory.md).

Shared material is checked against its source owner before each request. Claims retain applicability and conflict or supersession references; withdrawn or disputed content is replaced by its state and source reference.

Chat renders exact conversation IDs as title references. Open a reference to visit its conversation and return to the source draft. Drag a sidebar conversation into the composer to reference it. Sent references show a truncated, clickable @title. Archived conversations show read-only history and an unarchive action; deleted references show “Conversation not found”. Sending a reference supplies permitted recent messages to the current model and displays the actual read count and truncation state.

Runtime integrations can plan context maintenance against the task owner's action, time and cost budgets, with the full model window counted separately from managed character injection. Cache hit rates require input, cache-read and cache-write usage. Current-view recovery checks declared source pins and view revisions; completed reads remain charged when content is refused after revocation. Evidence readback uses the original Task receipts to reserve bytes, retain unfinished reads and deduplicate requests. See [Context and memory](docs/modules/context-and-memory.md) for these interfaces.

In **Settings → General**, choose a light, dark, or system theme, pick a preset or custom accent, and adjust conversation text from 12 to 22 px in a system, serif, or monospace typeface. The reading preview updates as you edit. Choices are saved on this device. Settings text size adjusts navigation, labels, and controls independently of conversation text. The accent also tints Settings pages, menus, and dialogs.

Activating a project keeps its directory and permission policy aligned with the runtime while preserving the selected model.

An idle task can continue after its lease expires in the same session generation and worktree. Recovery advances its ownership epoch to reject stale credentials; unresolved effects still require reconciliation.

After a Gateway restart, recovered tasks wait for the desktop's authenticated connection before admitting effects.

Restart recovery keeps each agent's `global` session and failure notice bound to that agent. In authority mode, a subagent's automatic continuation chain shares a two-attempt budget across delays and compaction; a new session generation starts a fresh budget.

Agents reuse compatible Gateway plugin state during startup; configuration and workspace changes retain their own loading scope.

Gateway configuration watchers load cron, MCP disposal and provider refresh execution when a reload needs them. Empty startup delivery queues leave sending and reply execution unloaded.
Handshake snapshots read cached health and update availability without loading probes or updater execution. Health refreshes keep sensitive results separate from the public cache.
Readiness challenge probes leave authentication and RPC execution unloaded until the connection sends its first request frame.

Native language parsers load when code analysis first needs the corresponding language.

Agent context and lifecycle execution modules load when a selected run starts; harness selection uses existing metadata.
Trajectory reads prepare their session data when requested; closing a connection releases its subscription.

Git initialization and worktree creation or switching are available inside the project menu, alongside the existing workspace choices.

Session tools support bounded discovery and read-only details for other sessions, including task goals, run references, observed actions and source availability. Task writers can publish versioned findings and artifact references with evidence. Shared materials are searchable in the current workspace, with exact version changes and model use recorded by their owners. Conflict history is bounded, and incomplete reads remain unknown. See [Sessions](docs/modules/sessions.md).

The collaboration detail shows model usage by session generation, task subtree, and original run, along with resource owners, task phases, and separate host, project, and session budgets. [Session activity](docs/modules/sessions.md).

Session controls retain drafts and show outcomes confirmed by their owners. Archive settings lists interrupted archive, restore and delete operations and continues the saved operation. Context changes verify the session generation; Storage preserves checkouts owned by tasks or sessions. Checkpoint recovery sends the current session generation and uses the conversation’s recorded working directory. Chat reads current connection readiness and session controls from the Gateway after reload.

Chat groups ordinary streamed text updates by animation frame. Approvals, cancellation, errors and completion publish immediately; completed message content stays stable while the active reply grows.

Long conversations use measured message heights to keep earlier loaded turns reachable within the DOM limit. History, preview and projection caches share a 32 MiB payload budget; evicted content reloads from the existing session and media owners.

Compatible filesystem subscriptions share native watchers while keeping independent filters and release handles. Knowledge sources resume after root recreation, and Main Git status reads share fresh results across windows.

Managed process lifecycles retain their shared executor until their own terminal result. Poll dispatch leaves room for stdin and cancellation, and captured output uses a shared byte limit with the existing artifact references.

Terminal PTYs and governed processes share declared host capacity. Known server ports are reserved before launch, stale terminal generations reject control, and uncertain exits retain their reservations for recovery. See [terminal resource ownership](harness/specs/guides/terminal-resource-ownership.md).

Resource pressure contracts new execution while running work keeps its slots. Agent queues have finite waiting limits and prompt cancellation. Disabling efficiency sampling stops diagnostic recording while resource protection and idle-process reclamation continue. See [resources and observability](docs/modules/resources-and-observability.md).

Opening the resource popover refreshes the current session's coordinator status and worker receipts.

Runtime-managed worktree ownership, creation stages and merge intent persist in SQLite across restarts. Replaced paths, incomplete setup and unknown merge outcomes retain their resources and reject stale execution credentials. See the [registration and recovery contract](harness/specs/guides/execution-domain-registry.md).

Managed tool effects combine task claims, session generations and durable checkout writers with the existing merge, freeze and cleanup owners. Writers persist between calls; unknown effects and background processes require owner reconciliation. The [writer contract](harness/specs/guides/checkout-writer-ownership.md) describes transfer, recovery and external-write boundaries.

Chat can continue the same conversation and task in another configured checkout. Migration retains the objective and artifact references, verifies source drain and target ownership, and resumes an interrupted transfer from its saved operation.

Session navigation restores the visible message and draft. Background work updates its own status while hovered or focused family rows stay in place. Empty projects, permission failures and dependency waits show specific reasons and existing next actions; dispatch plans remain separate from current queue observations.

Message Fork requires a recorded transcript boundary and shows why the action is unavailable. Suggestions to continue elsewhere use the existing editable Handoff preview; a new conversation is created only by its explicit action.

In **Settings → General** (and **Session & Recovery**), **Send while running** lets you choose whether messages sent during an active run steer the current run immediately (**Guide now**, default) or wait in the pending queue (**Queue**), replacing gesture-split shortcuts with a persistent preference synced to OpenClaw `messages.queue.mode`. Branching opens a conversation for your next message; summary handoff previews editable content before **Create and send**. Context organization and handoff sources keep technical details collapsed. [Conversation controls](docs/dev/chat-continuity-controls.md). If a scoped guidance reply is lost, check its receipt from the composer, even after that run ends. Confirmation clears only the unchanged submitted draft; later edits remain.

Handoff becomes available when the session identity finishes loading. Pending sidebar handoffs wait for that identity, and previews remain bound to the current session generation.
If activation is interrupted, retrying keeps the original child session and checks its generation before sending.

Conversations can initialize a Git repository, select an independent worktree, and restore its draft. `/storage` and **Settings → Storage** share a resource page for conversation files, process memory, and worktrees. [Usage and ownership](docs/dev/session-worktree-storage.md).

The chat header and session hover details show the branch bound to that conversation. Storage lists the workspaces and conversations associated with each worktree, highlights running conversations, and lets you open a bound conversation or start a new session directly in any available worktree. Its optional cleanup window marks clean, unbound, unprotected worktrees for review after 7, 14, 30, or 60 days; removal still uses host approval.

Pull requests created in Git review are recorded against the current conversation. The session view refreshes draft, open, closed, or merged status; the sidebar marks the latest observed pull request, and storage links each bound conversation directly. The GitHub panel also lists open issues with links to their repository pages.

Composer menus use opaque neutral surfaces in both themes, show model brand icons and complete model names, and identify linked worktrees in conversation status.

Opening a conversation activates its owning workspace and restores its draft. Branch controls refresh the displayed checkout; related conversations expand under their source and appear once in the searchable session menu. [Session navigation](docs/dev/chat-worktree-session-navigation.md).

Session lifecycle views replay raw v2 trajectory events through one assembler. Verifier completion reports route configured repair tasks to the lead for independent re-verification.

Skill choices persist in the runtime configuration, and managed skills can be uninstalled from their details. Agent Dev reports collect normal chat and tool events and deduplicate token usage.

**Chat, code, knowledge and agent execution in one desktop workspace.**

[English](README.md) · [简体中文](README.zh-CN.md) · [日本語](README.ja-JP.md) · [Русский](README.ru-RU.md)

[Module deep dives](docs/modules/README.md) · [Getting started](#getting-started) · [Architecture](#architecture) · [Development](#development) · [Troubleshooting](#troubleshooting) · [Documentation](#documentation)

Verse Claw is an Electron desktop application built on an embedded OpenClaw runtime. It combines conversation, project workspaces, coding tools, knowledge review, memory, multi-agent orchestration, messaging channels, schedules and runtime diagnostics in one local desktop product.

This repository is more than a renderer wrapper. It contains the React UI, Electron Main host, typed cross-process contracts, the vendored OpenClaw runtime, VerseBrowser, the VerseShell execution foundation, VToken retirement records, executable Harness specifications and the build/evidence/release pipeline.

> **Current status:** `0.4.9-alpha.0`, controlled preview. Windows x64 local workflows are the primary acceptance target. macOS/Linux have build targets, but platform-specific runtime validation is separate. Release, GA, live readiness and product approval are not implied by component graduation or agent-driven evidence.


Session reads recheck access before returning results and discard collected details when access is withdrawn during a read.


Source Set cataloging previews member additions, removals and order changes, records a revision and content digest on save, deduplicates retries with the same `idempotencyKey`, and reports member diffs on concurrent `expectedRevision` conflicts without altering underlying sources.

In Knowledge → Sources, preview one text attachment, capture or exported field table before saving it to Inbox or as a draft. The receipt opens the saved item. A draft revision uses its current version and edit delegation.

Updates with an idempotency key require the original revision. Replay receipts and conflict details are checked against current owner read permissions, including references removed by earlier operations.

## What is in the product

| Area | Current product shape | Deep dive |
|---|---|---|
| LLM and models | Account-based provider configuration, OAuth/API key/local auth, protocol adapters, model fallback, turn/session model overrides, streaming, tool loops, reasoning effort with a draggable text preview, usage and estimated cost | [LLM and models](docs/modules/llm-and-models.md) |
| Conversations and sessions | JSONL append-only session trees, runs, abort/stop/archive/delete, checkpoints, compaction, handoff/fork, searchable sidebar, persisted folders and long-session coordinator binding | [Sessions](docs/modules/sessions.md) |
| Context and memory | Context Orchestrator, 6,000-character managed-injection budget with separate post-orchestrator accounting, Workspace Context, context health, an unfilled circular chat TokenTag with compact recorded-source details and a Settings display switch, one reviewable Memory product over separate Role/Runtime stores | [Context and memory](docs/modules/context-and-memory.md) |
| Workspaces and coding | Workspace preflight, four permission modes, file preview, PTY terminals, web previews, Git operations, review panel, write journal, stale-write guard and auto verification | [Workspace and coding](docs/modules/workspace-and-coding.md) |
| Knowledge | Markdown/wiki-first library, Inbox → Draft → Steward → Proposal → explicit apply, Source Sets, OKF, Runtime Lessons/SEKB, provenance and governance | [Knowledge base](docs/modules/knowledge-base.md) |
| Multi-agent and tasks | Agent/Persona/Role separation, nine built-in roles, routing, team templates, resource-aware waves, subagent admission, Task Ledger, Task Loop and ClawGraph | [Multi-agent and tasks](docs/modules/multi-agent-and-tasks.md) |
| Task reports | Expand a persistent task card to inspect its source, runs, effects, candidate checks and retained evidence. Recorded model calls are counted once across coordinator and worker views; catalog prices are estimates and missing amounts remain unknown. | [Task reports](docs/modules/multi-agent-and-tasks.md) |
| Project and session navigation | Project names open their coordinator; the project view retains every explicitly associated coordinator across agents. Families expand within existing workgroups and show scoped tasks. Ledger history opens linked transcripts and checkpoint artifacts. Fork questions stay as drafts; Handoff creates and sends with restart recovery. | [Session and task flow](docs/modules/multi-agent-and-tasks.md) |
| Verse components | VerseGit repository/evidence control plane, VerseShell governed execution, VerseBrowser drivers, and retired VToken | [Verse tools](docs/modules/verse-tools.md) |
| Resources and observability | ResourceFabric with bounded per-operation latency feedback and memory/event-loop pressure control, background shedding, process tracking, token/cost limits and recovery. The Observability page lists model calls, tools and errors in time order. | [Resources and observability](docs/modules/resources-and-observability.md) |
| Integrations and other surfaces | 15 channel types, schedules, Skills/MCP, Inbox, remote tasks, Code Review, VerseConf documents, media, Billing and Agent Dev | [Integrations and surfaces](docs/modules/integrations-and-surfaces.md) |

The Governance health audit can inspect the current workspace or an admitted Source Set. Read the saved report separately from starting a new check. Reports show per-check completion, coverage, evidence, versions and criteria. Duplicate candidates, condition variants, stale items, broken links, missing sources and conflicts remain review findings. Index health describes retrieval availability only. A finding opens a draft or proposal workflow only after you choose its handoff action.

The detailed module documentation is currently maintained in Simplified Chinese; code paths, API names and linked evidence are language-neutral. The root READMEs remain the multilingual entry points.

Chat text and the input share the available conversation width. Adjacent tool operations form a folded group after each progress explanation. Folded summaries show an unboxed semantic icon and the latest operation text, entering left to right once with a continuous white running shimmer. Only the current running folded summary animates its Lucide icon; expanded rows and settled operations keep static icons, including on hover. Reduced motion keeps icons and text static. Expanded tool and command rows keep their progress strips, background, timer and completion check. Icons reflect file types, Git, browser actions, tests, builds, packages, memory, databases and agents. Expanding a group shows its calls, arguments, results, command output and file changes in order. Completed groups stay static and retain manual disclosure state. Final replies, delivered resources and pending requests remain accessible. Long previews keep wrapping and copy the complete retained content. Completed replies keep response-aligned actions and usage information.

Bookmark a turn from its left-rail preview, then use the bookmark control to jump between saved turns. Tool details expand smoothly and use smaller summary text. Workspace actions and Settings navigation show the shared tooltip.

While a reply is in progress, the turn summary distinguishes thinking, processing tool results and writing. A failed parallel call names its target while other calls continue.

Session status differentiates its surface by layer: co-planar inline auto-expansion blends calmly into the conversation paper as a single-sheet, shadowless surface with hairline dividers, while manual overlay reopen uses a 3-plane warm matte paper hierarchy without specular highlights or nested wireframes. Sub-agent rows reuse the session list's shared status glyphs, completed processes stay folded into history, opening a process uses the same terminal view as the conversation with scroll-preserving log updates, matched tool calls and results share one disclosure, and diagnostics stay at the end.

The session environment appears after actual changes or activity and supports two inspector states: automatic co-planar inline expansion on wide viewports (shifting the conversation stage left so nothing overlaps, with direct dismissal) and manual upper-layer floating reopen when clicked again after closing. While closed, a toolbar ambient pill summarizes session facts and a 3-plane diagnostic card surfaces actionable blockers, conflicts, or high context pressure. Closing the workspace preserves its tabs and selected content. The latest observed pull request for the current worktree branch appears with its draft, open, closed, or merged state and a direct open action.

Empty Chat shows a project picker below the composer; its menu includes local checkout and linked-worktree controls. Loaded empty chats retain these local controls when the Gateway disconnects. Starter actions open through Quick start. When files change, a compact review bar above the composer shows the branch and unique changed-file count; Review changes opens the review panel, while branch search, checkout, and worktree actions stay in its menu. The composer controls and review bar adapt to the conversation column, while live command output stays in event order and wraps within that column.

On touch screens the composer actions have a minimum 44 px target. Rejected plan updates stay in the execution details instead of replacing the displayed plan.

Composer model, knowledge and permission menus share a compact surface and the add menu's blur transition. Menus stay within the window, close when another opens, and support Escape and reduced motion.

The composer model button opens a compact reasoning card with the current model and a Preview Slider. Clicking the model unfolds a searchable, provider-grouped Rare UI picker and hides the reasoning controls. The slider's floating preview shows localized effort text. New chats start with your last available model; existing chats retain their own choice. Switching applies to subsequent messages. Agent defaults are managed in Settings.

Pending runtime approvals replace the owning conversation's input area with the command, working directory and offered choices. The rest of the page stays usable; resolving the requests restores the original input, draft and attachments.

Questions, choices, plan proposals and permission requests use one decision surface in the composer's position. Runtime approvals take priority, followed by workspace permissions and other requests. The draft stays mounted while the decision surface is active and returns when requests are resolved; interrupted question selections are retained. These surfaces share the composer's material, rounded outline and action row. Running plan progress leaves the composer when its run ends, and its history remains in the process disclosure. The activity panel reuses the sidebar's session rows, including pinning, rename and context menus.

Conversations show what a turn produced, whichever tool produced it. Audio and video play in place with native controls, and say so if a file is missing, too large or unplayable. Images from any source share one viewer. Remote image and media attachments offer an open action. Charts draw their declared type with a data table available, and other structured resources get a labelled fallback card.

User messages and replies render Markdown tables, task lists and fenced code. GitHub repository links display the GitHub icon and `owner/repo` in a compact pill. In a sentence, `owner/repo#42` and `owner/repo@abcdef1` link to the issue and commit. Select a recognized session ID or session key to open its conversation. Long messages open with a short preview. Message copies include the full Markdown with recognized API keys masked. Sending or explicitly editing your message uses the original text.

The editor marks recognized references and Markdown syntax as you type. Select Preview to view formatted Markdown, LaTeX, JSON, Git diffs or a long draft in the editing area. Edit source restores the original draft. Recognized keys are masked in the editor and in copied or cut selections. Sending uses the original value.

The References row shows a count and a short summary as you type. Expand it to open a repository, session or workspace file, or to copy a color or dimensions. For example, try `repo:facebook/react`, `src/App.tsx:42`, `npm:zod`, `#0EA5E9` and `1280×720`.

Type `@` to find knowledge source sets, local agents, Task Ledger nodes, MCP servers, scheduled jobs, channels, workspace panels and app pages. Selecting an item inserts a visible prompt token such as `@set:release`, `#TF-0989` or `@route:task-ledger`. Selecting its rendered reference opens the corresponding local surface, and the token remains in the prompt sent to the model.

Paste a repository or URL on its own to show its reference in the composer. Websites display their link text with a site icon. Hover or focus the link for half a second to see its 16:9 preview when available. Select **Edit link** to return to the original text. A typed link offers **Show reference**. References inside a sentence are available from the References list. Pasting a recognized conversation ID or key on its own displays a one-line title that opens the conversation. Use the pencil button to edit the original identifier.

In conversation messages, a bare URL shows a quiet domain capsule, while a standalone URL shows its host and path. Link-only lists become source cards, and replies with at least three unique external URLs include a collapsible source list. Hover or keyboard-focus a conversation URL for 500 ms to open a 300 px preview card with available page details and actions. The composer keeps its existing 208 px image preview.

## Current maturity boundaries

| Label | Meaning |
|---|---|
| `default` / `advanced` | A current product surface, within the stated controlled-preview boundary. Not a GA claim. |
| `internal` | Implemented or exposed internally without an independent user product entry. |
| `shadow` / `experiment` | Observation or bounded experiment; it does not own routing, writes or approval. |
| `retired` | Kept only for compatibility, provenance or rollback inspection. |
| `agent-driven` | Evidence produced by an agent and labeled as such. It is not real-human evidence. |

The current machine-readable component catalog contains 54 rows: 13 default, 12 advanced, 23 internal, 6 retired and 0 experiment. Classification is not runtime proof. See the [component disposition matrix](docs/dev/component-disposition-matrix-20261021.md).

Important current defaults:

- Workspace Context and read-only DCS context tools are on under their declared health and permission gates.
- Runtime Memory injection, SEKB automatic writeback and browser private-network access are not default-on.
- SEKB records explicit use of a principle by its version and run, with operational and independently graded outcomes kept separate. The explicit working-view pilot also binds resolved experience references to observed HTTP requests and their originating tool actions by checkpoint and attempt. Memory feedback remains diagnostic and does not affect retrieval ranking or retention. See [RSI evidence and boundaries](docs/dev/rsi-capability-and-boundaries.md).
- Controlled RSI prompt research records parent versions, training attribution and frozen validation decisions. Staged candidates bind to a separately sealed evaluation plan.
- Explicit experience-catalog experiments compare no experience, a full compliant catalog, a conditional catalog and a size-matched random catalog. Request reports distinguish offered entries, final retained entries and observed delivery; see the [request capture contract](harness/specs/tasks/autonomy-context-c09.md).
- Optional procedural experiences can leave the active catalog after verified selection opportunities and return when their conditions reappear. Cooldown preserves source records, bypasses pinned and critical entries, and records recovery actions and read costs through the existing owners.
- [Experience learning](harness/specs/tasks/autonomy-context-c10.md) preserves source attempts, counterexamples, version lineage and isolated transfer libraries. [Paired experiments](harness/specs/tasks/autonomy-context-c13.md) freeze interventions and recompute outcomes, complete call costs and run duration from owner records.
- The live experiment runner accepts `--comparison main` for four arms at the same checkpoint, with up to four requests per arm. Its default `relevance` comparison keeps the two catalog arms; retained requests and artifacts support offline replay.
- VToken is retired; its old environment/config names cannot re-enable production assembly or the sidecar.
- VerseGit and VerseShell remain default-off; their host integrations retain the boundaries described below.
- Dreams is retired. Image Generation is developer/test-gated rather than normal product navigation.
- `liveReady=false`, `productApproved=false` and `defaultOn=false` remain product locks.

<!-- VERSE-TOOLS-BOUNDARY-START -->
**VerseGit bounded coding loop:** default-off, not approved for general availability. The bounded win32-x64 M1 provider supplies repository facts; candidate verification uses VerseShell, while the host owns the write journal and Git apply. M4 landing/admission is unauthorized; `liveReady=false` and `productApproved=false` remain locked. VerseShell stays default-off. VerseBrowser accepts only available runtime actions with an owning session; host-only approvals cannot be supplied by the model, and request-level private-network checks cover redirects and subresources. See [Verse tool boundaries](docs/modules/verse-tools.md).
<!-- VERSE-TOOLS-BOUNDARY-END -->

See the [default configuration matrix](docs/dev/default-config-matrix.md), [product semantics](docs/clawx-product-semantics.md) and [capability claims](shared/capability-claims.ts) before changing a default or making a release claim.

## Inside the app

The screenshots below were captured from the Windows Electron source build on 2026-10-05. The header now uses the later B2 identity. The Knowledge capture explicitly enables `memory-wiki`; no model account or model request was used.

| **Chat and task entry**<br>[![Chat and task entry](resources/readme/2026-10-05/en/chat.png)](resources/readme/2026-10-05/en/chat.png) | **Knowledge library and review entry**<br>[![Knowledge library and review entry](resources/readme/2026-10-05/en/knowledge.png)](resources/readme/2026-10-05/en/knowledge.png) |
| --- | --- |
| **Task Ledger**<br>[![Task Ledger](resources/readme/2026-10-05/en/tasks.png)](resources/readme/2026-10-05/en/tasks.png) | **Models and provider settings**<br>[![Models and provider settings](resources/readme/2026-10-05/en/settings.png)](resources/readme/2026-10-05/en/settings.png) |

See [visual provenance](resources/readme/2026-10-05/README.md) for capture conditions and hashes.

<a id="getting-started"></a>

## Getting started

Prerequisites:

- **Node.js 24.16.0 or later in the 24.x line** and Git. Earlier Windows Node 24 releases can crash in TCP connections.
- **pnpm 11.2.2**, pinned in `package.json`.
- Network access for dependencies, Electron, uv and agent-browser.
- A provider account or a compatible local model service.

Run from the repository root:

```sh
git clone https://github.com/Baixu22/VerseClaw.git
cd VerseClaw
corepack enable
corepack prepare pnpm@11.2.2 --activate
pnpm run init
pnpm --dir openclaw_runtime install --frozen-lockfile --ignore-scripts
node node_modules/electron/install.js
pnpm dev
```

`pnpm dev` builds VerseBrowser, the embedded runtime and bundled skills before opening Vite and Electron. The Gateway normally needs 10–30 seconds to become ready. A Vite page alone does not provide the full Electron Host services.

Queued configuration reloads already included in a successful Gateway launch are consumed at startup. Later changes and explicit restart requests run after the current startup or restart finishes. An explicit stop cancels pending restart work, including cooldown waits and startup recovery.

Source launches initialize session services through the normal runtime startup path in both ordinary and test windows.

Built Gateway startup tries native loading for resolved JavaScript doctor contracts before preparing SDK aliases. Windows plugin file URLs are converted to filesystem paths for native loading and cache invalidation. Mounted source overlays and external plugins keep their own contracts, and migration checks still run. Bundled channel lists and ID lookups share metadata within each root scope; channel aliases and per-request disablement use the same view. After `pnpm run build:runtime`, use `node scripts/measure-gateway-startup.mjs` for an isolated, loopback-only comparison with fresh caches; every accepted sample must exercise the loader and complete an authenticated RPC.

Gateway reuses its current plugin metadata for runtime entry, static model catalog and model alias lookups, and plugin activation. Telegram and Matrix migration discovery loads legacy data readers only when matching files exist. Reach Readers initializes browser and transcription services when its first tool executes. Desktop builds overlap renderer compilation with the embedded browser's patch/compiler steps and Electron builds, wait for every output, and retain source and output provenance.

Gateway reconnects reuse an authenticated device token for the same device, endpoint and shared credential. A device-token mismatch triggers one shared-credential bootstrap in the same connection attempt. Paired devices authenticate from their approved record independently of pending pairing requests. Managed processes retain Node bytecode in the temporary directory and flush it after startup for reuse across crashes. Explicit `NODE_COMPILE_CACHE` and `NODE_DISABLE_COMPILE_CACHE` settings take precedence.

First session:

1. Complete Setup.
2. Configure and validate a provider/model.
3. Choose a project directory, permission mode and workspace.
4. Send a scoped conversation and inspect the workspace panel.
5. Resolve approvals in Inbox.
6. Use Knowledge or Memory only through their review surfaces.
7. Manage a conversation from its row: hovering shows Pin and ⋯ (rename, move to a workgroup, mark unread, fork, hand off, copy, archive with Undo, delete); right-click opens the same menu, and long titles scroll while hovered.
   Related conversations use a shallow indent and a quiet guide; their count stays visible when expanded or collapsed. The compact header keeps unboxed workspace and conversation names. Click the title to search, switch or return to a source conversation; More holds checkpoints, fork, handoff, refresh, recovery, migration and memory tools. Starting a new conversation saves the current draft first; a refused creation keeps the source conversation and draft. Dark mode separates the sidebar, reading surface and raised composer with graphite tones. Empty task scopes remain available from the header. Settings → Session & Recovery offers a quiet display preset.
8. While a conversation runs or waits for you, the sidebar bell uses the same animated status as its row; settled activity uses a static semantic icon. When idle, the bell shows the latest unread result and returns to its bell glyph after the feed is read. Its badge counts unread activity. The panel shows running conversations with elapsed time, plus completion, error and approval events. System alerts can be toggled there or in Settings → Session & Recovery. The Settings control stays bottom-anchored when the sidebar is collapsed.

Configured packages are listed in Releases. A build target does not guarantee a downloadable package for the current version.

| Platform | Configured artifacts | Validation scope |
|---|---|---|
| Windows x64 | NSIS | Primary controlled local acceptance target |
| macOS x64 / arm64 | DMG, ZIP | Build targets; capability-specific validation required |
| Linux x64 / arm64 | AppImage, DEB; RPM x64 | Build targets; graphical runtime required |

<a id="architecture"></a>

## Architecture

The ordinary request path is:

```text
React renderer
  -> typed host facade (src/lib/host-api.ts)
  -> preload IPC
  -> Electron Main (authorization + dispatch)
  -> Host service and/or Main-owned Gateway WebSocket RPC
  -> embedded OpenClaw runtime
```

Runtime events return through Main and `host-events.ts` to renderer stores. Local files, terminals and Git can complete in Main without traversing Gateway.

This is not a universal `WS -> HTTP -> IPC fallback` chain. Renderer pages must not open direct Gateway connections or add direct Electron IPC calls. `shared/host-api/contract.ts` is the typed shared boundary.

```mermaid
flowchart LR
  UI["React renderer"] --> HOST["Typed host facade"]
  HOST --> IPC["Preload IPC"]
  IPC --> MAIN["Electron Main"]
  MAIN --> SERVICES["Desktop host services"]
  MAIN --> GW["Gateway WebSocket RPC"]
  GW --> RUNTIME["Embedded OpenClaw runtime"]
  RUNTIME --> EVENTS["Runtime events"]
  EVENTS --> MAIN --> UI
```

Main repository layers:

- `src/`: renderer, pages, components, Zustand stores, Host facade, i18n and styles.
- `electron/`: Main services, IPC security, Gateway supervision, preload and desktop utilities.
- `shared/`: Host API/events, domain types, i18n resources, authority/default manifests.
- `openclaw_runtime/`: vendored runtime, Gateway, agents, tools, channels, packages and extensions.
- `packages/` and `resources/`: VerseBrowser, VerseShell, skills, plugins and native assets. VToken's former Python sidecar was removed after TF-0496.
- `harness/`, `tests/`, `scripts/`: executable policy, tests, automation and evidence tooling.

See the [architecture guide](docs/architecture-overview.md) and [repository layout](docs/dev/repository-layout.md).

## Local data and privacy

No separate database server is required.

- Desktop settings and exports live under Electron `userData`.
- Runtime configuration normally lives under `~/.openclaw`, with `OPENCLAW_CONFIG_DIR` support.
- Sessions use JSONL transcripts; runtime state also uses SQLite.
- Token history is aggregated from structured session usage records. Costs are estimates.
- Daily model usage keeps different years separate and displays the year in each date label.
- Knowledge uses a `memory-wiki` vault plus local governance metadata.
- Knowledge imports keep same-named sources separate, reviewed creates reject collisions, and interrupted governance commits resume from recorded Wiki effects. Removed preinstalled skills stay removed across restarts.
- Watched folders reconcile additions, updates and withdrawals into versioned review candidates, including changes missed while the app was stopped.
- In Chat, Research checks whether the retained passages support each part of the question. Supported parts remain available when another part has conflicting or insufficient evidence, and unresolved questions remain visible. Research can finish with verified lexical evidence when optional vector search or reranking is disabled. Expand a Research step to inspect its query origin, retrieved sources and lanes, support verdicts, fallback reasons, and DCS-retained evidence. Remote Wiki search uses the configured embedding or reranking service when its cost fits the request budget. Research over Memory or All uses the current lexical index for shared-memory search, records the keyword-only fallback and stays under the same per-request retrieval budget.
- Settings → Models & services → Knowledge operations separates saved configuration from component status and the latest retrieval. Expand runtime details to inspect the active vector space, actual retrieval path, fallbacks and sources retained by DCS.
- Reproducible offline chunking and DCS comparisons include an explicit prompt format that removes duplicate source fields while retaining full source JSON and excerpts. Paired answer preparation freezes the actual messages and request bodies; readback verifies archived requests and responses. See the [evidence-unit experiments](docs/dev/project-rag/EVIDENCE-UNIT-EXPERIMENTS.md).
- Memory suggestions follow the current session's agent and provider. Cancelling Research stops waiting for memory sources, aborts supported remote embeddings on the client, and stops the local QMD query process. The 15-second `memory_search` deadline also cancels pending searches. Runtime Lessons recheck source versions before returning advice or recording exposure.
- Librarian questions and bounded follow-ups use admitted evidence through the configured Gateway model; exact quotations and source versions are checked. Partial reads, known conflicts, rejected-source reasons and model failures remain visible. Saving an answer as a draft preserves its conflict and rejection details with its admitted-source lineage. Studio keeps review-only excerpts.
- Knowledge uses the main chat’s question bubbles and reply formatting. Click the orange assistant beneath its latest idle reply to pet it. Minimize the conversation to follow its progress from the corner.
- Open the composer’s **Knowledge** button, choose **Knowledge Assistant**, then open **Conversation history** to resume a saved thread. **Attach knowledge page** searches and attaches a page to this message; the **+** menu opens that search directly. The book icon beneath a chat reply takes it to the knowledge assistant. **Send to** returns a selected question, answer and citations to the named chat.
- Start a message with `@knowledge` or `@知识库助手` to show the knowledge assistant’s current activity. Add a question to query inline. The character and operation log follow retrieval, source reads, answer generation and citation checks, then show the answer and sources.
- Chinese lexical retrieval, bounded long-document continuation, a provider-scoped embedding cache and version-bound Steward findings share the same admission boundary. An opt-in public GitHub directory connector sends updates and withdrawals to Inbox; other SaaS connectors are not implemented.
- Logs, traces, screenshots, Task Forest state and handoffs are local working data unless explicitly curated.

Local storage does not mean offline execution. Content sent to online models, channels, browsers or external tools reaches those services under their configured credentials and network policy. Keep secrets and private transcripts out of commits and public issue reports.

VerseBrowser: install/dev/build compile the embedded module automatically. The 81-method contract is not 81 implemented Electron capabilities; see [invocation and driver limits](packages/README.md#versebrowser-integration-and-invocation). Private-network navigation requires a Main-owned approval bound to the session and origin. Agent-driven verification performs that approval in Main; caller-supplied approval markers grant no access. Full access stays bound to the approved tab and origin. Network details, request comparisons, parameter candidates and JS snippets are redacted when the approval changes during a read. Background JS, SourceMap and replay requests use the same profile network policy. A replay approval permits one dispatch, including when its response is lost. Replay rejects credential fields in URLs, headers and request bodies before preparing a draft. Cancelling or pausing a task aborts its run; late callbacks cannot overwrite a retry. Failed navigation clears its wait state so subsequent navigation starts independently. Closing a browser session immediately revokes its private-network approvals and releases occupancy after the original window confirms it has closed. A late opening result cannot restore a revoked approval or overwrite its replacement.

<a id="development"></a>

## Development and validation

Concurrent local agents use the [shared execution queue](scripts/resource-queue/README.md) for resource admission, memory limits and verified receipts. Task Forest queries expose current execution facts and flag summaries that predate those receipts.

Common commands:

| Command | Purpose |
|---|---|
| `pnpm dev` | Prepare resources/runtime and start Electron development |
| `pnpm run build:vite` | Build renderer and Electron bundles |
| `pnpm run build:runtime` | Build embedded runtime and smoke-test Gateway startup |
| `pnpm run typecheck` | Rebuild VerseBrowser declarations, then check all node/web/test types |
| `pnpm run lint:check` | Lint without modifying files |
| `pnpm test` | Root test groups and selected regressions |
| `pnpm run test:recovery:light` | Focused harness loading and interrupted bytecode-cache checks with one worker |
| `pnpm run test:recovery:tiny` | Workspace exports, native SDK boundaries and plugin loader configuration in one Node process with a 96 MiB heap limit |
| `pnpm run test:e2e` | Build and run Electron Playwright |
| `pnpm contract:check` / `pnpm i18n:lint` | Host contract and four-language coverage |
| `pnpm run harness:ci` | Repository Harness baseline |
| `pnpm run repo:artifacts:check` | Source/evidence/archive boundaries |
| `pnpm run docs:policy:validate` | Durable documentation policy |

For task-spec work:

```bash
pnpm harness context --spec <task-spec>
pnpm harness validate --spec <task-spec>
pnpm harness run --spec <task-spec> --dry-run
```

UI changes should include Electron E2E and en/zh/ja/ru strings. Communication changes also require `pnpm run comms:replay` and `pnpm run comms:compare`. Packaging success, installer success and release authorization are separate facts.

The [personal-agent QA pack](openclaw_runtime/qa/README.md) runs ten Gateway scenarios with a scripted provider and deterministic final-state checks. Its source-host evidence covers control flow, denial and recovery; live-model quality and packaged behavior have separate acceptance gates.

The [Responses acceptance contract](harness/specs/tasks/product-acceptance-space-bunny.md) covers text after reasoning, one tool round trip, session isolation, cancellation and provider failures on a configured local service. An interrupted Responses stream cannot finish a turn successfully or dispatch an incomplete tool call. These checks do not approve a model or a release.

The [core product matrix](harness/specs/tasks/product-acceptance-matrix.md) maps nine journey groups to frozen test sources and records each batch's execution results and outstanding acceptance checks. Serial batches can reuse the same verified build with `--build-proof`; their execution budgets follow the declared case timeouts.

See [development and validation](docs/modules/development-and-validation.md) for the full gate map and evidence rules.

<a id="troubleshooting"></a>

## Troubleshooting

| Symptom | What to check |
|---|---|
| Knowledge shows `unknown method: wiki.status` | Use Knowledge configuration to enable plugin loading and `memory-wiki`, then initialize the vault. Configuration reports any existing plugin policy that blocks activation. |
| Wrong pnpm version / install failure | Check Node.js 24.x, pinned pnpm, both dependency workspaces and lockfiles. |
| Missing Electron executable | Run `node node_modules/electron/install.js` and check download connectivity. |
| Gateway stays unavailable | Inspect Settings → System & Runtime and logs; run Doctor before Doctor Fix. |
| Provider or channel unavailable | Check auth, model, plugin enablement, account status, proxy and real request/delivery evidence. |
| Tool write or command is blocked | Check workspace root, permission mode, path boundary and Inbox approvals. |
| E2E reports stale runtime | Run `pnpm run build:runtime`; rebuild the app as well if app sources changed. |
| Electron fails on headless Linux | Provide a display server, for example `xvfb-run -a pnpm run test:e2e`. |
| VerseConf PPTX export fails | Check plugin activation and the three-record template limit; use Markdown for longer outlines. |

<a id="documentation"></a>

## Documentation

| Topic | Entry points |
|---|---|
| Module-by-module current implementation | [Module deep dives](docs/modules/README.md) |
| Architecture and data flow | [Architecture guide](docs/architecture-overview.md) · [Runtime control planes](docs/dev/runtime-control-planes.md) |
| Product boundaries and defaults | [Product semantics](docs/clawx-product-semantics.md) · [Default configuration](docs/dev/default-config-matrix.md) · [Component matrix](docs/dev/component-disposition-matrix-20261021.md) |
| Knowledge and context | [Knowledge system](docs/enhancements/knowledge-persistence/README.md) · [Context Runtime Kit](docs/context-runtime-kit/README.md) · [Context orchestrator](docs/dev/context-orchestrator.md) · [Memory control plane](docs/dev/memory-control-plane.md) |
| Agents and tasks | [Role-first design](docs/role-first-design.md) · [Multi-agent orchestration](docs/multi-agent-orchestration/README.md) |
| VerseGit / VerseShell / VerseBrowser | [VerseGit control plane](docs/dev/versegit-validation-layer/README.md) · [VerseShell status](docs/dev/verseshell-foundation/STATUS.md) · [VerseBrowser integration](packages/README.md) |
| Development and evidence | [Development docs](docs/README.md) · [Agent Dev](docs/agent-dev-control-plane.md) · [Repository layout](docs/dev/repository-layout.md) · [Harness](harness/specs/) |

Historical plans and acceptance snapshots have their own dates and candidates. Current behavior should be established from source, default manifests and fresh evidence, not from the age or length of a design document.

## Contributing and license

Keep changes scoped, provide relevant validation and update all four root READMEs when behavior changes. For a functional or architecture change, also update the relevant module document under `docs/modules/`, the product semantics/default matrix when applicable, and reusable Harness specifications.

Verse Claw builds on [OpenClaw](https://github.com/openclaw/openclaw) and the ClawX work by the ValueCell team. The repository uses the [MIT license](LICENSE). Bundled components retain their own licenses and source obligations, including [VerseShell notices](resources/verseshell/SOURCE.md). Compact conversation/workspace interactions, including web-search source cards, adapted from [Rare UI](https://rareui.com) by Swami Malode retain attribution under `src/components/rareui`.

### Persistent task execution

Cancellation waits for the assigned run and pending effects to finish. Restored sessions retain their task binding after identity validation. Read-only forks can inspect conversation history, and delayed replies keep their original session and workspace.

A local workspace with an established task keeps its original environment during first-run setup, so automatic Git initialization cannot invalidate later session restoration.

Worker details show task acceptance from the task owner for the displayed session. Once the task owner accepts the verified evidence, refresh to read the accepted result. Recorded verifier checks and task-owner acceptance are shown separately; worker links in the ledger open their transcript panel.

Task Ledger → Persistent tasks saves objectives, constraints and acceptance checks independently of chat history. Sessions claim tasks in a repository shared by its local Git worktrees. Task execution checks ownership before managed tool calls and restores the current goal before model requests. Configure either an exact file-content check or a command check with declared input files; commands use the existing tool permissions. See [task-system architecture](docs/dev/durable-task-system/PLAN.md).

Ask the project coordinator to plan a goal. The task panel shows the saved tasks and plan versions, including the next action, assumptions, and pending decisions. A revision preserves prior tasks and acceptance records.
Ask the coordinator to take the next step in that plan. It claims the first task whose dependencies have passed acceptance and waits if another plan task in the project is still being worked on.
Open the plan’s task menu and choose **Dispatch next plan task** to start one worker. Dispatch requires a project token or cost budget. The worker uses the configured role and model policy.
Completed workers resume the coordinator that started them. Completion retries preserve its session generation. Results for a replaced generation or a coordinator that handed off are rejected before a model call; the successor resumes from the saved task checkpoint.
After a Gateway restart, an interrupted coordinator with a valid task claim resumes from the saved checkpoint once the previous process has exited and no task effects are unsettled.
Pausing dispatch keeps the current run and lets you cancel its task or reconcile pending effects. Stopping a run keeps the task and its checkpoint.
Cancelling a delegated task stops its worker and prevents late results from resuming the coordinator. A failed worker with settled effects releases its claim and leaves an unaccepted checkpoint; the coordinator can continue an independent ready task within its budget.

Managed worktree cleanup preserves historical task artifacts under verified Git references and records the retained bytes in the original task history. Agents can trace acceptance and read those artifacts after the checkout is removed. Active tasks, unresolved effects and artifacts without a matching retained snapshot keep the checkout available.

Cleanup retains ignored files, hidden Git index edits, and in-process files or permissions without a verified retained copy. Git and Storage deletion entries use the same hidden-index check; a confirmed native dirty-file refusal keeps the checkout retryable, while an unknown deletion result retains its execution reservation.

Git and Storage deletion also serialize their final ownership check and native removal with Task creation and claiming, so a new task cannot claim a checkout while it is being removed.

Changing the implicit main agent's model or name preserves its workspace inheritance, so later project switches remain the execution directory source. Explicit agent workspace settings remain explicit.

Search and filter the task list, then load further pages. Agents can suggest related tasks and decompose a goal into dependent tasks while retaining the parent goal and constraints. Cancelling a plan waits for in-flight effects to settle. Acceptance and recovery read receipts from the existing runtime owners.

Conversation tasks are managed by the agent. The task strip shares the execution tray above the input. Its collapsed row shows the objective, a neutral step count and actions when attention is needed; current steps open on demand. Click it to expand the live steps; archived plans remain in the turn summary. Finished run steps retain the task’s current acceptance state, and an accepted task folds to a receipt. Its menu copies the task ID, opens the Task Ledger or hides the strip. The knowledge control combines source, invocation mode and retrieval profile in one menu; non-local profiles remain visible on the control. Queued messages and failures appear inside the input, while checkpoint and intervention records open on demand. A failed initial task read offers an inline refresh and preserves the draft. The session task header stays quiet when its scope is empty. The session status panel shows context usage, connectors, reviewable changes and background work. Changed files reveal a review strip, with branch and worktree operations in its menu. The composer preserves model names and uses a single-line ellipsis only when they exceed the available width; the full identity remains in the tooltip and model list. Send, Stop and Resume share a circular button with a high-contrast icon. The input uses a 22px radius and sent messages use 12px corners with opaque surfaces and fine borders.

Before a new conversation starts, the input tray shows the project and a searchable branch selector. It closes when a run starts and stays hidden for conversations with history. A new empty conversation shows setup again; task progress remains visible when relevant. Directory and worktree actions are available in More. Open its settings and choose Create and open to make a worktree with an automatically named branch; custom names and starting branches are optional. Switching back restores the original conversation and draft. The task row shares the tray, and the input has a matte 22px outline. Creation replaces the input with real save, create and open stages; Stay in this conversation keeps the completed worktree available and restores the draft.

Recovery implementation and evidence: the opt-in execution writer persists tool lifecycle phases on TaskFlow, claims work before effects, and resumes only owner-authorized work. Both lifecycle and execution writers must explicitly select `taskflow`; defaults remain `legacy`. Unknown effects require reconciliation. Recovery follow-up fixes pending-delivery run ownership and startup recovery ordering; see the [follow-up verification](docs/dev/recovery-contract/FOLLOWUP-20261106.zh-CN.md). The [2026-11-05 evaluation](docs/dev/recovery-contract/FINAL-20261105.zh-CN.md) retains 60 live answers and 30 primary fault windows. Candidate outcome classification improves, while frozen latency gates return FAIL/NO-GO.

Gated subagent recovery (`OPENCLAW_RECOVERY_AUTHORITY_MODE=authority`, with both writers selecting `taskflow`) commits its decision and budget before RPC and preserves unknown outcomes for reconciliation. Recovered tool events enter the current run subscription to update delivery and completion records. See the [recovery admission guide](docs/dev/recovery-contract/GA-READINESS-20261106.md).

Managed worktree integration preserves deletions, renames and binary bytes through the existing Coding journal. Persistent worktree receipts reconcile duplicate completion and restart, while target drift refuses an overwrite. Cleanup preserves undeclared and ignored local files. Executable permission changes are refused before integration.

Tasks with an independent review criterion submit a candidate for a read-only reviewer. The coordinator can repair it once when the task allows it, rerun checks and request a fresh review before acceptance. Review results stay bound to the submitted files, and repair counts survive restart and handoff.

System overview in the sidebar reads each registered project independently, including its plan, next action, coordinator and verification references. Open a project by name to enter its coordinator. Failed refreshes retain the previous observation with its timestamp; unattributed resource usage and cost remain unknown.

Project continuity reads accepted context for the bound tasks and rechecks coordinator identity before sending. Handoffs retain task goals, constraints, pending decisions, progress and artifact references. Missing or changed artifact bytes remain explicit; oversized critical context stops the send with a diagnostic.

Compression and handoff projections preserve each structured record's verification state, negative conclusions, temporary scope and evidence references. Accepted Working Context records keep their owner status; revised constraints retain the links to the records they replace. Turn-scoped records remain historical references when the current turn cannot be confirmed.

System overview can dispatch the next ready task for an explicitly bound project without switching the active workspace. Each request uses that project’s permissions and budget. Global pause blocks new dispatches and managed effects while admitted effects settle; resuming a project cannot override the global pause.

Project configuration supports typed previews for an exclusive project Agent. It may select an existing model with known non-increasing prices, add tool restrictions, or reduce context limits. Applying verifies the loaded Runtime generation; reload failures roll back only the fields changed by that operation. Pending or degraded operations can be recovered from the project card after reopening the app.

Mission experience remains a reviewable candidate, bound to the originating session with source references and a 24-hour expiry. Mission Control and the main chat can reuse approved experience only in its originating session. The 24-hour limit also applies to cold cards; revocation, replacement and expiry stop subsequent reuse. Delivery to a model also depends on the existing shared context budget. The panel follows lifecycle events from its current session. Running Missions can be paused or cancelled while their request is pending; the panel retains confirmed control state when an older run response arrives. Once pause, cancel or resume is accepted, Runtime settles the older tick and retains its execution evidence. Changing the default Agent or its session resets the Mission projection; delayed replies keep their original session scope. The role catalog loads when the panel opens; an empty catalog stays idle until reopened or manually refreshed.

The task ledger opens a compact persistent-task list. Rows show the objective, state and next step; ownership, acceptance and actions expand on demand. Task reports show recorded timing in a short summary, with usage and complete records in details. The system overview uses the same list hierarchy for project goals, progress, evidence and configuration.

Gated main-session recovery uses the same admission policy and preserves its existing three-attempt budget. Public-output boundaries are recorded by the Session owner before response data is dispatched; unknown output and pending replies stay available for reconciliation.

Completed recoveries reject admission replay. Model fallback within an unfinished command keeps the same admission, and the command commits its final state after all attempts and persistence finish.

Gated final delivery binds the pending Session reply to its existing durable send intent. The queue commits the recovery decision and consumed attempt before sending, preserves unknown outcomes for reconciliation, and settles confirmed sends without repeating them. Reply cleanup checks the producer, Session generation, text and intent; the five-attempt limit and existing backoff remain in force. Queue write failures stop sending. Reconciliation claims and releases the existing owner without consuming a send attempt.

Gated ACP recovery persists the original request, runtime identity, output boundary and consumed attempts in the existing ACP row. Fresh handles and backend fallback use the same admission and retain the original two-attempt-per-backend ceiling across controller restarts. Core-proven unstarted turns may continue; unknown results remain available for reconciliation and completed requests settle without another turn.

A process holds one turn claim through identity cleanup. If SQLite cannot clear that claim, its budget remains durable; a rebuilt controller in the same process can continue a confirmed unstarted request while uncertain results stay in reconciliation.

Committed ensure/status identity writes are confirmed from the same ACP row and current Session generation when an acknowledgement is lost. Goal-wake uses the same authority to reconcile the original durable helper and task. It checks the helper nonce and Session epoch, persists terminal task truth before cleanup, and resumes pending waits after restart through the existing Mission CAS without starting another helper.

Manual compression becomes available after the current session's runs and lifecycle operations have finished.

The opt-in `runtime.contextFamily.workingView.enabled` pilot exposes versioned `context_update` operations. Read `context_read` for the current revision and source pins, then edit notes or tool observations for the next model call. The runtime checks the original task and permission owners before dispatch and records projection and wire observations separately. See the [context module](docs/modules/context-and-memory.md) for setup and limits.

Global-session forks and command hooks use the selected agent, or the configured default agent when none is selected.

Initial and updated compaction summaries preserve active user-designated statements as complete verbatim lines. The [2026-11-16 recovery acceptance](harness/specs/fixtures/recovery-contract-eval/ga-20261106/final-candidate-6115256e-20261116/REPORT.zh-CN.md) records 505 passing regression executions, 120/120 preserved facts and 15/15 correct candidate fault outcomes; two legacy runs match all 15 slots. GA remains NO_GO: recovery P50/P95 is 17.439/83.204 seconds, and the build timing and source LOC gates fail.

Coordination hints in session details show original task prerequisites, recorded writer leases, shared artifact references, and admission observations. Open the original task to act; passive reads do not acquire work or dispatch models.

Forks and task transfers retain bounded references to the original collaboration material versions. Session details show their sources and the existing handoff or migration stage, with links to inspect the material and resume through the original session controls.

Reloading the same app window restores collaboration drafts and acknowledged watch cursors. An interrupted send resumes as an unknown result and reads its original receipt before retrying. Materials are reread after reconnect or reader changes; stale source contents are cleared.

Saved drafts remain inspectable with their original session generations and can be discarded explicitly. A failed notification cursor save pauses that subscription and shows a recovery warning.

Collaboration message reads use the active desktop session identity. Navigation or a session reset invalidates in-flight message, task-context and material reads, including a switch away and back.
