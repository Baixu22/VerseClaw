import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import {
  Archive,
  ArrowUpRight,
  Blocks,
  BookOpen,
  Bot,
  CircleSlash,
  Clock3,
  Compass,
  ListTodo,
  MessageCircleMore,
  MessagesSquare,
  PanelRight,
  Radio,
  type LucideIcon,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Element, Root, Text } from 'hast';
import type { ChatSession } from '@shared/chat/types';
import { maskChatSecrets } from '@/lib/chat-display-text';
import {
  collectDraftReferences,
  resolveResidentTokenReference,
  type DraftReference,
  type DraftReferenceKind,
  type ResidentEntityCatalog,
} from '@/lib/composer-references';
import { useResolvedSessionReference } from '@/lib/session-reference-client';
import { cn } from '@/lib/utils';
import { isSessionReferenceId, SESSION_KEY_PATTERN, type SessionReferenceInput, type SessionReferenceReceipt } from '@shared/types/session-reference';
import { LinkHoverCard } from './WebsiteLink';

type Reference = { key: string; label: string; generation?: string };
const emptyIndex = new Map<string, Reference | null>();
const ReferenceContext = createContext<{
  index: typeof emptyIndex;
  revision: string;
  open?: (key: string, reference?: SessionReferenceInput) => void;
  openSession?: (key: string) => void;
  rememberSession: (id: string, reference: Reference) => void;
  catalog?: ResidentEntityCatalog;
  openResident?: (reference: DraftReference) => void;
}>({ index: emptyIndex, revision: '', rememberSession: () => undefined });
const PinnedReferences = createContext<SessionReferenceReceipt[]>([]);

export const RESIDENT_REFERENCE_ICONS: Record<
  Extract<DraftReferenceKind, 'session' | 'task' | 'agent' | 'knowledge' | 'mcp' | 'cron' | 'channel' | 'panel' | 'route'>,
  LucideIcon
> = {
  session: MessagesSquare,
  task: ListTodo,
  agent: Bot,
  knowledge: BookOpen,
  mcp: Blocks,
  cron: Clock3,
  channel: Radio,
  panel: PanelRight,
  route: Compass,
};

export function formatResidentReferenceLabel(
  reference: DraftReference,
  t: (key: string, options?: Record<string, unknown>) => string,
): string {
  if (reference.kind === 'route' && reference.detail) {
    const translated = t(`composer.residentRoutes.${reference.detail}`, { defaultValue: '' });
    if (translated) return translated;
  }
  if (reference.kind === 'panel') {
    const translated = t(`composer.residentPanels.${reference.target}`, { defaultValue: '' });
    if (translated) return translated;
  }
  if (reference.kind === 'agent' && reference.target === 'knowledge-bot') {
    const translated = t('composer.residentTargets.knowledgeBot', { defaultValue: '' });
    if (translated) return translated;
  }
  return reference.label;
}

export function MessageReferenceScope({ references = [], children }: { references?: SessionReferenceReceipt[]; children: ReactNode }) {
  return <PinnedReferences.Provider value={references}>{children}</PinnedReferences.Provider>;
}

export function MessageReferenceProvider({ sessions, labels, open, openSession, catalog, openResident, children }: {
  sessions: ChatSession[];
  labels: Record<string, string>;
  open: (key: string, reference?: SessionReferenceInput) => void;
  openSession?: (key: string) => void;
  catalog?: ResidentEntityCatalog;
  openResident?: (reference: DraftReference) => void;
  children: ReactNode;
}) {
  const [droppedReferences, setDroppedReferences] = useState<Map<string, Reference>>(() => new Map());
  const sessionIndex = useMemo(() => {
    const entries = new Map<string, Reference | null>();
    for (const session of sessions) {
      const label = maskChatSecrets(labels[session.key] || session.label || session.derivedTitle || session.displayName || session.key);
      const ref = { key: session.key, generation: session.sessionId, label };
      const mentionToken = label && !/\s/.test(label) ? `@${label}` : undefined;
      for (const id of new Set([session.key, session.sessionId, mentionToken])) {
        if (id) entries.set(id, entries.has(id) ? null : ref);
      }
    }
    return entries;
  }, [sessions, labels]);
  const rememberSession = useCallback((id: string, reference: Reference) => {
    setDroppedReferences(current => {
      const next = new Map(current);
      next.delete(id);
      next.set(id, reference);
      while (next.size > 32) next.delete(next.keys().next().value!);
      return next;
    });
  }, []);
  const index = useMemo(() => {
    const entries = new Map(sessionIndex);
    for (const [id, reference] of droppedReferences) {
      entries.set(id, reference);
    }
    return entries;
  }, [droppedReferences, sessionIndex]);
  const revision = JSON.stringify([
    sessions.map(session => [session.key, session.sessionId, labels[session.key] || session.label]),
    [...droppedReferences.keys()],
  ]);
  const value = useMemo(
    () => ({ index, open, openSession, revision, rememberSession, catalog, openResident }),
    [catalog, index, open, openResident, openSession, rememberSession, revision],
  );
  return <ReferenceContext.Provider value={value}>{children}</ReferenceContext.Provider>;
}

