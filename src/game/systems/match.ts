import type { GameState, MatchConfig, MatchState, ShipEntity } from '../../types/index.js';
import { MATCH_CONFIG } from '../../config/match.js';
import { requestReset } from '../resetGame.js';
import { stepMatchObjective } from './matchModes.js';

interface TeamCounts {
  blue: number;
  red: number;
}

/**
 * Tracks the match lifecycle: detects when one (or both) fleets are eliminated,
 * records the winner, and optionally queues a rematch reset after a delay.
 *
 * Living ships are counted directly from the ships query (hp > 0) rather than
 * from the AI blackboard, whose team counts are only refreshed on AI ticks.
 * Resets are queued through `requestReset` so Rapier is never mutated mid-step.
 *
 * @param {GameState} state - The game state.
 * @param {number} [_delta] - The time step (unused; match timing is tick-based).
 * @param {MatchConfig} [config] - Match tunables, defaults to MATCH_CONFIG.
 */
export function updateMatchStateSystem(
  state: GameState,
  delta = 0,
  config: MatchConfig = MATCH_CONFIG,
): void {
  const match = state.match as MatchState | undefined;
  if (!match) return;

  if (match.phase === 'active') {
    const counts = countLivingShipsByTeam(state);
    if (counts.blue > 0 || counts.red > 0) {
      match.hasCombatants = true;
    }
    // Do not end a match before any ships have spawned.
    if (!match.hasCombatants) return;

    const objectiveResult = stepMatchObjective(state, delta);
    if (objectiveResult.winner) {
      match.phase = 'ended';
      match.winner = objectiveResult.winner;
      match.endedAtTick = state.simulation.lastTickIndex;
      return;
    }
    if (objectiveResult.waveAdvanced) {
      return;
    }

    if (counts.blue > 0 && counts.red > 0) return;

    match.phase = 'ended';
    match.winner = counts.blue > 0 ? 'blue' : counts.red > 0 ? 'red' : 'draw';
    match.endedAtTick = state.simulation.lastTickIndex;
    return;
  }

  if (!config.autoRematch) return;
  if (match.endedAtTick == null) return;

  const step = state.simulation.step;
  if (!(step > 0)) return;
  const elapsedTicks = state.simulation.lastTickIndex - match.endedAtTick;
  const requiredTicks = Math.max(1, Math.ceil(config.rematchDelaySeconds / step));
  if (elapsedTicks < requiredTicks) return;

  // requestReset coalesces duplicate requests, so repeated ticks queue one reset.
  requestReset(state);
}

function countLivingShipsByTeam(state: GameState): TeamCounts {
  const counts: TeamCounts = { blue: 0, red: 0 };
  const ships = state.queries.ships.entities as ShipEntity[] | undefined;
  if (!ships) return counts;

  for (const ship of ships) {
    const component = ship.ship;
    if (!component || component.hp <= 0) continue;
    if (component.team === 'blue') counts.blue += 1;
    else if (component.team === 'red') counts.red += 1;
  }
  return counts;
}
