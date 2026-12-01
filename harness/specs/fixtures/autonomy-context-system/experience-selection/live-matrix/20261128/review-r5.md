# Final Response Model Follow-up

The previous complete incremental review autoreview-r4.json returned one finding: provider-reported response model identity was not checked. All four findings from r3 had been addressed and inspected in r4.

Review only the incremental guard in scripts/lib/experience-live-evidence.mjs directly after readLiveUsage(wire.response): a response must contain exactly one distinct model and it must equal the requested raw.model. Otherwise the case gets response-model-unverified and actualModelTokens remains null; the full matrix becomes incomplete and its runner stops with a preserved report. tests/unit/experience-live-evidence.test.ts adds mismatched and missing model controls. The real capture already contains space-bunny in every response, so its bytes and observed counts remain unchanged.

The worker's stdin result is now narrowed from unknown with explicit field type assertions before use; this resolved the two TypeScript-library errors without changing valid request behavior. The full native type probe passed. No other product logic changed after r4. Check this narrow correction against its immediate callers and return only concrete actionable findings, otherwise findings=[]. Do not rerun the whole prior review, contact the provider, launch tests or nested reviewers. Model remains ccs-ai/gpt-6.1-sol.
