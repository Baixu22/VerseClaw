import { expect, installIpcMocks, test } from './fixtures/electron';
import type { ElectronApplication } from '@playwright/test';
import { completeSetup } from './fixtures/electron';

function typed(module: string, action: string): string {
  return JSON.stringify([module, action, null]);
}

async function recordHealthAuditCalls(app: ElectronApplication): Promise<void> {
  await app.evaluate(() => {
    const { ipcMain } = process.mainModule!.require('electron') as typeof import('electron');
    const handlers = (ipcMain as unknown as {
      _invokeHandlers?: Map<string, (event: unknown, request: Record<string, unknown>) => Promise<unknown>>;
    })._invokeHandlers;
    const previous = handlers?.get('host:invoke');
    if (!previous) return;
    (globalThis as unknown as { __knowledgeHealthCalls?: Array<{ action: string; payload?: unknown }> }).__knowledgeHealthCalls = [];
    ipcMain.removeHandler('host:invoke');
    ipcMain.handle('host:invoke', async (event, request: Record<string, unknown>) => {
      if (request.module === 'knowledge') {
        (globalThis as unknown as { __knowledgeHealthCalls?: Array<{ action: string; payload?: unknown }> })
          .__knowledgeHealthCalls?.push({ action: String(request.action), payload: request.payload });
        if (request.action === 'governanceAudit' || request.action === 'getGovernanceAuditReport') {
          const report = {
            success: true,
            reportId: 'health-e2e-report',
            reportVersion: 'knowledge-health-audit.v1',
            sourceMode: request.action === 'governanceAudit' ? 'fresh' as const : 'cached' as const,
            reportAvailable: true,
            reportPersisted: true,
            status: 'partial' as const,
            runAt: '2026-11-30T04:00:00.000Z',
            issues: [{
              id: 'health-e2e-duplicate',
              category: 'duplicate',
              kind: 'exact_duplicate',
              severity: 'warning',
              title: 'Release note · Archive note',
              description: 'The normalized content digest matches.',
              affectedPageIds: ['notes/release.md', 'notes/archive.md'],
              affectedPagePaths: ['notes/release.md', 'notes/archive.md'],
              criterion: 'sha256-normalized-content',
              groupDigest: 'digest-e2e',
              autoMergeAllowed: false,
              requiresVerification: true,
              detectedAt: '2026-11-30T04:00:00.000Z',
              evidence: [
                { targetKind: 'wiki-page', targetId: 'notes/release.md', title: 'Release note', path: 'notes/release.md', version: '3', contentDigest: 'digest-e2e', applicability: ['release builds'] },
                { targetKind: 'wiki-page', targetId: 'notes/archive.md', title: 'Archive note', path: 'notes/archive.md', version: '1', contentDigest: 'digest-e2e', applicability: ['release builds'] },
              ],
              handoff: { recommendedFlow: 'proposal', targetKind: 'wiki-page', targetId: 'notes/release.md', targetTitle: 'Release note', operation: 'merge', reason: 'exact_duplicate' },
            }],
            summaries: { contradictions: 0, stale: 0, dangling: 0, duplicates: 1, provenanceGaps: 0 },
            checks: [
              { check: 'duplicates', status: 'completed', issueCount: 1, checkedAt: '2026-11-30T04:00:00.000Z' },
              { check: 'compile', status: 'failed', issueCount: null, error: 'Compile preview unavailable', checkedAt: '2026-11-30T04:00:00.000Z' },
            ],
            incompleteChecks: ['compile'],
            coverage: {
              scopeKind: 'project', workspaceId: 'default', inspectedDocuments: 2,
              inspectedDrafts: 0, inspectedInboxItems: 0, skippedItems: 0, limited: false,
              criteriaVersion: 'knowledge-health-audit-criteria.v1',
              criteria: {
                exactDuplicateDigest: 'sha256-normalized-content', conditionAwareNoAutoMerge: true,
                nearDuplicateMethod: 'normalized-token-cjk-bigram-trigram-jaccard', nearDuplicateThreshold: 0.45,
                staleDaysThreshold: 90, indexHealthRetrievalOnly: true,
              },
            },
            indexHealth: { scope: 'retrieval-only', status: 'ready', summary: 'Retrieval ready', note: 'Retrieval only.' },
          };
          return {
            id: request.id as string | undefined,
            ok: true,
            data: request.action === 'governanceAudit' ? report : { success: true, available: true, report },
          };
        }
      }
      return previous(event, request);
    });
  });
}

