# Review r31 disposition

The helper was invoked in local mode after the source had been committed. It returned an empty accepted findings list while its explanation identified a concrete conditional-confirmation identity race and stated that one finding was filtered out of scope. The r31 JSON and receipt are retained unchanged; they are not accepted as a clean review of the integration candidate.

The identity race is accepted. confirmConditionalExperience previously checked the caller-owned object, awaited original-artifact reads, and then used that same mutable object in its synchronous owner transaction. A callback could replace it with another persisted candidate whose artifacts had not been checked. The function now uses the detached candidate returned by readConditionalExperienceCandidate and snapshots confirmation options before the first await. Generation similarly snapshots its caller-owned input before asynchronous source reads. Two focused regressions cover candidate/actor replacement and generation parent/identity mutation.

Review r32 must use branch mode with base 406b62a406fec4b5785a252479253ba817e48dff. Inspect the full 29-file branch change and current dirty fixes. Final candidate verification will be regenerated after a clean structured review.
