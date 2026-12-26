import { describe, expect, test } from 'vitest';
import {
  buildWorkerShipRoster,
  getWorkerModelScale,
  getWorkerTeamColor,
} from '../../../src/components/layers/WorkerShipsLayer.js';

describe('getWorkerTeamColor', () => {
  test('provides distinct renderer colors for both teams', () => {
    expect(getWorkerTeamColor('blue')).not.toBe(getWorkerTeamColor('red'));
  });
});

describe('getWorkerModelScale', () => {
  test('matches the nested root and visual scale used by the regular GLTF renderer', () => {
    expect(getWorkerModelScale(0.8)).toBeCloseTo(0.64);
    expect(getWorkerModelScale(1.7)).toBeCloseTo(2.89);
  });

  test('falls back to unit scale for invalid worker values', () => {
    expect(getWorkerModelScale(Number.NaN)).toBe(1);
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
