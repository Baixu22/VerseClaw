---
id: session-reference-navigation
title: Follow a conversation reference and read its context
type: scenario
requiredRules:
  - session-reference-identity
  - renderer-main-boundary
  - i18n-locale-coverage
requiredProfiles:
  - fast
  - e2e
---

A user pastes an exact conversation key or ID into Chat, or drags a sidebar conversation into the composer. Completed messages render a truncated `@title` reference that opens the target. Opening it restores the target workspace and conversation while preserving a return to the source draft. Archived targets show read-only recent history and an unarchive action; deleted targets show a missing page. Failed reads and unarchive attempts provide retry.

Sending the reference reads permitted recent messages for the current model. The conversation shows the actual message count and partial-history indicator. Agent-driven Electron acceptance covers light, dark and 375px states, including an unarchive failure followed by successful retry.

The archive reader follows Settings' conversation preview: right-aligned user bubbles, assistant Markdown, a transcript surface with a read-only heading, and a compact archive header. Reuse UserMessageBubble and AssistantMarkdown so appearance preferences apply consistently. Keep the full identifier inside keyboard-operable details; render lists, quotes and code without horizontal page overflow. Tool-only or empty turns do not leave blank message rows.

Show the last two displayable archive messages initially. A keyboard-operable disclosure reveals earlier loaded messages and can collapse them again. Deleted references show a centered missing state with one return action and no transcript or restore action. Capture both archive and missing states in desktop light/dark and narrow layouts.

Pasted standalone session IDs render as title references without a blue outline around the preview group. Keyboard navigation still gives each actionable title and edit button a visible focus indicator.
