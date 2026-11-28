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
} else {
  throw new Error('Choose prepare or check; neither command dispatches model requests');
}
