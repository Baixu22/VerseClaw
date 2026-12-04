// @vitest-environment node
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VIEW_TOOLS_ALIAS, VIEW_TOOLS_ENV } from '../../shared/dcs/context-view-tools';
import { resolveViewToolsLaunchIntent, applyDcsProdFlagsToGatewayEnv } from '../../electron/utils/dcs-prod-flags-env';
import type { AppSettings } from '../../electron/utils/store';
import { buildRuntimeFlagAck } from '../../openclaw_runtime/src/context-engine/runtime-flag-ack';
import { applyToolPolicyPipeline } from '../../openclaw_runtime/src/agents/tool-policy-pipeline';
import { buildSystemPromptReport } from '../../openclaw_runtime/src/agents/system-prompt-report';
import { createOpenAICompletionsTransportStreamFn } from '../../openclaw_runtime/src/agents/openai-transport-stream';
import { attachModelProviderRequestTransport } from '../../openclaw_runtime/src/agents/provider-request-config';
import type { Model } from '../../openclaw_runtime/src/llm/types';
import {
  CONTEXT_TOOL_SUMMARY_BY_NAME,
  isContextAgentToolName,
} from '../../openclaw_runtime/src/context-engine/coding-tool-navigation.js';
import {
  CONTEXT_UNDERSTAND_TOOL_NAME,
  CONTEXT_IMPACT_TOOL_NAME,
  CONTEXT_REUSE_TOOL_NAME,
  CONTEXT_VERIFY_TOOL_NAME,
  DCS_CONTEXT_VIEW_TOOL_NAMES,
  createDcsContextAgentTools,
  getContextViewToolSurface,
  type DcsContextAgentToolOptions,
} from '../../openclaw_runtime/src/agents/tools/context-agent-tools.js';
import {
  CONTEXT_VIEW_TOOL_CATALOG,
  CONTEXT_VIEW_TOOL_CATALOG_DIGEST_SHA256,
  CONTEXT_VIEW_TOOL_NAMES,
  CONTEXT_VIEW_TOOL_SURFACE_SCHEMA,
  contextViewToolCatalogDigest,
  resolveContextViewToolSurfaceState,
  type ContextViewToolSurfaceOptions,
} from '../../openclaw_runtime/src/agents/tools/context-view-tool-surface.js';
import {
  isKnownCoreToolId,
  listCoreToolSections,
  resolveCoreToolProfilePolicy,
} from '../../openclaw_runtime/src/agents/tool-catalog.js';

const factService = {} as NonNullable<ContextViewToolSurfaceOptions['factService']>;

const session = {
  sessionId: 'view-tools-test',
  blockStore: { query: vi.fn(), queryByEntity: vi.fn() },
  factService,
} satisfies DcsContextAgentToolOptions;
const viewNames = (names: string[]) => names.filter(name => CONTEXT_VIEW_TOOL_NAMES.some(view => view === name));

