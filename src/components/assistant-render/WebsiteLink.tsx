import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FocusEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import {
  ArrowUpRight,
  Check,
  CircleDot,
  Container,
  Copy,
  FileCode2,
  FileText,
  GitCommitHorizontal,
  Github,
  GitPullRequest,
  Globe,
  Package,
  PanelRight,
  PlayCircle,
  Server,
  ShieldAlert,
  Tag,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { useCopyToClipboard } from '@/components/tool-ui/shared/use-copy-to-clipboard';
import { maskChatSecrets } from '@/lib/chat-display-text';
import type { GitHubLink } from '@/lib/github-link';
import { hostApi } from '@/lib/host-api';
import { classifyUrlPresentation, type UrlSemanticKind } from '@/lib/url-presentation';
import { cn } from '@/lib/utils';
import { sanitizeResourceUrl } from '@/pages/Chat/conversation-resources';
import { openWorkspacePanel } from '@/stores/artifact-panel';
import { linkPreviewRequestUrl } from '@shared/security/link-preview';

export type WebsiteLinkPresentation =
  | 'inline'
  | 'address'
  | 'composer'
  | 'composer-pill'
  | 'reference'
  | 'source-row';

type Props = {
  url: string;
  children?: ReactNode;
  testId?: string;
  presentation?: WebsiteLinkPresentation;
  allowSidePreview?: boolean;
  referenceKind?: string;
};

const PREVIEW_DWELL_MS = 500;
const PREVIEW_WARM_WINDOW_MS = 300;
const PREVIEW_LEAVE_GRACE_MS = 120;
const faviconData = /^data:image\/(?:png|jpeg|x-icon|svg\+xml);base64,|^data:image\/svg\+xml,/i;
const thumbnailData = /^data:image\/(?:png|jpeg|webp);base64,/i;

const websiteFavicons = new Map<string, string>();
const websiteFaviconMono = new Map<string, boolean>();
const websiteFaviconRequests = new Map<string, Promise<void>>();
const websiteFaviconListeners = new Map<string, Set<(icon?: string) => void>>();

let activeOpenCardId: string | null = null;
let activeOpenCardClose: (() => void) | null = null;
let lastVisibleCardClosedAt = -1e9;

export type LinkPreview = { title?: string; description?: string; thumbnail?: string } | null;

function detectMonochromeDarkImage(img: HTMLImageElement): boolean {
  if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent)) return false;
  try {
    const size = 16;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return false;
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(img, 0, 0, size, size);
    const { data } = ctx.getImageData(0, 0, size, size);
    let opaque = 0;
    let darkMono = 0;
    for (let i = 0; i < data.length; i += 4) {
      const a = data[i + 3];
      if (a < 36) continue;
      opaque++;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      if (max <= 76 && max - min <= 28) darkMono++;
    }
    return opaque >= 4 && darkMono / opaque >= 0.85;
  } catch {
    return false;
  }
}

function requestWebsiteFavicon(origin: string) {
  if (websiteFavicons.has(origin)) return Promise.resolve();
  const pending = websiteFaviconRequests.get(origin);
  if (pending) return pending;
  const request = hostApi.media.linkPreview(origin, 'favicon')
    .then(result => {
      const icon = result?.favicon;
      if (!icon || !faviconData.test(icon)) return;
      websiteFavicons.set(origin, icon);
      for (const listener of websiteFaviconListeners.get(origin) ?? []) listener(icon);
    })
    .catch(() => undefined)
    .finally(() => {
      websiteFaviconRequests.delete(origin);
    });
  websiteFaviconRequests.set(origin, request);
  return request;
}

function markCardVisible(id: string, closeNow: () => void) {
  if (activeOpenCardId && activeOpenCardId !== id) {
    activeOpenCardClose?.();
  }
  activeOpenCardId = id;
  activeOpenCardClose = closeNow;
}

function markCardHidden(id: string) {
  if (activeOpenCardId !== id) return;
  activeOpenCardId = null;
  activeOpenCardClose = null;
  lastVisibleCardClosedAt = Date.now();
}

function isPreviewWarm(id: string): boolean {
  if (activeOpenCardId !== null && activeOpenCardId !== id) return true;
  return Date.now() - lastVisibleCardClosedAt < PREVIEW_WARM_WINDOW_MS;
}

