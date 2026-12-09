import { useCallback, useSyncExternalStore } from 'react';
import { useOptionalSimulationBridge } from '../app/context.js';
import { shouldRenderWorkerShipsOnly } from '../game/simulationFeatureFlags.js';
import type { ShipCounts } from '../types/index.js';

const getNullCounts = (): ShipCounts | null => null;
const subscribeNothing = (): (() => void) => () => {};

/**
 * Subscribes to the worker's per-team ship counts.
 *
 * Returns `null` when there is no worker bridge or when the main-thread
 * simulation is still authoritative (`?sim_worker`, `?sim_worker_render`), so
 * callers keep using the ECS archetypes. In worker-only mode the render-only
 * `GameState` owns no ships, so this is the only live source for HUD fleet
 * strength.
 */
export function useWorkerShipCounts(): ShipCounts | null {
  const bridge = useOptionalSimulationBridge();
  const enabled = bridge !== null && shouldRenderWorkerShipsOnly();

  const subscribe = useCallback(
    (onStoreChange: () => void) =>
      enabled && bridge ? bridge.subscribeShips(onStoreChange) : subscribeNothing(),
    [bridge, enabled],
  );

  const getSnapshot = useCallback(
    () => (enabled && bridge ? bridge.getShipCounts() : null),
    [bridge, enabled],
  );

  return useSyncExternalStore(subscribe, getSnapshot, getNullCounts);
}
