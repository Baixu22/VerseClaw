import { useDraftSessions } from './MessageReferences';
import { AssistantMarkdown } from './AssistantMarkdown';
import { resolveResidentTokenReference } from '@/lib/composer-references';
import { isSessionReferenceId } from '@shared/types/session-reference';

function isSingleCapsuleMessage(
  rawText: string,
  sessionIndex: ReturnType<typeof useDraftSessions>['index'],
  catalog: ReturnType<typeof useDraftSessions>['catalog'],
): boolean {
  const trimmed = rawText.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  if (/^https?:\/\/\S+$/i.test(trimmed)) return true;
  if (/^(?:github|repo):[\w-]+\/[\w.-]+$/i.test(trimmed)) return true;
  const sessionId = trimmed.replace(/^@?session:/i, '');
  if (sessionIndex.get(sessionId) || (!sessionIndex.has(sessionId) && isSessionReferenceId(sessionId))) {
    return Boolean(sessionIndex.get(sessionId) || trimmed.startsWith('agent:') || /^@?session:/i.test(trimmed));
  }
  if (resolveResidentTokenReference(trimmed, catalog)) return true;
  return false;
}

export function UserMessageBubble({ text, allowSidePreview = false }: { text: string; allowSidePreview?: boolean }) {
  const { index, catalog, open } = useDraftSessions();
  const rawTrimmed = text.trim();
  const isUrlOnly = /^https?:\/\/\S+$/i.test(rawTrimmed) || /^(?:github|repo):[\w-]+\/[\w.-]+$/i.test(rawTrimmed);
  const capsuleOnly = isUrlOnly || (Boolean(open) && isSingleCapsuleMessage(rawTrimmed, index, catalog));
  return (
    <div
      className={`chat-user-message-card relative min-w-0 max-w-full overflow-hidden text-left transition-colors duration-150${capsuleOnly ? ' chat-user-message-card--link-only' : ''}`}
      data-testid="chat-user-message-bubble"
    >
      <AssistantMarkdown
        text={text}
        isStreaming={false}
        allowSidePreview={allowSidePreview}
        showSourceSummary={false}
        messageCapsule={capsuleOnly}
      />
    </div>
  );
}
