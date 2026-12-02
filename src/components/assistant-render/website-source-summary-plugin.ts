import type { Element, Root, Text } from 'hast';
import { maskChatSecrets } from '@/lib/chat-display-text';
import { classifyUrlPresentation, stripUrlTrackingParams } from '@/lib/url-presentation';
import { sanitizeResourceUrl } from '@/pages/Chat/conversation-resources';

export type WebsiteSource = {
  url: string;
  title?: string;
  host: string;
  origin?: string;
  kind?: string;
  githubType?: string;
};

export function appendWebsiteSourceSummary() {
  return (tree: Root) => {
    const sources = new Map<string, WebsiteSource>();

    function textContent(node: Element | Text): string {
      if (node.type === 'text') return node.value;
      return node.children.map(child => child.type === 'text'
        ? child.value
        : child.type === 'element' ? textContent(child) : '').join('');
    }

    function toWebsiteSource(rawHref: string, rawText: string): WebsiteSource | null {
      const resource = sanitizeResourceUrl(rawHref);
      if (!resource.displayUrl || !resource.openUrl || !/^https?:\/\//i.test(resource.displayUrl)) return null;
      const cleanText = maskChatSecrets(rawText.trim());
      const info = classifyUrlPresentation(resource.displayUrl, cleanText || undefined);
      return {
        url: resource.displayUrl,
        title: info.hasProseLabel ? cleanText : undefined,
        host: info.hostWithPort,
        origin: info.origin,
        kind: info.kind,
        githubType: info.github?.type,
      };
    }

    function sourceFromListItem(item: Element): WebsiteSource | null {
      let anchor: Element | undefined;
      let valid = true;
      const visitItem = (node: Root | Element | Text, insideLink = false) => {
        if (!valid) return;
        if (node.type === 'text') {
          if (!insideLink && node.value.trim()) valid = false;
          return;
        }
        if (node.type === 'element' && node.tagName === 'a') {
          if (insideLink || anchor || typeof node.properties.href !== 'string') valid = false;
          else anchor = node;
          return;
        }
        if ('children' in node) {
          if (node.type === 'element' && !['li', 'p', 'em', 'strong', 'del', 'span'].includes(node.tagName)) {
            valid = false;
            return;
          }
          for (const child of node.children) {
            if (child.type === 'text' || child.type === 'element') {
              visitItem(child, insideLink);
            }
          }
        }
      };
      visitItem(item);
      if (!valid || !anchor || typeof anchor.properties.href !== 'string') return null;
      return toWebsiteSource(anchor.properties.href, textContent(anchor));
    }

    function visit(parent: Root | Element) {
      for (const child of parent.children) {
        if (child.type !== 'element') continue;
        if (child.tagName === 'ul') {
          const items = child.children.filter((node): node is Element => node.type === 'element' && node.tagName === 'li');
          const hasOtherContent = child.children.some(node => node.type === 'text'
            ? Boolean(node.value.trim())
            : node.type !== 'element' || node.tagName !== 'li');
          if (items.length && !hasOtherContent) {
            const listSources = items.map(sourceFromListItem);
            if (listSources.every((source): source is WebsiteSource => source !== null)) {
              child.properties.dataReferenceSourceGrid = JSON.stringify(listSources);
            }
          }
        }
        if (child.tagName === 'a' && typeof child.properties.href === 'string') {
          const source = toWebsiteSource(child.properties.href, textContent(child));
          if (source) {
            const dedupeKey = stripUrlTrackingParams(source.url);
            const existing = sources.get(dedupeKey);
            if (!existing) {
              sources.set(dedupeKey, source);
            } else if (!existing.title && source.title) {
              sources.set(dedupeKey, { ...existing, title: source.title });
            }
          }
        }
        visit(child);
      }
    }

    visit(tree);
    if (sources.size < 3) return;
    tree.children.push({
      type: 'element',
      tagName: 'button',
      properties: { dataReferenceSummary: JSON.stringify([...sources.values()]) },
      children: [],
    });
  };
}
