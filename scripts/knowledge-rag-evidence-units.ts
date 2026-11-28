import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { resolveMemoryWikiConfig } from '../openclaw_runtime/extensions/memory-wiki/src/config';
import { readMemoryWikiRetrievalChunks } from '../openclaw_runtime/extensions/memory-wiki/src/retrieval-document';
import { createQwenVlTextTokenizer } from '../openclaw_runtime/extensions/memory-wiki/src/embedding-tokenizer';
import { createMemoryWikiReadContext, readMemoryWikiOwnerSnapshot } from '../openclaw_runtime/extensions/memory-wiki/src/owner-read';
import { toWikiPageSummary } from '../openclaw_runtime/extensions/memory-wiki/src/markdown';
import { lexicalProjectionProfile, lexicalProjectionTokenizer } from '../openclaw_runtime/src/knowledge/retrieval/index-profile';
import { ProjectionStore } from '../openclaw_runtime/src/knowledge/retrieval/projection-store';
import { fuseRetrievalLanes } from '../openclaw_runtime/src/knowledge/retrieval/plan';
import { formatEmbeddingInput, type EmbeddingSpaceV1 } from '../openclaw_runtime/src/knowledge/retrieval/embedding-space';
import type { ChunkerProfileV1, KnowledgeChunkV2 } from '../openclaw_runtime/src/knowledge/retrieval/contracts';
import { closeOpenClawStateDatabase } from '../openclaw_runtime/src/state/openclaw-state-db';
import { createResolvedChatKnowledgeRef, type KnowledgePromptFormat } from '../openclaw_runtime/src/context-engine/chat-knowledge-intent';
import { packKnowledgeCandidates, knowledgeTextUsage } from '../openclaw_runtime/src/context-engine/project-rag-packing';
import { createContextCandidate, collectContextCandidate, projectContextCandidates, endContextCandidateCollection } from '../openclaw_runtime/src/context-engine/context-candidate';
import { beginTurnInjectionBudget, endTurnInjectionBudget } from '../openclaw_runtime/src/context-engine/turn-injection-budget';
import { gradeRagQuery, type RagQueryBundle, RAG_QUERY_EVALUATOR_VERSION } from './lib/project-rag-query-grade.mjs';
import { jsonBytes, sha256, safeCorpusFile, spanText } from './lib/project-rag-corpus.mjs';
import type { KnowledgeCapture } from './knowledge-rag-adaptation';
import { isMainEntrypoint } from './lib/entrypoint.mjs';

type Plan = { candidate: string; snapshot: string; questions: string; chunks: string; indexPreparation: string; reuseGeneration: string;
  ownerConfig: string; inputs: Array<{ path: string; digest: string }> };
type Evaluation = { snapshotDigest: string; evaluatorVersion: string;
  queries: Array<{ id: string; question: string; split: string; familyId: string }>;
  gold: Array<RagQueryBundle['gold'][number] & { answerability: string }> };
type Identity = NonNullable<Parameters<typeof readMemoryWikiRetrievalChunks>[0]['readIdentity']>;
const pin = (source: KnowledgeChunkV2['source']) => JSON.stringify([source.domain, source.authorityId, source.namespaceId,
  source.subjectId, source.revision, source.sourceDigest, source.policyEpoch]);
const distribution = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  return { min: sorted[0] ?? null, median: sorted[Math.floor(sorted.length / 2)] ?? null,
    p95: sorted[Math.max(0, Math.ceil(sorted.length * .95) - 1)] ?? null, max: sorted.at(-1) ?? null };
};

