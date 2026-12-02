export interface MarkdownTitleParts {
  title: string;
  before: string;
  after: string;
  beforeSeparator: string;
  afterSeparator: string;
  headingPrefix: string;
  headingSuffix: string;
  headingEnding: string;
  newline: string;
  hasHeading: boolean;
}

interface MarkdownLine {
  text: string;
  start: number;
  end: number;
  newline: string;
}

function markdownLines(body: string): MarkdownLine[] {
  const lines: MarkdownLine[] = [];
  let start = 0;
  while (start < body.length) {
    const newlineIndex = body.indexOf('\n', start);
    if (newlineIndex === -1) {
      lines.push({ text: body.slice(start), start, end: body.length, newline: '' });
      break;
    }
    const contentEnd = newlineIndex > start && body[newlineIndex - 1] === '\r' ? newlineIndex - 1 : newlineIndex;
    const end = newlineIndex + 1;
    lines.push({ text: body.slice(start, contentEnd), start, end, newline: body.slice(contentEnd, end) });
    start = end;
  }
  if (lines.length === 0) lines.push({ text: '', start: 0, end: 0, newline: '' });
  return lines;
}

function makeTitleParts(
  body: string,
  lines: MarkdownLine[],
  lineIndex: number,
  endOffset: number,
  title: string,
  titleStart: number,
  headingEnding: string,
  newline: string,
): MarkdownTitleParts {
  const line = lines[lineIndex];
  const beforeRaw = body.slice(0, line.start);
  const afterRaw = body.slice(endOffset);
  const beforeSeparator = /(?:\r\n|\n)+$/u.exec(beforeRaw)?.[0] ?? '';
  const afterSeparator = /^(?:\r\n|\n)+/u.exec(afterRaw)?.[0] ?? '';
  return {
    title,
    before: beforeRaw.slice(0, beforeRaw.length - beforeSeparator.length),
    after: afterRaw.slice(afterSeparator.length),
    beforeSeparator,
    afterSeparator,
    headingPrefix: line.text.slice(0, titleStart),
    headingSuffix: line.text.slice(titleStart + title.length),
    headingEnding,
    newline,
    hasHeading: true,
  };
}

export function splitMarkdownTitle(body: string): MarkdownTitleParts {
  const lines = markdownLines(body);
  const newline = lines.find((line) => line.newline)?.newline ?? '\n';
  let fence: string | null = null;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const fenceMatch = /^ {0,3}(\x60{3,}|~{3,})/u.exec(line.text);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (fence === null) fence = marker;
      else if (fence === marker) fence = null;
      continue;
    }
    if (fence !== null) continue;
    const atx = /^ {0,3}#(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/u.exec(line.text);
    if (atx) {
      const rawTitle = atx[1] ?? '';
      const title = rawTitle.trim();
      const marker = /^ {0,3}#[ \t]*/u.exec(line.text)?.[0] ?? '#';
      const titleStart = title
        ? marker.length + rawTitle.length - rawTitle.trimStart().length
        : marker.length;
      return makeTitleParts(body, lines, index, line.end, title, titleStart, line.newline, newline);
    }
    const next = lines[index + 1];
    if (line.text.trim() && !/^ {0,3}[>*+-]/u.test(line.text) && next && /^ {0,3}=+[ \t]*$/u.test(next.text)) {
      const title = line.text.trim();
      const titleStart = line.text.indexOf(title);
      return makeTitleParts(
        body,
        lines,
        index,
        next.end,
        title,
        titleStart,
        line.newline + next.text + next.newline,
        newline,
      );
    }
  }
  return {
    title: '',
    before: '',
    after: body,
    beforeSeparator: '',
    afterSeparator: '',
    headingPrefix: '# ',
    headingSuffix: '',
    headingEnding: '',
    newline,
    hasHeading: false,
  };
}

export function composeMarkdownTitle(
  parts: MarkdownTitleParts,
  updates: Partial<Pick<MarkdownTitleParts, 'title' | 'before' | 'after'>> = {},
): string {
  const title = updates.title ?? parts.title;
  const before = updates.before ?? parts.before;
  const after = updates.after ?? parts.after;
  let beforeSeparator = parts.beforeSeparator;
  let afterSeparator = parts.afterSeparator;
  let headingEnding = parts.headingEnding;

  if (before && !beforeSeparator) beforeSeparator = parts.newline + parts.newline;
  if (after && !headingEnding && !afterSeparator) headingEnding = parts.newline + parts.newline;
  else if (after && !headingEnding) headingEnding = parts.newline;
  else if (after && parts.hasHeading && /^ {0,3}#{1,6}[ \t]*$/u.test(parts.headingPrefix)
    && !afterSeparator && !/(?:\r\n|\n){2}$/u.test(headingEnding)) {
    headingEnding += parts.newline;
  }

  if (!parts.hasHeading) {
    headingEnding = after ? parts.newline : '';
    afterSeparator = after ? parts.newline : '';
  }

  return before + beforeSeparator + parts.headingPrefix + title + parts.headingSuffix + headingEnding + afterSeparator + after;
}

export function markdownTitle(body: string): string {
  return splitMarkdownTitle(body).title;
}
