import { isRecord } from "../runtime-core/types.js";
import { isContextEnhancementKillSwitchEngaged } from "./enhancement-kill-switch.js";

export type VtokenRenderMode = "compact" | "dense" | "verbose";

export type VtokenAssemblyConfig = {
  enabled: boolean;
  budgetTokens: number;
  renderMode: VtokenRenderMode;
  sessions: "all" | "main-only";
  timeoutMs: number;
  maxSourceFiles: number;
  maxSourceChars: number;
};

export const VTOKEN_RETIRED = true;

export const DEFAULT_VTOKEN_ASSEMBLY_CONFIG: VtokenAssemblyConfig = {
  enabled: false,
  budgetTokens: 600,
  renderMode: "compact",
  sessions: "all",
  timeoutMs: 12_000,
  maxSourceFiles: 12,
  maxSourceChars: 24_000,
};

/** Old config fields remain readable, but cannot activate the retired feature. */
export function resolveVtokenAssemblyConfig(value: unknown): VtokenAssemblyConfig {
  if (isContextEnhancementKillSwitchEngaged(value)) {
    return { ...DEFAULT_VTOKEN_ASSEMBLY_CONFIG };
  }

  const runtime = runtimeConfigFrom(value);
  const vtoken = isRecord(runtime?.vtoken) ? runtime.vtoken : undefined;
  const assembly = isRecord(vtoken?.assembly) ? vtoken.assembly : undefined;

  return {
    ...DEFAULT_VTOKEN_ASSEMBLY_CONFIG,
    budgetTokens: resolvePositiveInt(assembly?.budgetTokens, 64, 32_000, 600),
    renderMode: resolveRenderMode(assembly?.renderMode),
    sessions: assembly?.sessions === "main-only" ? "main-only" : "all",
    timeoutMs: resolvePositiveInt(assembly?.timeoutMs, 1_000, 60_000, 12_000),
    maxSourceFiles: resolvePositiveInt(assembly?.maxSourceFiles, 1, 40, 12),
    maxSourceChars: resolvePositiveInt(assembly?.maxSourceChars, 1_000, 200_000, 24_000),
  };
}

export function shouldAssembleVtokenWorkingContext(
  _config: VtokenAssemblyConfig,
  _sessionKey?: string,
): boolean {
  return false;
}

function runtimeConfigFrom(value: unknown): Record<string, unknown> | undefined {
  if (!isRecord(value)) return undefined;
  if (isRecord(value.runtime)) return value.runtime;
  return isRecord(value.vtoken) ? value : undefined;
}

function resolvePositiveInt(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(min, Math.min(max, Math.floor(value)))
    : fallback;
}

function resolveRenderMode(value: unknown): VtokenRenderMode {
  return value === "dense" || value === "verbose" ? value : "compact";
}
