import { describe, expect, it } from 'vite-plus/test';
import { Vector3 } from 'three';
import {
  applyLevelUpBonuses,
  checkLevelUp,
  createLevelBonusState,
} from '../../src/game/progression/leveling.js';
import type { GameState, ShipComponent, TurretEntity } from '../../src/types/index.js';
import { LEVEL_BONUSES } from '../../src/config/progression.js';
import { createTestShip } from '../vitest/helpers/fixtures.js';

describe('progression leveling helpers', () => {
  const createShip = (): ShipComponent => {
    const entity = createTestShip(21, 'red', new Vector3());
    const ship = entity.ship as ShipComponent;
    ship.levelBonuses = createLevelBonusState();
    ship.level = 1;
    ship.xp = 0;
    ship.xpToNext = 10;
    return ship;
  };

  const createTurret = (): TurretEntity =>
    ({
      turret: {
        damage: 10,
        fireRate: 0.5,
        cooldown: 0.4,
      },
    }) as unknown as TurretEntity;

  it('creates level bonus state with zeroed fields', () => {
    expect(createLevelBonusState()).toEqual({
      hull: 0,
      shield: 0,
      damage: 0,
      shieldRegen: 0,
      repairRate: 0,
      fireRate: 0,
    });
  });

  it('applies stat bonuses when leveling up', () => {
    const ship = createShip();
    const prevHp = ship.maxHp;
    const prevDamage = ship.damage;
    const prevRepairRate = ship.subsystems.engine.repairRate;

    ship.level = 2;
    applyLevelUpBonuses(ship);

    expect(ship.maxHp).toBeGreaterThan(prevHp);
    expect(ship.damage).toBeGreaterThan(prevDamage);
    expect(ship.subsystems.engine.repairRate).toBeGreaterThan(prevRepairRate);
    expect(ship.levelBonuses.hull).toBeGreaterThanOrEqual(0);
  });

  it('shortens the main-gun cooldown when leveling up', () => {
    const ship = createShip();
    const baseFireRate = ship.fireRate;

    ship.level = 2;
    applyLevelUpBonuses(ship);

    expect(ship.fireRate).toBeLessThan(baseFireRate);
    expect(ship.fireRate).toBeCloseTo(baseFireRate / (1 + LEVEL_BONUSES.fireRate.bonus));
  });

  it('propagates damage and fire-rate bonuses to ship-owned turrets', () => {
    const ship = createShip();
    const turret = createTurret();
    const baseDamage = turret.turret.damage;
    const baseFireRate = turret.turret.fireRate;
    const baseCooldown = turret.turret.cooldown;

    ship.level = 2;
    applyLevelUpBonuses(ship, [turret]);

    expect(turret.turret.damage).toBeCloseTo(baseDamage * (1 + LEVEL_BONUSES.damage.bonus));
    expect(turret.turret.fireRate).toBeLessThan(baseFireRate);
    expect(turret.turret.fireRate).toBeCloseTo(baseFireRate / (1 + LEVEL_BONUSES.fireRate.bonus));
    expect(turret.turret.cooldown).toBeLessThan(baseCooldown);
  });

  it('scales turrets registered to the ship when it levels up', () => {
    const ship = createShip();
    const turret = createTurret();
    const state = {
      progressionEvents: new Map(),
      turretsByShip: new Map([[21, new Set([turret])]]),
    } as unknown as GameState;
    const baseDamage = turret.turret.damage;
    const baseFireRate = turret.turret.fireRate;

    ship.xp = 15;
    const leveled = checkLevelUp(ship, state, 21);

    expect(leveled).toBe(true);
    expect(turret.turret.damage).toBeGreaterThan(baseDamage);
    expect(turret.turret.fireRate).toBeLessThan(baseFireRate);
  });

  it('levels up ships and logs events when xp threshold is reached', () => {
    const ship = createShip();
    ship.xp = 15;
    const state = { progressionEvents: new Map() } as unknown as GameState;

    const leveled = checkLevelUp(ship, state, 21);

    expect(leveled).toBe(true);
    expect(ship.level).toBeGreaterThan(1);
    expect(ship.xp).toBeLessThan(15);
    expect(state.progressionEvents.get(21)).toEqual(
      expect.arrayContaining([expect.objectContaining({ type: 'levelup' })]),
    );
  });
});
