import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_VTOKEN_ASSEMBLY_CONFIG,
  resolveVtokenAssemblyConfig,
  shouldAssembleVtokenWorkingContext,
  VTOKEN_RETIRED,
} from "./chat-turn-vtoken-injection.js";

describe("retired VToken configuration compatibility", () => {
  const previousAssembly = process.env.VERSE_VTOKEN_ASSEMBLY_ENABLED;
  const previousBridge = process.env.VERSE_VTOKEN_BRIDGE_ENABLED;

  afterEach(() => {
    if (previousAssembly === undefined) delete process.env.VERSE_VTOKEN_ASSEMBLY_ENABLED;
    else process.env.VERSE_VTOKEN_ASSEMBLY_ENABLED = previousAssembly;
    if (previousBridge === undefined) delete process.env.VERSE_VTOKEN_BRIDGE_ENABLED;
    else process.env.VERSE_VTOKEN_BRIDGE_ENABLED = previousBridge;
  });

  it("keeps the old config shape readable and always disabled", () => {
    expect(VTOKEN_RETIRED).toBe(true);
    expect(resolveVtokenAssemblyConfig({})).toEqual(DEFAULT_VTOKEN_ASSEMBLY_CONFIG);
    expect(
      resolveVtokenAssemblyConfig({
        runtime: { vtoken: { assembly: { enabled: true, budgetTokens: 400 } } },
      }),
    ).toMatchObject({ enabled: false, budgetTokens: 400 });
  });

  it("ignores legacy environment switches and never assembles", () => {
    process.env.VERSE_VTOKEN_ASSEMBLY_ENABLED = "1";
    process.env.VERSE_VTOKEN_BRIDGE_ENABLED = "1";

    const config = resolveVtokenAssemblyConfig({
      runtime: { vtoken: { assembly: { enabled: true } } },
    });
    expect(config.enabled).toBe(false);
    expect(shouldAssembleVtokenWorkingContext({ ...config, enabled: true })).toBe(false);
  });
});
