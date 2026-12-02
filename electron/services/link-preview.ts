import { load } from 'cheerio/slim';
import * as electronModule from 'electron';
import { Agent, ProxyAgent, fetch as fetchWithDispatcher, type Dispatcher, type Response } from 'undici';
import type { LinkPreviewResult } from '@shared/host-api/contract';
import { linkPreviewRequestUrl, linkPreviewSubresourceUrl } from '@shared/security/link-preview';
import { resolvePinnedHostname } from '../../openclaw_runtime/src/infra/net/ssrf';
import { normalizeProxyServer, resolveProxySettings } from '../utils/proxy';
import { isRecord } from './payload-utils';

const CACHE_TTL_MS = 10 * 60_000;
const MAX_CACHE_ENTRIES = 96;
const MAX_ACTIVE_REQUESTS = 4;
const MAX_QUEUED_REQUESTS = 24;
const MAX_ACTIVE_ICONS = 8;
const MAX_QUEUED_ICONS = 64;
const MAX_HTML_BYTES = 256 * 1024;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const MAX_ICON_BYTES = 512 * 1024;
const MAX_SVG_ICON_BYTES = 128 * 1024;
const MAX_REDIRECT_HOPS = 4;
const HTML_TYPES = new Set(['text/html', 'application/xhtml+xml']);
const RASTER_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const ICON_TYPES = new Set([
  ...RASTER_TYPES,
  'image/svg+xml',
  'image/x-icon',
  'image/vnd.microsoft.icon',
  'image/ico',
  'application/octet-stream',
]);
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const FORBIDDEN_SVG_TAGS =
  'script, foreignObject, iframe, object, embed, audio, video, image, feImage, animate, animateMotion, animateTransform, set, mpath';

const cache = new Map<string, { preview: LinkPreviewResult; expiresAt: number }>();
const pendingPreviews = new Map<string, Promise<LinkPreviewResult>>();
const pendingIcons = new Map<string, Promise<LinkPreviewResult>>();

function createConcurrencyLimiter(maxActive: number, maxQueued: number) {
  let active = 0;
  const queue: Array<() => void> = [];
  return async function runWithLimit<T>(fn: () => Promise<T>): Promise<T | null> {
    if (active >= maxActive) {
      if (queue.length >= maxQueued) return null;
      await new Promise<void>(resolve => {
        queue.push(resolve);
      });
    }
    active++;
    try {
      return await fn();
    } finally {
      active--;
      const next = queue.shift();
      next?.();
    }
  };
}

const runPreviewSlot = createConcurrencyLimiter(MAX_ACTIVE_REQUESTS, MAX_QUEUED_REQUESTS);
const runIconSlot = createConcurrencyLimiter(MAX_ACTIVE_ICONS, MAX_QUEUED_ICONS);

function cleanText(value: unknown, limit: number): string | undefined {
  if (typeof value !== 'string') return;
  return value.replace(/\s+/g, ' ').replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, '').trim().slice(0, limit) || undefined;
}

function isBypassedByNoProxy(hostname: string, rawBypass: string): boolean {
  if (!rawBypass.trim()) return false;
  const host = hostname.toLowerCase();
  for (const rawRule of rawBypass.split(/[,\n;]/)) {
    const rule = rawRule.trim().toLowerCase();
    if (!rule) continue;
    if (rule === '*') return true;
    const cleanRule = rule.replace(/^\*\./, '.').replace(/:\d+$/, '');
    if (cleanRule.startsWith('.')) {
      if (host === cleanRule.slice(1) || host.endsWith(cleanRule)) return true;
    } else if (host === cleanRule || host.endsWith('.' + cleanRule)) {
      return true;
    }
  }
  return false;
}