export function SessionReference({
  id,
  presentation = 'inline',
  hoverCard = true,
}: {
  id: string;
  presentation?: 'inline' | 'message-capsule';
  hoverCard?: boolean;
}) {
  const { index, open, revision } = useContext(ReferenceContext);
  const pins = useContext(PinnedReferences);
  const { t } = useTranslation('chat');
  const cleanId = id.replace(/^@?session:/i, '');
  const local = index.get(cleanId);
  const pin = pins.find(ref => ref.reference === cleanId || ref.sessionKey === cleanId || ref.expectedSessionGeneration === cleanId || ref.sessionGeneration === cleanId);
  const input = {
    reference: pin?.reference ?? local?.key ?? cleanId,
    expectedSessionGeneration: pin?.expectedSessionGeneration ?? pin?.sessionGeneration ?? local?.generation,
  };
  const resolved = useResolvedSessionReference(input, revision, local ? {
    ...input,
    status: 'active',
    sessionKey: local.key,
    sessionGeneration: local.generation,
    title: local.label,
  } : undefined);
  if (!open || (resolved?.status === 'missing' && !pin && !local && !SESSION_KEY_PATTERN.test(cleanId))) return <>{id}</>;
  const status = resolved?.status;
  const name = maskChatSecrets(
    status === 'active' || status === 'archived' || (status === 'unavailable' && local)
      ? resolved?.title || local?.label || t('sessionReference.untitled')
      : status
        ? t(`sessionReference.${status}`)
        : cleanId,
  );
  const Icon = status === 'archived' ? Archive : status === 'missing' ? CircleSlash : MessageCircleMore;
  const target = resolved?.sessionKey ?? input.reference;
  const maskedId = maskChatSecrets(cleanId);
  const title = name === cleanId ? name : `${name}\n${maskedId}`;
  const isCapsule = presentation === 'message-capsule';
  const sessionKindLabel = t('composer.draftKinds.session', { defaultValue: 'Session' });
  const handleOpen = () => open(target, {
    reference: target,
    expectedSessionGeneration: input.expectedSessionGeneration ?? resolved?.sessionGeneration,
  });

  const button = (
    <button
      type="button"
      className={cn('chat-session-reference', isCapsule && 'chat-session-reference--capsule')}
      data-state={status ?? 'loading'}
      title={title}
      aria-label={t('markdown.openSession', { name })}
      onClick={handleOpen}
    >
      {isCapsule ? (
        <>
          <span className="chat-website-icon" aria-hidden="true">
            <Icon aria-hidden="true" size={16} />
          </span>
          <span className="chat-website-link-text">
            <span className="chat-website-link-label">{name}</span>
            <span className="chat-website-link-detail">{sessionKindLabel}</span>
          </span>
          <ArrowUpRight aria-hidden="true" className="chat-website-link-go" />
        </>
      ) : (
        <>
          <b className="chat-session-reference__at" aria-hidden="true">@</b>
          <Icon className="chat-session-reference__icon" aria-hidden="true" size={14} strokeWidth={1.9} />
          <span className="chat-session-reference__label">{name}</span>
          {status === 'archived' && <small>{t('sessionReference.archived')}</small>}
        </>
      )}
    </button>
  );

  if (!hoverCard) return button;

  const statusText = status === 'archived'
    ? t('sessionReference.archived')
    : status === 'missing'
      ? t('sessionReference.missing')
      : undefined;

  return (
    <LinkHoverCard
      ariaLabel={t('markdown.openSession', { name })}
      siteIcon={<span className="chat-website-icon" aria-hidden="true"><MessagesSquare size={14} /></span>}
      siteLabel={sessionKindLabel}
      fallbackTitle={name}
      statusNode={statusText ? <span>{statusText}</span> : undefined}
      footerUrl={maskedId}
      fullUrlTitle={maskedId}
      copyValue={maskedId}
      onPrimaryOpen={handleOpen}
      primaryOpenLabel={t('markdown.openSession', { name })}
    >
      {button}
    </LinkHoverCard>
  );
}

