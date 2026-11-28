// @vitest-environment node
import { createRequire } from 'node:module';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { publicPluginOwnedSdkEntrypoints, publicPluginSdkSubpaths } from '../../openclaw_runtime/src/plugin-sdk/entrypoints';
import buildEntries from '../../openclaw_runtime/scripts/lib/plugin-sdk-entrypoints.json';

const runtimeRoot = resolve(__dirname, '../../openclaw_runtime');
const runtimeRequire = createRequire(resolve(runtimeRoot, 'package.json'));

describe('plugin-owned SDK integration', () => {
  it('resolves every declared public facade through the package and build entrypoints', () => {
    for (const subpath of publicPluginOwnedSdkEntrypoints) {
      expect(publicPluginSdkSubpaths, subpath).toContain(subpath);
      expect(buildEntries, subpath).toContain(subpath);
      expect(existsSync(resolve(runtimeRoot, 'src/plugin-sdk', `${subpath}.ts`)), subpath).toBe(true);
      expect(existsSync(runtimeRequire.resolve(`openclaw/plugin-sdk/${subpath}`)), subpath).toBe(true);
    }
  });
});
