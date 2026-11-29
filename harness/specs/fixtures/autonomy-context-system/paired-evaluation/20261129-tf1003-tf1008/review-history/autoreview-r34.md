# TF-1003 through TF-1008 review

Review the actual current diff against 406b62a406fec4b5785a252479253ba817e48dff, including new untracked source files. Read-only; do not edit, run heavy tests, call paid providers, or start nested reviewers. Use ccs-ai/gpt-6.1-sol. Return structured actionable correctness/security findings, absolute or repository-relative source references, and the prescribed correctness verdict.

Scope: C10 attempts from ContextHandles and independent artifacts, persisted candidate lineage and confirmation/revocation, source-family train/development/heldout separation; C13 frozen main/ablation plans, original Task and tool owner records, provider wire capture, complete cost and wall-clock recomputation, and local scripted dispatch controls. Check the relevant owners and callers, not only the diff. Acceptance contracts are harness/specs/tasks/autonomy-context-c10.md, autonomy-context-c13.md and autonomy-context-c10-c13-closeout.md.

Known intent: tests and scripted local-provider evidence are driven_by agent. Main statistical policy remains at least 26,173 independent pairs per stratum. Inadequate samples/cost evidence must produce EVIDENCE_INSUFFICIENT; explicit fault controls should produce rejection/NO_GO. A mechanism PASS is not a statistical benefit claim. No product default changes or public publishing.

Earlier review found candidate self-rehash bypass, same-handle fake independent results, confirm reactivation after revocation, training/development overlap, consumed holdout input renaming, reminted-handle duplicate conflicts; C13 repeated owner data across trials, unverified wall clock, foreign cost identities, clean-commit missing grader digest, mixed directory/relevance contrasts. Inspect their actual repairs and sibling entry points. Verify capture replays derive critical fields from original artifacts instead of trusting rewritten observation metadata.

Communicate direct results and concrete impact. Do not add generic warnings or findings that merely restate missing broad statistical evidence when the code correctly reports insufficient evidence.


# Review r29 finding adjudication

Source candidate remains unchanged. Review output is retained verbatim in review-r29.json.

1. Transfer runs cannot share an ID across paired arms: rejected. A run is an execution identity and is intentionally globally unique across arms. The frozen schedule binds case/arm/repeat/cacheNamespace separately. capture-autonomy-policy-acceptance uses runId `transfer-empty` and `transfer-library` and executes both; repeated-dispatch must reject reuse. The C13 analyzer rejects cross-trial owner run reuse. The review's request to share one run ID contradicts the identity contract, and its own body confirms the second run is rejected rather than accidentally admitted.

2. Fault controls do not inject faults: rejected. controlProviderAction keeps its reported text based on the correct total while adding one to the actual write arguments for correct-text-wrong-file; independent artifact grading must fail. captureTrial writes result.json and pre-repaired.json before model dispatch for pre-repaired, then refuses to replace that preexisting result. The unsettled-call path records terminal incomplete and deliberately omits endRun. deriveReports checks respectively fail, repair-before-model-action veto, and unknown. These are actual persisted effects and owner states, not a test asserting a caller-supplied label. Prior controls-dev-r9 and r7 bundles executed 76 trials with these detections; current source rerun is queued.

3. Control replay trusts wire prompt without frozen-arm comparison: rejected as stated. requestReceipt hashes actual captured prompt content and matches the original Context snapshot. reconstructControlTrial rebuilds observations; deriveReports compares those to saved observations, invokes analyzeAutonomyExperiment, and inspectAutonomyTrial compares every directory/history/semantic/cooldown/tool/library field to the frozen arm. verifyExperimentControls first deep-compares all plans to freezeControlPlans, which reconstructs interventions using fixed source code. Source bytes now all match the candidate. Rewriting a registered intervention therefore produces a mismatch/veto and cannot certify the positive control. Extra opaque text is not interpreted by this scripted provider; controlProviderAction reads input/tools/fault/expanded, and actual input and action are separately reconstructed and checked. The distinct real model adapter verifies the entire system prompt.

Please independently verify these counterexamples and retain any genuinely actionable bypass with exact executable conditions. Do not accept these dispositions merely because the implementing agent wrote them. The code has not been altered to silence the findings. Return the prescribed structured verdict for the current full candidate, with zero findings only if no actionable defect remains.


Integration context: r30 was CLEAN. Source was committed as 64ae5795e4c13e4952ae5138727213bc4e5a18e4, then current local main 406b62a406fec4b5785a252479253ba817e48dff was merged without conflicts. The only overlapping paths were four READMEs. The closeout spec now names the integrated main as the final Harness comparison base. Check the current 29-file diff against that main base and relevant owners; final verification will use this clean integrated candidate. Do not include unrelated upstream-main changes in the review scope.


# Review r31 disposition

The helper was invoked in local mode after the source had been committed. It returned an empty accepted findings list while its explanation identified a concrete conditional-confirmation identity race and stated that one finding was filtered out of scope. The r31 JSON and receipt are retained unchanged; they are not accepted as a clean review of the integration candidate.

The identity race is accepted. confirmConditionalExperience previously checked the caller-owned object, awaited original-artifact reads, and then used that same mutable object in its synchronous owner transaction. A callback could replace it with another persisted candidate whose artifacts had not been checked. The function now uses the detached candidate returned by readConditionalExperienceCandidate and snapshots confirmation options before the first await. Generation similarly snapshots its caller-owned input before asynchronous source reads. Two focused regressions cover candidate/actor replacement and generation parent/identity mutation.

Review r32 must use branch mode with base 406b62a406fec4b5785a252479253ba817e48dff. Inspect the full 29-file branch change and current dirty fixes. Final candidate verification will be regenerated after a clean structured review.


# Review r32 disposition

Accepted P1: the live verifier trusted the usageEvents/runEvents projections independently of the retained complete owner events. Removing an indexed text-only call and regenerating derived costs could conceal an owner-recorded call.

The verifier now requires the leaf-task usage and run projections to equal the exact filters of its original event log before trace reconstruction. It also compares the retained physical request/response filenames with the complete wire index. Three controls cover a fully rederived omitted text-only call, a changed run projection and an omitted wire index. The first control preserves the full owner event log, snapshots and original wire files while rebuilding trace, bindings, observations, analysis, report and integrity hashes.

The r31 confirmation/generation snapshot fixes remain in the same candidate. Their 185-test regression run passed; new live controls and final frozen-candidate evidence are pending.


# Review r33 disposition

Accepted P2: C10 validation eligibility counted distinct input/original-task cases from the same family or shared source as independent cases. The original C10 specification requires family/common-source deduplication before partition freezing.

verifyConditionalExperiencePlan now rejects any repeated original task, canonical input, task family or overlapping source group among development-validation cases. The existing parameterized admission/cohort regression now covers all four identities, including partial source-group overlap. Training-attempt pairs still share their training group as required; independent measurement cases cannot inflate the minimum with variants.

The prior mechanism-r48 completed all 25 steps, 185 tests and 22 live tamper controls with an unchanged-source resource receipt. The two new family/source regression cases and final frozen-source validation are pending. This finding and the r31/r32 findings remain retained.
