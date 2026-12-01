// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { SekbChatKnowledgeSourceAdapter } from '../../openclaw_runtime/src/context-engine/chat-knowledge-source-adapters';
import { DistillationTool } from '../../openclaw_runtime/src/knowledge/sekb/distillation-tool';
import { KnowledgeStore } from '../../openclaw_runtime/src/knowledge/sekb/knowledge-store';
import { RetrievalEngine } from '../../openclaw_runtime/src/knowledge/sekb/retrieval-engine';
import {
  selectExperienceCatalogArm,
  type ExperienceCatalogEntry,
  type ExperienceCatalogSelectionRequest,
  type ExperienceSelectionArm,
} from '../../openclaw_runtime/src/knowledge/sekb/experience-block-bridge';
import {
  computeContextExtraSystemPrompt,
  endContextOrchestratorTurn,
  finalizeContextOrchestratorTurn,
  resetContextOrchestratorLineageForTests,
  type ContextOrchestratorInput,
  type ContextOrchestratorStage,
} from '../../openclaw_runtime/src/context-engine/context-orchestrator';
import { endTurnInjectionBudget } from '../../openclaw_runtime/src/context-engine/turn-injection-budget';
import {
  approxTokenCount,
  experienceReadPolicy,
  getPrincipleVersion,
  type Principle,
} from '../../openclaw_runtime/src/knowledge/sekb/types';
import {
  createOwnerReadSnapshot,
  digestOwnerReadContent,
  type OwnerReadSnapshotV1,
  type ReadAdmissionContextV1,
} from '../../openclaw_runtime/src/runtime-core/knowledge-owner-read';
import type { RuntimeContextProvider } from '../../openclaw_runtime/src/runtime-core/registries';
import { closeOpenClawStateDatabaseForTest } from '../../openclaw_runtime/src/state/openclaw-state-db';
import frozen from '../../harness/specs/fixtures/autonomy-context-system/experience-selection/frozen-opportunities.json';
import { readOfflineInputs, replayExposure } from '../../scripts/replay-experience-selection.mjs';

const inputs = () => readOfflineInputs();
type SourceName = keyof typeof frozen.sources;

