import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Archive, ArrowLeft, ChevronDown, Loader2, LockKeyhole, MessageSquareOff, RefreshCw, RotateCcw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { AssistantMarkdown } from '@/components/assistant-render/AssistantMarkdown';
import { UserMessageBubble } from '@/components/assistant-render/UserMessageBubble';
import { hostApi } from '@/lib/host-api';
import { activateWorkspaceScopedSession, saveCurrentWorkspaceSessionView } from '@/lib/workspace-session';
import { useWorkspacesStore } from '@/stores/workspaces';
import { sessionReferenceUrl } from '@/lib/session-reference-client';
import { useChatStore } from '@/stores/chat';
import { sessionReferenceCacheKey, type SessionReference } from '@shared/types/session-reference';
import type { RawMessage } from '@shared/chat/types';
import { extractText } from './message-utils';
import { maskChatSecrets } from '@/lib/chat-display-text';

export type SessionReferenceOrigin = { url: string; sessionKey: string; workspaceId: string | null; generation?: string; parent?: SessionReferenceOrigin };

/** The URL remains addressable while active, archived, restoring, unavailable or deleted. */
export function SessionReferencePage({ children }: { children: ReactNode }) {
  const { t, i18n } = useTranslation('chat');
  const location = useLocation();
  const navigate = useNavigate();
  const query = new URLSearchParams(location.search);
  const reference = query.get('session');
  const generation = query.get('generation') || undefined;
  const origin = (location.state as { sessionReferenceOrigin?: SessionReferenceOrigin } | null)?.sessionReferenceOrigin;
  const [refresh, setRefresh] = useState(0);
  const [result, setResult] = useState<{ key: string; reference: SessionReference; messages?: RawMessage[]; ready?: boolean }>();
  const [restoreState, setRestoreState] = useState<{ key: string; status: 'pending' | 'failed' }>();
  const [expandedHistoryKey, setExpandedHistoryKey] = useState<string>();
  const key = sessionReferenceCacheKey({ reference: reference ?? '', expectedSessionGeneration: generation });
  const currentKey = useRef(key);
  currentKey.current = key;
  const liveGeneration = useChatStore(state => state.sessions.find(session => session.key === result?.reference.sessionKey)?.sessionId);
  useEffect(() => {
    if (!reference) return;
    let current = true;
    void (async () => {
      try {
        const resolved = await hostApi.sessions.resolveReference({ reference, expectedSessionGeneration: generation, includeHistory: true });
        if (!current) return;
        if (resolved.reference.status === 'active' && resolved.reference.sessionKey) {
          if (resolved.reference.workspaceId && !useWorkspacesStore.getState().profiles.some(profile => profile.id === resolved.reference.workspaceId)) await useWorkspacesStore.getState().fetchWorkspaces();
          const activated = await activateWorkspaceScopedSession(resolved.reference.workspaceId ?? null, resolved.reference.sessionKey, () => current);
          if (!current) return;
          if (!activated) throw new Error('Session activation changed');
          setResult({ key, reference: resolved.reference, ready: true });
        } else setResult({ key, reference: resolved.reference, messages: resolved.messages });
      } catch { if (current) setResult({ key, reference: { reference, status: 'unavailable' } }); }
    })();
    return () => { current = false; };
  }, [reference, generation, key, refresh, liveGeneration]);

  if (!reference) return <>{children}</>;
  const value = result?.key === key ? result : undefined;
  const pendingRestore = restoreState?.key === key && restoreState.status === 'pending';
  const restoreFailed = restoreState?.key === key && restoreState.status === 'failed';
  const goBack = async () => {
    await saveCurrentWorkspaceSessionView();
    if (origin && origin.url.includes('session=')) { navigate(origin.url, { replace: true, state: { sessionReferenceOrigin: origin.parent } }); return; }
    if (origin) {
      const source = await hostApi.sessions.resolveReference({ reference: origin.sessionKey, expectedSessionGeneration: origin.generation });
      if (source.reference.status === 'active' && source.reference.sessionKey) {
        await activateWorkspaceScopedSession(origin.workspaceId, source.reference.sessionKey);
      } else {
        navigate(sessionReferenceUrl({ reference: origin.sessionKey, expectedSessionGeneration: origin.generation }), { replace: true });
        return;
      }
    }
    navigate(origin?.url || '/', { replace: true });
  };
  const restore = async () => {
    const target = value?.reference;
    if (!target?.sessionKey || pendingRestore) return;
    setRestoreState({ key, status: 'pending' });
    try {
      // Re-resolve the pinned generation immediately before the lifecycle mutation.
      const check = await hostApi.sessions.resolveReference({ reference: target.sessionKey, expectedSessionGeneration: target.sessionGeneration });
      if (check.reference.status !== 'archived') throw new Error('Archive state changed');
      const restored = await hostApi.sessions.restore({ id: target.sessionKey, expectedSessionGeneration: target.sessionGeneration });
      if (!restored.success) throw new Error('Restore not committed');
      await useChatStore.getState().loadSessions({ force: true });
      if (currentKey.current !== key) return;
      setRestoreState(undefined);
      setRefresh(value => value + 1);
    } catch { if (currentKey.current === key) setRestoreState({ key, status: 'failed' }); }
  };
  const back = <Button variant="ghost" size="sm" className="gap-2" onClick={() => void goBack()} data-testid="session-reference-back">
    <ArrowLeft aria-hidden="true" className="h-4 w-4" />{t(origin ? 'sessionReference.back' : 'sessionReference.backToChat')}
  </Button>;
  if (value?.ready) return <div className="flex h-full min-h-0 flex-col" data-testid="session-reference-active">
    <div className="no-drag relative z-20 shrink-0 border-b border-border bg-background px-4 py-1">{back}</div><div className="relative isolate min-h-0 flex-1 overflow-hidden">{children}</div>
  </div>;
  const status = value?.reference.status;
  const archived = status === 'archived';
  if (status === 'missing') return <div className="session-reference-page" data-testid="session-reference-page" data-state="missing">
    <main className="session-reference-missing">
      <span className="session-reference-missing-icon"><MessageSquareOff aria-hidden="true" className="h-6 w-6" /></span>
      <h1 className="font-serif font-normal tracking-tight">{t('sessionReference.missing')}</h1>
      <p>{t('sessionReference.missingHint')}</p>
      <Button className="gap-2" onClick={() => void goBack()} data-testid="session-reference-back"><ArrowLeft aria-hidden="true" className="h-4 w-4" />{t(origin ? 'sessionReference.back' : 'sessionReference.backToChat')}</Button>
    </main>
  </div>;
  const title = maskChatSecrets(archived ? value?.reference.title || t('sessionReference.untitled') : t(`sessionReference.${status || 'loading'}`));
  const Icon = archived ? Archive : RefreshCw;
  const messages = (value?.messages ?? [])
    .filter(message => message.role === 'user' || message.role === 'assistant')
    .map(message => ({ message, text: extractText(message) }))
    .filter(({ text }) => text.trim());
  const expanded = expandedHistoryKey === key;
  const visibleMessages = expanded ? messages : messages.slice(-2);
  return <div className="session-reference-page" data-testid="session-reference-page" data-state={status ?? 'loading'}>
    <header className="no-drag">{back}</header>
    <main className="session-reference-detail">
      <div className="session-reference-heading">
        <div className="session-reference-overview">
          <div className="session-reference-state">
            {status ? <Icon aria-hidden="true" className="h-4 w-4" /> : <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin motion-reduce:animate-none" />}
            {archived && <>
              <span>{t('sessionReference.archived')}</span>
              {value?.reference.archivedAt && <time dateTime={new Date(value.reference.archivedAt).toISOString()}>
                {new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' }).format(value.reference.archivedAt)}
              </time>}
            </>}
          </div>
          <h1 className="font-serif font-normal tracking-tight">{title}</h1>
          {!archived && <p className="session-reference-description">{t('sessionReference.readHint')}</p>}
          <details className="session-reference-identity">
            <summary><ChevronDown aria-hidden="true" className="h-3.5 w-3.5" />{t('sessionReference.details')}</summary>
            <code>{reference}</code>
          </details>
        </div>
        {archived ? <Button onClick={() => void restore()} disabled={pendingRestore} className="session-reference-restore gap-2" data-testid="session-reference-restore">
          {pendingRestore ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin motion-reduce:animate-none" /> : <RotateCcw aria-hidden="true" className="h-4 w-4" />}
          {t(pendingRestore ? 'sessionReference.restoring' : 'sessionReference.restore')}
        </Button> : status && <Button variant="outline" onClick={() => setRefresh(value => value + 1)}>{t('sessionReference.retry')}</Button>}
      </div>
      {restoreFailed && <p role="alert" className="mt-4 text-sm text-red-700 dark:text-red-400">{t('sessionReference.restoreFailed')}</p>}
      {archived && <section className="session-reference-history" aria-labelledby="session-reference-history-title" data-testid="session-reference-history">
        <header className="session-reference-history-chrome">
          <h2 id="session-reference-history-title">{t('sessionReference.history')}</h2>
          <span><LockKeyhole aria-hidden="true" className="h-3 w-3" />{t('sessionReference.readOnly')}</span>
        </header>
        {messages.length > 0 ? <ol id="session-reference-messages" className="session-reference-messages">
          {visibleMessages.map(({ message, text }, index) => <li key={message.id ?? `${expanded ? 'expanded' : 'recent'}-${index}`} data-role={message.role}>
            <span className="sr-only">{t(message.role === 'user' ? 'sessionReference.you' : 'sessionReference.assistant')}</span>
            {message.role === 'user' ? <UserMessageBubble text={text} /> : <AssistantMarkdown text={text} isStreaming={false} />}
          </li>)}
        </ol> : <div className="session-reference-history-empty"><MessageSquareOff aria-hidden="true" className="h-6 w-6" /><p>{t('sessionReference.empty')}</p></div>}
        {messages.length > 2 && <button type="button" className="session-reference-history-toggle" aria-expanded={expanded} aria-controls="session-reference-messages" data-testid="session-reference-history-toggle" onClick={() => setExpandedHistoryKey(expanded ? undefined : key)}>
          {t(expanded ? 'sessionReference.collapseHistory' : 'sessionReference.expandHistory')}
          <ChevronDown aria-hidden="true" className={expanded ? 'h-3.5 w-3.5 rotate-180' : 'h-3.5 w-3.5'} />
        </button>}
      </section>}
    </main>
  </div>;
}
