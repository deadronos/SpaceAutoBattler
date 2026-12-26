import type { GameState } from '../types/index.js';
import type { HydratedStartupMatchConfig } from '../utils/matchUrlHydration.js';
import { launchCustomFleetBattle } from './customFleetBattle.js';
import { spawnInitialFleets } from './spawnFleets.js';
import { initMatchMode } from './systems/matchModes.js';

export {
  readStartupMatchConfig,
  resolveStartupMatchConfig,
  type HydratedStartupMatchConfig,
} from '../utils/matchUrlHydration.js';

/**
 * Applies a hydrated startup match configuration onto a freshly created `GameState`.
 */
export function applyStartupMatchConfig(
  state: GameState,
  config: HydratedStartupMatchConfig,
): void {
  state.matchSeed = config.seed;
  state.rng.reset(config.seed);

  if (config.customSpecs) {
    launchCustomFleetBattle(state, config.customSpecs.blue, config.customSpecs.red, config.mode);
    return;
  }

  spawnInitialFleets(state);
  if (config.mode !== 'annihilation') {
    initMatchMode(state, config.mode);
  }
}
