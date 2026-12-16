import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { Quaternion, Vector3 } from 'three';
import {
  computeInterceptPoint,
  MAX_BALLISTIC_LEAD_TIME,
  shouldUseBallisticLead,
} from '../../src/game/combat/ballisticLead.js';
import { createTestGameState, createTestShip } from './helpers/fixtures.js';
import type { GameState, ShipEntity, TurretEntity } from '../../src/types/index.js';
import type { ShipDecision } from '../../src/game/systems/shipControl/aiExecutor.js';

vi.mock('../../src/game/systems/projectiles.js', () => ({
  fireProjectile: vi.fn(),
  TEMP_POS: new Vector3(),
}));

const { fireProjectile } = await import('../../src/game/systems/projectiles.js');
const { updateTurrets } = await import('../../src/game/systems/turrets.js');
const { handleShipWeapons } = await import('../../src/game/systems/shipControl/weapons.js');

const fireProjectileMock = fireProjectile as unknown as ReturnType<typeof vi.fn>;

function createTurretFixture(
  parent: ShipEntity,
  overrides: Partial<TurretEntity['turret']> = {},
): TurretEntity {
  return {
    id: 100,
    rigidBody: { setNextKinematicTranslation: () => {} } as any,
    collider: {} as any,
    transform: {
      position: new Vector3(),
      rotation: new Quaternion(),
      scale: 1,
    },
    turret: {
      parent,
      offset: new Vector3(0, 0, 0),
      damage: 10,
      fireRate: 1,
      projectileSpeed: 100,
      range: 500,
      cooldown: 0,
      priority: 'any',
      projectileCategory: 'bullet',
      ...overrides,
    },
  };
}

describe('ballisticLead solver', () => {
  it('returns targetPos and lead time 0 for stationary targets', () => {
    const muzzle = new Vector3(10, 5, 0);
    const target = new Vector3(10, 5, 120);
    const vel = new Vector3(0, 0, 0);
    const out = new Vector3();

    const t = computeInterceptPoint(muzzle, target, vel, 100, out);

    expect(t).toBe(0);
    expect(out.x).toBe(10);
    expect(out.y).toBe(5);
    expect(out.z).toBe(120);
  });

  it('computes exact intercept point for a perpendicular moving target', () => {
    const muzzle = new Vector3(0, 0, 0);
    const target = new Vector3(0, 0, 100);
    const vel = new Vector3(50, 0, 0);
    const speed = 100;
    const out = new Vector3();

    const t = computeInterceptPoint(muzzle, target, vel, speed, out);

    // Exact solution: 100^2 + (50*t)^2 = (100*t)^2 => 7500*t^2 = 10000 => t = 2/sqrt(3)
    const expectedT = 2 / Math.sqrt(3);
    expect(t).toBeCloseTo(expectedT, 10);
    expect(out.x).toBeCloseTo(50 * expectedT, 10);
    expect(out.y).toBeCloseTo(0, 10);
    expect(out.z).toBeCloseTo(100, 10);

    // Verify |intercept - muzzle| === speed * t
    expect(out.distanceTo(muzzle)).toBeCloseTo(speed * t, 10);
  });

  it('falls back to targetPos when target is unreachable / faster than projectile', () => {
    const muzzle = new Vector3(0, 0, 0);
    const target = new Vector3(0, 0, 100);
    // Moving away faster than projectile speed (120 > 80): discriminant < 0 / no positive root
    const vel = new Vector3(0, 0, 120);
    const out = new Vector3();

    const t = computeInterceptPoint(muzzle, target, vel, 80, out);

    expect(t).toBe(0);
    expect(out.equals(target)).toBe(true);
  });

  it('falls back to targetPos when perpendicular target is too fast (discriminant < 0)', () => {
    const muzzle = new Vector3(0, 0, 0);
    const target = new Vector3(0, 0, 100);
    const vel = new Vector3(150, 0, 0);
    const out = new Vector3();

    const t = computeInterceptPoint(muzzle, target, vel, 100, out);

    expect(t).toBe(0);
    expect(out.equals(target)).toBe(true);
  });

  it('falls back to targetPos when projectileSpeed <= 0 or non-finite', () => {
    const muzzle = new Vector3(0, 0, 0);
    const target = new Vector3(10, 20, 30);
    const vel = new Vector3(5, 0, 0);
    const out = new Vector3();

    expect(computeInterceptPoint(muzzle, target, vel, 0, out)).toBe(0);
    expect(out.equals(target)).toBe(true);

    expect(computeInterceptPoint(muzzle, target, vel, -50, out)).toBe(0);
    expect(out.equals(target)).toBe(true);

    expect(computeInterceptPoint(muzzle, target, vel, Number.NaN, out)).toBe(0);
    expect(out.equals(target)).toBe(true);
  });

  it('clamps lead time to MAX_BALLISTIC_LEAD_TIME', () => {
    const muzzle = new Vector3(0, 0, 0);
    const target = new Vector3(0, 0, 1000);
    const vel = new Vector3(10, 0, 0);
    const out = new Vector3();

    const t = computeInterceptPoint(muzzle, target, vel, 100, out);

    expect(t).toBe(MAX_BALLISTIC_LEAD_TIME);
    expect(out.x).toBeCloseTo(10 * MAX_BALLISTIC_LEAD_TIME, 8);
    expect(out.z).toBeCloseTo(1000, 8);
  });

  it('reuses the caller-provided out Vector3 with zero heap allocations', () => {
    const muzzle = new Vector3(0, 0, 0);
    const target = new Vector3(0, 0, 100);
    const vel = new Vector3(40, 10, 0);
    const out = new Vector3();

    const t1 = computeInterceptPoint(muzzle, target, vel, 120, out);
    const x1 = out.x;
    const y1 = out.y;
    const z1 = out.z;

    // Mutate inputs and reuse the exact same out instance
    target.set(0, 0, 200);
    const t2 = computeInterceptPoint(muzzle, target, vel, 120, out);

    expect(t1).toBeGreaterThan(0);
    expect(t2).toBeGreaterThan(t1);
    expect(out.z).toBe(200);
    expect(out.x).not.toBe(x1);
    expect(y1).toBeGreaterThan(0);
    expect(z1).toBe(100);
  });
});

