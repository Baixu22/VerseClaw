import { unified } from 'unified';
import remarkParse from 'remark-parse';

const CJK_CHAR_RE = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\uac00-\ud7af]/;
const IDENTIFIER_HINT_RE = /[\d_-]/;

const markdownParser = unified().use(remarkParse).freeze();

type MdastNodeLike = {
  type?: string;
  children?: MdastNodeLike[];
  position?: {
    start?: { offset?: number };
    end?: { offset?: number };
  };
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Strips all CommonMark code blocks (`type === 'code'`, including fenced blocks
 * inside blockquotes/lists, 4+ backtick/tilde fences, unclosed streaming fences,
 * and indented code blocks) while keeping prose and inline code intact.
 */
export function stripFencedCodeBlocks(rawText: string): string {
  if (!rawText) return '';
  const root = markdownParser.parse(rawText) as unknown as MdastNodeLike;
  const ranges: Array<[number, number]> = [];
  const visit = (node: MdastNodeLike) => {
    if (node.type === 'code') {
      const start = node.position?.start?.offset;
      const end = node.position?.end?.offset;
      if (typeof start === 'number' && typeof end === 'number' && end > start) {
        ranges.push([start, end]);
      }
      return;
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) {
        visit(child);
      }
    }
  };
  visit(root);
  if (ranges.length === 0) return rawText;

  ranges.sort((a, b) => a[0] - b[0]);
  let result = '';
  let cursor = 0;
  for (const [start, end] of ranges) {
    if (start > cursor) {
      result += rawText.slice(cursor, start);
    }
    result += ' ';
    if (end > cursor) {
      cursor = end;
    }
  }
  if (cursor < rawText.length) {
    result += rawText.slice(cursor);
  }
  return result;
}

function hasExactSessionKey(text: string, key: string): boolean {
  const trimmed = key.trim();
  if (!trimmed) return false;
  const pattern = new RegExp(`(?<![A-Za-z0-9:_-])${escapeRegExp(trimmed)}(?![A-Za-z0-9:_-])`);
  return pattern.test(text);
}

function hasExplicitLabelMention(text: string, label: string): boolean {
  const escaped = escapeRegExp(label);
  const atMention = new RegExp(`(?<![\\p{L}\\p{N}_])@${escaped}(?![\\p{L}\\p{N}_])`, 'iu');
  if (atMention.test(text)) return true;

  const delimited = new RegExp(
    `(?:\`${escaped}\`|"${escaped}"|'${escaped}'|“${escaped}”|「${escaped}」|『${escaped}』|《${escaped}》|«${escaped}»)`,
    'iu',
  );
  return delimited.test(text);
}

function isSpecificEnoughForPlainProse(label: string): boolean {
  if (CJK_CHAR_RE.test(label)) {
    return label.length >= 3;
  }
  const words = label.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return label.length >= 5;
  }
  if (IDENTIFIER_HINT_RE.test(label)) {
    return label.length >= 4;
  }
  // Plain single non-CJK words (e.g. "Fix", "Test", "Status", "Review") are
  // common in ordinary prose and require an explicit @ or quoted mention.
  return false;
}

function hasPlainProseLabelMention(text: string, label: string): boolean {
  if (!isSpecificEnoughForPlainProse(label)) return false;
  const escaped = escapeRegExp(label);
  if (CJK_CHAR_RE.test(label)) {
    const prefix = /^[A-Za-z0-9_]/.test(label) ? '(?<![A-Za-z0-9_])' : '';
    const suffix = /[A-Za-z0-9_]$/.test(label) ? '(?![A-Za-z0-9_])' : '';
    return new RegExp(`${prefix}${escaped}${suffix}`, 'iu').test(text);
  }
  const bounded = new RegExp(`(?<![\\p{L}\\p{N}_])${escaped}(?![\\p{L}\\p{N}_])`, 'iu');
  return bounded.test(text);
}

/**
 * Matches child sessions genuinely referenced by an assistant message while
 * avoiding substring false positives on short/common titles or fenced code.
 */
export function matchReferencedChildSessions<T extends { key: string; label: string }>(
  rawText: string,
  childSessions: readonly T[],
): T[] {
  const prose = stripFencedCodeBlocks(rawText).trim();
  if (!prose || childSessions.length === 0) return [];

  const matched: T[] = [];
  const seen = new Set<string>();
  for (const child of childSessions) {
    if (seen.has(child.key)) continue;
    const label = child.label.trim();
    const isKeyMatch = hasExactSessionKey(prose, child.key);
    const isLabelMatch = label.length >= 2 && (
      hasExplicitLabelMention(prose, label)
      || hasPlainProseLabelMention(prose, label)
    );
    if (isKeyMatch || isLabelMatch) {
      seen.add(child.key);
      matched.push(child);
    }
  }
  return matched;
}
