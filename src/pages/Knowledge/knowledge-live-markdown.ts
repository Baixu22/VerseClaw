import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkFrontmatter from 'remark-frontmatter';

export type LiveBlockKind =
  | 'heading'
  | 'paragraph'
  | 'list'
  | 'code'
  | 'blockquote'
  | 'table'
  | 'thematicBreak'
  | 'yaml'
  | 'toml'
  | 'html'
  | 'other';

export interface LiveMarkdownBlock {
  index: number;
  kind: LiveBlockKind;
  raw: string;
  trailing: string;
  startOffset: number;
  endOffset: number;
  startLine: number;
  headingDepth?: number;
  headingText?: string;
  codeLang?: string;
}

export interface ParsedLiveMarkdown {
  leading: string;
  blocks: LiveMarkdownBlock[];
}

export interface DocumentOutlineItem {
  id: string;
  level: 1 | 2 | 3;
  text: string;
  blockIndex: number | 'title';
  line: number;
}

export type InlineMarkdownFormat = 'bold' | 'italic' | 'code' | 'link';

export type SlashBlockKind = 'h2' | 'h3' | 'bullet' | 'task' | 'code' | 'quote' | 'table' | 'divider';

interface MdastNode {
  type: string;
  depth?: number;
  lang?: string | null;
  value?: string;
  children?: MdastNode[];
  position?: {
    start?: { line?: number; offset?: number };
    end?: { line?: number; offset?: number };
  };
}

const markdownParser = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkFrontmatter, ['yaml', 'toml']);

const KNOWN_KINDS = new Set<LiveBlockKind>([
  'heading',
  'paragraph',
  'list',
  'code',
  'blockquote',
  'table',
  'thematicBreak',
  'yaml',
  'toml',
  'html',
]);

function plainTextFromNode(node: MdastNode): string {
  if (typeof node.value === 'string') return node.value;
  if (!Array.isArray(node.children)) return '';
  return node.children.map(plainTextFromNode).join('');
}

function normalizeKind(type: string): LiveBlockKind {
  return KNOWN_KINDS.has(type as LiveBlockKind) ? (type as LiveBlockKind) : 'other';
}

/**
 * Slices a Markdown document into contiguous top-level blocks using exact AST offsets.
 * Preserves all inter-block separators so `leading + blocks.map(b => b.raw + b.trailing).join('') === source`.
 */
export function parseLiveMarkdownBlocks(source: string): ParsedLiveMarkdown {
  if (!source.trim()) {
    return {
      leading: '',
      blocks: [
        {
          index: 0,
          kind: 'paragraph',
          raw: source,
          trailing: '',
          startOffset: 0,
          endOffset: source.length,
          startLine: 1,
        },
      ],
    };
  }

  const tree = markdownParser.parse(source) as MdastNode;
  const children = (tree.children ?? []).filter(
    (node) => typeof node.position?.start?.offset === 'number' && typeof node.position?.end?.offset === 'number',
  );

  if (children.length === 0) {
    return {
      leading: '',
      blocks: [
        {
          index: 0,
          kind: 'paragraph',
          raw: source,
          trailing: '',
          startOffset: 0,
          endOffset: source.length,
          startLine: 1,
        },
      ],
    };
  }

  const firstStart = children[0].position!.start!.offset!;
  const leading = source.slice(0, firstStart);
  const blocks: LiveMarkdownBlock[] = children.map((node, index) => {
    const startOffset = node.position!.start!.offset!;
    const endOffset = node.position!.end!.offset!;
    const nextStart = index + 1 < children.length ? children[index + 1].position!.start!.offset! : source.length;
    const kind = normalizeKind(node.type);
    const headingText = kind === 'heading' ? plainTextFromNode(node).trim() : undefined;
    return {
      index,
      kind,
      raw: source.slice(startOffset, endOffset),
      trailing: source.slice(endOffset, nextStart),
      startOffset,
      endOffset,
      startLine: node.position?.start?.line ?? index + 1,
      ...(kind === 'heading' && typeof node.depth === 'number' ? { headingDepth: node.depth, headingText } : {}),
      ...(kind === 'code' && node.lang ? { codeLang: node.lang } : {}),
    };
  });

  return { leading, blocks };
}

export function updateLiveMarkdownBlock(parsed: ParsedLiveMarkdown, blockIndex: number, nextRaw: string): string {
  return (
    parsed.leading +
    parsed.blocks
      .map((block, index) => {
        const raw = index === blockIndex ? nextRaw : block.raw;
        return raw + block.trailing;
      })
      .join('')
  );
}

