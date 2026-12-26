import type { MatchConfig } from '../types/index.js';

/**
 * Default match lifecycle configuration. Auto-rematch is opt-in so a finished
 * battle stays on screen (with its result) until the player resets manually.
 */
export const MATCH_CONFIG: MatchConfig = Object.freeze({
  autoRematch: false,
  rematchDelaySeconds: 5,
});

/** Canonical default RNG seed for deterministic match startup and resets. */
export const DEFAULT_GAME_SEED = 1337;

export type { MatchConfig };