async function resolveUpstreamProxyUrl(target: URL): Promise<string | undefined> {
  if (typeof ProxyAgent !== 'function') return undefined;
  try {
    const maybeApp = (electronModule as { app?: { isReady?: () => boolean } }).app;
    if (maybeApp?.isReady?.()) {
      const { getAllSettings } = await import('../utils/store');
      const settings = await getAllSettings();
      if (settings.proxyEnabled) {
        const resolved = resolveProxySettings(settings);
        if (!isBypassedByNoProxy(target.hostname, resolved.bypassRules)) {
          const candidate = target.protocol === 'https:' ? resolved.httpsProxy : resolved.httpProxy;
          if (candidate) return candidate;
        }
      }
    }
  } catch {
    // Non-Electron or uninitialized store environments fall through to env proxy variables.
  }

  const noProxy = process.env.NO_PROXY || process.env.no_proxy || '';
  if (isBypassedByNoProxy(target.hostname, noProxy)) return undefined;
  const rawEnvProxy = target.protocol === 'https:'
    ? (process.env.HTTPS_PROXY || process.env.https_proxy || process.env.ALL_PROXY || process.env.all_proxy)
    : (process.env.HTTP_PROXY || process.env.http_proxy || process.env.ALL_PROXY || process.env.all_proxy);
  const normalized = normalizeProxyServer(rawEnvProxy ?? '');
  return normalized || undefined;
}

async function readBytes(response: Response, limit: number, allowPrefix: boolean): Promise<Buffer | null> {
  if (!response.body) return null;
  if (!allowPrefix && Number(response.headers.get('content-length')) > limit) return null;
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(parts, size);
      const capacity = limit - size;
      if (value.length > capacity) {
        if (!allowPrefix) return null;
        parts.push(value.subarray(0, capacity));
        return Buffer.concat(parts, limit);
      }
      parts.push(value);
      size += value.length;
    }
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function createGuardedDispatcher(hostname: string, proxyUrl: string | undefined): Promise<Dispatcher | null> {
  if (!proxyUrl) {
    const pinned = await resolvePinnedHostname(hostname);
    return new Agent({ connect: { lookup: pinned.lookup }, allowH2: false });
  }
  try {
    await resolvePinnedHostname(hostname);
  } catch (err) {
    const isSsrfBlock = (err as { name?: string } | null)?.name === 'SsrFBlockedError';
    const message = err instanceof Error ? err.message : String(err);
    // Fake-IP transparent proxies map external domains to RFC 2544 benchmark space (198.18.0.0/15);
    // every other SSRF block (loopback, RFC1918 LAN, link-local/metadata) must still abort.
    if (isSsrfBlock && !/\b198\.1[89]\.\d+\.\d+\b/.test(message)) {
      throw err;
    }
  }
  return new ProxyAgent({ uri: proxyUrl, allowH2: false });
}

async function readPublicResource(
  url: URL,
  signal: AbortSignal,
  accept: string,
  types: ReadonlySet<string>,
  limit: number,
  allowPrefix = false,
  allowSubresourceQuery = false,
) {
  const admitUrl = allowSubresourceQuery ? linkPreviewSubresourceUrl : linkPreviewRequestUrl;
  let current = url;
  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    signal.throwIfAborted();
    const proxyUrl = await resolveUpstreamProxyUrl(current);
    signal.throwIfAborted();
    const dispatcher = await createGuardedDispatcher(current.hostname, proxyUrl);
    if (!dispatcher) return null;
    signal.throwIfAborted();
    let response: Response | undefined;
    try {
      response = await fetchWithDispatcher(current, {
        dispatcher,
        signal,
        redirect: 'manual',
        headers: { accept, 'user-agent': 'Verse-Claw-Link-Preview' },
      });
      if (REDIRECTS.has(response.status)) {
        const location = response.headers.get('location');
        const next = location && admitUrl(new URL(location, current).href);
        if (!next || (current.protocol === 'https:' && next.protocol !== 'https:')) return null;
        current = next;
        continue;
      }
      const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? '';
      if (!response.ok || !types.has(contentType)) return null;
      const bytes = await readBytes(response, limit, allowPrefix);
      return bytes ? { bytes, contentType, finalUrl: current.href } : null;
    } finally {
      void response?.body?.cancel().catch(() => {});
      await dispatcher.destroy();
    }
  }
  return null;
}

