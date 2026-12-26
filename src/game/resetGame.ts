import type { GameState } from '../types/index.js';
import { resetMetrics } from './metrics.js';
import { enqueuePostPhysicsMutation } from './simulationQueue.js';
import { destroyEntity } from './entityLifecycle.js';
import { spawnInitialFleets } from './spawnFleets.js';
import { DEFAULT_GAME_SEED } from './createGameState.js';
import { resetExplosionOverflowWarning } from './explosions.js';
import { clearImpactVfxEvents } from './impactEvents.js';
import { clearDatalinkState } from './systems/sensorDepth.js';
import { clearMatchStats } from './matchStats.js';
import { clearMatchModeState } from './systems/matchModes.js';
import { resetDoctrineState } from './aiDoctrine.js';

/**
 * Clears all simulation entities, AI/blackboard state, lookup maps, and ID counters
 * without spawning any new fleets. Callers that spawn fleets afterward (such as
 * `resetGame` or `launchCustomFleetBattle`) preserve entity lookups, turret
 * ownership maps, and monotonic entity IDs.
 *
 * @param {GameState} state - The game state to clear.
 */
export function clearSimulationState(state: GameState): void {
  for (const entity of Array.from(state.world.entities)) {
    destroyEntity(state, entity);
  }
  resetMetrics(state.ai.metrics);
  const seed = state.matchSeed ?? DEFAULT_GAME_SEED;
  state.matchSeed = seed;
  state.rng.reset(seed);
  state.ai.cursor = 0;
  state.ai.accumulator = 0;
  state.ai.tickIndex = 0;
  state.ai.assignments.escorts.clear();
  if (state.ai.interrupts) {
    state.ai.interrupts.length = 0;
  }
  if (state.ai.interruptState) {
    state.ai.interruptState.cooldownTick.clear();
    state.ai.interruptState.damageThisTick.clear();
    state.ai.interruptState.lastDamageTick = -1;
    state.ai.interruptState.vipThreatAssignments.clear();
  }
  state.blackboard.nearestEnemy.clear();
  state.blackboard.threatToVip.clear();
  state.blackboard.teamPosture.blue = 'hold';
  state.blackboard.teamPosture.red = 'hold';
  state.blackboard.allyCentroid.blue.set(0, 0, 0);
  state.blackboard.allyCentroid.red.set(0, 0, 0);
  state.blackboard.focusFire.blue.clear();
  state.blackboard.focusFire.red.clear();
  state.blackboard.visibleEnemies?.blue.clear();
  state.blackboard.visibleEnemies?.red.clear();
  state.blackboard.lastKnownEnemyPosition?.blue.set(0, 0, 0);
  state.blackboard.lastKnownEnemyPosition?.red.set(0, 0, 0);
  if (state.match) {
    state.match.phase = 'active';
    state.match.winner = null;
    state.match.endedAtTick = null;
    state.match.hasCombatants = false;
  }
  state.simulation.postStepMutations.length = 0;

  state.nextEntityId = 1;
  state.nextExplosionId = 1;
  state.colliderLookup.clear();
  state.shipById.clear();
  state.turretsByShip?.clear();
  state.progressionEvents.clear();
  state.explosions.length = 0;
  resetExplosionOverflowWarning(state);
  clearImpactVfxEvents(state);
  clearDatalinkState(state);
  clearMatchStats(state);
  clearMatchModeState(state);
  resetDoctrineState(state);
}

/**
 * Resets the game state completely.
 * Destroys all entities, clears metrics, resets AI state and lookup maps, and
 * then respawns initial fleets.
 * Reset semantics intentionally reseed RNG to the default game seed for deterministic fresh-match reproduction.
 *
 * @param {GameState} state - The game state to reset.
 */
export function resetGame(state: GameState): void {
  clearSimulationState(state);
  spawnInitialFleets(state);
}

/**
 * Schedule a reset to be executed after the current physics step completes.
 * This avoids Rapier console errors that occur when resetting during active physics stepping.
 *
 * @param {GameState} state - The game state to reset.
 */
export function requestReset(state: GameState): void {
  const queue = state.simulation.postStepMutations;
  if (queue.some((fn) => (fn as { __resetTag?: boolean }).__resetTag)) {
    return;
  }
  const op: (() => void) & { __resetTag?: boolean } = () => resetGame(state);
  op.__resetTag = true;
  enqueuePostPhysicsMutation(state, op);
}
