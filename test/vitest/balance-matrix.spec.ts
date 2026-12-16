import { describe, expect, it } from 'vite-plus/test';
import {
  formatMarkdownReport,
  runBalanceMatrix,
  SCENARIO_IDS,
} from '../../scripts/balance/scenarios.js';

describe('balance matrix harness (#797)', () => {
  it('runs all 6 scenarios deterministically for identical seeds', async () => {
    const first = await runBalanceMatrix({ seeds: 2, baseSeed: 1337 });
    const second = await runBalanceMatrix({ seeds: 2, baseSeed: 1337 });

    expect(first.scenarios.map((s) => s.id)).toEqual([...SCENARIO_IDS]);
    expect(first.scenarios).toHaveLength(6);
    expect(first).toEqual(second);

    const markdown = formatMarkdownReport(first);
    for (const id of SCENARIO_IDS) {
      expect(markdown).toContain(id);
    }
  }, 60000);

  it('filters to a single scenario when requested', async () => {
    const report = await runBalanceMatrix({
      seeds: 1,
      baseSeed: 1337,
      scenario: 'brawler-oscillation',
    });

    expect(report.scenarios).toHaveLength(1);
    expect(report.scenarios[0]?.id).toBe('brawler-oscillation');
    expect(report.scenarios[0]?.replicates).toBe(1);
  }, 30000);
});
