import { describe, expect, it } from 'vite-plus/test';
import { createGameState, disposeGameState, resetGame } from '../../src/game/state.js';
import { DEFAULT_GAME_SEED } from '../../src/game/createGameState.js';
import {
  applyStartupMatchConfig,
  resolveStartupMatchConfig,
} from '../../src/game/matchUrlHydration.js';
import { getMatchObjectiveState } from '../../src/game/systems/matchModes.js';
import { encodeMatchUrl, encodeRosterCompact } from '../../src/utils/matchUrlCodec.js';
import { DEFAULT_MATCH_MODE } from '../../src/config/matchModes.js';
import { DEFAULT_SECTOR_PRESET_ID } from '../../src/config/sectorPresets.js';
import { FLEET_PRESETS } from '../../src/config/fleetComposer.js';
import type { ShipEntity, ShipHull } from '../../src/types/index.js';

function countTeamHulls(
  ships: readonly ShipEntity[],
  team: 'blue' | 'red',
): Record<ShipHull, number> {
  const counts: Record<ShipHull, number> = {
    fighter: 0,
    corvette: 0,
    frigate: 0,
    destroyer: 0,
    carrier: 0,
  };
  for (const ship of ships) {
    if (ship.ship.team === team) {
      counts[ship.ship.hull] += 1;
    }
  }
  return counts;
}

describe('match URL startup hydration (#850)', () => {
  it('round-trips encodeMatchUrl into a validated startup config', () => {
    const blueCounts: Record<ShipHull, number> = {
      fighter: 2,
      corvette: 1,
      frigate: 1,
      destroyer: 0,
      carrier: 0,
    };
    const redCounts: Record<ShipHull, number> = {
      fighter: 0,
      corvette: 2,
      frigate: 0,
      destroyer: 1,
      carrier: 0,
    };

    const shareUrl = encodeMatchUrl('https://spaceautobattler.example/play', {
      seed: 98765,
      mode: 'control-zones',
      sector: 'binary-red-giant',
      blue: encodeRosterCompact(blueCounts),
      red: encodeRosterCompact(redCounts),
    });

    const hydrated = resolveStartupMatchConfig(shareUrl);
    expect(hydrated.hasExplicitParams).toBe(true);
    expect(hydrated.seed).toBe(98765);
    expect(hydrated.mode).toBe('control-zones');
    expect(hydrated.sector).toBe('binary-red-giant');
    expect(hydrated.customSpecs).not.toBeNull();
    expect(hydrated.customSpecs?.blue.counts).toEqual(blueCounts);
    expect(hydrated.customSpecs?.red.counts).toEqual(redCounts);
  });

  it('falls back safely to defaults for missing, invalid, or empty URL parameters', () => {
    const empty = resolveStartupMatchConfig('');
    expect(empty).toEqual({
      seed: DEFAULT_GAME_SEED,
      mode: DEFAULT_MATCH_MODE,
      sector: DEFAULT_SECTOR_PRESET_ID,
      customSpecs: null,
      hasExplicitParams: false,
    });

    const malformed = resolveStartupMatchConfig(
      '?seed=-10&mode=not-a-mode&sector=unknown-sector&blue=f0-c0-fr0-d0-ca0&red=garbage',
    );
    expect(malformed.seed).toBe(DEFAULT_GAME_SEED);
    expect(malformed.mode).toBe(DEFAULT_MATCH_MODE);
    expect(malformed.sector).toBe(DEFAULT_SECTOR_PRESET_ID);
    expect(malformed.customSpecs).toBeNull();

    // Only blue roster provided -> red falls back to standard-taskforce preset
    const partial = resolveStartupMatchConfig('?seed=42&blue=f3-d1');
    expect(partial.seed).toBe(42);
    expect(partial.customSpecs).not.toBeNull();
    expect(partial.customSpecs?.blue.counts).toEqual({
      fighter: 3,
      corvette: 0,
      frigate: 0,
      destroyer: 1,
      carrier: 0,
    });
    expect(partial.customSpecs?.red.counts).toEqual(
      FLEET_PRESETS['standard-taskforce'].spec.counts,
    );
  });

  it('hydrates GameState seed, mode, and custom fleets and preserves seed across resets', async () => {
    const blueCounts: Record<ShipHull, number> = {
      fighter: 2,
      corvette: 0,
      frigate: 1,
      destroyer: 0,
      carrier: 0,
    };
    const redCounts: Record<ShipHull, number> = {
      fighter: 1,
      corvette: 2,
      frigate: 0,
      destroyer: 1,
      carrier: 0,
    };
    const shareUrl = encodeMatchUrl('/play', {
      seed: 424242,
      mode: 'flagship',
      sector: 'gas-giant-shadow',
      blue: encodeRosterCompact(blueCounts),
      red: encodeRosterCompact(redCounts),
    });

    const config = resolveStartupMatchConfig(shareUrl);
    const stateA = await createGameState({ seed: config.seed });
    const stateB = await createGameState({ seed: config.seed });
    try {
      applyStartupMatchConfig(stateA, config);
      applyStartupMatchConfig(stateB, config);

      expect(stateA.matchSeed).toBe(424242);
      expect(getMatchObjectiveState(stateA)?.mode).toBe('flagship');
      expect(countTeamHulls(stateA.queries.ships.entities, 'blue')).toEqual(blueCounts);
      expect(countTeamHulls(stateA.queries.ships.entities, 'red')).toEqual(redCounts);

      // Identical seeds produce identical subsequent RNG streams
      const sampleA = [stateA.rng.next(), stateA.rng.next(), stateA.rng.next()];
      const sampleB = [stateB.rng.next(), stateB.rng.next(), stateB.rng.next()];
      expect(sampleA).toEqual(sampleB);

      // Reset preserves the hydrated match seed
      resetGame(stateA);
      expect(stateA.matchSeed).toBe(424242);
    } finally {
      disposeGameState(stateA);
      disposeGameState(stateB);
    }
  });
});
