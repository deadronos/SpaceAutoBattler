import { describe, it, expect } from 'vite-plus/test';
import { Vector3, Quaternion } from 'three';
import { getProjectileConfig } from '../../src/config/projectiles.js';
import {
  AOE_FALLOFF_MIN_MULTIPLIER,
  computeAoeFalloffMultiplier,
} from '../../src/game/systems/projectileDamage.js';
import { resolveProjectiles } from '../../src/game/systems/damage.js';
import { SeededRng } from '../../src/utils/rng.js';
import { createTestGameState, createTestShip } from './helpers/fixtures.js';
import type { GameState, ProjectileEntity, ShipEntity } from '../../src/types/index.js';

function createTorpedoTestHarness(ships: ShipEntity[]): GameState {
  const state = createTestGameState({
    time: 10,
    rng: new SeededRng(42),
    explosions: [],
    explosionPool: [],
    nextExplosionId: 1,
    queries: {
      ships: { entities: ships },
      projectiles: { entities: [] },
      turrets: { entities: [] },
    },
    colliderLookup: new Map(),
    simulation: {
      ...createTestGameState().simulation,
      deferredMutations: [],
      postStepMutations: [],
    },
    world: {
      add: (entity: ProjectileEntity) => {
        (state.queries.projectiles.entities as ProjectileEntity[]).push(entity);
        return entity;
      },
      remove: (entity: ProjectileEntity | ShipEntity) => {
        const projList = state.queries.projectiles.entities as ProjectileEntity[];
        const projIdx = projList.indexOf(entity as ProjectileEntity);
        if (projIdx >= 0) projList.splice(projIdx, 1);

        const shipList = state.queries.ships.entities as ShipEntity[];
        const shipIdx = shipList.indexOf(entity as ShipEntity);
        if (shipIdx >= 0) shipList.splice(shipIdx, 1);
      },
    } as never,
    physicsWorld: {
      createRigidBody: () => ({
        setNextKinematicTranslation: () => {},
        setNextKinematicRotation: () => {},
        isValid: () => true,
      }),
      createCollider: () => ({ handle: 1, isValid: () => true }),
      removeCollider: () => {},
      removeRigidBody: () => {},
      castRay: () => null,
    } as never,
  });

  for (const ship of ships) {
    state.shipById.set(ship.id, ship);
  }
  return state;
}

function createTorpedoEntity(
  id: number,
  attackerId: number,
  position: Vector3,
  damage: number,
  aoeRadius: number,
): ProjectileEntity {
  return {
    id,
    rigidBody: {
      setNextKinematicTranslation: () => {},
      setNextKinematicRotation: () => {},
      isValid: () => true,
    } as never,
    collider: { handle: 1000 + id, isValid: () => true } as never,
    transform: {
      position: position.clone(),
      rotation: new Quaternion(),
      scale: 1.2,
    },
    projectile: {
      team: 'blue',
      damage,
      damageType: 'explosive',
      ttl: 5,
      maxTtl: 5,
      speed: 0,
      bulletType: 'torpedo:standard',
      category: 'torpedo',
      sourceId: attackerId,
      aoeRadius,
      spawnTime: 0,
    },
    direction: new Vector3(1, 0, 0),
  } as ProjectileEntity;
}

