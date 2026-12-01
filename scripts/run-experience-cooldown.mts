import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { projectExperienceCooldown, type ExperienceOpportunity, type ExperienceOpportunityRead } from '../openclaw_runtime/src/knowledge/sekb/experience-cooldown.js';
import { digestOwnerReadContent, type SourceRefV2 } from '../openclaw_runtime/src/runtime-core/knowledge-owner-read.js';
import { experienceReadPolicy, getPrincipleVersion, type Principle, type SekbAttributionReceipt, type Trajectory } from '../openclaw_runtime/src/knowledge/sekb/types.js';
import type { ContextFinalSnapshot } from '../openclaw_runtime/src/context-engine/context-final-snapshot.js';
import { normalizeContextHandle, checkContextHandleScope, type ContextHandle } from '../shared/types/context-folding.js';
import type { WorkspaceId } from '../shared/types/identity-scope.js';
import { changedSourcePaths } from './run-experience-request-matrix.mjs';
import { isMainEntrypoint } from './lib/entrypoint.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fixtureRoot = 'harness/specs/fixtures/autonomy-context-system/experience-selection';
const read = <T,>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;
const sha = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
const save = (path: string, data: unknown) => writeFileSync(path, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
type Plan = { schema: string; source: string; policy: { enabled: boolean; minimumOpportunities: number; windowOpportunities: number };
  expected: Record<string, { track: string; recovered: boolean; selected: number }>;
  scenarios: Array<{ id: string; cooldownMode: string }> };
type Capture = { schema: string; mode: string; source: SourceRefV2; original: Principle; before: Principle; afterPreparation: Principle;
  policy: Plan['policy']; history: ExperienceOpportunity[]; retainedHistory: ExperienceOpportunity[]; receiptFiles: Record<string, string>;
  tracks: Array<ReturnType<typeof projectExperienceCooldown> & { readDurationMs: number }>;
  maintenance: { opportunityReads: ExperienceOpportunityRead[]; ownerReads: Array<{ principleId: string; durationMs: number; returnedBytes: number | null; status: string }>;
    opportunityWrites: Array<{ kind: 'retention' | 'observation' | 'order'; created: boolean; durationMs: number; writtenBytes: null }>;
    durationMs: number; providerCalls: number; actualModelTokens: number; costUsd: null } };
type Raw = { identity: { taskId: string; runId: string; sessionId: string; sessionKey: string }; namespaceId: string;
  requests: string[]; snapshots: ContextFinalSnapshot[]; events: SekbAttributionReceipt[]; cooldown: Capture; generatedOpportunities: Trajectory[];
  taskOwnerReceipts: Array<{ snapshotId: string; attemptIndex: number; taskId: string; runId: string; sessionId: string;
    revision: number; checkpoint: unknown; attemptId: string }> };
const elapsed = (ms: number) => assert(Number.isFinite(ms) && ms >= 0, 'invalid-measured-duration');

export function summarizeCooldownCase(plan: Plan, scenario: Plan['scenarios'][number], raw: Raw, artifact: unknown, expectedArtifact: unknown) {
  const capture = raw.cooldown;
  const frozen = read<{ sources: Record<string, { principle_id: string; title: string; condition: string; action: string; reason: string; full_content: string; phase: string; symptom: string }> }>(join(root, fixtureRoot, 'frozen-opportunities.json')).sources[plan.source];
  assert(frozen, 'cooldown-frozen-source');
  for (const field of ['principle_id', 'title', 'condition', 'action', 'reason', 'full_content'] as const)
    assert.equal(capture.original[field], frozen[field], 'cooldown-frozen-source-' + field);
  assert.deepEqual(capture.original.metadata.catalogCondition, { phase: frozen.phase, symptom: frozen.symptom });
  const expectedKind = ['fact', 'preference', 'permission', 'constraint'].includes(capture.mode) ? capture.mode : 'procedural';
  assert.equal(capture.original.metadata.experienceKind, expectedKind, 'cooldown-protection-kind');
  assert.equal(Boolean(capture.original.pinned), capture.mode === 'pinned', 'cooldown-protection-pinned');
  assert.equal(capture.original.criticality === 'critical', capture.mode === 'critical', 'cooldown-protection-critical');
  assert.equal(capture.source.subjectId, capture.original.principle_id); assert.equal(capture.source.namespaceId, raw.namespaceId);
  assert.equal(capture.source.domain, 'experience'); assert.equal(capture.source.authorityId, 'sekb'); assert.equal(capture.source.schema, 'SourceRef/v2');
  assert.equal(capture.source.policyEpoch, digestOwnerReadContent(JSON.stringify(experienceReadPolicy(capture.original))));
  assert.equal(capture.schema, 'ExperienceCooldownCapture/v1');
  assert.equal(capture.mode, scenario.cooldownMode);
  assert.deepEqual(capture.policy, { ...plan.policy, enabled: scenario.cooldownMode !== 'disabled' });
  assert.deepEqual(capture.before, capture.afterPreparation, 'cooldown-mutated-owner');
  assert.equal(capture.source.revision, getPrincipleVersion(capture.original));
  assert.equal(capture.source.sourceDigest, digestOwnerReadContent(capture.original.full_content));
  assert.equal(capture.before.full_content, capture.original.full_content);
  const managed = capture.before.metadata.experienceKind === 'procedural' && !capture.before.pinned && capture.before.criticality !== 'critical';
  const retains = capture.policy.enabled && managed && capture.mode !== 'revoked';
  if (retains) {
    assert.deepEqual(capture.retainedHistory.map(row => sha(JSON.stringify(row))).sort(), capture.history.map(row => sha(JSON.stringify(row))).sort(), 'cooldown-history-coverage');
  } else assert.deepEqual(capture.retainedHistory, [], 'unmanaged-history-read');
  const reads: Array<{ handleId: string; kind: string; returnedBytes: number | null; status: string }> = [];
  const history = capture.retainedHistory.map(row => {
    assert.deepEqual(row.source, capture.source);
    assert.equal(row.scope.sessionId, raw.identity.sessionId);
    const reopen = (handle: ContextHandle, kind: 'condition' | 'selection') => {
      normalizeContextHandle(handle, { hash: sha });
      assert.equal(checkContextHandleScope(handle, { workspaceId: 'ws-experience' as WorkspaceId,
        sessionId: raw.identity.sessionId, actor: 'host', depth: 0 }), null, 'cooldown-handle-scope');
      assert.equal(handle.owner, 'workspace-file'); assert.deepEqual(handle.selector, { kind: 'full' });
      assert(handle.allowedExpansion.modes.includes('excerpt'), 'cooldown-handle-excerpt');
      assert.equal(handle.freshness.status, 'fresh'); assert.equal(handle.freshness.revision, handle.revision);
      assert.equal(handle.freshness.ttlMs, undefined, 'frozen-handles-must-have-no-ttl');
      assert(/^opportunity-\d+-(condition|selection)\.json$/.test(handle.resourceId), 'cooldown-handle-resource');
      assert.equal(handle.scope.sessionId, raw.identity.sessionId);
      const content = capture.receiptFiles[handle.resourceId];
      const valid = typeof content === 'string' && digestOwnerReadContent(content) === handle.checksum &&
        content.length <= handle.allowedExpansion.maxChars && Buffer.byteLength(content) <= handle.allowedExpansion.maxBytes;
      if (valid) assert.equal(Number(/;size:(\d+)$/.exec(handle.revision)?.[1]), Buffer.byteLength(content), 'cooldown-handle-revision');
      reads.push({ handleId: handle.handleId, kind, returnedBytes: valid ? Buffer.byteLength(content) : null, status: valid ? 'read' : 'unavailable' });
      if (!valid) return null;
      const receipt = JSON.parse(content) as { schema: string; kind: string; sequence: number; scope: unknown; source: unknown; applicable: boolean; offered: boolean; selected: boolean };
      assert.equal(receipt.schema, 'ExperienceOpportunityReceipt/v1'); assert.equal(receipt.kind, kind);
      assert.deepEqual(receipt.scope, row.scope); assert.deepEqual(receipt.source, capture.source);
      return receipt;
    };
    const condition = reopen(row.receipts!.condition, 'condition'), selection = reopen(row.receipts!.selection, 'selection');
    const order = condition?.sequence ?? selection?.sequence;
    const sequence = typeof order === 'number' && Number.isSafeInteger(order) && order >= 0 &&
      (condition?.sequence === undefined || selection?.sequence === undefined || condition.sequence === selection.sequence) ? order : null;
    return { ...row, sequence,
      applicable: condition?.applicable ?? null, offered: selection?.offered ?? null,
      selected: sequence !== null && condition?.sequence === sequence && selection?.sequence === sequence ? selection?.selected ?? null : null };
  });
  const projected = projectExperienceCooldown({ source: capture.source, procedural: managed, currentApplicable: capture.mode !== 'opposite', policy: capture.policy, opportunities: history });
  if (capture.mode === 'revoked' || !capture.policy.enabled) assert.equal(capture.tracks.length, 0);
  else {
    assert.equal(capture.tracks.length, 1); const { readDurationMs, ...track } = capture.tracks[0];
    elapsed(readDurationMs); assert.deepEqual(track, projected, 'cooldown-projection-drift');
  }
  const expectedReads = capture.policy.enabled && managed && capture.mode !== 'revoked' ? reads : [];
  const byReadIdentity = (left: { handleId: string | null; kind: string }, right: { handleId: string | null; kind: string }) =>
    JSON.stringify([left.handleId, left.kind]).localeCompare(JSON.stringify([right.handleId, right.kind]));
  assert.deepEqual(capture.maintenance.opportunityReads.map(({ durationMs, ...row }) => { elapsed(durationMs); return row; }).sort(byReadIdentity),
    expectedReads.sort(byReadIdentity));
  elapsed(capture.maintenance.durationMs);
  assert.equal(capture.maintenance.providerCalls, 0); assert.equal(capture.maintenance.actualModelTokens, 0); assert.equal(capture.maintenance.costUsd, null);
  assert.equal(capture.maintenance.ownerReads.length, capture.mode === 'revoked' ? 0 : 1);
  for (const row of capture.maintenance.ownerReads) {
    elapsed(row.durationMs); assert.equal(row.principleId, capture.source.subjectId); assert.equal(row.status, 'resolved');
    assert.equal(row.returnedBytes, Buffer.byteLength(capture.before.full_content));
  }
  if (capture.mode === 'revoked') assert.equal(capture.before.status, 'archived');
  const generated = raw.generatedOpportunities;
  assert.equal(generated.length, retains ? raw.requests.length : 0, 'production-opportunity-coverage');
  assert.equal(raw.snapshots.length, raw.requests.length, 'production-request-snapshot-coverage');
  assert.equal(raw.taskOwnerReceipts.length, raw.snapshots.length, 'production-task-owner-coverage');
  assert.equal(new Set(raw.snapshots.map(row => row.snapshotId)).size, raw.snapshots.length);
  const owners = new Map(raw.taskOwnerReceipts.map(row => [row.snapshotId, row]));
  assert.equal(owners.size, raw.snapshots.length);
  for (const snapshot of raw.snapshots) {
    assert(owners.has(snapshot.snapshotId));
    assert.equal(generated.filter(row => (row.metadata.opportunity as ExperienceOpportunity).scope.requestId === snapshot.snapshotId).length,
      retains ? 1 : 0, 'production-opportunity-bijection');
  }
  assert.equal(capture.maintenance.opportunityWrites.filter(row => row.kind === 'observation').length, generated.length);
  assert.equal(capture.maintenance.opportunityWrites.filter(row => row.kind === 'retention').length, capture.retainedHistory.length);
  const orderWrites = capture.maintenance.opportunityWrites.filter(row => row.kind === 'order');
  assert.equal(orderWrites.length, (history.some(row => row.sequence !== null && row.sequence >= 0) ? 1 : 0) + (retains ? 1 : 0));
  assert.equal(capture.maintenance.opportunityWrites.length, generated.length + capture.retainedHistory.length + orderWrites.length);
  for (const write of capture.maintenance.opportunityWrites) {
    assert.equal(write.created, true); assert.equal(write.writtenBytes, null); elapsed(write.durationMs);
  }
  const sequences = new Set<number>();
  let previousSequence = Math.max(-1, ...history.map(row => row.sequence ?? -1));
  const orderedGenerated = [...generated].sort((left, right) =>
    raw.snapshots.findIndex(snapshot => snapshot.snapshotId === (left.metadata.opportunity as ExperienceOpportunity).scope.requestId) -
    raw.snapshots.findIndex(snapshot => snapshot.snapshotId === (right.metadata.opportunity as ExperienceOpportunity).scope.requestId));
  for (const row of orderedGenerated) {
    assert(Number.isSafeInteger(row.metadata.sequence) && Number(row.metadata.sequence) > previousSequence, 'production-opportunity-order');
    previousSequence = Number(row.metadata.sequence);
  }
  for (const row of generated) {
    const opportunity = row.metadata.opportunity as ExperienceOpportunity;
    const sequence = row.metadata.sequence as number;
    assert(Number.isSafeInteger(sequence) && sequence >= 0 && !sequences.has(sequence)); sequences.add(sequence);
    assert.equal(row.metadata.sessionId, raw.identity.sessionId); assert.equal(opportunity.scope.taskId, raw.identity.taskId);
    assert.equal(opportunity.scope.runId, raw.identity.runId); assert.equal(opportunity.scope.sessionId, raw.identity.sessionId);
    assert.deepEqual(opportunity.source, capture.source); assert.equal(opportunity.applicable, capture.mode !== 'opposite');
    const snapshot = raw.snapshots.find(item => item.snapshotId === opportunity.scope.requestId); assert(snapshot);
    const owner = owners.get(snapshot.snapshotId)!;
    assert.equal(owner.taskId, raw.identity.taskId); assert.equal(owner.runId, raw.identity.runId); assert.equal(owner.sessionId, raw.identity.sessionId);
    assert.equal(owner.attemptIndex, snapshot.attemptIndex);
    assert.deepEqual(opportunity.scope, { taskId: owner.taskId, runId: owner.runId, sessionId: owner.sessionId, requestId: snapshot.snapshotId,
      checkpointId: digestOwnerReadContent(JSON.stringify([owner.revision, owner.checkpoint])),
      attemptId: digestOwnerReadContent(JSON.stringify([owner.attemptId, snapshot.attemptIndex])) }, 'production-opportunity-task-scope');
    assert.deepEqual(opportunity.evidenceRefs, [snapshot.snapshotId, snapshot.budgetDigest]);
    assert.equal(opportunity.offered, snapshot.budget.experienceCatalog?.offered.some(item => item.source.subjectId === capture.source.subjectId && item.source.revision === capture.source.revision) ?? false);
    assert.equal(opportunity.selected, snapshot.budget.experienceCatalog?.selected.some(item => item.id === capture.source.subjectId && item.version === capture.source.revision) ?? false);
  }
  const first = raw.snapshots[0]; assert(first); assert.equal(first.runId, raw.identity.runId); assert.equal(first.sessionKey, raw.identity.sessionKey);
  const selected = first.budget.experienceCatalog?.selected ?? [];
  const shouldSelect = capture.mode !== 'revoked' && capture.mode !== 'opposite' && projected.active;
  assert.equal(selected.length, shouldSelect ? 1 : 0, 'cooldown-final-selection');
  const offered = first.budget.experienceCatalog?.offered ?? [];
  assert.equal(offered.length, selected.length);
  if (shouldSelect) assert.deepEqual(offered[0].source, capture.source);
  assert(raw.requests.length > 0); assert.deepEqual(artifact, expectedArtifact, 'independent-file-grade');
  if (!shouldSelect) assert(!raw.requests[0].includes(`Identity: ${capture.source.subjectId}@${capture.source.revision}`), 'suppressed-source-on-wire');
  const accepted = raw.events.filter(event => event.status === 'accepted');
  const events = accepted.filter(event => event.principleId === capture.source.subjectId && event.evidence.principleVersion === capture.source.revision);
  const exposures = events.filter(event => event.evidence.trigger === 'request-exposure');
  assert.equal(exposures.length, shouldSelect ? 1 : 0);
  for (const event of exposures) {
    assert.equal(event.evidence.request?.requestId, first.snapshotId); assert.equal(event.evidence.sourceDigest, capture.source.sourceDigest);
    assert.equal(event.evidence.wireDigest, digestOwnerReadContent(raw.requests[0]));
    assert.equal(event.evidence.taskId, raw.identity.taskId); assert.equal(event.evidence.runId, raw.identity.runId); assert.equal(event.evidence.sessionId, raw.identity.sessionId);
    assert(raw.requests[0].includes(`Identity: ${capture.source.subjectId}@${capture.source.revision}`));
  }
  const adoption = events.filter(event => event.evidence.trigger === 'adopted');
  assert.equal(adoption.length, shouldSelect ? 1 : 0);
  for (const event of adoption) {
    assert.equal(event.evidence.request?.requestId, first.snapshotId);
    assert(events.some(row => row.evidence.trigger === 'operation' && row.evidence.operation?.toolCallId === event.evidence.operation?.toolCallId && row.evidence.operation?.observed && row.evidence.operation?.succeeded));
  }
  const knownBytes = [...capture.maintenance.opportunityReads, ...capture.maintenance.ownerReads].reduce((sum, row) => sum + (row.returnedBytes ?? 0), 0);
  const unknownReads = [...capture.maintenance.opportunityReads, ...capture.maintenance.ownerReads].filter(row => row.returnedBytes === null).length;
  const recovered = projected.recovered && capture.mode !== 'revoked';
  const continuation = projectExperienceCooldown({ source: capture.source, procedural: managed, currentApplicable: capture.mode !== 'opposite',
    policy: capture.policy, opportunities: [...history, ...orderedGenerated.map(row => ({
      ...(row.metadata.opportunity as ExperienceOpportunity), sequence: Number(row.metadata.sequence),
    }))] });
  const track = capture.tracks[0]?.track ?? (capture.mode === 'revoked' ? 'owner-revoked' : 'not-managed');
  assert.deepEqual({ track, recovered, selected: selected.length }, plan.expected[capture.mode], 'frozen-cooldown-expectation');
  return { id: scenario.id, mode: capture.mode, track,
    source: capture.source, sourceDigestBefore: digestOwnerReadContent(capture.before.full_content), sourceDigestAfter: digestOwnerReadContent(capture.afterPreparation.full_content),
    offered: offered.length, selected: selected.length, exposures: exposures.length, adoption: adoption.length,
    cooldownMiss: capture.mode === 'cooled' && !shouldSelect ? 1 : 0, recovered,
    recoveryAdoption: recovered ? adoption.length : null, misuse: capture.mode === 'opposite' ? adoption.length : null,
    recoveryReadMs: recovered ? capture.tracks[0].readDurationMs : null,
    maintenance: { ...capture.maintenance, returnedBytes: unknownReads ? null : knownBytes, knownReturnedBytes: knownBytes, unknownReads },
    requestCount: raw.requests.length, generatedOpportunityCount: generated.length, continuation,
    actualModelTokens: null, provider: 'local-scripted-http', outcome: 'success' };
}

function files(directory: string, prefix = ''): Record<string, string> {
  return Object.fromEntries(readdirSync(join(directory, prefix), { withFileTypes: true }).flatMap(entry => {
    assert(!entry.isSymbolicLink()); const path = prefix + entry.name;
    return entry.isDirectory() ? Object.entries(files(directory, path + '/')) : [[path, sha(readFileSync(join(directory, path)))]];
  }));
}
export function verifyCooldown(directory: string) {
  const integrity = read<{ files: Record<string, string> }>(join(directory, 'integrity.json'));
  const actual = files(directory); delete actual['integrity.json'];
  assert.deepEqual(actual, integrity.files, 'cooldown-evidence-integrity');
  const plan = read<Plan>(join(directory, 'plan.json'));
  const registered = read<Plan>(join(root, fixtureRoot, 'cooldown-matrix.v1.json'));
  assert.deepEqual(plan, registered, 'cooldown-frozen-plan');
  const sample = read<{ expectedArtifact: unknown }>(join(directory, 'sample.json'));
  assert.deepEqual(sample, read(join(root, fixtureRoot, 'frozen-opportunities.json')), 'cooldown-frozen-sample');
  const report = read<{ candidate: unknown; cases: unknown[]; summary: unknown }>(join(directory, 'cooldown-recovery.json'));
  const cases = plan.scenarios.map(scenario => summarizeCooldownCase(plan, scenario, read<Raw>(join(directory, 'cases', scenario.id, 'raw.json')),
    read(join(directory, 'cases', scenario.id, 'artifact.json')), sample.expectedArtifact));
  assert.deepEqual(report.cases, cases, 'cooldown-report-drift');
  assert.deepEqual(report.candidate, read(join(directory, 'candidate.json')), 'cooldown-candidate-binding');
  assert.deepEqual(report.summary, summarizeCases(cases), 'cooldown-summary-drift');
  return report;
}

function summarizeCases(cases: ReturnType<typeof summarizeCooldownCase>[]) {
  const byMode = (mode: string) => cases.find(row => row.mode === mode)!;
  assert.equal(byMode('cooled').source.revision, byMode('disabled').source.revision);
  assert.equal(byMode('recovered').source.revision, byMode('disabled').source.revision);
  assert.equal(byMode('cooled').cooldownMiss, 1);
  assert.equal(byMode('recovered').recoveryAdoption, 1);
  assert.equal(byMode('opposite').misuse, 0);
  return { scenarios: cases.length, requests: cases.reduce((sum, row) => sum + row.requestCount, 0),
    cooldownMisses: byMode('cooled').cooldownMiss, recoveredAdoptions: byMode('recovered').recoveryAdoption,
    oppositeConditionMisuse: byMode('opposite').misuse, actualModelTokens: null, monetaryCostUsd: null, provider: 'local-scripted-http' };
}

function captureCooldown(directory: string) {
  mkdirSync(directory, { recursive: false });
  const plan = read<Plan>(join(root, fixtureRoot, 'cooldown-matrix.v1.json'));
  const sample = read<{ expectedArtifact: unknown }>(join(root, fixtureRoot, 'frozen-opportunities.json'));
  const git = (...args: string[]) => execFileSync('git.exe', args, { cwd: root, encoding: 'utf8' }).trim();
  const paths = [...new Set([...changedSourcePaths(root), 'scripts/run-experience-cooldown.mts',
    'tests/unit/autonomy-context-experience-request.test.ts', 'openclaw_runtime/src/knowledge/sekb/experience-cooldown.ts',
    'openclaw_runtime/src/agents/embedded-agent-runner/experience-catalog-runtime.ts', fixtureRoot + '/cooldown-matrix.v1.json'])].sort();
  const sourceFiles = () => Object.fromEntries(paths.map(path => [path, sha(readFileSync(join(root, path)))]));
  const candidate = { commit: git('rev-parse', 'HEAD'), tree: git('rev-parse', 'HEAD^{tree}'), dirty: changedSourcePaths(root).length > 0, files: sourceFiles() };
  save(join(directory, 'candidate.json'), candidate); save(join(directory, 'plan.json'), plan); save(join(directory, 'sample.json'), sample);
  const result = spawnSync(process.execPath, ['--max-old-space-size=768', 'node_modules/vitest/vitest.mjs', 'run', 'tests/unit/autonomy-context-experience-request.test.ts',
    '--testNamePattern', 'joins real session requests and owner receipts', '--maxWorkers=1', '--no-file-parallelism', '--reporter=json', '--outputFile=' + join(directory, 'tests.json')],
  { cwd: root, encoding: 'utf8', windowsHide: true, timeout: 600000, maxBuffer: 8*1024*1024,
    env: { ...process.env, TEMP: 'D:/tmp', TMP: 'D:/tmp', TMPDIR: 'D:/tmp', CLAWX_EXPERIENCE_COOLDOWN_OUTPUT: directory, CLAWX_EXPERIENCE_REQUEST_OUTPUT: join(directory, 'cases') } });
  writeFileSync(join(directory, 'execution.log'), (result.stdout ?? '') + (result.stderr ?? ''), { flag: 'wx' });
  assert.equal(result.status, 0); const tests = read<{ success: boolean; numPassedTests: number; numFailedTests: number }>(join(directory, 'tests.json'));
  assert(tests.success && tests.numFailedTests === 0 && tests.numPassedTests === plan.scenarios.length + 2);
  const cases = plan.scenarios.map(scenario => summarizeCooldownCase(plan, scenario, read<Raw>(join(directory, 'cases', scenario.id, 'raw.json')),
    read(join(directory, 'cases', scenario.id, 'artifact.json')), sample.expectedArtifact));
  assert.deepEqual(sourceFiles(), candidate.files); assert.equal(git('rev-parse', 'HEAD'), candidate.commit);
  save(join(directory, 'cooldown-recovery.json'), { schema: 'ExperienceCooldownAcceptance/v1', driven_by: 'agent', actor: 'codex/tf1002-cooldown',
    candidate, cases, summary: summarizeCases(cases) });
  save(join(directory, 'integrity.json'), { schema: 'ExperienceCooldownIntegrity/v1', files: files(directory) });
  return verifyCooldown(directory);
}
if (isMainEntrypoint(import.meta.url)) {
  const { values } = parseArgs({ options: { 'output-dir': { type: 'string' }, verify: { type: 'string' } } });
  assert(Boolean(values['output-dir']) !== Boolean(values.verify));
  const directory = resolve(values['output-dir'] ?? values.verify!);
  assert(!directory.split(/[\\/]/).includes('node_modules'));
  if (values['output-dir']) mkdirSync(dirname(directory), { recursive: true });
  const report = values.verify ? verifyCooldown(directory) : captureCooldown(directory);
  console.log(JSON.stringify({ status: 'passed', scenarios: report.cases.length, directory }));
}
