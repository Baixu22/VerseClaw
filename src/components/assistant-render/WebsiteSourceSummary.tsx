import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { GitHubLink } from '@/lib/github-link';
import type { UrlSemanticKind } from '@/lib/url-presentation';
import type { WebsiteSource } from './website-source-summary-plugin';
import { WebsiteIcon, WebsiteLink } from './WebsiteLink';

export function WebsiteSourceSummary({
  sources,
  loadIcons = false,
}: {
  sources: WebsiteSource[];
  loadIcons?: boolean;
}) {
  const { t } = useTranslation('chat');
  const [open, setOpen] = useState(false);
  const [panelPosition, setPanelPosition] = useState<{ left: number; top: number; width: number; maxHeight: number }>();
  const rootRef = useRef<HTMLSpanElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const label = t('markdown.sourceCount', { count: sources.length });
  const heading = t('markdown.sourcesHeading', { defaultValue: 'Sources' });

  const uniqueIconSources = useMemo(() => {
    const seen = new Set<string>();
    const picked: WebsiteSource[] = [];
    for (const source of sources) {
      const key = source.origin ?? source.host;
      if (seen.has(key)) continue;
      seen.add(key);
      picked.push(source);
      if (picked.length >= 3) break;
    }
    return picked;
  }, [sources]);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current || !panelRef.current) return;
    const trigger = triggerRef.current.getBoundingClientRect();
    const panel = panelRef.current.getBoundingClientRect();
    const width = Math.min(340, window.innerWidth - 20);
    const maxHeight = Math.min(320, window.innerHeight - 40);
    const left = Math.max(10, Math.min(trigger.left, window.innerWidth - width - 10));
    const above = trigger.top - panel.height - 8;
    const top = above >= 10 ? above : Math.min(trigger.bottom + 8, window.innerHeight - panel.height - 10);
    setPanelPosition({ left, top: Math.max(10, top), width, maxHeight });
  }, [open, sources.length]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (event.target instanceof Node && !rootRef.current?.contains(event.target)) setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  return (
    <span ref={rootRef} className="chat-link-source-summary" data-testid="chat-link-source-summary">
      <button
        ref={triggerRef}
        type="button"
        className="chat-link-source-summary-trigger"
        aria-label={label}
        aria-expanded={open}
        aria-controls={panelId}
        data-testid="chat-link-source-summary-trigger"
        onClick={() => setOpen(value => !value)}
      >
        <span className="chat-link-source-summary-icons" aria-hidden="true">
          {uniqueIconSources.map(source => (
            <span key={source.origin ?? source.url} className="chat-link-source-summary-mark">
              <WebsiteIcon
                origin={source.origin}
                load={loadIcons}
                kind={source.kind as UrlSemanticKind | undefined}
                githubType={source.githubType as GitHubLink['type'] | undefined}
              />
            </span>
          ))}
        </span>
        <span>{label}</span>
      </button>
      {open && (
        <div
          ref={panelRef}
          id={panelId}
          className="chat-link-source-summary-panel"
          role="dialog"
          aria-label={label}
          style={panelPosition}
          data-testid="chat-link-source-summary-panel"
        >
          <div className="chat-link-source-summary-header" aria-hidden="true">
            <span>{heading}</span>
            <span>{sources.length}</span>
          </div>
          <div className="chat-link-source-summary-list">
            {sources.map(source => (
              <WebsiteLink
                key={source.url}
                url={source.url}
                presentation="source-row"
                testId="chat-link-source-row"
              >
                {source.title}
              </WebsiteLink>
            ))}
          </div>
        </div>
      )}
    </span>
  );
}
