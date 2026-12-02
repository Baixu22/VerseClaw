import { writeFile } from 'node:fs/promises';
import { HOST_EVENT_CHANNELS } from '../../shared/host-events/contract';
import { closeElectronApp, expect, getStableWindow, installIpcMocks, pinWindowContentSize, test } from './fixtures/electron';

const PARENT = 'agent:main:s1s4-parent';
const CHILD_FORK = 'agent:main:s1s4-fork';
const CHILD_HANDOFF_GRANDCHILD = 'agent:main:s1s4-handoff-c';
const CHILD_SPAWN = 'agent:main:s1s4-spawn';
const REVIEWER = 'agent:reviewer:main';

const workspace = {
  id: 's1s4-ws',
  name: 'Release 4.2',
  rootPath: 'D:/fixture/s1s4-ws',
  agentId: 'main',
  selectedAgentId: 'main',
  activeSessionKey: PARENT,
  permissionMode: 'readOnly',
  createdAt: 1,
  updatedAt: 1,
  lastOpenedAt: 1,
  state: {},
  sessionStates: {
    [PARENT]: {},
    [CHILD_FORK]: {},
    [CHILD_HANDOFF_GRANDCHILD]: {},
    [CHILD_SPAWN]: {},
  },
  sessionFolders: [],
  sessionFolderAssignments: {},
};

const receiptPayload = {
  receipt: {
    schemaVersion: 'SessionCollaborationReceipt/v1',
    phase: 'replied',
    message: {
      id: 'collab-msg-42',
      purpose: 'status',
      message: 'Release checks running: copy edit done, tests still running.',
      target: {
        workspaceId: workspace.id,
        projectId: workspace.id,
        sessionKey: REVIEWER,
        sessionGeneration: 'gen-reviewer-1',
      },
    },
    reply: {
      text: 'Confirmed, holding merge until test suite finishes.',
      sha256: 'a'.repeat(64),
      truncated: false,
    },
  },
};

const historyMessages = [
  {
    id: 'u-1',
    role: 'user',
    content: 'Coordinate release checks and notify reviewer.',
    timestamp: 1700000001000,
  },
  {
    id: 'a-1',
    role: 'assistant',
    content: [
      {
        type: 'tool_use',
        id: 'send-with-receipt',
        name: 'sessions_send',
        input: {
          collaboration: true,
          target: {
            workspaceId: workspace.id,
            projectId: workspace.id,
            sessionKey: REVIEWER,
            sessionGeneration: 'gen-reviewer-1',
          },
          purpose: 'status',
          message: 'Release checks running: copy edit done, tests still running.',
        },
      },
    ],
    timestamp: 1700000002000,
  },
  {
    id: 'tr-1',
    role: 'toolResult',
    toolCallId: 'send-with-receipt',
    content: JSON.stringify(receiptPayload),
    timestamp: 1700000003000,
  },
  {
    id: 'a-2',
    role: 'assistant',
    content: 'Status synced with reviewer.',
    timestamp: 1700000004000,
  },
  {
    id: 'in-1',
    role: 'user',
    content: 'Please confirm the migration guide states Node 20 minimum before merging.',
    timestamp: 1700000005000,
    provenance: {
      kind: 'inter_session',
      sourceTool: 'sessions_send',
      sourceSessionKey: REVIEWER,
      originSessionId: 'gen-reviewer-3',
      collaboration: {
        id: 'collab-req-99',
        purpose: 'request',
        replyTo: 'collab-msg-42',
      },
    },
    display: {
      kind: 'inter_session',
      sourceTool: 'sessions_send',
      sourceSessionKey: REVIEWER,
      originSessionId: 'gen-reviewer-3',
      sourceLabel: '@reviewer',
      purpose: 'request',
      collaborationId: 'collab-req-99',
      replyTo: 'collab-msg-42',
    },
  },
  {
    id: 'a-3',
    role: 'assistant',
    content: 'Confirmed: section 3 specifies Node >= 20.11.',
    timestamp: 1700000006000,
  },
  {
    id: 'a-4',
    role: 'assistant',
    content: [
      {
        type: 'tool_use',
        id: 'send-no-receipt',
        name: 'sessions_send',
        input: { to: REVIEWER, message: 'Legacy ping without receipt' },
      },
    ],
    timestamp: 1700000007000,
  },
  {
    id: 'tr-2',
    role: 'toolResult',
    toolCallId: 'send-no-receipt',
    content: JSON.stringify({ status: 'accepted' }),
    timestamp: 1700000008000,
  },
  {
    id: 'a-5',
    role: 'assistant',
    content: 'Follow-up ping sent.',
    timestamp: 1700000009000,
  },
];