function SemanticFallbackIcon({
  kind = 'website',
  githubType,
}: {
  kind?: UrlSemanticKind;
  githubType?: GitHubLink['type'];
}) {
  if (kind === 'local') return <Server />;
  if (kind === 'github') {
    if (githubType === 'pr') return <GitPullRequest />;
    if (githubType === 'issue') return <CircleDot />;
    if (githubType === 'commit') return <GitCommitHorizontal />;
    if (githubType === 'file') return <FileCode2 />;
    if (githubType === 'release') return <Tag />;
    return <Github />;
  }
  if (kind === 'arxiv' || kind === 'doi') return <FileText />;
  if (kind === 'cve') return <ShieldAlert />;
  if (kind === 'npm' || kind === 'pypi' || kind === 'crate') return <Package />;
  if (kind === 'docker') return <Container />;
  if (kind === 'video') return <PlayCircle />;
  return <Globe />;
}

export function WebsiteIcon({
  origin,
  load = true,
  kind,
  githubType,
}: {
  origin?: string;
  load?: boolean;
  kind?: UrlSemanticKind;
  githubType?: GitHubLink['type'];
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [iconState, setIconState] = useState(() => ({
    origin,
    icon: origin ? websiteFavicons.get(origin) : undefined,
    mono: origin ? Boolean(websiteFaviconMono.get(origin)) : false,
  }));
  const icon = iconState.origin === origin ? iconState.icon : origin ? websiteFavicons.get(origin) : undefined;
  const mono = iconState.origin === origin ? iconState.mono : origin ? Boolean(websiteFaviconMono.get(origin)) : false;

  useEffect(() => {
    let active = true;
    if (!origin) return () => { active = false; };
    const cached = websiteFavicons.get(origin);
    let listeners = websiteFaviconListeners.get(origin);
    if (!listeners) {
      listeners = new Set();
      websiteFaviconListeners.set(origin, listeners);
    }
    const listener = (value?: string) => {
      if (active) {
        setIconState({
          origin,
          icon: value,
          mono: Boolean(websiteFaviconMono.get(origin)),
        });
      }
    };
    listeners.add(listener);
    if (!load || cached) {
      return () => {
        active = false;
        listeners?.delete(listener);
        if (listeners?.size === 0) websiteFaviconListeners.delete(origin);
      };
    }
    const triggerFetch = () => {
      void requestWebsiteFavicon(origin);
    };
    if (typeof IntersectionObserver === 'undefined') {
      triggerFetch();
      return () => {
        active = false;
        listeners?.delete(listener);
        if (listeners?.size === 0) websiteFaviconListeners.delete(origin);
      };
    }
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      triggerFetch();
    });
    if (ref.current) observer.observe(ref.current);
    return () => {
      active = false;
      observer.disconnect();
      listeners?.delete(listener);
      if (listeners?.size === 0) websiteFaviconListeners.delete(origin);
    };
  }, [origin, load]);

  return (
    <span ref={ref} className="chat-website-icon" aria-hidden="true">
      {icon ? (
        <img
          src={icon}
          alt=""
          data-testid="chat-website-favicon"
          data-mono={mono ? 'true' : undefined}
          onLoad={event => {
            if (!origin) return;
            let detected = websiteFaviconMono.get(origin);
            if (detected === undefined) {
              detected = detectMonochromeDarkImage(event.currentTarget);
              websiteFaviconMono.set(origin, detected);
              for (const listener of websiteFaviconListeners.get(origin) ?? []) listener(icon);
            }
            if (detected !== mono) {
              setIconState(prev => ({ ...prev, mono: Boolean(detected) }));
            }
          }}
          onError={() => setIconState({ origin, icon: undefined, mono: false })}
        />
      ) : (
        <SemanticFallbackIcon kind={kind} githubType={githubType} />
      )}
    </span>
  );
}

type HoverCardProps = {
  children: ReactElement;
  ariaLabel: string;
  siteIcon: ReactNode;
  siteLabel: string;
  fallbackTitle: string;
  fallbackDescription?: string;
  statusNode?: ReactNode;
  footerUrl: string;
  fullUrlTitle: string;
  copyValue: string;
  previewRequestUrl?: string;
  onPrimaryOpen?: () => void;
  primaryOpenLabel?: string;
  allowSidePreview?: boolean;
  sidePreviewUrl?: string;
};

