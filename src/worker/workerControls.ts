import type { MatchModeId, TeamFleetSpec } from './protocol.js';
import type { WorkerState } from './workerState.js';
import type { Team } from '../types/index.js';
import { launchCustomFleetBattle, resetGame, spawnRandomShip } from '../game/state.js';
import { initMatchMode } from '../game/systems/matchModes.js';
import { updateGame } from '../game/systems.js';

const MIN_WORKER_TIME_SCALE = 0.25;
const MAX_WORKER_TIME_SCALE = 4;
const MAX_WORKER_SUBSTEPS = 8;
const MAX_WALL_ELAPSED_SECONDS = 0.25;

/** Clamps and validates a worker timeScale to match HUD speed controls. */
export function sanitizeWorkerTimeScale(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 1;
  return Math.max(MIN_WORKER_TIME_SCALE, Math.min(MAX_WORKER_TIME_SCALE, value));
}

/**
 * Advances the worker simulation using fixed-step accumulation scaled by
 * `ws.timeScale`. Returns the number of fixed simulation steps executed.
 */
export function advanceWorkerSimulation(ws: WorkerState, nowMs: number): number {
  const game = ws.state;
  if (!game || ws.paused) {
    ws.lastStepTimestamp = null;
    return 0;
  }

  const dt = game.simulation.step;
  if (ws.lastStepTimestamp === null) {
    ws.lastStepTimestamp = nowMs;
    ws.accumulator += dt * ws.timeScale;
  } else {
    const rawElapsed = (nowMs - ws.lastStepTimestamp) / 1000;
    ws.lastStepTimestamp = nowMs;
    const elapsed = Math.min(MAX_WALL_ELAPSED_SECONDS, Math.max(0, rawElapsed));
    ws.accumulator += elapsed * ws.timeScale;
  }

  let steps = 0;
  while (ws.accumulator >= dt && steps < MAX_WORKER_SUBSTEPS) {
    updateGame(game, dt);
    ws.accumulator -= dt;
    steps += 1;
  }

  // Prevent unbounded accumulator backlog after stalls or high timeScale spikes.
  if (ws.accumulator >= dt * MAX_WORKER_SUBSTEPS) {
    ws.accumulator = 0;
  }

  return steps;
}

/** Applies a reset command to the worker state and resets combat-event cursors. */
export function applyWorkerReset(ws: WorkerState, matchMode?: MatchModeId): boolean {
  const game = ws.state;
  if (!game) return false;
  if (matchMode) {
    ws.matchMode = matchMode;
  }
  resetGame(game);
  if (ws.matchMode !== 'annihilation') {
    initMatchMode(game, ws.matchMode);
  }
  ws.lastEmittedExplosionId = 0;
  ws.lastRippleTimeByShipId.clear();
  ws.accumulator = 0;
  ws.lastStepTimestamp = null;
  ws.forceRosterRefresh = true;
  return true;
}

/** Applies a match-mode change to the worker state. */
export function applyWorkerMatchMode(ws: WorkerState, matchMode: MatchModeId): boolean {
  ws.matchMode = matchMode;
  const game = ws.state;
  if (!game) return false;
  initMatchMode(game, matchMode);
  return true;
}

/** Clears the worker simulation and launches a custom fleet battle. */
export function applyWorkerCustomFleet(
  ws: WorkerState,
  blue: TeamFleetSpec,
  red: TeamFleetSpec,
  matchMode: MatchModeId,
): boolean {
  const game = ws.state;
  if (!game) return false;
  ws.matchMode = matchMode;
  launchCustomFleetBattle(game, blue, red, matchMode);
  ws.lastEmittedExplosionId = 0;
  ws.lastRippleTimeByShipId.clear();
  ws.accumulator = 0;
  ws.lastStepTimestamp = null;
  ws.forceRosterRefresh = true;
  return true;
}

/** Spawns a random reinforcement ship in the worker simulation. */
export function applyWorkerSpawnShip(ws: WorkerState, team: Team): boolean {
  const game = ws.state;
  if (!game) return false;
  spawnRandomShip(game, team);
  return true;
}
