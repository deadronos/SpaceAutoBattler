import { describe, it, expect } from 'vite-plus/test';
import { Quaternion, Vector3 } from 'three';
import {
  findFirstOccludingShip,
  getShipHullRadius,
  isFriendlyHullBlockingLine,
} from '../../src/game/combat/lineOfSight.js';
import { resolveProjectiles } from '../../src/game/systems/damage.js';
import type { GameEntity, ProjectileEntity, ShipEntity } from '../../src/types/index.js';
import { createTestGameState, createTestShip } from './helpers/fixtures.js';

function makeShip(
  id: number,
  team: 'blue' | 'red',
  position: Vector3,
  scale = 2,
  hp = 100,
): ShipEntity {
  const ship = createTestShip(id, team, position);
  ship.transform.scale = scale;
  ship.ship.hp = hp;
  ship.ship.maxHp = Math.max(100, hp);
  return ship;
}

function makeBeamProjectile(options: {
  id: number;
  team: 'blue' | 'red';
  origin: Vector3;
  targetId: number;
  sourceId?: number;
  hitPoint?: Vector3;
  damage?: number;
}): ProjectileEntity {
  return {
    id: options.id,
    rigidBody: {
      setNextKinematicTranslation: () => {},
      setNextKinematicRotation: () => {},
      isValid: () => true,
    } as never,
    collider: { handle: 1000 + options.id, isValid: () => true } as never,
    transform: {
      position: options.origin.clone(),
      rotation: new Quaternion(),
      scale: 0.4,
    },
    projectile: {
      team: options.team,
      damage: options.damage ?? 25,
      ttl: 0.4,
      maxTtl: 0.4,
      speed: 0,
      damageType: 'plasma',
      bulletType: 'beam:laser',
      category: 'beam',
      sourceId: options.sourceId,
      targetId: options.targetId,
      beam: {
        ttl: 0.4,
        maxLength: 100,
        width: 0.5,
        hitPoint: options.hitPoint?.clone(),
        applied: false,
      },
    },
    direction: new Vector3(0, 0, 1),
  } as ProjectileEntity;
}

