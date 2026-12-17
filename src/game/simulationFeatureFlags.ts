import { readBooleanParam } from '../utils/queryParams.js';

/**
 * Returns true when main-thread simulation is forced via `?sim_main_thread`
 * or when Web Workers are unavailable (`typeof Worker === 'undefined'`).
 */
export function shouldForceMainThreadSimulation(): boolean {
  return typeof Worker === 'undefined' || readBooleanParam('sim_main_thread');
}

/**
 * Worker simulation is enabled by default when Web Workers are available,
 * unless `?sim_main_thread` is set. Explicit `?sim_worker`,
 * `?sim_worker_render`, and `?sim_worker_render_only` flags remain supported.
 */
export function shouldEnableWorkerSimulation(): boolean {
  if (shouldForceMainThreadSimulation()) return false;
  return true;
}

/**
 * Worker-driven ship rendering is enabled by default in render-only mode,
 * or via `?sim_worker_render` / `?sim_worker_render_only`.
 * Disabled when `?sim_worker` (without render flags) runs in shadow-only mode
 * or when main-thread fallback is active.
 */
export function shouldRenderWorkerShips(): boolean {
  if (shouldForceMainThreadSimulation()) return false;
  if (readBooleanParam('sim_worker_render') || readBooleanParam('sim_worker_render_only')) {
    return true;
  }
  if (readBooleanParam('sim_worker')) return false;
  return true;
}

/**
 * Render worker ships only (no local simulation).
 * Enabled by default when Web Workers are available and `?sim_main_thread` is
 * not set, or explicitly via `?sim_worker_render_only`.
 * Disabled when `?sim_worker` or `?sim_worker_render` is set without
 * `?sim_worker_render_only`, or when main-thread fallback is active.
 */
export function shouldRenderWorkerShipsOnly(): boolean {
  if (shouldForceMainThreadSimulation()) return false;
  if (readBooleanParam('sim_worker_render_only')) return true;
  if (readBooleanParam('sim_worker') || readBooleanParam('sim_worker_render')) return false;
  return true;
}

/** Worker debug logging via `?sim_worker_debug`. */
export function shouldDebugWorkerSimulation(): boolean {
  return readBooleanParam('sim_worker_debug');
}
