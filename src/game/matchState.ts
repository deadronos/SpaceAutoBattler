import type { MatchState } from '../types/index.js';

/**
 * Creates the canonical fresh-match state: active, no winner, no end tick, and
 * no observed combatants yet.
 *
 * @returns {MatchState} A new match state object.
 */
export function createDefaultMatchState(): MatchState {
  return {
    phase: 'active',
    winner: null,
    endedAtTick: null,
    hasCombatants: false,
  };
}
