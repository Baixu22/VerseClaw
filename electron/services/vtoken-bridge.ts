import type {
  VtokenAssembleHostResult,
  VtokenAssemblePayload,
  VtokenCloseResult,
  VtokenIngestMarkdownPayload,
  VtokenIngestMemoryPayload,
  VtokenIngestPathPayload,
  VtokenIngestResult,
  VtokenIngestToolsPayload,
  VtokenOpenPayload,
  VtokenOpenResult,
  VtokenPingResult,
  VtokenSetEnabledPayload,
  VtokenSetEnabledResult,
  VtokenStatsResult,
  VtokenStatusResult,
} from "@shared/vtoken/types";

const RETIRED_ERROR = "VToken is retired (TF-0496)";

export const VTOKEN_BRIDGE_RETIRED = true;

export function readVtokenBridgeEnabledFromEnv(): boolean {
  return false;
}

export function isVtokenBridgeEnabled(): boolean {
  return false;
}

export function setVtokenBridgeEnabled(_enabled: boolean): void {}

function disabledResult<T extends { success: boolean; disabled?: boolean; error?: string }>(): T {
  return {
    success: false,
    disabled: true,
    error: RETIRED_ERROR,
  } as T;
}

export async function vtokenPing(): Promise<VtokenPingResult> {
  return disabledResult();
}

export async function vtokenOpen(_payload: VtokenOpenPayload = {}): Promise<VtokenOpenResult> {
  return disabledResult();
}

export async function vtokenIngestPath(_payload: VtokenIngestPathPayload): Promise<VtokenIngestResult> {
  return disabledResult();
}

export async function vtokenIngestMarkdown(
  _payload: VtokenIngestMarkdownPayload,
): Promise<VtokenIngestResult> {
  return disabledResult();
}

export async function vtokenIngestTools(
  _payload: VtokenIngestToolsPayload,
): Promise<VtokenIngestResult> {
  return disabledResult();
}

export async function vtokenIngestMemory(
  _payload: VtokenIngestMemoryPayload,
): Promise<VtokenIngestResult> {
  return disabledResult();
}

export async function vtokenAssemble(
  _payload: VtokenAssemblePayload,
): Promise<VtokenAssembleHostResult> {
  return disabledResult();
}

export async function vtokenStats(): Promise<VtokenStatsResult> {
  return disabledResult();
}

export async function vtokenClose(): Promise<VtokenCloseResult> {
  return disabledResult();
}

export async function vtokenEnsureStarted(): Promise<VtokenStatusResult> {
  return {
    success: false,
    disabled: true,
    enabled: false,
    running: false,
    workerPid: null,
    opened: false,
    error: RETIRED_ERROR,
  } as VtokenStatusResult;
}

export async function vtokenGetStatus(): Promise<VtokenStatusResult> {
  return {
    success: true,
    disabled: true,
    enabled: false,
    running: false,
    workerPid: null,
    opened: false,
    lastAssemble: null,
    error: RETIRED_ERROR,
  };
}

export function vtokenSetEnabled(_payload: VtokenSetEnabledPayload): VtokenSetEnabledResult {
  return { success: true, enabled: false, disabled: true, error: RETIRED_ERROR };
}

export function disposeVtokenBridge(): void {}

export function resetVtokenBridgeForTests(): void {}
