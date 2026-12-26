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
 * Worker-driven ship rendering is opt-in via `?sim_worker_render` or
 * `?sim_worker_render_only`. The default keeps the full main-thread renderer
 * and its GLTF models, shields, turrets, projectiles, and visual effects.
 */
export function shouldRenderWorkerShips(): boolean {
  if (shouldForceMainThreadSimulation()) return false;
  if (readBooleanParam('sim_worker_render') || readBooleanParam('sim_worker_render_only')) {
    return true;
  }
  return false;
}

/**
 * Render worker ships only (no local simulation), explicitly via
 * `?sim_worker_render_only`. Every other worker mode remains a hybrid/shadow
 * simulation and keeps the canonical main-thread renderer.
 */
export function shouldRenderWorkerShipsOnly(): boolean {
  if (shouldForceMainThreadSimulation()) return false;
  if (readBooleanParam('sim_worker_render_only')) return true;
  return false;
}

/** Worker debug logging via `?sim_worker_debug`. */
export function shouldDebugWorkerSimulation(): boolean {
  return readBooleanParam('sim_worker_debug');
}
