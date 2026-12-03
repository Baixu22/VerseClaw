import { afterEach, describe, expect, it } from "vitest";
import {
  disposeVtokenBridge,
  isVtokenBridgeEnabled,
  resetVtokenBridgeForTests,
  readVtokenBridgeEnabledFromEnv,
  VTOKEN_BRIDGE_RETIRED,
  vtokenAssemble,
  vtokenEnsureStarted,
  vtokenGetStatus,
  vtokenPing,
  vtokenSetEnabled,
} from "../../electron/services/vtoken-bridge";

describe("retired VToken host API compatibility", () => {
  const previousBridge = process.env.VERSE_VTOKEN_BRIDGE_ENABLED;

  afterEach(() => {
    if (previousBridge === undefined) delete process.env.VERSE_VTOKEN_BRIDGE_ENABLED;
    else process.env.VERSE_VTOKEN_BRIDGE_ENABLED = previousBridge;
  });

  it("cannot be enabled from config, environment, or the legacy API", () => {
    process.env.VERSE_VTOKEN_BRIDGE_ENABLED = "1";
    expect(VTOKEN_BRIDGE_RETIRED).toBe(true);
    expect(readVtokenBridgeEnabledFromEnv()).toBe(false);
    expect(isVtokenBridgeEnabled()).toBe(false);
    expect(vtokenSetEnabled({ enabled: true })).toEqual({
      success: true,
      enabled: false,
      disabled: true,
      error: "VToken is retired (TF-0496)",
    });
  });

  it("returns retired status and disabled responses without starting a worker", async () => {
    expect(await vtokenGetStatus()).toMatchObject({
      success: true,
      disabled: true,
      enabled: false,
      running: false,
      workerPid: null,
      opened: false,
      error: "VToken is retired (TF-0496)",
    });
    expect(await vtokenEnsureStarted()).toMatchObject({
      success: false,
      disabled: true,
      enabled: false,
      running: false,
      error: "VToken is retired (TF-0496)",
    });
    expect(await vtokenPing()).toMatchObject({
      success: false,
      disabled: true,
      error: "VToken is retired (TF-0496)",
    });
    expect(await vtokenAssemble({ taskHint: "x", budgetTokens: 100 })).toMatchObject({
      success: false,
      disabled: true,
      error: "VToken is retired (TF-0496)",
    });
  });

  it("keeps shutdown hooks harmless", () => {
    expect(() => disposeVtokenBridge()).not.toThrow();
    expect(() => resetVtokenBridgeForTests()).not.toThrow();
  });
});
