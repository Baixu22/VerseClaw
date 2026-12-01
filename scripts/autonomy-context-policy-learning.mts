import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { KnowledgeStore } from '../openclaw_runtime/src/knowledge/sekb/knowledge-store.js';
import { DistillationTool } from '../openclaw_runtime/src/knowledge/sekb/distillation-tool.js';
import { closeOpenClawStateDatabase } from '../openclaw_runtime/src/state/openclaw-state-db.js';
import { recordLearningAttempt, reopenLearningAttempt, pairLearningAttempts, type LearningAttempt } from '../openclaw_runtime/src/knowledge/sekb/policy-learning.js';
import { generateConditionalExperience, freezeExperienceTransfer, confirmConditionalExperience, screenConditionalExperience, registerConditionalExperienceCohort } from './lib/rsi-candidate-evolution.mjs';
import type { WorkspaceId } from '../shared/types/identity-scope.js';

const { values } = parseArgs({ options: { mode: { type: 'string' }, input: { type: 'string' }, db: { type: 'string' },
  workspace: { type: 'string' }, 'workspace-id': { type: 'string' }, session: { type: 'string' }, output: { type: 'string' } } });
if (!values.db || !values.input || !values.output || !values.workspace || !values['workspace-id'] || !values.session ||
  !['capture', 'candidate', 'register-cohort', 'screen', 'confirm', 'freeze-transfer', 'pairs'].includes(values.mode ?? ''))
  throw Error('Specify --mode capture|candidate|register-cohort|screen|confirm|freeze-transfer|pairs --input --output --db --workspace --workspace-id --session.');
const input = JSON.parse(readFileSync(resolve(values.input), 'utf8'));
const store = new KnowledgeStore({ database: { path: resolve(values.db) } });
const deps = { workspaceRoot: resolve(values.workspace), requester: { workspaceId: values['workspace-id'] as WorkspaceId,
  sessionId: values.session, actor: 'host' as const, depth: 0 as const } };
try {
  const result = values.mode === 'capture' ? await recordLearningAttempt(store, input, deps)
    : values.mode === 'candidate' ? await generateConditionalExperience(store, input, attempt => reopenLearningAttempt(attempt, deps))
    : values.mode === 'register-cohort' ? registerConditionalExperienceCohort(store, input)
    : values.mode === 'screen' ? await screenConditionalExperience(store, input, deps)
    : values.mode === 'confirm' ? await confirmConditionalExperience(store, new DistillationTool({ store }), input.candidate,
      { sessionId: values.session, actor: input.actor }, source => reopenLearningAttempt(
        store.get_trajectory(source.trajectoryId).metadata.learningAttempt as LearningAttempt, deps), deps)
    : values.mode === 'freeze-transfer' ? await freezeExperienceTransfer(store, input, deps)
    : pairLearningAttempts(await Promise.all((input as LearningAttempt[]).map(attempt => reopenLearningAttempt(attempt, deps))));
  mkdirSync(dirname(resolve(values.output)), { recursive: true });
  writeFileSync(resolve(values.output), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ mode: values.mode, output: resolve(values.output) }));
} finally { closeOpenClawStateDatabase(); }
