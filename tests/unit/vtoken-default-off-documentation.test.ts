// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();
const read = (relativePath: string) => readFileSync(join(root, relativePath), 'utf8');

describe('VToken retirement surface', () => {
  it('keeps the retirement decision and compatibility boundaries aligned', () => {
    const decision = read('docs/dev/vtoken-retirement-decision.md');
    const rule = read('harness/specs/rules/vtoken-foundation-boundary.md');
    const bridgeTypes = read('shared/vtoken/types.ts');
    const bridge = read('electron/services/vtoken-bridge.ts');

    expect(decision).toContain('4.35%');
    expect(decision).toContain('10%');
    expect(rule.toLowerCase()).toContain('retired');
    expect(bridgeTypes).toContain('Legacy host API types');
    expect(bridge).toContain('export const VTOKEN_BRIDGE_RETIRED = true');
    expect(bridge).toContain('VToken is retired (TF-0496)');
    expect(bridge).not.toContain('spawn(');
  });

  it('removes the Python sidecar from source commands and packaged resources', () => {
    const packageJson = JSON.parse(read('package.json')) as {
      scripts?: Record<string, string>;
    };
    const packageDocs = read('packages/README.md');
    const workspaceConfig = read('pnpm-workspace.yaml');

    expect(existsSync(join(root, 'packages/vtoken/src/vtoken/__init__.py'))).toBe(false);
    expect(packageJson.scripts).not.toHaveProperty('vtoken:test');
    expect(packageJson.scripts).not.toHaveProperty('vtoken:bench');
    expect(packageJson.scripts).not.toHaveProperty('vtoken:worker');
    expect(read('electron-builder.yml')).not.toContain('packages/vtoken');
    expect(packageDocs).not.toContain('`vtoken` |');
    expect(packageDocs).toContain('former Python sidecar was retired');
    expect(workspaceConfig).toContain("VToken's former Python/uv sidecar was retired");
    expect(workspaceConfig).not.toContain('packages/vtoken/README.md');
  });

  it('preserves historical default-on corrections with the retirement record', () => {
    const historical = read('docs/dev/dcs-visible-production/tasks/TASK-P1-04.md');

    expect(historical).toContain('VERSE_VTOKEN_ASSEMBLY_ENABLED` default 1');
    expect(historical).toContain('default on unless killed');
    expect(historical).toContain('FP-P4-06 correction');
    expect(historical).toContain('docs/dev/default-config-matrix.md');
    expect(historical).toContain('tasks/FP-P0-01.md');
  });
});
