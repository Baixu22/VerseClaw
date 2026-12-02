import { closeElectronApp, expect, getStableWindow, installIpcMocks, test } from './fixtures/electron';

const MAIN_SESSION_KEY = 'agent:main:main';

function stableStringify(value: unknown): string {
  if (value == null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, entryValue]) => `${JSON.stringify(key)}:${stableStringify(entryValue)}`);
  return `{${entries.join(',')}}`;
}

// FP-P1-01 added a first-send provider gate: when no usable provider exists the
// composer intercepts the send instead of dispatching it. Tests that actually
// send a message must therefore present a configured, keyed default account,
// otherwise the send never happens and no run/message is ever produced.
const PROVIDER_TIMESTAMP = '2026-01-01T00:00:00.000Z';
const PROVIDER_HOST_API_MOCKS: Record<string, unknown> = {
  [stableStringify(['providers', 'accounts', null])]: [
    {
      id: 'anthropic-e2e',
      vendorId: 'anthropic',
      label: 'Anthropic',
      authMode: 'api_key',
      model: 'claude-opus-4',
      enabled: true,
      isDefault: true,
      createdAt: PROVIDER_TIMESTAMP,
      updatedAt: PROVIDER_TIMESTAMP,
    },
  ],
  [stableStringify(['providers', 'accountKeyInfo', null])]: [
    { accountId: 'anthropic-e2e', hasKey: true, keyMasked: 'sk-***' },
  ],
  [stableStringify(['providers', 'vendors', null])]: [],
  [stableStringify(['providers', 'getDefaultAccount', null])]: { accountId: 'anthropic-e2e' },
};

const COMPOSER_WORKSPACE_ID = 'workspace-composer-state';
const COMPOSER_WORKSPACE = {
  id: COMPOSER_WORKSPACE_ID,
  name: 'Composer State Workspace',
  rootPath: 'C:/composer-state-workspace',
  agentId: 'main',
  selectedAgentId: 'main',
  activeSessionKey: MAIN_SESSION_KEY,
  permissionMode: 'acceptEdits',
  createdAt: 1,
  updatedAt: 1,
  lastOpenedAt: 1,
  state: {},
  sessionStates: {
    [MAIN_SESSION_KEY]: {},
  },
};

