import { describe, expect, test } from 'vitest';
import {
  buildWorkerShipRoster,
  computeWorkerInterpolationAlpha,
  getWorkerModelScale,
  getWorkerTeamColor,
} from '../../../src/components/layers/WorkerShipsLayer.js';

describe('getWorkerTeamColor', () => {
  test('provides distinct renderer colors for both teams', () => {
    expect(getWorkerTeamColor('blue')).not.toBe(getWorkerTeamColor('red'));
  });
});

describe('getWorkerModelScale', () => {
  test('matches the linear root scale used by the regular GLTF renderer', () => {
    expect(getWorkerModelScale(0.8)).toBeCloseTo(0.8);
    expect(getWorkerModelScale(1.7)).toBeCloseTo(1.7);
  });

  test('falls back to unit scale for invalid worker values', () => {
    expect(getWorkerModelScale(Number.NaN)).toBe(1);
    expect(getWorkerModelScale(0)).toBe(1);
    expect(getWorkerModelScale(-2)).toBe(1);
  });
});

describe('buildWorkerShipRoster', () => {
  test('preserves hull and team metadata for each worker ship model', () => {
    const slots = new Map([
      [11, 4],
      [7, 1],
    ]);
    const meta = new Map([
      [11, { team: 'red' as const, hull: 'carrier' as const }],
      [7, { team: 'blue' as const, hull: 'fighter' as const }],
    ]);

    expect(buildWorkerShipRoster(slots, meta, 10)).toEqual([
      { id: 7, slot: 1, team: 'blue', hull: 'fighter' },
      { id: 11, slot: 4, team: 'red', hull: 'carrier' },
    ]);
  });

  test('skips incomplete entries and respects renderer capacity', () => {
    const slots = new Map([
      [3, 0],
      [9, 1],
      [12, 2],
    ]);
    const meta = new Map([
      [3, { team: 'blue' as const, hull: 'fighter' as const }],
      [12, { team: 'red' as const, hull: 'destroyer' as const }],
    ]);

    expect(buildWorkerShipRoster(slots, meta, 1)).toEqual([
      { id: 3, slot: 0, team: 'blue', hull: 'fighter' },
    ]);
  });
});

describe('computeWorkerInterpolationAlpha', () => {
  test('returns bounded exponential smoothing alpha in [0, 1]', () => {
    const a60 = computeWorkerInterpolationAlpha(1 / 60);
    const a30 = computeWorkerInterpolationAlpha(1 / 30);
    expect(a60).toBeGreaterThan(0);
    expect(a60).toBeLessThan(1);
    expect(a30).toBeGreaterThan(a60);
    expect(a30).toBeLessThan(1);
  });

  test('handles zero, negative, and non-finite deltas safely', () => {
    expect(computeWorkerInterpolationAlpha(0)).toBe(0);
    expect(computeWorkerInterpolationAlpha(-0.016)).toBe(0);
    expect(computeWorkerInterpolationAlpha(Number.NaN)).toBe(0);
    expect(computeWorkerInterpolationAlpha(1 / 60, 0)).toBe(1);
  });
});
