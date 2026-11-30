import {
  type BackgroundWorkDeferReason,
  type BackgroundWorkGateInput,
  type BackgroundWorkGateState,
  type BackgroundWorkPriority,
} from "../../../shared/types/resources.js";
import { hasSharedBackgroundWorkDefer } from "../agents/verseshell/managed-process-reservation.js";

export type {
  BackgroundWorkDeferReason,
  BackgroundWorkGateInput,
  BackgroundWorkGateState,
  BackgroundWorkPriority,
} from "../../../shared/types/resources.js";
export const DEFAULT_BACKGROUND_WORK_WATERMARKS = { highQueueDepth: 16, lowQueueDepth: 4, highTreeRssBytes: 3 * 1024 ** 3, lowTreeRssBytes: 2 * 1024 ** 3, highCpuPercent: 300, lowCpuPercent: 120, minDwellMs: 10_000 };
type Pending = { task: () => Promise<unknown> | unknown; resolve: (value: unknown) => void; reject: (error: unknown) => void };
function finite(value: number | undefined): number | undefined { return typeof value === "number" && Number.isFinite(value) ? value : undefined; }
export class BackgroundWorkGate {
  private readonly watermarks = { ...DEFAULT_BACKGROUND_WORK_WATERMARKS };
  private readonly now: () => number;
  private readonly externalDeferCheck?: () => boolean;
  private readonly externalPollMs: number;
  private externalPollTimer: ReturnType<typeof setTimeout> | null = null;
  private state: BackgroundWorkGateState = { deferring: false, reason: null, activeReasons: [], deferredCount: 0, resumeCount: 0, lastDeferReason: null, lastTransitionAt: null, transitionCount: 0, pendingCount: 0, foregroundChecks: 0, foregroundDeferredCount: 0 };
  private readonly pending: Pending[] = [];
  constructor(options?: { watermarks?: Partial<typeof DEFAULT_BACKGROUND_WORK_WATERMARKS>; now?: () => number; externalDeferCheck?: () => boolean; externalPollMs?: number }) {
    Object.assign(this.watermarks, options?.watermarks);
    this.now = options?.now ?? (() => Date.now());
    this.externalDeferCheck = options?.externalDeferCheck;
    this.externalPollMs = Math.max(10, Math.floor(options?.externalPollMs ?? 250));
  }
  private checkExternalDefer(): boolean {
    if (!this.externalDeferCheck) return false;
    try {
      return this.externalDeferCheck() === true;
    } catch {
      return false;
    }
  }
  private isDeferred(): boolean {
    return this.state.deferring || this.checkExternalDefer();
  }
  private clearExternalPollTimer(): void {
    if (this.externalPollTimer) {
      clearTimeout(this.externalPollTimer);
      this.externalPollTimer = null;
    }
  }
  private scheduleExternalResumePoll(): void {
    if (!this.externalDeferCheck || this.externalPollTimer || this.pending.length === 0) return;
    this.externalPollTimer = setTimeout(() => {
      this.externalPollTimer = null;
      if (!this.isDeferred()) {
        void this.drain();
        return;
      }
      this.scheduleExternalResumePoll();
    }, this.externalPollMs);
    this.externalPollTimer.unref?.();
  }
  getLocalState(): BackgroundWorkGateState {
    return {
      ...this.state,
      activeReasons: [...this.state.activeReasons],
      pendingCount: this.pending.length,
    };
  }
  getState(): BackgroundWorkGateState {
    const externalDeferring = !this.state.deferring && this.checkExternalDefer();
    const activeReasons: BackgroundWorkDeferReason[] = externalDeferring
      ? ["shed-signal"]
      : [...this.state.activeReasons];
    return {
      ...this.state,
      deferring: this.state.deferring || externalDeferring,
      reason: this.state.deferring ? this.state.reason : externalDeferring ? "shed-signal" : null,
      activeReasons,
      pendingCount: this.pending.length,
    };
  }
  shouldDefer(priority: BackgroundWorkPriority): boolean {
    if (priority === "foreground") {
      this.state = { ...this.state, foregroundChecks: this.state.foregroundChecks + 1 };
      return false;
    }
    return this.isDeferred();
  }
  shouldResume(priority: BackgroundWorkPriority = "background"): boolean { return priority === "background" && !this.isDeferred(); }
  /** Disabling observation releases queued work without cancelling its execution owner. */
  clearObservationPressure(): void {
    this.clearExternalPollTimer();
    if (!this.state.deferring) return;
    this.state = { ...this.state, deferring: false, reason: null, activeReasons: [], resumeCount: this.state.resumeCount + 1, lastTransitionAt: this.now(), transitionCount: this.state.transitionCount + 1 };
    void this.drain();
  }
  update(input: BackgroundWorkGateInput): BackgroundWorkGateState {
    const reasons = this.highReasons(input);
    if (!this.state.deferring) {
      if (input.shedSignal === true || reasons.length > 0) {
        const activeReasons: BackgroundWorkDeferReason[] = input.shedSignal === true ? ["shed-signal", ...reasons] : reasons;
        this.state = { ...this.state, deferring: true, reason: activeReasons[0] ?? "shed-signal", activeReasons, lastDeferReason: activeReasons[0] ?? "shed-signal", lastTransitionAt: this.now(), transitionCount: this.state.transitionCount + 1 };
      }
      return this.getLocalState();
    }
    if (this.canResume(input)) {
      this.state = { ...this.state, deferring: false, reason: null, activeReasons: [], resumeCount: this.state.resumeCount + 1, lastTransitionAt: this.now(), transitionCount: this.state.transitionCount + 1 };
      void this.drain();
    } else {
      // Retain every pressure cause until its own fresh sample proves recovery.
      const activeReasons = [...new Set([...this.state.activeReasons, ...reasons])].filter(reason => !this.belowLow(reason, input));
      this.state = { ...this.state, activeReasons };
    }
    return this.getLocalState();
  }
  async runBackground<T>(_key: string, task: () => Promise<T> | T): Promise<T> {
    const localDeferring = this.state.deferring;
    const externalDeferring = !localDeferring && this.checkExternalDefer();
    if (!localDeferring && !externalDeferring) return await task();
    this.state = { ...this.state, deferredCount: this.state.deferredCount + 1, lastDeferReason: (localDeferring ? this.state.reason : "shed-signal") ?? this.state.lastDeferReason };
    return await new Promise<T>((resolve, reject) => {
      this.pending.push({ task, resolve: resolve as (value: unknown) => void, reject });
      if (externalDeferring) this.scheduleExternalResumePoll();
    });
  }
  private highReasons(input: BackgroundWorkGateInput): BackgroundWorkDeferReason[] {
    const reasons: BackgroundWorkDeferReason[] = [];
    if (input.shedSignal === true) reasons.push("shed-signal");
    if (input.eventLoopDegraded === true) reasons.push("event-loop");
    const queueDepth = finite(input.queueDepth), treeRssBytes = finite(input.treeRssBytes), treeCpuPercent = finite(input.treeCpuPercent);
    if (queueDepth !== undefined && queueDepth > this.watermarks.highQueueDepth) reasons.push("queue-depth");
    if (treeRssBytes !== undefined && treeRssBytes >= this.watermarks.highTreeRssBytes) reasons.push("tree-rss");
    if (treeCpuPercent !== undefined && treeCpuPercent >= this.watermarks.highCpuPercent) reasons.push("tree-cpu");
    return reasons;
  }
  private canResume(input: BackgroundWorkGateInput): boolean {
    if (input.shedSignal === true) return false;
    if (input.eventLoopDegraded === true) return false;
    if (this.state.lastTransitionAt !== null && this.now() - this.state.lastTransitionAt < this.watermarks.minDwellMs) return false;
    const queueDepth = finite(input.queueDepth), treeRssBytes = finite(input.treeRssBytes), treeCpuPercent = finite(input.treeCpuPercent);
    if (!this.state.activeReasons.every(reason => this.belowLow(reason, input))) return false;
    return (queueDepth === undefined || queueDepth <= this.watermarks.lowQueueDepth) && (treeRssBytes === undefined || treeRssBytes <= this.watermarks.lowTreeRssBytes) && (treeCpuPercent === undefined || treeCpuPercent <= this.watermarks.lowCpuPercent);
  }
  private belowLow(reason: BackgroundWorkDeferReason, input: BackgroundWorkGateInput): boolean {
    if (reason === "shed-signal") return input.shedSignal !== true;
    if (reason === "event-loop") return input.eventLoopDegraded === false;
    const value = finite(reason === "tree-cpu" ? input.treeCpuPercent : reason === "tree-rss" ? input.treeRssBytes : input.queueDepth);
    const limit = reason === "tree-cpu" ? this.watermarks.lowCpuPercent : reason === "tree-rss" ? this.watermarks.lowTreeRssBytes : this.watermarks.lowQueueDepth;
    return value !== undefined && value <= limit;
  }
  private async drain(): Promise<void> { this.clearExternalPollTimer(); for (const entry of this.pending.splice(0)) { try { entry.resolve(await entry.task()); } catch (error) { entry.reject(error); } } }
  reset(): void { this.clearExternalPollTimer(); this.pending.length = 0; this.state = { deferring: false, reason: null, activeReasons: [], deferredCount: 0, resumeCount: 0, lastDeferReason: null, lastTransitionAt: null, transitionCount: 0, pendingCount: 0, foregroundChecks: 0, foregroundDeferredCount: 0 }; }
}
const KEY = Symbol.for("openclaw.backgroundWorkGate");
function createSharedBackgroundWorkGate(): BackgroundWorkGate {
  return new BackgroundWorkGate({ externalDeferCheck: hasSharedBackgroundWorkDefer });
}
export function getBackgroundWorkGate(): BackgroundWorkGate { const store = globalThis as Record<PropertyKey, unknown>; if (!Object.hasOwn(store, KEY)) store[KEY] = createSharedBackgroundWorkGate(); return store[KEY] as BackgroundWorkGate; }
export function resetBackgroundWorkGateForTest(): void {
  const store = globalThis as Record<PropertyKey, unknown>;
  if (store[KEY] instanceof BackgroundWorkGate) store[KEY].reset();
  store[KEY] = createSharedBackgroundWorkGate();
}