export function removeEmptyLiveMarkdownBlock(parsed: ParsedLiveMarkdown, blockIndex: number): string {
  if (parsed.blocks.length <= 1) return '';
  const remaining = parsed.blocks.filter((_, index) => index !== blockIndex);
  return (
    parsed.leading +
    remaining
      .map((block, idx) => {
        const trailing = idx === remaining.length - 1 ? block.trailing.replace(/(?:\r?\n)+$/u, '') : block.trailing || '\n\n';
        return block.raw + trailing;
      })
      .join('')
  );
}

export function extractDocumentOutline(title: string, parsed: ParsedLiveMarkdown): DocumentOutlineItem[] {
  const items: DocumentOutlineItem[] = [];
  const trimmedTitle = title.trim();
  if (trimmedTitle) {
    items.push({
      id: 'outline-title',
      level: 1,
      text: trimmedTitle,
      blockIndex: 'title',
      line: 1,
    });
  }
  for (const block of parsed.blocks) {
    if (block.kind === 'heading' && block.headingText && block.headingDepth && block.headingDepth <= 3) {
      const level = (block.headingDepth === 1 ? 2 : block.headingDepth) as 1 | 2 | 3;
      items.push({
        id: `outline-block-${block.index}`,
        level,
        text: block.headingText,
        blockIndex: block.index,
        line: block.startLine + (trimmedTitle ? 2 : 0),
      });
    }
  }
  return items;
}

export function toggleMarkdownTaskItem(blockRaw: string, taskOrdinal: number): string {
  let seen = 0;
  return blockRaw.replace(/^([ \t]*(?:[-*+]|\d+[.)])[ \t]+\[)([ xX])(\])/gmu, (full, prefix: string, mark: string, suffix: string) => {
    if (seen !== taskOrdinal) {
      seen += 1;
      return full;
    }
    seen += 1;
    const nextMark = mark === ' ' ? 'x' : ' ';
    return `${prefix}${nextMark}${suffix}`;
  });
}

export function applyMarkdownInlineFormat(
  value: string,
  selectionStart: number,
  selectionEnd: number,
  format: InlineMarkdownFormat,
): { value: string; selectionStart: number; selectionEnd: number } {
  const start = Math.max(0, Math.min(selectionStart, selectionEnd));
  const end = Math.min(value.length, Math.max(selectionStart, selectionEnd));
  const selected = value.slice(start, end);
  const before = value.slice(0, start);
  const after = value.slice(end);

  if (format === 'link') {
    const label = selected || 'link';
    const inserted = `[${label}](https://)`;
    const urlStart = start + label.length + 3;
    const urlEnd = urlStart + 8;
    return {
      value: before + inserted + after,
      selectionStart: urlStart,
      selectionEnd: urlEnd,
    };
  }

  const wrapper = format === 'bold' ? '**' : format === 'italic' ? '*' : '`';
  if (
    before.endsWith(wrapper) &&
    after.startsWith(wrapper) &&
    (format !== 'italic' || (!before.endsWith('**') && !after.startsWith('**')))
  ) {
    return {
      value: before.slice(0, before.length - wrapper.length) + selected + after.slice(wrapper.length),
      selectionStart: start - wrapper.length,
      selectionEnd: end - wrapper.length,
    };
  }

  return {
    value: before + wrapper + selected + wrapper + after,
    selectionStart: start + wrapper.length,
    selectionEnd: end + wrapper.length,
  };
}

export function slashSnippetFor(kind: SlashBlockKind): { snippet: string; cursorOffset: number } {
  switch (kind) {
    case 'h2':
      return { snippet: '## ', cursorOffset: 3 };
    case 'h3':
      return { snippet: '### ', cursorOffset: 4 };
    case 'bullet':
      return { snippet: '- ', cursorOffset: 2 };
    case 'task':
      return { snippet: '- [ ] ', cursorOffset: 6 };
    case 'code':
      return { snippet: '```ts\n\n```', cursorOffset: 6 };
    case 'quote':
      return { snippet: '> ', cursorOffset: 2 };
    case 'table':
      return { snippet: '| Column | Detail |\n| --- | --- |\n|  |  |', cursorOffset: 33 };
    case 'divider':
      return { snippet: '---', cursorOffset: 3 };
  }
}

export function blockSyntaxBadge(block: LiveMarkdownBlock): string {
  switch (block.kind) {
    case 'heading':
      return `H${block.headingDepth ?? 2}`;
    case 'code':
      return block.codeLang ? `Code · ${block.codeLang}` : 'Code';
    case 'list':
      return /^\s*(?:[-*+]|\d+[.)])\s+\[[ xX]\]/mu.test(block.raw) ? 'Task' : 'List';
    case 'blockquote':
      return 'Quote';
    case 'table':
      return 'Table';
    case 'yaml':
    case 'toml':
      return 'Frontmatter';
    case 'thematicBreak':
      return 'Rule';
    default:
      return 'MD';
  }
}
