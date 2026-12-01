import type { KnowledgeQuestionTarget, KnowledgeSourceRef } from '@shared/host-api/contract';
import type { KnowledgeChatContext } from '../Chat/KnowledgeChat';
import { asRecord, getLookup, getTitle } from './knowledge-view-utils';

type Kind = KnowledgeQuestionTarget['kind'];
export type ReadingChoice = { target: KnowledgeQuestionTarget; refs: KnowledgeSourceRef[]; label?: string; setId?: string | null };

export function openedPage(context: KnowledgeChatContext): KnowledgeSourceRef | undefined {
  const row = context.selectedRow;
  const page = context.selectedPage;
  const pin = page?.sourceRef ?? asRecord(page?.ownerSnapshot)?.source ?? row?.sourceRef;
  const lookup = context.editorSource || (row && getLookup(row));
  if (!lookup) return undefined;
  const revision = page?.revision ?? asRecord(page?.page)?.revision ?? row?.revision;
  const contentDigest = page?.contentDigest ?? asRecord(page?.page)?.contentDigest ?? row?.contentDigest;
  return { id: lookup, path: lookup, kind: 'wiki', label: context.editorTitle || (row && getTitle(row)) || lookup,
    ...(pin ? { sourceRef: pin as KnowledgeSourceRef['sourceRef'] } : {}),
    ...(typeof contentDigest === 'string' ? { contentDigest } : {}),
    ...(typeof revision === 'string' || typeof revision === 'number' ? { revision: String(revision) } : {}) };
}

export function readingChoices(context: KnowledgeChatContext): ReadingChoice[] {
  const choices: ReadingChoice[] = [];
  const page = openedPage(context) ?? (context.target?.kind === 'page' ? context.sourceRefs?.[0] : undefined);
  const saved = context.selectedPage;
  const savedText = saved?.content ?? saved?.body ?? asRecord(saved?.page)?.content;
  const legacyPage = page && !page.sourceRef && !page.revision && !page.contentDigest;
  const displayed = legacyPage && typeof savedText === 'string' ? { displayedText: savedText } : {};
  if (context.target?.kind === 'selection') {
    choices.push({ target: { ...context.target, ...displayed }, refs: page ? [page] : [] });
  }
  if (page) {
    choices.push({ target: { kind: 'page', ...displayed }, refs: [page], label: page.label || page.path || page.id });
  }
  if (context.sourceSetId || context.target?.kind === 'source-set' || context.sourceRefs?.length && context.target?.kind !== 'page') {
    choices.push({ target: { kind: 'source-set' }, refs: context.sourceRefs ?? [], setId: context.sourceSetId, label: context.sourceSetTitle });
  }
  choices.push({ target: { kind: 'project' }, refs: [] });
  return choices;
}

export function initialReadingKind(context: KnowledgeChatContext, choices: ReadingChoice[]): Kind | '' {
  if (context.target) return context.target.kind;
  return choices.length > 2 ? '' : choices[0].target.kind;
}

export function editorSelection(editor: HTMLTextAreaElement | null, preview: HTMLElement | null): string {
  const selection = preview?.ownerDocument.getSelection();
  if (preview && selection && selection.rangeCount === 1 && !selection.isCollapsed) {
    const range = selection.getRangeAt(0);
    if (preview.contains(range.commonAncestorContainer)) return range.toString();
  }
  return editor ? editor.value.slice(editor.selectionStart, editor.selectionEnd) : '';
}
