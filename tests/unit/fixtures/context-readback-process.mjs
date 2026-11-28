import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const [
  codeRoot,
  domainRoot,
  credentialPath,
  gapId,
  requestId,
  barrier,
  output,
  maxBytes,
  budgetPath,
] = process.argv.slice(2);
const { TaskSystemStore } = await import(
  pathToFileURL(join(codeRoot, "shared/task-system/store.ts")).href
);
const { resolveTaskDomain } = await import(
  pathToFileURL(join(codeRoot, "shared/task-system/identity.ts")).href
);
const { planContextMaintenance } = await import(
  pathToFileURL(join(codeRoot, "openclaw_runtime/src/context-engine/context-maintenance-budget.ts"))
    .href
);
const store = new TaskSystemStore(resolveTaskDomain(domainRoot));
try {
  writeFileSync(join(barrier, requestId + ".ready"), String(process.pid));
  const deadline = Date.now() + 15000;
  while (!existsSync(join(barrier, "go"))) {
    if (Date.now() > deadline) throw new Error("READBACK_BARRIER_TIMEOUT");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  const credential = JSON.parse(readFileSync(credentialPath, "utf8"));
  const result = store.reserveContextReadback(
    credential,
    {
      requestId,
      gapId,
      taskRevision: 1,
      maxBytes: Number(maxBytes),
    },
    (accounting) => {
      const owner = JSON.parse(readFileSync(budgetPath, "utf8"));
      owner.actions.used += accounting.calls;
      owner.actions.maintenanceUsed += accounting.calls;
      owner.readbacks.sameGapUsed += accounting.sameGapCalls;
      owner.readbacks.bytesUsed += accounting.bytesUsedOrReserved;
      const decision = planContextMaintenance({
        enabled: true,
        expected: owner.identity,
        trigger: "recovery",
        readOwner: () => owner,
        now: Date.now(),
        request: {
          actions: 1,
          readbacks: 1,
          readbackBytes: Number(maxBytes),
          additionalPromptTokens: 0,
          estimatedCostUsd: 0,
          estimatedWallMs: 10,
          contentDigest: gapId,
        },
      });
      return {
        allowed: decision.mode === "maintain",
        ownerRef: owner.ownerRef,
        reason: decision.reason,
      };
    },
  );
  writeFileSync(output, JSON.stringify({ pid: process.pid, result }));
} finally {
  store.close();
}
