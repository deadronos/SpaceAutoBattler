import { useCallback, useSyncExternalStore } from 'react';
import { useOptionalSimulationBridge } from '../app/context.js';
import type { WorkerHudTelemetry } from '../game/SimulationBridge.js';
import { shouldRenderWorkerShipsOnly } from '../game/simulationFeatureFlags.js';

const getNullTelemetry = (): WorkerHudTelemetry | null => null;
const subscribeNothing = (): (() => void) => () => {};

/**
 * Subscribes to the worker's per-team hull and shield telemetry.
 *
 * Returns `null` when there is no worker bridge or when the main-thread
 * simulation is still authoritative (`?sim_worker`, `?sim_worker_render`,
 * `?sim_main_thread`), so callers can fall back to ECS queries.
 */
export function useWorkerHudTelemetry(): WorkerHudTelemetry | null {
  const bridge = useOptionalSimulationBridge();
  const enabled = bridge !== null && shouldRenderWorkerShipsOnly();

  const subscribe = useCallback(
    (onStoreChange: () => void) =>
      enabled && bridge ? bridge.subscribeHudTelemetry(onStoreChange) : subscribeNothing(),
    [bridge, enabled],
  );

  const getSnapshot = useCallback(
    () => (enabled && bridge ? bridge.getHudTelemetry() : null),
    [bridge, enabled],
  );

  return useSyncExternalStore(subscribe, getSnapshot, getNullTelemetry);
}
