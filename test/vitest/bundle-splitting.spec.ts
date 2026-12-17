import { describe, expect, it } from 'vite-plus/test';
import viteConfig from '../../vite.config.js';

describe('vite.config.ts bundle codeSplitting', () => {
  it('configures rolldownOptions.output.codeSplitting groups with expected priorities', () => {
    const rolldownOptions = (viteConfig.build as { rolldownOptions?: any } | undefined)
      ?.rolldownOptions;
    const codeSplitting = rolldownOptions?.output?.codeSplitting;

    expect(codeSplitting).toBeDefined();
    expect(Array.isArray(codeSplitting.groups)).toBe(true);

    const byName = new Map<string, { name: string; priority?: number }>(
      codeSplitting.groups.map((group: { name: string; priority?: number }) => [group.name, group]),
    );

    for (const expected of [
      'rapier',
      'react',
      'three',
      'r3f',
      'postprocessing',
      'debug-tools',
      'vendors',
    ]) {
      expect(byName.has(expected)).toBe(true);
    }

    expect(byName.get('three')!.priority).toBeGreaterThan(byName.get('postprocessing')!.priority!);
    expect(byName.get('three')!.priority).toBeGreaterThan(byName.get('r3f')!.priority!);
    expect(byName.get('react')!.priority).toBeGreaterThan(byName.get('vendors')!.priority!);
    expect(byName.get('debug-tools')!.priority).toBeGreaterThan(byName.get('vendors')!.priority!);
  });
});
