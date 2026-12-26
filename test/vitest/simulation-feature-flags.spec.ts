// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  shouldEnableWorkerSimulation,
  shouldForceMainThreadSimulation,
  shouldRenderWorkerShips,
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
  vi.unstubAllGlobals();
  if (originalLocation) {
    Object.defineProperty(window, 'location', {
      value: originalLocation,
      writable: true,
      configurable: true,
    });
  }
});

describe('worker simulation feature flags', () => {
  it('keeps main-thread simulation as the opt-out-free default without booting a shadow worker', () => {
    vi.stubGlobal('Worker', class FakeWorker {});
    setSearch('');

    expect(shouldForceMainThreadSimulation()).toBe(false);
    expect(shouldEnableWorkerSimulation()).toBe(false);
    expect(shouldRenderWorkerShips()).toBe(false);
    expect(shouldRenderWorkerShipsOnly()).toBe(false);
  });

  it('enables the worker for every worker mode, including render-only', () => {
    vi.stubGlobal('Worker', class FakeWorker {});
    for (const search of ['?sim_worker=1', '?sim_worker_render=1', '?sim_worker_render_only=1']) {
      setSearch(search);
      expect(shouldEnableWorkerSimulation()).toBe(true);
    }
  });

  it('keeps explicit shadow/hybrid modes separate from render-only', () => {
    vi.stubGlobal('Worker', class FakeWorker {});

    setSearch('?sim_worker=1');
    expect(shouldRenderWorkerShips()).toBe(false);
    expect(shouldRenderWorkerShipsOnly()).toBe(false);

    setSearch('?sim_worker_render=1');
    expect(shouldRenderWorkerShips()).toBe(true);
    expect(shouldRenderWorkerShipsOnly()).toBe(false);

    setSearch('?sim_worker_render_only=1');
    expect(shouldRenderWorkerShips()).toBe(true);
    expect(shouldRenderWorkerShipsOnly()).toBe(true);
  });

  it('falls back to main-thread simulation when ?sim_main_thread is set', () => {
    vi.stubGlobal('Worker', class FakeWorker {});

    for (const search of [
      '?sim_main_thread=1',
      '?sim_main_thread=true',
      '?sim_main_thread=1&sim_worker_render_only=1',
    ]) {
      setSearch(search);
      expect(shouldForceMainThreadSimulation()).toBe(true);
      expect(shouldEnableWorkerSimulation()).toBe(false);
      expect(shouldRenderWorkerShips()).toBe(false);
      expect(shouldRenderWorkerShipsOnly()).toBe(false);
    }
  });

  it('auto-falls back to main-thread simulation when Worker is undefined', () => {
    vi.stubGlobal('Worker', undefined);
    setSearch('');

    expect(shouldForceMainThreadSimulation()).toBe(true);
    expect(shouldEnableWorkerSimulation()).toBe(false);
    expect(shouldRenderWorkerShips()).toBe(false);
    expect(shouldRenderWorkerShipsOnly()).toBe(false);
  });
});
