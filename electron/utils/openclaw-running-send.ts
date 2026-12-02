import { access } from 'node:fs/promises';
import { constants } from 'node:fs';
import { join } from 'node:path';
import type { ChatRunningSendMode } from '@shared/host-api/contract';
import { readJsonAtomic, writeJsonAtomic } from './atomic-write';
import { readOpenClawConfig, writeOpenClawConfig, type OpenClawConfig } from './channel-config';
import { withConfigLock } from './config-mutex';
import { logger } from './logger';
import { getDataDir } from './paths';

export type OpenClawRunningQueueMode = 'steer' | 'followup';
export const DEFAULT_CHAT_RUNNING_SEND_MODE: ChatRunningSendMode = 'guide';

export function normalizeChatRunningSendMode(value: unknown): ChatRunningSendMode {
  return value === 'queue' ? 'queue' : DEFAULT_CHAT_RUNNING_SEND_MODE;
}

export function toOpenClawQueueMode(mode: ChatRunningSendMode): OpenClawRunningQueueMode {
  return mode === 'queue' ? 'followup' : 'steer';
}

export function applyRunningSendModeToConfig<T extends Record<string, unknown>>(
  config: T,
  mode: ChatRunningSendMode,
): { nextConfig: T; changed: boolean; queueMode: OpenClawRunningQueueMode } {
  const queueMode = toOpenClawQueueMode(mode);
  const rawMessages = config.messages && typeof config.messages === 'object' && !Array.isArray(config.messages)
    ? (config.messages as Record<string, unknown>)
    : {};
  const rawQueue = rawMessages.queue && typeof rawMessages.queue === 'object' && !Array.isArray(rawMessages.queue)
    ? (rawMessages.queue as Record<string, unknown>)
    : {};

  if (rawQueue.mode === queueMode) {
    return { nextConfig: config, changed: false, queueMode };
  }

  const nextConfig = {
    ...config,
    messages: {
      ...rawMessages,
      queue: {
        ...rawQueue,
        mode: queueMode,
      },
    },
  } as T;
  return { nextConfig, changed: true, queueMode };
}

async function fileExists(targetPath: string): Promise<boolean> {
  try {
    await access(targetPath, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Sync Verse Claw's user-configured active-run send behavior into OpenClaw's
 * canonical `messages.queue.mode` (`steer` for immediate guidance, `followup`
 * for wait-in-queue).
 */
export async function syncRunningSendModeToOpenClaw(
  settings: { chatRunningSendMode?: unknown },
  options: { sourceRuntimeConfigPath?: string } = {},
): Promise<OpenClawRunningQueueMode> {
  const normalizedMode = normalizeChatRunningSendMode(settings.chatRunningSendMode);
  const sourceConfigPath = options.sourceRuntimeConfigPath
    ?? join(getDataDir(), 'openclaw-source-state', 'openclaw.json');

  return withConfigLock(async () => {
    const config = await readOpenClawConfig();
    const primary = applyRunningSendModeToConfig(config as OpenClawConfig, normalizedMode);
    if (primary.changed) {
      await writeOpenClawConfig(primary.nextConfig);
      logger.info(`Synced chatRunningSendMode=${normalizedMode} (messages.queue.mode=${primary.queueMode}) to OpenClaw config`);
    }

    if (await fileExists(sourceConfigPath)) {
      try {
        const { data } = await readJsonAtomic<Record<string, unknown>>(sourceConfigPath);
        if (data && typeof data === 'object' && !Array.isArray(data)) {
          const projected = applyRunningSendModeToConfig(data, normalizedMode);
          if (projected.changed) {
            await writeJsonAtomic(sourceConfigPath, projected.nextConfig);
          }
        }
      } catch (err) {
        logger.warn('Failed to project chatRunningSendMode to source-runtime config:', err);
      }
    }

    return primary.queueMode;
  });
}
