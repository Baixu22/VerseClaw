import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MutableRefObject,
  type ReactNode,
} from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Bold,
  CheckSquare,
  Code,
  Heading2,
  Heading3,
  Italic,
  Link2,
  List,
  Minus,
  PencilLine,
  Quote,
  Sparkles,
  Table2,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { KnowledgeEditorProperties } from './components/KnowledgeEditorProperties';
import {
  applyMarkdownInlineFormat,
  blockSyntaxBadge,
  parseLiveMarkdownBlocks,
  slashSnippetFor,
  toggleMarkdownTaskItem,
  updateLiveMarkdownBlock,
  type InlineMarkdownFormat,
  type LiveMarkdownBlock,
  type SlashBlockKind,
} from './knowledge-live-markdown';

interface SelectionPopoverState {
  scopeKey: string;
  kind: 'textarea' | 'rendered';
  text: string;
  top: number;
  left: number;
  blockIndex?: number;
}

const SLASH_ITEMS: Array<{
  kind: SlashBlockKind;
  icon: typeof Heading2;
  labelKey: string;
  shortcut: string;
}> = [
  { kind: 'h2', icon: Heading2, labelKey: 'workspace.slash.h2', shortcut: '##' },
  { kind: 'h3', icon: Heading3, labelKey: 'workspace.slash.h3', shortcut: '###' },
  { kind: 'bullet', icon: List, labelKey: 'workspace.slash.bullet', shortcut: '-' },
  { kind: 'task', icon: CheckSquare, labelKey: 'workspace.slash.task', shortcut: '[]' },
  { kind: 'code', icon: Code, labelKey: 'workspace.slash.code', shortcut: '```' },
  { kind: 'quote', icon: Quote, labelKey: 'workspace.slash.quote', shortcut: '>' },
  { kind: 'table', icon: Table2, labelKey: 'workspace.slash.table', shortcut: '||' },
  { kind: 'divider', icon: Minus, labelKey: 'workspace.slash.divider', shortcut: '---' },
];

function extractCodeLanguage(children: ReactNode): string | null {
  if (!children || typeof children !== 'object' || !('props' in children)) return null;
  const className = (children as { props?: { className?: string } }).props?.className ?? '';
  const match = /language-([\w-]+)/u.exec(className);
  return match ? match[1] : null;
}

function autoResizeTextarea(el: HTMLTextAreaElement | null) {
  if (!el) return;
  el.style.height = '0px';
  el.style.height = `${Math.max(28, el.scrollHeight)}px`;
}

export interface KnowledgeLiveCanvasProps {
  t: (key: string, options?: Record<string, unknown>) => string;
  documentKey: string;
  sourceMode: boolean;
  heading: string;
  titlePlaceholder: string;
  before: string;
  body: string;
  fullMarkdown: string;
  citedRangeLabel: string | null;
  onTitleChange: (title: string) => void;
  onBodyChange: (after: string) => void;
  onFullMarkdownChange: (markdown: string) => void;
  onAskSelection: (passage: string) => void;
  editorElementRef: MutableRefObject<HTMLTextAreaElement | null>;
  previewElementRef: MutableRefObject<HTMLDivElement | null>;
  activeSectionIndex?: number | 'title' | null;
}