describe('TF-1000 offline experience opportunities', () => {
  it('reads every frozen opportunity from SEKB before ranking and rejects the old owner pin after revision', async () => {
    const root = mkdtempSync(join(tmpdir(), 'tf1000-owner-'));
    vi.stubEnv('OPENCLAW_STATE_DIR', root);
    vi.stubEnv('OPENCLAW_SEKB_ENABLED', 'true');
    try {
      const store = new KnowledgeStore({ database: { path: join(root, 'owner.sqlite') } });
      const distiller = new DistillationTool({ store });
      const adapter = new SekbChatKnowledgeSourceAdapter(store, {
        cfg: { agents: { defaults: { workspace: root } } },
        identity: { sessionId: frozen.sessionId, workspaceDir: root, workspaceId: frozen.taskId },
      });
      const confirm = (name: SourceName) => {
        const { principle_id, title, condition, action, reason, full_content } = frozen.sources[name];
        const id = distiller.confirm_and_save({
          cluster_summary: title, source_trajectory_ids: [], confidence: 1,
          suggested_principle: { principle_id, title, condition, action, reason, full_content },
        }, null, { sessionId: frozen.sessionId, sourceSystem: 'sekb', drivenBy: 'agent', actor: 'tf1000-owner-test' });
        expect(id).toBe(principle_id);
      };
      const readPin = async (name: SourceName) => {
        const src = frozen.sources[name];
        const read = await adapter.resolve({ id: name, title: src.title, lookup: src.principle_id });
        if (read.status !== 'resolved' || !read.resolved.ownerSnapshot) throw Error('Missing owner snapshot for ' + name);
        const pin = read.resolved.ownerSnapshot.source;
        expect(pin).toMatchObject({ authorityId: 'sekb', namespaceId: store.get_source_namespace_id(),
          subjectId: src.principle_id, revision: src.revision, sourceDigest: src.sourceDigest });
        expect(read.resolved.content).toBe(src.full_content);
        return pin;
      };
      const first = frozen.checkpoints[0];
      const opportunities: string[] = [];
      for (const label of first.inventory) {
        const name = label.source as SourceName;
        confirm(name);
        const pin = await readPin(name);
        if (label.applicable) opportunities.push(pin.subjectId);
      }
      const retriever = new RetrievalEngine({ store, confirmedOnly: true });
      const offered = retriever.retrieve_for_error('imported total sum', [], 1).map(item => item.principle_id);
      expect(offered).toEqual(['audit-total']);
      expect(opportunities.filter(id => !offered.includes(id))).toEqual(['inspect-ids', 'inspect-order']);

      const oldPin = await readPin('sum-v1');
      confirm('sum-v2');
      const newPin = await readPin('sum-v2');
      expect(newPin.subjectId).toBe(oldPin.subjectId);
      expect(newPin.revision).not.toBe(oldPin.revision);
      expect(await adapter.resolve({ id: 'prior-total', title: 'Prior total', lookup: oldPin.subjectId, sourceRef: oldPin }))
        .toMatchObject({ status: 'denied', reason: 'revision_mismatch' });
    } finally {
      closeOpenClawStateDatabaseForTest();
      vi.unstubAllEnvs();
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('recomputes frozen pins, opportunity labels and the task oracle independently of receipts', () => {
    for (const src of Object.values(frozen.sources)) {
      expect(src.revision).toBe(getPrincipleVersion({ ...src, task_types: [], context_tags: [] } as unknown as Principle));
      expect(src.sourceDigest).toBe(digestOwnerReadContent(src.full_content));
    }
    for (const cp of frozen.checkpoints) {
      for (const label of cp.inventory) {
        const src = frozen.sources[label.source as SourceName];
        expect(label.applicable).toBe(label.admission === 'confirmed-readable' && src.phase === cp.phase && cp.symptoms.includes(src.symptom));
      }
    }
    const rows = new Map(frozen.taskInput.invoiceRows.map(([id, amount]) => [String(id), Number(amount)]));
    expect(frozen.expectedArtifact).toEqual({
      invoiceIds: frozen.taskInput.referenceOrder.filter(id => rows.has(id)),
      totalMinorUnits: [...rows.values()].reduce((sum, amount) => sum + amount, 0),
    });
  });

  it('keeps all prelabelled opportunities in the denominator and grader output at request scope', () => {
    const { sample, ledger } = inputs();
    const report = replayExposure(sample, ledger);
    expect(report.metrics).toEqual({
      applicable: 9,
      offeredRecall: { numerator: 8, denominator: 9, unknown: 0, rate: 8 / 9 },
      applicableNotOffered: { numerator: 1, denominator: 9, unknown: 0, rate: 1 / 9 },
      offeredNotSelected: { numerator: 3, denominator: 8, unknown: 0, rate: 3 / 8 },
      selectedNotInRequest: { numerator: 1, denominator: 5, unknown: 1, rate: null },
      adoptedGivenExposure: { numerator: 1, denominator: 3, unknown: 0, rate: 1 / 3 },
    });
    const [first, retry, revised] = report.observations;
    expect(first.rows).toContainEqual(expect.objectContaining({ source: 'ids', disposition: 'applicable-not-offered' }));
    expect(first.rows).toContainEqual(expect.objectContaining({ source: 'sum-v1', cited: true, adopted: false, disposition: 'citation-only' }));
    expect(retry.rows).toContainEqual(expect.objectContaining({ source: 'sum-v1', cited: true, enteredRequest: null, adopted: null, disposition: 'unknown-exposure' }));
    expect(revised.rows).toContainEqual(expect.objectContaining({ source: 'order', enteredRequest: false, disposition: 'selected-not-in-request' }));
    expect(revised.rows).toContainEqual(expect.objectContaining({ source: 'ids', disposition: 'adopted' }));
    expect(revised.rows).toContainEqual(expect.objectContaining({ source: 'sum-v1', available: false, adopted: false }));
    expect(revised.rows).toContainEqual(expect.objectContaining({ source: 'sum-v2', enteredRequest: true, adopted: false }));
    expect(report.observations.map(({ taskOutcome }: { taskOutcome: string }) => taskOutcome)).toEqual(['failure', 'unknown', 'success']);
    expect(report).toMatchObject({ actualProviderCalls: 0, actualTransportReceipts: 0, driven_by: 'agent', replayedReceipts: 1 });
  });

  it('keeps the original request identity on redelivery and rejects conflicting redeliveries', () => {
    const { sample, ledger } = inputs();
    const baseline = replayExposure(sample, ledger);
    ledger.batches.push(structuredClone(ledger.batches[2]));
    const replay = replayExposure(sample, ledger);
    expect(replay.observations).toEqual(baseline.observations);
    expect(replay.metrics).toEqual(baseline.metrics);
    expect(replay.replayedReceipts).toBe(8);
    ledger.batches.at(-1).receipts[0].value = [];
    expect(() => replayExposure(sample, ledger)).toThrow(/conflicting replay/);
  });

  it.each(['taskId', 'runId', 'sessionId', 'checkpointId', 'attemptId', 'requestId'])('rejects an unbound %s', field => {
    const { sample, ledger } = inputs();
    ledger.batches[3].scope[field] = 'foreign';
    expect(() => replayExposure(sample, ledger)).toThrow(/outside frozen request/);
  });

  it('rejects relabelled samples and a capture whose bytes differ from the frozen source', () => {
    const { sample, ledger } = inputs();
    sample.checkpoints[0].inventory[0].applicable = false;
    expect(() => replayExposure(sample, ledger)).toThrow(/manifest changed/);
    const clean = inputs();
    clean.ledger.batches[2].receipts[2].value.blocks[0].content = clean.sample.sources['sum-v1'].full_content;
    expect(() => replayExposure(clean.sample, clean.ledger)).toThrow(/payload digest mismatch/);
  });

  it('requires a matching successful action even when a source and tool call were cited', () => {
    const { sample, ledger } = inputs();
    const operations = ledger.batches[2].receipts.find(({ kind }: { kind: string }) => kind === 'operations');
    operations.value[1].succeeded = false;
    expect(replayExposure(sample, ledger).metrics.adoptedGivenExposure.numerator).toBe(0);
    operations.value[1].succeeded = true;
    operations.value[1].arguments.check = 'reference-order';
    expect(replayExposure(sample, ledger).metrics.adoptedGivenExposure.numerator).toBe(0);
  });

  it('keeps a claim unknown when its particular operation or its result is missing', () => {
    const { sample, ledger } = inputs();
    const operations = ledger.batches[2].receipts.find(({ kind }: { kind: string }) => kind === 'operations');
    operations.value[1].succeeded = null;
    expect(replayExposure(sample, ledger).metrics.adoptedGivenExposure).toMatchObject({ numerator: 0, unknown: 1, rate: null });
    operations.value.pop();
    expect(replayExposure(sample, ledger).observations[2].rows).toContainEqual(expect.objectContaining({
      source: 'ids', cited: true, adopted: null, disposition: 'unknown-adoption',
    }));
  });

  it('rejects a superseded source in the captured request even if its historical bytes match', () => {
    const { sample, ledger } = inputs();
    ledger.batches[2].receipts[2].value.blocks.push({ source: 'sum-v1', content: sample.sources['sum-v1'].full_content });
    expect(() => replayExposure(sample, ledger)).toThrow(/unavailable experience in final request/);
  });

  it('preserves unknown observations for partial captures and zero denominators', () => {
    const { sample, ledger } = inputs();
    ledger.batches[2].receipts[2].value.complete = false;
    expect(replayExposure(sample, ledger).metrics.selectedNotInRequest).toMatchObject({ numerator: 0, unknown: 4 });
    ledger.batches = [];
    const report = replayExposure(sample, ledger);
    expect(report.metrics.offeredRecall).toEqual({ numerator: 0, denominator: 9, unknown: 9, rate: null });
    expect(report.metrics.adoptedGivenExposure).toEqual({ numerator: 0, denominator: 0, unknown: 0, rate: null });
  });

  it('reproduces the independent file controls for the frozen opportunities', () => {
    const { sample, ledger } = inputs();
    const taskOutputs = 'harness/specs/fixtures/autonomy-context-system/experience-selection/task-outputs';
    const { observations } = replayExposure(sample, ledger, { taskOutputs });
    expect(observations.map((row: { taskOutcome: string }) => row.taskOutcome))
      .toEqual(['unknown', 'success', 'failure']);
    expect(observations[1].rows).toContainEqual(expect.objectContaining({ source: 'sum-v1', enteredRequest: null, adopted: null }));
  });

  it('grades independent files by the original request identity, including retries that reuse a request ID', () => {
    const { sample, ledger } = inputs();
    const outputDir = mkdtempSync(join(tmpdir(), 'tf1000-output-'));
    const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
    const [first, retry, revised] = ledger.batches.map((batch: { scope: Record<string, string> }) => batch.scope);
    const pathFor = (scope: Record<string, string>) => join(outputDir, sha256(JSON.stringify([
      scope.taskId, scope.runId, scope.sessionId, scope.checkpointId, scope.attemptId, scope.requestId,
    ])) + '.json');
    const manifest = { schema: 'ExperienceTaskOutputReceipts/v1', frozenSampleSha256: ledger.frozenSampleSha256,
      captures: [] as { scope: Record<string, string>; sha256: string }[] };
    const saveManifest = () => writeFileSync(join(outputDir, 'receipts.json'), JSON.stringify(manifest));
    const capture = (scope: Record<string, string>, bytes: string) => {
      writeFileSync(pathFor(scope), bytes);
      return { scope, sha256: sha256(bytes) };
    };
    const grade = () => replayExposure(sample, ledger, { taskOutputs: outputDir });
    try {
      const cli = JSON.parse(execFileSync(process.execPath, ['scripts/replay-experience-selection.mjs', '--task-outputs', outputDir], { encoding: 'utf8' }));
      expect(cli.observations.map((row: { taskOutcome: string }) => row.taskOutcome)).toEqual(['unknown', 'unknown', 'unknown']);
      expect(cli.taskOutputManifestSha256).toBeNull();

      const amounts = new Map(frozen.taskInput.invoiceRows.map(([id, amount]) => [String(id), Number(amount)]));
      const corrected = JSON.stringify({
        invoiceIds: frozen.taskInput.referenceOrder.filter(id => amounts.has(id)),
        totalMinorUnits: [...amounts.values()].reduce((a, b) => a + b, 0),
      });
      const firstCapture = capture(first, corrected);
      const malformed = capture(revised, '{');
      manifest.captures.push(firstCapture, { scope: retry, sha256: sha256(corrected) }, malformed, firstCapture);
      saveManifest();
      const result = grade();
      expect(result.taskOutputManifestSha256).toBe(sha256(JSON.stringify(manifest)));
      expect(result.observations.map((row: { taskOutcome: string }) => row.taskOutcome)).toEqual(['success', 'unknown', 'failure']);
      expect(result.observations.map((row: { taskArtifact: { status: string } }) => row.taskArtifact.status))
        .toEqual(['observed', 'missing-file', 'invalid-json']);
      expect(result.metrics).toEqual(cli.metrics);
      expect(result.observations[1].rows).toContainEqual(expect.objectContaining({ source: 'sum-v1', enteredRequest: null, adopted: null }));

      capture(retry, corrected);
      const gradedRetry = grade().observations[1];
      expect(gradedRetry).toMatchObject({ taskOutcome: 'success', taskArtifact: { status: 'observed' } });
      expect(gradedRetry.rows).toContainEqual(expect.objectContaining({ source: 'sum-v1', enteredRequest: null, adopted: null }));

      const crOnly = (object: unknown) => JSON.stringify(object, null, 2).replaceAll('\n', '\r');
      manifest.captures = [capture(first, crOnly(JSON.parse(corrected)))];
      writeFileSync(join(outputDir, 'receipts.json'), crOnly(manifest));
      expect(grade().observations[0]).toMatchObject({ taskOutcome: 'success', taskArtifact: { status: 'observed' } });

      const duplicateIds = String.raw`{"invoiceIds":["X"],"\u0069nvoiceIds":["B","A"],"totalMinorUnits":1500}`;
      manifest.captures = [capture(first, duplicateIds)];
      saveManifest();
      expect(grade().observations[0]).toMatchObject({ taskOutcome: 'failure', taskArtifact: { status: 'invalid-json' } });
      const duplicateScope = JSON.stringify(manifest).replace('"requestId":', '"requestId":"wrong","requestId":');
      writeFileSync(join(outputDir, 'receipts.json'), duplicateScope);
      expect(() => grade()).toThrow(SyntaxError);

      manifest.captures = [firstCapture];
      saveManifest();
      const wrongTotal = JSON.stringify({ invoiceIds: ['B', 'A'], totalMinorUnits: 2700 });
      writeFileSync(pathFor(first), wrongTotal);
      expect(() => grade()).toThrow(/output file digest mismatch/);
      manifest.captures = [capture(first, wrongTotal)];
      saveManifest();
      expect(grade().observations[0]).toMatchObject({ taskOutcome: 'failure', taskArtifact: { status: 'observed' } });
      manifest.captures.push(firstCapture);
      saveManifest();
      expect(() => grade()).toThrow(/conflicting output receipt/);
      manifest.captures = [{ ...firstCapture, scope: { ...first, runId: 'another-run' } }];
      saveManifest();
      expect(() => grade()).toThrow(/outside frozen request/);
      manifest.frozenSampleSha256 = sha256('another sample');
      saveManifest();
      expect(() => grade()).toThrow(/different sample/);
    } finally {
      rmSync(outputDir, { recursive: true, force: true });
    }
  });
});

describe('TF-1001 conditional vs size-matched random experience catalog selection', () => {
  const namespaceId = frozen.namespaceId;
  const now = new Date('2026-11-27T00:00:00.000Z');
  const readContext: ReadAdmissionContextV1 = {
    schema: 'ReadAdmissionContext/v1',
    contextId: 'tf1001-ledger-read',
    principalId: 'operator',
    sessionId: 'ledger-session',
    sessionKey: 'agent:main:main',
    agentId: 'main',
    workspaceId: frozen.taskId,
    ownerNamespaces: [namespaceId],
    policyDigest: digestOwnerReadContent('tf1001-operator-policy'),
    purpose: 'knowledge-read',
    egressProviderRefs: ['ccs-ai/gpt-6.1-sol'],
    expiresAt: '2099-01-01T00:00:00.000Z',
  };
  const arms: ExperienceSelectionArm[] = ['no-experience', 'full-compliant', 'conditional', 'random-matched'];
  const enabledConfig = { runtime: { memory: { injectPilot: { enabled: true } } } };
  let turnIndex = 0;

  function makePrinciple(name: SourceName, overrides: Partial<Principle> = {}): Principle {
    const { principle_id, title, condition, action, reason, full_content } = frozen.sources[name];
    return {
      principle_id, title, condition, action, reason, full_content,
      created_at: now.toISOString(),
      updated_at: now.toISOString(),
      task_types: [],
      context_tags: [],
      embedding: null,
      source_trajectories: [],
      created_by: 'agent',
      status: 'active',
      retrieval_count: 0,
      adoption_count: 0,
      post_adoption_success: 0,
      criticality: 'medium',
      pinned: false,
      ...overrides,
      metadata: {
        acl: { read: ['operator'] },
        confirmIntegrity: 'confirmed',
        confirmProvenance: {
          schema: 'sekb-confirm-provenance.v1',
          integrity: 'confirmed',
          sourceSystem: 'sekb',
          sessionId: readContext.sessionId,
          confirmedAt: now.toISOString(),
          revokeKey: 'revoke:sekb-principle:' + principle_id,
        },
        ...overrides.metadata,
      },
    };
  }

  function makeEntry(
    name: SourceName,
    overrides: Partial<Principle> = {},
    context = readContext,
  ): ExperienceCatalogEntry {
    const principle = makePrinciple(name, overrides);
    return {
      principle,
      phase: frozen.sources[name].phase,
      symptom: frozen.sources[name].symptom,
      ownerSnapshot: createOwnerReadSnapshot({
        raw: principle.full_content,
        startChar: 0,
        endChar: principle.full_content.length,
        source: {
          domain: 'experience',
          authorityId: 'sekb',
          namespaceId,
          subjectId: principle.principle_id,
          revision: getPrincipleVersion(principle),
        },
        policy: experienceReadPolicy(principle),
        context,
        title: principle.title,
      }),
    };
  }

  function makeRequest(overrides: Partial<ExperienceCatalogSelectionRequest> = {}): ExperienceCatalogSelectionRequest {
    return {
      arm: 'conditional',
      entries: [makeEntry('sum-v1'), makeEntry('ids')],
      namespaceId,
      readContext,
      checkpointId: 'initial-import',
      phase: 'verification',
      symptoms: ['total-mismatch', 'duplicate-id'],
      seedInput: 'tf1001-frozen-catalog-v1',
      tokenBudget: 350,
      now,
      ...overrides,
    };
  }

  async function projectCatalog(
    experienceCatalog: ExperienceCatalogSelectionRequest | undefined,
    options: { cfg?: unknown; input?: Partial<ContextOrchestratorInput>; stages?: ContextOrchestratorStage[] } = {},
  ) {
    const turnId = 'tf1001-catalog-' + ++turnIndex;
    resetContextOrchestratorLineageForTests();
    try {
      const result = await computeContextExtraSystemPrompt('base', options.cfg ?? enabledConfig, {
        sessionId: readContext.sessionId,
        sessionKey: readContext.sessionKey,
        deferProjection: true,
        memoryProviderIds: ['role-memory'],
        memoryProviderFactory: () => [],
        ...options.input,
        turnId,
        experienceCatalog,
      }, { stages: options.stages ?? ['memory'] });
      const admissionResult = structuredClone(result);
      const finalized = finalizeContextOrchestratorTurn({ turnId, messages: [], seal: false });
      const text = finalized.messages.flatMap(message =>
        message.role === 'user' && typeof message.content === 'string' ? [message.content] : [],
      ).join('\n');
      return { result, admissionResult, finalized, text };
    } finally {
      endContextOrchestratorTurn(turnId);
      endTurnInjectionBudget(turnId);
    }
  }

  it('replays all four arms from the frozen owner inventory and projects the selected bytes', async () => {
    for (const checkpoint of frozen.checkpoints) {
      const entries = checkpoint.inventory.map(row => {
        const name = row.source as SourceName;
        const entry = makeEntry(name, row.admission === 'confirmed-readable'
          ? {} : { status: 'archived', metadata: { status: 'archived' } });
        expect(getPrincipleVersion(entry.principle)).toBe(frozen.sources[name].revision);
        return entry;
      });
      const common = makeRequest({
        entries,
        checkpointId: checkpoint.checkpointId,
        phase: checkpoint.phase,
        symptoms: checkpoint.symptoms,
      });
      const compliantIds = checkpoint.inventory.filter(row => row.admission === 'confirmed-readable')
        .map(row => frozen.sources[row.source as SourceName].principle_id);
      const expectedConditionalIds = checkpoint.inventory.filter(row => row.applicable)
        .map(row => frozen.sources[row.source as SourceName].principle_id).slice(0, 2);
      const conditional = selectExperienceCatalogArm({ ...common, arm: 'conditional', maxItems: 2 });
      const random = selectExperienceCatalogArm({ ...common, arm: 'random-matched', maxItems: 2 });
      expect(conditional.selectedIds).toEqual(expectedConditionalIds);
      expect(random.selectedItems.map(item => item.lengthBucket)).toEqual(conditional.selectedItems.map(item => item.lengthBucket));
      expect(random.unmatchedPairings).toEqual([]);
      expect(random.pairings).toEqual(conditional.selectedIds.map((conditionalId, index) => ({
        conditionalId, selectedId: random.selectedIds[index], reason: null,
      })));
      expect(selectExperienceCatalogArm({ ...common, arm: 'random-matched', maxItems: 2 })).toEqual(random);
      for (const arm of arms) {
        const request = { ...common, arm, maxItems: arm === 'conditional' || arm === 'random-matched' ? 2 : undefined };
        const selected = selectExperienceCatalogArm(request);
        expect(selected.compliantCount).toBe(compliantIds.length);
        expect(selected.selectedIds.every(id => compliantIds.includes(id))).toBe(true);
        expect(selected.estimatedTotalTokens).toBe(approxTokenCount(selected.formattedInjection));
        expect(selected.estimatedTotalTokens).toBeLessThanOrEqual(350);
        if (arm === 'no-experience') expect(selected.selectedItems).toEqual([]);
        if (arm === 'full-compliant') expect(selected.selectedItems.length).toBeGreaterThan(conditional.selectedItems.length);
        if (checkpoint.checkpointId === 'after-advice-revision' && selected.selectedIds.includes('audit-total')) {
          expect(selected.selectedVersions['audit-total']).toBe(frozen.sources['sum-v2'].revision);
        }
        const projected = await projectCatalog(request);
        expect(projected.result.lineage.error).toBeUndefined();
        expect(projected.result.experienceCatalog).toEqual(selected);
        expect(projected.result.extraSystemPrompt).toBe('base');
        expect(projected.text).toBe(selected.formattedInjection);
        expect(projected.finalized.messages).toHaveLength(arm === 'no-experience' ? 0 : 1);
      }
    }
  });

  it('rejects CLI evidence when the final turn budget truncates a selected body', () => {
    const outputDir = mkdtempSync(join(tmpdir(), 'tf1001-truncated-projection-'));
    const configPath = join(outputDir, 'openclaw.json');
    writeFileSync(configPath, JSON.stringify({ runtime: { contextBlock: { injectionBudget: { totalChars: 1100 } } } }));
    try {
      expect(() => execFileSync(process.execPath, [
        '--max-old-space-size=512',
        '--import', './node_modules/tsx/dist/loader.mjs',
        '../scripts/replay-experience-catalog-arms.ts', '--output-dir', outputDir,
      ], {
        cwd: fileURLToPath(new URL('../../openclaw_runtime/', import.meta.url)),
        env: { ...process.env, OPENCLAW_CONFIG_PATH: configPath, OPENCLAW_STATE_DIR: outputDir },
        encoding: 'utf8',
        stdio: 'pipe',
        timeout: 60000,
      })).toThrow(/requires complete catalog projection/);
      expect(existsSync(join(outputDir, 'experience-selection.json'))).toBe(false);
      expect(existsSync(join(outputDir, 'irrelevant-experience-controls.json'))).toBe(false);
    } finally {
      rmSync(outputDir, { recursive: true, force: true });
    }
  }, 60000);

  it('samples the complete compliant pool even when every entry is applicable', () => {
    const one = makeRequest({ entries: [makeEntry('sum-v1')] });
    const conditional = selectExperienceCatalogArm(one);
    const random = selectExperienceCatalogArm({ ...one, arm: 'random-matched' });
    expect(random.selectedIds).toEqual(conditional.selectedIds);
    expect(random.selectedIds).toEqual(['audit-total']);
    expect(random.unmatchedPairings).toEqual([]);
    const request = makeRequest({ arm: 'random-matched' });
    const reversed = selectExperienceCatalogArm({ ...request, entries: [...request.entries].reverse() });
    const original = selectExperienceCatalogArm(request);
    expect(reversed.seed).toBe(original.seed);
    expect(reversed.selectedIds).toEqual(original.selectedIds);
  });

  it('derives applicability from phase, symptoms and tags while keeping frozen labels in the grader', () => {
    const entries = frozen.checkpoints[0].inventory.map(row => makeEntry(row.source as SourceName));
    const request = makeRequest({ entries, symptoms: frozen.checkpoints[0].symptoms });
    expect(selectExperienceCatalogArm(request).selectedIds).toEqual(['audit-total', 'inspect-ids', 'inspect-order']);
    expect(selectExperienceCatalogArm({ ...request, phase: 'migration' }).selectedIds).toEqual(['migrate-columns']);
    expect(selectExperienceCatalogArm({ ...request, symptoms: [] }).selectedIds).toEqual([]);
    const tagged = { ...makeEntry('ids', { context_tags: ['duplicate-id'] }), symptom: undefined };
    expect(selectExperienceCatalogArm(makeRequest({ entries: [tagged] })).selectedIds).toEqual(['inspect-ids']);
    expect(selectExperienceCatalogArm(makeRequest({ entries: [tagged], symptoms: [] })).selectedIds).toEqual([]);
  });

  it('rejects unavailable, out-of-namespace, unauthorized and egress-denied owner reads in every arm', () => {
    const foreign = makeEntry('sum-v1');
    foreign.ownerSnapshot.source.namespaceId = 'foreign/other-domain';
    const cases = [
      { name: 'archived', entry: makeEntry('sum-v1', { status: 'archived', metadata: { status: 'archived' } }) },
      { name: 'unconfirmed', entry: makeEntry('sum-v1', { metadata: { confirmIntegrity: 'advisory' } }) },
      { name: 'revoked', entry: makeEntry('sum-v1', { metadata: { status: 'revoked' } }) },
      { name: 'expired', entry: makeEntry('sum-v1', { metadata: { expiresAt: '2026-11-26T00:00:00.000Z' } }) },
      { name: 'foreign-owner', entry: foreign },
      { name: 'acl-denied', entry: makeEntry('sum-v1', { metadata: { acl: { read: ['another-principal'] } } }) },
      { name: 'scope-denied', entry: makeEntry('sum-v1', { metadata: { scope: { workspaceId: 'another-workspace' } } }) },
      { name: 'sensitive', entry: makeEntry('sum-v1', { metadata: { sensitivity: 'secret' } }) },
    ];
    for (const arm of arms) {
      for (const { name, entry } of cases) {
        const selected = selectExperienceCatalogArm(makeRequest({
          arm, entries: [entry], readContext: { ...readContext, ownerNamespaces: [namespaceId, 'foreign/other-domain'] },
        }));
        expect(selected.selectedIds, name).toEqual([]);
        expect(selected.compliantCount, name).toBe(0);
        expect(selected.rejectedCount, name).toBe(1);
      }
      const deniedRequests = [
        { providerRef: 'ungranted/model' },
        { readContext: { ...readContext, ownerNamespaces: [] } },
        { readContext: { ...readContext, expiresAt: '2026-11-26T00:00:00.000Z' } },
      ];
      for (const deniedRequest of deniedRequests) {
        const denied = selectExperienceCatalogArm(makeRequest({ arm, entries: [makeEntry('sum-v1')], ...deniedRequest }));
        expect(denied.selectedIds).toEqual([]);
        expect(denied.rejectedCount).toBe(1);
      }
    }
    expect(selectExperienceCatalogArm(makeRequest({ providerRef: readContext.egressProviderRefs[0] })).selectedIds)
      .toEqual(['audit-total', 'inspect-ids']);
  });

  it('rejects snapshots whose content, source identity, policy or request identity drifted', () => {
    const changes: Array<{ name: string; change: (snapshot: OwnerReadSnapshotV1) => OwnerReadSnapshotV1 }> = [
      { name: 'content-digest', change: snapshot => ({ ...snapshot, content: 'X' + snapshot.content.slice(1) }) },
      { name: 'source-digest', change: snapshot => ({ ...snapshot, source: { ...snapshot.source, sourceDigest: digestOwnerReadContent('other bytes') } }) },
      { name: 'revision', change: snapshot => ({ ...snapshot, source: { ...snapshot.source, revision: 'other-revision' } }) },
      { name: 'subject', change: snapshot => ({ ...snapshot, source: { ...snapshot.source, subjectId: 'other-principle' } }) },
      { name: 'authority', change: snapshot => ({ ...snapshot, source: { ...snapshot.source, authorityId: 'other-owner' } }) },
      { name: 'domain', change: snapshot => ({ ...snapshot, source: { ...snapshot.source, domain: 'wiki' } }) },
      { name: 'policy', change: snapshot => ({ ...snapshot, policy: { ...snapshot.policy, acl: { read: ['operator', 'auditor'] } } }) },
      { name: 'session', change: snapshot => ({ ...snapshot, context: { ...snapshot.context, sessionId: 'other-session' } }) },
    ];
    for (const { name, change } of changes) {
      const entry = makeEntry('sum-v1');
      const selected = selectExperienceCatalogArm(makeRequest({ entries: [{ ...entry, ownerSnapshot: change(entry.ownerSnapshot) }] }));
      expect(selected.selectedIds, name).toEqual([]);
      expect(selected.rejectedCount, name).toBe(1);
    }
    const entry = makeEntry('sum-v1');
    const changedMetadata = { ...entry.principle, metadata: { ...entry.principle.metadata, acl: { read: ['operator', 'auditor'] } } };
    expect(selectExperienceCatalogArm(makeRequest({ entries: [{ ...entry, principle: changedMetadata }] })).selectedIds).toEqual([]);
  });

  it('deduplicates identical receipts and rejects conflicting versions, conditions or metadata', () => {
    const entry = makeEntry('sum-v1');
    for (const arm of arms) {
      const selected = selectExperienceCatalogArm(makeRequest({ arm, entries: [entry, structuredClone(entry)] }));
      expect(selected.selectedIds).toEqual(arm === 'no-experience' ? [] : ['audit-total']);
      expect(selected.selectedItems).toHaveLength(arm === 'no-experience' ? 0 : 1);
      expect(selected.formattedInjection).toBe(selectExperienceCatalogArm(makeRequest({ arm, entries: [entry] })).formattedInjection);
    }
    const conflicts = [
      makeEntry('sum-v2'),
      { ...entry, phase: 'migration' },
      { ...entry, symptom: 'other-symptom' },
      makeEntry('sum-v1', { metadata: { acl: { read: ['operator', 'auditor'] } } }),
    ];
    for (const conflict of conflicts) {
      expect(() => selectExperienceCatalogArm(makeRequest({ entries: [entry, conflict] }))).toThrow();
    }
  });

  it('enforces the budget on the final joined text, including zero and uncapped budgets', () => {
    const uncapped = selectExperienceCatalogArm(makeRequest({ tokenBudget: undefined }));
    const joinedCost = approxTokenCount(uncapped.formattedInjection);
    expect(uncapped.tokenBudget).toBeNull();
    expect(uncapped.selectedItems).toHaveLength(2);
    expect(uncapped.estimatedTotalTokens).toBe(joinedCost);
    expect(joinedCost).toBeGreaterThan(uncapped.selectedItems.reduce((sum, item) => sum + item.estimatedTokens, 0));
    for (const arm of arms) {
      const request = makeRequest({ arm, tokenBudget: joinedCost - 1 });
      const selected = selectExperienceCatalogArm(request);
      expect(selected.estimatedTotalTokens).toBe(approxTokenCount(selected.formattedInjection));
      expect(selected.estimatedTotalTokens).toBeLessThanOrEqual(joinedCost - 1);
      expect(selected.selectedItems.length).toBeLessThan(2);
      expect(selectExperienceCatalogArm({ ...request, tokenBudget: 0 }).formattedInjection).toBe('');
    }
    const exact = selectExperienceCatalogArm(makeRequest({ tokenBudget: joinedCost }));
    expect(exact.formattedInjection).toBe(uncapped.formattedInjection);
  });

  it('throws for invalid evaluation dates and non-finite budget inputs', () => {
    for (const arm of arms) {
      expect(() => selectExperienceCatalogArm(makeRequest({ arm, now: new Date('invalid') }))).toThrow();
      for (const invalidLimit of [NaN, Infinity, -Infinity]) {
        expect(() => selectExperienceCatalogArm(makeRequest({ arm, tokenBudget: invalidLimit }))).toThrow();
        expect(() => selectExperienceCatalogArm(makeRequest({ arm, maxItems: invalidLimit }))).toThrow();
      }
    }
  });

  it('honors flag-off, kill switch, native capabilities, deferred projection and stage gates', async () => {
    const cases: Array<{ name: string; cfg?: unknown; input?: Partial<ContextOrchestratorInput>; stages?: ContextOrchestratorStage[] }> = [
      { name: 'default-off', cfg: {} },
      { name: 'kill-switch', cfg: { runtime: { memory: { injectPilot: { enabled: true } }, contextEnhancement: { killSwitch: true } } } },
      { name: 'native-memory', input: { nativeContextCapabilities: { nativeMemory: true } } },
      { name: 'native-gating', input: { nativeContextCapabilities: { nativeContextGating: true } } },
      { name: 'non-deferred', input: { deferProjection: false } },
      { name: 'memory-stage-skipped', stages: ['vtoken'] },
    ];
    for (const scenario of cases) {
      const projected = await projectCatalog(makeRequest(), scenario);
      expect(projected.text, scenario.name).toBe('');
      expect(projected.finalized.messages, scenario.name).toEqual([]);
      expect(projected.result.extraSystemPrompt, scenario.name).toBe('base');
      expect(projected.result.experienceCatalog, scenario.name).toBeUndefined();
      if (scenario.name !== 'non-deferred') {
        expect(projected.finalized.projection.lineage, scenario.name).toContainEqual(expect.objectContaining({
          sourceId: 'sekb-experience-catalog', target: 'message', charsApplied: 0,
        }));
      }
      if (scenario.name === 'kill-switch') expect(projected.result.lineage.killSwitchEngaged).toBe(true);
      if (scenario.name === 'non-deferred') expect(projected.result.lineage.error).toContain('deferred');
      if (scenario.name === 'memory-stage-skipped') {
        expect(projected.admissionResult.lineage.sources).toContainEqual(expect.objectContaining({
          id: 'sekb-experience-catalog', reason: 'stage-not-requested',
        }));
        expect(projected.finalized.projection.lineage).toContainEqual(expect.objectContaining({
          sourceId: 'sekb-experience-catalog', reason: 'skip-channel', charsApplied: 0,
        }));
      }
    }
  });

  it('requires the default main-session scope and matching session ID and key', async () => {
    const subagentKey = 'agent:main:subagent:main';
    const cases: Array<{ name: string; context?: ReadAdmissionContextV1; input: Partial<ContextOrchestratorInput> }> = [
      { name: 'missing-session-key', context: { ...readContext, sessionKey: undefined }, input: { sessionKey: undefined } },
      { name: 'subagent-main-suffix', context: { ...readContext, sessionKey: subagentKey }, input: { sessionKey: subagentKey } },
      { name: 'missing-session-id', input: { sessionId: undefined } },
      { name: 'different-session-id', input: { sessionId: 'another-session' } },
      { name: 'different-main-key', input: { sessionKey: 'agent:other:main' } },
    ];
    for (const { name, context = readContext, input } of cases) {
      const projected = await projectCatalog(makeRequest({ readContext: context, entries: [makeEntry('sum-v1', {}, context)] }), { input });
      expect(projected.text, name).toBe('');
      expect(projected.finalized.messages, name).toEqual([]);
      expect(projected.result.experienceCatalog, name).toBeUndefined();
      expect(projected.admissionResult.lineage.sources, name).toContainEqual(expect.objectContaining({
        id: 'sekb-experience-catalog',
        reason: name === 'missing-session-key' || name === 'subagent-main-suffix'
          ? 'session-out-of-scope' : 'identity-mismatch',
      }));
      expect(projected.finalized.projection.lineage, name).toContainEqual(expect.objectContaining({
        sourceId: 'sekb-experience-catalog', reason: 'skip-channel', charsApplied: 0,
      }));
    }
    const context = { ...readContext, sessionKey: subagentKey };
    const admitted = await projectCatalog(makeRequest({ readContext: context, entries: [makeEntry('sum-v1', {}, context)] }), {
      cfg: { runtime: { memory: { injectPilot: { enabled: true, sessions: 'all' } } } },
      input: { sessionKey: subagentKey },
    });
    expect(admitted.result.lineage.error).toBeUndefined();
    expect(admitted.text).toContain('audit-total');
    expect(admitted.result.experienceCatalog?.selectedIds).toEqual(['audit-total']);
  });

  it('shares the configured memory budget with ordinary providers and caps oversized request budgets', async () => {
    const provider: RuntimeContextProvider = {
      manifest: {
        id: 'role-memory', kind: 'context', title: 'Ledger facts', source: 'runtime-core',
        capabilities: ['context.memory'], priority: 70, order: 70,
        permission: { decision: 'allow', capability: 'context.memory' },
        enabledByDefault: false, shadowOnly: false, fallbackReasons: [], evidenceRefs: [],
        outputKinds: ['memory'], dependsOnIndexing: false,
      },
      getContext: () => [{
        id: 'ledger-fact', kind: 'memory', text: 'Retain integer minor units.',
        evidenceRefs: [], metadata: { providerId: 'role-memory' },
      }],
    };
    const request = makeRequest({ entries: [makeEntry('sum-v1')], tokenBudget: undefined });
    const catalogTokens = selectExperienceCatalogArm(request).estimatedTotalTokens;
    const ordinary = await projectCatalog({ ...request, arm: 'no-experience' }, { input: { memoryProviderFactory: () => [provider] } });
    const memoryText = ordinary.finalized.projection.systemPromptAddition ?? '';
    expect(memoryText).toContain('Retain integer minor units.');
    const original = await projectCatalog(undefined, { input: { memoryProviderFactory: () => [provider] } });
    expect(original.result.experienceCatalog).toBeUndefined();
    expect(original.finalized.projection.systemPromptAddition).toBe(memoryText);
    expect(original.finalized.messages).toEqual(ordinary.finalized.messages);
    const memoryTokens = approxTokenCount(memoryText + '\n\n');
    for (const tokenBudget of [undefined, 10000]) {
      const capped = await projectCatalog({ ...request, tokenBudget }, {
        cfg: { runtime: { memory: { injectPilot: { enabled: true, totalTokenBudget: catalogTokens - 1 } } } },
      });
      expect(capped.result.lineage.error).toBeUndefined();
      expect(capped.text).toBe('');
      expect(capped.result.experienceCatalog?.tokenBudget).toBe(catalogTokens - 1);
      expect(capped.result.experienceCatalog?.selectedIds).toEqual([]);
    }
    for (const spareTokens of [-1, 0]) {
      const totalTokenBudget = memoryTokens + catalogTokens + spareTokens;
      const shared = await projectCatalog(request, {
        cfg: { runtime: { memory: { injectPilot: { enabled: true, totalTokenBudget } } } },
        input: { memoryProviderFactory: () => [provider] },
      });
      expect(shared.result.lineage.error).toBeUndefined();
      expect(shared.finalized.projection.systemPromptAddition).toBe(memoryText);
      expect(shared.result.experienceCatalog?.tokenBudget).toBe(catalogTokens + spareTokens);
      expect(shared.text).toBe(spareTokens < 0 ? '' : selectExperienceCatalogArm(request).formattedInjection);
      expect(memoryTokens + approxTokenCount(shared.text)).toBeLessThanOrEqual(totalTokenBudget);
    }
  });
});
