import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockConfigState, readOpenClawConfigMock, writeOpenClawConfigMock } = vi.hoisted(() => ({
  mockConfigState: {
    current: {} as Record<string, unknown>,
  },
  readOpenClawConfigMock: vi.fn(),
  writeOpenClawConfigMock: vi.fn(),
}));

vi.mock('../../electron/utils/channel-config', () => ({
  readOpenClawConfig: (...args: unknown[]) => readOpenClawConfigMock(...args),
  writeOpenClawConfig: (...args: unknown[]) => writeOpenClawConfigMock(...args),
}));

vi.mock('../../electron/utils/paths', () => ({
  getDataDir: () => tmpdir(),
  getOpenClawConfigPath: () => join(tmpdir(), 'mock-openclaw.json'),
}));

vi.mock('../../electron/utils/config-mutex', () => ({
  withConfigLock: async <T>(fn: () => Promise<T>) => fn(),
}));

vi.mock('../../electron/utils/logger', () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  },
}));

import {
  applyRunningSendModeToConfig,
  normalizeChatRunningSendMode,
  syncRunningSendModeToOpenClaw,
  toOpenClawQueueMode,
} from '../../electron/utils/openclaw-running-send';

describe('openclaw-running-send config sync', () => {
  let tempDir: string | undefined;

  beforeEach(() => {
    mockConfigState.current = {
      commands: { restart: true },
      messages: { queue: { cap: 20 } },
    };
    readOpenClawConfigMock.mockReset();
    writeOpenClawConfigMock.mockReset();
    readOpenClawConfigMock.mockImplementation(async () => structuredClone(mockConfigState.current));
    writeOpenClawConfigMock.mockImplementation(async (next: Record<string, unknown>) => {
      mockConfigState.current = structuredClone(next);
    });
    tempDir = mkdtempSync(join(tmpdir(), 'clawx-running-send-'));
  });

  afterEach(() => {
    if (tempDir) {
      rmSync(tempDir, { recursive: true, force: true });
      tempDir = undefined;
    }
  });

  it('defaults chatRunningSendMode to guide (OpenClaw steer)', () => {
    expect(normalizeChatRunningSendMode(undefined)).toBe('guide');
    expect(normalizeChatRunningSendMode('invalid')).toBe('guide');
    expect(normalizeChatRunningSendMode('guide')).toBe('guide');
    expect(normalizeChatRunningSendMode('queue')).toBe('queue');

    expect(toOpenClawQueueMode('guide')).toBe('steer');
    expect(toOpenClawQueueMode('queue')).toBe('followup');
  });

  it('preserves sibling queue settings and skips redundant writes when unchanged', () => {
    const first = applyRunningSendModeToConfig(
      { messages: { queue: { cap: 12, debounceMs: 150 } } },
      'guide',
    );
    expect(first.changed).toBe(true);
    expect(first.queueMode).toBe('steer');
    expect(first.nextConfig).toEqual({
      messages: { queue: { cap: 12, debounceMs: 150, mode: 'steer' } },
    });

    const second = applyRunningSendModeToConfig(first.nextConfig, 'guide');
    expect(second.changed).toBe(false);
    expect(second.nextConfig).toBe(first.nextConfig);
  });

  it('syncs both primary openclaw.json and source-runtime projection when present', async () => {
    const sourceRuntimeConfigPath = join(tempDir!, 'openclaw.json');
    writeFileSync(sourceRuntimeConfigPath, JSON.stringify({ messages: { queue: { cap: 8 } } }), 'utf8');

    const guideMode = await syncRunningSendModeToOpenClaw(
      { chatRunningSendMode: undefined },
      { sourceRuntimeConfigPath },
    );
    expect(guideMode).toBe('steer');
    expect(writeOpenClawConfigMock).toHaveBeenCalledTimes(1);
    expect((mockConfigState.current.messages as { queue: { mode: string; cap: number } }).queue).toEqual({
      cap: 20,
      mode: 'steer',
    });
    expect(JSON.parse(readFileSync(sourceRuntimeConfigPath, 'utf8'))).toEqual({
      messages: { queue: { cap: 8, mode: 'steer' } },
    });

    const queueMode = await syncRunningSendModeToOpenClaw(
      { chatRunningSendMode: 'queue' },
      { sourceRuntimeConfigPath },
    );
    expect(queueMode).toBe('followup');
    expect(writeOpenClawConfigMock).toHaveBeenCalledTimes(2);
    expect((mockConfigState.current.messages as { queue: { mode: string; cap: number } }).queue.mode).toBe('followup');
    expect(JSON.parse(readFileSync(sourceRuntimeConfigPath, 'utf8')).messages.queue.mode).toBe('followup');
  });
});
