import { describe, expect, it } from 'vitest';
import { Quaternion, Vector3 } from 'three';
import {
  computeDebrisScaleFade,
  computeEmberIntensity,
  createCapitalDebrisPool,
  isCapitalHull,
  resetCapitalDebrisPool,
  spawnCapitalDebrisFromExplosion,
  stepCapitalDebrisPool,
  type CapitalExplosionInput,
} from '../../src/components/debris/capitalDebrisPool.js';
import {
  computeVentParticleVisuals,
  createSubsystemVentPool,
  getSubsystemVentParams,
  getSubsystemVentRate,
  resetSubsystemVentPool,
  shouldEmitVenting,
  stepSubsystemVentPool,
  type VentShipInput,
} from '../../src/renderer/subsystemVentMath.js';
import type { ShipHull, Subsystem } from '../../src/types/index.js';

function makeExplosion(id: number, hull: ShipHull, startTime = 1): CapitalExplosionInput {
  return {
    id,
    seed: 100 + id,
    hull,
    position: new Vector3(id * 10, 0, -id * 5),
    radius: hull === 'carrier' ? 12 : 8,
    startTime,
    palette: {
      flash: '#ffffff',
      shockwave: '#ffaa66',
      fireballHot: '#ff6622',
      smoke: '#333333',
    },
  };
}

function makeSubsystem(status: Subsystem['status']): Subsystem {
  return {
    hp: status === 'online' ? 100 : status === 'damaged' ? 40 : 10,
    maxHp: 100,
    status,
    repairRate: 5,
  };
}

function makeShip(
  id: number,
  opts: {
    hp?: number;
    engine?: Subsystem['status'];
    weapons?: Subsystem['status'];
    shields?: Subsystem['status'];
  } = {},
): VentShipInput {
  return {
    id,
    transform: {
      position: new Vector3(id * 5, 0, 0),
      rotation: new Quaternion(),
      scale: 2,
    },
    ship: {
      hp: opts.hp ?? 100,
      subsystems: {
        engine: makeSubsystem(opts.engine ?? 'online'),
        weapons: makeSubsystem(opts.weapons ?? 'online'),
        shields: makeSubsystem(opts.shields ?? 'online'),
      },
    },
  };
}

describe('capitalDebrisPool', () => {
  it('identifies capital hulls and spawns fragments only for destroyer and carrier', () => {
    expect(isCapitalHull('destroyer')).toBe(true);
    expect(isCapitalHull('carrier')).toBe(true);
    expect(isCapitalHull('fighter')).toBe(false);
    expect(isCapitalHull('corvette')).toBe(false);
    expect(isCapitalHull('frigate')).toBe(false);

    const pool = createCapitalDebrisPool(32);
    expect(spawnCapitalDebrisFromExplosion(pool, makeExplosion(1, 'fighter'))).toBe(0);
    expect(spawnCapitalDebrisFromExplosion(pool, makeExplosion(2, 'frigate'))).toBe(0);
    expect(pool.activeCount).toBe(0);

    const destroyerCount = spawnCapitalDebrisFromExplosion(pool, makeExplosion(3, 'destroyer'));
    expect(destroyerCount).toBe(8);
    expect(pool.activeCount).toBe(8);

    const carrierCount = spawnCapitalDebrisFromExplosion(pool, makeExplosion(4, 'carrier'));
    expect(carrierCount).toBe(12);
    expect(pool.activeCount).toBe(20);
  });

  it('caps active debris fragments at pool capacity', () => {
    const capacity = 10;
    const pool = createCapitalDebrisPool(capacity);
    const explosions = [
      makeExplosion(1, 'destroyer', 1),
      makeExplosion(2, 'carrier', 1.2),
      makeExplosion(3, 'carrier', 1.5),
    ];

    const active = stepCapitalDebrisPool(pool, 2, 0.016, explosions);
    expect(active).toBe(capacity);
    expect(pool.activeCount).toBe(capacity);
    expect(pool.fragments.filter((f) => f.active).length).toBe(capacity);
  });

  it('deduplicates explosion IDs across frames and fades ember intensity over lifetime', () => {
    const pool = createCapitalDebrisPool(16);
    const explosions = [makeExplosion(10, 'destroyer', 1)];

    stepCapitalDebrisPool(pool, 1.0, 0.016, explosions);
    expect(pool.activeCount).toBe(8);

    // Calling again with the same explosion ID should not spawn duplicate fragments
    stepCapitalDebrisPool(pool, 1.1, 0.1, explosions);
    expect(pool.activeCount).toBe(8);

    const firstActive = pool.fragments.find((f) => f.active)!;
    const initialEmber = firstActive.emberIntensity;
    const initialAngle = firstActive.angle;
    expect(initialEmber).toBeGreaterThan(0.9);
    expect(initialEmber).toBeLessThanOrEqual(1);

    // Advance several seconds: fragments should tumble and ember intensity should fade
    stepCapitalDebrisPool(pool, 4.0, 2.9, explosions);
    expect(firstActive.emberIntensity).toBeLessThan(initialEmber);
    expect(firstActive.angle).not.toBe(initialAngle);

    // Advance past max lifetime: all fragments should expire cleanly
    stepCapitalDebrisPool(pool, 15.0, 11.0, explosions);
    expect(pool.activeCount).toBe(0);
    expect(computeEmberIntensity(0, 5)).toBe(1);
    expect(computeEmberIntensity(2.5, 5)).toBeCloseTo(0.25, 5);
    expect(computeEmberIntensity(5, 5)).toBe(0);
    expect(computeDebrisScaleFade(3.75, 5)).toBe(1);
    expect(computeDebrisScaleFade(5, 5)).toBe(0);
  });

  it('resets cleanly when state.time resets (resetGame)', () => {
    const pool = createCapitalDebrisPool(16);
    const explosions = [makeExplosion(1, 'carrier', 5)];

    stepCapitalDebrisPool(pool, 5.5, 0.1, explosions);
    expect(pool.activeCount).toBe(12);
    expect(pool.seenExplosionIds.has(1)).toBe(true);

    // Simulate resetGame(): time drops back to 0
    stepCapitalDebrisPool(pool, 0, 0.016, []);
    expect(pool.activeCount).toBe(0);
    expect(pool.seenExplosionIds.size).toBe(0);

    // A new match can reuse explosion id 1
    stepCapitalDebrisPool(pool, 1.0, 0.016, [makeExplosion(1, 'destroyer', 1)]);
    expect(pool.activeCount).toBe(8);

    resetCapitalDebrisPool(pool);
    expect(pool.activeCount).toBe(0);
  });
});

