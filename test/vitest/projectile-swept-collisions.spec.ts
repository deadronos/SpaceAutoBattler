import { describe, it, expect } from 'vite-plus/test';
import { Quaternion, Vector3 } from 'three';
import { advanceProjectiles } from '../../src/game/systems/projectiles.js';
import { resolveProjectiles } from '../../src/game/systems/damage.js';
import { SHIP_STATS } from '../../src/data/ships/index.js';
import type {
  GameEntity,
  GameState,
  ProjectileEntity,
  ShipEntity,
  ShipHull,
} from '../../src/types/index.js';
import { createTestGameState, createTestShip } from './helpers/fixtures.js';

const TICK = 1 / 20;

function makeHullShip(id: number, hull: ShipHull, position = new Vector3()): ShipEntity {
  const ship = createTestShip(id, 'red', position);
  ship.ship.hull = hull;
  ship.transform.scale = SHIP_STATS[hull].scale;
  ship.ship.hp = 100;
  ship.ship.maxHp = 100;
  return ship;
}

function makeProjectile(options: {
  id?: number;
  from?: Vector3;
  to: Vector3;
  direction?: Vector3;
  speed?: number;
  team?: 'blue' | 'red';
  previousPosition?: Vector3 | null;
}): ProjectileEntity {
  const direction = options.direction ?? new Vector3(0, 0, 1);
  return {
    id: options.id ?? 100,
    rigidBody: {
      setNextKinematicTranslation: () => {},
      setNextKinematicRotation: () => {},
      isValid: () => true,
    } as never,
    collider: { handle: 500 + (options.id ?? 100), isValid: () => true } as never,
    transform: {
      position: options.to.clone(),
      rotation: new Quaternion(),
      scale: 1,
    },
    projectile: {
      team: options.team ?? 'blue',
      damage: 10,
      ttl: 5,
      maxTtl: 5,
      speed: options.speed ?? 250,
      damageType: 'kinetic',
      bulletType: 'bullet:laser',
      category: 'bullet',
      previousPosition:
        options.previousPosition === null
          ? undefined
          : (options.previousPosition ?? options.from)?.clone(),
    },
    direction: direction.clone(),
  } as ProjectileEntity;
}

function makeState(ships: ShipEntity[], projectiles: ProjectileEntity[]): GameState {
  const removeEntity = (entity: GameEntity): void => {
    const shipIndex = ships.indexOf(entity as ShipEntity);
    if (shipIndex >= 0) ships.splice(shipIndex, 1);
    const projectileIndex = projectiles.indexOf(entity as ProjectileEntity);
    if (projectileIndex >= 0) projectiles.splice(projectileIndex, 1);
  };

  return createTestGameState({
    queries: {
      ships: { entities: ships },
      shipsWithCommands: { entities: ships },
      projectiles: { entities: projectiles },
      turrets: { entities: [] },
    } as never,
    shipById: new Map(ships.map((ship) => [ship.id, ship])),
    world: { remove: removeEntity } as never,
    physicsWorld: {
      removeCollider: () => {},
      removeRigidBody: () => {},
    } as never,
    colliderLookup: new Map(),
    rng: { next: () => 0.5 } as never,
  });
}

describe('swept projectile collisions', () => {
  it('hits a fast projectile that crosses a fighter between ticks', () => {
    const target = makeHullShip(1, 'fighter');
    const projectile = makeProjectile({
      from: new Vector3(0, 0, -6),
      to: new Vector3(0, 0, -6),
      previousPosition: null,
    });
    const state = makeState([target], [projectile]);

    advanceProjectiles(state, TICK);
    // One tick at speed 250 travels 12.5 units, far past the ~1.3-unit hull radius.
    expect(projectile.transform.position.z).toBeCloseTo(6.5, 5);
    expect(projectile.projectile.previousPosition?.z).toBeCloseTo(-6, 5);

    resolveProjectiles(state, TICK);

    expect(target.ship.hp).toBeLessThan(100);
    expect((state.queries.projectiles.entities as ProjectileEntity[]).length).toBe(0);
  });

  it('misses when the swept segment passes beside a fighter', () => {
    const target = makeHullShip(1, 'fighter');
    const projectile = makeProjectile({
      from: new Vector3(3, 0, -8),
      to: new Vector3(3, 0, 8),
    });
    const state = makeState([target], [projectile]);

    resolveProjectiles(state, TICK);

    expect(target.ship.hp).toBe(100);
    expect((state.queries.projectiles.entities as ProjectileEntity[]).length).toBe(1);
  });

  it('uses the larger carrier hull radius where a fighter is missed', () => {
    const offset = 1.6;
    const fighter = makeHullShip(1, 'fighter');
    const fighterState = makeState(
      [fighter],
      [makeProjectile({ from: new Vector3(offset, 0, -8), to: new Vector3(offset, 0, 8) })],
    );

    resolveProjectiles(fighterState, TICK);
    expect(fighter.ship.hp).toBe(100);

    const carrier = makeHullShip(2, 'carrier');
    const carrierState = makeState(
      [carrier],
      [
        makeProjectile({
          id: 101,
          from: new Vector3(offset, 0, -8),
          to: new Vector3(offset, 0, 8),
        }),
      ],
    );

    resolveProjectiles(carrierState, TICK);
    expect(carrier.ship.hp).toBeLessThan(100);
  });

  it('treats a zero-length sweep inside the hull as a hit', () => {
    const target = makeHullShip(1, 'fighter');
    const inside = new Vector3(0.5, 0, 0);
    const projectile = makeProjectile({ from: inside, to: inside });

    const state = makeState([target], [projectile]);
    resolveProjectiles(state, TICK);

    expect(target.ship.hp).toBeLessThan(100);
  });
});
