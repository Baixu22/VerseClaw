// @vitest-environment node
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, it } from "vitest";
import { contextWorkingViewChecks } from "./fixtures/context-working-view-checks";

const observations: unknown[] = [];
describe("C05 current working-view recovery", () => {
  for (const check of contextWorkingViewChecks)
    it(check.name, async () => {
      observations.push({ name: check.name, observation: await check.run() });
    });
});
afterAll(() => {
  const output = process.env.CLAWX_C05_VIEW_OUTPUT;
  if (!output) return;
  mkdirSync(output, { recursive: true });
  writeFileSync(
    join(output, "current-view-vectors.json"),
    JSON.stringify(
      {
        driven_by: "agent",
        actor: "codex/context-system-01a2136f",
        observations,
      },
      null,
      2,
    ) + "\n",
    { flag: "wx" },
  );
});
