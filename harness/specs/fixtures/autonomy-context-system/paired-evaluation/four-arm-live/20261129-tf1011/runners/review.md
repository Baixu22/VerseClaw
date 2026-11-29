# TF-1011 real four-arm execution review

Review the current changes relative to ac6c90257e61c52ce8a02ee482b9b514571d6ddc, including untracked files. Use ccs-ai/gpt-6.1-sol. Read-only; no file edits, tests, model endpoint calls or nested reviewers.

The task extends the accepted two-arm live adapter with explicit --comparison main. Read harness/specs/tasks/autonomy-context-c13-main-live.md and relevant Context/Task owners. Check actual checkpoint preparation and source bytes, deterministic history projection through existing owners, correct arm intervention matching, complete original wire/Task/action/cost/clock replay, bounded authorization (four requests per arm, sixteen total), legacy default behavior, and all unknown/failure handling.

History preparation is explicitly agent-driven and separate from autonomous provider continuation. It must retain original input/observation bytes, source identities and projection receipts. History content and declared mode cannot be changed without replay rejection. The preparation Task operation and actual execution owner must agree. Mutable caller data and omitted calls/arms must not bypass checks.

Main statistical minimum remains 26,173 independent pairs per stratum. One development task can prove execution/readback mechanics but must remain EVIDENCE_INSUFFICIENT for benefit. Do not request fabricated price data or threshold changes. Product model stays space-bunny; review model stays ccs-ai/gpt-6.1-sol.

Return the prescribed structured JSON with actionable source references. Report concrete correctness/security defects introduced by this change. Preserve prior accepted evidence and avoid duplicate speculative findings.

Use repository-relative forward-slash paths in code_location.file_path, for example scripts/lib/autonomy-live-history.mts. The Windows helper cannot validate drive-letter paths. The r1 engine found preparation operations rejected by the old shared timing gate; its original stdout/stderr and failed queue receipt are retained. The shared gate now validates execution and canonical :preparation operations against their own owner intervals, requiring the same credential and task revision and preparation ending before execution starts. Six focused regressions cover missing, overlapping, foreign and unsettled preparation intervals.

The r2 review found process-global archive-root mutation during parallel receipt reads. The history helper no longer changes process.env. Existing archive creation/preparation/verification and masking now carry an explicit optional archiveRoot consistently, preserving default resolution when omitted. Concurrent masking and explicit-root creation/verification/cleanup regressions cover this fix.
