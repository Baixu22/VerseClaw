import { completeSetup, expect, installIpcMocks, test } from './fixtures/electron';
import type { ElectronApplication, Page } from '@playwright/test';
import type { KnowledgeSourceSetResult } from '../../shared/host-api/contract';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import enKnowledge from '../../shared/i18n/locales/en/knowledge.json';
import zhKnowledge from '../../shared/i18n/locales/zh/knowledge.json';
import jaKnowledge from '../../shared/i18n/locales/ja/knowledge.json';
import ruKnowledge from '../../shared/i18n/locales/ru/knowledge.json';

import corpus from '../fixtures/knowledge-bot-baseline/corpus.json';
import type { KnowledgeAnswerFromSourceSetPayload } from '../../shared/host-api/contract';

type ScopeReceipt = { input: KnowledgeAnswerFromSourceSetPayload; reads: string[]; methods: string[]; answer?: string; error?: string };

function stableStringify(value: unknown): string {
  if (value == null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, entryValue]) => `${JSON.stringify(key)}:${stableStringify(entryValue)}`);
  return `{${entries.join(',')}}`;
}

function typed(module: string, action: string, payload: unknown = null): string {
  return stableStringify([module, action, payload]);
}

async function openKnowledgeLibraryDrawer(page: Page): Promise<void> {
  const toggle = page.getByTestId('knowledge-sidebar-toggle');
  if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
}

const readyProviderAccount = {
  id: 'knowledge-e2e-provider',
  vendorId: 'ollama',
  label: 'Knowledge E2E',
  authMode: 'local',
  model: 'llama3.2',
  enabled: true,
  isDefault: true,
  createdAt: '2026-07-01T00:00:00.000Z',
  updatedAt: '2026-07-01T00:00:00.000Z',
};

const readyProviderHostApi = {
  [typed('sessions', 'patchRuntimeModel')]: { success: true },
  [typed('providers', 'accounts')]: [readyProviderAccount],
  [typed('sessions', 'patchRuntimeModel')]: { success: true },
  [typed('providers', 'accountKeyInfo')]: [],
  [typed('providers', 'vendors')]: [],
  [typed('providers', 'getDefaultAccount')]: { accountId: readyProviderAccount.id },
};

async function installKnowledgeInvokeRecorder(app: ElectronApplication): Promise<void> {
  await app.evaluate(async () => {
    const { ipcMain } = process.mainModule!.require('electron') as typeof import('electron');
    const handlers = (ipcMain as unknown as {
      _invokeHandlers?: Map<string, (event: unknown, request: Record<string, unknown>) => Promise<unknown>>;
    })._invokeHandlers;
    const previous = handlers?.get('host:invoke');
    if (!previous) return;
    (globalThis as unknown as { __clawxKnowledgeChatPayload?: unknown }).__clawxKnowledgeChatPayload = null;
    ipcMain.removeHandler('host:invoke');
    ipcMain.handle('host:invoke', async (event, request: Record<string, unknown>) => {
      if (request.module === 'chat' && request.action === 'sendWithMedia') {
        (globalThis as unknown as { __clawxKnowledgeChatPayload?: unknown }).__clawxKnowledgeChatPayload = request.payload;
        return { id: request.id as string | undefined, ok: true, data: { success: true, result: { runId: 'run-knowledge' } } };
      }
      if (request.module === 'workspaces' && request.action === 'saveState') {
        return { id: request.id as string | undefined, ok: true, data: { success: true } };
      }
      return previous(event, request);
    });
  });
}

async function installKnowledgeGovernanceRecorder(app: ElectronApplication): Promise<void> {
  await app.evaluate(async () => {
    const { ipcMain } = process.mainModule!.require('electron') as typeof import('electron');
    const handlers = (ipcMain as unknown as {
      _invokeHandlers?: Map<string, (event: unknown, request: Record<string, unknown>) => Promise<unknown>>;
    })._invokeHandlers;
    const previous = handlers?.get('host:invoke');
    if (!previous) return;
    (globalThis as unknown as { __clawxKnowledgeRequests?: unknown[] }).__clawxKnowledgeRequests = [];
    ipcMain.removeHandler('host:invoke');
    ipcMain.handle('host:invoke', async (event, request: Record<string, unknown>) => {
      if (request.module === 'knowledge') {
        (globalThis as unknown as { __clawxKnowledgeRequests?: unknown[] }).__clawxKnowledgeRequests?.push(request);
        if (request.action === 'createDraft') {
          const payload = request.payload as Record<string, unknown> | undefined;
          return {
            id: request.id as string | undefined,
            ok: true,
            data: {
              success: true,
              draft: {
                id: 'draft-1',
                title: String(payload?.title ?? 'Knowledge Hub decision'),
                body: String(payload?.body ?? 'Keep Obsidian optional.'),
                type: 'synthesis',
                status: 'draft',
                sourceIds: Array.isArray(payload?.sourceIds) ? payload.sourceIds : ['notes/decision.md'],
                sourceRefs: [],
                tags: Array.isArray(payload?.tags) ? payload.tags : [],
                workspaceId: 'default',
                agentId: null,
                createdBy: 'user',
                createdAt: '2026-06-19T00:00:00.000Z',
                updatedAt: '2026-06-19T00:00:00.000Z',
              },
            },
          };
        }
        if (request.action === 'proposeChange') {
          return {
            id: request.id as string | undefined,
            ok: true,
            data: {
              success: true,
              proposal: {
                id: 'proposal-1',
                operation: 'create',
                status: 'proposed',
                draftId: 'draft-1',
                reason: 'User-created knowledge draft awaiting explicit review and apply.',
                sources: [{ id: 'notes/decision.md', kind: 'manual' }],
                requiresUserConfirmation: true,
                createdAt: '2026-06-19T00:00:00.000Z',
                updatedAt: '2026-06-19T00:00:00.000Z',
              },
            },
          };
        }
        if (request.action === 'reviewDraft') {
          return { id: request.id as string | undefined, ok: true, data: { success: true, draft: { id: 'draft-1', status: 'approved' } } };
        }
        if (request.action === 'createDelegation') {
          const payload = request.payload as Record<string, unknown>;
          return {
            id: request.id as string | undefined,
            ok: true,
            data: {
              success: true,
              delegation: {
                id: 'delegation-e2e',
                workspaceId: payload.workspaceId,
                objectId: payload.objectId,
                action: payload.action,
                principalId: payload.principalId,
                issuedAt: '2026-06-19T00:00:00.000Z',
                expiresAt: payload.expiresAt,
              },
            },
          };
        }
        if (request.action === 'revokeDelegation') {
          return { id: request.id as string | undefined, ok: true, data: { success: true } };
        }
        if (request.action === 'listReviewBundles') {
          return {
            id: request.id as string | undefined,
            ok: true,
            data: {
              success: true,
              bundles: [{
                id: 'kb_proposal-1_draft-1',
                draftId: 'draft-1',
                proposalId: 'proposal-1',
                workspaceId: 'default',
                operation: 'create',
                status: 'proposed',
                draftStatus: 'draft',
                draft: {
                  id: 'draft-1',
                  title: 'Knowledge Hub decision',
                  body: 'Keep Obsidian optional.',
                  type: 'synthesis',
                  status: 'draft',
                  sourceIds: ['notes/decision.md'],
                  sourceRefs: [],
                  tags: [],
                  workspaceId: 'default',
                  agentId: null,
                  createdBy: 'user',
                  createdAt: '2026-06-19T00:00:00.000Z',
                  updatedAt: '2026-06-19T00:00:00.000Z',
                },
                proposal: {
                  id: 'proposal-1',
                  operation: 'create',
                  status: 'proposed',
                  draftId: 'draft-1',
                  reason: 'User-created knowledge draft awaiting explicit review and apply.',
                  sources: [{ id: 'notes/decision.md', kind: 'manual' }],
                  requiresUserConfirmation: true,
                  createdAt: '2026-06-19T00:00:00.000Z',
                  updatedAt: '2026-06-19T00:00:00.000Z',
                },
              }],
            },
          };
        }
        if (request.action === 'applyReviewedChange') {
          const failure = (globalThis as unknown as { __clawxKnowledgeApplyFailure?: string }).__clawxKnowledgeApplyFailure;
          if (failure === 'throw') throw new Error('simulated apply transport failure');
          if (failure === 'reject') return { id: request.id as string | undefined, ok: true, data: { success: false, error: 'simulated rejected apply' } };
          return { id: request.id as string | undefined, ok: true, data: { success: true } };
        }
      }
      return previous(event, request);
    });
  });
}

