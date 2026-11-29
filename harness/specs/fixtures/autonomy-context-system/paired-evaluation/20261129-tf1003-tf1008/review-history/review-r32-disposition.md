# Review r32 disposition

Accepted P1: the live verifier trusted the usageEvents/runEvents projections independently of the retained complete owner events. Removing an indexed text-only call and regenerating derived costs could conceal an owner-recorded call.

The verifier now requires the leaf-task usage and run projections to equal the exact filters of its original event log before trace reconstruction. It also compares the retained physical request/response filenames with the complete wire index. Three controls cover a fully rederived omitted text-only call, a changed run projection and an omitted wire index. The first control preserves the full owner event log, snapshots and original wire files while rebuilding trace, bindings, observations, analysis, report and integrity hashes.

The r31 confirmation/generation snapshot fixes remain in the same candidate. Their 185-test regression run passed; new live controls and final frozen-candidate evidence are pending.