for (const theme of ['light', 'dark'] as const) {
  test(`S1 sidebar family presentation and S4 cross-session messages (${theme})`, async ({ launchElectronApp }, testInfo) => {
    const app = await launchElectronApp({ skipSetup: true, visualMode: true, theme });
    const evidence: Record<string, unknown> = {
      driven_by: 'agent',
      actor: 'playwright-session-derivation-s1-s4',
      theme,
      status: 'running',
    };
    try {
      await installIpcMocks(app, {
        gatewayStatus: { state: 'running', gatewayReady: true, port: 18789 },
        gatewayRpcByMethod: {
          'sessions.list': {
            success: true,
            result: {
              sessions: [
                { key: PARENT, displayName: 'Release checklist', updatedAt: 10 },
                { key: CHILD_FORK, displayName: 'Branch experiment', parentSessionKey: PARENT, forkedFromParent: true, updatedAt: 9 },
                { key: CHILD_HANDOFF_GRANDCHILD, displayName: 'Grandchild handoff', parentSessionKey: CHILD_FORK, status: 'failed', updatedAt: 8 },
                { key: CHILD_SPAWN, displayName: 'Test audit worker', parentSessionKey: PARENT, spawnedBy: PARENT, spawnRole: 'coder', updatedAt: 7 },
                { key: REVIEWER, displayName: 'Release reviewer', updatedAt: 6 },
              ],
            },
          },
          'chat.history': { success: true, result: { messages: historyMessages } },
          '*': { success: true, result: {} },
        },
        hostApi: {
          '["agents","list",null]': { success: true, agents: [{ id: 'main', name: 'Main', mainSessionKey: PARENT }], defaultAgentId: 'main' },
          '["workspaces","list",null]': { profiles: [workspace], activeWorkspaceId: workspace.id, activeWorkspace: workspace },
          '["workspaces","getActive",null]': { activeWorkspaceId: workspace.id, activeWorkspace: workspace },
          '["workspaces","saveState",null]': { success: true },
          '["git","status",null]': { success: true, status: { isRepository: false } },
        },
      });
      const page = await getStableWindow(app);
      await pinWindowContentSize(app, { width: 1280, height: 800 });
      await page.reload({ waitUntil: 'domcontentloaded' });

      const parentRow = page.getByTestId(`sidebar-session-${PARENT}`);
      const toggle = page.getByTestId(`session-family-toggle-${PARENT}`);
      await expect(parentRow).toBeVisible({ timeout: 20_000 });
      await expect(toggle).toBeVisible();
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');

      // Publish loaded child runtime states (running + waiting, plus failed grandchild) so the collapsed 5px dot shows waiting > error > running.
      const ts = Date.now();
      await app.evaluate(({ BrowserWindow }, { channel, events }) => {
        for (const win of BrowserWindow.getAllWindows()) {
          for (const event of events) win.webContents.send(channel, event);
        }
      }, {
        channel: HOST_EVENT_CHANNELS.chat.runtimeEvent,
        events: [
          { type: 'run.started', runId: 'run-spawn', sessionKey: CHILD_SPAWN, seq: 1, ts, startedAt: ts },
          { type: 'run.started', runId: 'run-fork', sessionKey: CHILD_FORK, seq: 1, ts, startedAt: ts },
          { type: 'approval.updated', runId: 'run-fork', sessionKey: CHILD_FORK, seq: 2, ts, itemId: 'app-1', status: 'pending' },
        ],
      });

      const dot = page.getByTestId(`session-family-status-${PARENT}`);
      await expect(dot).toBeVisible({ timeout: 10_000 });
      await expect(dot).toHaveAttribute('data-state', 'waiting');
      const collapsedLabel = await toggle.getAttribute('aria-label');
      expect(collapsedLabel).toContain('3');
      expect(collapsedLabel).toMatch(/waiting|等待/i);
      expect(collapsedLabel).toMatch(/failed|失败/i);
      expect(collapsedLabel).toMatch(/running|运行/i);

      // Keyboard disclosure: ArrowRight expands, hides collapsed dot, reveals distinct Fork/Handoff/Spawn icons without tree lines.
      await toggle.focus();
      await page.keyboard.press('ArrowRight');
      await expect(toggle).toHaveAttribute('aria-expanded', 'true');
      await expect(dot).toHaveCount(0);

      const forkRow = page.getByTestId(`sidebar-session-${CHILD_FORK}`).locator('xpath=ancestor::div[contains(@class,"ws-family-row")][1]');
      const handoffRow = page.getByTestId(`sidebar-session-${CHILD_HANDOFF_GRANDCHILD}`).locator('xpath=ancestor::div[contains(@class,"ws-family-row")][1]');
      const spawnRow = page.getByTestId(`sidebar-session-${CHILD_SPAWN}`).locator('xpath=ancestor::div[contains(@class,"ws-family-row")][1]');
      await expect(forkRow.locator('.ws-family-kind svg')).toHaveClass(/lucide-git-fork/);
      await expect(handoffRow.locator('.ws-family-kind svg')).toHaveClass(/lucide-corner-down-right/);
      await expect(spawnRow.locator('.ws-family-kind svg')).toHaveClass(/lucide-bot/);
      expect(await handoffRow.getAttribute('data-parent-session')).toBe(CHILD_FORK);

      // Verify alignment: no tree line ::before, child relation icon sits on parent title's left edge, child title indents past icon.
      const geometry = await page.evaluate(({ parentKey, forkKey }) => {
        const children = document.querySelector('.session-family__children');
        const beforeContent = children ? getComputedStyle(children, '::before').content : null;
        const parentTitle = document.querySelector(`[data-testid="sidebar-session-${parentKey}"] .task-title`)?.getBoundingClientRect();
        const childBtn = document.querySelector(`[data-testid="sidebar-session-${forkKey}"]`);
        const childWrap = childBtn?.closest('.ws-family-row');
        const childIcon = childWrap?.querySelector('.ws-family-kind svg')?.getBoundingClientRect();
        const childTitle = childBtn?.querySelector('.task-title')?.getBoundingClientRect();
        return {
          beforeContent,
          parentTitleX: parentTitle?.x ?? -1,
          childIconX: childIcon?.x ?? -1,
          childIconW: childIcon?.width ?? -1,
          childTitleX: childTitle?.x ?? -1,
        };
      }, { parentKey: PARENT, forkKey: CHILD_FORK });
      expect(geometry.beforeContent).toBe('none');
      expect(Math.abs(geometry.childIconX - geometry.parentTitleX)).toBeLessThanOrEqual(2);
      expect(geometry.childTitleX).toBeGreaterThan(geometry.childIconX + geometry.childIconW);

      // Hover grandchild C (A->B->C) to verify direct parent B appears in hover card.
      await page.getByTestId(`sidebar-session-${CHILD_HANDOFF_GRANDCHILD}`).hover();
      const lineageTooltip = page.getByTestId(`sidebar-session-tooltip-lineage-${CHILD_HANDOFF_GRANDCHILD}`).first();
      await expect(lineageTooltip).toBeVisible({ timeout: 5_000 });
      await expect(lineageTooltip).toContainText('@Branch experiment');
      await page.mouse.move(8, 8);

      // Measure WCAG contrast ratio on small secondary text (.session-family__count and inter-session header).
      const contrast = await page.evaluate(() => {
        const parseRgb = (value: string): [number, number, number] => {
          const match = value.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
          if (!match) return [128, 128, 128];
          return [Number(match[1]), Number(match[2]), Number(match[3])];
        };
        const lum = ([r, g, b]: [number, number, number]) => {
          const c = [r, g, b].map((v) => {
            const s = v / 255;
            return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
        };
        const ratio = (a: [number, number, number], b: [number, number, number]) => {
          const l1 = lum(a);
          const l2 = lum(b);
          return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
        };
        const resolveBg = (el: Element | null): [number, number, number] => {
          let cur: Element | null = el;
          while (cur) {
            const bg = getComputedStyle(cur).backgroundColor;
            if (bg && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent') return parseRgb(bg);
            cur = cur.parentElement;
          }
          return [255, 255, 255];
        };
        const countEl = document.querySelector('.session-family__count');
        const letterHead = document.querySelector('[data-testid="chat-inter-session-message"] header');
        return {
          countRatio: countEl ? ratio(parseRgb(getComputedStyle(countEl).color), resolveBg(countEl)) : 0,
          letterHeadRatio: letterHead ? ratio(parseRgb(getComputedStyle(letterHead).color), resolveBg(letterHead)) : 0,
        };
      });
      expect(contrast.countRatio).toBeGreaterThanOrEqual(4.5);
      expect(contrast.letterHeadRatio).toBeGreaterThanOrEqual(4.5);

      // Verify S4 incoming inter-session message block is distinct from user bubbles & assistant replies.
      const incomingBlock = page.getByTestId('chat-inter-session-message');
      await expect(incomingBlock).toBeVisible({ timeout: 15_000 });
      await expect(incomingBlock).toHaveAttribute('data-purpose', 'request');
      await expect(page.getByTestId('chat-inter-session-source')).toContainText('@Release reviewer');
      await expect(page.getByTestId('chat-inter-session-body')).toContainText('Node 20 minimum');
      await expect(incomingBlock.locator('[data-testid="chat-user-message-edit"]')).toHaveCount(0);

      // Focus the details trigger via keyboard and verify trust notice & source metadata card opens, stacks vertically, and Escape closes it.
      const detailsTrigger = page.getByTestId('chat-inter-session-details-trigger');
      await detailsTrigger.focus();
      const detailsCard = page.getByTestId('chat-inter-session-details-card').first();
      await expect(detailsCard).toBeVisible({ timeout: 5_000 });
      await expect(detailsCard).toContainText('collab-req-99');
      await expect(detailsCard).toContainText(REVIEWER);
      const trustNote = detailsCard.getByTestId('chat-inter-session-trust-note').first();
      await expect(trustNote).toBeVisible();
      const detailsLayout = await detailsCard.evaluate((card) => {
        const title = card.querySelector('p')?.getBoundingClientRect();
        const dl = card.querySelector('dl')?.getBoundingClientRect();
        const trust = card.querySelector('[data-testid="chat-inter-session-trust-note"]')?.getBoundingClientRect();
        return {
          flexDirection: getComputedStyle(card).flexDirection,
          titleBottom: title?.bottom ?? 0,
          dlTop: dl?.top ?? 0,
          dlBottom: dl?.bottom ?? 0,
          trustTop: trust?.top ?? 0,
        };
      });
      expect(detailsLayout.flexDirection).toBe('column');
      expect(detailsLayout.dlTop).toBeGreaterThanOrEqual(detailsLayout.titleBottom);
      expect(detailsLayout.trustTop).toBeGreaterThanOrEqual(detailsLayout.dlBottom);
      await page.keyboard.press('Escape');

      // Verify S4 outgoing sessions_send with receipt renders delivery event; call without receipt stays generic tool row.
      const receiptGroup = page.locator('[data-testid="chat-tool-activity-group"][data-sessions-send-phase="replied"]');
      await expect(receiptGroup).toHaveCount(1);
      await expect(receiptGroup.getByTestId('chat-tool-activity-send-status')).toBeVisible();
      await receiptGroup.getByTestId('chat-tool-activity-toggle').click();
      const sendEvent = page.getByTestId('chat-sessions-send-event');
      await expect(sendEvent).toBeVisible();
      await expect(sendEvent).toHaveAttribute('data-delivery-phase', 'replied');
      await sendEvent.getByTestId('chat-sessions-send-event-toggle').click();
      await expect(page.getByTestId('chat-sessions-send-event-body')).toContainText('Release checks running');
      await expect(page.getByTestId('chat-sessions-send-event-reply')).toContainText('Confirmed, holding merge');

      const genericGroups = page.locator('[data-testid="chat-tool-activity-group"]:not([data-sessions-send-phase])');
      await expect(genericGroups).toHaveCount(1);
      await genericGroups.first().getByTestId('chat-tool-activity-toggle').click();
      await expect(genericGroups.first().getByTestId('chat-tool-activity-step')).toBeVisible();
      await expect(genericGroups.first().getByTestId('chat-sessions-send-event')).toHaveCount(0);

      await page.screenshot({ path: testInfo.outputPath(`s1-s4-${theme}-1280.png`) });
      await pinWindowContentSize(app, { width: 960, height: 800 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(`s1-s4-${theme}-960.png`) });

      evidence.geometry = geometry;
      evidence.contrast = contrast;
      evidence.detailsLayout = detailsLayout;
      evidence.status = 'passed';
    } catch (error) {
      evidence.status = 'failed';
      evidence.error = String(error);
      throw error;
    } finally {
      await writeFile(testInfo.outputPath(`s1-s4-${theme}.json`), JSON.stringify(evidence, null, 2));
      await closeElectronApp(app);
    }
  });
}
