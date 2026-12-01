// Extension test setup installs extension-specific mocks and cleanup.
import { afterAll, beforeEach, vi } from "vitest";
import { closeTrackedSqliteHandlesUnder } from "../src/infra/node-sqlite.js";
import { installSharedTestSetup } from "./setup.shared.js";

const testEnv = installSharedTestSetup({ loadProfileEnv: false });

beforeEach(() => {
  vi.useRealTimers();
});

afterAll(() => {
  closeTrackedSqliteHandlesUnder(testEnv.tempHome);
  testEnv.cleanup();
});