export function SessionReferenceReads({ references }: { references?: SessionReferenceReceipt[] }) {
  const { t } = useTranslation('chat');
  if (!references?.length) return null;
  return <div className="chat-session-reference-reads" data-testid="session-reference-reads">
    {references.map((ref, index) => <details key={index}>
      <summary><BookOpen aria-hidden="true" size={13} /><span>{t(ref.readStatus === 'read' ? 'sessionReference.read' : 'sessionReference.readFailed')}
        {' · '}{maskChatSecrets(ref.title || t('sessionReference.untitled'))}
        {ref.readStatus === 'read' && <> · {t('sessionReference.count', { count: ref.messageCount ?? 0 })}{ref.truncated ? ' · ' + t('sessionReference.partial') : ''}</>}
      </span></summary>
      <p>{ref.readStatus === 'read' ? t('sessionReference.range') : t(`sessionReference.${ref.status === 'active' || ref.status === 'archived' ? 'unavailable' : ref.status}`)}</p>
      <code>{maskChatSecrets(ref.reference)}</code>
    </details>)}
  </div>;
}

export function useDraftSessions() {
  return useContext(ReferenceContext);
}

export function ResidentReferenceChip({
  reference,
  onActivate,
  presentation = 'inline',
}: {
  reference: DraftReference;
  onActivate?: (reference: DraftReference) => void;
  presentation?: 'inline' | 'message-capsule';
}) {
  const { t } = useTranslation('chat');
  const Icon = RESIDENT_REFERENCE_ICONS[reference.kind as keyof typeof RESIDENT_REFERENCE_ICONS] ?? Compass;
  const displayLabel = formatResidentReferenceLabel(reference, t);
  const kindLabel = t(`composer.draftKinds.${reference.kind}`, { defaultValue: reference.badge ?? reference.kind });
  const tooltip = [kindLabel, displayLabel, reference.sublabel && reference.sublabel !== displayLabel ? reference.sublabel : undefined]
    .filter(Boolean)
    .join(' · ');
  const isCapsule = presentation === 'message-capsule';

  const content = isCapsule ? (
    <>
      <span className="chat-website-icon" aria-hidden="true">
        <Icon aria-hidden="true" size={16} />
      </span>
      <span className="chat-website-link-text">
        <span className="chat-website-link-label">{displayLabel}</span>
        <span className="chat-website-link-detail">{kindLabel}</span>
      </span>
      {reference.statusTone && (
        <i className="chat-resident-status-dot" data-tone={reference.statusTone} aria-hidden="true" />
      )}
      <ArrowUpRight aria-hidden="true" className="chat-website-link-go" />
    </>
  ) : (
    <>
      <Icon aria-hidden="true" size={14} />
      <span className="chat-resident-reference__label">{displayLabel}</span>
      {reference.statusTone && (
        <i className="chat-resident-status-dot" data-tone={reference.statusTone} aria-hidden="true" />
      )}
    </>
  );

  const classes = cn('chat-resident-reference', isCapsule && 'chat-resident-reference--capsule');

  if (!onActivate) {
    return (
      <span
        className={classes}
        data-testid="chat-resident-reference"
        data-kind={reference.kind}
        title={tooltip}
      >
        {content}
      </span>
    );
  }
  return (
    <button
      type="button"
      className={classes}
      data-testid="chat-resident-reference"
      data-kind={reference.kind}
      title={tooltip}
      aria-label={`${kindLabel} · ${displayLabel}`}
      onClick={() => onActivate(reference)}
    >
      {content}
    </button>
  );
}

export function ResidentReference({
  token,
  presentation = 'inline',
}: {
  token: string;
  presentation?: 'inline' | 'message-capsule';
}) {
  const { catalog, openResident } = useContext(ReferenceContext);
  const resolved = resolveResidentTokenReference(token, catalog);
  if (!resolved) return <>{token}</>;
  return <ResidentReferenceChip reference={resolved} onActivate={openResident} presentation={presentation} />;
}