test('loads a saved audit without rerunning checks and opens the explicit proposal handoff', async ({ electronApp, page }) => {
  await installIpcMocks(electronApp, {
    gatewayStatus: { state: 'running', port: 18789, pid: 12345, gatewayReady: true },
    gatewayRpc: { [JSON.stringify(['sessions.list', {}])]: { success: true, result: { sessions: [] } } },
    hostApi: {
      [typed('knowledge', 'status')]: { success: true, status: { vaultExists: true, warnings: [] } },
      [typed('knowledge', 'listInboxItems')]: { success: true, items: [] },
      [typed('knowledge', 'listDrafts')]: { success: true, drafts: [] },
      [typed('knowledge', 'listProposals')]: { success: true, proposals: [] },
      [typed('knowledge', 'listReviewBundles')]: { success: true, bundles: [] },
      [typed('knowledge', 'listSourceSets')]: { success: true, sourceSets: [] },
      [typed('knowledge', 'listGovernanceReceipts')]: { success: true, receipts: [] },
      [typed('knowledge', 'listDelegations')]: { success: true, delegations: [] },
      [typed('knowledge', 'delegationToolEffects')]: { success: true, toolEffects: [] },
    },
  });
  await recordHealthAuditCalls(electronApp);
  await completeSetup(page);
  await page.getByTestId('sidebar-nav-knowledge').click();
  await page.getByTestId('knowledge-more-actions').click();
  await page.getByRole('menuitem', { name: /Audit Center/ }).click();
  await expect(page.getByTestId('knowledge-governance')).toBeVisible();

  await page.getByTestId('knowledge-governance-load-latest').click();
  await expect(page.getByTestId('knowledge-health-audit-status')).toContainText('Partial');
  await expect(page.getByTestId('knowledge-health-audit-criteria')).toContainText('SHA-256');
  await expect(page.getByTestId('knowledge-health-check-compile')).toContainText('Compile preview unavailable');
  const reads = await electronApp.evaluate(() => (
    (globalThis as unknown as { __knowledgeHealthCalls?: Array<{ action: string }> }).__knowledgeHealthCalls ?? []
  ));
  expect(reads.map((call) => call.action).filter((action) => action === 'governanceAudit' || action === 'getGovernanceAuditReport'))
    .toEqual(['getGovernanceAuditReport']);

  await page.getByTestId('knowledge-governance-run').click();
  await expect(page.getByTestId('knowledge-health-audit-status')).toContainText('Partial');
  const afterRun = await electronApp.evaluate(() => (
    (globalThis as unknown as { __knowledgeHealthCalls?: Array<{ action: string }> }).__knowledgeHealthCalls ?? []
  ));
  expect(afterRun.map((call) => call.action)
    .filter((action) => action === 'governanceAudit' || action === 'getGovernanceAuditReport'))
    .toEqual(['getGovernanceAuditReport', 'governanceAudit']);

  await page.getByTestId('governance-handoff-health-e2e-duplicate').click();
  await expect(page.getByTestId('knowledge-lifecycle-target')).toHaveValue('notes/release.md');
  await expect(page.getByTestId('knowledge-lifecycle-merge-source')).toHaveValue('notes/archive.md');
  const calls = await electronApp.evaluate(() => (
    (globalThis as unknown as { __knowledgeHealthCalls?: Array<{ action: string }> }).__knowledgeHealthCalls ?? []
  ));
  expect(calls.some((call) => call.action === 'createDraft' || call.action === 'proposeChange')).toBe(false);
});
