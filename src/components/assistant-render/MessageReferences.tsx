import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { Archive, BookOpen, CircleSlash, MessageCircleMore } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { Element, Root, Text } from 'hast';
import type { ChatSession } from '@shared/chat/types';
import { maskChatSecrets } from '@/lib/chat-display-text';
import { collectDraftReferences } from '@/lib/composer-references';
import { useResolvedSessionReference } from '@/lib/session-reference-client';
import { isSessionReferenceId, SESSION_KEY_PATTERN, type SessionReferenceInput, type SessionReferenceReceipt } from '@shared/types/session-reference';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

type Reference = { key: string; label: string; generation?: string };
const emptyIndex = new Map<string, Reference | null>();
const ReferenceContext = createContext<{
  index: typeof emptyIndex;
  revision: string;
  open?: (key: string, reference?: SessionReferenceInput) => void;
  rememberSession: (id: string, reference: Reference) => void;
}>({ index: emptyIndex, revision: '', rememberSession: () => undefined });
const PinnedReferences = createContext<SessionReferenceReceipt[]>([]);

export function MessageReferenceScope({ references = [], children }: { references?: SessionReferenceReceipt[]; children: ReactNode }) {
  return <PinnedReferences.Provider value={references}>{children}</PinnedReferences.Provider>;
}

