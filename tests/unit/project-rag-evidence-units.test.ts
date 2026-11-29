// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chunkKnowledgeDocument } from '../../openclaw_runtime/src/knowledge/retrieval/chunker';
import { knowledgeChunkId } from '../../openclaw_runtime/src/knowledge/retrieval/citation';
import { normalizeKnowledgeSourceDocument } from '../../openclaw_runtime/src/knowledge/retrieval/source-document';
import { createOwnerReadSnapshot, digestOwnerReadContent, type ReadAdmissionContextV1 } from '../../openclaw_runtime/src/runtime-core/knowledge-owner-read';
import type { ChunkerProfileV1, KnowledgeTokenizer } from '../../openclaw_runtime/src/knowledge/retrieval/contracts';
import { ProjectionStore } from '../../openclaw_runtime/src/knowledge/retrieval/projection-store';
import { closeOpenClawStateDatabase } from '../../openclaw_runtime/src/state/openclaw-state-db';

const context: ReadAdmissionContextV1 = { schema: 'ReadAdmissionContext/v1', contextId: 'agent-evidence-units', principalId: 'agent',
  sessionId: 'session', workspaceId: 'workspace', ownerNamespaces: ['wiki:test'], policyDigest: 'sha256:policy',
  purpose: 'knowledge-read', egressProviderRefs: [], expiresAt: '2099-01-01T00:00:00.000Z' };
const tokenizer: KnowledgeTokenizer = { id: 'agent-fixture/codepoints', digest: digestOwnerReadContent('agent-fixture/codepoints'), count: text => [...text].length };
const baseline: ChunkerProfileV1 = { schema: 'ChunkerProfile/v1', version: 'agent-fixture/v1', targetTokens: 384, maxTokens: 768, maxChars: 2400,
  overlap: 0, tokenizerId: tokenizer.id, tokenizerDigest: tokenizer.digest };
const mergedProfile = { ...baseline, version: 'markdown-adjacent-structure-v1' };
function document(text: string, newline = '\r\n') {
  const frontmatter = `---${newline}title: Fixture${newline}---${newline}`;
  const raw = frontmatter + text;
  const snapshot = createOwnerReadSnapshot({ raw, startChar: frontmatter.length, endChar: raw.length, context, title: 'Fixture',
    source: { domain: 'wiki', authorityId: 'memory-wiki', namespaceId: 'wiki:test', subjectId: 'evidence.md', revision: '1' },
    policy: { status: 'active', trust: 'confirmed', sensitivity: 'workspace', acl: { read: ['agent'] }, retention: { policy: 'source-coupled' } } });
  return { raw, normalized: normalizeKnowledgeSourceDocument({ snapshot, context }) };
}

