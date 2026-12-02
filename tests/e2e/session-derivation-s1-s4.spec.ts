import { writeFile } from 'node:fs/promises';
import { HOST_EVENT_CHANNELS } from '../../shared/host-events/contract';
import { closeElectronApp, expect, getAgentDevHostCalls, getStableWindow, installIpcMocks, pinWindowContentSize, test } from './fixtures/electron';

const PARENT = 'agent:main:s1s4-parent';
const CHILD_FORK = 'agent:main:s1s4-fork';
const CHILD_HANDOFF_GRANDCHILD = 'agent:main:s1s4-handoff-c';
const CHILD_SPAWN = 'agent:main:s1s4-spawn';
const REVIEWER = 'agent:reviewer:main';

const PREPARED_HANDOFF_DRAFT = '# Handoff context\nResume release 4.2 migration verification.';
const PROPOSED_OPENING_PROMPT = 'Check every code sample in docs/migration.md for Node >= 20.11 compatibility and summarize findings.';

function stableStringify(value: unknown): string {
  if (value == null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, entryValue]) => `${JSON.stringify(key)}:${stableStringify(entryValue)}`);
  return `{${entries.join(',')}}`;
}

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

const existingChildCardBlock = [
  'Status synced with reviewer. Branch experiment handles the release checklist verification branch:',
  '',
  '```tool-ui',
  JSON.stringify({
    type: 'child-session',
    id: 'existing-branch-experiment',
    sessionKey: CHILD_FORK,
    title: 'Branch experiment',
    description: 'Tracks the release checklist verification branch and pending approval items.',
  }),
  '```',
].join('\n');

