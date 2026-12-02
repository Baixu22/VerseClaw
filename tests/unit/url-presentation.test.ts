import { describe, expect, it } from 'vitest';
import {
  classifyUrlPresentation,
  cleanPathnameTitle,
  isAutoOrBareLinkLabel,
  shortDisplayUrl,
  stripUrlTrackingParams,
} from '@/lib/url-presentation';

describe('url-presentation', () => {
  it('strips tracking parameters while keeping functional query parameters', () => {
    expect(
      stripUrlTrackingParams('https://example.org/docs/guide?utm_source=chatgpt.com&utm_medium=referral&fbclid=abc&mode=full#sec-2'),
    ).toBe('https://example.org/docs/guide?mode=full#sec-2');
  });

  it('formats short display URLs without protocol or root trailing slash', () => {
    expect(shortDisplayUrl('https://streams.spec.whatwg.org/')).toBe('streams.spec.whatwg.org');
    expect(shortDisplayUrl('https://react.dev/reference/react/useTransition')).toBe('react.dev/reference/react/useTransition');
  });

  it('derives clean pathname titles without query or hash fragments', () => {
    const url = new URL('https://example.org/very/long/path/reading/column?query=alpha&filter=beta#section-3');
    expect(cleanPathnameTitle(url, 'example.org')).toBe('reading / column');
  });

  it('distinguishes human prose labels from bare URLs and auto-linked shorthands', () => {
    expect(isAutoOrBareLinkLabel('useTransition 文档', 'https://react.dev/reference/react/useTransition', 'https://react.dev/reference/react/useTransition')).toBe(false);
    expect(isAutoOrBareLinkLabel('React issue #28000', 'https://github.com/facebook/react/issues/28000', 'https://github.com/facebook/react/issues/28000')).toBe(false);
    expect(isAutoOrBareLinkLabel('facebook/react', 'https://github.com/facebook/react', 'https://github.com/facebook/react')).toBe(true);
    expect(classifyUrlPresentation('https://github.com/facebook/react', 'facebook/react').hasProseLabel).toBe(false);
    expect(isAutoOrBareLinkLabel('facebook/react#28000', 'https://github.com/facebook/react/issues/28000', 'https://github.com/facebook/react/issues/28000')).toBe(true);
    expect(isAutoOrBareLinkLabel('vercel/next.js@a1b2c3d', 'https://github.com/vercel/next.js/commit/a1b2c3d', 'https://github.com/vercel/next.js/commit/a1b2c3d')).toBe(true);
    expect(isAutoOrBareLinkLabel('arXiv:2310.06825', 'https://arxiv.org/abs/2310.06825', 'https://arxiv.org/abs/2310.06825')).toBe(true);
    expect(isAutoOrBareLinkLabel('CVE-2024-3094', 'https://nvd.nist.gov/vuln/detail/CVE-2024-3094', 'https://nvd.nist.gov/vuln/detail/CVE-2024-3094')).toBe(true);
  });

  it('classifies GitHub repositories, PRs, issues, commits, files, and releases', () => {
    const repo = classifyUrlPresentation('https://github.com/vercel/next.js');
    expect(repo.kind).toBe('github');
    expect(repo.address).toEqual({ dimPrefix: 'vercel/', main: 'next.js', detail: undefined, detailMono: false });

    const pr = classifyUrlPresentation('https://github.com/facebook/react/pull/27453');
    expect(pr.pill).toEqual({ main: 'facebook/react', sub: '#27453', subMono: undefined });
    expect(pr.reference.githubType).toBe('pr');
    expect(pr.reference.titleMain).toBe('facebook/react');
    expect(pr.reference.titleSub).toBe('#27453');

    const commit = classifyUrlPresentation('https://github.com/vercel/next.js/commit/a1b2c3d4e5f6', 'vercel/next.js@a1b2c3d');
    expect(commit.hasProseLabel).toBe(false);
    expect(commit.pill).toEqual({ main: 'vercel/next.js', sub: 'a1b2c3d', subMono: true });

    const file = classifyUrlPresentation('https://github.com/facebook/react/blob/main/packages/react/index.js#L10-L20');
    expect(file.pill).toEqual({ main: 'facebook/react', sub: 'index.js#L10-L20', subMono: true });
  });

  it('classifies arXiv, CVE, DOI, npm, Linear, video, and local endpoints', () => {
    const arxiv = classifyUrlPresentation('https://arxiv.org/abs/2310.06825', 'arXiv:2310.06825');
    expect(arxiv.kind).toBe('arxiv');
    expect(arxiv.hasProseLabel).toBe(false);
    expect(arxiv.pill).toEqual({ main: 'arXiv', sub: '2310.06825' });

    const cve = classifyUrlPresentation('https://nvd.nist.gov/vuln/detail/CVE-2024-3094', 'CVE-2024-3094');
    expect(cve.kind).toBe('cve');
    expect(cve.pill).toEqual({ main: 'CVE-2024-3094' });

    const npm = classifyUrlPresentation('https://www.npmjs.com/package/@assistant-ui/react/v/0.7.0');
    expect(npm.kind).toBe('npm');
    expect(npm.pill).toEqual({ main: '@assistant-ui/react', sub: 'v0.7.0', subMono: true });

    const linear = classifyUrlPresentation('https://linear.app/clawx/issue/CLW-108/url-capsule-design');
    expect(linear.kind).toBe('linear');
    expect(linear.pill).toEqual({ main: 'Linear', sub: 'CLW-108' });

    const local = classifyUrlPresentation('http://localhost:5173/settings?tab=general');
    expect(local.kind).toBe('local');
    expect(local.isLocalEndpoint).toBe(true);
    expect(local.origin).toBeUndefined();
    expect(local.pill).toEqual({ main: 'localhost', sub: ':5173', subMono: true });
    expect(local.address.main).toBe('localhost:5173');
    expect(local.address.detail).toBe('/settings?tab=general');
  });
});
