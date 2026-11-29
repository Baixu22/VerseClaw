import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { jsonBytes } from './lib/project-rag-corpus.mjs';
import { preparePairedAnswersFromRepository, verifyPairedAnswerResults } from './lib/project-rag-paired-answers.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const read = path => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
const [command, ...args] = process.argv.slice(2);
if (command === 'prepare') {
  const [configPath, output] = args;
  assert(configPath && output && args.length === 2, 'Usage: knowledge-rag-paired-answers.mjs prepare <config.json> <new-directory>');
  const { plan, pin } = preparePairedAnswersFromRepository(repo, read(configPath), output);
  console.log(JSON.stringify({ candidate: plan.candidate, contextCandidate: plan.contextCandidate, plan: pin, slots: plan.slots.length,
    state: plan.state, providerRequests: 0 }));
} else if (command === 'check') {
  const [directory, planDigest, candidate, manifestPath, manifestDigest, output] = args;
  assert(directory && planDigest && candidate && manifestPath && manifestDigest && output && args.length === 6,
    'Usage: knowledge-rag-paired-answers.mjs check <directory> <plan-digest> <candidate> <manifest-relative-path> <manifest-digest> <new-report.json>');
  const report = verifyPairedAnswerResults(resolve(directory), { path: manifestPath, digest: manifestDigest },
    { path: 'plan.json', digest: planDigest }, candidate);
  writeFileSync(output, jsonBytes(report), { flag: 'wx' });
  console.log(JSON.stringify({ status: report.status, slots: report.rows.length, providerEvidence: report.providerEvidence }));
  if (report.status !== 'complete') process.exitCode = 1;
} else if (command === 'dispatch') {
  const [directory, planDigest, candidate, dispatchPath, dispatchDigest] = args;
  assert(directory && planDigest && candidate && dispatchPath && dispatchDigest && args.length === 5,
    'Usage: dispatch <directory> <plan-digest> <candidate> <approved-plan.json> <approved-plan-digest>');
  const { dispatchPairedAnswers } = await import('./lib/project-rag-paired-dispatch.ts');
  const result = await dispatchPairedAnswers({ repository: repo, directory: resolve(directory), planDigest,
    candidate, dispatchPath: resolve(dispatchPath), dispatchDigest });
  console.log(JSON.stringify(result));
  if (result.stopReason !== 'complete') process.exitCode = 1;
} else if (command === 'check-live') {
  const [directory, planDigest, candidate, manifestDigest, dispatchDigest, output] = args;
  assert(directory && planDigest && candidate && manifestDigest && dispatchDigest && output && args.length === 6,
    'Usage: check-live <directory> <plan-digest> <candidate> <manifest-digest> <approved-plan-digest> <new-report.json>');
  const { verifyLivePairedAnswerResults } = await import('./lib/project-rag-paired-dispatch.ts');
  const report = verifyLivePairedAnswerResults(resolve(directory), { path: 'dispatch/results.json', digest: manifestDigest },
    { path: 'plan.json', digest: planDigest }, candidate, dispatchDigest);
  writeFileSync(output, jsonBytes(report), { flag: 'wx' });
  console.log(JSON.stringify({ status: report.status, slots: report.rows.length, runId: report.runId }));
  if (report.status !== 'complete') process.exitCode = 1;
} else {
  throw new Error('Choose prepare, check, dispatch, or check-live');
}