describe('explicit adjacent structure evidence units', () => {
  it('coalesces short list facts in one section and preserves raw CRLF and exact byte ranges', () => {
    const text = '# Retrieval\r\n\r\n- overlap=0.\r\n- Generated prefixes never enter citations.\r\n- 保留原文与单位 1 GiB。😀\r\n';
    const { raw, normalized } = document(text);
    const before = chunkKnowledgeDocument(normalized, { context, profile: baseline, tokenizer });
    const after = chunkKnowledgeDocument(normalized, { context, profile: mergedProfile, tokenizer });
    expect(before.filter(c => c.kind === 'list')).toHaveLength(3);
    expect(after.filter(c => c.kind === 'list')).toHaveLength(1);
    expect(after.map(c => c.quote).join('')).toBe(text);
    for (const chunk of after) {
      expect(Buffer.from(raw).subarray(chunk.source.locator.startByte, chunk.source.locator.endByteExclusive).toString()).toBe(chunk.quote);
      expect(chunk.quote).not.toContain('title: Fixture');
      expect(chunk.chunkId).toBe(knowledgeChunkId(chunk.source, mergedProfile));
      expect(chunk.tokenCount).toBe([...chunk.retrievalText].length);
    }
    expect(after.find(c => c.kind === 'list')!.quote).not.toContain('# Retrieval');
    expect(after.find(c => c.kind === 'list')!.retrievalText).toMatch(/^retrieval\n\n/);
    expect(chunkKnowledgeDocument(normalized, { context, profile: baseline, tokenizer })).toEqual(before);
  });

  it('binds the strategy to every chunk identity including unchanged ranges', () => {
    const { normalized } = document('# Same\r\n\r\nOnly one paragraph.\r\n');
    const before = chunkKnowledgeDocument(normalized, { context, profile: baseline, tokenizer });
    const after = chunkKnowledgeDocument(normalized, { context, profile: mergedProfile, tokenizer });
    expect(after.map(c => c.quote)).toEqual(before.map(c => c.quote));
    expect(after.every((c, i) => c.chunkId !== before[i].chunkId)).toBe(true);
    expect(chunkKnowledgeDocument(normalized, { context, profile: mergedProfile, tokenizer })).toEqual(after);
  });

  it('keeps repeated headings, code, tables and block quotes as structural boundaries', () => {
    const text = '# Same\r\n\r\n- first\r\n- second\r\n\r\n```ts\r\nconst cap = 2;\r\n```\r\n\r\n'
      + '| limit | value |\r\n| --- | --- |\r\n| free disk | 1 GiB |\r\n\r\n> Do not enable retired injection.\r\n\r\n'
      + '# Same\r\n\r\n- third\r\n- fourth\r\n';
    const { normalized } = document(text);
    const chunks = chunkKnowledgeDocument(normalized, { context, profile: mergedProfile, tokenizer });
    const lists = chunks.filter(c => c.kind === 'list');
    expect(lists).toHaveLength(2);
    expect(lists[0].sectionId).not.toBe(lists[1].sectionId);
    for (const kind of ['code', 'table', 'blockquote']) expect(chunks.filter(c => c.kind === kind)).toHaveLength(1);
    expect(chunks.map(c => c.quote).join('')).toBe(text);
  });

  it('merges adjacent paragraphs and ordered steps separately within the target budget', () => {
    const text = '# Context\r\n\r\nFirst fact.\r\n\r\nSecond fact.\r\n\r\n1. Stop service.\r\n2. Change config.\r\n3. Start service.\r\n';
    const { normalized } = document(text);
    const profile = { ...mergedProfile, targetTokens: 65, maxTokens: 80, maxChars: 100 };
    const chunks = chunkKnowledgeDocument(normalized, { context, profile, tokenizer });
    expect(chunks.filter(c => c.kind === 'paragraph')).toHaveLength(1);
    expect(chunks.filter(c => c.kind === 'step').length).toBeLessThan(3);
    expect(chunks.every(c => c.tokenCount <= 80 && [...c.retrievalText].length <= 100)).toBe(true);
    expect(chunks.map(c => c.quote).join('')).toBe(text);
    expect(chunks.every(c => !c.quote.endsWith('\r'))).toBe(true);
  });

  it('rejects invalid budgets and a revoked or cancelled owner', () => {
    const { normalized } = document('- first\r\n- second\r\n');
    expect(() => chunkKnowledgeDocument(normalized, { context, tokenizer, profile: { ...mergedProfile, overlap: 1 } as never })).toThrow(/overlap/);
    const controller = new AbortController(); controller.abort();
    expect(() => chunkKnowledgeDocument(normalized, { context, tokenizer, profile: mergedProfile, signal: controller.signal })).toThrow(/cancel|abort/);
    normalized.snapshot.policy.status = 'revoked';
    expect(() => chunkKnowledgeDocument(normalized, { context, tokenizer, profile: mergedProfile })).toThrow(/denied/);
  });

  it('retains strategy identity through the existing projection store', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rag-coalescing-'));
    try {
      const { normalized } = document('# Limits\r\n\r\n- overlap 0\r\n- cap 2\r\n');
      const chunks = chunkKnowledgeDocument(normalized, { context, profile: mergedProfile, tokenizer });
      const database = { path: join(dir, 'projection.sqlite') };
      const store = new ProjectionStore({ database });
      store.observe({ source: normalized.snapshot.source, profileDigest: digestOwnerReadContent(JSON.stringify(mergedProfile)),
        eventId: 'publish', eligible: true, deadlineAt: Date.now() + 60000 });
      const job = store.claim({ namespaceId: 'wiki:test', leaseOwner: 'test', leaseMs: 30000 })!;
      store.publish(job, chunks);
      closeOpenClawStateDatabase({ checkpoint: false });
      const reopened = new ProjectionStore({ database });
      expect(reopened.currentChunks('wiki:test').map(row => row.chunk)).toEqual(chunks);
      for (const { chunk } of reopened.currentChunks('wiki:test')) expect(knowledgeChunkId(chunk.source, chunk.chunker)).toBe(chunk.chunkId);
    } finally { closeOpenClawStateDatabase({ checkpoint: false }); rmSync(dir, { recursive: true, force: true }); }
  });

  it('keeps independent and nested list containers separate', () => {
    const { normalized } = document('# Lists\r\n\r\n- parent\r\n  - child one\r\n  - child two\r\n- peer\r\n\r\n+ independent one\r\n+ independent two\r\n');
    const lists = chunkKnowledgeDocument(normalized, { context, profile: mergedProfile, tokenizer }).filter(c => c.kind === 'list');
    expect(lists.map(c => c.quote)).toEqual([
      '- parent\r\n', '  - child one\r\n  - child two\r\n', '- peer\r\n\r\n', '+ independent one\r\n+ independent two\r\n',
    ]);
  });

  it('counts the combined retrieval input with a non-monotonic tokenizer', () => {
    const { normalized } = document('- first\r\n- second\r\n');
    const counter: KnowledgeTokenizer = { ...tokenizer, count: text => text.includes('first') && text.includes('second') ? 10 : 40 };
    const chunks = chunkKnowledgeDocument(normalized, { context, tokenizer: counter,
      profile: { ...mergedProfile, targetTokens: 30, maxTokens: 50 } });
    expect(chunks).toHaveLength(1);
    expect(chunks[0].tokenCount).toBe(10);
  });

  it('stops when a tokenizer cancels during a merge', () => {
    const { normalized } = document('- first\r\n- second\r\n');
    const controller = new AbortController();
    const counter: KnowledgeTokenizer = { ...tokenizer, count: text => {
      if (text.includes('first') && text.includes('second')) controller.abort();
      return [...text].length;
    } };
    expect(() => chunkKnowledgeDocument(normalized, { context, tokenizer: counter, profile: mergedProfile, signal: controller.signal })).toThrow(/abort/);
  });
});
