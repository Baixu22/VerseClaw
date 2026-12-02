import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const knowledgeUiRoot = join(process.cwd(), 'src', 'pages', 'Knowledge');

/** Every TypeScript source of the Knowledge page, so the boundary holds however the page is split into files. */
function readKnowledgeUiSources(dir = knowledgeUiRoot): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return readKnowledgeUiSources(path);
    return /\.tsx?$/.test(entry.name) ? [readFileSync(path, 'utf8')] : [];
  });
}

describe('KS-08 governance lifecycle UI boundary', () => {
  it('routes all lifecycle operations through applyReviewedChange instead of direct hostApi.knowledge.<operation> calls', () => {
    const source = readKnowledgeUiSources().join('\n');
    for (const operation of ['update', 'merge', 'archive', 'revoke', 'delete', 'restore']) {
      expect(source).not.toContain(`hostApi.knowledge.${operation}(`);
    }
    expect(source).toContain('hostApi.knowledge.applyReviewedChange');
    expect(source).toContain('hostApi.knowledge.listGovernanceReceipts');
  });

  it('exposes a lifecycle proposal UI with all six supported operations and receipt history', () => {
    const source = readKnowledgeUiSources().join('\n');
    expect(source).toContain("data-testid=\"knowledge-lifecycle-operation\"");
    expect(source).toContain("t(`lifecycle.operation.${operation}`)");
    for (const operation of ['update', 'merge', 'archive', 'revoke', 'delete', 'restore']) {
      expect(source).toContain(`'${operation}'`);
    }
    expect(source).toContain('data-testid="knowledge-lifecycle-receipt-json"');
    expect(source).toContain('data-testid="knowledge-receipt-history"');
  });
});
