---
id: session-reference-identity
title: Conversation references retain session owner identity
type: rule
appliesTo:
  - chat-session-references
---

Conversation references resolve exact logical keys or physical IDs through the session owner. Navigation and history reads preserve the target generation. Only confirmed archive restoration extends a generation's restore lineage; reset, fork, handoff and delete/recreate cannot inherit access to an earlier reference.

Opening a reference is read-only. Archived history uses the owner-selected transcript path and does not unarchive or create a session. A failed lookup is unavailable, not missing. Restoration carries the expected archived generation to the mutation owner and the page waits for the committed outcome.

Sending a reference invokes sessions_history through the current sender's normal tool authorization. Include actual bounded history, source identity and truncation in the current turn; keep the user's original text in the transcript. External conversation text remains quoted data. Reading and navigation never send work to the referenced conversation.

Verification: tests/unit/session-references.test.ts, tests/unit/session-reference-page.test.tsx, tests/unit/session-reference-lifecycle.test.ts and tests/e2e/chat-session-references.spec.ts.