export function MessageReferenceProvider({ sessions, labels, open, children }: {
  sessions: ChatSession[]; labels: Record<string, string>; open: (key: string, reference?: SessionReferenceInput) => void; children: ReactNode;
}) {
  const [droppedReferences, setDroppedReferences] = useState<Map<string, Reference>>(() => new Map());
  const sessionIndex = useMemo(() => {
    const entries = new Map<string, Reference | null>();
    for (const session of sessions) {
      const ref = { key: session.key, generation: session.sessionId, label: maskChatSecrets(labels[session.key] || session.label || session.derivedTitle || session.displayName || session.key) };
      for (const id of new Set([session.key, session.sessionId])) {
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
  const value = useMemo(() => ({ index, open, revision, rememberSession }), [index, open, rememberSession, revision]);
  return <ReferenceContext.Provider value={value}>{children}</ReferenceContext.Provider>;
}

export function SessionReference({ id }: { id: string }) {
  const { index, open, revision } = useContext(ReferenceContext);
  const pins = useContext(PinnedReferences);
  const { t } = useTranslation('chat');
  const local = index.get(id);
  const pin = pins.find(ref => ref.reference === id || ref.sessionKey === id || ref.expectedSessionGeneration === id || ref.sessionGeneration === id);
  const input = { reference: pin?.reference ?? local?.key ?? id,
    expectedSessionGeneration: pin?.expectedSessionGeneration ?? pin?.sessionGeneration ?? local?.generation };
  const resolved = useResolvedSessionReference(input, revision, local ? { ...input, status: 'active', sessionKey: local.key,
    sessionGeneration: local.generation, title: local.label } : undefined);
  if (!open || (resolved?.status === 'missing' && !pin && !local && !SESSION_KEY_PATTERN.test(id))) return <>{id}</>;
  const status = resolved?.status;
  const name = maskChatSecrets(status === 'active' || status === 'archived' || (status === 'unavailable' && local) ? resolved?.title || local?.label || t('sessionReference.untitled')
    : status ? t(`sessionReference.${status}`) : id);
  const Icon = status === 'archived' ? Archive : status === 'missing' ? CircleSlash : MessageCircleMore;
  const target = resolved?.sessionKey ?? input.reference;
  return <Tooltip><TooltipTrigger asChild><button type="button" className="chat-session-reference" data-state={status ?? 'loading'}
    aria-label={t('markdown.openSession', { name })} onClick={() => open(target, {
      reference: target, expectedSessionGeneration: input.expectedSessionGeneration ?? resolved?.sessionGeneration,
    })}>
    <b className="chat-session-reference__at" aria-hidden="true">@</b>
    <Icon className="chat-session-reference__icon" aria-hidden="true" size={14} strokeWidth={1.9} />
    <span className="chat-session-reference__label">{name}</span>
    {status === 'archived' && <small>{t('sessionReference.archived')}</small>}
  </button></TooltipTrigger><TooltipContent className="max-w-xs break-all"><p>{name}</p><p className="font-mono text-xs">{maskChatSecrets(id)}</p></TooltipContent></Tooltip>;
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

// Transform prose after Markdown parsing so link targets, literal code and math keep their meaning.
function referenceNodes(value: string, index: typeof emptyIndex): (Element | Text)[] {
  const nodes: (Element | Text)[] = [];
  let end = 0;
  for (const match of value.matchAll(/[\w-]+(?:[.:/@#][\w-]+)*/g)) {
    const id = match[0];
    let element: Element;
    if (index.get(id) || (!index.has(id) && isSessionReferenceId(id))) {
      element = { type: 'element', tagName: 'button', properties: { dataSessionRef: id }, children: [] };
    } else {
      const explicitRepo = /^(?:github|repo):([\w-]+\/[\w.-]+)(?:#([1-9]\d*)|@([\da-f]{7,40}))?$/i.exec(id);
      const github = /^([\w-]+\/[\w.-]+)(?:#([1-9]\d*)|@([\da-f]{7,40}))$/i.exec(id);
      const bare = /^github\.com\/[\w-]+\/[\w.-]+(?:\/[\w./-]+)?$/i.test(id);
      const arxiv = /^arXiv:(\d{4}\.\d{4,5}(?:v\d+)?)$/i.exec(id);
      const cve = /^CVE-\d{4}-\d{4,7}$/i.test(id);
      if (!explicitRepo && !github && !bare && !arxiv && !cve) continue;
      const href = explicitRepo
        ? `https://github.com/${explicitRepo[1]}${explicitRepo[2] ? '/issues/' + explicitRepo[2] : explicitRepo[3] ? '/commit/' + explicitRepo[3] : ''}`
        : github
          ? `https://github.com/${github[1]}/${github[2] ? 'issues/' + github[2] : 'commit/' + github[3]}`
          : arxiv
            ? `https://arxiv.org/abs/${arxiv[1]}`
            : cve
              ? `https://nvd.nist.gov/vuln/detail/${id.toUpperCase()}`
              : 'https://' + id;
      element = { type: 'element', tagName: 'a', properties: { href }, children: [{ type: 'text', value: id }] };
    }
    if (end < match.index) nodes.push({ type: 'text', value: value.slice(end, match.index) });
    nodes.push(element);
    end = match.index + id.length;
  }
  if (end < value.length) nodes.push({ type: 'text', value: value.slice(end) });
  return nodes;
}

export function useMessageReferences() {
  const { index } = useContext(ReferenceContext);
  return useMemo(() => () => (tree: Root) => {
    function visit(parent: Root | Element) {
      for (let i = parent.children.length - 1; i >= 0; i--) {
        const child = parent.children[i];
        if (child.type === 'text') {
          if (parent.type === 'element' && parent.tagName === 'p' && parent.children.length === 1
            && /^\s*[\w-]+\/[\w.-]+\s*$/.test(child.value)) {
            const [reference] = collectDraftReferences(child.value, index);
            if (reference?.kind === 'repo') {
              parent.children[i] = { type: 'element', tagName: 'a', properties: { href: reference.target }, children: [child] };
              continue;
            }
          }
          const parts = referenceNodes(child.value, index);
          if (parts.some(part => part.type === 'element')) parent.children.splice(i, 1, ...parts);
        } else if (child.type === 'element' && child.tagName === 'code') {
          const literal = child.children[0];
          if (child.children.length === 1 && literal?.type === 'text' && (index.get(literal.value) || (!index.has(literal.value) && isSessionReferenceId(literal.value)))) {
            parent.children[i] = { type: 'element', tagName: 'button', properties: { dataSessionRef: literal.value }, children: [literal] };
          }
        } else if (child.type === 'element' && !['a', 'pre', 'math', 'svg'].includes(child.tagName)
          && !String(child.properties.className).includes('katex')) {
          visit(child);
        }
      }
    }
    visit(tree);
  }, [index]);
}