export function LinkHoverCard({
  children,
  ariaLabel,
  siteIcon,
  siteLabel,
  fallbackTitle,
  fallbackDescription,
  statusNode,
  footerUrl,
  fullUrlTitle,
  copyValue,
  previewRequestUrl,
  onPrimaryOpen,
  primaryOpenLabel,
  allowSidePreview = false,
  sidePreviewUrl,
}: HoverCardProps) {
  const { t } = useTranslation('chat');
  const { copiedId, copy } = useCopyToClipboard();
  const cardId = useId();
  const [visible, setVisible] = useState(false);
  const [preview, setPreview] = useState<LinkPreview | undefined>(() => (previewRequestUrl ? undefined : null));
  const dwellTimerRef = useRef<number | null>(null);
  const leaveTimerRef = useRef<number | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const visibleRef = useRef(false);

  const clearTimers = useCallback(() => {
    if (dwellTimerRef.current !== null) {
      window.clearTimeout(dwellTimerRef.current);
      dwellTimerRef.current = null;
    }
    if (leaveTimerRef.current !== null) {
      window.clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
  }, []);

  const closeImmediately = useCallback(() => {
    clearTimers();
    if (visibleRef.current) {
      visibleRef.current = false;
      markCardHidden(cardId);
      setVisible(false);
    }
  }, [cardId, clearTimers]);

  const openNow = useCallback(() => {
    clearTimers();
    visibleRef.current = true;
    markCardVisible(cardId, () => {
      clearTimers();
      visibleRef.current = false;
      setVisible(false);
    });
    setVisible(true);
  }, [cardId, clearTimers]);

  const armOpen = useCallback(() => {
    if (leaveTimerRef.current !== null) {
      window.clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
    if (visibleRef.current) return;
    if (dwellTimerRef.current !== null) window.clearTimeout(dwellTimerRef.current);
    const delay = isPreviewWarm(cardId) ? 0 : PREVIEW_DWELL_MS;
    if (delay === 0) {
      openNow();
      return;
    }
    dwellTimerRef.current = window.setTimeout(() => {
      dwellTimerRef.current = null;
      openNow();
    }, delay);
  }, [cardId, openNow]);

  const scheduleClose = useCallback(() => {
    if (dwellTimerRef.current !== null) {
      window.clearTimeout(dwellTimerRef.current);
      dwellTimerRef.current = null;
    }
    if (!visibleRef.current) return;
    if (leaveTimerRef.current !== null) window.clearTimeout(leaveTimerRef.current);
    leaveTimerRef.current = window.setTimeout(() => {
      leaveTimerRef.current = null;
      closeImmediately();
    }, PREVIEW_LEAVE_GRACE_MS);
  }, [closeImmediately]);

  useEffect(() => {
    return () => {
      clearTimers();
      if (visibleRef.current) {
        visibleRef.current = false;
        markCardHidden(cardId);
      }
    };
  }, [cardId, clearTimers]);

  useEffect(() => {
    if (!visible) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeImmediately();
    };
    const onScroll = () => closeImmediately();
    document.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', onScroll, { capture: true });
    };
  }, [visible, closeImmediately]);

  useEffect(() => {
    if (!visible || !previewRequestUrl || preview !== undefined) return;
    let active = true;
    void hostApi.media.linkPreview(previewRequestUrl).then(result => {
      if (!active) return;
      setPreview(result ? {
        title: result.title,
        description: result.description,
        thumbnail: result.thumbnail && thumbnailData.test(result.thumbnail) ? result.thumbnail : undefined,
      } : null);
    }).catch(() => {
      if (active) setPreview(null);
    });
    return () => {
      active = false;
    };
  }, [visible, previewRequestUrl, preview]);

  const handleTriggerPointerEnter = (event: ReactPointerEvent<HTMLElement>) => {
    if (event.pointerType === 'touch') return;
    armOpen();
  };
  const handleTriggerPointerLeave = () => {
    scheduleClose();
  };
  const handleTriggerFocus = () => {
    armOpen();
  };
  const handleTriggerBlur = (event: FocusEvent<HTMLElement>) => {
    const next = event.relatedTarget as Node | null;
    if (next && cardRef.current?.contains(next)) return;
    scheduleClose();
  };

  const isLoading = previewRequestUrl !== undefined && preview === undefined;
  const cardTitle = preview?.title ? maskChatSecrets(preview.title) : fallbackTitle;
  const description = preview?.description ? maskChatSecrets(preview.description) : fallbackDescription;
  const thumbnail = preview?.thumbnail && thumbnailData.test(preview.thumbnail) ? preview.thumbnail : undefined;

  return (
    <Tooltip delayDuration={0} open={visible}>
      <TooltipTrigger
        asChild
        onPointerEnter={handleTriggerPointerEnter}
        onPointerLeave={handleTriggerPointerLeave}
        onFocus={handleTriggerFocus}
        onBlur={handleTriggerBlur}
      >
        {children}
      </TooltipTrigger>
      {visible && (
        <TooltipContent
          ref={cardRef}
          side="top"
          align="start"
          sideOffset={8}
          collisionPadding={10}
          className="chat-website-preview"
          role="dialog"
          aria-label={ariaLabel}
          data-testid="chat-link-preview-card"
          onPointerEnter={() => {
            if (leaveTimerRef.current !== null) {
              window.clearTimeout(leaveTimerRef.current);
              leaveTimerRef.current = null;
            }
          }}
          onPointerLeave={scheduleClose}
        >
          {thumbnail && (
            <div className="chat-website-preview-media-wrap">
              <img
                className="chat-website-preview-media"
                src={thumbnail}
                alt=""
                data-testid="chat-link-preview-image"
                onError={() => setPreview(prev => (prev ? { ...prev, thumbnail: undefined } : null))}
              />
            </div>
          )}
          <div className="chat-website-preview-body">
            <div className="chat-website-preview-site">
              {siteIcon}
              <span>{siteLabel}</span>
            </div>
            {isLoading ? (
              <div className="chat-website-preview-skeleton" aria-hidden="true">
                <span />
                <span />
              </div>
            ) : (
              <>
                <strong className="chat-website-preview-title">{cardTitle}</strong>
                {description && <p className="chat-website-preview-description">{description}</p>}
                {statusNode && <div className="chat-website-preview-status">{statusNode}</div>}
              </>
            )}
          </div>
          <div className="chat-website-preview-footer">
            <span className="chat-website-preview-url" title={fullUrlTitle}>{footerUrl}</span>
            <button
              type="button"
              className="chat-website-preview-action"
              title={copiedId === 'link' ? t('resources.link.copied') : t('resources.link.copy')}
              aria-label={copiedId === 'link' ? t('resources.link.copied') : t('resources.link.copy')}
              data-testid="chat-link-preview-copy"
              onClick={() => void copy(copyValue, 'link')}
            >
              {copiedId === 'link' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            </button>
            {allowSidePreview && sidePreviewUrl && (
              <button
                type="button"
                className="chat-website-preview-action"
                title={t('resources.link.preview')}
                aria-label={t('resources.link.preview')}
                data-testid="chat-link-preview-open-panel"
                onClick={() => openWorkspacePanel({ panel: 'browser', view: 'live', url: sidePreviewUrl })}
              >
                <PanelRight aria-hidden="true" />
              </button>
            )}
            {onPrimaryOpen && primaryOpenLabel && (
              <button
                type="button"
                className="chat-website-preview-action"
                title={primaryOpenLabel}
                aria-label={primaryOpenLabel}
                onClick={onPrimaryOpen}
              >
                <ArrowUpRight aria-hidden="true" />
              </button>
            )}
          </div>
        </TooltipContent>
      )}
    </Tooltip>
  );
}

function plainTextFromNode(node: ReactNode): string | undefined {
  if (typeof node === 'string') return node;
  if (typeof node === 'number') return String(node);
  if (Array.isArray(node)) {
    const joined = node.map(item => plainTextFromNode(item) ?? '').join('');
    return joined || undefined;
  }
  return undefined;
}

export function WebsiteLink(props: Props) {
  return <WebsiteLinkContent key={`${props.presentation ?? 'inline'}:${props.url}`} {...props} />;
}

function WebsiteLinkContent({
  url,
  children,
  testId = 'chat-resource-website-link',
  presentation = 'inline',
  allowSidePreview = false,
  referenceKind,
}: Props) {
  const { t } = useTranslation('chat');
  const { displayUrl, openUrl } = sanitizeResourceUrl(url);
  const rawAuthorText = plainTextFromNode(children);
  const visibleChildren = typeof children === 'string' ? maskChatSecrets(children) : children;
  const fallbackLabel = !visibleChildren || rawAuthorText === url ? (displayUrl ?? maskChatSecrets(url)) : visibleChildren;

  const info = classifyUrlPresentation(displayUrl ?? maskChatSecrets(url), rawAuthorText);
  const isInlinePill = presentation === 'inline' && !info.hasProseLabel;
  const isAddress = presentation === 'address';
  const isComposer = presentation === 'composer';
  const isComposerPill = presentation === 'composer-pill';
  const isReference = presentation === 'reference';
  const isSourceRow = presentation === 'source-row';
  const hasSourcePillClass = isInlinePill || isAddress || isComposerPill;

  const requestUrl = openUrl && displayUrl === openUrl && !info.isLocalEndpoint
    ? linkPreviewRequestUrl(openUrl)
    : null;
  const previewUrl = requestUrl?.href;
  const origin = info.origin && requestUrl ? requestUrl.origin : undefined;

  const [composerHoverOpen, setComposerHoverOpen] = useState(false);
  const [composerPreviewVisible, setComposerPreviewVisible] = useState(false);
  const [composerPreview, setComposerPreview] = useState<LinkPreview | undefined>();

  useEffect(() => {
    if (!(isComposer || isComposerPill) || !composerHoverOpen || composerPreview !== undefined) return;
    let active = true;
    const timer = window.setTimeout(() => {
      setComposerPreviewVisible(true);
      if (!previewUrl) {
        setComposerPreview(null);
        return;
      }
      void hostApi.media.linkPreview(previewUrl).then(result => {
        if (!active) return;
        setComposerPreview(result ? {
          title: result.title,
          description: result.description,
          thumbnail: result.thumbnail && thumbnailData.test(result.thumbnail) ? result.thumbnail : undefined,
        } : null);
      }).catch(() => {
        if (active) setComposerPreview(null);
      });
    }, PREVIEW_DWELL_MS);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [isComposer, isComposerPill, composerHoverOpen, previewUrl, composerPreview]);

  if (!displayUrl) return <span>{fallbackLabel}</span>;
  if (!openUrl) return <span data-testid={testId}>{fallbackLabel}</span>;

  const siteLabel = info.github?.type && info.github.type !== 'other'
    ? (info.github.type === 'repo'
      ? 'GitHub'
      : `GitHub · ${t('githubCard.type.' + info.github.type, { defaultValue: info.github.type })}`)
    : info.isLocalEndpoint
      ? `${t('resources.link.localEndpoint', { defaultValue: 'Local service' })} · ${info.hostWithPort}`
      : info.reference.siteLabel;

  const classes = cn(
    'chat-website-link',
    hasSourcePillClass && 'chat-website-link--source',
    isAddress && 'chat-website-link--address',
    isComposer && 'chat-website-link--composer',
    isComposerPill && 'chat-website-link--composer-pill',
    isReference && 'chat-website-link--reference',
    isSourceRow && 'chat-website-link--source-row',
  );

  const iconNode = <WebsiteIcon origin={origin} load={!isSourceRow} kind={info.kind} githubType={info.github?.type} />;

  const contents = isComposer ? (
    <>
      {iconNode}
      <span className="chat-website-link-text">
        <span className="chat-website-link-label">
          {info.address.dimPrefix && <span className="chat-website-link-dim">{info.address.dimPrefix}</span>}
          {info.address.main}
        </span>
        {info.address.detail && (
          <span className={cn('chat-website-link-detail', info.address.detailMono && 'is-mono')}>
            {info.address.detail}
          </span>
        )}
      </span>
    </>
  ) : isComposerPill ? (
    <>
      {iconNode}
      <span className="chat-website-link-label">{info.pill.main}</span>
      {info.pill.sub && (
        <span className={cn('chat-website-link-sub', info.pill.subMono && 'is-mono')}>{info.pill.sub}</span>
      )}
    </>
  ) : isReference ? (
    <>
      <span className="chat-website-reference-site">
        {iconNode}
        <span>{siteLabel}</span>
      </span>
      <span className="chat-website-reference-title">
        {info.reference.titleDimPrefix && <span className="chat-website-link-dim">{info.reference.titleDimPrefix}</span>}
        {info.reference.titleMain}
        {info.reference.titleSub && (
          <>
            {' '}
            <span className={cn('chat-website-link-dim', info.reference.titleSubMono && 'is-mono')}>
              {info.reference.titleSub}
            </span>
          </>
        )}
      </span>
      <ArrowUpRight aria-hidden="true" className="chat-website-reference-go" />
    </>
  ) : isSourceRow ? (
    <>
      <span className="chat-website-source-row-icon" aria-hidden="true">
        {iconNode}
      </span>
      <span className="chat-website-source-row-title">{info.reference.rowTitle}</span>
      <span className="chat-website-source-row-host">{info.hostWithPort}</span>
    </>
  ) : isAddress ? (
    <>
      {iconNode}
      <span className="chat-website-link-text">
        <span className="chat-website-link-label">
          {info.address.dimPrefix && <span className="chat-website-link-dim">{info.address.dimPrefix}</span>}
          {info.address.main}
        </span>
        {info.address.detail && (
          <span className={cn('chat-website-link-detail', info.address.detailMono && 'is-mono')}>
            {info.address.detail}
          </span>
        )}
      </span>
      <ArrowUpRight aria-hidden="true" className="chat-website-link-go" />
    </>
  ) : isInlinePill ? (
    <>
      {iconNode}
      <span className="chat-website-link-label">{info.pill.main}</span>
      {info.pill.sub && (
        <span className={cn('chat-website-link-sub', info.pill.subMono && 'is-mono')}>{info.pill.sub}</span>
      )}
    </>
  ) : (
    visibleChildren ?? fallbackLabel
  );

  const open = async () => {
    try {
      await hostApi.shell.openExternal(openUrl);
    } catch {
      toast.error(t('resources.media.openFailed'));
    }
  };
  const proseAria = info.hasProseLabel && rawAuthorText ? maskChatSecrets(rawAuthorText.trim()) : undefined;
  const ariaLabel = isComposer || isComposerPill
    ? info.visibleUrl
    : (proseAria ?? info.visibleUrl);
  const nativeTitle = proseAria ? `${proseAria}\n${info.visibleUrl}` : info.visibleUrl;

  const link = displayUrl !== openUrl ? (
    <button
      type="button"
      className={classes}
      data-testid={testId}
      data-kind={referenceKind}
      aria-label={ariaLabel}
      title={nativeTitle}
      onClick={open}
    >
      {contents}
    </button>
  ) : (
    <a
      href={openUrl}
      target="_blank"
      rel="noopener noreferrer"
      className={classes}
      data-testid={testId}
      data-kind={referenceKind}
      aria-label={ariaLabel}
      title={nativeTitle}
      onClick={event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        open();
      }}
    >
      {contents}
    </a>
  );

  if (isSourceRow) return link;

  if (isComposer || isComposerPill) {
    if (!previewUrl) return link;
    return (
      <Tooltip
        delayDuration={0}
        disableHoverableContent
        onOpenChange={next => {
          setComposerHoverOpen(next);
          if (!next) setComposerPreviewVisible(false);
        }}
      >
        <TooltipTrigger asChild>{link}</TooltipTrigger>
        {composerPreviewVisible && composerPreview?.thumbnail && thumbnailData.test(composerPreview.thumbnail) && (
          <TooltipContent
            side="top"
            align="start"
            sideOffset={6}
            collisionPadding={10}
            className="chat-website-preview chat-website-preview--composer min-h-0 p-0"
            aria-label={t('resources.link.previewImage')}
          >
            <img
              src={composerPreview.thumbnail}
              alt=""
              data-testid="chat-link-preview-image"
              onError={() => setComposerPreview(null)}
            />
          </TooltipContent>
        )}
      </Tooltip>
    );
  }

  const cardFallbackTitle = proseAria ?? info.reference.rowTitle;
  const statusNode = info.github?.type === 'commit' && info.github.sub ? (
    <span className="is-mono">{info.github.sub}</span>
  ) : undefined;

  return (
    <LinkHoverCard
      ariaLabel={ariaLabel}
      siteIcon={<WebsiteIcon origin={origin} kind={info.kind} githubType={info.github?.type} />}
      siteLabel={siteLabel}
      fallbackTitle={cardFallbackTitle}
      statusNode={statusNode}
      footerUrl={info.shortUrl}
      fullUrlTitle={info.visibleUrl}
      copyValue={displayUrl}
      previewRequestUrl={previewUrl}
      allowSidePreview={allowSidePreview}
      sidePreviewUrl={openUrl}
    >
      {link}
    </LinkHoverCard>
  );
}