function sanitizeSvgMarkup(bytes: Buffer): Buffer | null {
  if (bytes.length === 0 || bytes.length > MAX_SVG_ICON_BYTES) return null;
  const raw = bytes.toString('utf8');
  if (!/<svg[\s>]/i.test(raw)) return null;
  const $ = load(raw, { xmlMode: true });
  const root = $('svg').first();
  if (root.length === 0) return null;
  $(FORBIDDEN_SVG_TAGS).remove();
  for (const el of $('*').toArray()) {
    const attribs = $(el).attr();
    if (!attribs) continue;
    for (const [name, val] of Object.entries(attribs)) {
      const lower = name.toLowerCase();
      if (lower.startsWith('on')) {
        $(el).removeAttr(name);
        continue;
      }
      if ((lower === 'href' || lower === 'xlink:href') && !val.trim().startsWith('#')) {
        $(el).removeAttr(name);
        continue;
      }
      if (
        (lower === 'style' || lower === 'fill' || lower === 'stroke' || lower === 'filter' || lower === 'clip-path' || lower === 'mask')
        && (/url\(\s*['"]?(?!#)/i.test(val) || /@import|expression\s*\(/i.test(val))
      ) {
        $(el).removeAttr(name);
      }
    }
  }
  if (!root.attr('xmlns')) root.attr('xmlns', 'http://www.w3.org/2000/svg');
  return Buffer.from($.xml(root), 'utf8');
}

async function decodeWithSharp(bytes: Buffer, maxDimension: number, isSvg = false): Promise<string | undefined> {
  try {
    const sharpMod = await import('sharp');
    const sharpFn = sharpMod.default ?? sharpMod;
    const pipeline = isSvg
      ? sharpFn(bytes, { density: 144, limitInputPixels: 16_000_000 }).resize(maxDimension, maxDimension, {
          fit: 'contain',
          background: { r: 0, g: 0, b: 0, alpha: 0 },
        })
      : sharpFn(bytes, { limitInputPixels: 16_000_000 }).resize({
          width: maxDimension,
          height: maxDimension,
          fit: 'inside',
          withoutEnlargement: true,
        });
    const png = await pipeline.png().toBuffer();
    return 'data:image/png;base64,' + png.toString('base64');
  } catch {
    return undefined;
  }
}

async function readPreviewImage(rawUrl: unknown, base: string, signal: AbortSignal, favicon = false) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return;
  try {
    const url = linkPreviewSubresourceUrl(new URL(rawUrl, base).href);
    if (!url) return;
    const types = favicon ? ICON_TYPES : RASTER_TYPES;
    const image = await readPublicResource(
      url,
      signal,
      [...types].join(','),
      types,
      favicon ? MAX_ICON_BYTES : MAX_IMAGE_BYTES,
      false,
      true,
    );
    if (!image) return;
    if (favicon && image.bytes.length >= 22 && image.bytes.readUInt32LE(0) === 0x00010000) {
      const entries = image.bytes.readUInt16LE(4);
      if (entries > 0 && 6 + entries * 16 <= image.bytes.length) {
        return 'data:image/x-icon;base64,' + image.bytes.toString('base64');
      }
    }
    const maxDimension = favicon ? 32 : 480;
    if (favicon && (image.contentType === 'image/svg+xml' || /^\s*(?:<\?xml[^>]*>\s*)?<svg[\s>]/i.test(image.bytes.subarray(0, 512).toString('utf8')))) {
      const cleanSvg = sanitizeSvgMarkup(image.bytes);
      if (!cleanSvg) return;
      return await decodeWithSharp(cleanSvg, maxDimension, true);
    }
    const createFromBuffer = electronModule.nativeImage?.createFromBuffer;
    if (typeof createFromBuffer === 'function') {
      const decoded = createFromBuffer(image.bytes);
      if (!decoded.isEmpty()) {
        const { width, height } = decoded.getSize();
        if (width * height > 16_000_000) return;
        const scaled = Math.max(width, height) > maxDimension
          ? decoded.resize(width >= height ? { width: maxDimension } : { height: maxDimension })
          : decoded;
        return scaled.toDataURL();
      }
    }
    return await decodeWithSharp(image.bytes, maxDimension, false);
  } catch (err) {
    if ((err as { name?: string } | null)?.name === 'SsrFBlockedError') throw err;
    return;
  }
}

async function readWebsiteHead(url: URL, signal: AbortSignal, limit = MAX_HTML_BYTES) {
  const result = await readPublicResource(
    url, signal, 'text/html,application/xhtml+xml', HTML_TYPES, limit, true, false,
  );
  if (!result) return null;
  const html = result.bytes.toString('utf8');
  const headEnd = html.search(/<\/head\s*>/i);
  return { $: load(headEnd === -1 ? html : html.slice(0, headEnd + 7)), finalUrl: result.finalUrl };
}

async function readWebsiteIcon(origin: URL, signal: AbortSignal): Promise<LinkPreviewResult> {
  const standardIcon = new URL('/favicon.ico', origin).href;
  const direct = await readPreviewImage(standardIcon, origin.href, signal, true);
  if (direct) return { favicon: direct };
  const head = await readWebsiteHead(origin, signal, MAX_HTML_BYTES);
  if (!head) return null;
  const seen = new Set<string>([standardIcon]);
  const candidates: string[] = [];
  const selector = 'link[rel~="icon"], link[rel="shortcut icon"], link[rel~="apple-touch-icon"], link[rel="fluid-icon"], link[rel="mask-icon"]';
  for (const el of head.$(selector).toArray()) {
    const href = head.$(el).attr('href')?.trim();
    if (!href) continue;
    try {
      const resolved = new URL(href, head.finalUrl).href;
      if (seen.has(resolved)) continue;
      seen.add(resolved);
      candidates.push(href);
      if (candidates.length >= 3) break;
    } catch {
      // Ignore malformed icon hrefs.
    }
  }
  for (const candidate of candidates) {
    const favicon = await readPreviewImage(candidate, head.finalUrl, signal, true);
    if (favicon) return { favicon };
  }
  return null;
}

async function readWebsite(url: URL, signal: AbortSignal): Promise<LinkPreviewResult> {
  const head = await readWebsiteHead(url, signal);
  if (!head) return null;
  const { $, finalUrl } = head;
  const meta = (key: string) => {
    const lowerKey = key.toLowerCase();
    for (const el of $('meta[property], meta[name], meta[itemprop]').toArray()) {
      const prop = ($(el).attr('property') ?? $(el).attr('name') ?? $(el).attr('itemprop') ?? '').trim().toLowerCase();
      if (prop === lowerKey) {
        const content = $(el).attr('content');
        if (content?.trim()) return content;
      }
    }
    return undefined;
  };
  const title = cleanText(meta('og:title') || meta('twitter:title') || $('title').first().text(), 160);
  const description = cleanText(meta('og:description') || meta('description') || meta('twitter:description'), 320);
  const thumbnail = await readPreviewImage(
    meta('og:image:secure_url') || meta('og:image:url') || meta('og:image') || meta('twitter:image') || meta('twitter:image:src'),
    finalUrl,
    signal,
  );
  return title || description || thumbnail ? { title, description, thumbnail } : null;
}

export async function readLinkPreview(payload: unknown): Promise<LinkPreviewResult> {
  if (!isRecord(payload)) return null;
  const url = linkPreviewRequestUrl(payload.url);
  if (!url) return null;
  const favicon = payload.mode === 'favicon';
  const key = favicon ? 'favicon:' + url.origin : url.href;
  const cached = cache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.preview;
  cache.delete(key);
  const pending = favicon ? pendingIcons : pendingPreviews;
  const active = pending.get(key);
  if (active) return active;

  const runSlot = favicon ? runIconSlot : runPreviewSlot;
  const request = runSlot(async () => {
    const signal = AbortSignal.timeout(favicon ? 9000 : 10000);
    return await (favicon ? readWebsiteIcon(new URL(url.origin), signal) : readWebsite(url, signal));
  })
    .catch(() => null)
    .then(preview => {
      if (preview || favicon) {
        if (cache.size >= MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value!);
        cache.set(key, { preview, expiresAt: Date.now() + (preview ? CACHE_TTL_MS : 60_000) });
      }
      return preview;
    })
    .finally(() => { pending.delete(key); });
  pending.set(key, request);
  return request;
}