export function KnowledgeLiveCanvas({
  t,
  documentKey,
  sourceMode,
  heading,
  titlePlaceholder,
  before,
  body,
  fullMarkdown,
  citedRangeLabel,
  onTitleChange,
  onBodyChange,
  onFullMarkdownChange,
  onAskSelection,
  editorElementRef,
  previewElementRef,
}: KnowledgeLiveCanvasProps) {
  const parsed = useMemo(() => parseLiveMarkdownBlocks(body), [body]);
  const isBlankBody = body.trim().length === 0;
  const [activeState, setActiveState] = useState<{ docKey: string; index: number | null }>(() => ({
    docKey: documentKey,
    index: isBlankBody ? 0 : null,
  }));

  const activeBlockIndex = useMemo(() => {
    if (sourceMode) return null;
    if (activeState.docKey !== documentKey) {
      return isBlankBody ? 0 : null;
    }
    if (activeState.index !== null && activeState.index >= parsed.blocks.length) {
      return parsed.blocks.length - 1;
    }
    return activeState.index;
  }, [activeState, documentKey, isBlankBody, parsed.blocks.length, sourceMode]);

  const setActiveBlockIndex = useCallback(
    (index: number | null) => {
      setActiveState({ docKey: documentKey, index });
    },
    [documentKey],
  );

  const canvasRootRef = useRef<HTMLDivElement | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const activeTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const pendingCursorRef = useRef<{ start: number; end: number } | null>(null);
  const [slashSelectedIndex, setSlashSelectedIndex] = useState(0);
  const [rawSelectionPopover, setSelectionPopover] = useState<SelectionPopoverState | null>(null);
  const selectionScopeKey = `${documentKey}:${sourceMode ? 'src' : 'live'}:${activeBlockIndex ?? 'none'}`;
  const selectionPopover =
    rawSelectionPopover?.scopeKey === selectionScopeKey ? rawSelectionPopover : null;

  const assignEditorRef = useCallback(
    (node: HTMLTextAreaElement | null) => {
      activeTextareaRef.current = node;
      editorElementRef.current = node;
      if (node) {
        autoResizeTextarea(node);
        if (pendingCursorRef.current) {
          const { start, end } = pendingCursorRef.current;
          pendingCursorRef.current = null;
          node.focus();
          node.setSelectionRange(start, end);
        }
      }
    },
    [editorElementRef],
  );

  useLayoutEffect(() => {
    autoResizeTextarea(activeTextareaRef.current);
  }, [body, fullMarkdown, activeBlockIndex, sourceMode]);

  // Slash menu triggers when the active block's content is `/` or `/<filter>` on a single line.
  const activeBlock: LiveMarkdownBlock | null =
    activeBlockIndex !== null ? (parsed.blocks[activeBlockIndex] ?? null) : null;
  const slashMatch = !sourceMode && activeBlock ? /^\/([\w-]*)$/u.exec(activeBlock.raw.trim()) : null;
  const slashQuery = slashMatch ? slashMatch[1].toLowerCase() : null;
  const filteredSlashItems = useMemo(() => {
    if (slashQuery === null) return [];
    if (!slashQuery) return SLASH_ITEMS;
    return SLASH_ITEMS.filter(
      (item) =>
        item.kind.includes(slashQuery) ||
        t(item.labelKey).toLowerCase().includes(slashQuery) ||
        item.shortcut.includes(slashQuery),
    );
  }, [slashQuery, t]);
  const slashMenuOpen = filteredSlashItems.length > 0;

  const applySlashCommand = useCallback(
    (kind: SlashBlockKind) => {
      if (activeBlockIndex === null) return;
      const { snippet, cursorOffset } = slashSnippetFor(kind);
      pendingCursorRef.current = { start: cursorOffset, end: cursorOffset };
      onBodyChange(updateLiveMarkdownBlock(parsed, activeBlockIndex, snippet));
      setSlashSelectedIndex(0);
    },
    [activeBlockIndex, onBodyChange, parsed],
  );

  const updateTextareaSelectionPopover = useCallback((textarea: HTMLTextAreaElement, blockIdx?: number) => {
    const start = textarea.selectionStart ?? 0;
    const end = textarea.selectionEnd ?? 0;
    if (start === end) {
      setSelectionPopover((prev) => (prev?.kind === 'textarea' ? null : prev));
      return;
    }
    const text = textarea.value.slice(Math.min(start, end), Math.max(start, end)).trim();
    if (!text) {
      setSelectionPopover(null);
      return;
    }
    const rootRect = canvasRootRef.current?.getBoundingClientRect();
    const anchorEl = textarea.closest<HTMLElement>('[data-active-live-editor="true"]') ?? textarea;
    const areaRect = anchorEl.getBoundingClientRect();
    if (!rootRect) return;
    setSelectionPopover({
      scopeKey: selectionScopeKey,
      kind: 'textarea',
      text,
      top: Math.max(-36, areaRect.top - rootRect.top - 40),
      left: Math.max(4, Math.min(rootRect.width - 252, areaRect.left - rootRect.left + 8)),
      blockIndex: blockIdx,
    });
  }, [selectionScopeKey]);

  useEffect(() => {
    const handleSelectionChange = () => {
      const preview = previewElementRef.current;
      const root = canvasRootRef.current;
      if (!preview || !root) return;
      const selection = document.getSelection();
      if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
        setSelectionPopover((prev) => (prev?.kind === 'rendered' ? null : prev));
        return;
      }
      const anchor = selection.anchorNode;
      if (anchor && activeTextareaRef.current?.contains(anchor)) return;
      const range = selection.getRangeAt(0);
      if (!preview.contains(range.commonAncestorContainer)) {
        setSelectionPopover((prev) => (prev?.kind === 'rendered' ? null : prev));
        return;
      }
      const text = range.toString().trim();
      if (!text) {
        setSelectionPopover((prev) => (prev?.kind === 'rendered' ? null : prev));
        return;
      }
      const rect = range.getBoundingClientRect();
      const rootRect = root.getBoundingClientRect();
      let blockIdx: number | undefined;
      const startEl =
        range.startContainer instanceof HTMLElement ? range.startContainer : range.startContainer.parentElement;
      const blockEl = startEl?.closest<HTMLElement>('[data-live-block-index]');
      if (blockEl) {
        const parsedIdx = Number(blockEl.dataset.liveBlockIndex);
        if (!Number.isNaN(parsedIdx)) blockIdx = parsedIdx;
      }
      setSelectionPopover({
        scopeKey: selectionScopeKey,
        kind: 'rendered',
        text,
        top: Math.max(0, rect.top - rootRect.top - 42),
        left: Math.max(8, Math.min(rootRect.width - 220, rect.left - rootRect.left)),
        blockIndex: blockIdx,
      });
    };

    document.addEventListener('selectionchange', handleSelectionChange);
    return () => document.removeEventListener('selectionchange', handleSelectionChange);
  }, [previewElementRef, selectionScopeKey]);

  // Close active block when clicking outside the active block editor.
  useEffect(() => {
    if (activeBlockIndex === null || isBlankBody) return undefined;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target) return;
      if (target.closest('[data-active-live-editor="true"]') || target.closest('[data-testid="knowledge-selection-toolbar"]')) {
        return;
      }
      if (!target.closest('[data-live-block-index]')) {
        setActiveBlockIndex(null);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [activeBlockIndex, isBlankBody, setActiveBlockIndex]);

  const handleInlineFormat = useCallback(
    (format: InlineMarkdownFormat) => {
      const textarea = activeTextareaRef.current;
      if (!textarea) return;
      const current = textarea.value;
      const next = applyMarkdownInlineFormat(
        current,
        textarea.selectionStart ?? 0,
        textarea.selectionEnd ?? 0,
        format,
      );
      pendingCursorRef.current = { start: next.selectionStart, end: next.selectionEnd };
      if (sourceMode) {
        onFullMarkdownChange(next.value);
      } else if (activeBlockIndex !== null) {
        onBodyChange(updateLiveMarkdownBlock(parsed, activeBlockIndex, next.value));
      }
    },
    [activeBlockIndex, onBodyChange, onFullMarkdownChange, parsed, sourceMode],
  );

  const handleBlockKeyDown = (event: ReactKeyboardEvent<HTMLTextAreaElement>, block: LiveMarkdownBlock) => {
    if (event.nativeEvent.isComposing) return;
    const textarea = event.currentTarget;

    if (slashMenuOpen) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setSlashSelectedIndex((idx) => (idx + 1) % filteredSlashItems.length);
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setSlashSelectedIndex((idx) => (idx - 1 + filteredSlashItems.length) % filteredSlashItems.length);
        return;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault();
        const chosen = filteredSlashItems[slashSelectedIndex] ?? filteredSlashItems[0];
        if (chosen) applySlashCommand(chosen.kind);
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        onBodyChange(updateLiveMarkdownBlock(parsed, block.index, ''));
        return;
      }
    }

    if ((event.metaKey || event.ctrlKey) && !event.altKey) {
      const key = event.key.toLowerCase();
      if (key === 'b') {
        event.preventDefault();
        handleInlineFormat('bold');
        return;
      }
      if (key === 'i') {
        event.preventDefault();
        handleInlineFormat('italic');
        return;
      }
      if (key === 'e') {
        event.preventDefault();
        handleInlineFormat('code');
        return;
      }
      if (key === 'k') {
        event.preventDefault();
        handleInlineFormat('link');
        return;
      }
    }

    if (event.key === 'Escape') {
      event.preventDefault();
      setSelectionPopover(null);
      if (!isBlankBody) setActiveBlockIndex(null);
      return;
    }

    const pos = textarea.selectionStart ?? 0;
    const sameEnd = pos === (textarea.selectionEnd ?? 0);
    if (sameEnd && event.key === 'ArrowUp') {
      const beforeCursor = textarea.value.slice(0, pos);
      if (!beforeCursor.includes('\n')) {
        event.preventDefault();
        if (block.index === 0) {
          setActiveBlockIndex(null);
          titleInputRef.current?.focus();
        } else {
          const prevBlock = parsed.blocks[block.index - 1];
          pendingCursorRef.current = { start: prevBlock.raw.length, end: prevBlock.raw.length };
          setActiveBlockIndex(block.index - 1);
        }
      }
    } else if (sameEnd && event.key === 'ArrowDown') {
      const afterCursor = textarea.value.slice(pos);
      if (!afterCursor.includes('\n') && block.index + 1 < parsed.blocks.length) {
        event.preventDefault();
        pendingCursorRef.current = { start: 0, end: 0 };
        setActiveBlockIndex(block.index + 1);
      }
    }
  };

  const activateBlockFromClick = (blockIndex: number) => {
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed && selection.toString().trim().length > 0) {
      return;
    }
    const targetBlock = parsed.blocks[blockIndex];
    if (!targetBlock) return;
    pendingCursorRef.current = { start: targetBlock.raw.length, end: targetBlock.raw.length };
    setActiveBlockIndex(blockIndex);
  };

  const appendTrailingParagraph = () => {
    if (isBlankBody) {
      pendingCursorRef.current = { start: 0, end: 0 };
      setActiveBlockIndex(0);
      activeTextareaRef.current?.focus();
      return;
    }
    const lastIdx = parsed.blocks.length - 1;
    const lastBlock = parsed.blocks[lastIdx];
    if (lastBlock && !lastBlock.raw.trim()) {
      pendingCursorRef.current = { start: 0, end: 0 };
      setActiveBlockIndex(lastIdx);
      return;
    }
    const normalized = body.replace(/(?:\r?\n)*$/u, '');
    const nextBody = `${normalized}\n\n`;
    onBodyChange(nextBody);
    const nextParsed = parseLiveMarkdownBlocks(nextBody);
    const targetIdx = nextParsed.blocks.length - 1;
    pendingCursorRef.current = { start: nextParsed.blocks[targetIdx].raw.length, end: nextParsed.blocks[targetIdx].raw.length };
    setActiveBlockIndex(targetIdx);
  };

  return (
    <div ref={canvasRootRef} className="relative flex flex-1 flex-col">
      {selectionPopover ? (
        <div
          role="toolbar"
          aria-label={t('workspace.selectionActions')}
          data-testid="knowledge-selection-toolbar"
          style={{ top: `${selectionPopover.top}px`, left: `${selectionPopover.left}px` }}
          className=" knowledge-selection-capsule absolute z-40 inline-flex items-center gap-0.5 rounded-full border border-border bg-surface-modal px-1.5 py-1 text-xs text-foreground shadow-md"
          onMouseDown={(event) => event.preventDefault()}
        >
          {selectionPopover.kind === 'textarea' ? (
            <>
              <button
                type="button"
                className="inline-flex h-6 w-6 items-center justify-center rounded-full text-foreground/80 transition-colors hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                onClick={() => handleInlineFormat('bold')}
                title={t('workspace.format.bold')}
                aria-label={t('workspace.format.bold')}
              >
                <Bold className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                className="inline-flex h-6 w-6 items-center justify-center rounded-full text-foreground/80 transition-colors hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                onClick={() => handleInlineFormat('italic')}
                title={t('workspace.format.italic')}
                aria-label={t('workspace.format.italic')}
              >
                <Italic className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                className="inline-flex h-6 w-6 items-center justify-center rounded-full text-foreground/80 transition-colors hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                onClick={() => handleInlineFormat('code')}
                title={t('workspace.format.code')}
                aria-label={t('workspace.format.code')}
              >
                <Code className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                className="inline-flex h-6 w-6 items-center justify-center rounded-full text-foreground/80 transition-colors hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                onClick={() => handleInlineFormat('link')}
                title={t('workspace.format.link')}
                aria-label={t('workspace.format.link')}
              >
                <Link2 className="h-3.5 w-3.5" />
              </button>
              <span className="mx-0.5 h-3.5 w-px bg-border" aria-hidden="true" />
            </>
          ) : typeof selectionPopover.blockIndex === 'number' ? (
            <>
              <button
                type="button"
                className="inline-flex h-6 items-center gap-1 rounded-full px-2 text-xs text-foreground/80 transition-colors hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                onClick={() => {
                  const targetIdx = selectionPopover.blockIndex!;
                  setSelectionPopover(null);
                  window.getSelection()?.removeAllRanges();
                  activateBlockFromClick(targetIdx);
                }}
              >
                <PencilLine className="h-3 w-3" />
                <span>{t('workspace.editSection')}</span>
              </button>
              <span className="mx-0.5 h-3.5 w-px bg-border" aria-hidden="true" />
            </>
          ) : null}
          <button
            type="button"
            data-testid="knowledge-selection-ask-bot"
            className="inline-flex h-6 items-center gap-1 rounded-full px-2 text-xs font-[450] text-foreground transition-colors hover:bg-black/5 dark:hover:bg-white/10"
            onClick={() => {
              const passage = selectionPopover.text;
              setSelectionPopover(null);
              onAskSelection(passage);
            }}
          >
            <Sparkles className="h-3 w-3 text-muted-foreground" />
            <span>{t('workspace.askSelection')}</span>
          </button>
        </div>
      ) : null}

      {/* Quiet Obsidian/Craft-style metadata header above H1 — never slices between title and lead paragraph */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <KnowledgeEditorProperties editable />
        {citedRangeLabel ? (
          <span
            className="shrink-0 rounded-full bg-black/[0.04] px-2 py-0.5 font-mono text-[11px] text-muted-foreground dark:bg-white/[0.06]"
            data-testid="knowledge-citation-range"
          >
            {citedRangeLabel}
          </span>
        ) : null}
      </div>

      {sourceMode ? (
        <div className="flex flex-1 flex-col" data-testid="knowledge-source-mode-pane">
          <textarea
            ref={assignEditorRef}
            value={fullMarkdown}
            onChange={(event) => {
              onFullMarkdownChange(event.target.value);
              autoResizeTextarea(event.currentTarget);
            }}
            onSelect={(event) => updateTextareaSelectionPopover(event.currentTarget)}
            onBlur={() => setSelectionPopover((prev) => (prev?.kind === 'textarea' ? null : prev))}
            onKeyDown={(event) => {
              if ((event.metaKey || event.ctrlKey) && !event.altKey) {
                const key = event.key.toLowerCase();
                if (key === 'b') { event.preventDefault(); handleInlineFormat('bold'); }
                else if (key === 'i') { event.preventDefault(); handleInlineFormat('italic'); }
                else if (key === 'e') { event.preventDefault(); handleInlineFormat('code'); }
                else if (key === 'k') { event.preventDefault(); handleInlineFormat('link'); }
              }
            }}
            aria-label={t('workspace.sourceMode')}
            placeholder={t('workspace.livePlaceholder')}
            data-testid="knowledge-markdown-editor"
            className="min-h-[360px] w-full flex-1 resize-none border-0 bg-transparent p-0 font-mono text-[13.5px] leading-[1.75] text-foreground/90 shadow-none outline-none placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-0"
          />
        </div>
      ) : (
        <div ref={previewElementRef} className="flex flex-1 flex-col" data-testid="knowledge-markdown-preview">
          {before.trim() ? (
            <div className="mb-3 rounded-[var(--radius-md)] bg-black/[0.03] px-3 py-2 font-mono text-xs text-muted-foreground dark:bg-white/[0.04]">
              {before}
            </div>
          ) : null}

          {/* Live Document H1 with subtle '#' syntax reveal on hover/focus */}
          <div id="knowledge-outline-title" className="group/title relative mb-4 flex items-baseline">
            <span
              aria-hidden="true"
              className="pointer-events-none absolute -left-5 select-none font-mono text-base font-normal text-muted-foreground/0 transition-opacity duration-150 group-focus-within/title:text-muted-foreground/55 group-hover/title:text-muted-foreground/35 motion-reduce:transition-none"
            >
              #
            </span>
            <input
              ref={titleInputRef}
              value={heading}
              onChange={(event) => onTitleChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === 'Enter' || event.key === 'ArrowDown') {
                  event.preventDefault();
                  pendingCursorRef.current = { start: 0, end: 0 };
                  setActiveBlockIndex(0);
                }
              }}
              placeholder={titlePlaceholder}
              aria-label={t('draft.titleLabel')}
              data-testid="knowledge-editor-title"
              className="w-full bg-transparent text-[27px] font-medium leading-[1.26] tracking-[-0.02em] text-foreground outline-none placeholder:text-muted-foreground/45"
            />
          </div>

          {/* Block-level Obsidian Live Preview surface */}
          <div className="knowledge-prose flex flex-col gap-0.5">
            {parsed.blocks.map((block) => {
              const isEditingBlock = activeBlockIndex === block.index;
              const isMonospaceBlock =
                block.kind === 'code' || block.kind === 'table' || block.kind === 'yaml' || block.kind === 'toml';
              const headingScaleClass =
                block.kind === 'heading'
                  ? block.headingDepth === 1
                    ? 'text-[22px] font-medium leading-[1.32]'
                    : block.headingDepth === 2
                      ? 'text-[17.5px] font-medium leading-[1.4]'
                      : 'text-[15.5px] font-medium leading-[1.45]'
                  : '';

              if (isEditingBlock) {
                return (
                  <div
                    key={`block-${block.index}`}
                    id={`knowledge-outline-block-${block.index}`}
                    data-live-block-index={block.index}
                    data-active-live-editor="true"
                    data-testid={`knowledge-live-block-${block.index}`}
                    className={cn(
                      'knowledge-live-block-active relative -mx-3 rounded-[var(--radius-md)] px-3 py-1.5 transition-colors duration-150 motion-reduce:transition-none',
                      !isBlankBody && 'bg-black/[0.024] shadow-[inset_2px_0_0_hsl(var(--foreground)/0.34)] dark:bg-white/[0.032]',
                    )}
                  >
                    {!isBlankBody ? (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute right-2.5 top-2 select-none font-mono text-[10.5px] text-muted-foreground/60"
                      >
                        {blockSyntaxBadge(block)}
                      </span>
                    ) : null}
                    <textarea
                      ref={assignEditorRef}
                      value={block.raw}
                      rows={1}
                      placeholder={block.index === 0 ? t('workspace.livePlaceholder') : undefined}
                      aria-label={t('workspace.modes.edit')}
                      data-testid="knowledge-markdown-editor"
                      onFocus={() => setActiveBlockIndex(block.index)}
                      onBlur={() => setSelectionPopover((prev) => (prev?.kind === 'textarea' ? null : prev))}
                      onChange={(event) => {
                        setActiveBlockIndex(block.index);
                        onBodyChange(updateLiveMarkdownBlock(parsed, block.index, event.target.value));
                        autoResizeTextarea(event.currentTarget);
                      }}
                      onSelect={(event) => updateTextareaSelectionPopover(event.currentTarget, block.index)}
                      onKeyDown={(event) => handleBlockKeyDown(event, block)}
                      className={cn(
                        'block w-full resize-none border-0 bg-transparent p-0 pr-10 text-foreground shadow-none outline-none placeholder:text-muted-foreground/50 focus-visible:outline-none focus-visible:ring-0',
                        isMonospaceBlock
                          ? 'font-mono text-[13px] leading-[1.68]'
                          : cn('font-sans text-[15px] leading-[1.74]', headingScaleClass),
                      )}
                    />

                    {slashMenuOpen ? (
                      <div
                        role="listbox"
                        aria-label={t('workspace.slash.label')}
                        data-testid="knowledge-slash-menu"
                        className="mt-2 w-60 rounded-[var(--radius-lg)] border border-border bg-surface-modal p-1 shadow-md"
                      >
                        <div className="px-2 py-1 text-[11px] text-muted-foreground">{t('workspace.slash.label')}</div>
                        {filteredSlashItems.map((item, idx) => {
                          const Icon = item.icon;
                          const selected = idx === slashSelectedIndex;
                          return (
                            <button
                              key={item.kind}
                              type="button"
                              role="option"
                              aria-selected={selected}
                              data-testid={`knowledge-slash-${item.kind}`}
                              onMouseDown={(event) => {
                                event.preventDefault();
                                applySlashCommand(item.kind);
                              }}
                              className={cn(
                                'flex w-full items-center gap-2 rounded-[var(--radius-sm)] px-2 py-1.5 text-left text-xs transition-colors',
                                selected
                                  ? 'bg-black/5 text-foreground dark:bg-white/10'
                                  : 'text-foreground/80 hover:bg-black/5 dark:hover:bg-white/5',
                              )}
                            >
                              <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                              <span className="flex-1 truncate">{t(item.labelKey)}</span>
                              <span className="font-mono text-[10.5px] text-muted-foreground">{item.shortcut}</span>
                            </button>
                          );
                        })}
                      </div>
                    ) : null}
                  </div>
                );
              }

              let checkboxOrdinal = 0;
              return (
                <div
                  key={`block-${block.index}`}
                  id={`knowledge-outline-block-${block.index}`}
                  data-live-block-index={block.index}
                  data-testid={`knowledge-live-block-${block.index}`}
                  onClick={() => activateBlockFromClick(block.index)}
                  className="knowledge-live-block group/block relative -mx-2.5 cursor-text rounded-[var(--radius-md)] px-2.5 py-0.5 transition-colors duration-150 hover:bg-black/[0.015] dark:hover:bg-white/[0.02] motion-reduce:transition-none"
                >
                  <ReactMarkdown
                    remarkPlugins={[remarkGfm]}
                    components={{
                      input: (props) => {
                        if (props.type !== 'checkbox') return <input {...props} />;
                        const currentOrdinal = checkboxOrdinal;
                        checkboxOrdinal += 1;
                        return (
                          <input
                            type="checkbox"
                            checked={Boolean(props.checked)}
                            onClick={(event) => event.stopPropagation()}
                            onChange={() => {
                              const toggled = toggleMarkdownTaskItem(block.raw, currentOrdinal);
                              onBodyChange(updateLiveMarkdownBlock(parsed, block.index, toggled));
                            }}
                            className="mr-1.5 h-3.5 w-3.5 translate-y-[1px] cursor-pointer rounded accent-foreground"
                          />
                        );
                      },
                      pre: ({ children }) => {
                        const lang = extractCodeLanguage(children);
                        return (
                          <div className="knowledge-code-block relative">
                            {lang ? (
                              <span className="pointer-events-none absolute right-3 top-2.5 select-none font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground/70">
                                {lang}
                              </span>
                            ) : null}
                            <pre>{children}</pre>
                          </div>
                        );
                      },
                    }}
                  >
                    {block.raw}
                  </ReactMarkdown>
                </div>
              );
            })}
          </div>

          {/* Open paper area below last block — click anywhere to continue writing */}
          <div
            role="presentation"
            data-testid="knowledge-canvas-append-zone"
            onClick={appendTrailingParagraph}
            className="min-h-24 flex-1 cursor-text"
          />
        </div>
      )}
    </div>
  );
}
