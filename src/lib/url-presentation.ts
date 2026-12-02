import { maskChatSecrets } from './chat-display-text';
import { parseGitHubUrl, type GitHubLink } from './github-link';

export type UrlSemanticKind =
  | 'github'
  | 'arxiv'
  | 'cve'
  | 'doi'
  | 'npm'
  | 'pypi'
  | 'crate'
  | 'docker'
  | 'figma'
  | 'linear'
  | 'jira'
  | 'video'
  | 'local'
  | 'website';

export type UrlPresentation = {
  kind: UrlSemanticKind;
  github: GitHubLink | null;
  host: string;
  hostWithPort: string;
  origin?: string;
  visibleUrl: string;
  shortUrl: string;
  isLocalEndpoint: boolean;
  hasProseLabel: boolean;
  /** Compact inline source pill parts (.sp) */
  pill: {
    main: string;
    sub?: string;
    subMono?: boolean;
  };
  /** Standalone address capsule parts (.ob) */
  address: {
    dimPrefix?: string;
    main: string;
    detail?: string;
    detailMono?: boolean;
  };
  /** Reference grid card (.sg-item) & source summary row (.pop-row) parts */
  reference: {
    siteLabel: string;
    githubType?: GitHubLink['type'];
    titleDimPrefix?: string;
    titleMain: string;
    titleSub?: string;
    titleSubMono?: boolean;
    rowTitle: string;
  };
};

const TRACKING_PARAM_EXACT = new Set([
  'fbclid',
  'gclid',
  'dclid',
  'msclkid',
  'twclid',
  'igshid',
  'mc_cid',
  'mc_eid',
  'spm',
  'ref_src',
  'ref_url',
  '_hsenc',
  '_hsmi',
]);

export function stripUrlTrackingParams(value: string): string {
  try {
    const url = new URL(value);
    for (const key of [...url.searchParams.keys()]) {
      const lower = key.toLowerCase();
      if (lower.startsWith('utm_') || TRACKING_PARAM_EXACT.has(lower)) {
        url.searchParams.delete(key);
      }
    }
    return url.toString();
  } catch {
    return value;
  }
}

