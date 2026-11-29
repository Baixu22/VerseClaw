import { lexicalOverlapScore } from '../../openclaw_runtime/src/context-engine/source-set';
import type { KnowledgeQuestionTarget, KnowledgeSourceRef } from '../../shared/host-api/contract';

export function unavailableQuestionTarget(message: string) {
  return Object.assign(new Error(message), { code: 'KNOWLEDGE_TARGET_UNAVAILABLE', status: 422 });
}

export function validateQuestionTarget(target: KnowledgeQuestionTarget | undefined, refs: KnowledgeSourceRef[], setId?: string) {
  if (target === undefined) return;
  if (!target || typeof target !== 'object') throw Error('Invalid knowledge question scope');
  switch (target.kind) {
    case 'project':
      if (setId || refs.length) throw Error('Project scope conflicts with the selected sources');
      return;
    case 'source-set':
      if (!refs.length) throw unavailableQuestionTarget('The selected source set has no sources');
      return;
    case 'page':
    case 'selection':
      if (target.kind === 'selection' && (typeof target.text !== 'string' || !target.text.trim() || target.text.length > 16_000))
        throw Error('Invalid selected passage');
      if (setId || refs.length > 1 || (!refs.length && (target.kind === 'page' || target.displayedText !== undefined)))
        throw Error('Invalid document scope');
      if (target.displayedText !== undefined && (typeof target.displayedText !== 'string' || !target.displayedText.length || target.displayedText.length > 96_000))
        throw Error('Invalid displayed document');
      if (refs.length && !(refs[0].sourceRef || refs[0].revision || refs[0].contentDigest || target.displayedText))
        throw unavailableQuestionTarget('Reopen the document to bind the displayed version');
      return;
    default: throw Error('Unknown knowledge question scope');
  }
}

/** Offsets are UTF-16 positions in the user-selected string, independent of Wiki byte locators. */
export function excerptFromSelection(question: string, text: string) {
  let best: { text: string; start: number; end: number } | undefined;
  let score = 0;
  for (const match of text.matchAll(/[^\r\n]+/gu)) {
    const line = match[0];
    const relevance = lexicalOverlapScore(question, line);
    if (relevance <= score) continue;
    score = relevance;
    best = { text: line, start: match.index, end: match.index + line.length };
  }
  return best ?? { text, start: 0, end: text.length };
}