test.describe('Verse Claw chat run state events', () => {
  for (const status of ['error', 'aborted'] as const) {
    test(`preserves foreground exec output and releases the composer after ${status}`, async ({ launchElectronApp }) => {
      const app = await launchElectronApp({ skipSetup: true });
      const runId = `foreground-${status}`;
      try {
        await installIpcMocks(app, {
          gatewayStatus: { state: 'running', port: 18789, pid: 12345, gatewayReady: true },
          gatewayRpc: {
            [stableStringify(['sessions.list', {}])]: { success: true, result: { sessions: [{ key: MAIN_SESSION_KEY, displayName: 'main' }] } },
            [stableStringify(['chat.history', null])]: { success: true, result: { messages: [] } },
            [stableStringify(['chat.send', null])]: { success: true, result: { runId } },
          },
          hostApi: {
            ...PROVIDER_HOST_API_MOCKS,
            [stableStringify(['chat', 'sendWithMedia', null])]: { success: true, result: { runId } },
            [stableStringify(['/api/agents', 'GET'])]: { ok: true, data: { status: 200, ok: true, json: { success: true, agents: [{ id: 'main', name: 'Main' }] } } },
          },
        });
        const page = await getStableWindow(app);
        await page.reload();
        const send = page.getByTestId('chat-composer-send');
        await expect(page.getByTestId('chat-composer-input')).toBeEnabled({ timeout: 30_000 });
        await page.getByTestId('chat-composer-input').fill('Run the foreground check');
        await send.click();
        await app.evaluate(({ BrowserWindow }, identity) => {
          for (const win of BrowserWindow.getAllWindows()) {
            win.webContents.send('chat:runtime-event', { ...identity, type: 'run.started', startedAt: Date.now() });
            win.webContents.send('chat:runtime-event', { ...identity, type: 'tool.started', toolCallId: 'foreground-call', name: 'exec', args: { command: 'node check.mjs' } });
            win.webContents.send('chat:runtime-event', {
              ...identity, type: 'tool.updated', toolCallId: 'foreground-call', name: 'exec',
              partialResult: {
                content: [{ type: 'text', text: 'Command still running (session foreground, pid 123, 15s elapsed). Waiting for completion.\nforeground output retained' }],
                details: { status: 'running', sessionId: 'foreground', tail: 'foreground output retained' },
              },
            });
          }
        }, { runId, sessionKey: MAIN_SESSION_KEY });
        await expect(send).toHaveAttribute('aria-label', /Stop|停止/);
        await page.getByTestId('chat-turn-summary-toggle').click();
        const step = page.getByTestId('chat-execution-step').filter({ hasText: 'exec' }).first();
        await expect(step).toBeVisible();
        await step.getByTestId('chat-execution-step-toggle').click();
        await expect(step.getByTestId('chat-execution-step-detail')).toContainText('foreground output retained');
        await expect(step.getByTestId('chat-execution-step-detail')).not.toContainText('Use process');
        await app.evaluate(({ BrowserWindow }, terminal) => {
          const { status: terminalStatus, ...identity } = terminal;
          const output = 'foreground output retained\nforeground error retained\nExecution stopped';
          for (const win of BrowserWindow.getAllWindows()) {
            win.webContents.send('chat:runtime-event', {
              ...identity, type: 'tool.completed', toolCallId: 'foreground-call', name: 'exec', isError: true,
              result: {
                content: [{ type: 'text', text: output }],
                // A timeout remains a failure even when the child handles termination and exits zero.
                details: { status: 'failed', aggregated: output, exitCode: terminalStatus === 'error' ? 0 : null, timedOut: terminalStatus === 'error' },
              },
            });
            win.webContents.send('chat:runtime-event', {
              ...identity, type: 'tool.started', toolCallId: 'process-input-call', name: 'process',
              args: { action: 'write', sessionId: 'background-input', data: 'finish\n' },
            });
            win.webContents.send('chat:runtime-event', {
              ...identity, type: 'tool.completed', toolCallId: 'process-input-call', name: 'process', isError: terminalStatus === 'error',
              result: {
                content: [{ type: 'text', text: 'Wrote 7 bytes to session background-input.\n\nprocess input output retained\n\nProcess exited with code 0.' }],
                details: { status: terminalStatus === 'error' ? 'failed' : 'completed', sessionId: 'background-input', exitCode: 0, aggregated: 'process input output retained' },
              },
            });
            win.webContents.send('chat:runtime-event', { ...identity, type: 'run.ended', status: terminalStatus, endedAt: Date.now(), ...(terminalStatus === 'error' ? { error: 'Tool loop terminated' } : {}) });
          }
        }, { runId, sessionKey: MAIN_SESSION_KEY, status });
        await expect(send).toHaveAttribute('aria-label', /Send|发送/);
        await expect(page.getByTestId('chat-composer-input')).toBeEnabled();
        await expect(step.getByTestId('chat-execution-step-detail')).toContainText('foreground output retained');
        await expect(step.getByTestId('chat-execution-step-detail')).toContainText('foreground error retained');
        const inputStep = page.getByTestId('chat-execution-step').filter({ hasText: 'process' }).first();
        await expect(inputStep).toBeVisible();
        await inputStep.getByTestId('chat-execution-step-toggle').click();
        await expect(inputStep.getByTestId('chat-execution-step-detail')).toContainText('process input output retained');
        await expect(inputStep.getByTestId('chat-execution-step-detail')).toContainText('Process exited with code 0.');
      } finally {
        await closeElectronApp(app);
      }
    });
  }

  test('keeps one compact live status and settles it after completion', async ({ launchElectronApp }, testInfo) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      await installIpcMocks(app, {
        gatewayStatus: { state: 'running', port: 18789, pid: 12345, gatewayReady: true },
        gatewayRpc: {
          [stableStringify(['sessions.list', { includeDerivedTitles: true, includeLastMessage: true }])]: {
            success: true,
            result: {
              sessions: [{ key: MAIN_SESSION_KEY, displayName: 'main' }],
            },
          },
          [stableStringify(['chat.history', { sessionKey: MAIN_SESSION_KEY, limit: 200, maxChars: 500000 }])]: {
            success: true,
            result: { messages: [] },
          },
          [stableStringify(['chat.history', { sessionKey: MAIN_SESSION_KEY, limit: 1000, maxChars: 500000 }])]: {
            success: true,
            result: { messages: [] },
          },
          [stableStringify(['chat.send', null])]: {
            success: true,
            result: { runId: 'run-inline-status' },
          },
        },
        hostApi: {
          ...PROVIDER_HOST_API_MOCKS,
          [stableStringify(['/api/gateway/status', 'GET'])]: {
            ok: true,
            data: {
              status: 200,
              ok: true,
              json: { state: 'running', port: 18789, pid: 12345, gatewayReady: true },
            },
          },
          [stableStringify(['/api/agents', 'GET'])]: {
            ok: true,
            data: {
              status: 200,
              ok: true,
              json: { success: true, agents: [{ id: 'main', name: 'Main' }] },
            },
          },
          [stableStringify(['usage', 'live', { sessionKey: MAIN_SESSION_KEY, runId: 'run-inline-status', streaming: true }])]: {
            success: true,
            usage: {
              sessionKey: MAIN_SESSION_KEY,
              runId: 'run-inline-status',
              inputTokens: 100,
              outputTokens: 145,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
              totalTokens: 245,
              updatedAt: Date.now(),
              status: 'streaming',
            },
          },
          [stableStringify(['chat', 'sendWithMedia', null])]: {
            success: true,
            result: { runId: 'run-inline-status' },
          },
        },
      });

      const page = await getStableWindow(app);
      try {
        await page.reload();
      } catch (error) {
        if (!String(error).includes('ERR_FILE_NOT_FOUND')) {
          throw error;
        }
      }

      await expect(page.getByTestId('chat-composer-input')).toBeEnabled({ timeout: 30_000 });
      await page.getByTestId('chat-composer-input').fill('Render the latest status inline');
      await page.getByTestId('chat-composer-send').click();
      await expect(page.getByTestId('chat-user-message-bubble').getByText('Render the latest status inline')).toBeVisible();

      await app.evaluate(({ BrowserWindow }, sessionKey) => {
        for (const win of BrowserWindow.getAllWindows()) {
          win.webContents.send('chat:runtime-event', {
            type: 'run.started',
            runId: 'run-inline-status',
            sessionKey,
            startedAt: Date.now() - 14_000,
          });
          win.webContents.send('chat:runtime-event', {
            type: 'tool.started',
            runId: 'run-inline-status',
            sessionKey,
            toolCallId: 'status-tool',
            name: 'read',
            args: { path: '/tmp/status.md' },
          });
        }
      }, MAIN_SESSION_KEY);

      const activityToggle = page.getByTestId('chat-turn-summary-toggle');
      await expect(activityToggle).toBeVisible();
      await expect(activityToggle).toHaveAttribute('aria-expanded', 'false');
      await expect(page.getByTestId('chat-turn-current-activity')).toBeVisible();
      await expect(page.getByTestId('assistant-stream-status')).toHaveCount(0);
      await expect(activityToggle).toContainText(/Working|处理中/);

      // Completing a tool keeps the process folded as the reply arrives.
      await app.evaluate(({ BrowserWindow }, payload) => {
        for (const win of BrowserWindow.getAllWindows()) {
          win.webContents.send('chat:runtime-event', {
            type: 'tool.completed',
            runId: payload.runId,
            sessionKey: payload.sessionKey,
            toolCallId: 'status-tool',
            name: 'read',
            result: { summary: 'read status.md' },
            isError: false,
          });
          win.webContents.send('chat:runtime-event', {
            type: 'assistant.delta',
            runId: payload.runId,
            sessionKey: payload.sessionKey,
            text: 'First line of streamed output.',
            replace: true,
          });
        }
      }, { runId: 'run-inline-status', sessionKey: MAIN_SESSION_KEY });

      await expect(page.getByText('First line of streamed output.')).toBeVisible();
      await expect(activityToggle).toHaveAttribute('aria-expanded', 'false');

      const screenshotPath = testInfo.outputPath('assistant-stream-status-inline.png');
      await page.screenshot({ path: screenshotPath, fullPage: false });
      await testInfo.attach('assistant-stream-status-inline', {
        path: screenshotPath,
        contentType: 'image/png',
      });

      await app.evaluate(({ BrowserWindow }, payload) => {
        const text = [
          'First line of streamed output.',
          '',
          'Second paragraph keeps growing.',
          '',
          'Third paragraph moves the status down.',
          '',
          'Fourth paragraph keeps the same left anchor.',
        ].join('\n');
        for (const win of BrowserWindow.getAllWindows()) {
          win.webContents.send('chat:runtime-event', {
            type: 'assistant.delta',
            runId: payload.runId,
            sessionKey: payload.sessionKey,
            text,
            replace: true,
          });
        }
      }, { runId: 'run-inline-status', sessionKey: MAIN_SESSION_KEY });

      await expect(page.getByText('Fourth paragraph keeps the same left anchor.')).toBeVisible();
      await expect(activityToggle).toHaveAttribute('aria-expanded', 'false');

      await app.evaluate(({ BrowserWindow }, sessionKey) => {
        for (const win of BrowserWindow.getAllWindows()) {
          win.webContents.send('chat:runtime-event', {
            type: 'run.ended',
            runId: 'run-inline-status',
            sessionKey,
            status: 'completed',
            endedAt: Date.now(),
          });
        }
      }, MAIN_SESSION_KEY);

      // A finished run self-quiets: the live "Working for …" label turns into a
      // past-tense receipt instead of disappearing entirely.
      await expect(page.getByTestId('chat-turn-summary-card')).toHaveAttribute('data-status', 'completed');
      await expect(activityToggle).toContainText(/Worked for|Work details|用时|工作详情/);
      await expect(activityToggle).not.toContainText(/Working|处理中/);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('keeps stop control active across non-terminal runtime events and clears it on run.ended', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      await installIpcMocks(app, {
        gatewayStatus: { state: 'running', port: 18789, pid: 12345, gatewayReady: true },
        gatewayRpc: {
          [stableStringify(['sessions.list', { includeDerivedTitles: true, includeLastMessage: true }])]: {
            success: true,
            result: {
              sessions: [{ key: MAIN_SESSION_KEY, displayName: 'main' }],
            },
          },
          [stableStringify(['chat.history', { sessionKey: MAIN_SESSION_KEY, limit: 200, maxChars: 500000 }])]: {
            success: true,
            result: { messages: [] },
          },
          [stableStringify(['chat.send', null])]: {
            success: true,
            result: { runId: 'run-e2e' },
          },
        },
        hostApi: {
          ...PROVIDER_HOST_API_MOCKS,
          [stableStringify(['/api/gateway/status', 'GET'])]: {
            ok: true,
            data: {
              status: 200,
              ok: true,
              json: { state: 'running', port: 18789, pid: 12345, gatewayReady: true },
            },
          },
          [stableStringify(['/api/chat/sessions', 'GET'])]: {
            ok: true,
            data: {
              status: 200,
              ok: true,
              json: {
                success: true,
                result: {
                  sessions: [{ key: MAIN_SESSION_KEY, displayName: 'main' }],
                },
              },
            },
          },
          [stableStringify(['/api/chat/history', 'POST'])]: {
            ok: true,
            data: {
              status: 200,
              ok: true,
              json: {
                success: true,
                result: { messages: [] },
              },
            },
          },
          [stableStringify(['/api/chat/send', 'POST'])]: {
            ok: true,
            data: {
              status: 200,
              ok: true,
              json: {
                success: true,
                result: { runId: 'run-e2e' },
              },
            },
          },
          [stableStringify(['sessions', 'patchRuntimeModel', null])]: {
            success: true,
          },
          [stableStringify(['chat', 'sendWithMedia', null])]: {
            success: true,
            result: { runId: 'run-e2e' },
          },
          [stableStringify(['/api/agents', 'GET'])]: {
            ok: true,
            data: {
              status: 200,
              ok: true,
              json: { success: true, agents: [{ id: 'main', name: 'Main' }] },
            },
          },
        },
      });

      const page = await getStableWindow(app);
      try {
        await page.reload();
      } catch (error) {
        if (!String(error).includes('ERR_FILE_NOT_FOUND')) {
          throw error;
        }
      }

      const sendButton = page.getByTestId('chat-composer-send');
      await expect(page.getByTestId('chat-composer-input')).toBeEnabled({ timeout: 30_000 });
      await page.getByTestId('chat-composer-input').fill('run long task');
      await sendButton.click();

      await app.evaluate(({ BrowserWindow }, sessionKey) => {
        for (const win of BrowserWindow.getAllWindows()) {
          win.webContents.send('chat:runtime-event', {
            type: 'run.started',
            runId: 'run-e2e',
            sessionKey,
            startedAt: Date.now(),
          });
        }
      }, MAIN_SESSION_KEY);
      await expect(sendButton).toHaveAttribute('aria-label', /Stop|停止/);

      const input = page.getByTestId('chat-composer-input');
      // 1. Default running-send mode is 'guide': sends immediately without entering pending queue.
      await input.fill('Guide the active run right now');
      await expect(sendButton).toHaveAttribute('data-running-send-mode', 'guide');
      await sendButton.click();
      await expect(page.getByTestId('chat-pending-queue')).toHaveCount(0);
      await expect(page.getByText('Guide the active run right now')).toBeVisible();
      await expect(sendButton).toHaveAttribute('aria-label', /Stop|停止/);

      // 2. User switches Settings -> Send while running -> Queue.
      await page.evaluate(() => { window.location.hash = '#/settings/general'; });
      const guideOption = page.getByTestId('settings-chat-running-send-guide');
      const queueOption = page.getByTestId('settings-chat-running-send-queue');
      await expect(guideOption).toHaveAttribute('aria-pressed', 'true');
      await queueOption.click();
      await expect(queueOption).toHaveAttribute('aria-pressed', 'true');
      await page.evaluate(() => { window.location.hash = '#/'; });
      await expect(page.getByTestId('chat-composer-input')).toBeVisible();

      await input.fill('Follow up after the active run');
      await expect(sendButton).toHaveAttribute('data-running-send-mode', 'queue');
      await sendButton.click();
      const pendingQueue = page.getByTestId('chat-pending-queue');
      await expect(pendingQueue).toContainText('Follow up after the active run');
      await expect(page.locator('[data-sonner-toast][data-type="success"]')).toHaveCount(0);
      const queuedItem = page.getByTestId('chat-pending-queue-item');
      await expect(queuedItem.getByTestId('chat-pending-queue-edit')).toBeVisible();
      await expect(queuedItem.getByTestId('chat-pending-queue-interrupt')).toBeVisible();
      await expect(queuedItem.getByTestId('chat-pending-queue-remove')).toBeVisible();
      await expect(queuedItem.locator('button')).toHaveCount(3);
      await queuedItem.getByTestId('chat-pending-queue-edit').click();
      await expect(page.getByTestId('chat-composer-input')).toHaveValue('Follow up after the active run');
      await expect(pendingQueue).toHaveCount(0);

      await page.getByTestId('chat-composer-input').fill('Remove this queued follow-up');
      await sendButton.click();
      await expect(page.getByTestId('chat-pending-queue')).toContainText('Remove this queued follow-up');
      await pendingQueue.getByTestId('chat-pending-queue-remove').click();
      await expect(page.getByTestId('chat-pending-queue')).toHaveCount(0);

      await app.evaluate(({ BrowserWindow }, sessionKey) => {
        for (const win of BrowserWindow.getAllWindows()) {
          win.webContents.send('chat:runtime-event', {
            type: 'tool.started',
            runId: 'run-e2e',
            sessionKey,
            toolCallId: 'call-1',
            name: 'read',
            args: { filePath: '/tmp/demo.md' },
          });
        }
      }, MAIN_SESSION_KEY);

      await expect(page.getByTestId('chat-execution-graph').or(page.getByTestId('chat-tool-activity-group'))).toBeVisible();

      await app.evaluate(({ BrowserWindow }, sessionKey) => {
        for (const win of BrowserWindow.getAllWindows()) {
          win.webContents.send('chat:runtime-event', {
            type: 'tool.completed',
            runId: 'run-e2e',
            sessionKey,
            toolCallId: 'call-1',
            name: 'read',
            result: { summary: 'done' },
            isError: false,
          });
        }
      }, MAIN_SESSION_KEY);

      await expect(sendButton).toHaveAttribute('aria-label', /Stop|停止/);

      await app.evaluate(({ BrowserWindow }, sessionKey) => {
        for (const win of BrowserWindow.getAllWindows()) {
          win.webContents.send('chat:runtime-event', {
            type: 'run.ended',
            runId: 'run-e2e',
            sessionKey,
            status: 'completed',
            endedAt: Date.now(),
          });
        }
      }, MAIN_SESSION_KEY);

      await expect(sendButton).toHaveAttribute('aria-label', /Send|发送/);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('accepts the five-state composer contract and separates guide, queue, interrupt, pause, and resume', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });

    try {
      await installIpcMocks(app, {
        gatewayStatus: { state: 'running', port: 18789, pid: 12345, gatewayReady: true },
        gatewayRpc: {
          [stableStringify(['sessions.list', { includeDerivedTitles: true, includeLastMessage: true }])]: {
            success: true,
            result: { sessions: [{ key: MAIN_SESSION_KEY, displayName: 'main' }] },
          },
          [stableStringify(['chat.history', { sessionKey: MAIN_SESSION_KEY, limit: 200, maxChars: 500000 }])]: {
            success: true,
            result: { messages: [] },
          },
          [stableStringify(['chat.history', { sessionKey: MAIN_SESSION_KEY, limit: 1000, maxChars: 500000 }])]: {
            success: true,
            result: { messages: [] },
          },
          [stableStringify(['chat.send', null])]: {
            success: true,
            result: { runId: 'run-composer-state' },
          },
          [stableStringify(['chat.abort', null])]: {
            success: true,
            result: { aborted: true, runIds: ['run-composer-state'] },
          },
        },
        hostApi: {
          ...PROVIDER_HOST_API_MOCKS,
          [stableStringify(['workspaces', 'list', null])]: {
            success: true,
            profiles: [COMPOSER_WORKSPACE],
            activeWorkspaceId: COMPOSER_WORKSPACE_ID,
            activeWorkspace: COMPOSER_WORKSPACE,
          },
          [stableStringify(['workspaces', 'getActive', null])]: {
            success: true,
            activeWorkspaceId: COMPOSER_WORKSPACE_ID,
            activeWorkspace: COMPOSER_WORKSPACE,
          },
          [stableStringify(['workspaces', 'saveState', null])]: { success: true },
          [stableStringify(['/api/gateway/status', 'GET'])]: {
            ok: true,
            data: { status: 200, ok: true, json: { state: 'running', port: 18789, pid: 12345, gatewayReady: true } },
          },
          [stableStringify(['/api/agents', 'GET'])]: {
            ok: true,
            data: { status: 200, ok: true, json: { success: true, agents: [{ id: 'main', name: 'Main' }] } },
          },
          [stableStringify(['sessions', 'patchRuntimeModel', null])]: { success: true },
          [stableStringify(['chat', 'sendWithMedia', null])]: {
            success: true,
            result: { runId: 'run-composer-state' },
          },
          // A /loop session: its checkpoint carries the Task Ledger root that
          // chat.send requires before accepting explicit guide/queue/interrupt.
          [stableStringify(['sessions', 'longTaskControlStatus', null])]: {
            success: true,
            available: true,
            queueCount: 0,
            latestCheckpoint: {
              id: 'ltcp-composer-state',
              sessionKey: MAIN_SESSION_KEY,
              taskLedgerRootId: 'ledger-root-composer-state',
              trigger: 'guide',
              status: 'active',
              checkpoint: {
                schemaVersion: 1,
                trigger: 'guide',
                openBlockers: [],
                decisions: [],
                deviations: [],
                filesTouched: [],
                testsRun: [],
                reviewNeededItems: [],
                evidenceRefs: [],
                createdAt: new Date(1).toISOString(),
              },
              createdAt: 1,
              updatedAt: 1,
            },
            warnings: [],
          },
        },
      });

      const page = await getStableWindow(app);
      try {
        await page.reload();
      } catch (error) {
        if (!String(error).includes('ERR_FILE_NOT_FOUND')) throw error;
      }

      const input = page.getByTestId('chat-composer-input');
      const primary = page.getByTestId('chat-composer-send');
      await expect(input).toBeEnabled({ timeout: 30_000 });
      await expect(primary).toHaveAttribute('data-send-state', 'idle');

      await input.fill('Create the acceptance evidence.');
      await expect(primary).toHaveAttribute('data-send-state', 'ready');
      await primary.click();
      await expect(primary).toHaveAttribute('data-send-state', /starting|running/);

      await app.evaluate(({ BrowserWindow }, sessionKey) => {
        for (const win of BrowserWindow.getAllWindows()) {
          win.webContents.send('chat:runtime-event', {
            type: 'run.started',
            runId: 'run-composer-state',
            sessionKey,
            startedAt: Date.now(),
          });
        }
      }, MAIN_SESSION_KEY);
      await expect(primary).toHaveAttribute('data-send-state', 'running');

      await input.fill('Keep the test evidence.');
      await expect(page.getByTestId('chat-composer-stop')).toBeVisible();
      await expect(page.getByTestId('chat-intervention-menu-trigger')).toHaveCount(0);
      await expect(page.getByTestId('chat-intervention-interrupt')).toHaveCount(0);

      await primary.click();
      await expect.poll(async () => app.evaluate(() => {
        const calls = (globalThis as typeof globalThis & {
          __verseClawE2eHostCalls?: Array<{ module?: string; action?: string; payload?: { inputMode?: string } }>;
        }).__verseClawE2eHostCalls ?? [];
        return calls.some((call) => call.module === 'chat'
          && call.action === 'sendWithMedia'
          && call.payload?.inputMode === 'queue');
      })).toBe(true);

      await input.fill('Keep the test evidence.');
      await input.press('Control+Shift+Enter');
      await expect.poll(async () => app.evaluate(() => {
        const calls = (globalThis as typeof globalThis & {
          __verseClawE2eHostCalls?: Array<{ module?: string; action?: string; payload?: { inputMode?: string } }>;
        }).__verseClawE2eHostCalls ?? [];
        return calls.some((call) => call.module === 'chat'
          && call.action === 'sendWithMedia'
          && call.payload?.inputMode === 'interrupt');
      })).toBe(true);

      await primary.click();
      await expect(primary).toHaveAttribute('data-send-state', 'paused');
      await expect.poll(async () => app.evaluate(() => {
        const calls = (globalThis as typeof globalThis & {
          __verseClawE2eHostCalls?: Array<{ module?: string; action?: string; payload?: { state?: { composerRunState?: string } } }>;
        }).__verseClawE2eHostCalls ?? [];
        return calls.some((call) => call.module === 'workspaces'
          && call.action === 'saveState'
          && call.payload?.state?.composerRunState === 'paused');
      })).toBe(true);

      await primary.click();
      await expect(primary).toHaveAttribute('data-send-state', 'idle');
      await expect.poll(async () => app.evaluate(() => {
        const calls = (globalThis as typeof globalThis & {
          __verseClawE2eHostCalls?: Array<{ module?: string; action?: string; payload?: { state?: { composerRunState?: string } } }>;
        }).__verseClawE2eHostCalls ?? [];
        return calls.some((call) => call.module === 'workspaces'
          && call.action === 'saveState'
          && call.payload?.state?.composerRunState === 'idle');
      })).toBe(true);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('renders historical execution graph with tool results and final assistant reply', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });
    const seededHistory = [
      {
        role: 'user',
        id: 'user-repair',
        timestamp: Date.now() / 1000,
        content: [{ type: 'text', text: 'Fix subtract and verify tests.' }],
      },
      {
        role: 'assistant',
        id: 'assistant-tools',
        timestamp: Date.now() / 1000,
        content: [
          { type: 'tool_use', id: 'read-call', name: 'read', input: { filePath: 'src/math.js' } },
          { type: 'tool_use', id: 'edit-call', name: 'edit', input: { filePath: 'src/math.js' } },
          { type: 'tool_use', id: 'exec-call', name: 'exec', input: { command: 'node test/run-tests.mjs' } },
        ],
      },
      {
        role: 'toolResult',
        toolCallId: 'read-call',
        toolName: 'read',
        timestamp: Date.now() / 1000,
        content: [{ type: 'text', text: 'Read src/math.js' }],
      },
      {
        role: 'toolResult',
        toolCallId: 'edit-call',
        toolName: 'edit',
        timestamp: Date.now() / 1000,
        content: [{ type: 'text', text: 'Updated subtract implementation' }],
      },
      {
        role: 'toolResult',
        toolCallId: 'exec-call',
        toolName: 'exec',
        timestamp: Date.now() / 1000,
        content: [{ type: 'text', text: 'math tests passed' }],
      },
      {
        role: 'assistant',
        id: 'assistant-final',
        timestamp: Date.now() / 1000,
        content: [{ type: 'text', text: 'Fixed subtract and tests now pass.' }],
      },
    ];

    try {
      await installIpcMocks(app, {
        gatewayStatus: { state: 'running', port: 18789, pid: 12345, gatewayReady: true },
        gatewayRpc: {
          [stableStringify(['sessions.list', { includeDerivedTitles: true, includeLastMessage: true }])]: {
            success: true,
            result: {
              sessions: [{ key: MAIN_SESSION_KEY, displayName: 'main' }],
            },
          },
          [stableStringify(['sessions.list', {}])]: {
            success: true,
            result: {
              sessions: [{ key: MAIN_SESSION_KEY, displayName: 'main' }],
            },
          },
          [stableStringify(['chat.history', { sessionKey: MAIN_SESSION_KEY, limit: 200, maxChars: 500000 }])]: {
            success: true,
            result: { messages: seededHistory },
          },
          [stableStringify(['chat.history', { sessionKey: MAIN_SESSION_KEY, limit: 1000, maxChars: 500000 }])]: {
            success: true,
            result: { messages: seededHistory },
          },
        },
        hostApi: {
          [stableStringify(['/api/gateway/status', 'GET'])]: {
            ok: true,
            data: {
              status: 200,
              ok: true,
              json: { state: 'running', port: 18789, pid: 12345, gatewayReady: true },
            },
          },
          [stableStringify(['/api/agents', 'GET'])]: {
            ok: true,
            data: {
              status: 200,
              ok: true,
              json: { success: true, agents: [{ id: 'main', name: 'Main' }] },
            },
          },
        },
      });

      const page = await getStableWindow(app);
      try {
        await page.reload();
      } catch (error) {
        if (!String(error).includes('ERR_FILE_NOT_FOUND')) {
          throw error;
        }
      }

      await expect(page.getByText('Fix subtract and verify tests.')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('chat-message-2').getByText('Fixed subtract and tests now pass.')).toBeVisible();
      const summary = page.getByTestId('chat-turn-summary-card');
      await expect(summary).toBeVisible();
      await expect(summary.getByTestId('chat-turn-summary-toggle')).toHaveAttribute('aria-expanded', 'true');

      const graph = summary.getByTestId('chat-execution-graph');
      await expect(graph).toBeVisible({ timeout: 30_000 });
      await expect(graph).toHaveAttribute('data-collapsed', 'false');

      const readStep = graph.getByTestId('chat-execution-step').filter({ hasText: 'read' }).first();
      await readStep.getByTestId('chat-execution-step-toggle').click();
      await expect(readStep.getByTestId('chat-execution-step-detail')).toContainText('src/math.js');

      await summary.getByTestId('chat-turn-summary-toggle').click();
      await expect(summary.getByTestId('chat-turn-summary-toggle')).toHaveAttribute('aria-expanded', 'false');
      await expect(summary.getByTestId('chat-turn-summary-details')).toHaveCount(0);
      await summary.getByTestId('chat-turn-summary-toggle').click();
      await expect(summary.getByTestId('chat-turn-summary-toggle')).toHaveAttribute('aria-expanded', 'true');
      await expect(summary.getByTestId('chat-execution-step-detail')).toContainText('src/math.js');

      await expect(graph.getByText('read', { exact: true })).toBeVisible();
      await expect(graph.getByText('edit', { exact: true })).toBeVisible();
      await expect(graph.getByText('exec', { exact: true })).toBeVisible();
      await expect(graph.getByText(/^Tool Result:/)).toHaveCount(0);
      await expect(readStep.getByTestId('chat-execution-step-detail')).toContainText('Read src/math.js');
      for (const [tool, result] of [['edit', 'Updated subtract implementation'], ['exec', 'math tests passed']]) {
        const step = graph.getByTestId('chat-execution-step').filter({ has: page.getByText(tool, { exact: true }) });
        await step.getByTestId('chat-execution-step-toggle').click();
        await expect(step.getByTestId('chat-execution-step-detail')).toContainText(result);
      }
      await expect(graph.getByText('Assistant Final', { exact: true })).toHaveCount(0);
      await expect(graph.getByText('Fixed subtract and tests now pass.', { exact: true })).toHaveCount(0);
      await expect(page.getByTestId('chat-message-2').getByText('Fixed subtract and tests now pass.')).toBeVisible();
    } finally {
      await closeElectronApp(app);
    }
  });

  test('shows clear image preview states for generated media while hydration retries', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });
    const gatewayUrl = '/api/chat/media/outgoing/agent%3Amain%3Aimage-preview/image-1/full';
    const history = [
      {
        role: 'assistant',
        id: 'generated-image',
        timestamp: Date.now() / 1000,
        content: [{
          type: 'image',
          url: gatewayUrl,
          mimeType: 'image/png',
          alt: 'generated.png',
        }],
      },
    ];

    try {
      await installIpcMocks(app, {
        gatewayStatus: { state: 'running', port: 18789, pid: 12345, gatewayReady: true },
        gatewayRpc: {
          [stableStringify(['sessions.list', { includeDerivedTitles: true, includeLastMessage: true }])]: {
            success: true,
            result: {
              sessions: [{ key: MAIN_SESSION_KEY, displayName: 'main' }],
            },
          },
          [stableStringify(['chat.history', { sessionKey: MAIN_SESSION_KEY, limit: 200, maxChars: 500000 }])]: {
            success: true,
            result: { messages: history },
          },
        },
        hostApi: {
          [stableStringify(['/api/gateway/status', 'GET'])]: {
            ok: true,
            data: {
              status: 200,
              ok: true,
              json: { state: 'running', port: 18789, pid: 12345, gatewayReady: true },
            },
          },
          [stableStringify(['/api/agents', 'GET'])]: {
            ok: true,
            data: {
              status: 200,
              ok: true,
              json: { success: true, agents: [{ id: 'main', name: 'Main' }] },
            },
          },
          [stableStringify(['/api/files/thumbnails', 'POST'])]: {
            ok: true,
            data: {
              status: 200,
              ok: true,
              json: { [gatewayUrl]: { preview: null, fileSize: 0 } },
            },
          },
        },
      });

      const page = await getStableWindow(app);
      try {
        await page.reload();
      } catch (error) {
        if (!String(error).includes('ERR_FILE_NOT_FOUND')) {
          throw error;
        }
      }

      await expect(page.getByTestId('image-preview-unavailable')).toBeVisible({ timeout: 10_000 });
    } finally {
      await closeElectronApp(app);
    }
  });

  test('restores an active run and a queued follow-up across reload', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });
    try {
      await installIpcMocks(app, {
        gatewayStatus: { state: 'running', port: 18789, pid: 12345, gatewayReady: true },
        gatewayRpcByMethod: {
          'sessions.list': { sessions: [{ key: MAIN_SESSION_KEY, sessionId: 'reload-generation', hasActiveRun: true, updatedAt: Date.now() }] },
          'chat.history': { messages: [] },
          '*': {},
        },
        hostApi: {
          ...PROVIDER_HOST_API_MOCKS,
          [stableStringify(['/api/agents', 'GET'])]: {
            ok: true,
            data: { status: 200, ok: true, json: { success: true, agents: [{ id: 'main', name: 'Main' }] } },
          },
          [stableStringify(['sessions', 'patchRuntimeModel', null])]: { success: true },
          [stableStringify(['chat', 'sendWithMedia', null])]: { success: true, result: { runId: 'queued-follow-up-run' } },
        },
      });

      const page = await getStableWindow(app);
      await page.evaluate(async () => {
        const raw = localStorage.getItem('verse-claw-settings');
        const parsed = raw ? JSON.parse(raw) : { state: {}, version: 0 };
        parsed.state = { ...(parsed.state ?? {}), chatRunningSendMode: 'queue' };
        localStorage.setItem('verse-claw-settings', JSON.stringify(parsed));
        await window.verseClaw?.hostInvoke?.({
          id: 'e2e-set-running-send-mode',
          module: 'settings',
          action: 'set',
          payload: { key: 'chatRunningSendMode', value: 'queue' },
        });
      });
      await page.reload();
      const send = page.getByTestId('chat-composer-send');
      await expect(send).toHaveAttribute('aria-label', /Stop/);
      const editor = page.getByTestId('chat-composer-input');
      await editor.fill('Send this after the restored run');
      await send.click();
      await expect(editor).toHaveValue('');
      await expect(page.getByTestId('chat-pending-queue-item')).toContainText('Send this after the restored run');
      await page.waitForTimeout(350);

      const queuedBeforeReload = await page.evaluate(() => {
        const queued = JSON.parse(localStorage.getItem('verse-claw.chat.pending-messages.v1') ?? '[]');
        queued[0].status = 'failed';
        localStorage.setItem('verse-claw.chat.pending-messages.v1', JSON.stringify(queued));
        return queued;
      });
      expect(queuedBeforeReload).toHaveLength(1);
      await page.reload();
      await expect(page.getByTestId('chat-composer-send')).toHaveAttribute('aria-label', /Stop/);
      const pendingItem = page.getByTestId('chat-pending-queue-item');
      await expect(pendingItem).toContainText('Send this after the restored run');
      await expect(pendingItem.getByRole('status')).toHaveText('Delivery failed');
      await expect(page.getByTestId('chat-pending-queue-retry')).toBeVisible();
      await page.getByTestId('chat-pending-queue-retry').click();
      await expect(pendingItem.getByRole('status')).toHaveText('Waiting for the current run');
      const queuedAfterReload = await page.evaluate(() => JSON.parse(localStorage.getItem('verse-claw.chat.pending-messages.v1') ?? '[]'));
      expect(queuedAfterReload[0].opts.idempotencyKey).toBe(queuedBeforeReload[0].opts.idempotencyKey);

      const callsBeforeFinish = await app.evaluate(() => (globalThis as typeof globalThis & {
        __verseClawE2eHostCalls?: Array<{ module: string; action: string }>;
      }).__verseClawE2eHostCalls?.filter(call => call.module === 'chat' && call.action === 'sendWithMedia').length ?? 0);
      expect(callsBeforeFinish).toBe(0);
      await app.evaluate(({ BrowserWindow }, identity) => {
        for (const win of BrowserWindow.getAllWindows()) {
          win.webContents.send('chat:runtime-event', {
            ...identity,
            type: 'run.ended',
            status: 'completed',
            endedAt: Date.now(),
          });
        }
      }, { runId: 'reloaded-active-run', sessionKey: MAIN_SESSION_KEY });

      await expect(page.getByTestId('chat-user-message-bubble').getByText('Send this after the restored run')).toBeVisible();
      await expect(page.getByTestId('chat-pending-queue')).toHaveCount(0);
      const sentFollowups = await app.evaluate(() => (globalThis as typeof globalThis & {
        __verseClawE2eHostCalls?: Array<{ module: string; action: string; payload?: { idempotencyKey?: string } }>;
      }).__verseClawE2eHostCalls?.filter(call => call.module === 'chat' && call.action === 'sendWithMedia') ?? []);
      expect(sentFollowups).toHaveLength(1);
      expect(sentFollowups[0].payload?.idempotencyKey).toBe(queuedBeforeReload[0].opts.idempotencyKey);
    } finally {
      await closeElectronApp(app);
    }
  });

  test('hydrates Windows MEDIA SVG artifacts without leaking the marker text', async ({ launchElectronApp }) => {
    const app = await launchElectronApp({ skipSetup: true });
    const filePath = String.raw`C:\Users\Administrator\.openclaw\workspace\japan-kansai-4d3n-plan.svg`;
    const svgPreview = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"></svg>').toString('base64')}`;
    const history = [
      {
        role: 'assistant',
        id: 'windows-svg-artifact',
        timestamp: Date.now() / 1000,
        content: String.raw`SVG file is ready:

MEDIA:C:\Users\Administrator\.openclaw\workspace\japan-kansai-4d3n-plan.svg`,
      },
    ];

    try {
      await installIpcMocks(app, {
        gatewayStatus: { state: 'running', port: 18789, pid: 12345, gatewayReady: true },
        gatewayRpc: {
          [stableStringify(['sessions.list', { includeDerivedTitles: true, includeLastMessage: true }])]: {
            success: true,
            result: {
              sessions: [{ key: MAIN_SESSION_KEY, displayName: 'main' }],
            },
          },
          [stableStringify(['chat.history', { sessionKey: MAIN_SESSION_KEY, limit: 200, maxChars: 500000 }])]: {
            success: true,
            result: { messages: history },
          },
        },
        hostApi: {
          [stableStringify(['/api/gateway/status', 'GET'])]: {
            ok: true,
            data: {
              status: 200,
              ok: true,
              json: { state: 'running', port: 18789, pid: 12345, gatewayReady: true },
            },
          },
          [stableStringify(['/api/agents', 'GET'])]: {
            ok: true,
            data: {
              status: 200,
              ok: true,
              json: { success: true, agents: [{ id: 'main', name: 'Main' }] },
            },
          },
          [stableStringify(['/api/files/thumbnails', 'POST'])]: {
            ok: true,
            data: {
              status: 200,
              ok: true,
              json: { [filePath]: { preview: svgPreview, fileSize: 73 } },
            },
          },
        },
      });

      const page = await getStableWindow(app);
      try {
        await page.reload();
      } catch (error) {
        if (!String(error).includes('ERR_FILE_NOT_FOUND')) {
          throw error;
        }
      }

      await expect(page.getByText('SVG file is ready:')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByText('MEDIA:C:')).toHaveCount(0);
      await expect(page.locator('img[alt="japan-kansai-4d3n-plan.svg"]')).toBeVisible();
    } finally {
      await closeElectronApp(app);
    }
  });
});
