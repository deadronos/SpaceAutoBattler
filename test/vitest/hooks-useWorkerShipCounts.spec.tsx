import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { act, cleanup, renderHook } from '@testing-library/react';
import * as GameContext from '../../src/app/context';
import * as FeatureFlags from '../../src/game/simulationFeatureFlags';
import { useWorkerShipCounts } from '../../src/hooks/useWorkerShipCounts';
import type { ShipCounts } from '../../src/types/index';

vi.mock('../../src/app/context', () => ({
  useOptionalSimulationBridge: vi.fn(),
}));

vi.mock('../../src/game/simulationFeatureFlags', () => ({
  shouldRenderWorkerShipsOnly: vi.fn(),
}));

class FakeBridge {
  counts: ShipCounts = { blue: 0, red: 0, total: 0 };
  listeners = new Set<() => void>();

  subscribeShips = vi.fn((listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  });

  getShipCounts = vi.fn(() => this.counts);

  publish(next: ShipCounts): void {
    this.counts = next;
    for (const listener of Array.from(this.listeners)) listener();
  }
}

describe('useWorkerShipCounts', () => {
  beforeEach(() => {
    (GameContext.useOptionalSimulationBridge as any).mockReturnValue(null);
    (FeatureFlags.shouldRenderWorkerShipsOnly as any).mockReturnValue(true);
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('returns null without a worker bridge', () => {
    const { result } = renderHook(() => useWorkerShipCounts());

    expect(result.current).toBeNull();
  });

  it('returns null when the main-thread simulation is authoritative', () => {
    const bridge = new FakeBridge();
    bridge.counts = { blue: 2, red: 1, total: 3 };
    (GameContext.useOptionalSimulationBridge as any).mockReturnValue(bridge);
    (FeatureFlags.shouldRenderWorkerShipsOnly as any).mockReturnValue(false);

    const { result } = renderHook(() => useWorkerShipCounts());

    expect(result.current).toBeNull();
    expect(bridge.getShipCounts).not.toHaveBeenCalled();
  });

  it('tracks worker ship counts in worker-only mode', () => {
    const bridge = new FakeBridge();
    (GameContext.useOptionalSimulationBridge as any).mockReturnValue(bridge);

    const { result } = renderHook(() => useWorkerShipCounts());
    expect(result.current).toEqual({ blue: 0, red: 0, total: 0 });

    act(() => bridge.publish({ blue: 3, red: 2, total: 5 }));

    expect(result.current).toEqual({ blue: 3, red: 2, total: 5 });
  });

  it('unsubscribes from the bridge on unmount', () => {
    const bridge = new FakeBridge();
    (GameContext.useOptionalSimulationBridge as any).mockReturnValue(bridge);

    const { unmount } = renderHook(() => useWorkerShipCounts());
    expect(bridge.listeners.size).toBe(1);

    unmount();
    expect(bridge.listeners.size).toBe(0);
  });
});