describe('view tool launch configuration and per-turn registration', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ['auto', undefined, undefined, 'auto', 'default', 4],
    ['primary on', '1', undefined, true, VIEW_TOOLS_ENV, 4],
    ['primary off', '0', undefined, false, VIEW_TOOLS_ENV, 0],
    ['alias on', undefined, ' YES ', true, VIEW_TOOLS_ALIAS, 4],
    ['alias off', undefined, 'off', false, VIEW_TOOLS_ALIAS, 0],
    ['primary off, alias on', '0', '1', false, VIEW_TOOLS_ENV, 0],
    ['primary on, alias off', 'true', '0', true, VIEW_TOOLS_ENV, 4],
    ['invalid primary, alias on', '', '1', false, VIEW_TOOLS_ENV, 0],
  ] as const)('%s', (_case, primary, alias, configured, source, count) => {
    vi.stubEnv(VIEW_TOOLS_ENV, primary);
    vi.stubEnv(VIEW_TOOLS_ALIAS, alias);
    const saved = { dcsContextViewToolsEnabled: false } as AppSettings;
    const launch = applyDcsProdFlagsToGatewayEnv({}, saved);
    const ack = buildRuntimeFlagAck({ env: launch });
    const surface = getContextViewToolSurface(session);
    const names = createDcsContextAgentTools(session).map(tool => tool.name);
    expect(resolveViewToolsLaunchIntent(process.env, saved)).toEqual(surface.intent);
    expect(surface.intent.source).toBe(source);
    expect(ack.effectiveFlags['dcs.contextViewTools.enabled']).toBe(configured);
    expect(ack.flagAttribution['dcs.contextViewTools.enabled']).toEqual({
      value: configured, origin: source === 'default' ? 'default' : 'env',
      ...(source === 'default' ? {} : { key: source }),
    });
    expect(surface.activeToolNames).toEqual(viewNames(names));
    expect(surface.activeToolNames).toHaveLength(count);
    expect(names).toEqual(expect.arrayContaining(['context_read', 'context_search']));
  });

  it.each([
    ['missing-dependency', { factService: undefined }],
    ['missing-dependency', { workspaceHealthy: false }],
    ['context-store-unavailable', { contextStoreHealthy: false, factService: undefined }],
    ['permission-denied', { permissionAllowed: false }],
  ] as const)('reports %s and omits exactly the four views', (mode, overrides) => {
    vi.stubEnv(VIEW_TOOLS_ENV, '1');
    const options = { ...session, ...overrides };
    const names = createDcsContextAgentTools(options).map(tool => tool.name);
    expect(getContextViewToolSurface(options)).toMatchObject({ mode, activeToolNames: [] });
    expect(viewNames(names)).toEqual([]);
    expect(names).toEqual(expect.arrayContaining(['context_read', 'context_search']));
  });

  it('keeps an explicit disable across launches and recovers when enabled', () => {
    vi.stubEnv(VIEW_TOOLS_ENV, undefined);
    vi.stubEnv(VIEW_TOOLS_ALIAS, undefined);
    const saved = { dcsContextViewToolsEnabled: false, dcsContextViewToolsExplicit: true } as AppSettings;
    for (const enabled of [false, true, false]) {
      const launch = applyDcsProdFlagsToGatewayEnv({}, { ...saved, dcsContextViewToolsEnabled: enabled });
      expect(launch[VIEW_TOOLS_ENV]).toBe(enabled ? '1' : '0');
      const ack = buildRuntimeFlagAck({ env: launch, requestedFlags: { [VIEW_TOOLS_ENV]: enabled } });
      expect(ack.rejectedFlags).toBeUndefined();
      expect(resolveContextViewToolSurfaceState({ env: launch, factService }).enabled).toBe(enabled);
    }
    const automatic = buildRuntimeFlagAck({ env: {}, requestedFlags: { [VIEW_TOOLS_ENV]: false } });
    expect(automatic.rejectedFlags?.[0]?.reason).toBe('automatic-mode');
  });

  it('sends only the policy-allowed views to the provider and retains the registration receipt', async () => {
    vi.stubEnv(VIEW_TOOLS_ENV, undefined);
    vi.stubEnv(VIEW_TOOLS_ALIAS, undefined);
    const surface = getContextViewToolSurface(session);
    const tools = applyToolPolicyPipeline({
      tools: createDcsContextAgentTools(session),
      toolMeta: () => undefined,
      warn: () => {},
      steps: [{ label: 'tools.deny', policy: { deny: ['context_impact', 'context_verify'] } }],
    });
    const report = buildSystemPromptReport({
      source: 'run', generatedAt: 1, sessionId: session.sessionId, bootstrapMaxChars: 1000,
      systemPrompt: '', skillsPrompt: '', bootstrapFiles: [], injectedFiles: [], tools, contextViewSurface: surface,
    });
    expect(report.tools.contextViewRegistration?.activeToolNames).toEqual([...CONTEXT_VIEW_TOOL_NAMES]);
    const payloads: Array<{ tools: Array<{ function: { name: string } }> }> = [];
    const server = createServer(async (request, response) => {
      const body: Buffer[] = [];
      for await (const chunk of request) body.push(Buffer.from(chunk));
      payloads.push(JSON.parse(Buffer.concat(body).toString()));
      response.writeHead(200, { 'content-type': 'text/event-stream' });
      response.end('data: {"choices":[{"index":0,"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('No loopback port');
      const model = attachModelProviderRequestTransport({
        id: 'test', name: 'test', provider: 'custom', api: 'openai-completions',
        baseUrl: `http://127.0.0.1:${address.port}/v1`, reasoning: false, input: ['text'],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 4096, maxTokens: 16,
      } satisfies Model<'openai-completions'>, { allowPrivateNetwork: true });
      const stream = await createOpenAICompletionsTransportStreamFn()(model, {
        messages: [{ role: 'user', content: 'probe', timestamp: 1 }], tools,
      }, { apiKey: 'local-fixture', maxTokens: 16 });
      expect((await stream.result()).stopReason).toBe('stop');
      expect(payloads).toHaveLength(1);
      const names = payloads[0]!.tools.map(tool => tool.function.name);
      expect(viewNames(names).sort()).toEqual(['context_reuse', 'context_understand']);
      expect(report.tools.entries.map(entry => entry.name).sort()).toEqual(names.sort());
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  });
});

function canonicalDigest(entries: readonly { name: string; selector: string; summary: string }[]) {
  return createHash('sha256')
    .update(
      JSON.stringify(
        [...entries]
          .map(({ name, selector, summary }) => ({ name, selector, summary }))
          .sort((left, right) => left.name.localeCompare(right.name)),
      ),
    )
    .digest('hex');
}

describe('ContextViewToolSurface/v1', () => {
  it('keeps the four names identical across factory, surface and core catalog', () => {
    expect(CONTEXT_VIEW_TOOL_NAMES).toEqual([...DCS_CONTEXT_VIEW_TOOL_NAMES]);
    expect(new Set(CONTEXT_VIEW_TOOL_NAMES).size).toBe(4);
    const catalogIds = listCoreToolSections().flatMap((section) => section.tools.map((tool) => tool.id));
    for (const name of CONTEXT_VIEW_TOOL_NAMES) {
      expect(isKnownCoreToolId(name), name).toBe(true);
      expect(catalogIds, name).toContain(name);
      expect(resolveCoreToolProfilePolicy('coding')?.allow, name).toContain(name);
    }
    expect([
      CONTEXT_UNDERSTAND_TOOL_NAME,
      CONTEXT_IMPACT_TOOL_NAME,
      CONTEXT_REUSE_TOOL_NAME,
      CONTEXT_VERIFY_TOOL_NAME,
    ]).toEqual([...CONTEXT_VIEW_TOOL_NAMES]);
  });

  it('binds the digest to the canonical short catalog, not to full schemas', () => {
    expect(CONTEXT_VIEW_TOOL_CATALOG_DIGEST_SHA256).toBe(canonicalDigest(CONTEXT_VIEW_TOOL_CATALOG));
    expect(contextViewToolCatalogDigest()).toBe(CONTEXT_VIEW_TOOL_CATALOG_DIGEST_SHA256);
    expect(CONTEXT_VIEW_TOOL_CATALOG).toHaveLength(4);
    for (const entry of CONTEXT_VIEW_TOOL_CATALOG) {
      expect(entry.selector).toBe(`fact.view.${entry.name}`);
      expect(entry.summary).toBe(CONTEXT_TOOL_SUMMARY_BY_NAME[entry.name]);
      expect(isContextAgentToolName(entry.name)).toBe(true);
      expect(entry).not.toHaveProperty('parameters');
    }
    expect(contextViewToolCatalogDigest([...CONTEXT_VIEW_TOOL_CATALOG].reverse())).toBe(
      CONTEXT_VIEW_TOOL_CATALOG_DIGEST_SHA256,
    );
  });

  it('auto-enables only when all health and permission inputs are healthy', () => {
    const healthy = resolveContextViewToolSurfaceState({
      env: {},
      factService,
      workspaceHealthy: true,
      contextStoreHealthy: true,
      permissionAllowed: true,
    });
    expect(healthy).toMatchObject({
      schemaVersion: CONTEXT_VIEW_TOOL_SURFACE_SCHEMA,
      mode: 'healthy',
      enabled: true,
      activeToolNames: [...CONTEXT_VIEW_TOOL_NAMES],
      reason: null,
      recoverable: true,
    });
    expect(healthy.catalogDigest).toBe(CONTEXT_VIEW_TOOL_CATALOG_DIGEST_SHA256);
  });

  it('makes missing dependency, store failure and permission denial disk-readable', () => {
    const cases: Array<[ContextViewToolSurfaceOptions, string, boolean]> = [
      [{ env: {} }, 'missing-dependency', true],
      [{ env: {}, factService, workspaceHealthy: false }, 'missing-dependency', true],
      [{ env: {}, factService, contextStoreHealthy: false }, 'context-store-unavailable', true],
      [{ env: {}, factService, permissionAllowed: false }, 'permission-denied', false],
    ];
    for (const [options, mode, recoverable] of cases) {
      const state = resolveContextViewToolSurfaceState(options);
      expect(state.mode, mode).toBe(mode);
      expect(state.enabled).toBe(false);
      expect(state.activeToolNames).toEqual([]);
      expect(state.reason).toBeTruthy();
      expect(state.recoverable).toBe(recoverable);
      expect(state.catalog).toEqual(CONTEXT_VIEW_TOOL_CATALOG);
      expect(state.catalogDigest).toBe(CONTEXT_VIEW_TOOL_CATALOG_DIGEST_SHA256);
    }
  });

  it('treats an explicit false env or option as rollback without bypassing health checks', () => {
    for (const state of [
      resolveContextViewToolSurfaceState({ env: { OPENCLAW_DCS_CONTEXT_VIEW_TOOLS: '0' }, factService }),
      resolveContextViewToolSurfaceState({ env: {}, factService, viewToolsEnabled: false }),
    ]) {
      expect(state.mode).toBe('explicitly-disabled');
      expect(state.enabled).toBe(false);
      expect(state.activeToolNames).toEqual([]);
    }
    const forced = resolveContextViewToolSurfaceState({
      env: { OPENCLAW_DCS_CONTEXT_VIEW_TOOLS: '1' },
      factService,
      workspaceHealthy: false,
      permissionAllowed: false,
    });
    expect(forced.mode).toBe('missing-dependency');
    expect(forced.enabled).toBe(false);
  });

  it('does not advertise a tool that cannot be called', () => {
    for (const options of [
      { env: {} },
      { env: {}, factService, permissionAllowed: false },
      { env: { OPENCLAW_DCS_CONTEXT_VIEW_TOOLS: '0' }, factService },
    ] as ContextViewToolSurfaceOptions[]) {
      const state = resolveContextViewToolSurfaceState(options);
      expect(state.enabled).toBe(false);
      expect(state.activeToolNames).toEqual([]);
      expect(state.catalog.map((entry) => entry.name)).toEqual([...CONTEXT_VIEW_TOOL_NAMES]);
    }
  });
});
