import {
  resolveContextViewToolIntent,
  VIEW_TOOLS_ALIAS,
  VIEW_TOOLS_ENV,
  type ContextViewToolIntent,
  type ContextViewToolMode,
} from '../../shared/dcs/context-view-tools';
import type { AppSettings } from './store';

type LaunchEnv = Record<string, string | undefined>;
type ViewToolSettings = Pick<AppSettings, 'dcsContextViewToolsEnabled' | 'dcsContextViewToolsExplicit'>;

export function contextViewToolSettingMode(settings: ViewToolSettings): ContextViewToolMode {
  if (settings.dcsContextViewToolsEnabled) return 'on';
  return settings.dcsContextViewToolsExplicit ? 'off' : 'auto';
}

export function resolveViewToolsLaunchIntent(
  env: LaunchEnv,
  settings: ViewToolSettings,
): ContextViewToolIntent {
  const inherited = resolveContextViewToolIntent(env);
  const mode = contextViewToolSettingMode(settings);
  return inherited.mode === 'off' || mode === 'auto' ? inherited : { mode, source: 'override' };
}

/** Keep inherited rollback settings effective across Gateway restarts. */
export function applyDcsProdFlagsToGatewayEnv(env: LaunchEnv, settings: AppSettings): LaunchEnv {
  const next = { ...env };
  for (const key of [VIEW_TOOLS_ENV, VIEW_TOOLS_ALIAS]) {
    const value = env[key] ?? process.env[key];
    if (value !== undefined) next[key] = value;
  }
  const intent = resolveViewToolsLaunchIntent(next, settings);
  if (intent.source === 'override') {
    const value = intent.mode === 'on' ? '1' : '0';
    next[VIEW_TOOLS_ENV] = value;
    next[VIEW_TOOLS_ALIAS] = value;
  }
  return next;
}