/** Compare lexical evidence with current owner reads and production DCS. Never calls a model. */
export async function evaluateEvidenceUnits(rawDirectory: string, output: string, expectedEvaluationDigest: string,
  previousReportPath: string, expectedPreviousReportDigest: string) {
  const root = resolve(rawDirectory), repository = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const inputs: Record<string, string> = {};
  const read = <T>(path: string): T => {
    const bytes = readFileSync(path); inputs[resolve(path)] = sha256(bytes);
    return JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')) as T;
  };
  const plan = read<Plan>(join(root, 'retrieval-r6/plan.json'));
  for (const path of [plan.snapshot, plan.questions, plan.chunks, plan.indexPreparation, plan.ownerConfig, plan.reuseGeneration]) {
    const binding = plan.inputs.find(row => resolve(row.path) === resolve(path));
    assert(binding, 'Missing input pin'); assert.equal(sha256(readFileSync(path)), binding.digest);
  }
  const snapshot = read<KnowledgeCapture>(plan.snapshot);
  const { snapshotDigest, ...snapshotBody } = snapshot;
  assert.equal(sha256(jsonBytes(snapshotBody)), snapshotDigest);
  const evaluation = read<Evaluation>(join(root, 'evaluation-r2.json'));
  assert.match(expectedEvaluationDigest, /^sha256:[a-f0-9]{64}$/);
  assert.equal(inputs[resolve(root, 'evaluation-r2.json')], expectedEvaluationDigest, 'Frozen evaluation changed');
  assert.equal(evaluation.snapshotDigest, snapshotDigest);
  assert.equal(evaluation.evaluatorVersion, RAG_QUERY_EVALUATOR_VERSION);
  const previousReport = read<{ snapshotDigest: string; evaluatorVersion: string; sourceDirty: boolean;
    rows: Array<{ arm: string; query: string; contextDigest: string }> }>(previousReportPath);
  assert.match(expectedPreviousReportDigest, /^sha256:[a-f0-9]{64}$/);
  assert.equal(inputs[resolve(previousReportPath)], expectedPreviousReportDigest, 'Frozen O3 report changed');
  assert.equal(previousReport.snapshotDigest, snapshotDigest);
  assert.equal(previousReport.evaluatorVersion, evaluation.evaluatorVersion);
  assert.equal(previousReport.sourceDirty, false);
  assert.deepEqual(read<Evaluation['queries']>(plan.questions).map(q => [q.id, q.question]), evaluation.queries.map(q => [q.id, q.question]));
  const historical = read<KnowledgeChunkV2[]>(plan.chunks);
  const embeddingGeneration = read<{ space: EmbeddingSpaceV1 }>(plan.reuseGeneration);
  const preparation = read<{ identity: Identity }>(plan.indexPreparation);
  const configFile = read<{ plugins: { entries: { 'memory-wiki': { config: unknown } } } }>(plan.ownerConfig);
  const config = resolveMemoryWikiConfig(configFile.plugins.entries['memory-wiki'].config as Parameters<typeof resolveMemoryWikiConfig>[0]);
  const bundle: RagQueryBundle = { root: dirname(plan.snapshot),
    corpus: { sources: snapshot.sources.map(s => ({ path: s.path, ref: s.snapshot.source })) }, gold: evaluation.gold };
  const chunkProfiles = [
    { name: 'structure', profile: lexicalProjectionProfile },
    { name: 'adjacent-structure-v1', profile: { ...lexicalProjectionProfile, version: 'markdown-adjacent-structure-v1' } },
  ];
  const policies = (['full-v1', 'source-deduplicated-v1'] as const).flatMap(packingFormat =>
    chunkProfiles.map(({ name, profile }) => ({ name: packingFormat === 'full-v1' ? name : `${name}-${packingFormat}`,
      baselineArm: name, profile, packingFormat })));
  const baselineCandidates = new Map<string, ReturnType<typeof packKnowledgeCandidates>>();
  mkdirSync(output, { recursive: false });
  const rows: Array<{ arm: string; query: string; question: string; split: string; familyId: string; answerable: boolean;
    baselineArm: string; packingFormat: KnowledgePromptFormat;
    requestedChars: number; requestedBodyChars: number; requestedWrapperChars: number; requestedUtf8Bytes: number;
    retainedBodyChars: number; retainedWrapperChars: number; retainedUtf8Bytes: number; retainedBodyUtf8Bytes: number;
    requestedBodyUtf8Bytes: number; budgetDroppedUnits: string[];
    selected: ReturnType<typeof gradeRagQuery>; retained: ReturnType<typeof gradeRagQuery>;
    retainedCount: number; retainedChars: number; contextDigest: string; contextArtifactDigest: string; baselineMatchesHistory: boolean | null;
    baselineMatchesO3: boolean | null }> = [];
  const profiles: Array<{ arm: string; profile: ChunkerProfileV1; packingFormat: KnowledgePromptFormat; chunks: number; sourceStats: unknown[]; chars: ReturnType<typeof distribution>;
    formattedEmbeddingInputTokens: number; databaseBytes: number }> = [];
  const identity = preparation.identity;
  const candidate = execFileSync('git', ['-C', repository, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  const initialStatus = execFileSync('git', ['-C', repository, 'status', '--porcelain'], { encoding: 'utf8' });
  const sourceFiles = ['scripts/knowledge-rag-evidence-units.ts', 'scripts/lib/project-rag-query-grade.mjs',
    'openclaw_runtime/src/knowledge/retrieval/chunker.ts', 'openclaw_runtime/src/knowledge/retrieval/citation.ts',
    'openclaw_runtime/packages/markdown-core/src/ir.ts', 'openclaw_runtime/src/knowledge/retrieval/index-profile.ts',
    'openclaw_runtime/src/knowledge/retrieval/projection-store.ts', 'openclaw_runtime/extensions/memory-wiki/src/owner-read.ts',
    'openclaw_runtime/src/context-engine/project-rag-packing.ts', 'openclaw_runtime/src/context-engine/context-candidate.ts',
    'openclaw_runtime/src/context-engine/chat-knowledge-intent.ts', 'openclaw_runtime/src/context-engine/turn-injection-budget.ts',
    'openclaw_runtime/src/runtime-core/knowledge-owner-read.ts', 'openclaw_runtime/src/knowledge/retrieval/plan.ts'];
  const sourceDigests = Object.fromEntries(sourceFiles.map(path => [path, sha256(readFileSync(join(repository, path)))]));
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error('Provider/network calls are disabled in this replay'); };
  try {
    const modelTokenizer = await createQwenVlTextTokenizer(join(root, 'tokenizer'), new AbortController().signal);
    assert.equal(modelTokenizer.id, embeddingGeneration.space.tokenizerId);
    assert.equal(modelTokenizer.digest, embeddingGeneration.space.tokenizerDigest);
    for (const { name, baselineArm, profile, packingFormat } of policies) {
      const directory = join(output, name); mkdirSync(directory);
      const store = new ProjectionStore({ database: { path: join(directory, 'projection.sqlite') } });
      const chunks: KnowledgeChunkV2[] = [], sourceStats = [];
      let formattedEmbeddingInputTokens = 0;
      for (const source of snapshot.sources) {
        const bytes = readFileSync(safeCorpusFile(bundle.root, source.path));
        assert.equal(sha256(bytes), source.snapshot.source.sourceDigest);
        const current = await readMemoryWikiRetrievalChunks({ config, lookup: source.snapshot.source.subjectId,
          sourceRef: source.snapshot.source, readIdentity: identity, profile, tokenizer: lexicalProjectionTokenizer });
        if (current.status !== 'admitted') throw Error(current.reason);
        assert.deepEqual(current.document.snapshot.source, source.snapshot.source);
        assert.equal(current.chunks.map(c => c.quote).join(''), current.document.text);
        for (const chunk of current.chunks) {
          assert.equal(spanText(bytes, chunk.source.locator), chunk.quote);
          assert.equal(sha256(Buffer.from(chunk.quote)), chunk.chunkDigest);
          assert(chunk.tokenCount <= profile.maxTokens && [...chunk.retrievalText].length <= profile.maxChars);
          formattedEmbeddingInputTokens += modelTokenizer.count(formatEmbeddingInput(embeddingGeneration.space, 'document',
            chunk.quote, current.document.snapshot.title));
        }
        if (baselineArm === 'structure') assert.deepEqual(current.chunks, historical.filter(c => pin(c.source) === pin(current.chunks[0].source)));
        store.observe({ source: current.document.snapshot.source, profileDigest: sha256(JSON.stringify(profile)), eligible: true,
          eventId: name + ':' + source.id, deadlineAt: Date.now() + 60000 });
        const job = store.claim({ namespaceId: current.document.snapshot.source.namespaceId, leaseOwner: 'agent-evidence-units', leaseMs: 30000 });
        assert(job); assert.equal(store.publish(job, current.chunks)?.state, 'active');
        chunks.push(...current.chunks);
        sourceStats.push({ sourceId: source.id, subjectId: source.snapshot.source.subjectId, bytes: bytes.length,
          chunks: current.chunks.length, structure: source.structure, languageSignals: source.languageSignals,
          kinds: Object.fromEntries([...new Set(current.chunks.map(c => c.kind))].map(kind => [kind, current.chunks.filter(c => c.kind === kind).length])) });
      }
      writeFileSync(join(directory, 'chunks.json'), jsonBytes(chunks), { flag: 'wx' });
      const persisted: ReturnType<ProjectionStore['currentChunks']> = [];
      for (let offset = 0; offset < chunks.length; offset += 512) persisted.push(...store.currentChunks(chunks[0].source.namespaceId, offset));
      assert.equal(persisted.length, chunks.length);
      for (const row of persisted) assert.deepEqual(row.chunk, chunks.find(c => c.chunkId === row.chunk.chunkId));
      profiles.push({ arm: name, profile, packingFormat, chunks: chunks.length, sourceStats, chars: distribution(chunks.map(c => [...c.quote].length)),
        formattedEmbeddingInputTokens, databaseBytes: 0 });
      for (const query of evaluation.queries) {
        const context = createMemoryWikiReadContext({ config, identity });
        const search = store.search({ namespaceId: context.ownerNamespaces[0], query: query.question, limit: 80, context });
        assert.equal(search.status, 'available');
        const { hits, filters } = fuseRetrievalLanes([{ lane: 'lexical', namespaceId: context.ownerNamespaces[0], queryFamily: 'root',
          hits: search.candidates.map(c => ({ id: c.chunk.chunkId, sourceRef: c.chunk.source, rawScore: c.lexicalRank, scoreKind: 'bm25' as const, data: c.chunk })) }]);
        assert.deepEqual(filters, []);
        const selected: KnowledgeChunkV2[] = [], perParent = new Map<string, number>();
        for (const hit of hits) {
          const chunk = chunks.find(c => c.chunkId === hit.id)!;
          const used = perParent.get(chunk.parentId) ?? 0;
          if (used >= 2) continue;
          selected.push(chunk); perParent.set(chunk.parentId, used + 1);
          if (selected.length === 6) break;
        }
        const refs = selected.map(chunk => {
          const path = safeCorpusFile(config.vault.path, chunk.source.subjectId), raw = readFileSync(path);
          assert.equal(sha256(raw), chunk.source.sourceDigest);
          const page = toWikiPageSummary({ absolutePath: path, relativePath: chunk.source.subjectId, raw: raw.toString('utf8') }); assert(page);
          const checked = readMemoryWikiOwnerSnapshot({ config, context, page: { ...page, raw: raw.toString('utf8') }, pin: chunk.source });
          if (checked.status !== 'admitted') throw Error(checked.reason);
          assert.equal(checked.snapshot.content, chunk.quote);
          return createResolvedChatKnowledgeRef({ owner: 'memory-wiki', subjectKind: 'wiki-page', subjectId: chunk.source.subjectId,
            revision: chunk.source.revision, title: checked.snapshot.title, lookup: chunk.source.subjectId, content: chunk.quote,
            ownerSnapshot: checked.snapshot, intentId: chunk.chunkId });
        });
        const original = packKnowledgeCandidates(refs);
        const baselineKey = `${baselineArm}:${query.id}`;
        if (packingFormat === 'full-v1') baselineCandidates.set(baselineKey, original);
        else assert.deepEqual(original, baselineCandidates.get(baselineKey), 'Packing comparison changed ranked evidence or source pins');
        const candidates = packKnowledgeCandidates(refs, packingFormat);
        assert.deepEqual(candidates.map(c => c.knowledgePacking), original.map(c => c.knowledgePacking));
        const requested = candidates.map((c, index) => {
          const bodyChars = c.knowledgePacking!.citations.reduce((sum, citation) => sum + citation.retainedBodyChars, 0);
          const bodyUtf8Bytes = c.knowledgePacking!.citations.reduce((sum, citation) => sum + citation.retainedBodyUtf8Bytes, 0);
          return { unitId: c.knowledgePacking!.unitId, ordinal: index, ...knowledgeTextUsage(c.text),
            bodyChars, bodyUtf8Bytes, wrapperChars: c.text.length - bodyChars,
            wrapperUtf8Bytes: Buffer.byteLength(c.text) - bodyUtf8Bytes };
        });
        const requestedChars = requested.reduce((sum, c) => sum + c.chars, 0);
        const requestedBodyChars = requested.reduce((sum, c) => sum + c.bodyChars, 0);
        const turnId = `${name}:${query.id}`, ledger = beginTurnInjectionBudget({ turnId, total: 6000 });
        try {
          for (const c of candidates) collectContextCandidate(turnId, createContextCandidate(c));
          const packed = projectContextCandidates({ turnId, ledger, messages: [] });
          const retained = packed.projection.retainedEvidence;
          const citations = retained?.units.flatMap(u => u.citations) ?? [];
          const selectedGrade = gradeRagQuery(bundle, query.id, { results: selected.map(c => ({ sourceRef: c.source })), ownerPinsVerified: true, safetyViolations: 0 });
          const retainedGrade = gradeRagQuery(bundle, query.id, { results: citations.map(c => ({ sourceRef: c.sourceRef })), ownerPinsVerified: true, safetyViolations: 0 });
          assert.equal(retainedGrade.exactRefPrecision, 1); assert.equal(retainedGrade.safetyViolations, 0);
          const messages = packed.messages.map(m => { assert('content' in m); return { role: m.role, content: m.content }; });
          assert.equal(retained?.retainedChars ?? 0, messages.reduce((sum, m) => sum + (m.content as string).length, 0));
          assert((retained?.retainedChars ?? 0) <= 6000);
          for (const unit of retained?.units ?? []) {
            const candidateInput = candidates.find(c => c.knowledgePacking!.unitId === unit.unitId)!;
            assert.equal(unit.projectionDigest, sha256(candidateInput.text));
            assert.deepEqual(unit.citations, candidateInput.knowledgePacking!.citations);
          }
          const retainedBodyChars = citations.reduce((sum, c) => sum + c.retainedBodyChars, 0);
          const retainedBodyUtf8Bytes = citations.reduce((sum, c) => sum + c.retainedBodyUtf8Bytes, 0);
          const budgetDroppedUnits = packed.projection.lineage.filter(l => l.reason === 'budget-drop')
            .map(l => candidates[l.ordinal!].knowledgePacking!.unitId);
          let baselineMatchesHistory: boolean | null = null;
          let baselineMatchesO3: boolean | null = null;
          const selectedPins = selected.map(c => ({ sourceRef: c.source, chunkId: c.chunkId }));
          if (packingFormat === 'full-v1') {
            const previous = read<{ selected: unknown; retained: unknown; messages: unknown }>(
              join(dirname(previousReportPath), name, `${query.id}.json`));
            const previousRow = previousReport.rows.find(row => row.arm === name && row.query === query.id);
            assert(previousRow, 'O3 comparison row missing');
            assert.deepEqual(selectedPins, previous.selected, 'O3 selected source pins changed');
            assert.deepEqual(retained, previous.retained, 'O3 retained manifest changed');
            assert.deepEqual(messages, previous.messages, 'O3 model-visible messages changed');
            assert.equal(sha256(JSON.stringify(messages)), previousRow.contextDigest);
            baselineMatchesO3 = true;
          }
          if (name === 'structure') {
            const historic = read<{ generationMessages: unknown; candidate: string }>(join(root, 'retrieval-r6', `${query.id}-bm25.json`));
            assert.equal(historic.candidate, plan.candidate);
            baselineMatchesHistory = JSON.stringify(messages) === JSON.stringify(historic.generationMessages);
          }
          const contextArtifact = jsonBytes({ selected: selectedPins,
            packingFormat, requested, lineage: packed.projection.lineage, retained, messages });
          rows.push({ arm: name, query: query.id, question: query.question, split: query.split, familyId: query.familyId,
            baselineArm, packingFormat, requestedChars, requestedBodyChars, requestedWrapperChars: requestedChars - requestedBodyChars,
            requestedUtf8Bytes: requested.reduce((sum, c) => sum + c.utf8Bytes, 0), retainedBodyChars,
            requestedBodyUtf8Bytes: requested.reduce((sum, c) => sum + c.bodyUtf8Bytes, 0),
            retainedUtf8Bytes: retained?.retainedUtf8Bytes ?? 0, retainedBodyUtf8Bytes,
            retainedWrapperChars: (retained?.retainedChars ?? 0) - retainedBodyChars, budgetDroppedUnits,
            answerable: evaluation.gold.find(g => g.queryId === query.id)!.answerability === 'answerable', selected: selectedGrade,
            retained: retainedGrade, retainedCount: citations.length, retainedChars: retained?.retainedChars ?? 0,
            contextDigest: sha256(JSON.stringify(messages)), contextArtifactDigest: sha256(contextArtifact), baselineMatchesHistory, baselineMatchesO3 });
          writeFileSync(join(directory, `${query.id}.json`), contextArtifact, { flag: 'wx' });
        } finally { endContextCandidateCollection(turnId); endTurnInjectionBudget(turnId); }
      }
      closeOpenClawStateDatabase({ checkpoint: false });
      profiles.at(-1)!.databaseBytes = statSync(join(directory, 'projection.sqlite')).size;
    }
  } finally { globalThis.fetch = previousFetch; closeOpenClawStateDatabase({ checkpoint: false }); }
  assert(rows.filter(row => row.arm === 'structure').every(row => row.baselineMatchesHistory), 'Historical BM25 messages could not be reproduced');
  assert.equal(rows.filter(row => row.baselineMatchesO3).length, evaluation.queries.length * 2);
  const summary = policies.map(({ name, baselineArm, packingFormat }) => {
    const positive = rows.filter(r => r.arm === name && r.answerable);
    const all = rows.filter(r => r.arm === name);
    const comparisonArm = packingFormat === 'full-v1' ? 'structure' : baselineArm;
    return { arm: name, comparisonArm, packingFormat, answerable: positive.length, completeSelected: positive.filter(r => r.selected.recallAt20 === 1).length,
      completeRetained: positive.filter(r => r.retained.recallAt20 === 1).length,
      requestedChars: all.reduce((sum, r) => sum + r.requestedChars, 0),
      requestedBodyChars: all.reduce((sum, r) => sum + r.requestedBodyChars, 0),
      requestedWrapperChars: all.reduce((sum, r) => sum + r.requestedWrapperChars, 0),
      budgetDroppedUnits: all.reduce((sum, r) => sum + r.budgetDroppedUnits.length, 0),
      changedContexts: all.filter(r => r.contextDigest !== rows.find(b => b.arm === comparisonArm && b.query === r.query)!.contextDigest).length,
      gains: positive.filter(r => r.retained.recallAt20 > rows.find(b => b.arm === comparisonArm && b.query === r.query)!.retained.recallAt20).map(r => r.query),
      losses: positive.filter(r => r.retained.recallAt20 < rows.find(b => b.arm === comparisonArm && b.query === r.query)!.retained.recallAt20).map(r => r.query) };
  });
  assert.equal(execFileSync('git', ['-C', repository, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), candidate);
  assert.equal(execFileSync('git', ['-C', repository, 'status', '--porcelain'], { encoding: 'utf8' }), initialStatus);
  for (const [path, digest] of Object.entries(sourceDigests)) assert.equal(sha256(readFileSync(join(repository, path))), digest);
  for (const [path, digest] of Object.entries(inputs)) assert.equal(sha256(readFileSync(path)), digest, 'Replay input changed');
  const report = { schema: 'RagEvidenceUnitExperiment/v1', actor: 'codex-rag-optimization', driven_by: 'agent', origin: snapshot.origin,
    candidate, sourceDirty: initialStatus.trim().length > 0, sourceDigests, sourceCandidate: plan.candidate, snapshotDigest, evaluatorVersion: evaluation.evaluatorVersion,
    providerRequests: 0, generationRequests: 0, promotion: false, scope: 'Lexical retrieval and actual owner/DCS replay on an explored historical adaptation corpus',
    embeddingInputTokenCount: { model: embeddingGeneration.space.model, spaceId: embeddingGeneration.space.spaceId,
      tokenizerId: embeddingGeneration.space.tokenizerId, tokenizerDigest: embeddingGeneration.space.tokenizerDigest,
      method: 'Exact cached model tokenizer on the production document input format; no embedding request sent.' },
    budget: { candidateK: 80, finalK: 6, maxPerParent: 2, dcsChars: 6000 }, profiles, summary, rows, inputs };
  writeFileSync(join(output, 'report.json'), jsonBytes(report), { flag: 'wx' });
  return report;
}

if (isMainEntrypoint(import.meta.url)) {
  const [raw, output, evaluationDigest, previousReport, previousReportDigest] = process.argv.slice(2);
  assert(raw && output && evaluationDigest && previousReport && previousReportDigest,
    'Usage: knowledge-rag-evidence-units.ts <historical-capture-root> <new-output-directory> <frozen-evaluation-sha256> <O3-report-path> <O3-report-sha256>');
  evaluateEvidenceUnits(raw, output, evaluationDigest, previousReport, previousReportDigest)
    .then(report => console.log(JSON.stringify(report.summary)), error => { console.error(error); process.exitCode = 1; });
}