export function shortDisplayUrl(visibleUrl: string): string {
  return visibleUrl.replace(/^https?:\/\//i, '').replace(/\/$/, '');
}

function normalizeComparableUrl(value: string): string {
  return stripUrlTrackingParams(value.trim())
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .replace(/\/$/, '');
}

const AUTO_IDENTIFIER_LABEL_RE =
  /^(?:(?:github|repo):[\w-]+\/[\w.-]+(?:(?:#[1-9]\d*)|(?:@[\da-f]{7,40}))?|[\w-]+\/[\w.-]+(?:(?:#[1-9]\d*)|(?:@[\da-f]{7,40}))|github\.com\/[\w-]+\/[\w.-]+(?:\/[\w./#?=&%-]+)?|arXiv:\d{4}\.\d{4,5}(?:v\d+)?|CVE-\d{4}-\d{4,7}|(?:doi:)?10\.\d{4,9}\/\S+|(?:npm|pypi|crate|cargo|docker):\S+|(?:localhost|\d{1,3}(?:\.\d{1,3}){3})(?::\d{1,5})?(?:\/\S*)?)$/i;

export function isAutoOrBareLinkLabel(
  rawLabel: string | undefined,
  rawUrl: string,
  visibleUrl: string,
): boolean {
  const trimmed = rawLabel?.trim();
  if (!trimmed) return true;
  if (trimmed === rawUrl || trimmed === visibleUrl) return true;
  if (/^(?:https?:\/\/|www\.)/i.test(trimmed)) return true;
  const cmpLabel = normalizeComparableUrl(trimmed);
  if (cmpLabel === normalizeComparableUrl(rawUrl) || cmpLabel === normalizeComparableUrl(visibleUrl)) {
    return true;
  }
  const github = parseGitHubUrl(visibleUrl);
  if (github) {
    const bareGitHubLabel = trimmed.replace(/^(?:github|repo):/i, '').toLowerCase();
    if (
      bareGitHubLabel === github.label.toLowerCase()
      || (github.owner && github.repo && bareGitHubLabel === `${github.owner}/${github.repo}`.toLowerCase())
    ) {
      return true;
    }
  }
  return AUTO_IDENTIFIER_LABEL_RE.test(trimmed);
}

function safeDecodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function cleanPathnameTitle(url: URL, fallbackHost: string): string {
  const segments = url.pathname
    .split('/')
    .filter(Boolean)
    .map(safeDecodeSegment)
    .map(seg => maskChatSecrets(seg));
  if (segments.length === 0) return fallbackHost;
  return segments.slice(-2).join(' / ');
}

function isLocalOrPrivateHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (lower === 'localhost' || lower === '127.0.0.1' || lower === '[::1]' || lower === '0.0.0.0' || lower.endsWith('.local')) {
    return true;
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (!ipv4) return false;
  const [a, b] = [Number(ipv4[1]), Number(ipv4[2])];
  return a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
}

export function classifyUrlPresentation(displayUrl: string, rawAuthorLabel?: string): UrlPresentation {
  const visibleUrl = maskChatSecrets(stripUrlTrackingParams(displayUrl));
  const shortUrl = shortDisplayUrl(visibleUrl);
  const authorLabel = rawAuthorLabel?.trim() ? maskChatSecrets(rawAuthorLabel.trim()) : undefined;
  const hasProseLabel = !isAutoOrBareLinkLabel(authorLabel, displayUrl, visibleUrl);
  const proseText = hasProseLabel ? authorLabel : undefined;

  let url: URL;
  try {
    url = new URL(visibleUrl);
  } catch {
    return {
      kind: 'website',
      github: null,
      host: visibleUrl,
      hostWithPort: visibleUrl,
      visibleUrl,
      shortUrl,
      isLocalEndpoint: false,
      hasProseLabel,
      pill: { main: proseText ?? visibleUrl },
      address: { main: proseText ?? visibleUrl },
      reference: {
        siteLabel: visibleUrl,
        titleMain: proseText ?? visibleUrl,
        rowTitle: proseText ?? visibleUrl,
      },
    };
  }

  const host = url.hostname.replace(/^www\./i, '');
  const hostLower = host.toLowerCase();
  const hostWithPort = url.port ? `${host}:${url.port}` : host;
  const isLocal = isLocalOrPrivateHost(url.hostname);
  const origin = isLocal ? undefined : url.origin;
  const addressPath = `${url.pathname === '/' ? '' : url.pathname}${url.search}${url.hash}`;
  const pathTitle = cleanPathnameTitle(url, hostWithPort);
  const parts = url.pathname.split('/').filter(Boolean);

  // 1. GitHub URLs
  const github = parseGitHubUrl(visibleUrl);
  if (github) {
    const repoBase = github.owner && github.repo ? `${github.owner}/${github.repo}` : github.label;
    const dimPrefix = github.owner && github.repo ? `${github.owner}/` : undefined;
    const repoOnly = github.repo ?? github.label;
    const pillMain = repoBase;
    const pillSub = github.sub;
    const pillSubMono = github.subMono;

    const addressMain = proseText ?? (dimPrefix ? repoOnly : github.label);
    const addressDim = proseText ? undefined : dimPrefix;
    const addressDetail = proseText
      ? repoBase
      : github.sub
        ? github.sub
        : github.detail;

    const refTitleMain = proseText ?? (github.type === 'repo' && dimPrefix ? repoOnly : repoBase);
    const refTitlePrefix = !proseText && github.type === 'repo' ? dimPrefix : undefined;
    const refTitleSub = !proseText && github.sub ? github.sub : undefined;
    const rowTitle = proseText ?? (github.type === 'file' && github.sub ? `${repoBase} · ${github.sub}` : github.label);

    return {
      kind: 'github',
      github,
      host,
      hostWithPort,
      origin,
      visibleUrl,
      shortUrl,
      isLocalEndpoint: false,
      hasProseLabel,
      pill: { main: pillMain, sub: pillSub, subMono: pillSubMono },
      address: {
        dimPrefix: addressDim,
        main: addressMain,
        detail: addressDetail || undefined,
        detailMono: Boolean(!proseText && github.subMono),
      },
      reference: {
        siteLabel: 'GitHub',
        githubType: github.type,
        titleDimPrefix: refTitlePrefix,
        titleMain: refTitleMain,
        titleSub: refTitleSub,
        titleSubMono: github.subMono,
        rowTitle,
      },
    };
  }

  // 2. Localhost / Loopback / Private LAN endpoints
  if (isLocal) {
    const portSub = url.port ? `:${url.port}` : undefined;
    return {
      kind: 'local',
      github: null,
      host,
      hostWithPort,
      origin: undefined,
      visibleUrl,
      shortUrl,
      isLocalEndpoint: true,
      hasProseLabel,
      pill: { main: host, sub: portSub, subMono: Boolean(portSub) },
      address: {
        main: proseText ?? hostWithPort,
        detail: proseText ? hostWithPort : addressPath || undefined,
        detailMono: !proseText,
      },
      reference: {
        siteLabel: hostWithPort,
        titleMain: proseText ?? (addressPath || hostWithPort),
        rowTitle: proseText ?? (addressPath ? `${hostWithPort}${addressPath}` : hostWithPort),
      },
    };
  }

  // 3. arXiv
  if (hostLower === 'arxiv.org' && (parts[0] === 'abs' || parts[0] === 'pdf' || parts[0] === 'html') && parts[1]) {
    const paperId = maskChatSecrets(parts[1].replace(/\.pdf$/i, ''));
    return {
      kind: 'arxiv',
      github: null,
      host,
      hostWithPort,
      origin,
      visibleUrl,
      shortUrl,
      isLocalEndpoint: false,
      hasProseLabel,
      pill: { main: 'arXiv', sub: paperId },
      address: { main: proseText ?? `arXiv:${paperId}`, detail: host },
      reference: {
        siteLabel: 'arXiv',
        titleMain: proseText ?? 'arXiv',
        titleSub: proseText ? undefined : paperId,
        rowTitle: proseText ?? `arXiv:${paperId}`,
      },
    };
  }

  // 4. CVE / NVD
  const cveMatch = /(CVE-\d{4}-\d{4,7})/i.exec(url.pathname);
  if (cveMatch && (hostLower.includes('nist.gov') || hostLower.includes('cve.org') || hostLower.includes('mitre.org'))) {
    const cveId = cveMatch[1].toUpperCase();
    return {
      kind: 'cve',
      github: null,
      host,
      hostWithPort,
      origin,
      visibleUrl,
      shortUrl,
      isLocalEndpoint: false,
      hasProseLabel,
      pill: { main: cveId },
      address: { main: proseText ?? cveId, detail: host },
      reference: {
        siteLabel: host,
        titleMain: proseText ?? cveId,
        rowTitle: proseText ?? cveId,
      },
    };
  }

  // 5. DOI
  if (hostLower === 'doi.org' && /^10\.\d{4,9}\//.test(parts.join('/'))) {
    const doi = maskChatSecrets(parts.join('/'));
    return {
      kind: 'doi',
      github: null,
      host,
      hostWithPort,
      origin,
      visibleUrl,
      shortUrl,
      isLocalEndpoint: false,
      hasProseLabel,
      pill: { main: 'DOI', sub: doi, subMono: true },
      address: { main: proseText ?? `DOI ${doi}`, detail: host },
      reference: {
        siteLabel: 'DOI',
        titleMain: proseText ?? doi,
        rowTitle: proseText ?? `DOI ${doi}`,
      },
    };
  }

  // 6. Package registries (npm, PyPI, crates.io, Docker Hub)
  if (hostLower === 'npmjs.com' && parts[0] === 'package' && parts[1]) {
    const scoped = parts[1].startsWith('@') && parts[2] ? 2 : 1;
    const pkg = maskChatSecrets(parts.slice(1, 1 + scoped).join('/'));
    const ver = parts[1 + scoped] === 'v' && parts[2 + scoped] ? `v${maskChatSecrets(parts[2 + scoped])}` : undefined;
    return {
      kind: 'npm',
      github: null,
      host,
      hostWithPort,
      origin,
      visibleUrl,
      shortUrl,
      isLocalEndpoint: false,
      hasProseLabel,
      pill: { main: pkg, sub: ver, subMono: Boolean(ver) },
      address: { main: proseText ?? pkg, detail: ver ? `npm · ${ver}` : host },
      reference: {
        siteLabel: 'npm',
        titleMain: proseText ?? pkg,
        titleSub: proseText ? undefined : ver,
        rowTitle: proseText ?? (ver ? `${pkg}@${ver}` : pkg),
      },
    };
  }

  if (hostLower === 'pypi.org' && parts[0] === 'project' && parts[1]) {
    const pkg = maskChatSecrets(parts[1]);
    const ver = parts[2] ? maskChatSecrets(parts[2]) : undefined;
    return {
      kind: 'pypi',
      github: null,
      host,
      hostWithPort,
      origin,
      visibleUrl,
      shortUrl,
      isLocalEndpoint: false,
      hasProseLabel,
      pill: { main: pkg, sub: ver, subMono: Boolean(ver) },
      address: { main: proseText ?? pkg, detail: ver ? `PyPI · ${ver}` : host },
      reference: {
        siteLabel: 'PyPI',
        titleMain: proseText ?? pkg,
        titleSub: proseText ? undefined : ver,
        rowTitle: proseText ?? pkg,
      },
    };
  }

  if (hostLower === 'crates.io' && parts[0] === 'crates' && parts[1]) {
    const pkg = maskChatSecrets(parts[1]);
    const ver = parts[2] ? maskChatSecrets(parts[2]) : undefined;
    return {
      kind: 'crate',
      github: null,
      host,
      hostWithPort,
      origin,
      visibleUrl,
      shortUrl,
      isLocalEndpoint: false,
      hasProseLabel,
      pill: { main: pkg, sub: ver, subMono: Boolean(ver) },
      address: { main: proseText ?? pkg, detail: ver ? `crates.io · ${ver}` : host },
      reference: {
        siteLabel: 'crates.io',
        titleMain: proseText ?? pkg,
        titleSub: proseText ? undefined : ver,
        rowTitle: proseText ?? pkg,
      },
    };
  }

  if (hostLower === 'hub.docker.com' && (parts[0] === 'r' || parts[0] === '_') && parts[1]) {
    const image = maskChatSecrets(parts[0] === '_' ? parts[1] : `${parts[1]}/${parts[2] ?? ''}`.replace(/\/$/, ''));
    return {
      kind: 'docker',
      github: null,
      host,
      hostWithPort,
      origin,
      visibleUrl,
      shortUrl,
      isLocalEndpoint: false,
      hasProseLabel,
      pill: { main: image },
      address: { main: proseText ?? image, detail: 'Docker Hub' },
      reference: {
        siteLabel: 'Docker Hub',
        titleMain: proseText ?? image,
        rowTitle: proseText ?? image,
      },
    };
  }

  // 7. Linear / Jira / Figma / Video platforms
  if (hostLower === 'linear.app' && parts[1] === 'issue' && parts[2]) {
    const issueKey = maskChatSecrets(parts[2]);
    return {
      kind: 'linear',
      github: null,
      host,
      hostWithPort,
      origin,
      visibleUrl,
      shortUrl,
      isLocalEndpoint: false,
      hasProseLabel,
      pill: { main: 'Linear', sub: issueKey },
      address: { main: proseText ?? issueKey, detail: host },
      reference: {
        siteLabel: 'Linear',
        titleMain: proseText ?? issueKey,
        rowTitle: proseText ?? issueKey,
      },
    };
  }

  if ((hostLower.endsWith('.atlassian.net') || hostLower.includes('jira')) && parts[0] === 'browse' && parts[1]) {
    const issueKey = maskChatSecrets(parts[1]);
    return {
      kind: 'jira',
      github: null,
      host,
      hostWithPort,
      origin,
      visibleUrl,
      shortUrl,
      isLocalEndpoint: false,
      hasProseLabel,
      pill: { main: 'Jira', sub: issueKey },
      address: { main: proseText ?? issueKey, detail: host },
      reference: {
        siteLabel: 'Jira',
        titleMain: proseText ?? issueKey,
        rowTitle: proseText ?? issueKey,
      },
    };
  }

  if (hostLower === 'figma.com' && /^(?:design|file|proto|board)$/i.test(parts[0] ?? '') && parts[1]) {
    const boardName = parts[2] ? safeDecodeSegment(parts[2]).replace(/-/g, ' ') : 'Figma';
    return {
      kind: 'figma',
      github: null,
      host,
      hostWithPort,
      origin,
      visibleUrl,
      shortUrl,
      isLocalEndpoint: false,
      hasProseLabel,
      pill: { main: host },
      address: { main: proseText ?? maskChatSecrets(boardName), detail: host },
      reference: {
        siteLabel: 'Figma',
        titleMain: proseText ?? maskChatSecrets(boardName),
        rowTitle: proseText ?? maskChatSecrets(boardName),
      },
    };
  }

  if (
    hostLower === 'youtube.com'
    || hostLower.endsWith('.youtube.com')
    || hostLower === 'youtu.be'
    || hostLower === 'bilibili.com'
    || hostLower.endsWith('.bilibili.com')
    || hostLower === 'vimeo.com'
    || hostLower === 'loom.com'
  ) {
    const videoId = hostLower.includes('youtube.com')
      ? url.searchParams.get('v') ?? undefined
      : hostLower === 'youtu.be'
        ? parts[0]
        : hostLower.includes('bilibili.com') && parts[0] === 'video'
          ? parts[1]
          : undefined;
    const cleanId = videoId ? maskChatSecrets(videoId) : undefined;
    const siteName = hostLower.includes('youtu')
      ? 'YouTube'
      : hostLower.includes('bilibili')
        ? 'Bilibili'
        : host;
    return {
      kind: 'video',
      github: null,
      host,
      hostWithPort,
      origin,
      visibleUrl,
      shortUrl,
      isLocalEndpoint: false,
      hasProseLabel,
      pill: { main: host, sub: cleanId, subMono: Boolean(cleanId) },
      address: { main: proseText ?? (cleanId ? `${siteName} · ${cleanId}` : host), detail: proseText ? host : addressPath || undefined },
      reference: {
        siteLabel: siteName,
        titleMain: proseText ?? (cleanId ?? pathTitle),
        rowTitle: proseText ?? (cleanId ? `${siteName} · ${cleanId}` : pathTitle),
      },
    };
  }

  // 8. Standard Website / Docs URL
  return {
    kind: 'website',
    github: null,
    host,
    hostWithPort,
    origin,
    visibleUrl,
    shortUrl,
    isLocalEndpoint: false,
    hasProseLabel,
    pill: { main: host },
    address: {
      main: proseText ?? hostWithPort,
      detail: proseText ? hostWithPort : addressPath || undefined,
    },
    reference: {
      siteLabel: hostWithPort,
      titleMain: proseText ?? pathTitle,
      rowTitle: proseText ?? pathTitle,
    },
  };
}
