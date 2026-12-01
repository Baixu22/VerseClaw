// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { reopenExperienceOpportunities, projectExperienceCooldown, hasOrderedExperienceHistory } from '../../openclaw_runtime/src/knowledge/sekb/experience-cooldown';
import { expandContextHandle } from '../../openclaw_runtime/src/context-engine/context-folding/expand';
import type { ExperienceOpportunity } from '../../openclaw_runtime/src/knowledge/sekb/experience-cooldown';
import type { ContextExpandDeps } from '../../openclaw_runtime/src/context-engine/context-folding/expand';
import type { ContextExpandRequest, ContextExpandResult } from '../../shared/types/context-folding';

vi.mock('../../openclaw_runtime/src/context-engine/context-folding/expand', () => ({ expandContextHandle: vi.fn() }));

describe('cooldown opportunity read accounting', () => {
  it.each(['condition', 'selection'])('keeps a receipt missing %s order unknown', async missing => {
    const row = { scope: { taskId: 't', runId: 'r', sessionId: 's', checkpointId: 'c', attemptId: 'a', requestId: 'request' },
      source: { subjectId: 'advice' }, applicable: true, offered: true, selected: false, evidenceRefs: ['receipt'],
      receipts: Object.fromEntries(['condition', 'selection'].map(kind => [kind, { handleId: kind, allowedExpansion: { maxChars: 20000, maxBytes: 65536 } }])) } as ExperienceOpportunity;
    vi.mocked(expandContextHandle).mockImplementation(async input => { const request = input as ContextExpandRequest; return ({ ok: true, truncated: false, byteCount: 1,
      content: JSON.stringify({ schema: 'ExperienceOpportunityReceipt/v1', kind: request.handle.handleId,
        ...(request.handle.handleId === missing ? {} : { sequence: 0 }), scope: row.scope, source: row.source, applicable: true, offered: true, selected: false }) } as ContextExpandResult); });
    const [observed] = await reopenExperienceOpportunities([row], { requester: {} } as ContextExpandDeps);
    expect(observed.selected).toBeNull();
  });
  it('retains measured receipt bytes and distinguishes unavailable owner reads', async () => {
    const row = { scope: { taskId: 'task', runId: 'run', sessionId: 'session', checkpointId: 'check', attemptId: 'attempt', requestId: 'request' },
      source: { subjectId: 'advice' }, applicable: true, offered: true, selected: false, evidenceRefs: ['condition', 'selection'],
      receipts: { condition: { handleId: 'condition' }, selection: { handleId: 'selection' } } } as ExperienceOpportunity;
    vi.mocked(expandContextHandle).mockImplementation(async input => {
      const request = input as ContextExpandRequest;
      if (request.handle.handleId === 'selection') return { ok: false, byteCount: 0, diagnostics: [{ code: 'stale_checksum' }] } as ContextExpandResult;
      const content = JSON.stringify({ schema: 'ExperienceOpportunityReceipt/v1', kind: 'condition', scope: row.scope, source: row.source, applicable: true });
      return { ok: true, content, byteCount: Buffer.byteLength(content), truncated: false, diagnostics: [] } as unknown as ContextExpandResult;
    });
    Object.assign(row.receipts!.condition, { allowedExpansion: { maxChars: 20000, maxBytes: 65536 } });
    Object.assign(row.receipts!.selection, { allowedExpansion: { maxChars: 20000, maxBytes: 65536 } });
    const observations: unknown[] = [];
    const rows = await reopenExperienceOpportunities([row], { requester: {} } as ContextExpandDeps, event => observations.push(event));
    expect(rows[0]).toMatchObject({ applicable: true, offered: null, selected: null });
    expect(observations).toEqual([
      expect.objectContaining({ handleId: 'condition', kind: 'condition', status: 'read', returnedBytes: expect.any(Number) }),
      expect.objectContaining({ handleId: 'selection', kind: 'selection', status: 'unavailable', returnedBytes: null }),
    ]);
  });
  it('does not cool or restore from unknown selection or changed source versions', () => {
    const source = { subjectId: 'advice', revision: 'one' } as ExperienceOpportunity['source'];
    const rows = Array.from({ length: 3 }, (_, index) => ({ sequence: index, scope: { taskId: 't', runId: 'r', sessionId: 's', checkpointId: 'c', attemptId: 'a', requestId: String(index) },
      source, applicable: true, offered: true, selected: null, evidenceRefs: ['receipt'] }));
    const input = { source, procedural: true, currentApplicable: true, policy: { enabled: true, minimumOpportunities: 3, windowOpportunities: 3 }, opportunities: rows };
    expect(projectExperienceCooldown(input)).toMatchObject({ active: false, track: 'unknown-opportunity-history', recovered: false, unknownOpportunityCount: 3 });
    expect(projectExperienceCooldown({ ...input, source: { ...source, revision: 'two' } })).toMatchObject({ active: true, opportunityCount: 0 });
  });
  it('orders verified receipts by executor sequence and deduplicates equivalent evidence', () => {
    const source = { subjectId: 'advice', revision: 'one' } as ExperienceOpportunity['source'];
    const history = Array.from({ length: 4 }, (_, index) => ({ sequence: index,
      scope: { taskId: 't', runId: 'r', sessionId: 's', checkpointId: 'c', attemptId: 'a', requestId: String(index) },
      source, applicable: index < 3, offered: index < 3, selected: false, evidenceRefs: ['owner-a', 'owner-b'] }));
    const input = { source, procedural: true, currentApplicable: true, policy: { enabled: true, minimumOpportunities: 3, windowOpportunities: 3 }, opportunities: history };
    const expected = projectExperienceCooldown(input);
    expect(hasOrderedExperienceHistory(history)).toBe(true);
    expect(hasOrderedExperienceHistory([...history, history[0]])).toBe(true);
    expect(hasOrderedExperienceHistory([...history, { ...history[0], scope: { ...history[0].scope, requestId: 'colliding' } }])).toBe(false);
    expect(hasOrderedExperienceHistory(history.map(({ sequence: _sequence, ...row }) => row))).toBe(false);
    expect(expected).toMatchObject({ active: true, recovered: true });
    expect(projectExperienceCooldown({ ...input, opportunities: [...history].reverse() })).toEqual(expected);
    expect(projectExperienceCooldown({ ...input, opportunities: [...history, { ...history[0], evidenceRefs: ['owner-b', 'owner-a'] }] })).toEqual(expected);
    expect(projectExperienceCooldown({ ...input, opportunities: history.map(({ sequence: _sequence, ...row }) => row) })).toMatchObject({ active: false, recovered: false });
  });
  it('bypasses malformed history for ungoverned projections and ignores other sources', () => {
    const source = { subjectId: 'advice', revision: 'one' } as ExperienceOpportunity['source'];
    const bad = { source, scope: {}, evidenceRefs: [] } as unknown as ExperienceOpportunity;
    const input = { source, procedural: false, currentApplicable: true, policy: { enabled: true, minimumOpportunities: 3, windowOpportunities: 3 }, opportunities: [bad] };
    expect(projectExperienceCooldown(input)).toMatchObject({ active: true, track: 'not-managed' });
    expect(projectExperienceCooldown({ ...input, procedural: true, source: { ...source, revision: 'two' } })).toMatchObject({ active: true, opportunityCount: 0 });
  });
  it('lets a complete later window settle an earlier unknown and merges unavailable duplicates', () => {
    const source = { subjectId: 'advice', revision: 'one' } as ExperienceOpportunity['source'];
    const rows: ExperienceOpportunity[] = Array.from({ length: 5 }, (_, i) => ({ sequence: i,
      scope: { taskId: 't', runId: 'r', sessionId: 's', checkpointId: 'c', attemptId: 'a', requestId: String(i) },
      source, applicable: i < 4, offered: i < 4, selected: i === 0 ? null : false, evidenceRefs: ['receipt'] }));
    const input = { source, procedural: true, currentApplicable: true, policy: { enabled: true, minimumOpportunities: 3, windowOpportunities: 3 }, opportunities: rows };
    expect(projectExperienceCooldown(input)).toMatchObject({ active: true, recovered: true, unknownOpportunityCount: 1 });
    const unordered = [{ ...rows[0], sequence: null }, ...rows.slice(1)];
    expect(projectExperienceCooldown({ ...input, opportunities: unordered })).toMatchObject({
      active: false, recovered: false, track: 'unknown-opportunity-history', unknownOpportunityCount: 1 });
    expect(projectExperienceCooldown({ ...input, opportunities: [{ ...unordered[0], sequence: 0 }, ...unordered.slice(1)] }))
      .toMatchObject({ active: true, recovered: true, unknownOpportunityCount: 1 });
    const duplicate = { ...rows[1], sequence: null, applicable: null, offered: null, selected: null };
    for (const opportunities of [[duplicate, ...rows], [...rows, duplicate]]) {
      expect(projectExperienceCooldown({ ...input, opportunities })).toMatchObject({ active: true, recovered: true });
    }
  });
  it('recovers ordered unknown suppression after a verified absent condition and return', () => {
    const source = { subjectId: 'advice', revision: 'one' } as ExperienceOpportunity['source'];
    const scope = { taskId: 't', runId: 'r', sessionId: 's', checkpointId: 'c', attemptId: 'a', requestId: 'unknown' };
    const unknown: ExperienceOpportunity = { sequence: 0, scope, source, applicable: true, offered: true, selected: null, evidenceRefs: ['receipt'] };
    const absent = { ...unknown, sequence: 1, scope: { ...scope, requestId: 'gap' }, applicable: false, offered: false, selected: false };
    const input = { source, procedural: true, currentApplicable: true, policy: { enabled: true, minimumOpportunities: 3, windowOpportunities: 3 }, opportunities: [unknown, absent] };
    expect(projectExperienceCooldown(input)).toMatchObject({ active: true, recovered: true, unknownOpportunityCount: 1 });
    expect(projectExperienceCooldown({ ...input, currentApplicable: false })).toMatchObject({ active: false, recovered: false });
    const returned = { ...absent, sequence: 2, scope: { ...scope, requestId: 'returned' }, applicable: true };
    expect(projectExperienceCooldown({ ...input, opportunities: [unknown, absent, returned] }))
      .toMatchObject({ active: true, recovered: true, unknownOpportunityCount: 1 });
  });
  it('settles an unknown from a full known window that contains a selection', () => {
    const source = { subjectId: 'advice', revision: 'one' } as ExperienceOpportunity['source'];
    const opportunities: ExperienceOpportunity[] = [null, true, false, false].map((selected, sequence) => ({
      sequence, source, scope: { taskId: 't', runId: 'r', sessionId: 's', checkpointId: 'c', attemptId: 'a', requestId: String(sequence) },
      applicable: true, offered: true, selected, evidenceRefs: ['receipt'],
    }));
    expect(projectExperienceCooldown({ source, procedural: true, currentApplicable: true,
      policy: { enabled: true, minimumOpportunities: 3, windowOpportunities: 3 }, opportunities }))
      .toMatchObject({ active: true, recovered: false, unknownOpportunityCount: 1 });
  });
});