const proposedChildSessionBlock = [
  'Confirmed: section 3 specifies Node >= 20.11. If you want to audit the remaining migration examples in isolation without crowding this thread, you can start a dedicated child session:',
  '',
  '```tool-ui',
  JSON.stringify({
    type: 'child-session',
    id: 'propose-migration-audit',
    mode: 'handoff',
    title: 'Verify remaining Node 20 migration examples',
    description: 'Isolate documentation snippet verification in a fresh child session while keeping the main release thread focused.',
    prompt: PROPOSED_OPENING_PROMPT,
    confirmLabel: 'Start child session',
  }),
  '```',
].join('\n');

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
    content: existingChildCardBlock,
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
    id: 'a-spawn',
    role: 'assistant',
    content: [
      {
        type: 'tool_use',
        id: 'spawn-worker-1',
        name: 'sessions_spawn',
        input: { role: 'coder', label: 'Test audit worker', task: 'Verify release checklist tests' },
      },
    ],
    timestamp: 1700000005500,
  },
  {
    id: 'tr-spawn',
    role: 'toolResult',
    toolCallId: 'spawn-worker-1',
    content: JSON.stringify({ childSessionKey: CHILD_SPAWN, label: 'Test audit worker', role: 'coder', status: 'accepted', runState: 'queued' }),
    timestamp: 1700000005800,
  },
  {
    id: 'a-3',
    role: 'assistant',
    content: proposedChildSessionBlock,
    timestamp: 1700000006000,
  },
  {
    id: 'u-2',
    role: 'user',
    content: 'Send a quick legacy status ping.',
    timestamp: 1700000006500,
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
                { key: PARENT, sessionId: 'gen-parent-1', displayName: 'Release checklist', updatedAt: 10 },
                { key: CHILD_FORK, sessionId: 'gen-fork-1', displayName: 'Branch experiment', parentSessionKey: PARENT, forkedFromParent: true, updatedAt: 9 },
                { key: CHILD_HANDOFF_GRANDCHILD, sessionId: 'gen-handoff-c-1', displayName: 'Grandchild handoff', parentSessionKey: CHILD_FORK, status: 'failed', updatedAt: 8 },
                { key: CHILD_SPAWN, sessionId: 'gen-spawn-1', displayName: 'Test audit worker', parentSessionKey: PARENT, spawnedBy: PARENT, spawnRole: 'coder', updatedAt: 7 },
                { key: REVIEWER, sessionId: 'gen-reviewer-1', displayName: 'Release reviewer', updatedAt: 6 },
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
          [stableStringify(['sessions', 'prepareHandoff', {
            sessionKey: PARENT,
            agentId: 'main',
            workspaceId: workspace.id,
          }])]: {
            success: true,
            checkpoint: {
              trigger: 'session_rotation',
              sessionKey: PARENT,
              agentId: 'main',
              workspaceId: workspace.id,
              objective: 'Verify remaining Node 20 migration examples',
              filesTouched: [],
              testsRun: [],
              evidenceRefs: [{ type: 'session', ref: PARENT, label: 'Release checklist' }],
            },
            draft: PREPARED_HANDOFF_DRAFT,
            sources: [
              { id: 'transcript', label: 'Recent transcript', available: true, summary: 'Release 4.2 discussion' },
            ],
            warnings: [],
          },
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

      // Verify no permanent outer child-session strip clutters the top of the conversation canvas.
      await expect(page.getByTestId('chat-child-sessions-strip')).toHaveCount(0);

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
      await page.keyboard.press('Escape');
      await expect(lineageTooltip).toBeHidden({ timeout: 5_000 });

      // Measure WCAG contrast ratio on small secondary text (.session-family__count and inter-session header).
      const contrast = await page.evaluate(() => {
        const parseColor = (value: string): [number, number, number, number] | null => {
          const rgb = value.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/);
          if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), rgb[4] == null ? 1 : Number(rgb[4])];
          const srgb = value.match(/color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\s*\)/);
          if (srgb) return [Number(srgb[1]) * 255, Number(srgb[2]) * 255, Number(srgb[3]) * 255, srgb[4] == null ? 1 : Number(srgb[4])];
          return null;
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
          const layers: [number, number, number, number][] = [];
          let cur: Element | null = el;
          while (cur) {
            const parsed = parseColor(getComputedStyle(cur).backgroundColor);
            if (parsed && parsed[3] > 0) {
              layers.push(parsed);
              if (parsed[3] >= 0.999) break;
            }
            cur = cur.parentElement;
          }
          let out: [number, number, number] = [255, 255, 255];
          for (let i = layers.length - 1; i >= 0; i -= 1) {
            const [r, g, b, a] = layers[i];
            out = [r * a + out[0] * (1 - a), g * a + out[1] * (1 - a), b * a + out[2] * (1 - a)];
          }
          return out;
        };
        const resolveFg = (el: Element): [number, number, number] => {
          const fg = parseColor(getComputedStyle(el).color);
          if (!fg) return [128, 128, 128];
          if (fg[3] >= 0.999) return [fg[0], fg[1], fg[2]];
          const bg = resolveBg(el);
          return [
            fg[0] * fg[3] + bg[0] * (1 - fg[3]),
            fg[1] * fg[3] + bg[1] * (1 - fg[3]),
            fg[2] * fg[3] + bg[2] * (1 - fg[3]),
          ];
        };
        const countEl = document.querySelector('.session-family__count');
        const letterHead = document.querySelector('[data-testid="chat-inter-session-message"] header');
        return {
          countRatio: countEl ? ratio(resolveFg(countEl), resolveBg(countEl)) : 0,
          letterHeadRatio: letterHead ? ratio(resolveFg(letterHead), resolveBg(letterHead)) : 0,
        };
      });
      expect(contrast.countRatio).toBeGreaterThanOrEqual(4.5);
      expect(contrast.letterHeadRatio).toBeGreaterThanOrEqual(4.5);

      // Verify inline model-authored existing child-session gray jump card in a-2 (deduplicated with prose matcher).
      const existingInlineCard = page.getByTestId(`chat-tool-ui-child-session-card-${CHILD_FORK}`);
      await expect(existingInlineCard).toBeVisible({ timeout: 15_000 });
      await expect(existingInlineCard).toHaveAttribute('data-relation-kind', 'fork');
      await expect(existingInlineCard).toHaveAttribute('data-session-status', 'waiting');
      await expect(existingInlineCard).toContainText('Tracks the release checklist verification branch');
      await expect(page.getByTestId(`chat-message-session-card-${CHILD_FORK}`)).toHaveCount(0);

      // Verify standalone sessions_spawn jump pill and honest Accepted status for accepted/queued spawns.
      const spawnGroup = page.locator(`[data-testid="chat-tool-activity-group"][data-sessions-spawn-child="${CHILD_SPAWN}"]`);
      await expect(spawnGroup).toHaveCount(1);
      await expect(spawnGroup.getByTestId('chat-tool-activity-send-status')).toContainText(/Accepted|已接收/i);
      await expect(spawnGroup.getByTestId('chat-tool-activity-open-session')).toBeVisible();

      // Verify inline model-authored new child-session proposal card inside a-3.
      const proposalCard = page.getByTestId('chat-child-session-proposal');
      await expect(proposalCard).toBeVisible({ timeout: 15_000 });
      await expect(proposalCard).toHaveAttribute('data-mode', 'handoff');
      await expect(proposalCard).toContainText('Verify remaining Node 20 migration examples');
      await expect(page.getByTestId('chat-child-session-proposal-prompt')).toContainText('Node >= 20.11');
      await expect(page.getByTestId('chat-child-session-launch-button')).toBeEnabled();

      // Verify S4 incoming inter-session message card is right-aligned AND unmistakably distinct from human user bubbles.
      const incomingBlock = page.getByTestId('chat-inter-session-message');
      await expect(incomingBlock).toBeVisible({ timeout: 15_000 });
      await expect(incomingBlock).toHaveAttribute('data-align', 'right');
      await expect(incomingBlock).toHaveAttribute('data-purpose', 'request');
      await expect(page.getByTestId('chat-inter-session-badge')).toBeVisible();
      await expect(page.getByTestId('chat-inter-session-source')).toContainText('@Release reviewer');
      await expect(page.getByTestId('chat-inter-session-body')).toContainText('Node 20 minimum');
      await expect(incomingBlock.locator('[data-testid="chat-user-message-edit"]')).toHaveCount(0);
      const incomingVisual = await page.evaluate(() => {
        const userBubble = document.querySelector('[data-testid="chat-user-message-bubble"]');
        const incoming = document.querySelector('[data-testid="chat-inter-session-message"]');
        const scroll = document.querySelector('[data-testid="chat-scroll-container"]');
        if (!userBubble || !incoming || !scroll) return null;
        const uRect = userBubble.getBoundingClientRect();
        const iRect = incoming.getBoundingClientRect();
        const sRect = scroll.getBoundingClientRect();
        const iStyle = getComputedStyle(incoming);
        const uStyle = getComputedStyle(userBubble);
        return {
          rightAligned: Math.abs(iRect.right - uRect.right) <= 4 && iRect.left > sRect.left + 80,
          incomingBorderStyle: iStyle.borderTopStyle,
          userBorderStyle: uStyle.borderTopStyle,
          distinctBackground: iStyle.backgroundColor !== uStyle.backgroundColor,
        };
      });
      expect(incomingVisual?.rightAligned).toBe(true);
      expect(incomingVisual?.incomingBorderStyle).toBe('dashed');
      expect(incomingVisual?.userBorderStyle).toBe('solid');
      expect(incomingVisual?.distinctBackground).toBe(true);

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
      await detailsTrigger.blur();
      await expect(detailsCard).toBeHidden({ timeout: 5_000 });

      // Capture lower overview screenshot: right-aligned incoming card + sessions_spawn jump pill + full inline new-child-session proposal card + flat human bubble!
      await proposalCard.scrollIntoViewIfNeeded();
      await page.locator('[data-testid="chat-scroll-container"]').evaluate((el) => { el.scrollTop += 80; });
      await page.mouse.move(8, 8);
      await page.screenshot({ path: testInfo.outputPath(`s1-s4-${theme}-lower.png`) });

      // Click the inline "Start child session" proposal button inside a-3 -> invokes real sessions.prepareHandoff and opens Handoff dialog prefilled with model prompt!
      await page.getByTestId('chat-child-session-launch-button').click();
      await expect(page.getByTestId('chat-handoff-dialog')).toBeVisible({ timeout: 10_000 });
      await expect(page.getByTestId('chat-handoff-draft')).toHaveValue(`${PROPOSED_OPENING_PROMPT}\n\n${PREPARED_HANDOFF_DRAFT}`);
      await page.screenshot({ path: testInfo.outputPath(`s1-s4-${theme}-handoff-opened.png`) });
      await expect.poll(async () => (await getAgentDevHostCalls(page)).filter((value) => {
        const call = value as { module?: string; action?: string; payload?: { sessionKey?: string } };
        return call.module === 'sessions' && call.action === 'prepareHandoff' && call.payload?.sessionKey === PARENT;
      }).length).toBe(1);
      await page.keyboard.press('Escape');
      await expect(page.getByTestId('chat-handoff-dialog')).toHaveCount(0);

      // Verify S4 outgoing sessions_send with receipt renders delivery event + clickable target jump pill; call without receipt stays generic tool row.
      const receiptGroup = page.locator('[data-testid="chat-tool-activity-group"][data-sessions-send-phase="replied"]');
      await expect(receiptGroup).toHaveCount(1);
      await expect(receiptGroup.getByTestId('chat-tool-activity-send-status')).toBeVisible();
      await expect(receiptGroup.getByTestId('chat-tool-activity-open-session')).toBeVisible();
      await receiptGroup.getByTestId('chat-tool-activity-toggle').click();
      const sendEvent = page.getByTestId('chat-sessions-send-event');
      await expect(sendEvent).toBeVisible();
      await expect(sendEvent).toHaveAttribute('data-delivery-phase', 'replied');
      await expect(sendEvent.getByTestId('chat-sessions-send-target-jump')).toBeVisible();
      await sendEvent.getByTestId('chat-sessions-send-event-toggle').click();
      await expect(page.getByTestId('chat-sessions-send-event-body')).toContainText('Release checks running');
      await expect(page.getByTestId('chat-sessions-send-event-reply')).toContainText('Confirmed, holding merge');

      const genericGroups = page.locator('[data-testid="chat-tool-activity-group"]:not([data-sessions-send-phase]):not([data-sessions-spawn-child])');
      await expect(genericGroups).toHaveCount(1);
      await genericGroups.first().getByTestId('chat-tool-activity-toggle').click();
      await expect(genericGroups.first().getByTestId('chat-tool-activity-step')).toBeVisible();
      await expect(genericGroups.first().getByTestId('chat-sessions-send-event')).toHaveCount(0);

      // Capture upper overview screenshot: clean top with NO outer bar + human bubble + expanded sessions_send receipt + inline gray jump card for Branch experiment!
      await page.locator('[data-testid="chat-scroll-container"]').evaluate((el) => { el.scrollTop = 0; });
      await page.mouse.move(8, 8);
      await page.screenshot({ path: testInfo.outputPath(`s1-s4-${theme}-upper.png`) });

      // Click the inline gray jump card for Branch experiment to verify direct session jump!
      await existingInlineCard.click();
      await expect(page.locator(`[data-hook-key="${CHILD_FORK}"]`)).toHaveAttribute('data-hook-selected', 'true', { timeout: 10_000 });
      // Return to parent via sidebar row for responsive screenshot.
      await page.getByTestId(`sidebar-session-${PARENT}`).click();
      await expect(page.locator(`[data-hook-key="${PARENT}"]`)).toHaveAttribute('data-hook-selected', 'true', { timeout: 10_000 });

      await pinWindowContentSize(app, { width: 960, height: 800 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
      await page.screenshot({ path: testInfo.outputPath(`s1-s4-${theme}-960.png`) });

      evidence.geometry = geometry;
      evidence.contrast = contrast;
      evidence.detailsLayout = detailsLayout;
      evidence.incomingVisual = incomingVisual;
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

test('first assistant reply fork proposal opens confirmation without noAncestor error', async ({ launchElectronApp }) => {
  const firstTurnSession = 'agent:main:s1s4-first-fork';
  const firstTurnWorkspace = {
    ...workspace,
    id: 's1s4-first-fork-ws',
    name: 'First turn fork',
    activeSessionKey: firstTurnSession,
    sessionStates: { [firstTurnSession]: {} },
  };
  const proposedForkDraft = 'Reproduce the leak with minimal fixtures in a parallel branch.';
  const firstTurnMessages = [
    {
      id: 'first-u-1',
      role: 'user',
      content: 'Investigate the regression and suggest next steps.',
      timestamp: 1700000101000,
    },
    {
      id: 'first-a-1',
      role: 'assistant',
      content: [
        'We can branch off from here to isolate the minimal reproducer:',
        '',
        '```tool-ui',
        JSON.stringify({
          type: 'child-session',
          id: 'first-reply-fork',
          mode: 'fork',
          title: 'Reproduce regression in a parallel branch',
          description: 'Keep the investigation thread clean while reproducing the issue.',
          prompt: proposedForkDraft,
        }),
        '```',
      ].join('\n'),
      timestamp: 1700000102000,
    },
  ];

  const app = await launchElectronApp({ skipSetup: true, visualMode: true, theme: 'light' });
  try {
    await installIpcMocks(app, {
      gatewayStatus: { state: 'running', gatewayReady: true, port: 18789 },
      gatewayRpcByMethod: {
        'sessions.list': {
          success: true,
          result: {
            sessions: [{ key: firstTurnSession, sessionId: 'gen-first-fork-1', displayName: 'Regression triage', updatedAt: 10 }],
          },
        },
        'chat.history': { success: true, result: { messages: firstTurnMessages } },
        '*': { success: true, result: {} },
      },
      hostApi: {
        '["agents","list",null]': { success: true, agents: [{ id: 'main', name: 'Main', mainSessionKey: firstTurnSession }], defaultAgentId: 'main' },
        '["workspaces","list",null]': { profiles: [firstTurnWorkspace], activeWorkspaceId: firstTurnWorkspace.id, activeWorkspace: firstTurnWorkspace },
        '["workspaces","getActive",null]': { activeWorkspaceId: firstTurnWorkspace.id, activeWorkspace: firstTurnWorkspace },
        '["workspaces","saveState",null]': { success: true },
        '["git","status",null]': { success: true, status: { isRepository: false } },
      },
    });
    const page = await getStableWindow(app);
    await pinWindowContentSize(app, { width: 1280, height: 800 });
    await page.reload({ waitUntil: 'domcontentloaded' });

    const proposal = page.getByTestId('chat-child-session-proposal');
    await expect(proposal).toBeVisible({ timeout: 20_000 });
    await expect(proposal).toHaveAttribute('data-mode', 'fork');
    await page.getByTestId('chat-child-session-launch-button').click();

    await expect(page.getByTestId('question-fork-dialog')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('question-fork-draft')).toHaveValue(proposedForkDraft);
    await expect(page.getByTestId('question-fork-create')).toBeEnabled();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('question-fork-dialog')).toHaveCount(0);
  } finally {
    await closeElectronApp(app);
  }
});
