import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { act, cleanup, renderHook } from '@testing-library/react';
import * as GameContext from '../../src/app/context';
import * as FeatureFlags from '../../src/game/simulationFeatureFlags';
import type { WorkerHudTelemetry } from '../../src/game/SimulationBridge';
import { useWorkerHudTelemetry } from '../../src/hooks/useWorkerHudTelemetry';

vi.mock('../../src/app/context', () => ({
  useOptionalSimulationBridge: vi.fn(),
}));

vi.mock('../../src/game/simulationFeatureFlags', () => ({
  shouldRenderWorkerShipsOnly: vi.fn(),
}));

const EMPTY_TELEMETRY: WorkerHudTelemetry = {
  totalShips: 0,
  blue: { ships: 0, hp: 0, maxHp: 0, shield: 0, maxShield: 0, hpRatio: 0, shieldRatio: 0 },
  red: { ships: 0, hp: 0, maxHp: 0, shield: 0, maxShield: 0, hpRatio: 0, shieldRatio: 0 },
};

class FakeBridge {
  telemetry: WorkerHudTelemetry = EMPTY_TELEMETRY;
  listeners = new Set<() => void>();

  subscribeHudTelemetry = vi.fn((listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  });

  getHudTelemetry = vi.fn(() => this.telemetry);

  publish(next: WorkerHudTelemetry): void {
    this.telemetry = next;
    for (const listener of Array.from(this.listeners)) listener();
  }
}

describe('useWorkerHudTelemetry', () => {
  beforeEach(() => {
    (GameContext.useOptionalSimulationBridge as any).mockReturnValue(null);
    (FeatureFlags.shouldRenderWorkerShipsOnly as any).mockReturnValue(true);
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('returns null without a worker bridge', () => {
    const { result } = renderHook(() => useWorkerHudTelemetry());
    expect(result.current).toBeNull();
  });

  it('returns null when the main-thread simulation is authoritative', () => {
    const bridge = new FakeBridge();
    (GameContext.useOptionalSimulationBridge as any).mockReturnValue(bridge);
    (FeatureFlags.shouldRenderWorkerShipsOnly as any).mockReturnValue(false);

    const { result } = renderHook(() => useWorkerHudTelemetry());
    expect(result.current).toBeNull();
    expect(bridge.getHudTelemetry).not.toHaveBeenCalled();
  });

  it('tracks worker HUD telemetry updates and unsubscribes on unmount', () => {
    const bridge = new FakeBridge();
    (GameContext.useOptionalSimulationBridge as any).mockReturnValue(bridge);

    const { result, unmount } = renderHook(() => useWorkerHudTelemetry());
    expect(result.current).toEqual(EMPTY_TELEMETRY);
    expect(bridge.listeners.size).toBe(1);

    const next: WorkerHudTelemetry = {
      totalShips: 2,
      blue: {
        ships: 1,
        hp: 80,
        maxHp: 100,
        shield: 40,
        maxShield: 50,
        hpRatio: 0.8,
        shieldRatio: 0.8,
      },
      red: { ships: 1, hp: 60, maxHp: 100, shield: 0, maxShield: 50, hpRatio: 0.6, shieldRatio: 0 },
    };
    act(() => bridge.publish(next));
    expect(result.current).toEqual(next);

    unmount();
    expect(bridge.listeners.size).toBe(0);
  });
});
