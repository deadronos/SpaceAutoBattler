import { describe, it, expect } from 'vite-plus/test';
import { Quaternion, Vector3 } from 'three';
import {
  applyDirectionalShieldDamage,
  createDirectionalShields,
  ensureShipShieldArcs,
  getShipShieldArcs,
  isDirectionalShieldHull,
  regenDirectionalShields,
  resolveHitShieldArc,
  sumShieldArcs,
} from '../../src/game/combat/directionalShields.js';
import {
  applyProjectileDamage,
  getDamageBuffers,
} from '../../src/game/systems/projectileDamage.js';
import { updateShipLifecycle } from '../../src/game/systems/shipControl/lifecycle.js';
import { createDefaultMotionStats } from '../../src/game/ships.js';
import { applyProgressionDefaults } from './helpers/progression.js';
import { createMockGameState } from '../fixtures/gameStateFactory.js';
import type { ProjectileEntity, ShipEntity, ShipHull } from '../../src/types/index.js';

function makeShip(
  id: number,
  hull: ShipHull,
  opts?: {
    pos?: Vector3;
    rot?: Quaternion;
    hp?: number;
    shield?: number;
    maxShield?: number;
    shieldRegen?: number;
    armor?: number;
  },
): ShipEntity {
  const maxHp = opts?.hp ?? 1000;
  const maxShield = opts?.maxShield ?? 400;
  const shield = opts?.shield ?? maxShield;
  const ship = {
    id,
    rigidBody: {
      translation: () => ({ x: 0, y: 0, z: 0 }),
      rotation: () => ({ x: 0, y: 0, z: 0, w: 1 }),
      isValid: () => true,
    } as any,
    collider: { handle: 1000 + id, isValid: () => true } as any,
    transform: {
      position: (opts?.pos ?? new Vector3(0, 0, 0)).clone(),
      rotation: (opts?.rot ?? new Quaternion()).clone(),
      scale: 1,
    },
    ship: {
      team: 'blue' as const,
      hull,
      hp: maxHp,
      maxHp,
      shield,
      maxShield,
      shieldRegen: opts?.shieldRegen ?? 0,
      armor: opts?.armor ?? 0,
      cooldown: 0,
      fireRate: 1,
      damage: 10,
      projectileSpeed: 50,
      range: 100,
      speed: 10,
      bulletType: 'bullet:laser',
      velocity: new Vector3(),
      angularVelocity: new Vector3(),
      lateralAcceleration: 0,
      motion: createDefaultMotionStats(),
    },
    model: hull,
    shieldRipples: [],
  } as unknown as ShipEntity;

  applyProgressionDefaults(ship.ship, { maxHpOverride: maxHp });
  return ship;
}

function makeProjectile(id: number, pos: Vector3, damage: number): ProjectileEntity {
  return {
    id,
    rigidBody: { isValid: () => true } as any,
    collider: { handle: 5000 + id, isValid: () => true } as any,
    transform: {
      position: pos.clone(),
      rotation: new Quaternion(),
      scale: 1,
    },
    projectile: {
      team: 'red',
      damage,
      ttl: 5,
      maxTtl: 5,
      speed: 50,
      bulletType: 'bullet:laser',
      damageType: 'kinetic',
      category: 'laser',
    },
    direction: new Vector3(0, 0, -1),
  } as unknown as ProjectileEntity;
}