describe('subsystemVentMath', () => {
  it('enforces emission thresholds for online vs damaged vs offline subsystems', () => {
    expect(getSubsystemVentRate('online')).toBe(0);
    expect(getSubsystemVentRate('damaged')).toBeGreaterThan(0);
    expect(getSubsystemVentRate('offline')).toBeGreaterThan(getSubsystemVentRate('damaged'));

    expect(getSubsystemVentParams('engine', 'online').rate).toBe(0);
    expect(getSubsystemVentParams('weapons', 'online').rate).toBe(0);
    expect(getSubsystemVentParams('engine', 'offline').intensity).toBeGreaterThan(
      getSubsystemVentParams('engine', 'damaged').intensity,
    );

    // Healthy living ship: no venting
    expect(shouldEmitVenting(makeShip(1).ship)).toBe(false);
    // Shields only damaged: does not trigger engine/weapons venting
    expect(shouldEmitVenting(makeShip(2, { shields: 'damaged' }).ship)).toBe(false);
    // Dead ship with damaged subsystems: no venting
    expect(shouldEmitVenting(makeShip(3, { hp: 0, engine: 'offline' }).ship)).toBe(false);
    // Living ship with damaged or offline engine/weapons: emits venting
    expect(shouldEmitVenting(makeShip(4, { engine: 'damaged' }).ship)).toBe(true);
    expect(shouldEmitVenting(makeShip(5, { weapons: 'offline' }).ship)).toBe(true);
  });

  it('emits localized venting particles only for damaged/offline ships and respects capacity', () => {
    const healthyShip = makeShip(1, { engine: 'online', weapons: 'online' });
    const pool = createSubsystemVentPool(24);

    stepSubsystemVentPool(pool, 1.0, 0.5, [healthyShip]);
    expect(pool.activeCount).toBe(0);

    const damagedShip = makeShip(2, { engine: 'damaged', weapons: 'online' });
    stepSubsystemVentPool(pool, 1.5, 0.5, [damagedShip]);
    const damagedCount = pool.activeCount;
    expect(damagedCount).toBeGreaterThan(0);

    // Offline subsystem emits at a higher rate than damaged
    const offlinePool = createSubsystemVentPool(64);
    const offlineShip = makeShip(3, { engine: 'offline', weapons: 'offline' });
    stepSubsystemVentPool(offlinePool, 1.5, 0.5, [offlineShip]);
    expect(offlinePool.activeCount).toBeGreaterThan(damagedCount);

    // Respects pool capacity cap
    const cappedPool = createSubsystemVentPool(5);
    stepSubsystemVentPool(cappedPool, 2.0, 1.0, [offlineShip]);
    expect(cappedPool.activeCount).toBeLessThanOrEqual(5);

    // Particles fade and expire over time
    const visualsStart = computeVentParticleVisuals(0, 1.0, 0.5, 1.0);
    const visualsEnd = computeVentParticleVisuals(1.0, 1.0, 0.5, 1.0);
    expect(visualsStart.alpha).toBeGreaterThan(visualsEnd.alpha);
    expect(visualsEnd.alpha).toBe(0);

    // Reset when time resets
    stepSubsystemVentPool(offlinePool, 0, 0.016, []);
    expect(offlinePool.activeCount).toBe(0);
    resetSubsystemVentPool(offlinePool);
    expect(offlinePool.activeCount).toBe(0);
  });
});