describe('hull occlusion & line-of-sight', () => {
  it('returns null when line-of-sight is clear and leaves outHitPoint untouched', () => {
    const origin = new Vector3(0, 0, 0);
    const targetPos = new Vector3(0, 0, 40);
    const offAxisShip = makeShip(2, 'red', new Vector3(10, 0, 20), 2);
    const outHit = new Vector3(99, 99, 99);

    const hit = findFirstOccludingShip(origin, targetPos, [offAxisShip], undefined, outHit);

    expect(hit).toBeNull();
    expect(outHit.x).toBe(99);
    expect(outHit.y).toBe(99);
    expect(outHit.z).toBe(99);
  });

  it('returns the closest occluding hull first when an escort screens a carrier behind it', () => {
    const origin = new Vector3(0, 0, 0);
    const targetPos = new Vector3(0, 0, 40);
    const carrier = makeShip(10, 'red', new Vector3(0, 0, 40), 5);
    const escort = makeShip(5, 'red', new Vector3(0, 0, 20), 2);
    const outHit = new Vector3();

    // Place carrier first in array to verify distance ordering, not array ordering.
    const hit = findFirstOccludingShip(origin, targetPos, [carrier, escort], undefined, outHit);

    expect(hit).not.toBeNull();
    expect(hit!.ship.id).toBe(escort.id);
    const expectedZ = 20 - getShipHullRadius(escort);
    expect(hit!.distance).toBeCloseTo(expectedZ, 5);
    expect(hit!.t).toBeCloseTo(expectedZ / 40, 5);
    expect(outHit.x).toBeCloseTo(0, 5);
    expect(outHit.y).toBeCloseTo(0, 5);
    expect(outHit.z).toBeCloseTo(expectedZ, 5);
  });

  it('detects friendly hull blocking along the firing line while ignoring enemy hulls', () => {
    const origin = new Vector3(0, 0, 0);
    const targetPos = new Vector3(0, 0, 40);
    const shooter = makeShip(1, 'blue', new Vector3(0, 0, 0), 2);
    const ally = makeShip(2, 'blue', new Vector3(0, 0, 15), 2);
    const enemy = makeShip(3, 'red', new Vector3(0, 0, 25), 2);

    expect(
      isFriendlyHullBlockingLine(origin, targetPos, 'blue', shooter.id, [shooter, enemy]),
    ).toBe(false);
    expect(
      isFriendlyHullBlockingLine(origin, targetPos, 'blue', shooter.id, [shooter, ally, enemy]),
    ).toBe(true);
  });

  it('excludes the shooter from both findFirstOccludingShip and isFriendlyHullBlockingLine', () => {
    const origin = new Vector3(0, 0, 0);
    const targetPos = new Vector3(0, 0, 30);
    const shooter = makeShip(1, 'blue', new Vector3(0, 0, 0), 3);

    expect(findFirstOccludingShip(origin, targetPos, [shooter], new Set([shooter.id]))).toBeNull();
    expect(isFriendlyHullBlockingLine(origin, targetPos, 'blue', shooter.id, [shooter])).toBe(
      false,
    );
  });

  it('ignores dead ships (hp <= 0) for occlusion and friendly blocking', () => {
    const origin = new Vector3(0, 0, 0);
    const targetPos = new Vector3(0, 0, 40);
    const deadEscort = makeShip(2, 'red', new Vector3(0, 0, 20), 2, 0);
    const deadAlly = makeShip(3, 'blue', new Vector3(0, 0, 10), 2, -5);
    const livingCarrier = makeShip(4, 'red', new Vector3(0, 0, 40), 5, 100);

    const hit = findFirstOccludingShip(origin, targetPos, [deadEscort, deadAlly, livingCarrier]);
    expect(hit).not.toBeNull();
    expect(hit!.ship.id).toBe(livingCarrier.id);

    expect(
      isFriendlyHullBlockingLine(origin, targetPos, 'blue', 1, [deadAlly, livingCarrier]),
    ).toBe(false);
  });

  it('is deterministic regardless of ships array ordering, including tie-breaking by ship id', () => {
    const origin = new Vector3(0, 0, 0);
    const targetPos = new Vector3(0, 0, 40);
    const shipLowId = makeShip(2, 'red', new Vector3(0, 0, 20), 2);
    const shipHighId = makeShip(9, 'red', new Vector3(0, 0, 20), 2);

    const hitA = new Vector3();
    const hitB = new Vector3();
    const resA = findFirstOccludingShip(
      origin,
      targetPos,
      [shipLowId, shipHighId],
      undefined,
      hitA,
    );
    const resB = findFirstOccludingShip(
      origin,
      targetPos,
      [shipHighId, shipLowId],
      undefined,
      hitB,
    );

    expect(resA).not.toBeNull();
    expect(resB).not.toBeNull();
    expect(resA!.ship.id).toBe(shipLowId.id);
    expect(resB!.ship.id).toBe(shipLowId.id);
    expect(resA!.distance).toBe(resB!.distance);
    expect(resA!.t).toBe(resB!.t);
    expect(hitA.equals(hitB)).toBe(true);
  });

  it('terminates beam weapons at an intervening enemy escort and updates beam.hitPoint', () => {
    const shooter = makeShip(1, 'blue', new Vector3(0, 0, 0), 2, 100);
    const escort = makeShip(2, 'red', new Vector3(0, 0, 20), 2, 100);
    const carrier = makeShip(3, 'red', new Vector3(0, 0, 40), 5, 100);
    const ships = [shooter, escort, carrier];

    const beam = makeBeamProjectile({
      id: 100,
      team: 'blue',
      origin: shooter.transform.position,
      sourceId: shooter.id,
      targetId: carrier.id,
      hitPoint: carrier.transform.position,
      damage: 30,
    });
    const projectiles: ProjectileEntity[] = [beam];

    const removeEntity = (entity: GameEntity): void => {
      const si = ships.indexOf(entity as ShipEntity);
      if (si >= 0) ships.splice(si, 1);
      const pi = projectiles.indexOf(entity as ProjectileEntity);
      if (pi >= 0) projectiles.splice(pi, 1);
    };

    const state = createTestGameState({
      queries: {
        ships: { entities: ships },
        shipsWithCommands: { entities: ships },
        projectiles: { entities: projectiles },
        turrets: { entities: [] },
      } as never,
      shipById: new Map(ships.map((s) => [s.id, s])),
      world: { remove: removeEntity } as never,
      physicsWorld: { removeCollider: () => {}, removeRigidBody: () => {} } as never,
      colliderLookup: new Map(),
      rng: { next: () => 0.5 } as never,
    });

    resolveProjectiles(state, 0.05);

    expect(escort.ship.hp).toBeLessThan(100);
    expect(carrier.ship.hp).toBe(100);
    expect(beam.projectile.targetId).toBe(escort.id);
    const expectedHitZ = 20 - getShipHullRadius(escort);
    expect(beam.projectile.beam?.hitPoint?.z).toBeCloseTo(expectedHitZ, 5);
    expect(beam.projectile.beam?.maxLength).toBeCloseTo(expectedHitZ, 5);
    expect(beam.projectile.beam?.applied).toBe(true);
  });

  it('allows beams to pass through dead intervening hulls to hit the living carrier behind', () => {
    const shooter = makeShip(1, 'blue', new Vector3(0, 0, 0), 2, 100);
    const deadEscort = makeShip(2, 'red', new Vector3(0, 0, 20), 2, 0);
    const carrier = makeShip(3, 'red', new Vector3(0, 0, 40), 5, 100);
    const ships = [shooter, deadEscort, carrier];

    const beam = makeBeamProjectile({
      id: 101,
      team: 'blue',
      origin: shooter.transform.position,
      sourceId: shooter.id,
      targetId: carrier.id,
      hitPoint: carrier.transform.position,
      damage: 30,
    });
    const projectiles: ProjectileEntity[] = [beam];

    const state = createTestGameState({
      queries: {
        ships: { entities: ships },
        shipsWithCommands: { entities: ships },
        projectiles: { entities: projectiles },
        turrets: { entities: [] },
      } as never,
      shipById: new Map(ships.map((s) => [s.id, s])),
      world: { remove: () => {} } as never,
      physicsWorld: { removeCollider: () => {}, removeRigidBody: () => {} } as never,
      colliderLookup: new Map(),
      rng: { next: () => 0.5 } as never,
    });

    resolveProjectiles(state, 0.05);

    expect(deadEscort.ship.hp).toBe(0);
    expect(carrier.ship.hp).toBeLessThan(100);
    expect(beam.projectile.targetId).toBe(carrier.id);
  });
});
