import { closeElectronApp, expect, getStableWindow, installIpcMocks, test } from './fixtures/electron';

const SOURCE = 'agent:main:main';
const TARGET = 'agent:main:reference-active';
const ARCHIVE = 'agent:main:reference-archive';
const MISSING = 'agent:main:reference-deleted';
const SOURCE_ID = '11111111-1111-4111-8111-111111111111';
const TARGET_ID = '22222222-2222-4222-8222-222222222222';
const ARCHIVE_ID = '33333333-3333-4333-8333-333333333333';
const stable = (v: unknown): string => Array.isArray(v) ? `[${v.map(stable).join(',')}]`
  : v && typeof v === 'object' ? `{${Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => JSON.stringify(k) + ':' + stable(x)).join(',')}}` : JSON.stringify(v);

test('agent-driven conversation references: navigate, retain draft, archive restore, missing and visual states', async ({ launchElectronApp }, testInfo) => {
  const app = await launchElectronApp({ skipSetup: true, theme: 'light' });
  try {
    const history = [{ role: 'user', timestamp: Date.now() - 2000, content: 'Connect the earlier conversations to this design.',
      sessionReferences: [{ reference: TARGET, status: 'active', sessionKey: TARGET, sessionGeneration: TARGET_ID, title: 'Login and permission boundaries', readStatus: 'read', messageCount: 20, truncated: true }] },
      { role: 'assistant', timestamp: Date.now() - 1000, content: `Continue with ${TARGET}. Earlier notes are in ${ARCHIVE}. The deleted reference is ${MISSING}.` }];
    const rows = [{ key: SOURCE, sessionId: SOURCE_ID, label: 'Continue the conversation' }, { key: TARGET, sessionId: TARGET_ID, label: 'Login and permission boundaries' }];
    await installIpcMocks(app, { gatewayStatus: { state: 'running', port: 18789, pid: 12345 }, gatewayRpcByMethod: {
      'sessions.list': { sessions: rows }, 'chat.history': { messages: history },
    }, hostApi: {
      [stable(['agents', 'list', null])]: { success: true, agents: [{ id: 'main', name: 'Main' }] },
      [stable(['gateway', 'status', null])]: { state: 'running', port: 18789, gatewayReady: true },
    } });
    await app.evaluate(({ ipcMain }, data) => {
      const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (e: unknown, request: unknown) => Promise<unknown>> })._invokeHandlers;
      const previous = handlers.get('host:invoke')!;
      let restored = false;
      let restoreAttempts = 0;
      const drafts: Record<string, unknown> = {};
      let activeKey = data.SOURCE;
      const workspace = () => ({ id: 'references-workspace', name: 'ClawX', rootPath: 'D:/tmp/session-reference-e2e-project', agentId: 'main', selectedAgentId: 'main',
        activeSessionKey: activeKey, permissionMode: 'acceptEdits', createdAt: 1, updatedAt: 1, lastOpenedAt: 1,
        state: drafts[activeKey] ?? {}, sessionStates: { [data.SOURCE]: {}, [data.TARGET]: {}, [data.ARCHIVE]: {}, ...drafts }, agentBindings: {} });
      ipcMain.removeHandler('host:invoke');
      ipcMain.handle('host:invoke', async (event, request) => {
        const body = request.payload ?? {};
        const respond = (value: unknown) => ({ id: request.id, ok: true, data: value });
        if (request.module === 'workspaces') {
          if (request.action === 'list') return respond({ success: true, profiles: [workspace()], activeWorkspaceId: 'references-workspace', activeWorkspace: workspace() });
          if (request.action === 'getActive') return respond({ success: true, activeWorkspaceId: 'references-workspace', activeWorkspace: workspace() });
          if (request.action === 'saveState' || request.action === 'update') {
            const value = body.patch ?? body;
            if (value.sessionKey && value.state) drafts[value.sessionKey] = { ...(drafts[value.sessionKey] as Record<string, unknown> ?? {}), ...value.state };
            if (value.activeSessionKey) activeKey = value.activeSessionKey;
            return respond({ success: true, profile: workspace(), activeWorkspace: workspace() });
          }
        }
        if (request.module === 'gateway' && request.action === 'rpc' && body.method === 'sessions.list') {
          return respond({ sessions: restored ? [...data.rows, { key: data.ARCHIVE, sessionId: 'restored-archive', label: 'Earlier navigation design' }] : data.rows });
        }
        if (request.module === 'gateway' && request.action === 'rpc' && body.method === 'chat.history' && body.params.sessionKey !== data.SOURCE) {
          return respond({ messages: [{ role: 'user', timestamp: Date.now(), content: body.params.sessionKey === data.TARGET ? 'Keep the draft after signing in again.' : 'The restored conversation keeps its original history.' },
            ...(body.params.sessionKey === data.TARGET ? [{ role: 'assistant', timestamp: Date.now(), content: `Earlier notes: ${data.ARCHIVE}` }] : [])] });
        }
        if (request.module === 'sessions' && request.action === 'resolveReference') {
          const reference = body.reference;
          const key = reference === data.TARGET_ID ? data.TARGET : reference;
          const status = key === data.MISSING ? 'missing' : key === data.ARCHIVE && !restored ? 'archived' : 'active';
          return respond({ success: true, reference: { reference, status,
            ...(status !== 'missing' ? { sessionKey: key, sessionGeneration: key === data.ARCHIVE ? restored ? 'restored-archive' : data.ARCHIVE_ID : key === data.TARGET ? data.TARGET_ID : data.SOURCE_ID,
              title: key === data.ARCHIVE ? 'Earlier navigation design' : key === data.TARGET ? 'Login and permission boundaries' : 'Continue the conversation', workspaceId: 'references-workspace',
              ...(status === 'archived' ? { archivedAt: 1795600800000 } : {}) } : {}) },
            ...(body.includeHistory && status === 'archived' ? { messages: [
              { role: 'user', content: 'What should an archived conversation show?' },
              { role: 'assistant', content: 'Keep the original conversation easy to read.\n\n- Preserve **message formatting** and the order of replies.\n- Keep the conversation title and archive date visible.\n- Provide one clear action to **unarchive and continue**.' },
              { role: 'user', content: 'Can I still read the code and the decisions we made?' },
              { role: 'assistant', content: 'Yes. The preview uses the same typography as Chat.\n\n> Reading the archive keeps its original state.\n\n```ts\nconst conversation = { archived: true };\n```' },
            ] } : {}) });
        }
        if (request.module === 'sessions' && request.action === 'restore') {
          restoreAttempts++;
          if (restoreAttempts === 1) return respond({ success: false, error: 'Synthetic transient restore failure' });
          restored = true; return respond({ success: true });
        }
        return previous(event, request);
      });
    }, { SOURCE, TARGET, ARCHIVE, MISSING, SOURCE_ID, TARGET_ID, ARCHIVE_ID, rows });
    const page = await getStableWindow(app);
    await page.reload();
    const targetReference = page.getByRole('button', { name: /Open.*Login and permission boundaries/i });
    await expect(targetReference).toBeVisible({ timeout: 30_000 });
    await expect(targetReference).toContainText('@Login and permission boundaries');
    await expect(targetReference.locator('span')).toHaveCSS('text-overflow', 'ellipsis');
    expect(await targetReference.evaluate(el => {
      const children = Array.from(el.children);
      return children[0]?.classList.contains('chat-session-reference__at')
        && children[1]?.classList.contains('chat-session-reference__icon')
        && children[2]?.classList.contains('chat-session-reference__label');
    })).toBe(true);
    await expect(targetReference.locator('svg.chat-session-reference__icon')).toHaveClass(/lucide-message-circle-more/);
    const referenceLabel = targetReference.locator('.chat-session-reference__label');
    await expect(referenceLabel).toHaveCSS('background-size', '0% 1.25px');
    await targetReference.hover();
    await expect(referenceLabel).toHaveCSS('background-size', '100% 1.25px');
    const lightReferenceColor = await targetReference.evaluate(el => getComputedStyle(el).color);
    await page.evaluate(() => {
      document.documentElement.setAttribute('data-custom-accent', '');
      document.documentElement.style.setProperty('--appearance-source', '#18b98b');
    });
    await expect.poll(() => targetReference.evaluate(el => getComputedStyle(el).color)).not.toBe(lightReferenceColor);
    await page.evaluate(() => {
      document.documentElement.removeAttribute('data-custom-accent');
      document.documentElement.style.removeProperty('--appearance-source');
    });
    await page.evaluate(() => document.documentElement.classList.add('dark'));
    const darkReferenceColor = await targetReference.evaluate(el => getComputedStyle(el).color);
    expect(darkReferenceColor).not.toBe(lightReferenceColor);
    await page.evaluate(() => document.documentElement.classList.remove('dark'));
    await expect(page.getByTestId('session-reference-reads')).toContainText('20 messages');
    const editor = page.getByTestId('chat-composer-input');
    await page.getByTestId(`sidebar-session-drag-${TARGET}`).dragTo(page.getByTestId('chat-composer-shell'));
    await expect(editor).toHaveValue(`${TARGET_ID} `);
    await editor.fill(TARGET_ID);
    await page.getByTestId('composer-show-link-card').click();
    const draftReference = page.getByTestId('composer-standalone-link');
    await expect(draftReference).toBeFocused();
    await expect(draftReference).toContainText('Login and permission boundaries');
    await expect(draftReference.locator('.composer-session-reference')).toHaveCSS('outline-style', 'none');
    await expect(draftReference.locator('.composer-session-reference')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
    const draftLink = draftReference.getByRole('button', { name: /Open.*Login and permission boundaries/i });
    const lightDraftColor = await draftLink.evaluate(el => getComputedStyle(el).color);
    await page.evaluate(() => {
      document.documentElement.setAttribute('data-custom-accent', '');
      document.documentElement.style.setProperty('--appearance-source', '#18b98b');
    });
    await expect.poll(() => draftLink.evaluate(el => getComputedStyle(el).color)).not.toBe(lightDraftColor);
    await page.evaluate(() => {
      document.documentElement.removeAttribute('data-custom-accent');
      document.documentElement.style.removeProperty('--appearance-source');
    });
    await page.evaluate(() => document.documentElement.classList.add('dark'));
    const darkDraftColor = await draftLink.evaluate(el => getComputedStyle(el).color);
    expect(darkDraftColor).not.toBe(lightDraftColor);
    await page.evaluate(() => document.documentElement.classList.remove('dark'));
    await page.keyboard.press('Tab');
    await expect(draftLink).toBeFocused();
    await expect(draftLink).toHaveCSS('outline-style', 'solid');
    await expect(draftLink.locator('.chat-session-reference__label')).toHaveCSS('background-size', '100% 1.25px');
    await page.getByTestId('composer-edit-link').click();
    await expect(editor).toHaveValue(TARGET_ID);
    await editor.fill('Keep this unsent draft');
    await page.getByRole('button', { name: /Open.*Login and permission boundaries/i }).click();
    await expect(page.getByTestId('session-reference-active')).toBeVisible();
    await expect(page.getByText('Keep the draft after signing in again.')).toBeVisible();
    await page.getByRole('button', { name: /Open.*Earlier navigation design/i }).click();
    await expect(page.getByTestId('session-reference-page')).toHaveAttribute('data-state', 'archived');
    await page.getByTestId('session-reference-back').click();
    await expect(page.getByText('Keep the draft after signing in again.')).toBeVisible();
    await expect(page.getByTestId('session-reference-back')).toHaveText('Back to source conversation');
    await page.getByTestId('session-reference-back').click();
    await expect(editor).toHaveValue('Keep this unsent draft');
    await page.getByRole('button', { name: /Open.*Earlier navigation design/i }).click();
    const detail = page.getByTestId('session-reference-page');
    await expect(detail).toHaveAttribute('data-state', 'archived');
    await expect(detail.getByText('What should an archived conversation show?')).toHaveCount(0);
    const preview = page.getByTestId('session-reference-history');
    await expect(preview.getByTestId('chat-user-message-bubble')).toHaveCount(1);
    const historyToggle = page.getByTestId('session-reference-history-toggle');
    await expect(historyToggle).toHaveAttribute('aria-expanded', 'false');
    await historyToggle.focus();
    await page.keyboard.press('Enter');
    await expect(historyToggle).toHaveAttribute('aria-expanded', 'true');
    await expect(preview.getByTestId('chat-user-message-bubble')).toHaveCount(2);
    await expect(preview.locator('ul li')).toHaveCount(3);
    await expect(preview.locator('blockquote')).toHaveText('Reading the archive keeps its original state.');
    await expect(preview.locator('pre')).toContainText('archived: true');
    await historyToggle.click();
    await expect(preview.getByTestId('chat-user-message-bubble')).toHaveCount(1);
    const identity = detail.locator('.session-reference-identity');
    await expect(identity.locator('code')).toBeHidden();
    await identity.locator('summary').focus();
    await page.keyboard.press('Enter');
    await expect(identity.locator('code')).toHaveText(ARCHIVE);
    await page.keyboard.press('Enter');
    await detail.getByRole('heading', { level: 1 }).click();
    await expect(page.getByTestId('chat-composer-input')).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('archive-light.png'), animations: 'disabled' });
    await page.evaluate(() => document.documentElement.classList.add('dark'));
    await page.evaluate(async () => {
      await Promise.all(document.getAnimations().filter(animation => animation.effect?.getComputedTiming().iterations !== Infinity).map(animation => animation.finished.catch(() => {})));
    });
    await page.screenshot({ path: testInfo.outputPath('archive-dark.png'), animations: 'disabled' });
    await page.setViewportSize({ width: 375, height: 812 });
    await page.screenshot({ path: testInfo.outputPath('archive-narrow.png'), animations: 'disabled' });
    expect(await detail.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    expect(await preview.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await page.evaluate(() => document.documentElement.classList.remove('dark'));
    await page.screenshot({ path: testInfo.outputPath('archive-narrow-light.png'), animations: 'disabled' });
    await page.getByTestId('session-reference-restore').click();
    await expect(page.getByRole('alert')).toContainText('could not be unarchived');
    await page.getByTestId('session-reference-restore').click();
    await expect(page.getByTestId('session-reference-active')).toBeVisible();
    await page.getByTestId('session-reference-back').click();
    await page.getByRole('button', { name: /Open.*Conversation not found/i }).click();
    await expect(detail).toHaveAttribute('data-state', 'missing');
    await expect(page.getByTestId('session-reference-restore')).toHaveCount(0);
    await expect(page.getByTestId('session-reference-history')).toHaveCount(0);
    await expect(detail.getByRole('heading', { level: 1 })).toHaveText('Conversation not found');
    await expect(detail.getByRole('button')).toHaveCount(1);
    await page.screenshot({ path: testInfo.outputPath('missing-narrow.png'), animations: 'disabled' });
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.screenshot({ path: testInfo.outputPath('missing-light.png'), animations: 'disabled' });
    await page.evaluate(() => document.documentElement.classList.add('dark'));
    await page.screenshot({ path: testInfo.outputPath('missing-dark.png'), animations: 'disabled' });
    await page.getByTestId('session-reference-back').click();
    await expect(editor).toHaveValue('Keep this unsent draft');
  } finally { await closeElectronApp(app); }
});
