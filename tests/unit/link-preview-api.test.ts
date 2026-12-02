import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readLinkPreview } from '../../electron/services/link-preview';

const { fetchPublic, pinHostname, destroy, proxyDestroy, proxyUris, decodeImage, resizeImage } = vi.hoisted(() => ({
  fetchPublic: vi.fn(),
  pinHostname: vi.fn(),
  destroy: vi.fn(),
  proxyDestroy: vi.fn(),
  proxyUris: [] as string[],
  decodeImage: vi.fn(),
  resizeImage: vi.fn(),
}));

vi.mock('../../openclaw_runtime/src/infra/net/ssrf', () => ({ resolvePinnedHostname: pinHostname }));
vi.mock('undici', () => ({
  fetch: fetchPublic,
  Agent: class {
    destroy = destroy;
  },
  ProxyAgent: class {
    destroy = proxyDestroy;
    constructor(opts: { uri: string }) {
      proxyUris.push(opts.uri);
    }
  },
}));
vi.mock('electron', () => ({ nativeImage: { createFromBuffer: decodeImage } }));

function response(body: string, type: string) {
  return new Response(body, { headers: { 'content-type': type } });
}

const savedProxyEnv: Record<string, string | undefined> = {};
const proxyKeys = ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'ALL_PROXY', 'all_proxy', 'NO_PROXY', 'no_proxy'];

beforeEach(() => {
  vi.clearAllMocks();
  fetchPublic.mockReset();
  pinHostname.mockReset();
  proxyUris.length = 0;
  for (const key of proxyKeys) {
    savedProxyEnv[key] = process.env[key];
    delete process.env[key];
  }
  pinHostname.mockResolvedValue({ lookup: vi.fn() });
  decodeImage.mockReturnValue({ isEmpty: () => false, getSize: () => ({ width: 640, height: 320 }), resize: resizeImage });
  resizeImage.mockReturnValue({ toDataURL: () => 'data:image/png;base64,AAAA' });
});

