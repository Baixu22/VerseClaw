---
id: vtoken-foundation-boundary
title: VToken Retired Compatibility Boundary
type: ai-coding-rule
appliesTo:
  - vtoken-foundation-bridge
  - gateway-backend-communication
requiredProfiles:
  - fast
---

VToken was retired by TF-0496 after a predeclared real-provider comparison measured a 4.35% mean input-token reduction, below the 10% materiality bar. Its Python package, worker client, production input preparation, and installer payload have been removed.

Keep these compatibility behaviors:

- Continue parsing the legacy `runtime.vtoken.assembly.*` fields so existing configuration files remain readable. They never enable context injection.
- Preserve the `hostApi.vtoken.*` method and response shapes for existing clients. Calls return disabled responses with the retirement reason. They never start a Python process.
- Keep TF-0496 protocol, paired-run, and verification records as historical decision evidence.

Do not restore the package, worker, production injection, or an enable switch from the old configuration and environment keys. Reconsideration requires a new predeclared real-provider experiment that evaluates a production-representative task path against the same 10% materiality bar.