describe('torpedo AoE radius and radial falloff', () => {
  it('configures torpedo:standard with aoeRadius 8', () => {
    const config = getProjectileConfig('torpedo:standard');
    expect(config.aoeRadius).toBe(8);
  });

  it('computes linear radial falloff clamped to AOE_FALLOFF_MIN_MULTIPLIER (0.25)', () => {
    expect(AOE_FALLOFF_MIN_MULTIPLIER).toBe(0.25);
    expect(computeAoeFalloffMultiplier(0, 8)).toBe(1);
    expect(computeAoeFalloffMultiplier(2, 8)).toBe(0.75);
    expect(computeAoeFalloffMultiplier(4, 8)).toBe(0.5);
    expect(computeAoeFalloffMultiplier(6, 8)).toBe(0.25);
    expect(computeAoeFalloffMultiplier(8, 8)).toBe(0.25);
    expect(computeAoeFalloffMultiplier(-1, 8)).toBe(1);
    expect(computeAoeFalloffMultiplier(3, 0)).toBe(1);
  });

  it('deals full damage on direct hit and reduced splash damage to outer-edge fighters', () => {
    const aoeRadius = getProjectileConfig('torpedo:standard').aoeRadius ?? 8;
    const attacker = createTestShip(1, 'blue', new Vector3(-20, 0, 0));

    const directTarget = createTestShip(2, 'red', new Vector3(0, 0, 0));
    const midFighter = createTestShip(3, 'red', new Vector3(4, 0, 0));
    const edgeFighter = createTestShip(4, 'red', new Vector3(7.5, 0, 0));
    const outsideFighter = createTestShip(5, 'red', new Vector3(9, 0, 0));

    for (const ship of [directTarget, midFighter, edgeFighter, outsideFighter]) {
      ship.ship.hp = 100;
      ship.ship.maxHp = 100;
      ship.ship.shield = 0;
      ship.ship.maxShield = 0;
      ship.ship.armor = 0;
    }

    const state = createTorpedoTestHarness([
      attacker,
      directTarget,
      midFighter,
      edgeFighter,
      outsideFighter,
    ]);
    const torpedo = createTorpedoEntity(100, attacker.id, new Vector3(0, 0, 0), 100, aoeRadius);
    (state.queries.projectiles.entities as ProjectileEntity[]).push(torpedo);

    resolveProjectiles(state, 0.1);

    // Direct hit takes 100% damage -> destroyed (hp <= 0)
    expect(directTarget.ship.hp).toBeLessThanOrEqual(0);

    // Mid-range fighter (dist=4, radius=8 -> 0.5x = 50 base * 1.2 explosive hull = 60 dmg)
    expect(midFighter.ship.hp).toBeCloseTo(40, 5);

    // Outer-edge fighter (dist=7.5, radius=8 -> 0.25x = 25 base * 1.2 explosive hull = 30 dmg)
    expect(edgeFighter.ship.hp).toBeCloseTo(70, 5);

    // Outside new radius 8 (dist=9, would have been hit by old radius 12) takes no damage
    expect(outsideFighter.ship.hp).toBe(100);
  });

  it('preserves deterministic damage outcomes across identical runs', () => {
    const runSimulation = () => {
      const aoeRadius = getProjectileConfig('torpedo:standard').aoeRadius ?? 8;
      const attacker = createTestShip(1, 'blue', new Vector3(-20, 0, 0));
      const directTarget = createTestShip(2, 'red', new Vector3(0, 0, 0));
      const clusterA = createTestShip(3, 'red', new Vector3(3, 0, 0));
      const clusterB = createTestShip(4, 'red', new Vector3(0, 6.5, 0));

      for (const ship of [directTarget, clusterA, clusterB]) {
        ship.ship.hp = 120;
        ship.ship.maxHp = 120;
        ship.ship.shield = 20;
        ship.ship.maxShield = 20;
        ship.ship.armor = 5;
      }

      const state = createTorpedoTestHarness([attacker, directTarget, clusterA, clusterB]);
      const torpedo = createTorpedoEntity(101, attacker.id, new Vector3(0, 0, 0), 80, aoeRadius);
      (state.queries.projectiles.entities as ProjectileEntity[]).push(torpedo);

      resolveProjectiles(state, 0.1);
      return [directTarget, clusterA, clusterB].map((s) => ({
        hp: s.ship.hp,
        shield: s.ship.shield,
      }));
    };

    const run1 = runSimulation();
    const run2 = runSimulation();
    expect(run1).toEqual(run2);
  });
});