afterEach(() => {
  for (const key of proxyKeys) {
    if (savedProxyEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedProxyEnv[key];
  }
});

describe('link metadata in Main', () => {
  it('keeps disallowed destinations and credential-like query values out of the preview request', async () => {
    for (const url of ['https://localhost/preview', 'file:///notes.txt', 'https://example.org/?access_token=fixture', 'https://example.org:8443/']) {
      expect(await readLinkPreview({ url })).toBeNull();
    }
    expect(fetchPublic).not.toHaveBeenCalled();
  });

  it('reads a favicon from the origin and shares the result across page paths', async () => {
    fetchPublic.mockResolvedValueOnce(response('raster', 'image/png'));
    const [first, second] = await Promise.all([
      readLinkPreview({ url: 'https://icons.example.org/topic?ref=fixture#one', mode: 'favicon' }),
      readLinkPreview({ url: 'https://icons.example.org/another-page', mode: 'favicon' }),
    ]);
    expect(first).toEqual({ favicon: 'data:image/png;base64,AAAA' });
    expect(second).toEqual(first);
    expect(fetchPublic).toHaveBeenCalledTimes(1);
    expect(fetchPublic.mock.calls[0][0].href).toBe('https://icons.example.org/favicon.ico');
    expect(fetchPublic.mock.calls[0][1]).toMatchObject({ redirect: 'manual' });
    expect(pinHostname).toHaveBeenCalledWith('icons.example.org');
    expect(resizeImage).toHaveBeenCalledWith({ width: 32 });
  });

  it('uses a declared raster icon if the standard path is unavailable', async () => {
    fetchPublic.mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(response('<head><link rel="icon" href="/brand/logo.png"><meta property="og:image" content="/cover.png"></head>', 'text/html'))
      .mockResolvedValueOnce(response('raster', 'image/png'));
    expect(await readLinkPreview({ url: 'https://brand.example.org/private-path', mode: 'favicon' }))
      .toEqual({ favicon: 'data:image/png;base64,AAAA' });
    expect(fetchPublic.mock.calls.map(([url]) => url.href)).toEqual([
      'https://brand.example.org/favicon.ico', 'https://brand.example.org/', 'https://brand.example.org/brand/logo.png',
    ]);
  });

  it('sanitizes and rasterizes declared SVG favicons to bounded PNG data URLs', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" onload="alert(1)"><script>alert(1)</script><circle cx="16" cy="16" r="14" fill="#3c790a"/></svg>';
    fetchPublic.mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(response('<head><link rel="icon" type="image/svg+xml" href="/logo.svg"></head>', 'text/html'))
      .mockResolvedValueOnce(response(svg, 'image/svg+xml'));
    const result = await readLinkPreview({ url: 'https://svg-icon.example.org/spec', mode: 'favicon' });
    expect(result?.favicon).toMatch(/^data:image\/png;base64,/);
  });

  it('admits signed og:image subresource URLs while still blocking private subresource targets', async () => {
    const signedPage = response(
      '<head><meta property="og:title" content="loading.js"><meta property="og:image" content="https://nextjs.org/api/og?title=loading.js&amp;sig=82fbdb0d114a20f6"></head>',
      'text/html',
    );
    fetchPublic.mockResolvedValueOnce(signedPage).mockResolvedValueOnce(response('raster', 'image/png'));
    expect(await readLinkPreview({ url: 'https://nextjs.org/docs/loading' })).toEqual({
      title: 'loading.js',
      description: undefined,
      thumbnail: 'data:image/png;base64,AAAA',
    });

    const privateImgPage = response(
      '<head><meta property="og:title" content="Safe title"><meta property="og:image" content="http://127.0.0.1/secret.png"></head>',
      'text/html',
    );
    fetchPublic.mockResolvedValueOnce(privateImgPage);
    expect(await readLinkPreview({ url: 'https://private-sub.example.org/doc' })).toEqual({
      title: 'Safe title',
      description: undefined,
      thumbnail: undefined,
    });
    expect(fetchPublic).toHaveBeenCalledTimes(3);
  });

  it('queues bursts of more than 8 distinct origins instead of dropping favicons', async () => {
    fetchPublic.mockImplementation(async () => response('raster', 'image/png'));
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, idx) =>
        readLinkPreview({ url: `https://site-${idx}.example.org/page`, mode: 'favicon' }),
      ),
    );
    expect(results.every(item => item?.favicon === 'data:image/png;base64,AAAA')).toBe(true);
  });

  it('routes through ProxyAgent when HTTPS_PROXY is set while still honoring SsrFBlockedError', async () => {
    process.env.HTTPS_PROXY = 'http://127.0.0.1:7897';
    fetchPublic.mockResolvedValueOnce(response('raster', 'image/png'));
    const ok = await readLinkPreview({ url: 'https://proxied-ok.example.org/', mode: 'favicon' });
    expect(ok).toEqual({ favicon: 'data:image/png;base64,AAAA' });
    expect(proxyUris).toEqual(['http://127.0.0.1:7897']);
    expect(proxyDestroy).toHaveBeenCalledOnce();

    const blocked = Object.assign(new Error('private IP'), { name: 'SsrFBlockedError' });
    pinHostname.mockRejectedValueOnce(blocked);
    expect(await readLinkPreview({ url: 'https://rebind-attack.example.org/', mode: 'favicon' })).toBeNull();
  });

  it('uses the final page URL for a relative cover and preserves metadata when the image is unavailable', async () => {
    const page = response('<head><title>Default</title><meta property="og:title" content="Design &amp; layout"><meta name="description" content="A plain summary"><meta property="og:image" content="../cover.png"></head>', 'text/html; charset=utf-8');
    fetchPublic.mockResolvedValueOnce(Response.redirect('https://www.example.org/updated/guide')).mockResolvedValueOnce(page).mockRejectedValueOnce(new Error('unavailable'));
    expect(await readLinkPreview({ url: 'https://example.org/preview-document' })).toEqual({
      title: 'Design & layout', description: 'A plain summary', thumbnail: undefined,
    });
    expect(fetchPublic.mock.calls[2][0].href).toBe('https://www.example.org/cover.png');
    expect(destroy).toHaveBeenCalledTimes(3);
  });

  it('validates redirect destinations before any subsequent read', async () => {
    fetchPublic.mockResolvedValueOnce(Response.redirect('https://localhost/preview'));
    expect(await readLinkPreview({ url: 'https://example.org/refused-redirect' })).toBeNull();
    expect(fetchPublic).toHaveBeenCalledTimes(1);
    expect(destroy).toHaveBeenCalledOnce();
  });
});