describe('shouldUseBallisticLead', () => {
  it('returns true for ballistic bullets with positive speed and false for beams, missiles, torpedoes', () => {
    expect(shouldUseBallisticLead('bullet', 100)).toBe(true);
    expect(shouldUseBallisticLead(undefined, 100)).toBe(true);
    expect(shouldUseBallisticLead('beam', 100)).toBe(false);
    expect(shouldUseBallisticLead('missile', 100)).toBe(false);
    expect(shouldUseBallisticLead('torpedo', 100)).toBe(false);
    expect(shouldUseBallisticLead('bullet', 0)).toBe(false);
    expect(shouldUseBallisticLead('bullet', -10)).toBe(false);
    expect(shouldUseBallisticLead('bullet', Number.NaN)).toBe(false);
  });
});

describe('deterministic turret & primary weapon lead aiming', () => {
  let state: GameState;

  beforeEach(() => {
    state = createTestGameState();
    fireProjectileMock.mockClear();
  });

  it('aims ballistic turrets at the exact predicted intercept point deterministically', () => {
    const friendly = createTestShip(1, 'blue', new Vector3(0, 0, 0));
    friendly.transform.rotation = new Quaternion();
    state.shipById.set(friendly.id, friendly);
    (state.queries.ships.entities as any[]).push(friendly);

    const turret = createTurretFixture(friendly, {
      projectileSpeed: 100,
      projectileCategory: 'bullet',
    });
    (state.queries.turrets.entities as any[]).push(turret);

    const enemy = createTestShip(2, 'red', new Vector3(0, 0, 100));
    enemy.transform.rotation = new Quaternion();
    enemy.ship.velocity.set(50, 0, 0);
    state.shipById.set(enemy.id, enemy);
    (state.queries.ships.entities as any[]).push(enemy);

    updateTurrets(state, 0.016);

    expect(fireProjectileMock).toHaveBeenCalledTimes(1);
    const firedDir = (fireProjectileMock.mock.calls[0]![2] as Vector3).clone();

    const expectedIntercept = new Vector3();
    computeInterceptPoint(
      new Vector3(0, 0, 0),
      enemy.transform.position,
      enemy.ship.velocity,
      100,
      expectedIntercept,
    );
    const expectedDir = expectedIntercept.normalize();

    expect(firedDir.x).toBeCloseTo(expectedDir.x, 6);
    expect(firedDir.y).toBeCloseTo(expectedDir.y, 6);
    expect(firedDir.z).toBeCloseTo(expectedDir.z, 6);

    // Second run with reset cooldown produces identical direction
    fireProjectileMock.mockClear();
    turret.turret.cooldown = 0;
    updateTurrets(state, 0.016);
    const secondDir = fireProjectileMock.mock.calls[0]![2] as Vector3;
    expect(secondDir.x).toBe(firedDir.x);
    expect(secondDir.y).toBe(firedDir.y);
    expect(secondDir.z).toBe(firedDir.z);
  });

  it('does not apply ballistic lead to beam or missile turrets', () => {
    const friendly = createTestShip(1, 'blue', new Vector3(0, 0, 0));
    friendly.transform.rotation = new Quaternion();
    state.shipById.set(friendly.id, friendly);
    (state.queries.ships.entities as any[]).push(friendly);

    const beamTurret = createTurretFixture(friendly, {
      projectileSpeed: 100,
      projectileCategory: 'beam',
      bulletType: 'beam:laser',
    });
    const missileTurret = createTurretFixture(friendly, {
      projectileSpeed: 100,
      projectileCategory: 'missile',
      bulletType: 'missile:light',
    });
    missileTurret.id = 101;
    (state.queries.turrets.entities as any[]).push(beamTurret, missileTurret);

    const enemy = createTestShip(2, 'red', new Vector3(0, 0, 100));
    enemy.transform.rotation = new Quaternion();
    enemy.ship.velocity.set(50, 0, 0);
    state.shipById.set(enemy.id, enemy);
    (state.queries.ships.entities as any[]).push(enemy);

    updateTurrets(state, 0.016);

    expect(fireProjectileMock).toHaveBeenCalledTimes(2);
    for (const call of fireProjectileMock.mock.calls) {
      const dir = call[2] as Vector3;
      expect(dir.x).toBeCloseTo(0, 6);
      expect(dir.z).toBeCloseTo(1, 6);
    }
  });

  it('gates turret firing arc against the predicted intercept point', () => {
    const friendly = createTestShip(1, 'blue', new Vector3(0, 0, 0));
    friendly.transform.rotation = new Quaternion();
    state.shipById.set(friendly.id, friendly);
    (state.queries.ships.entities as any[]).push(friendly);

    // Narrow forward yaw arc: [-0.2, +0.2] rad.
    // Target is straight ahead (yaw 0), but moving right so intercept yaw (~0.52 rad) is outside arc.
    const turret = createTurretFixture(friendly, {
      projectileSpeed: 100,
      projectileCategory: 'bullet',
      minYaw: -0.2,
      maxYaw: 0.2,
    });
    (state.queries.turrets.entities as any[]).push(turret);

    const enemy = createTestShip(2, 'red', new Vector3(0, 0, 100));
    enemy.transform.rotation = new Quaternion();
    enemy.ship.velocity.set(50, 0, 0);
    state.shipById.set(enemy.id, enemy);
    (state.queries.ships.entities as any[]).push(enemy);

    updateTurrets(state, 0.016);

    expect(fireProjectileMock).not.toHaveBeenCalled();
  });

  it('applies computeInterceptPoint for non-homing primary weapons in handleShipWeapons', () => {
    const ship = createTestShip(1, 'blue', new Vector3(0, 0, 0));
    ship.transform.rotation = new Quaternion();
    ship.ship.projectileSpeed = 100;
    ship.ship.bulletType = 'bullet:laser';
    // Non-zero shooter velocity should NOT alter world-space ballistic lead
    ship.ship.velocity.set(0, 0, 30);
    state.shipById.set(ship.id, ship);
    (state.queries.ships.entities as any[]).push(ship);

    const target = createTestShip(2, 'red', new Vector3(0, 0, 100));
    target.transform.rotation = new Quaternion();
    target.ship.velocity.set(50, 0, 0);

    const decision: ShipDecision = {
      heading: new Vector3(0, 0, 1),
      thrust: 1,
      firePrimary: true,
    };

    handleShipWeapons(state, ship, decision, target);

    expect(fireProjectileMock).toHaveBeenCalledTimes(1);
    const dir = fireProjectileMock.mock.calls[0]![2] as Vector3;
    const expectedIntercept = new Vector3();
    computeInterceptPoint(
      ship.transform.position,
      target.transform.position,
      target.ship.velocity,
      100,
      expectedIntercept,
    );
    const expectedDir = expectedIntercept.normalize();
    expect(dir.x).toBeCloseTo(expectedDir.x, 6);
    expect(dir.z).toBeCloseTo(expectedDir.z, 6);
  });
});
