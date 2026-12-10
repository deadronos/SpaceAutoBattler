import { describe, expect, it } from 'vite-plus/test';
import { createGameState, disposeGameState, spawnInitialFleets } from '../../src/game/state.js';
import { updateGame } from '../../src/game/systems.js';
import type { ShipEntity } from '../../src/types/index.js';

/**
 * Regression for #786: with fleets spawned perpendicular to each other and no
 * seek behavior, a full match held/escorted indefinitely with zero contacts,
 * projectiles, or damage. This runs a real seeded match headlessly and asserts
 * the fleets actually find and fight each other within a bounded window.
 */
describe('seeded match engagement regression (#786)', () => {
  it('produces sensor contacts, projectiles, and hull damage within 2400 ticks', async () => {
    const state = await createGameState();
    try {
      spawnInitialFleets(state);

      const TICK_LIMIT = 2400;
      let sawContact = false;
      let sawProjectile = false;
      let sawHullDamage = false;
      const previousHp = new Map<number, number>();

      for (
        let tick = 0;
        tick < TICK_LIMIT && !(sawContact && sawProjectile && sawHullDamage);
        tick += 1
      ) {
        updateGame(state, 1 / 20);

        const blueContacts = state.blackboard.visibleEnemies?.blue.size ?? 0;
        const redContacts = state.blackboard.visibleEnemies?.red.size ?? 0;
        if (blueContacts + redContacts > 0) sawContact = true;
        if (state.queries.projectiles.entities.length > 0) sawProjectile = true;

        for (const ship of state.queries.ships.entities as ShipEntity[]) {
          const previous = previousHp.get(ship.id);
          if (previous != null && ship.ship.hp < previous) sawHullDamage = true;
          previousHp.set(ship.id, ship.ship.hp);
        }
      }

      expect(sawContact).toBe(true);
      expect(sawProjectile).toBe(true);
      expect(sawHullDamage).toBe(true);
    } finally {
      disposeGameState(state);
    }
  }, 120000);
});
