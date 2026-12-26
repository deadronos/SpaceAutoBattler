import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { act, cleanup, renderHook } from '@testing-library/react';
import * as GameContext from '../../src/app/context';
import * as FeatureFlags from '../../src/game/simulationFeatureFlags';
import { useWorkerMatch } from '../../src/hooks/useWorkerMatch';
import type { MatchState } from '../../src/types/index';

vi.mock('../../src/app/context', () => ({
  useOptionalSimulationBridge: vi.fn(),
}));

vi.mock('../../src/game/simulationFeatureFlags', () => ({
  shouldRenderWorkerShipsOnly: vi.fn(),
}));

class FakeBridge {
  match: MatchState | null = null;
  listeners = new Set<() => void>();

  subscribeMatch = vi.fn((listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  });

  getLatestMatch = vi.fn(() => this.match);

  publish(next: MatchState): void {
    this.match = next;
    for (const listener of Array.from(this.listeners)) listener();
  }
}

const ACTIVE_MATCH: MatchState = {
  phase: 'active',
  winner: null,
  endedAtTick: null,
  hasCombatants: true,
};

describe('useWorkerMatch', () => {
  beforeEach(() => {
    (GameContext.useOptionalSimulationBridge as any).mockReturnValue(null);
    (FeatureFlags.shouldRenderWorkerShipsOnly as any).mockReturnValue(true);
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('returns null without a worker bridge', () => {
    const { result } = renderHook(() => useWorkerMatch());

    expect(result.current).toBeNull();
  });

  it('returns null when the main-thread simulation is authoritative', () => {
    const bridge = new FakeBridge();
    bridge.match = ACTIVE_MATCH;
    (GameContext.useOptionalSimulationBridge as any).mockReturnValue(bridge);
    (FeatureFlags.shouldRenderWorkerShipsOnly as any).mockReturnValue(false);

    const { result } = renderHook(() => useWorkerMatch());

    expect(result.current).toBeNull();
    expect(bridge.getLatestMatch).not.toHaveBeenCalled();
  });

  it('tracks worker match updates in worker-only mode', () => {
    const bridge = new FakeBridge();
    (GameContext.useOptionalSimulationBridge as any).mockReturnValue(bridge);

    const { result } = renderHook(() => useWorkerMatch());
    expect(result.current).toBeNull();

    const ended: MatchState = {
      phase: 'ended',
      winner: 'blue',
      endedAtTick: 12,
      hasCombatants: true,
    };
    act(() => bridge.publish(ended));

    expect(result.current).toEqual(ended);
  });

  it('unsubscribes from the bridge on unmount', () => {
    const bridge = new FakeBridge();
    (GameContext.useOptionalSimulationBridge as any).mockReturnValue(bridge);

    const { unmount } = renderHook(() => useWorkerMatch());
    expect(bridge.listeners.size).toBe(1);

    unmount();
    expect(bridge.listeners.size).toBe(0);
  });
});