const PROSE_REFERENCE_PATTERN =
  /(?<![\w./:\\@-])\/(?:settings(?:\/[a-z-]+)?|knowledge|cron|inbox|task-ledger|observability|clawgraph|image-generation|system|code-review|browser)(?![\w./\\-])|(?<![\w./\\-])(?:@(?:知识库(?:助手|机器人|bot)?)(?=$|[\s.,;:!?，。；：！？）】》])|(?:@?(?:session|task|mcp|cron|channel|source-set)|@(?:agent|wiki|memory|set|panel|route)):[^\s<>"'`()[\]，。；、！？：）】》]+|#TF-\d{2,6}\b|@(?:kb|knowledge(?:-?bot)?|diff|review)\b|#[\w-]+|@[\w.-]+|[\w-]+(?:[.:/@#][\w-]+)*)/gi;

// Transform prose after Markdown parsing so link targets, literal code and math keep their meaning.
function referenceNodes(
  value: string,
  index: typeof emptyIndex,
  catalog?: ResidentEntityCatalog,
): (Element | Text)[] {
  const nodes: (Element | Text)[] = [];
  let end = 0;
  for (const match of value.matchAll(PROSE_REFERENCE_PATTERN)) {
    const id = match[0];
    const cleaned = id.replace(/[.,;:!?。，；：！？）】》]+$/, '');
    if (!cleaned) continue;
    const explicitSessionId = /^@?session:([^\s]+)$/i.exec(cleaned)?.[1];
    const sessionLookup = explicitSessionId ?? cleaned;
    let element: Element;
    if (index.get(sessionLookup) || (!index.has(sessionLookup) && (Boolean(explicitSessionId) || isSessionReferenceId(sessionLookup)))) {
      element = { type: 'element', tagName: 'button', properties: { dataSessionRef: sessionLookup }, children: [] };
    } else if (resolveResidentTokenReference(cleaned, catalog)) {
      element = { type: 'element', tagName: 'button', properties: { dataResidentRef: cleaned }, children: [] };
    } else {
      const explicitRepo = /^(?:github|repo):([\w-]+\/[\w.-]+)(?:#([1-9]\d*)|@([\da-f]{7,40}))?$/i.exec(cleaned);
      const github = /^([\w-]+\/[\w.-]+)(?:#([1-9]\d*)|@([\da-f]{7,40}))$/i.exec(cleaned);
      const bare = /^github\.com\/[\w-]+\/[\w.-]+(?:\/[\w./-]+)?$/i.test(cleaned);
      const arxiv = /^arXiv:(\d{4}\.\d{4,5}(?:v\d+)?)$/i.exec(cleaned);
      const cve = /^CVE-\d{4}-\d{4,7}$/i.test(cleaned);
      if (!explicitRepo && !github && !bare && !arxiv && !cve) continue;
      const href = explicitRepo
        ? `https://github.com/${explicitRepo[1]}${explicitRepo[2] ? '/issues/' + explicitRepo[2] : explicitRepo[3] ? '/commit/' + explicitRepo[3] : ''}`
        : github
          ? `https://github.com/${github[1]}/${github[2] ? 'issues/' + github[2] : 'commit/' + github[3]}`
          : arxiv
            ? `https://arxiv.org/abs/${arxiv[1]}`
            : cve
              ? `https://nvd.nist.gov/vuln/detail/${cleaned.toUpperCase()}`
              : 'https://' + cleaned;
      element = { type: 'element', tagName: 'a', properties: { href }, children: [{ type: 'text', value: cleaned }] };
    }
    if (end < match.index) nodes.push({ type: 'text', value: value.slice(end, match.index) });
    nodes.push(element);
    end = match.index + cleaned.length;
  }
  if (end < value.length) nodes.push({ type: 'text', value: value.slice(end) });
  return nodes;
}

export function useMessageReferences() {
  const { index, catalog } = useContext(ReferenceContext);
  return useMemo(() => () => (tree: Root) => {
    function visit(parent: Root | Element) {
      for (let i = parent.children.length - 1; i >= 0; i--) {
        const child = parent.children[i];
        if (child.type === 'text') {
          if (parent.type === 'element' && parent.tagName === 'p' && parent.children.length === 1
            && /^\s*[\w-]+\/[\w.-]+\s*$/.test(child.value)) {
            const [reference] = collectDraftReferences(child.value, index, catalog);
            if (reference?.kind === 'repo') {
              parent.children[i] = { type: 'element', tagName: 'a', properties: { href: reference.target }, children: [child] };
              continue;
            }
          }
          const parts = referenceNodes(child.value, index, catalog);
          if (parts.some(part => part.type === 'element')) parent.children.splice(i, 1, ...parts);
        } else if (child.type === 'element' && child.tagName === 'code') {
          const literal = child.children[0];
          if (child.children.length === 1 && literal?.type === 'text') {
            const explicitSessionId = /^@?session:([^\s]+)$/i.exec(literal.value)?.[1];
            const sessionLookup = explicitSessionId ?? literal.value;
            if (index.get(sessionLookup) || (!index.has(sessionLookup) && (Boolean(explicitSessionId) || isSessionReferenceId(sessionLookup)))) {
              parent.children[i] = { type: 'element', tagName: 'button', properties: { dataSessionRef: sessionLookup }, children: [literal] };
            } else if (resolveResidentTokenReference(literal.value, catalog)) {
              parent.children[i] = { type: 'element', tagName: 'button', properties: { dataResidentRef: literal.value }, children: [literal] };
            }
          }
        } else if (child.type === 'element' && !['a', 'pre', 'math', 'svg'].includes(child.tagName)
          && !String(child.properties.className).includes('katex')) {
          visit(child);
        }
      }
    }
    visit(tree);
  }, [index, catalog]);
}
