export const VIEW_TOOLS_ENV = 'OPENCLAW_DCS_CONTEXT_VIEW_TOOLS';
export const VIEW_TOOLS_ALIAS = 'OPENCLAW_DCS_CONTEXT_TOOLS';
export type ContextViewToolMode = 'auto' | 'on' | 'off';

export type ContextViewToolIntent = {
  mode: ContextViewToolMode;
  source: 'default' | 'override' | typeof VIEW_TOOLS_ENV | typeof VIEW_TOOLS_ALIAS;
};

export function resolveContextViewToolIntent(
  env: Readonly<Record<string, string | undefined>>,
  override?: boolean,
): ContextViewToolIntent {
  if (override !== undefined) return { mode: override ? 'on' : 'off', source: 'override' };
  for (const source of [VIEW_TOOLS_ENV, VIEW_TOOLS_ALIAS] as const) {
    const raw = env[source];
    if (raw !== undefined) {
      return { mode: /^(1|true|yes|on)$/i.test(raw.trim()) ? 'on' : 'off', source };
    }
  }
  return { mode: 'auto', source: 'default' };
}