describe('directional shields', () => {
  it('enables 4-quadrant shields only for capital hulls (destroyer, carrier)', () => {
    expect(isDirectionalShieldHull('destroyer')).toBe(true);
    expect(isDirectionalShieldHull('carrier')).toBe(true);
    expect(isDirectionalShieldHull('fighter')).toBe(false);
    expect(isDirectionalShieldHull('corvette')).toBe(false);
    expect(isDirectionalShieldHull('frigate')).toBe(false);

    const destroyerArcs = createDirectionalShields('destroyer', 400);
    expect(destroyerArcs).toEqual({
      fore: 100,
      aft: 100,
      port: 100,
      starboard: 100,
      maxPerArc: 100,
    });
    expect(sumShieldArcs(destroyerArcs!)).toBe(400);

    expect(createDirectionalShields('fighter', 100)).toBeUndefined();
    expect(createDirectionalShields('corvette', 100)).toBeUndefined();
    expect(createDirectionalShields('frigate', 100)).toBeUndefined();
  });

  it('resolves all 4 quadrants in ship-local space including rotated ships', () => {
    const origin = new Vector3(10, 5, -20);
    const identity = new Quaternion();

    expect(resolveHitShieldArc(origin, identity, new Vector3(10, 5, -10))).toBe('fore');
    expect(resolveHitShieldArc(origin, identity, new Vector3(10, 5, -30))).toBe('aft');
    expect(resolveHitShieldArc(origin, identity, new Vector3(0, 5, -20))).toBe('port');
    expect(resolveHitShieldArc(origin, identity, new Vector3(20, 5, -20))).toBe('starboard');

    // Diagonal tie-breaker: |z| >= |x| favors fore/aft
    expect(resolveHitShieldArc(origin, identity, new Vector3(15, 5, -15))).toBe('fore');

    // Rotate ship +90 deg around Y: local +Z points to world +X, local +X points to world -Z
    const yaw90 = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2);
    expect(resolveHitShieldArc(origin, yaw90, new Vector3(20, 5, -20))).toBe('fore');
    expect(resolveHitShieldArc(origin, yaw90, new Vector3(0, 5, -20))).toBe('aft');
    expect(resolveHitShieldArc(origin, yaw90, new Vector3(10, 5, -10))).toBe('port');
    expect(resolveHitShieldArc(origin, yaw90, new Vector3(10, 5, -30))).toBe('starboard');
  });

  it('absorbs damage from the hit arc only and returns overflow when depleted', () => {
    const arcs = createDirectionalShields('carrier', 400)!;
    const hit1 = applyDirectionalShieldDamage(arcs, 'fore', 60);
    expect(hit1).toEqual({ absorbed: 60, overflow: 0, remainingArc: 40 });
    expect(arcs.aft).toBe(100);
    expect(arcs.port).toBe(100);
    expect(arcs.starboard).toBe(100);

    const hit2 = applyDirectionalShieldDamage(arcs, 'fore', 90);
    expect(hit2).toEqual({ absorbed: 40, overflow: 50, remainingArc: 0 });
    expect(sumShieldArcs(arcs)).toBe(300);
  });

  it('allows flanking a depleted arc to deal hull damage while other arcs stay charged', () => {
    const state = createMockGameState();
    const destroyer = makeShip(1, 'destroyer', {
      hp: 1000,
      shield: 400,
      maxShield: 400,
      armor: 0,
    });
    const ships = [destroyer];
    const shipsById = new Map<number, ShipEntity>([[destroyer.id, destroyer]]);
    const buffers = getDamageBuffers(state);

    // First hit from the front (+Z): kinetic has 0.8x vs shields, so 125 deals 100 shield damage
    const frontHit1 = makeProjectile(101, new Vector3(0, 0, 10), 125);
    const out1 = applyProjectileDamage(state, frontHit1, destroyer, ships, shipsById, buffers);
    expect(out1.hullDamage).toBe(0);
    const arcs = getShipShieldArcs(destroyer)!;
    expect(arcs.fore).toBe(0);
    expect(arcs.aft).toBe(100);
    expect(arcs.port).toBe(100);
    expect(arcs.starboard).toBe(100);
    expect(destroyer.ship.shield).toBe(300);

    // Second hit on the depleted fore arc deals full hull damage with no shield ripple
    const ripplesBefore = destroyer.shieldRipples?.length ?? 0;
    const frontHit2 = makeProjectile(102, new Vector3(0, 0, 10), 50);
    const out2 = applyProjectileDamage(state, frontHit2, destroyer, ships, shipsById, buffers);
    expect(out2.hullDamage).toBeGreaterThan(0);
    expect(destroyer.ship.hp).toBeLessThan(1000);
    expect(destroyer.shieldRipples?.length ?? 0).toBe(ripplesBefore);
    expect(destroyer.ship.shield).toBe(300);

    // Flanking hit on port (-X) is absorbed by port shield
    const hpBeforePortHit = destroyer.ship.hp;
    const portHit = makeProjectile(103, new Vector3(-10, 0, 0), 50);
    const out3 = applyProjectileDamage(state, portHit, destroyer, ships, shipsById, buffers);
    expect(out3.hullDamage).toBe(0);
    expect(destroyer.ship.hp).toBe(hpBeforePortHit);
    expect(arcs.port).toBe(60);
    expect(destroyer.ship.shield).toBe(260);
  });

  it('keeps light hulls as a single shield pool', () => {
    const state = createMockGameState();
    const fighter = makeShip(2, 'fighter', {
      hp: 100,
      shield: 100,
      maxShield: 100,
      shieldRegen: 10,
      armor: 0,
    });
    const ships = [fighter];
    const shipsById = new Map<number, ShipEntity>([[fighter.id, fighter]]);
    const buffers = getDamageBuffers(state);

    const hit = makeProjectile(201, new Vector3(0, 0, 10), 50);
    applyProjectileDamage(state, hit, fighter, ships, shipsById, buffers);

    expect(getShipShieldArcs(fighter)).toBeUndefined();
    expect(fighter.ship.shield).toBe(60);

    updateShipLifecycle(state, fighter, 1.0);
    expect(getShipShieldArcs(fighter)).toBeUndefined();
    expect(fighter.ship.shield).toBe(70);
  });

  it('regenerates damaged arcs evenly and rolls over surplus without exceeding maxPerArc', () => {
    const arcs = createDirectionalShields('destroyer', 400)!;
    arcs.fore = 20; // deficit 80
    arcs.port = 90; // deficit 10
    // aft and starboard are full at 100

    const total = regenDirectionalShields(arcs, 30);
    // 30 split across fore & port = 15 each; port caps at 100 (+10), surplus 5 goes to fore (+20)
    expect(arcs.port).toBe(100);
    expect(arcs.fore).toBe(40);
    expect(arcs.aft).toBe(100);
    expect(arcs.starboard).toBe(100);
    expect(total).toBe(340);

    // Over-regen clamps all arcs at maxPerArc
    const fullTotal = regenDirectionalShields(arcs, 500);
    expect(arcs.fore).toBe(100);
    expect(fullTotal).toBe(400);
  });

  it('syncs capital hull shield regeneration in updateShipLifecycle', () => {
    const state = createMockGameState();
    const carrier = makeShip(3, 'carrier', {
      hp: 2000,
      shield: 400,
      maxShield: 400,
      shieldRegen: 20,
    });
    const arcs = ensureShipShieldArcs(carrier)!;
    applyDirectionalShieldDamage(arcs, 'aft', 80);
    carrier.ship.shield = sumShieldArcs(arcs);
    expect(carrier.ship.shield).toBe(320);

    updateShipLifecycle(state, carrier, 1.5); // +30 regen
    expect(arcs.aft).toBe(50);
    expect(carrier.ship.shield).toBe(350);
  });

  it('is deterministic across repeated identical runs', () => {
    const runScenario = () => {
      const arcs = createDirectionalShields('destroyer', 400)!;
      const d1 = applyDirectionalShieldDamage(arcs, 'fore', 75);
      const d2 = applyDirectionalShieldDamage(arcs, 'port', 120);
      const totalAfterRegen = regenDirectionalShields(arcs, 45);
      return { arcs, d1, d2, totalAfterRegen };
    };

    expect(runScenario()).toEqual(runScenario());
  });
});
