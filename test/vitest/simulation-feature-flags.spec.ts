import { afterEach, describe, expect, it } from 'vite-plus/test';
import {
  shouldEnableWorkerSimulation,
  shouldRenderWorkerShipsOnly,
} from '../../src/game/simulationFeatureFlags.js';

let originalLocation: Location | undefined;

function setSearch(search: string): void {
  originalLocation ??= window.location;
  Object.defineProperty(window, 'location', {
    value: { search },
    writable: true,
    configurable: true,
  });
}

afterEach(() => {
  if (originalLocation) {
    Object.defineProperty(window, 'location', {
      value: originalLocation,
      writable: true,
      configurable: true,
    });
  }
});

describe('worker simulation feature flags', () => {
  it('enables the worker for every worker mode, including render-only', () => {
    for (const search of ['?sim_worker=1', '?sim_worker_render=1', '?sim_worker_render_only=1']) {
      setSearch(search);
      expect(shouldEnableWorkerSimulation()).toBe(true);
    }
  });

  it('keeps render-only gating separate from worker enablement', () => {
    setSearch('?sim_worker=1');
    expect(shouldRenderWorkerShipsOnly()).toBe(false);

    setSearch('?sim_worker_render_only=1');
    expect(shouldRenderWorkerShipsOnly()).toBe(true);
  });

  it('stays disabled without worker flags', () => {
    setSearch('');

    expect(shouldEnableWorkerSimulation()).toBe(false);
  });
});
