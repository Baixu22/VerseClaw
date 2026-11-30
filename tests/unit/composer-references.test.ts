import { describe, expect, it } from 'vitest';
import {
  collectDraftReferences,
  segmentPromptSpans,
  type ResidentEntityCatalog,
} from '@/lib/composer-references';
import { buildResidentMentionItems, parseResidentMentionInput } from '@/components/chat/ResidentMentionPalette';

const sessions = new Map([
  ['session-123', { key: 'agent:main:review', label: 'Review notes' }],
  ['agent:main:review', { key: 'agent:main:review', label: 'Review notes' }],
  ['ambiguous', null],
]);
const collect = (draft: string) => collectDraftReferences(draft, sessions);

describe('references in an unsent prompt', () => {
  it('finds different resources in one Chinese sentence, in order, and deduplicates aliases', () => {
    const draft = '参考 facebook/react，检查 src/App.tsx:42，使用 npm install zod@3.22.4，主色 #0ea5e9，画布 1280×720，继续 session-123 和 agent:main:review。';
    const refs = collect(draft);
    expect(refs.map(r => r.kind)).toEqual(['repo', 'path', 'npm', 'color', 'size', 'session']);
    expect(refs.map(r => r.label)).toEqual(['facebook/react', 'App.tsx:42', 'zod', '#0EA5E9', '1280 × 720', 'Review notes']);
    expect(refs[2].target).toBe('https://www.npmjs.com/package/zod/v/3.22.4');
    expect(refs[4].badge).toBe('16:9');
  });

  it('distinguishes repositories, pull requests, commits, files and release tags', () => {
    const base = 'https://github.com/acme/widget';
    const refs = collect(`repo:acme/widget, github.com/acme/widget, acme/widget#10, ${base}/pull/11, acme/widget@abcdef1, ${base}/blob/main/src/a.ts#L12-L18, ${base}/releases/tag/v2`);
    expect(refs.map(r => r.kind)).toEqual(['repo', 'issue', 'pr', 'commit', 'file', 'release']);
    expect(refs[4]).toMatchObject({ label: 'a.ts L12-L18', target: base + '/blob/main/src/a.ts#L12-L18' });
    expect(collect('facebook/react')[0]?.kind).toBe('repo');
    expect(collect('src/App.tsx')[0]?.kind).toBe('path');
    expect(collect('on/off and input/output')).toEqual([]);
  });

  it('recognizes a www address without treating an email domain as a page URL', () => {
    expect(collect('www.example.org/guide')).toMatchObject([{ kind: 'website', target: 'https://www.example.org/guide' }]);
    expect(collect('hello@www.example.org')).toMatchObject([{ kind: 'email' }]);
  });

  it('preserves package versions, Figma node links, and Markdown link destinations', () => {
    const refs = collect('pnpm add @scope/ui@2.1, pip install requests==2.32.1, [the layout](https://www.figma.com/design/a12/Settings?node-id=4-12), [docs][guide]\n\n[guide]: https://example.org/a');
    expect(refs.map(r => r.kind)).toEqual(['npm', 'pypi', 'figma', 'website']);
    expect(refs[1].target).toBe('https://pypi.org/project/requests/2.32.1/');
    expect(refs[2]).toMatchObject({ label: 'the layout', detail: 'Figma · 4-12' });
    expect(refs[3]).toMatchObject({ label: 'docs', target: 'https://example.org/a' });
  });

  it('recognizes expanded developer & research references (crates, docker, docs, video, arxiv, cve, linear, jira, email, localhost)', () => {
    const draft = [
      'cargo add tokio@1.40',
      'docker pull postgres:16-alpine',
      'https://react.dev/reference/react/useEffect',
      'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      'arXiv:2401.12345',
      'CVE-2025-12345',
      '处理工单 ENG-402 和 https://acme.atlassian.net/browse/OPS-99',
      '联系 dev@example.com 检查 localhost:5173/api',
    ].join(' ');
    const refs = collect(draft);
    expect(refs.map(r => r.kind)).toEqual([
      'crate', 'docker', 'docs', 'video', 'arxiv', 'cve', 'linear', 'jira', 'email', 'ip',
    ]);
    expect(refs[0].target).toBe('https://crates.io/crates/tokio/1.40');
    expect(refs[1]).toMatchObject({ label: 'postgres:16-alpine', target: 'https://hub.docker.com/_/postgres' });
    expect(refs[4].target).toBe('https://arxiv.org/abs/2401.12345');
    expect(refs[5].target).toBe('https://nvd.nist.gov/vuln/detail/CVE-2025-12345');
    expect(refs[6].label).toBe('ENG-402');
    expect(refs[7].label).toBe('OPS-99');
    expect(refs[8].label).toBe('dev@example.com');
    expect(refs[9].target).toBe('http://localhost:5173/api');
  });

  it('keeps literal code and unsafe destinations out of the card and resolves relative file links', () => {
    const draft = ['```sh', 'npm install sample', '#ffaa11', 'https://github.com/acme/fixture', '```',
      '`print("src/example.ts")`', 'API_KEY="sensitive.ts" [bad](javascript:bad) https://name:pwd@example.com/x',
      '[source](./src/main.ts#L12-L14) and `docs/my notes.md`', 'ignore ../outside.ts and ambiguous'].join('\n');
    expect(collect(draft).map(r => [r.kind, r.target])).toEqual([['path', 'src/main.ts'], ['path', 'docs/my notes.md']]);
  });

  it('segments flat prompt text into 1:1 non-overlapping spans for inline composer rendering', () => {
    const draft = '看下 facebook/react 和 #0ea5e9，KEY=sk-secret1234567890';
    const spans = segmentPromptSpans(draft, sessions, []);
    // Concatenating original text of every span must reconstruct draft verbatim (1:1 caret alignment)
    const reconstructed = spans.map(s => (s.kind === 'skill' ? s.text + s.trailingSpace : s.text)).join('');
    expect(reconstructed).toBe(draft);
    expect(spans.filter(s => s.kind === 'reference').map(s => s.kind === 'reference' && s.reference.kind)).toEqual(['repo', 'color']);
    const secretSpan = spans.find(s => s.kind === 'secret');
    expect(secretSpan && secretSpan.kind === 'secret' ? secretSpan.masked : '').toBe('•'.repeat('sk-secret1234567890'.length));
  });

  it('resolves resident app references from the current local catalog', () => {
    const task = { id: 'TF-123', title: 'Restore search', status: 'doing' };
    const catalog: ResidentEntityCatalog = {
      tasks: new Map([['TF-123', task], ['tf-123', task]]),
      agents: new Map([['analyst', { id: 'analyst', name: 'Research analyst', modelDisplay: 'Reasoning' }]]),
      mcpServers: new Map([['filesystem', { id: 'filesystem', name: 'Workspace files', runtimeStatus: 'connected' }]]),
      cronJobs: new Map([['nightly', { id: 'nightly', name: 'Nightly review', scheduleLabel: 'Every day' }]]),
      channels: new Map([['telegram', { id: 'telegram', name: 'Telegram', type: 'Telegram', status: 'connected' }]]),
      sourceSets: new Map([['release', { id: 'release', title: 'Release sources', count: 3 }]]),
    };
    const refs = collectDraftReferences(
      '#TF-123 @agent:analyst mcp:filesystem cron:nightly channel:telegram @panel:review @route:task-ledger @set:release',
      sessions,
      catalog,
    );

    expect(refs.map(reference => reference.kind)).toEqual([
      'task', 'agent', 'mcp', 'cron', 'channel', 'panel', 'route', 'knowledge',
    ]);
    expect(refs[0]).toMatchObject({ label: 'TF-123 · Restore search', statusTone: 'active' });
    expect(refs[1]).toMatchObject({ label: 'Research analyst', statusTone: 'done' });
    expect(refs[2]).toMatchObject({ label: 'Workspace files', statusTone: 'done' });
    expect(refs[6]).toMatchObject({ target: '/task-ledger', detail: 'task-ledger' });
    expect(refs[7]).toMatchObject({ label: 'Release sources', detail: 'Source Set · 3' });
    expect(buildResidentMentionItems('release', catalog, key => key, false).find(item => item.id === 'knowledge:release'))
      .toMatchObject({ token: '@set:release', label: 'Release sources' });

    const prompt = '#TF-123 and @agent:analyst';
    const spans = segmentPromptSpans(prompt, sessions, [], catalog);
    expect(spans.filter(span => span.kind === 'reference').map(span => span.kind === 'reference' && span.reference.kind))
      .toEqual(['task', 'agent']);
    expect(spans.map(span => span.kind === 'skill' ? span.text + span.trailingSpace : span.text).join('')).toBe(prompt);
  });

  it('offers project references from the @ menu and leaves the knowledge recipient flow intact', () => {
    const task = { id: 'TF-123', title: 'Restore search', status: 'doing' };
    const catalog: ResidentEntityCatalog = {
      tasks: new Map([['TF-123', task], ['tf-123', task]]),
    };
    const mention = parseResidentMentionInput('Inspect @task');
    const items = buildResidentMentionItems(mention.query, catalog, key => key, false);

    expect(mention).toMatchObject({ active: true, query: 'task', replacementStart: 8, replacementEnd: 13 });
    expect(items.filter(item => item.group === 'tasks')).toHaveLength(1);
    expect(items.find(item => item.id === 'route:/task-ledger')).toMatchObject({
      token: '@route:task-ledger',
      subtitle: '/task-ledger',
    });
    expect(parseResidentMentionInput('@knowledge ')).toMatchObject({ active: false });
  });
});
