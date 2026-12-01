# TF-1003 through TF-1008 review

Review the actual current diff against deb42e331fbb62022ebbd6188ac9797318e54cfe, including new untracked source files. Read-only; do not edit, run heavy tests, call paid providers, or start nested reviewers. Use ccs-ai/gpt-6.1-sol. Return structured actionable correctness/security findings, absolute or repository-relative source references, and the prescribed correctness verdict.

Scope: C10 attempts from ContextHandles and independent artifacts, persisted candidate lineage and confirmation/revocation, source-family train/development/heldout separation; C13 frozen main/ablation plans, original Task and tool owner records, provider wire capture, complete cost and wall-clock recomputation, and local scripted dispatch controls. Check the relevant owners and callers, not only the diff. Acceptance contracts are harness/specs/tasks/autonomy-context-c10.md, autonomy-context-c13.md and autonomy-context-c10-c13-closeout.md.

Known intent: tests and scripted local-provider evidence are driven_by agent. Main statistical policy remains at least 26,173 independent pairs per stratum. Inadequate samples/cost evidence must produce EVIDENCE_INSUFFICIENT; explicit fault controls should produce rejection/NO_GO. A mechanism PASS is not a statistical benefit claim. No product default changes or public publishing.

Earlier review found candidate self-rehash bypass, same-handle fake independent results, confirm reactivation after revocation, training/development overlap, consumed holdout input renaming, reminted-handle duplicate conflicts; C13 repeated owner data across trials, unverified wall clock, foreign cost identities, clean-commit missing grader digest, mixed directory/relevance contrasts. Inspect their actual repairs and sibling entry points. Verify capture replays derive critical fields from original artifacts instead of trusting rewritten observation metadata.

Communicate direct results and concrete impact. Do not add generic warnings or findings that merely restate missing broad statistical evidence when the code correctly reports insufficient evidence.
