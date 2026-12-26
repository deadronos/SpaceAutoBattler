import { describe, expect, test } from 'vitest';
import {
  createWorkerShipGeometry,
  getWorkerShipVisualScale,
} from '../../../src/components/layers/WorkerShipsLayer.js';

describe('getWorkerShipVisualScale', () => {
  test('makes worker ship markers legible at the battlefield camera distance', () => {
    expect(getWorkerShipVisualScale(0.8)).toBeCloseTo(9.6);
    expect(getWorkerShipVisualScale(1.7)).toBeCloseTo(20.4);
  });

  test('enforces the impostor visibility floor for small or invalid scales', () => {
    expect(getWorkerShipVisualScale(0.2)).toBe(8);
    expect(getWorkerShipVisualScale(Number.NaN)).toBe(8);
  });
});

describe('createWorkerShipGeometry', () => {
  test('provides white vertex colors for instance team colors to multiply', () => {
    const geometry = createWorkerShipGeometry();

    expect(geometry.getAttribute('color')).toBeDefined();
    expect(Array.from(geometry.getAttribute('color').array).every((value) => value === 1)).toBe(
      true,
    );

    geometry.dispose();
  });
});
