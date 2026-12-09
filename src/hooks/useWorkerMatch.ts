import { useCallback, useSyncExternalStore } from 'react';
import { useOptionalSimulationBridge } from '../app/context.js';
import { shouldRenderWorkerShipsOnly } from '../game/simulationFeatureFlags.js';
import type { MatchState } from '../types/index.js';

const getNullMatch = (): MatchState | null => null;
const subscribeNothing = (): (() => void) => () => {};

/**
 * Subscribes to the worker's match lifecycle state.
 *
 * Returns `null` when there is no worker bridge or when the main-thread
 * simulation is still authoritative (`?sim_worker`, `?sim_worker_render`), so
 * callers can fall back to `GameState.match`. In worker-only mode the
 * render-only `GameState` never receives simulation updates, so this is the
 * only live source for the HUD result line.
 */
export function useWorkerMatch(): MatchState | null {
  const bridge = useOptionalSimulationBridge();
  const enabled = bridge !== null && shouldRenderWorkerShipsOnly();

  const subscribe = useCallback(
    (onStoreChange: () => void) =>
      enabled && bridge ? bridge.subscribeMatch(onStoreChange) : subscribeNothing(),
    [bridge, enabled],
  );

  const getSnapshot = useCallback(
    () => (enabled && bridge ? bridge.getLatestMatch() : null),
    [bridge, enabled],
  );

  return useSyncExternalStore(subscribe, getSnapshot, getNullMatch);
}