test.describe('Knowledge Hub MVP', () => {

  test('previews one selected attachment and reopens the persisted draft after a lost save reply', async ({ electronApp, page }, testInfo) => {
    const body = 'Stop the service.\nBack up the configuration.\n';
    const selectedFile = testInfo.outputPath('materials', 'steps.md');
    await mkdir(testInfo.outputPath('materials'), { recursive: true });
    await writeFile(selectedFile, body);
    await writeFile(testInfo.outputPath('materials', 'unselected.md'), 'Sibling material must stay outside the draft.');
    await installIpcMocks(electronApp, {
      gatewayStatus: { state: 'running', port: 18789, gatewayReady: true },
      hostApi: { ...readyProviderHostApi, [typed('knowledge', 'status')]: { success: true, status: { vaultExists: true, warnings: [] } } },
    });
    await electronApp.evaluate(async ({ ipcMain }, root) => {
      const req = process.mainModule!.require.bind(process.mainModule);
      const path = req('node:path') as typeof import('node:path');
      const local = (req('node:module') as typeof import('node:module')).createRequire(path.join(root, 'openclaw_runtime/package.json'));
      process.env.TSX_TSCONFIG_PATH = path.join(root, 'tsconfig.node.json');
      local('tsx/cjs');
      const { createKnowledgeApi } = local('../electron/services/knowledge-api.ts') as typeof import('../../electron/services/knowledge-api');
      const { createHostInvokeDispatcher } = local('../electron/main/ipc/host-invoke.ts') as typeof import('../../electron/main/ipc/host-invoke');
      const { getActiveWorkspaceProfile } = local('../electron/services/workspaces-api.ts') as typeof import('../../electron/services/workspaces-api');
      const workspace = await getActiveWorkspaceProfile();
      if (!workspace) throw Error('Missing fixture workspace');
      (req('node:fs') as typeof import('node:fs')).mkdirSync(workspace.rootPath, { recursive: true });
      const calls: string[] = [];
      const api = createKnowledgeApi({ gatewayManager: { rpc: async (method: string, params: { key?: string }) => {
        calls.push(method);
        if (method === 'sessions.describe') return { session: { key: params.key, sessionId: 'k09-electron', status: 'active' } };
        throw Error('Unexpected fixture RPC ' + method);
      } } as never });
      const dispatch = createHostInvokeDispatcher({ knowledge: api }, { requireSender: true });
      const trace: unknown[] = [];
      Object.assign(globalThis, { __k09Read: async () => ({
        drafts: (await api.listDrafts()).drafts, inbox: (await api.listInboxItems({ status: 'all' })).items,
        proposals: (await api.listProposals()).proposals, calls, trace,
      }) });
      type Request = { module: string; action: string; payload: unknown };
      const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (e: unknown, r: Request) => Promise<unknown>> })._invokeHandlers;
      const previous = handlers.get('host:invoke')!;
      let loseFirst = true;
      ipcMain.removeHandler('host:invoke');
      ipcMain.handle('host:invoke', async (event, request: Request) => {
        if (request.module !== 'knowledge' || !['previewSelectedMaterial','saveSelectedMaterial','listDrafts','listInboxItems','listProposals'].includes(request.action)) return previous(event, request);
        const response = await dispatch(request as never, event as Parameters<typeof dispatch>[1]);
        if (request.action === 'saveSelectedMaterial' && response.ok) {
          trace.push(response.data);
          if (loseFirst && (response.data as { success?: boolean }).success) {
            loseFirst = false;
            throw Error('K09 interrupted reply');
          }
        }
        return response;
      });
    }, process.cwd());
    const readDisk = () => electronApp.evaluate(() => (globalThis as unknown as {
      __k09Read: () => Promise<{ drafts: import('../../shared/host-api/contract').KnowledgeDraft[]; inbox: unknown[]; proposals: unknown[]; calls: string[]; trace: unknown[] }>;
    }).__k09Read());
    await page.reload();
    await completeSetup(page);
    await page.getByTestId('sidebar-nav-knowledge').click();
    await page.getByTestId('knowledge-source-tools').click();
    const initial = await readDisk();
    await page.getByTestId('material-file').setInputFiles(selectedFile);
    await page.getByTestId('material-format').selectOption('checklist');
    await page.getByTestId('material-preview').click();
    await expect(page.getByTestId('material-body')).toHaveText('- [ ] Stop the service.\n- [ ] Back up the configuration.');
    const preview = await readDisk();
    expect(preview.drafts).toEqual(initial.drafts);
    expect(preview.inbox).toEqual(initial.inbox);
    expect(preview.proposals).toEqual(initial.proposals);
    await page.getByTestId('material-save').click();
    await expect(page.getByTestId('knowledge-material-studio').getByRole('alert')).toBeVisible();
    const afterWrite = await readDisk();
    expect(afterWrite.drafts).toHaveLength(initial.drafts.length + 1);
    const draft = afterWrite.drafts.find(item => item.title === 'steps.md')!;
    await page.getByTestId('material-save').click();
    await expect(page.getByTestId('material-receipt')).toContainText(draft.id);
    const replay = await readDisk();
    expect(replay.drafts).toEqual(afterWrite.drafts);
    expect(replay.trace).toEqual([expect.objectContaining({ id: draft.id, replayed: false }), expect.objectContaining({ id: draft.id, replayed: true })]);
    expect(replay.proposals).toEqual(initial.proposals);
    await page.getByTestId('material-open').click();
    await page.getByTestId('material-original').locator('summary').click();
    await expect(page.getByTestId('material-original').locator('pre')).toHaveText(body);
    expect(JSON.stringify(draft)).not.toContain('Sibling material');
    expect(replay.calls).not.toContain('wiki.ingest');
    const record = JSON.stringify({ driven_by: 'agent', actor: 'playwright-k09', initial, preview, afterWrite, replay }, null, 2);
    await testInfo.attach('selected-material-owner', { body: record, contentType: 'application/json' });
    await testInfo.attach('selected-material-original', { body: await page.screenshot(), contentType: 'image/png' });
  });


  test('initializes, imports, searches, inspects, and applies an editable draft', async ({ electronApp, page }, testInfo) => {
    const runtimeSuggestionToConfirm = {
      cluster_summary: 'Keep knowledge changes reviewable.',
      source_trajectory_ids: ['traj-e2e-1'],
      suggested_principle: {
        title: 'Review before durable knowledge writes',
        condition: 'A runtime lesson is proposed for reuse.',
        action: 'Show the proposal and require explicit confirmation.',
        reason: 'Suggestion generation is not durable approval.',
        task_types: ['knowledge-ui'],
        context_tags: ['knowledge', 'review'],
        criticality: 'high',
      },
      confidence: 0.91,
    };
    const runtimeSuggestionToReject = {
      cluster_summary: 'Reject low-value candidates.',
      source_trajectory_ids: ['traj-e2e-2'],
      suggested_principle: {
        title: 'Reject sparse runtime lessons',
        condition: 'A candidate lacks reusable evidence.',
        action: 'Reject it without promotion.',
        reason: 'Sparse evidence should not enter durable knowledge.',
      },
      confidence: 0.72,
    };

    await installIpcMocks(electronApp, {
      gatewayStatus: { state: 'running', port: 18789, pid: 12345, gatewayReady: true },
      gatewayRpc: {
        [stableStringify(['sessions.list', {}])]: {
          success: true,
          result: { sessions: [] },
        },
      },
      hostApi: {
        [typed('knowledge', 'status')]: {
          success: true,
          status: {
            vaultExists: false,
            vaultPath: 'C:/clawx/wiki',
            vaultMode: 'isolated',
            renderMode: 'native',
            pageCounts: { source: 1, synthesis: 0 },
            sourceCounts: { native: 1 },
            warnings: [],
            obsidianCli: { available: false },
          },
        },
        [typed('knowledge', 'runtimeLessonsReport')]: {
          success: true,
          available: true,
          counts: { trajectories: 4, undistilledTrajectories: 2, activePrinciples: 1 },
          undistilled: [{
            trajectory_id: 'traj-e2e-1',
            created_at: '2026-07-06T00:00:00.000Z',
            task_intent: 'E2E runtime lesson capture',
            task_type: 'knowledge-ui',
            context_fingerprint: ['knowledge', 'runtime-lessons'],
            outcome: 'success',
            error_signature: null,
            lineage: {
              schema: 'runtime-lineage.v1',
              sessionId: 'session-e2e-runtime-1',
              missionId: 'mission-e2e-1',
              missionTick: 1,
              loopRunId: 'loop-e2e-1',
              traceId: 'trace-e2e-1',
              taskLedgerRootId: 'ledger-e2e-1',
            },
          }, {
            trajectory_id: 'traj-e2e-2',
            created_at: '2026-07-06T00:01:00.000Z',
            task_intent: 'Discard a sparse lesson',
            task_type: 'knowledge-ui',
            context_fingerprint: ['knowledge', 'review'],
            outcome: 'partial',
            error_signature: null,
          }],
          activePrinciples: [{
            principle_id: 'principle-e2e-1',
            title: 'Keep Runtime Lessons review-only in Phase 1',
            task_types: ['knowledge-ui'],
            context_tags: ['knowledge'],
            criticality: 'medium',
            retrieval_count: 2,
            adoption_count: 1,
            source_trajectories: ['traj-e2e-1'],
            lineage: {
              schema: 'runtime-lineage.v1',
              sessionId: 'session-e2e-runtime-1',
              missionId: 'mission-e2e-1',
              missionTick: 1,
              loopRunId: 'loop-e2e-1',
              traceId: 'trace-e2e-1',
              taskLedgerRootId: 'ledger-e2e-1',
            },
          }],
          indexPreview: 'E2E runtime lesson index',
        },
        [typed('knowledge', 'sekbSuggestPrinciples', { trajectoryIds: ['traj-e2e-1', 'traj-e2e-2'] })]: {
          success: true,
          available: true,
          mode: 'deterministic',
          suggestions: [runtimeSuggestionToConfirm, runtimeSuggestionToReject],
        },
        [typed('knowledge', 'sekbConfirmPrinciple', {
          suggestion: runtimeSuggestionToConfirm,
          sessionId: 'session-e2e-runtime-1',
          sourceSystem: 'ui-confirm',
          integrityClaim: 'confirmed',
        })]: {
          success: true,
          available: true,
          principleId: 'principle-e2e-confirmed',
          provenance: {
            schema: 'sekb-confirm-provenance.v1',
            sessionId: 'session-e2e-runtime-1',
            sourceSystem: 'ui-confirm',
            sourceTrajectoryIds: ['traj-e2e-1'],
            integrity: 'confirmed',
            confirmedAt: '2026-07-06T00:02:00.000Z',
            revokeKey: 'revoke:sekb-principle:principle-e2e-confirmed',
            taskId: 'P3-002',
            findingIds: ['F-DATA-002', 'F-DATA-004'],
            summaryOnlyClaimDowngraded: false,
            highTrustEligible: true,
          },
          dcsWrite: 'written',
          principleOnly: false,
        },
        [typed('knowledge', 'sekbRejectSuggestion', { suggestion: runtimeSuggestionToReject })]: {
          success: true,
          available: true,
        },
        [typed('knowledge', 'sekbRetrieveForTask', {
          taskIntent: 'Review a runtime lesson',
          taskType: 'knowledge-ui',
          contextTags: ['knowledge', 'review'],
          topK: 5,
          sessionKey: 'agent:main:main',
          workspaceId: 'default',
        })]: {
          success: true,
          available: true,
          principles: [{
            principle_id: 'principle-e2e-confirmed',
            title: 'Review before durable knowledge writes',
            condition: 'A runtime lesson is proposed for reuse.',
            action: 'Show the proposal and require explicit confirmation.',
            reason: 'Suggestion generation is not durable approval.',
            retrieval_count: 1,
          }],
          injection: '## Runtime Lessons\n- Review before durable knowledge writes',
        },
        [typed('knowledge', 'init')]: { success: true },
        [typed('knowledge', 'ingestFiles', { paths: ['C:/notes/decision.md'] })]: {
          success: true,
          items: [{ inputPath: 'C:/notes/decision.md', pageId: 'decision', pagePath: 'notes/decision.md' }],
          scanned: 1,
          imported: 1,
          failed: 0,
        },
        [typed('knowledge', 'listInboxItems', { status: 'pending', limit: 100 })]: {
          success: true,
          items: [{
            id: 'inbox-1',
            title: 'Task decision candidate',
            body: 'Use Knowledge Inbox before writing formal wiki pages.',
            kind: 'task-ledger',
            type: 'decision',
            status: 'pending',
            sourceIds: ['task-1', 'trace:trace-loop'],
            sourceRefs: [
              { id: 'task-1', kind: 'task_ledger', label: 'Task Ledger decision' },
              { id: 'trace:trace-loop', kind: 'trace', label: 'Mission trace' },
            ],
            tags: ['governance'],
            workspaceId: null,
            agentId: null,
            createdBy: 'agent',
            warnings: ['Needs user review before writing.'],
            metadata: {
              mvpVersion: 'knowledge-interaction-mvp-1',
              recommendation: 'save',
              score: { reusability: 0.82, uniqueness: 0.5, confidence: 0.86, overall: 0.77 },
              temporality: 'stable',
              reason: 'Mission completed with reusable evidence-backed knowledge.',
              missionId: 'mission-1',
              tick: 1,
              outcome: 'complete',
              evidenceRefs: ['task-1', 'trace:trace-loop'],
              captureKey: 'mission:mission-1:tick:1:knowledge:abcdef0123456789',
            },
            createdAt: '2026-06-20T00:00:00.000Z',
            updatedAt: '2026-06-20T00:00:00.000Z',
          }],
        },
        [typed('knowledge', 'promoteInboxItemToDraft', { id: 'inbox-1' })]: {
          success: true,
          item: { id: 'inbox-1', status: 'promoted' },
          draft: {
            id: 'draft-inbox-1',
            title: 'Task decision candidate',
            body: 'Use Knowledge Inbox before writing formal wiki pages.',
            type: 'decision',
            status: 'draft',
            sourceIds: ['task-1'],
            sourceRefs: [],
            tags: ['governance'],
            workspaceId: null,
            agentId: null,
            createdBy: 'agent',
            createdAt: '2026-06-20T00:00:00.000Z',
            updatedAt: '2026-06-20T00:00:00.000Z',
          },
          proposal: {
            id: 'proposal-inbox-1',
            operation: 'create',
            status: 'proposed',
            draftId: 'draft-inbox-1',
            reason: 'Knowledge Inbox item promoted to an editable draft for explicit review and apply.',
            sources: [{ id: 'task-1', kind: 'task_ledger' }],
            requiresUserConfirmation: true,
            createdAt: '2026-06-20T00:00:00.000Z',
            updatedAt: '2026-06-20T00:00:00.000Z',
          },
        },
        [typed('knowledge', 'validateOkfBundle', { path: 'C:/okf' })]: {
          success: true,
          bundleId: 'okf-test',
          bundlePath: 'C:/okf',
          okfVersion: '0.1',
          summary: {
            scannedFiles: 4,
            markdownFiles: 4,
            conceptFiles: 2,
            validConcepts: 2,
            reservedFiles: 2,
            warnings: 1,
            errors: 0,
            truncated: false,
          },
          typeDistribution: { architecture: 1, decision: 1 },
          concepts: [{
            conceptId: 'guides/alpha',
            filePath: 'C:/okf/guides/alpha.md',
            frontmatter: { type: 'architecture', title: 'Alpha', resource: 'local', timestamp: '2026-06-20' },
            bodyPreview: 'Alpha architecture note.',
            links: ['missing.md'],
            citations: [],
            warnings: [{ code: 'brokenLink', message: 'Broken OKF link: missing.md', conceptId: 'guides/alpha' }],
          }, {
            conceptId: 'beta',
            filePath: 'C:/okf/beta.md',
            frontmatter: { type: 'decision', title: 'Beta' },
            bodyPreview: 'Beta decision note.',
            links: [],
            citations: [],
            warnings: [],
          }],
          warnings: [{ code: 'brokenLink', message: 'Broken OKF link: missing.md', conceptId: 'guides/alpha' }],
          errors: [],
        },
        [typed('knowledge', 'importOkfBundle', { path: 'C:/okf', conceptIds: ['guides/alpha'] })]: {
          success: true,
          bundleId: 'okf-test',
          bundlePath: 'C:/okf',
          imported: 1,
          skipped: 1,
          failed: 0,
          items: [{ conceptId: 'guides/alpha', inputPath: 'C:/okf/guides/alpha.md', pageId: 'alpha' }],
          mappingPath: 'C:/config/knowledge/okf/bundles/okf-test.json',
        },
        [typed('knowledge', 'search', { query: 'native wiki', maxResults: 12, corpus: 'wiki', profile: 'local', workspaceId: 'default' })]: {
          success: true,
          results: [{ pagePath: 'notes/decision.md', title: 'Decision', snippet: 'Use native wiki.' }],
        },
        [typed('knowledge', 'get', { lookup: 'notes/decision.md', lineCount: 120, corpus: 'wiki', sourceRef: undefined, sessionKey: 'agent:main:main', workspaceId: 'default' })]: {
          success: true,
          content: '# Decision\nUse native wiki.',
        },
        [typed('knowledge', 'recordKnowledgeReference', {
          targetId: 'notes/decision.md',
          targetKind: 'wiki-page',
          title: 'Decision',
          sourceRefs: [{ id: 'notes/decision.md', kind: 'wiki', path: 'notes/decision.md' }],
          reference: { kind: 'search', lookup: 'notes/decision.md', query: 'native wiki' },
        })]: {
          success: true,
          record: {
            id: 'kpv-1',
            targetId: 'notes/decision.md',
            targetKind: 'wiki-page',
            title: 'Decision',
            sourceRefs: [{ id: 'notes/decision.md', kind: 'wiki', path: 'notes/decision.md' }],
            references: [{ id: 'ref-1', kind: 'search', lookup: 'notes/decision.md', timestamp: '2026-06-20T00:00:00.000Z' }],
            createdAt: '2026-06-20T00:00:00.000Z',
            updatedAt: '2026-06-20T00:00:00.000Z',
          },
        },
        [typed('knowledge', 'compile')]: { success: true },
        [typed('knowledge', 'lint')]: { success: true },
        [typed('knowledge', 'listDrafts', { status: 'all', limit: 100 })]: {
          success: true,
          drafts: [{
            id: 'draft-1',
            title: 'Knowledge Hub decision',
            body: 'Keep Obsidian optional.',
            type: 'synthesis',
            status: 'draft',
            sourceIds: ['notes/decision.md'],
            sourceRefs: [],
            tags: [],
            workspaceId: 'default',
            agentId: null,
            createdBy: 'user',
            createdAt: '2026-06-19T00:00:00.000Z',
            updatedAt: '2026-06-19T00:00:00.000Z',
          }],
        },
        [typed('knowledge', 'listProposals', { status: 'all', limit: 100 })]: {
          success: true,
          proposals: [{
            id: 'proposal-1',
            operation: 'create',
            status: 'proposed',
            draftId: 'draft-1',
            workspaceId: 'default',
            reason: 'User-created knowledge draft awaiting explicit review and apply.',
            sources: [{ id: 'notes/decision.md', kind: 'manual' }],
            requiresUserConfirmation: true,
            createdAt: '2026-06-19T00:00:00.000Z',
            updatedAt: '2026-06-19T00:00:00.000Z',
          }],
        },
        [typed('knowledge', 'listSourceSets')]: {
          success: true,
          sourceSets: [],
        },
        [typed('knowledge', 'listDelegations')]: { success: true, delegations: [] },
        [typed('knowledge', 'delegationToolEffects')]: {
          success: true,
          toolEffects: [
            {
              action: 'source-set.create', hostRoute: 'knowledge.saveSourceSet', effect: 'knowledge-write',
              requiresDelegation: false, delegatable: true, sideEffects: ['source-set-record', 'audit-event'],
            },
            {
              action: 'source-set.update', hostRoute: 'knowledge.saveSourceSet', effect: 'knowledge-write',
              requiresDelegation: false, delegatable: true, sideEffects: ['source-set-record', 'audit-event'],
            },
            {
              action: 'source-set.delete', hostRoute: 'knowledge.deleteSourceSet', effect: 'knowledge-write',
              requiresDelegation: false, delegatable: true, sideEffects: ['source-set-record', 'audit-event'],
            },
            {
              action: 'draft.create', hostRoute: 'knowledge.createDraft', effect: 'knowledge-write',
              requiresDelegation: false, delegatable: true, sideEffects: ['draft-record', 'audit-event'],
            },
            {
              action: 'draft.update', hostRoute: 'knowledge.updateDraft', effect: 'knowledge-write',
              requiresDelegation: false, delegatable: true, sideEffects: ['draft-record', 'audit-event'],
            },
            {
              action: 'draft.review', hostRoute: 'knowledge.reviewDraft', effect: 'knowledge-write',
              requiresDelegation: false, delegatable: true, sideEffects: ['draft-record', 'proposal-record', 'audit-event'],
            },
            {
              action: 'proposal.create', hostRoute: 'knowledge.proposeChange', effect: 'knowledge-write',
              requiresDelegation: false, delegatable: true, sideEffects: ['proposal-record', 'audit-event'],
            },
            {
              action: 'proposal.apply', hostRoute: 'knowledge.applyReviewedChange', effect: 'knowledge-write',
              requiresDelegation: true, delegatable: true,
              sideEffects: ['wiki-effect', 'draft-record', 'proposal-record', 'wiki-provenance', 'operation-journal', 'receipt-result', 'audit-event'],
            },
            {
              action: 'inbox.promote', hostRoute: 'knowledge.promoteInboxItemToDraft', effect: 'knowledge-write',
              requiresDelegation: false, delegatable: false,
              sideEffects: ['inbox-state', 'draft-record', 'proposal-record', 'draft-provenance', 'audit-event'],
            },
          ],
        },
        [typed('knowledge', 'createDraft', {
          title: 'Knowledge Hub decision',
          body: 'Keep Obsidian optional.',
          type: 'synthesis',
          sourceIds: ['notes/decision.md'],
          tags: [],
          createdBy: 'user',
        })]: {
          success: true,
          draft: {
            id: 'draft-1',
            title: 'Knowledge Hub decision',
            body: 'Keep Obsidian optional.',
            type: 'synthesis',
            status: 'draft',
            sourceIds: ['notes/decision.md'],
            sourceRefs: [],
            tags: [],
            workspaceId: null,
            agentId: null,
            createdBy: 'user',
            createdAt: '2026-06-19T00:00:00.000Z',
            updatedAt: '2026-06-19T00:00:00.000Z',
          },
        },
        [typed('knowledge', 'proposeChange', {
          operation: 'create',
          draftId: 'draft-1',
          reason: 'User-created knowledge draft awaiting explicit review and apply.',
          sources: [{ id: 'notes/decision.md', kind: 'manual' }],
        })]: {
          success: true,
          proposal: {
            id: 'proposal-1',
            operation: 'create',
            status: 'proposed',
            draftId: 'draft-1',
            reason: 'User-created knowledge draft awaiting explicit review and apply.',
            sources: [{ id: 'notes/decision.md', kind: 'manual' }],
            requiresUserConfirmation: true,
            createdAt: '2026-06-19T00:00:00.000Z',
            updatedAt: '2026-06-19T00:00:00.000Z',
          },
        },
        [typed('knowledge', 'reviewDraft', {
          id: 'draft-1',
          action: 'approve',
          stewardNotes: undefined,
        })]: { success: true, draft: { id: 'draft-1', status: 'approved' } },
        [typed('knowledge', 'applyReviewedChange', { reviewBundleId: 'kb_proposal-1_draft-1' })]: { success: true },
        [typed('dialog', 'open', {
          title: 'Import knowledge files',
          properties: ['openFile', 'multiSelections'],
        })]: { canceled: false, filePaths: ['C:/notes/decision.md'] },
        [typed('dialog', 'open', {
          title: 'Select an OKF bundle folder',
          properties: ['openDirectory'],
        })]: { canceled: false, filePaths: ['C:/okf'] },
      },
    });
    await installKnowledgeGovernanceRecorder(electronApp);

    await completeSetup(page);
    await page.getByTestId('sidebar-nav-knowledge').click();
    await expect(page.getByTestId('knowledge-page')).toBeVisible();
    await expect(page.getByTestId('knowledge-hub-catalog')).toBeVisible();
    await expect(page.getByTestId('knowledge-assistant-overview')).not.toBeVisible();
    await expect(page.getByTestId('knowledge-metrics')).not.toBeVisible();
    await page.getByTestId('knowledge-hub-vault-open').click();
    await expect(page.getByTestId('knowledge-library')).toBeVisible();
    await expect(page.getByTestId('knowledge-markdown-workspace')).toBeVisible();

    await page.getByTestId('knowledge-more-actions').click();
    await page.getByTestId('knowledge-tab-runtime').click();
    await expect(page.getByTestId('knowledge-runtime-lessons')).toBeVisible();
    // Active principles start collapsed; open the section before reading the diagnostic.
    await page.getByTestId('knowledge-runtime-principles-toggle').click();
    await expect(page.getByTestId('knowledge-adoption-diagnostic')).toBeVisible();
    await expect(page.getByTestId('knowledge-adoption-diagnostic')).toContainText('diagnostic only');
    await page.screenshot({ path: testInfo.outputPath('adoption-diagnostic.png') });
    // Retrieve, capture, distill and shadow evaluation sit behind the collapsed "Advanced tools" disclosure.
    const advancedTools = page.getByTestId('knowledge-runtime-advanced');
    await expect(advancedTools).toHaveAttribute('aria-expanded', 'false');
    await advancedTools.click();
    await expect(advancedTools).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByText('Manual trajectories are audit-only and are not distillation candidates.')).toBeVisible();
    await page.getByTestId('knowledge-runtime-suggest').click();
    await expect(page.getByTestId('knowledge-runtime-suggestion-list')).toContainText('Review before durable knowledge writes');
    await expect(page.getByTestId('knowledge-runtime-lineage-traj-e2e-1')).toContainText('mission-e2e-1');
    await expect(page.getByTestId('knowledge-runtime-review-lineage-traj-e2e-1')).toContainText('trace-e2e-1');
    const preConfirmKnowledgeActions = await electronApp.evaluate(() => (
      (globalThis as unknown as { __clawxKnowledgeRequests?: Array<{ action?: string }> }).__clawxKnowledgeRequests ?? []
    ).map((request) => request.action));
    expect(preConfirmKnowledgeActions).toContain('sekbSuggestPrinciples');
    expect(preConfirmKnowledgeActions).not.toContain('sekbConfirmPrinciple');

    await expect(page.getByTestId('knowledge-runtime-confirm')).toBeDisabled();
    await page.getByTestId('knowledge-runtime-session-id').fill('session-e2e-runtime-1');
    await page.getByTestId('knowledge-runtime-confirm').click();
    await expect(page.getByTestId('knowledge-runtime-confirm-result')).toContainText('principle-e2e-confirmed');
    await expect(page.getByTestId('knowledge-runtime-confirm-provenance')).toContainText('session-e2e-runtime-1');

    await page.getByTestId('knowledge-runtime-suggestion-0').click();
    await page.getByTestId('knowledge-runtime-reject').click();
    await expect(page.getByTestId('knowledge-runtime-suggestion-list')).not.toBeVisible();

    await page.getByTestId('knowledge-runtime-retrieve-intent').fill('Review a runtime lesson');
    await page.getByTestId('knowledge-runtime-retrieve-type').fill('knowledge-ui');
    await page.getByTestId('knowledge-runtime-retrieve-tags').fill('knowledge, review');
    await page.getByTestId('knowledge-runtime-retrieve').click();
    await expect(page.getByTestId('knowledge-runtime-retrieve-result')).toContainText('Review before durable knowledge writes');
    await expect(page.getByTestId('knowledge-runtime-injection')).toContainText('Runtime Lessons');

    const postReviewKnowledgeActions = await electronApp.evaluate(() => (
      (globalThis as unknown as { __clawxKnowledgeRequests?: Array<{ action?: string }> }).__clawxKnowledgeRequests ?? []
    ).map((request) => request.action));
    expect(postReviewKnowledgeActions.filter((action) => action === 'sekbConfirmPrinciple')).toHaveLength(1);
    expect(postReviewKnowledgeActions).toContain('sekbRejectSuggestion');
    expect(postReviewKnowledgeActions).toContain('sekbRetrieveForTask');

    await page.getByRole('button', { name: /Initialize/ }).click();
    await expect(page.getByText(/Knowledge vault initialized/)).toBeVisible();

    // Moving away releases Sonner's hover pause before opening the menu beneath it.
    await page.mouse.move(0, 0);
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 10_000 });
    await page.getByTestId('knowledge-more-actions').click();
    await page.getByRole('menuitem', { name: /Import Files/ }).click();
    await expect(page.getByText(/Knowledge imported/)).toBeVisible();

    await page.getByTestId('knowledge-tab-review-queue').click();
    await page.getByTestId('knowledge-review-filter-inbox').click();
    const inboxRow = page.locator('[data-testid="knowledge-review-item"][data-item-key="inbox:inbox-1"]');
    await expect(inboxRow).toHaveAttribute('data-triage', 'ready-for-review');
    await expect(inboxRow).toContainText('Ready for review');
    await inboxRow.click();
    await expect(page.getByTestId('knowledge-inbox')).toContainText('Task decision candidate');
    await expect(page.getByTestId('knowledge-inbox')).toHaveAttribute('data-triage', 'ready-for-review');
    await expect(page.getByTestId('knowledge-inbox-meta')).toContainText('Ready for review');
    await expect(page.getByTestId('knowledge-inbox-context')).toContainText('Save');
    await expect(page.getByTestId('knowledge-inbox')).toContainText('Mission completed with reusable evidence-backed knowledge.');
    await expect(page.getByTestId('knowledge-inbox')).toContainText('2 evidence');
    await expect(page.getByTestId('knowledge-inbox')).toContainText('Score 77');
    await expect(page.getByTestId('knowledge-inbox-boundary')).toContainText('Draft review only');
    await expect(page.getByTestId('knowledge-inbox-scores')).toContainText('Reusability');
    await expect(page.getByTestId('knowledge-inbox-scores')).toContainText('82%');
    await expect(page.getByTestId('knowledge-inbox-scores')).toContainText('Uniqueness');
    await expect(page.getByTestId('knowledge-inbox-scores')).toContainText('50%');
    await expect(page.getByTestId('knowledge-inbox-scores')).toContainText('Confidence');
    await expect(page.getByTestId('knowledge-inbox-scores')).toContainText('86%');
    await expect(page.getByTestId('knowledge-inbox-sources')).toContainText('Task Ledger');
    await expect(page.getByTestId('knowledge-inbox-sources')).toContainText('Trace');
    await expect(page.getByTestId('knowledge-inbox-meta')).toContainText('Pending');
    await expect(page.getByTestId('knowledge-inbox-context')).toContainText('mission-1');
    await expect(page.getByTestId('knowledge-inbox-context')).toContainText('Tick 1');
    await expect(page.getByTestId('knowledge-inbox-context')).toContainText('Complete');
    await expect(page.getByTestId('knowledge-inbox-context')).toContainText('Stable');
    await expect(page.getByTestId('knowledge-inbox-audit')).toContainText('Audit details');
    await page.getByTestId('knowledge-inbox-audit').getByText('Audit details').click();
    await expect(page.getByTestId('knowledge-inbox-context')).toContainText('mission:mission-1:tick:1:knowledge:abcdef0123456789');
    await page.getByTestId('knowledge-inbox-promote').click();
    await expect(page.getByText(/Inbox item promoted to draft/)).toBeVisible();
    const postPromoteKnowledgeActions = await electronApp.evaluate(() => (
      (globalThis as unknown as { __clawxKnowledgeRequests?: Array<{ action?: string }> }).__clawxKnowledgeRequests ?? []
    ).map((request) => request.action));
    expect(postPromoteKnowledgeActions).toContain('promoteInboxItemToDraft');
    expect(postPromoteKnowledgeActions).not.toContain('applyReviewedChange');

    await page.getByTestId('knowledge-more-actions').click();
    await page.getByRole('menuitem', { name: /Validate OKF Bundle/ }).click();
    await expect(page.getByTestId('knowledge-okf-panel')).toBeVisible();
    await expect(page.getByTestId('knowledge-okf-panel')).toContainText('Broken OKF link: missing.md');
    await page.getByTestId('knowledge-okf-concept').nth(1).getByRole('checkbox').click();
    await expect(page.getByTestId('knowledge-okf-import')).toBeEnabled();
    await page.getByTestId('knowledge-okf-import').click();
    await expect(page.getByText(/OKF concepts imported/)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('knowledge-utility-sheet')).not.toBeVisible();

    await page.getByTestId('knowledge-more-actions').click();
    await page.getByTestId('knowledge-tab-governance').click();
    await expect(page.getByTestId('knowledge-delegation-matrix')).toBeVisible();
    await expect(page.getByTestId('knowledge-delegation-action-proposal.apply')).toContainText('Delegation required');
    await expect(page.getByTestId('knowledge-delegation-action-proposal.apply')).toContainText('Operation journal is written');
    await expect(page.getByTestId('knowledge-delegation-action-inbox.promote')).toContainText('Explicit Host action');
    await expect(page.getByTestId('knowledge-delegation-count')).toContainText('0 active');
    // Lint and compile live in the governance "⋯" menu; the health check is the one primary button.
    await page.mouse.move(0, 0);
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 10_000 });
    await page.getByTestId('knowledge-governance-more').click();
    await page.getByTestId('knowledge-governance-compile').click();
    await expect(page.getByText(/Compile complete/)).toBeVisible();
    await page.mouse.move(0, 0);
    await expect(page.locator('[data-sonner-toast]')).toHaveCount(0, { timeout: 10_000 });
    await page.getByTestId('knowledge-governance-more').click();
    await page.getByTestId('knowledge-governance-lint').click();
    await expect(page.getByText(/Lint complete/)).toBeVisible();

    await page.getByTestId('knowledge-tab-library').click();
    await page.getByTestId('knowledge-search-input').fill('native wiki');
    await page.getByTestId('knowledge-search-submit').click();
    await expect(page.getByTestId('knowledge-search-result').filter({ hasText: 'Decision' })).toBeVisible();

    await page.getByTestId('knowledge-search-result').click();
    await expect(page.getByTestId('knowledge-use-result-draft')).toBeVisible();
    await page.getByTestId('knowledge-use-result-draft').click();
    await expect(page.getByTestId('knowledge-draft-title')).toHaveValue('Decision');
    await expect(page.getByTestId('knowledge-draft-body')).toHaveValue('# Decision\nUse native wiki.');

    await page.getByTestId('knowledge-draft-title').fill('Knowledge Hub decision');
    await page.getByTestId('knowledge-draft-sources').fill('notes/decision.md');
    await page.getByTestId('knowledge-draft-body').fill('Keep Obsidian optional.');
    await expect(page.getByTestId('knowledge-draft-apply')).toBeEnabled();
    await page.getByTestId('knowledge-draft-apply').click();
    await expect(page.getByTestId('knowledge-review')).toBeVisible();
    await expect(page.getByTestId('knowledge-review')).toContainText('Knowledge Hub decision');
    await page.getByTestId('knowledge-review-apply').click();
    await expect(page.getByTestId('knowledge-error')).not.toBeVisible();
    const delegationRequests = await electronApp.evaluate(() => (
      (globalThis as unknown as { __clawxKnowledgeRequests?: Array<{ action?: string; payload?: unknown }> }).__clawxKnowledgeRequests ?? []
    ).filter((request) => ['createDelegation', 'applyReviewedChange', 'revokeDelegation'].includes(request.action ?? '')));
    expect(delegationRequests.map((request) => request.action)).toEqual([
      'createDelegation', 'applyReviewedChange', 'revokeDelegation',
    ]);
    expect(delegationRequests[0]?.payload).toMatchObject({
      workspaceId: 'default', objectId: 'proposal:proposal-1', action: 'proposal.apply', principalId: 'operator',
    });
    expect(delegationRequests[1]?.payload).toMatchObject({
      reviewBundleId: 'kb_proposal-1_draft-1', delegationId: 'delegation-e2e', principalId: 'operator',
    });
    for (const failure of ['reject', 'throw']) {
      await electronApp.evaluate((_electron, mode) => {
        (globalThis as unknown as { __clawxKnowledgeApplyFailure?: string }).__clawxKnowledgeApplyFailure = mode;
      }, failure);
      await page.getByTestId('knowledge-review-apply').click();
      await expect(page.getByTestId('knowledge-error')).toBeVisible();
      const actions = await electronApp.evaluate(() => (
        (globalThis as unknown as { __clawxKnowledgeRequests?: Array<{ action?: string }> }).__clawxKnowledgeRequests ?? []
      ).filter(request => ['createDelegation', 'applyReviewedChange', 'revokeDelegation'].includes(request.action ?? '')).map(request => request.action));
      expect(actions.slice(-3)).toEqual(['createDelegation', 'applyReviewedChange', 'revokeDelegation']);
    }
    const attempts = await electronApp.evaluate(() => (
      (globalThis as unknown as { __clawxKnowledgeRequests?: Array<{ action?: string; payload?: unknown }> }).__clawxKnowledgeRequests ?? []
    ).filter(request => ['createDelegation', 'applyReviewedChange', 'revokeDelegation'].includes(request.action ?? '')));
    expect(attempts).toHaveLength(9);
    await writeFile(testInfo.outputPath('review-delegation-attempts.json'), JSON.stringify({
      driven_by: 'agent', actor: 'codex-tf0991', outcomes: ['accepted', 'rejected', 'transport-failure'], attempts,
    }, null, 2));
  });

  for (const [language, labels] of [
    ['en', enKnowledge.governance.delegations], ['zh', zhKnowledge.governance.delegations],
    ['ja', jaKnowledge.governance.delegations], ['ru', ruKnowledge.governance.delegations],
  ] as const) {
    test(`shows delegated Knowledge effects in ${language} without narrow-layout overflow`, async ({ electronApp, page }, testInfo) => {
      await completeSetup(page);
      await installIpcMocks(electronApp, { hostApi: {
        [typed('settings', 'getAll')]: { setupComplete: true, language },
      } });
      await page.reload();
      await page.setViewportSize({ width: 760, height: 900 });
      await page.getByTestId('sidebar-nav-knowledge').click();
      await page.getByTestId('knowledge-more-actions').click();
      await page.getByTestId('knowledge-tab-governance').click();
      const matrix = page.getByTestId('knowledge-delegation-matrix');
      await expect(matrix).toContainText(labels.title);
      for (const [action, label] of Object.entries(labels.actions)) {
        const row = page.getByTestId(`knowledge-delegation-action-${action}`);
        await expect(row).toContainText(label);
        await expect(row).toContainText(action === 'proposal.apply' ? labels.required : action === 'inbox.promote' ? labels.explicitOnly : labels.optional);
      }
      await expect(matrix).not.toContainText('governance.delegations.');
      const dimensions = await matrix.evaluate(element => ({ width: element.clientWidth, contentWidth: element.scrollWidth }));
      expect(dimensions.contentWidth).toBeLessThanOrEqual(dimensions.width + 1);
      await matrix.screenshot({ path: testInfo.outputPath(`delegated-authority-${language}.png`) });
      await writeFile(testInfo.outputPath(`delegated-authority-${language}.json`), JSON.stringify({
        driven_by: 'agent', actor: 'codex-tf0991', language, dimensions, displayed: await matrix.innerText(),
      }, null, 2));
    });
  }

  test('creates a Source Set, displays partial excerpt evidence, and generates a review-only Studio draft', async ({ electronApp, page }, testInfo) => {
    await installIpcMocks(electronApp, {
      gatewayStatus: { state: 'running', port: 18789, pid: 12345, gatewayReady: true },
      gatewayRpc: {
        [stableStringify(['sessions.list', {}])]: {
          success: true,
          result: { sessions: [] },
        },
      },
      hostApi: {
        [typed('knowledge', 'status')]: {
          success: true,
          status: {
            vaultExists: true,
            vaultPath: 'C:/clawx/wiki',
            vaultMode: 'isolated',
            renderMode: 'native',
            pageCounts: { source: 1, synthesis: 0 },
            sourceCounts: { native: 1 },
            warnings: [],
            obsidianCli: { available: false },
          },
        },
        [typed('knowledge', 'listInboxItems', { status: 'pending', limit: 100 })]: {
          success: true,
          items: [],
        },
        [typed('knowledge', 'listDrafts', { status: 'all', limit: 100 })]: {
          success: true,
          drafts: [{
            id: 'studio-draft-1',
            title: 'Decision Memo',
            body: '## Sources used\n- Decision (notes/decision.md)',
            type: 'decision',
            status: 'draft',
            sourceIds: ['notes/decision.md'],
            sourceRefs: [{ id: 'notes/decision.md', kind: 'wiki', path: 'notes/decision.md', label: 'Decision' }],
            tags: ['studio-artifact', 'decision-memo'],
            workspaceId: null,
            agentId: null,
            createdBy: 'agent',
            createdAt: '2026-07-05T00:00:00.000Z',
            updatedAt: '2026-07-05T00:00:00.000Z',
          }],
        },
        [typed('knowledge', 'listProposals', { status: 'all', limit: 100 })]: {
          success: true,
          proposals: [],
        },
        [typed('knowledge', 'listSourceSets')]: {
          success: true,
          sourceSets: [],
        },
        [typed('knowledge', 'search')]: {
          success: true,
          results: [{
            pagePath: 'notes/decision.md',
            title: 'Decision',
            snippet: 'Use source-backed drafts before durable Knowledge writes.',
          }],
        },
        [typed('knowledge', 'saveSourceSet')]: {
          success: true,
          sourceSet: {
            id: 'ks-e2e',
            title: 'Decision sources',
            sourceRefs: [{ id: 'notes/decision.md', kind: 'wiki', path: 'notes/decision.md', label: 'Decision' }],
            createdAt: '2026-07-05T00:00:00.000Z',
            updatedAt: '2026-07-05T00:00:00.000Z',
          },
        },
        [typed('knowledge', 'answerFromSourceSet')]: {
          success: true, question: 'Which decision is supported?', answer: 'Selected source excerpts (partial response). Review before durable writes.',
          groundingStatus: 'partial', synthesisMode: 'source-excerpts',
          sources: [{
            id: 'notes/decision.md', lookup: 'notes/decision.md', path: 'notes/decision.md', title: 'Decision', excerpt: 'Review before durable writes.',
            citation: { refId: 'memory-wiki:notes/decision.md', owner: 'memory-wiki', subjectId: 'notes/decision.md', revision: '19', contentDigest: 'sha256:read-range', sourceRefs: ['notes/decision.md'] },
            readRange: { fromLine: 1, toLine: 80, totalLines: 120, truncated: true },
          }],
          unknowns: ['Source notes/decision.md is truncated to lines 1-80 of 120; unread lines cannot ground this response.'],
          suggestedNextActions: [], rejections: [], conflictSet: [],
          retrievalDiagnostics: { query: 'Which decision is supported?', corpus: 'wiki', resultCount: 1 },
        },
        [typed('knowledge', 'createArtifactDraft')]: {
          success: true,
          draft: {
            id: 'studio-draft-1',
            title: 'Decision Memo',
            body: '## Sources used\n- Decision (notes/decision.md)',
            type: 'decision',
            status: 'draft',
            sourceIds: ['notes/decision.md'],
            sourceRefs: [{ id: 'notes/decision.md', kind: 'wiki', path: 'notes/decision.md', label: 'Decision' }],
            tags: ['studio-artifact', 'decision-memo'],
            workspaceId: null,
            agentId: null,
            createdBy: 'agent',
            createdAt: '2026-07-05T00:00:00.000Z',
            updatedAt: '2026-07-05T00:00:00.000Z',
          },
        },
      },
    });

    await completeSetup(page);
    await page.getByTestId('sidebar-nav-knowledge').click();
    await expect(page.getByTestId('knowledge-page')).toBeVisible();
    await page.getByTestId('knowledge-source-tools').click();
    await expect(page.getByTestId('knowledge-source-set-panel')).toContainText('Current Source Set');
    await page.getByRole('button', { name: /Close panel/ }).click();

    await page.getByTestId('knowledge-search-input').fill('durable writes');
    await page.getByTestId('knowledge-search-submit').click();
    await expect(page.getByTestId('knowledge-search-result')).toContainText('Decision');

    await page.getByTestId('knowledge-source-set-add-result').click();
    await page.getByTestId('knowledge-source-tools').click();
    await expect(page.getByTestId('knowledge-source-set-panel')).toContainText('Decision');
    await expect(page.getByTestId('knowledge-source-set-panel')).toContainText('1 sources');

    await page.getByTestId('knowledge-source-set-title').fill('Decision sources');
    const semanticToggle = page.getByTestId('knowledge-source-set-semantic-toggle');
    await expect(semanticToggle).toHaveAttribute('aria-pressed', 'false');
    await semanticToggle.click();
    await expect(semanticToggle).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('knowledge-source-set-save')).toBeEnabled();
    await page.getByTestId('knowledge-source-set-save').click();
    await expect(page.getByText(/Source Set saved/)).toBeVisible();

    await page.getByTestId('knowledge-studio-artifact-decision-memo').click();
    await expect(page.getByText(/Studio draft created/)).toBeVisible();
    // The new artifact draft opens in its review detail; the queue is the list of drafts.
    await expect(page.getByTestId('knowledge-review')).toContainText('Decision Memo');
    await expect(page.getByTestId('knowledge-breadcrumb-current')).toContainText('Decision Memo');

    await page.getByTestId('knowledge-librarian-open').click();
    await page.getByTestId('knowledge-librarian-question').fill('Which decision is supported?');
    await page.getByTestId('knowledge-librarian-ask').click();
    const answerMessage = page.getByTestId('knowledge-librarian-message-assistant').last();
    await expect(answerMessage).toContainText('Selected source excerpts');
    await expect(answerMessage).toContainText('Partial');
    await answerMessage.locator('details summary').first().click();
    await expect(page.getByTestId('knowledge-librarian-unknowns-section')).toBeVisible();
    await expect(page.getByTestId('knowledge-librarian-unknowns-section')).toContainText('truncated to lines 1-80 of 120');
    await expect(answerMessage.getByText('Confidence', { exact: true })).toHaveCount(0);
    await expect(answerMessage.getByText(/NaN%|78%/)).toHaveCount(0);
    const screenshot = testInfo.outputPath('source-set-partial-evidence.png');
    await page.screenshot({ path: screenshot });
    await testInfo.attach('source-set-partial-evidence', { path: screenshot, contentType: 'image/png' });

    const knowledgeCalls = await electronApp.evaluate(() => (
      (globalThis as unknown as { __verseClawE2eHostCalls?: Array<{ module?: string; action?: string; payload?: unknown }> }).__verseClawE2eHostCalls ?? []
    ).filter((request) => request.module === 'knowledge'));
    expect(knowledgeCalls.find((request) => request.action === 'saveSourceSet')?.payload).toMatchObject({
      title: 'Decision sources', sourceRefs: [{ id: 'notes/decision.md' }],
      idempotencyKey: expect.stringMatching(/^ksop_/u), metadata: { workspaceId: 'default' },
    });
    expect(knowledgeCalls.find((request) => request.action === 'answerFromSourceSet')?.payload).toMatchObject({
      question: 'Which decision is supported?', sourceSetId: 'ks-e2e', workspaceId: 'default',
      sourceRefs: [{ id: 'notes/decision.md' }], requestId: expect.any(String), synthesis: true, history: [],
    });
    const knowledgeActions = knowledgeCalls.map((request) => request.action);
    expect(knowledgeCalls.find((request) => request.action === 'createArtifactDraft')?.payload).toMatchObject({ sourceSetId: 'ks-e2e', artifactType: 'decision-memo', semantic: true });
    expect(knowledgeActions).toContain('createArtifactDraft');
    expect(knowledgeActions).toContain('answerFromSourceSet');
    expect(knowledgeActions).not.toContain('applyDraft');
    expect(knowledgeActions).not.toContain('applyReviewedChange');
  });

  test('opens the same release source set from Library and Chat, checks a claim and submits a pinned correction', async ({ electronApp, page }) => {
    const path = 'notes/release.md';
    const sourceRef = { schema: 'SourceRef/v2', authorityId: 'memory-wiki', namespaceId: 'project', domain: 'wiki',
      subjectId: path, revision: '7', sourceDigest: 'sha256:release', policyEpoch: '1',
      locator: { coordinateSpace: 'raw-source-utf8-v1', startByte: 20, endByteExclusive: 52, startLine: 4, endLine: 4 } };
    const set = { id: 'release', title: 'Release manuals', sourceRefs: [{ id: path, path, kind: 'wiki', label: 'Rollback manual', sourceRef }] };
    const source = { id: path, lookup: path, title: 'Rollback manual', excerpt: 'Restore the signed build.', citation: { refId: 'r7', sourceRef } };
    await installIpcMocks(electronApp, {
      gatewayStatus: { state: 'running', port: 18789, pid: 12345, gatewayReady: true },
      hostApi: { ...readyProviderHostApi,
        [typed('knowledge', 'status')]: { success: true, status: { vaultExists: true, warnings: [] } },
        [typed('knowledge', 'listSourceSets')]: { success: true, sourceSets: [set] },
        [typed('knowledge', 'listInboxItems')]: { success: true, items: [] },
        [typed('knowledge', 'listDrafts')]: { success: true, drafts: [] },
        [typed('knowledge', 'listProposals')]: { success: true, proposals: [] },
        [typed('knowledge', 'listReviewBundles')]: { success: true, bundles: [] },
        [typed('knowledge', 'listGovernanceReceipts')]: { success: true, receipts: [] },
        [typed('knowledge', 'answerFromSourceSet')]: { success: true, answer: 'Use the signed build. [1]', groundingStatus: 'grounded', sources: [source],
          claims: [{ kind: 'source', text: 'Use the signed build.', citations: [{ sourceId: 'r7', quote: source.excerpt, sourceRef }], evidenceStatus: { exactQuote: 'verified', sourcePin: 'verified', semanticSupport: 'supported' } }],
          unknowns: [], suggestedNextActions: [], retrievalDiagnostics: { resultCount: 1, corpus: 'wiki' } },
        [typed('knowledge', 'get')]: { success: true, page: { content: source.excerpt }, content: source.excerpt, sourceRef },
        [typed('knowledge', 'recordKnowledgeReference')]: { success: true },
        [typed('knowledge', 'createDraft')]: { success: true, draft: { id: 'fix' } },
      },
    });
    await page.reload();
    await completeSetup(page);
    const go = async (hash: string) => { await page.evaluate(value => { window.location.hash = value; }, hash); };
    await go('/knowledge');
    await page.getByTestId('knowledge-hub-vault-open').click();
    await page.getByTestId('knowledge-library-set').click();
    await page.getByTestId(`knowledge-library-set-option-${set.id}`).click();
    await openKnowledgeLibraryDrawer(page);
    await page.getByTestId('knowledge-library-ask-set').click();
    await expect(page.getByTestId('knowledge-active-source-set')).toContainText(set.title);
    await page.getByTestId('knowledge-librarian-question').fill('How do we roll back?');
    await page.getByTestId('knowledge-librarian-ask').click();
    await page.getByTestId('knowledge-librarian-source').click();
    await expect(page.getByTestId('knowledge-markdown-preview')).toContainText(source.excerpt);
    await page.getByTestId('knowledge-citation-revision').locator('summary').click();
    await page.getByTestId('knowledge-citation-revision').getByRole('textbox').fill('Specify the release signature.');
    await page.getByTestId('knowledge-submit-revision').click();
    await expect(page.getByTestId('knowledge-review')).toBeVisible();
    await go('/');
    await page.getByTestId('chat-composer-input').fill('Which signature?');
    await page.getByTestId('chat-knowledge-scope-button').click();
    await page.getByTestId('chat-source-set-picker').click();
    await page.getByTestId('chat-source-set-choice').click();
    await expect(page.getByTestId('knowledge-librarian-question')).toHaveValue('Which signature?');
    await expect(page.getByTestId('knowledge-librarian-answer-section')).toContainText('Use the signed build.');
    const calls = await electronApp.evaluate(() => (globalThis as unknown as { __verseClawE2eHostCalls: Array<{ module: string; action: string; payload?: unknown }> }).__verseClawE2eHostCalls);
    expect(calls.find(call => call.action === 'createDraft')?.payload).toMatchObject({ body: 'Specify the release signature.', sourceRefs: [{ sourceRef }] });
    expect(calls.some(call => call.action === 'applyReviewedChange')).toBe(false);
  });

  test('binds the four reading targets from Library and regular Chat to the chosen material', async ({ electronApp, page }, testInfo) => {
    test.setTimeout(120_000);
    const pageCase = corpus.cases.find(item => item.id === 'page-en')!;
    const selectionCase = corpus.cases.find(item => item.id === 'selection-zh')!;
    const current = corpus.sources.find(row => row.id === pageCase.page)!;
    const other = corpus.sources.find(row => row.id === pageCase.search[0])!;
    const chatPassage = 'Only the selected sentence.';
    const reply = 'Background. ' + chatPassage + ' More context.';
    const history = [{ role: 'assistant', id: 'scoped-reply', content: reply, timestamp: Date.now() }];
    await installIpcMocks(electronApp, { gatewayStatus: { state: 'running', port: 18789, gatewayReady: true },
      gatewayRpcByMethod: { 'chat.history': { messages: history, hasMore: false } },
      hostApi: { ...readyProviderHostApi,
        [typed('sessions', 'history')]: { success: true, messages: history, hasMore: false },
        [typed('knowledge', 'status')]: { success: true, status: { vaultExists: true, warnings: [] } },
        [typed('knowledge', 'search')]: { success: true, results: [other, current].map(row => ({ title: row.title, pagePath: row.id, snippet: row.body })) },
      } });
    const setId = await electronApp.evaluate(async ({ ipcMain }, seed) => {
      const require = process.mainModule!.require.bind(process.mainModule);
      const path = require('node:path') as typeof import('node:path');
      const from = path.join(seed.root, 'openclaw_runtime', 'package.json');
      const projectRequire = (require('node:module') as typeof import('node:module')).createRequire(from);
      const home = (require('node:os') as typeof import('node:os')).homedir();
      (require('node:fs') as typeof import('node:fs')).mkdirSync(path.join(home, '.openclaw', 'workspace'), { recursive: true });
      process.env.TSX_TSCONFIG_PATH = path.join(seed.root, 'tsconfig.node.json');
      projectRequire('tsx/cjs');
      const { FixtureGateway } = projectRequire('../tests/fixtures/knowledge-bot-baseline/gateway.ts') as typeof import('../fixtures/knowledge-bot-baseline/gateway');
      const { createKnowledgeApi } = projectRequire('../electron/services/knowledge-api.ts') as typeof import('../../electron/services/knowledge-api');
      const { createHostInvokeDispatcher } = projectRequire('../electron/main/ipc/host-invoke.ts') as typeof import('../../electron/main/ipc/host-invoke');
      const gateway = new FixtureGateway(seed.task);
      const api = createKnowledgeApi({ gatewayManager: gateway as never });
      const dispatch = createHostInvokeDispatcher({ knowledge: api }, { requireSender: true });
      const saved = await api.saveSourceSet({ title: 'Support manuals', sourceRefs: [{ id: seed.other, path: seed.other, kind: 'wiki' }] });
      const receipts: ScopeReceipt[] = [];
      Object.assign(globalThis, { knowledgeScopeReceipts: receipts, withdrawScopePage: (id: string) => {
        const rpc = gateway.rpc.bind(gateway);
        gateway.rpc = (method, params) => {
          if (method !== 'wiki.get' || params?.lookup !== id) return rpc(method, params);
          gateway.methods.push(method);
          gateway.reads.push(id);
          return Promise.resolve({ status: 'denied', reason: 'revoked' } as never);
        };
      } });
      type Request = { id: string; module: string; action: string; payload: KnowledgeAnswerFromSourceSetPayload };
      const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (event: unknown, request: Request) => Promise<unknown>> })._invokeHandlers;
      const original = handlers.get('host:invoke')!;
      ipcMain.removeHandler('host:invoke');
      ipcMain.handle('host:invoke', async (event, req: Request) => {
        if (req.module !== 'knowledge') return original(event, req);
        if (req.action === 'listSourceSets' || req.action === 'get') return dispatch(req, event as Parameters<typeof dispatch>[1]);
        if (req.action !== 'answerFromSourceSet') return original(event, req);
        const offset = gateway.methods.length, start = gateway.reads.length;
        const result = await dispatch(req, event as Parameters<typeof dispatch>[1]);
        const receipt: ScopeReceipt = { input: req.payload, reads: gateway.reads.slice(start), methods: gateway.methods.slice(offset) };
        if (result.ok) receipt.answer = (result.data as { answer: string }).answer;
        else receipt.error = result.error?.message;
        receipts.push(receipt);
        return result;
      });
      return saved.sourceSet!.id;
    }, { root: process.cwd(), task: pageCase, other: other.id });
    await page.reload();
    await completeSetup(page);
    await page.getByTestId('sidebar-nav-knowledge').click();
    const open = page.getByTestId('knowledge-librarian-open');
    const close = page.getByTestId('knowledge-bot-close');
    const scope = page.getByTestId('knowledge-question-scope');
    const scopeLabels = {
      selection: 'Selected passage',
      page: 'Current document',
      'source-set': 'Source set',
      project: 'Project knowledge',
    } as const;
    let scopeMenuCaptured = false;
    const chooseScope = async (kind: keyof typeof scopeLabels) => {
      await scope.click();
      const menu = page.getByTestId('knowledge-question-scope-menu');
      const option = page.getByTestId(`knowledge-question-scope-option-${kind}`);
      await expect(menu).toBeVisible();
      await expect(option).toBeVisible();
      const bounds = await menu.boundingBox();
      expect(bounds).not.toBeNull();
      expect(bounds!.x).toBeGreaterThanOrEqual(0);
      expect(bounds!.y).toBeGreaterThanOrEqual(0);
      expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(await page.evaluate(() => innerWidth));
      expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(await page.evaluate(() => innerHeight));
      if (!scopeMenuCaptured) {
        await page.screenshot({ path: testInfo.outputPath('reading-scope-menu.png') });
        scopeMenuCaptured = true;
      }
      await option.click();
    };
    const expectScope = async (kind: keyof typeof scopeLabels) => await expect(scope).toContainText(scopeLabels[kind]);
    const answer = page.getByTestId('knowledge-librarian-answer-section').last();
    const ask = async (question: string) => {
      await page.getByTestId('knowledge-librarian-question').fill(question);
      await page.getByTestId('knowledge-librarian-ask').click();
    };
    await page.getByTestId('knowledge-new-note').click();
    const editor = page.getByTestId('knowledge-markdown-editor');
    const passage = selectionCase.selection!;
    await editor.fill('前言\n' + passage + '\n后记');
    await editor.evaluate((el: HTMLTextAreaElement, length) => el.setSelectionRange(3, 3 + length), passage.length);
    await open.click();
    await expectScope('selection');
    await ask(selectionCase.query);
    await expect(answer).toContainText(passage);
    await expect(page.getByTestId('knowledge-temporary-evidence')).toBeVisible();
    await expect(page.getByTestId('knowledge-claim-citation')).toHaveCount(0);
    await close.click();
    await page.getByTestId('knowledge-search-input').fill(current.title);
    await page.getByTestId('knowledge-search-submit').click();
    const rows = page.getByTestId('knowledge-search-result');
    await expect(rows).toHaveCount(2);
    await rows.filter({ hasText: current.id }).click();
    await expect(page.getByTestId('knowledge-markdown-preview')).toContainText('Retry count: 0');
    await page.getByTestId('knowledge-library-set').click();
    await page.getByTestId(`knowledge-library-set-option-${setId}`).click();
    await open.click();
    await expect(scope).toContainText('Choose the material to read');
    await chooseScope('page');
    await expectScope('page');
    await ask(pageCase.query);
    await expect(answer).toContainText('Retry count: 0');
    await expect(page.getByTestId('knowledge-librarian-sources-section')).toContainText(current.title);
    await expect(page.getByTestId('knowledge-librarian-source').first()).toBeVisible();
    await close.click();
    await openKnowledgeLibraryDrawer(page);
    await page.getByTestId('knowledge-library-ask-set').click();
    await expectScope('source-set');
    await ask(pageCase.query);
    await expect(answer).toContainText('Retry count: 3');
    await chooseScope('project');
    await expectScope('project');
    await ask(pageCase.query);
    await expect(answer).toContainText('Retry count: 3');
    await close.click();
    await page.evaluate(() => { window.location.hash = '/'; });
    const message = page.locator('[data-knowledge-message="assistant"]').filter({ hasText: chatPassage }).first();
    await message.hover();
    await message.locator('.codex-markdown').getByText(reply, { exact: true }).evaluate((body, selected) => {
      const node = body.firstChild!;
      const start = node.textContent!.indexOf(selected);
      const range = document.createRange();
      range.setStart(node, start);
      range.setEnd(node, start + selected.length);
      window.getSelection()!.removeAllRanges();
      window.getSelection()!.addRange(range);
    }, chatPassage);
    await message.getByTestId('chat-ask-knowledge-about-reply').click();
    await expectScope('selection');
    await ask('Quote the selected text');
    await expect(answer).toHaveText(new RegExp(chatPassage));
    await page.screenshot({ path: testInfo.outputPath('selected-chat-passage.png') });
    await page.getByTestId('knowledge-chat-library').click();
    await page.getByTestId('knowledge-search-input').fill(current.title);
    await page.getByTestId('knowledge-search-submit').click();
    await rows.filter({ hasText: current.id }).click();
    const preview = page.getByTestId('knowledge-markdown-preview');
    await expect(preview).toContainText('Retry count: 0');
    await electronApp.evaluate((_, id) => (globalThis as unknown as { withdrawScopePage: (id: string) => void }).withdrawScopePage(id), current.id);
    await preview.locator('.codex-markdown p, p').first().evaluate(el => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
    });
    await open.click();
    await expectScope('selection');
    await ask(pageCase.query);
    await expect(page.getByTestId('knowledge-librarian-error')).toContainText('Reopen it or choose another reading scope');
    await expect(answer).toHaveCount(0);
    const receipts = await electronApp.evaluate(() => (globalThis as unknown as { knowledgeScopeReceipts: ScopeReceipt[] }).knowledgeScopeReceipts);
    expect(receipts.map(r => r.input.target?.kind)).toEqual(['selection', 'page', 'source-set', 'project', 'selection', 'selection']);
    expect(receipts[0].input.target).toEqual({ kind: 'selection', text: passage });
    expect(receipts[4].input.target).toEqual({ kind: 'selection', text: chatPassage });
    expect(receipts.map(r => [...new Set(r.reads)])).toEqual([[], [current.id], [other.id], [other.id], [], [current.id]]);
    expect(receipts.map(r => r.methods.includes('wiki.retrieve'))).toEqual([false, false, false, true, false, false]);
    expect(receipts[5].methods).not.toContain('agent');
    expect(receipts[5].error).toMatch(/selected document is unavailable/i);
    const path = testInfo.outputPath('scope-receipts.json');
    await writeFile(path, JSON.stringify({ driven_by: 'agent', actor: 'playwright', gateway: 'FixtureGateway', receipts }, null, 2));
    await testInfo.attach('scope-receipts', { path, contentType: 'application/json' });
  });

  test('reviews an incoming release manual against its previous capture and reports conflicting evidence', async ({ electronApp, page }) => {
    const sourceId = 'watched:release:manual';
    const base = { id: 'incoming', title: 'Rollback manual', type: 'source-note', kind: 'file', createdBy: 'agent', status: 'pending',
      createdAt: '2026-11-26T01:00:00Z', updatedAt: '2026-11-26T01:00:00Z', sourceRefs: [{ id: sourceId, kind: 'file' }], sourceIds: [sourceId], tags: [],
      metadata: { sourceId, sourceTransition: 'updated', previousDigest: 'v1', sourceDigest: 'v2' }, body: 'Verify the new signing key.' };
    const previous = { ...base, id: 'older', status: 'promoted', metadata: { sourceId, sourceDigest: 'v1' }, body: 'Use the old signing key.' };
    await installIpcMocks(electronApp, { gatewayStatus: { state: 'running', port: 18789, pid: 12345, gatewayReady: true },
      hostApi: { ...readyProviderHostApi,
        [typed('knowledge', 'status')]: { success: true, status: { vaultExists: true, warnings: [] } },
        [typed('knowledge', 'listInboxItems', { status: 'pending', limit: 100 })]: { success: true, items: [base] },
        [typed('knowledge', 'listInboxItems')]: { success: true, items: [previous] },
        [typed('knowledge', 'listSourceSets')]: { success: true, sourceSets: [] },
        [typed('knowledge', 'listDrafts')]: { success: true, drafts: [] },
        [typed('knowledge', 'listProposals')]: { success: true, proposals: [] },
        [typed('knowledge', 'listReviewBundles')]: { success: true, bundles: [] },
        [typed('knowledge', 'listGovernanceReceipts')]: { success: true, receipts: [] },
        [typed('knowledge', 'answerFromSourceSet')]: { success: true, answer: 'The current manuals disagree.', groundingStatus: 'partial', sources: [],
          conflictSet: [{ key: 'release-key', description: 'The two manuals specify different signing keys.', stances: ['key A', 'key B'] }],
          rejections: [{ refId: 'old-manual', reason: 'stale', visibleReason: 'The previous version has expired.' }],
          unknowns: [], suggestedNextActions: [], retrievalDiagnostics: { resultCount: 0, corpus: 'wiki' } },
      } });
    await page.reload();
    await completeSetup(page);
    await page.evaluate(() => { window.location.hash = '/knowledge'; });
    await openKnowledgeLibraryDrawer(page);
    const updates = page.getByTestId('knowledge-source-updates');
    await updates.locator('summary').click();
    await updates.getByRole('button', { name: /Rollback manual/ }).click();
    const comparison = page.getByTestId('knowledge-change-detail');
    await expect(comparison).toContainText(previous.body);
    await expect(comparison).toContainText(base.body);
    await page.getByTestId('knowledge-librarian-open').click();
    await page.getByTestId('knowledge-librarian-question').fill('Which signing key does the current policy require?');
    await page.getByTestId('knowledge-librarian-ask').click();
    await expect(page.getByTestId('knowledge-answer-conflict')).toContainText('key A / key B');
    await expect(page.getByTestId('knowledge-answer-rejection')).toContainText('previous version has expired');
    await expect(page.getByTestId('knowledge-librarian-source')).toHaveCount(0);
  });

  test('enables wiki knowledge from the chat composer scope picker', async ({ electronApp, page }) => {
    await installIpcMocks(electronApp, {
      gatewayStatus: { state: 'running', port: 18789, pid: 12345, gatewayReady: true },
      gatewayRpc: {
        [stableStringify(['sessions.list', {}])]: {
          success: true,
          result: { sessions: [] },
        },
      },
      hostApi: {
        ...readyProviderHostApi,
      },
    });
    await installKnowledgeInvokeRecorder(electronApp);
    await page.reload();

    await completeSetup(page);
    await expect(page.getByTestId('chat-composer-input')).toBeVisible();

    await page.getByTestId('chat-knowledge-scope-button').click();
    await page.getByTestId('chat-knowledge-scope-wiki').click();
    await expect(page.getByTestId('chat-knowledge-scope-button')).toContainText('Project knowledge');

    await page.getByTestId('chat-composer-input').fill('Use my project notes for this answer');
    await page.getByTestId('chat-composer-send').click();

    await expect.poll(async () => await electronApp.evaluate(() => (
      (globalThis as unknown as { __clawxKnowledgeChatPayload?: { knowledgeScope?: string } }).__clawxKnowledgeChatPayload?.knowledgeScope
    ))).toBe('wiki');
  });

  test('attaches wiki context through slash palette before sending', async ({ electronApp, page }) => {
    await installIpcMocks(electronApp, {
      gatewayStatus: { state: 'running', port: 18789, pid: 12345, gatewayReady: true },
      gatewayRpc: {
        [stableStringify(['sessions.list', {}])]: {
          success: true,
          result: { sessions: [] },
        },
      },
      hostApi: {
        ...readyProviderHostApi,
        [typed('knowledge', 'search', {
          query: 'context palette', maxResults: 8, corpus: 'wiki', profile: 'local',
          sessionKey: 'agent:main:main', workspaceId: 'default',
        })]: {
          success: true,
          results: [{
            id: 'context-palette-page',
            title: 'Context Palette Notes',
            pagePath: 'knowledge/context-palette.md',
            snippet: 'Use slash commands to keep the composer clean.',
          }],
        },
        [typed('knowledge', 'recordKnowledgeReference', null)]: {
          success: true,
        },
      },
    });
    await installKnowledgeInvokeRecorder(electronApp);
    await page.reload();

    await completeSetup(page);
    const input = page.getByTestId('chat-composer-input');
    await expect(input).toBeVisible();

    await input.fill('/wiki context palette');
    await input.press('Enter');

    await expect(page.getByTestId('chat-knowledge-search-input')).toHaveValue('context palette');
    await expect(page.getByTestId('chat-knowledge-search-result')).toContainText('Context Palette Notes');
    await page.getByTestId('chat-knowledge-search-result').click();
    await expect(page.getByTestId('chat-knowledge-selected')).toContainText('Context Palette Notes');

    await page.getByTestId('chat-composer-send').click();

    await expect.poll(async () => await electronApp.evaluate(() => (
      (globalThis as unknown as {
        __clawxKnowledgeChatPayload?: {
          knowledgeScope?: string;
          knowledgeReferences?: Array<{ id?: string; title?: string; lookup?: string; corpus?: string }>;
        };
      }).__clawxKnowledgeChatPayload
    ))).toMatchObject({
      knowledgeScope: 'wiki',
      knowledgeReferences: [{
        id: 'context-palette-page',
        title: 'Context Palette Notes',
        lookup: 'knowledge/context-palette.md',
        corpus: 'wiki',
      }],
    });
  });

  test('renders the knowledge reading scope menu outside the assistant window', async ({ electronApp, page }) => {
    await installIpcMocks(electronApp, {
      gatewayStatus: { state: 'running', port: 18789, pid: 12345, gatewayReady: true },
      gatewayRpc: { [stableStringify(['sessions.list', {}])]: { success: true, result: { sessions: [] } } },
      hostApi: { ...readyProviderHostApi },
    });
    await page.reload();
    await completeSetup(page);
    await page.getByTestId('sidebar-nav-knowledge').click();
    await page.getByTestId('knowledge-librarian-open').click();
    const scope = page.getByTestId('knowledge-question-scope');
    await expect(scope).toBeVisible();
    await scope.click();
    const menu = page.getByTestId('knowledge-question-scope-menu');
    await expect(menu).toBeVisible();
    await expect(page.getByTestId('knowledge-question-scope-option-project')).toContainText('Project knowledge');
    const bounds = await menu.boundingBox();
    expect(bounds).not.toBeNull();
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.y).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(await page.evaluate(() => innerWidth));
    expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(await page.evaluate(() => innerHeight));
    expect(await menu.evaluate(element => !document.querySelector('[data-testid="knowledge-chat-page"]')?.contains(element))).toBe(true);
    await page.getByTestId('knowledge-question-scope-option-project').click();
    await expect(scope).toContainText('Project knowledge');
  });
  for (const [language, labels] of [
    ['en', enKnowledge.sourceSet], ['zh', zhKnowledge.sourceSet],
    ['ja', jaKnowledge.sourceSet], ['ru', ruKnowledge.sourceSet],
  ] as const) {
  test(`catalogs three manuals with retry deduplication, conflict recovery, and reference retention in ${language}`, async ({ electronApp, page }, testInfo) => {
    const manuals = [
      { id: 'manuals/install.md', title: 'Install Manual', body: '# Install Manual\nRun pnpm install.\n' },
      { id: 'manuals/upgrade.md', title: 'Upgrade Manual', body: '# Upgrade Manual\nBackup before upgrading.\n' },
      { id: 'manuals/rollback.md', title: 'Rollback Manual', body: '# Rollback Manual\nRestore verified build.\n' },
      { id: 'manuals/security.md', title: 'Security Manual', body: '# Security Manual\nRotate keys quarterly.\n' },
    ];
    const rollbackDigestBefore = createHash('sha256').update(manuals[2].body).digest('hex');
    await installIpcMocks(electronApp, {
      gatewayStatus: { state: 'running', port: 18789, gatewayReady: true },
      hostApi: {
        ...readyProviderHostApi,
        [typed('settings', 'getAll')]: { setupComplete: true, language },
        [typed('knowledge', 'status')]: { success: true, status: { vaultExists: true, warnings: [] } },
        [typed('knowledge', 'search')]: {
          success: true,
          results: manuals.slice(0, 3).map((item) => ({
            pagePath: item.id,
            title: item.title,
            snippet: item.body,
          })),
        },
      },
    });

    await electronApp.evaluate(async ({ ipcMain }, seed) => {
      const require = process.mainModule!.require.bind(process.mainModule);
      const path = require('node:path') as typeof import('node:path');
      const from = path.join(seed.root, 'openclaw_runtime', 'package.json');
      const projectRequire = (require('node:module') as typeof import('node:module')).createRequire(from);
      process.env.TSX_TSCONFIG_PATH = path.join(seed.root, 'tsconfig.node.json');
      projectRequire('tsx/cjs');
      const { createKnowledgeApi } = projectRequire('../electron/services/knowledge-api.ts') as typeof import('../../electron/services/knowledge-api');
      const { createHostInvokeDispatcher } = projectRequire('../electron/main/ipc/host-invoke.ts') as typeof import('../../electron/main/ipc/host-invoke');
      const { getOpenClawConfigDir } = projectRequire('../electron/utils/paths.ts') as typeof import('../../electron/utils/paths');
      const { createOwnerReadSnapshot, deriveReadAdmissionContext, digestOwnerReadContent } = projectRequire('../openclaw_runtime/src/runtime-core/knowledge-owner-read.ts') as typeof import('../../openclaw_runtime/src/runtime-core/knowledge-owner-read');
      const fs = require('node:fs') as typeof import('node:fs');
      const { getActiveWorkspaceProfile } = projectRequire('../electron/services/workspaces-api.ts') as typeof import('../../electron/services/workspaces-api');
      const workspace = await getActiveWorkspaceProfile();
      if (!workspace) throw new Error('K08 fixture requires an active workspace');
      fs.mkdirSync(workspace.rootPath, { recursive: true });
      const sourceRoot = path.join(getOpenClawConfigDir(), 'k08-source-fixtures');
      fs.mkdirSync(path.join(sourceRoot, 'manuals'), { recursive: true });
      for (const manual of seed.manuals) fs.writeFileSync(path.join(sourceRoot, manual.id), manual.body, 'utf8');
      const manualMap = new Map(seed.manuals.map((item) => [item.id, item]));
      const gateway = {
        rpc: async (method: string, params: Record<string, unknown> = {}) => {
          if (method === 'sessions.describe') {
            return { session: { key: params.key, sessionId: 'k08-e2e-session', status: 'active' } };
          }
          if (method === 'wiki.get') {
            const lookup = String(params.lookup ?? '');
            const found = manualMap.get(lookup);
            if (found) {
              const content = fs.readFileSync(path.join(sourceRoot, found.id), 'utf8');
              const identity = params.readIdentity as { workspaceId: string; sessionId: string; agentSessionKey: string };
              const context = deriveReadAdmissionContext({ principalId: 'operator', sessionId: identity.sessionId,
                sessionKey: identity.agentSessionKey, workspaceId: identity.workspaceId, ownerNamespaces: ['k08-wiki'],
                policyDigest: digestOwnerReadContent('k08-policy'), egressProviderRefs: [], expiresAt: new Date(Date.now() + 30_000).toISOString() });
              const ownerSnapshot = createOwnerReadSnapshot({ raw: content, startChar: 0, endChar: content.length, title: found.title, context,
                source: { domain: 'wiki', authorityId: 'memory-wiki', namespaceId: 'k08-wiki', subjectId: found.id, revision: '9' },
                policy: { status: 'active', trust: 'confirmed', sensitivity: 'workspace', acl: { read: ['operator'] }, retention: { policy: 'source-coupled' } } });
              return {
                title: found.title,
                pagePath: found.id,
                content,
                ownerSnapshot,
                updatedAt: '2026-11-30T00:00:00.000Z',
                revision: '9',
              };
            }
          }
          return {};
        },
      };
      const api = createKnowledgeApi({ gatewayManager: gateway as never });
      const dispatch = createHostInvokeDispatcher({ knowledge: api }, { requireSender: true });
      const saveTrace: Array<{ payload: unknown; result: unknown }> = [];
      Object.assign(globalThis, {
        __k08Api: api,
        __k08SaveTrace: saveTrace,
        __k08ReadDisk: () => {
          const knowledgeDir = path.join(getOpenClawConfigDir(), 'knowledge');
          const setsDir = path.join(knowledgeDir, 'source-sets');
          return {
            sets: fs.readdirSync(setsDir).filter(name => name.endsWith('.json'))
              .map(name => JSON.parse(fs.readFileSync(path.join(setsDir, name), 'utf8'))),
            receiptIndex: JSON.parse(fs.readFileSync(path.join(knowledgeDir, 'source-set-idempotency.json'), 'utf8')),
            sourceBodies: Object.fromEntries(seed.manuals.map(manual => [manual.id, fs.readFileSync(path.join(sourceRoot, manual.id), 'utf8')])),
          };
        },
      });
      type Request = { id: string; module: string; action: string; payload: unknown };
      const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (event: unknown, request: Request) => Promise<unknown>> })._invokeHandlers;
      const original = handlers.get('host:invoke')!;
      ipcMain.removeHandler('host:invoke');
      ipcMain.handle('host:invoke', async (event, req: Request) => {
        if (req.module === 'knowledge' && (req.action === 'listSourceSets' || req.action === 'saveSourceSet' || req.action === 'get')) {
          const result = await dispatch(req as never, event as Parameters<typeof dispatch>[1]);
          if (req.action === 'saveSourceSet') {
            saveTrace.push({ payload: req.payload, result: result.ok ? result.data : result });
            const saved = result.ok ? result.data as KnowledgeSourceSetResult : null;
            if (saved?.receipt?.status === 'updated' && saved.receipt.revision === '3') {
              throw new Error('K08 save reply lost');
            }
          }
          return result;
        }
        return original(event, req);
      });
    }, { root: process.cwd(), manuals });

    await page.reload();
    await completeSetup(page);
    await page.getByTestId('sidebar-nav-knowledge').click();
    await expect(page.getByTestId('knowledge-page')).toBeVisible();

    // Search and add the three manuals to the Source Set
    await page.getByTestId('knowledge-search-input').fill('manual');
    await page.getByTestId('knowledge-search-submit').click();
    const addButtons = page.getByTestId('knowledge-source-set-add-result');
    await expect(addButtons).toHaveCount(3);
    for (let index = 0; index < 3; index += 1) {
      await addButtons.nth(index).click();
    }

    await page.getByTestId('knowledge-source-tools').click();
    await expect(page.getByTestId('knowledge-source-set-ref')).toHaveCount(3);
    await expect(page.getByTestId('knowledge-source-set-save')).toHaveText(labels.save);
    await expect(page.getByTestId('knowledge-source-set-move-up').first()).toHaveAttribute('aria-label', labels.moveUp);
    await expect(page.getByTestId('knowledge-source-set-remove').first()).toHaveAttribute('aria-label', labels.removeRef);
    await page.getByTestId('knowledge-source-set-title').fill('Three Manuals');
    await page.getByTestId('knowledge-source-set-save').click();
    await expect(page.getByTestId('knowledge-source-set-receipt')).toContainText('v1');
    await expect(page.getByTestId('knowledge-source-set-saved')).toHaveCount(1);

    // Retry identical save with the same idempotencyKey via Main API and confirm replay + mismatch conflict
    const backendChecks = await electronApp.evaluate(async () => {
      const api = (globalThis as unknown as { __k08Api: ReturnType<typeof import('../../electron/services/knowledge-api').createKnowledgeApi> }).__k08Api;
      const trace = (globalThis as unknown as { __k08SaveTrace: Array<{ payload: Record<string, unknown>; result: { sourceSet?: { id: string; revision?: string; sourceRefs: unknown[] }; receipt?: unknown } }> }).__k08SaveTrace;
      const firstCall = trace[0];
      const firstId = firstCall.result.sourceSet!.id;
      const replay = await api.saveSourceSet(firstCall.payload as never);
      const mismatch = await api.saveSourceSet({
        ...(firstCall.payload as Record<string, unknown>),
        sourceRefs: (firstCall.payload.sourceRefs as unknown[]).slice(0, 2),
      } as never);
      // Simulate concurrent writer advancing the set from v1 to v2 with a fourth manual
      const concurrent = await api.saveSourceSet({
        id: firstId,
        title: 'Three Manuals',
        sourceRefs: [
          ...(firstCall.payload.sourceRefs as Array<Record<string, unknown>>),
          { id: 'manuals/security.md', path: 'manuals/security.md', kind: 'wiki', label: 'Security Manual' },
        ],
        expectedRevision: '1',
        idempotencyKey: 'k08-concurrent-writer-v2',
      } as never);
      return { first: firstCall.result, replay, mismatch, concurrent };
    });
    await writeFile(testInfo.outputPath('k08-backend-checks.json'), JSON.stringify(backendChecks, null, 2));
    expect(backendChecks.replay.success).toBe(true);
    expect(backendChecks.replay.receipt?.status).toBe('replayed');
    expect(backendChecks.replay.sourceSet?.id).toBe(backendChecks.first.sourceSet?.id);
    expect(backendChecks.mismatch.success).toBe(false);
    expect(backendChecks.mismatch.conflict?.kind).toBe('idempotency_mismatch');
    expect(backendChecks.concurrent.success).toBe(true);
    expect(backendChecks.concurrent.sourceSet?.revision).toBe('2');

    // In UI (still on v1), reorder second manual up and remove Rollback Manual -> preview -> conflict -> resubmit onto v2
    await page.getByTestId('knowledge-source-set-move-up').nth(1).click();
    await page.getByTestId('knowledge-source-set-remove').nth(2).click();
    await expect(page.getByTestId('knowledge-source-set-preview')).toBeVisible();
    await expect(page.getByTestId('knowledge-source-set-preview')).toContainText(labels.previewReordered);
    await page.getByTestId('knowledge-source-set-save').click();
    await expect(page.getByTestId('knowledge-source-set-conflict')).toBeVisible();
    await expect(page.getByTestId('knowledge-source-set-conflict')).toContainText(
      labels.conflictRevisionTitle.replace('{{expected}}', '1').replace('{{current}}', '2'));
    await expect(page.getByTestId('knowledge-source-set-conflict-diff')).toContainText('Security Manual');
    await expect(page.getByTestId('knowledge-source-set-conflict-diff')).toContainText('manuals/install.md → manuals/upgrade.md → manuals/rollback.md → manuals/security.md');
    await expect(page.getByTestId('knowledge-source-set-conflict-diff')).toContainText('manuals/upgrade.md → manuals/install.md');

    const conflictShot = testInfo.outputPath('k08-source-set-conflict.png');
    await page.screenshot({ path: conflictShot });
    await testInfo.attach('k08-source-set-conflict', { path: conflictShot, contentType: 'image/png' });

    await page.getByTestId('knowledge-source-set-conflict-resubmit').click();
    await expect(page.getByTestId('knowledge-error')).toContainText('K08 save reply lost');
    await page.getByTestId('knowledge-source-set-conflict-resubmit').click();
    await expect(page.getByTestId('knowledge-source-set-conflict')).toHaveCount(0);
    await expect(page.getByTestId('knowledge-source-set-receipt')).toContainText(labels.receiptReplayed.replace('{{revision}}', '3'));

    const resolvedShot = testInfo.outputPath('k08-source-set-resolved.png');
    await page.screenshot({ path: resolvedShot });
    await testInfo.attach('k08-source-set-resolved', { path: resolvedShot, contentType: 'image/png' });

    // Verify final persisted set and that removed Rollback Manual remains readable with identical digest
    const postState = await electronApp.evaluate(async () => {
      const api = (globalThis as unknown as { __k08Api: ReturnType<typeof import('../../electron/services/knowledge-api').createKnowledgeApi> }).__k08Api;
      const listed = await api.listSourceSets();
      const rollbackRead = await api.get({ lookup: 'manuals/rollback.md' });
      const trace = (globalThis as unknown as { __k08SaveTrace: Array<{ payload: unknown; result: unknown }> }).__k08SaveTrace;
      const disk = (globalThis as unknown as { __k08ReadDisk: () => {
        sets: typeof listed.sourceSets; receiptIndex: { entries: Record<string, unknown> }; sourceBodies: Record<string, string>;
      } }).__k08ReadDisk();
      return { sourceSets: listed.sourceSets, rollbackRead, trace, disk };
    });
    expect(postState.trace).toMatchObject([
      { result: { receipt: { status: 'created' } } },
      { result: { conflict: { kind: 'revision_conflict' } } },
      { result: { receipt: { status: 'updated', revision: '3' } } },
      { result: { receipt: { status: 'replayed', revision: '3' } } },
    ]);
    expect(postState.trace[3].payload).toEqual(postState.trace[2].payload);
    expect(postState.sourceSets).toHaveLength(1);
    expect(postState.sourceSets[0].revision).toBe('3');
    expect(postState.sourceSets[0].sourceRefs.map((ref) => ref.id)).toEqual(['manuals/upgrade.md', 'manuals/install.md']);
    expect(postState.rollbackRead.success).toBe(true);
    const rollbackDigestAfter = createHash('sha256').update(String(postState.rollbackRead.content ?? '')).digest('hex');
    expect(rollbackDigestAfter).toBe(rollbackDigestBefore);
    expect(postState.disk.sets).toHaveLength(1);
    expect(postState.disk.sets[0]).toMatchObject(postState.sourceSets[0]);
    expect(postState.sourceSets[0].lastOperation).toBeUndefined();
    expect(postState.sourceSets[0].lastIdempotencyKey).toBeUndefined();
    expect(postState.disk.sets[0].lastOperation?.revision).toBe('3');
    expect(Object.keys(postState.disk.receiptIndex.entries)).toHaveLength(3);
    expect(postState.disk.sourceBodies).toEqual(Object.fromEntries(manuals.map(manual => [manual.id, manual.body])));

    const evidenceDir = process.env.KNOWLEDGE_SOURCE_SET_CATALOG_EVIDENCE_DIR;
    if (evidenceDir) {
      await mkdir(evidenceDir, { recursive: true });
      await writeFile(`${evidenceDir}/k08-e2e-receipts-${language}.json`, `${JSON.stringify({
        schema: 'clawx.tf0992.e2e-receipts/v1',
        driven_by: 'agent',
        actor: 'playwright-k08-catalog',
        language,
        owner: 'production Knowledge API with file-backed source fixture',
        disk: postState.disk,
        first: backendChecks.first,
        replay: backendChecks.replay,
        mismatch: backendChecks.mismatch,
        concurrentWinner: backendChecks.concurrent,
        uiTrace: postState.trace,
        finalSourceSets: postState.sourceSets,
        removedUnderlyingSource: {
          id: 'manuals/rollback.md',
          readableAfterRemoval: postState.rollbackRead.success,
          digestBefore: `sha256:${rollbackDigestBefore}`,
          digestAfter: `sha256:${rollbackDigestAfter}`,
          digestPreserved: rollbackDigestBefore === rollbackDigestAfter,
        },
      }, null, 2)}\n`, 'utf8');
    }
  });
  }


});
