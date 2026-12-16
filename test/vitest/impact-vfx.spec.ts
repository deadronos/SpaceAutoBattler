import { describe, expect, it } from 'vite-plus/test';
import { Vector3, Quaternion } from 'three';
import {
  IMPACT_VFX_PROFILES,
  computeScaledParticleCount,
  getImpactVfxProfile,
  resolveImpactVfxBudget,
} from '../../src/config/impactVfx.js';
import {
  IMPACT_VFX_RING_CAPACITY,
  type ImpactVfxEvent,
  clearImpactVfxEvents,
  drainImpactVfxEvents,
  peekImpactVfxEventCount,
  recordImpactVfxEvent,
} from '../../src/game/impactEvents.js';
import {
  applyProjectileDamage,
  getDamageBuffers,
} from '../../src/game/systems/projectileDamage.js';
import {
  CAPITAL_KILL_TRAUMA_CARRIER,
  CAPITAL_KILL_TRAUMA_DESTROYER,
  TRAUMA_DISTANCE_FAR,
  TRAUMA_DISTANCE_NEAR,
  computeCapitalKillTrauma,
} from '../../src/renderer/cameraRig/shake.js';
import type { DamageType, ProjectileEntity } from '../../src/types/index.js';
import { SeededRng } from '../../src/utils/rng.js';
import { createTestGameState, createTestShip } from './helpers/fixtures.js';

function createTestProjectile(
  id: number,
  damageType: DamageType,
  damage: number,
  position: Vector3,
): ProjectileEntity {
  return {
    id,
    transform: {
      position: position.clone(),
      rotation: new Quaternion(),
      scale: 1,
    },
    projectile: {
      team: 'blue',
      damage,
      damageType,
      speed: 100,
      ttl: 2,
      maxTtl: 2,
      bulletType: `bullet:${damageType}`,
      sourceId: 1,
    },
  } as unknown as ProjectileEntity;
}

describe('impact VFX profiles and quality scaling', () => {
  it('defines distinct profiles for all four damage types', () => {
    const types: DamageType[] = ['kinetic', 'plasma', 'ion', 'explosive'];
    const kinds = new Set(types.map((t) => IMPACT_VFX_PROFILES[t].kind));
    const colors = new Set(types.map((t) => IMPACT_VFX_PROFILES[t].baseColor));

    expect(kinds.size).toBe(4);
    expect(colors.size).toBe(4);
    expect(getImpactVfxProfile('kinetic').kind).toBe('spark-burst');
    expect(getImpactVfxProfile('plasma').kind).toBe('molten-splash');
    expect(getImpactVfxProfile('ion').kind).toBe('electric-arc');
    expect(getImpactVfxProfile('explosive').kind).toBe('shock-ring');

    for (const type of types) {
      const profile = getImpactVfxProfile(type);
      expect(profile.particleCount).toBeGreaterThan(0);
      expect(profile.duration).toBeGreaterThan(0);
      expect(profile.speed).toBeGreaterThan(0);
      expect(profile.emissiveBoost).toBeGreaterThan(1);
    }
  });

  it('scales particle budgets monotonically across low, medium, and high tiers', () => {
    const low = resolveImpactVfxBudget('low');
    const medium = resolveImpactVfxBudget('medium');
    const high = resolveImpactVfxBudget('high');
    const fallback = resolveImpactVfxBudget(undefined);

    expect(low.maxParticles).toBeLessThan(medium.maxParticles);
    expect(medium.maxParticles).toBeLessThan(high.maxParticles);
    expect(low.maxEventsPerFrame).toBeLessThan(medium.maxEventsPerFrame);
    expect(medium.maxEventsPerFrame).toBeLessThan(high.maxEventsPerFrame);
    expect(low.particleScale).toBeLessThan(medium.particleScale);
    expect(medium.particleScale).toBeLessThan(high.particleScale);
    expect(fallback).toEqual(high);

    const explosive = getImpactVfxProfile('explosive');
    expect(computeScaledParticleCount(explosive, low)).toBeLessThan(
      computeScaledParticleCount(explosive, medium),
    );
    expect(computeScaledParticleCount(explosive, medium)).toBeLessThan(
      computeScaledParticleCount(explosive, high),
    );
  });
});

describe('impact events ring buffer', () => {
  it('records, drains in FIFO order, and clears per-GameState without leaking across states', () => {
    const stateA = createTestGameState();
    const stateB = createTestGameState();
    const pos = new Vector3(10, 20, 30);

    recordImpactVfxEvent(stateA, {
      position: pos,
      damageType: 'kinetic',
      shieldHit: false,
      damage: 15,
      targetHull: 'fighter',
    });
    pos.set(99, 99, 99);

    recordImpactVfxEvent(stateA, {
      position: pos,
      damageType: 'ion',
      shieldHit: true,
      damage: 40,
      targetHull: 'destroyer',
    });

    expect(peekImpactVfxEventCount(stateA)).toBe(2);
    expect(peekImpactVfxEventCount(stateB)).toBe(0);

    const reusable: ImpactVfxEvent[] = [];
    const drained = drainImpactVfxEvents(stateA, reusable);
    expect(drained).toBe(reusable);
    expect(drained).toHaveLength(2);
    expect(drained[0]!.damageType).toBe('kinetic');
    expect(drained[0]!.position).toEqual({ x: 10, y: 20, z: 30 });
    expect(drained[0]!.shieldHit).toBe(false);
    expect(drained[1]!.damageType).toBe('ion');
    expect(drained[1]!.position).toEqual({ x: 99, y: 99, z: 99 });
    expect(drained[1]!.shieldHit).toBe(true);
    expect(drained[1]!.targetHull).toBe('destroyer');

    expect(peekImpactVfxEventCount(stateA)).toBe(0);
    expect(drainImpactVfxEvents(stateA)).toEqual([]);

    recordImpactVfxEvent(stateB, {
      position: { x: 1, y: 2, z: 3 },
      damageType: 'plasma',
      shieldHit: false,
      damage: 25,
      targetHull: 'frigate',
    });
    clearImpactVfxEvents(stateB);
    expect(peekImpactVfxEventCount(stateB)).toBe(0);
    expect(drainImpactVfxEvents(stateB)).toEqual([]);
  });

  it('caps at IMPACT_VFX_RING_CAPACITY and overwrites the oldest events', () => {
    const state = createTestGameState();
    const total = IMPACT_VFX_RING_CAPACITY + 10;

    for (let i = 0; i < total; i += 1) {
      recordImpactVfxEvent(state, {
        position: { x: i, y: 0, z: 0 },
        damageType: 'explosive',
        shieldHit: false,
        damage: i + 1,
        targetHull: 'corvette',
      });
    }

    expect(peekImpactVfxEventCount(state)).toBe(IMPACT_VFX_RING_CAPACITY);
    const drained = drainImpactVfxEvents(state);
    expect(drained).toHaveLength(IMPACT_VFX_RING_CAPACITY);
    expect(drained[0]!.position.x).toBe(10);
    expect(drained[drained.length - 1]!.position.x).toBe(total - 1);
  });

  it('produces deterministic event ids and seeds without advancing state.rng', () => {
    const state1 = createTestGameState({ rng: new SeededRng(42) });
    const state2 = createTestGameState({ rng: new SeededRng(42) });
    state1.time = 12.5;
    state2.time = 12.5;

    const rngBefore1 = state1.rng.next();
    const rngBefore2 = state2.rng.next();
    expect(rngBefore1).toBe(rngBefore2);

    const e1 = recordImpactVfxEvent(state1, {
      position: { x: 4.5, y: -2.25, z: 8.75 },
      damageType: 'plasma',
      shieldHit: true,
      damage: 33,
      targetHull: 'carrier',
    });
    const e2 = recordImpactVfxEvent(state2, {
      position: { x: 4.5, y: -2.25, z: 8.75 },
      damageType: 'plasma',
      shieldHit: true,
      damage: 33,
      targetHull: 'carrier',
    });

    expect(e1.id).toBe(e2.id);
    expect(e1.seed).toBe(e2.seed);
    expect(state1.rng.next()).toBe(state2.rng.next());
  });

  it('records impact VFX events from applyProjectileDamage with shieldHit detection', () => {
    const state = createTestGameState();
    const shieldedShip = createTestShip(10, 'red', new Vector3(0, 0, 0));
    shieldedShip.ship.hull = 'frigate';
    shieldedShip.ship.shield = 100;
    shieldedShip.ship.maxShield = 100;
    shieldedShip.ship.hp = 200;
    shieldedShip.ship.maxHp = 200;

    const unshieldedShip = createTestShip(11, 'red', new Vector3(50, 0, 0));
    unshieldedShip.ship.hull = 'destroyer';
    unshieldedShip.ship.shield = 0;
    unshieldedShip.ship.maxShield = 100;
    unshieldedShip.ship.hp = 300;
    unshieldedShip.ship.maxHp = 300;

    const ships = [shieldedShip, unshieldedShip];
    const shipsById = new Map(ships.map((s) => [s.id, s]));
    const buffers = getDamageBuffers(state);

    const ionProj = createTestProjectile(100, 'ion', 25, new Vector3(1, 2, 3));
    applyProjectileDamage(state, ionProj, shieldedShip, ships, shipsById, buffers);

    const kineticProj = createTestProjectile(101, 'kinetic', 30, new Vector3(49, 1, -2));
    applyProjectileDamage(state, kineticProj, unshieldedShip, ships, shipsById, buffers);

    const events = drainImpactVfxEvents(state);
    expect(events).toHaveLength(2);
    expect(events[0]!.damageType).toBe('ion');
    expect(events[0]!.shieldHit).toBe(true);
    expect(events[0]!.targetHull).toBe('frigate');
    expect(events[0]!.position).toEqual({ x: 1, y: 2, z: 3 });

    expect(events[1]!.damageType).toBe('kinetic');
    expect(events[1]!.shieldHit).toBe(false);
    expect(events[1]!.targetHull).toBe('destroyer');
    expect(events[1]!.position).toEqual({ x: 49, y: 1, z: -2 });
  });
});

describe('capital kill trauma scaling', () => {
  it('differentiates destroyer and carrier kills and returns 0 for non-capital hulls', () => {
    expect(computeCapitalKillTrauma('fighter')).toBe(0);
    expect(computeCapitalKillTrauma('corvette')).toBe(0);
    expect(computeCapitalKillTrauma('frigate')).toBe(0);

    expect(computeCapitalKillTrauma('destroyer')).toBe(CAPITAL_KILL_TRAUMA_DESTROYER);
    expect(computeCapitalKillTrauma('carrier')).toBe(CAPITAL_KILL_TRAUMA_CARRIER);
    expect(CAPITAL_KILL_TRAUMA_CARRIER).toBeGreaterThan(CAPITAL_KILL_TRAUMA_DESTROYER);
  });

  it('attenuates capital kill trauma by distance', () => {
    const near = computeCapitalKillTrauma('carrier', TRAUMA_DISTANCE_NEAR);
    const mid = computeCapitalKillTrauma(
      'carrier',
      (TRAUMA_DISTANCE_NEAR + TRAUMA_DISTANCE_FAR) / 2,
    );
    const far = computeCapitalKillTrauma('carrier', TRAUMA_DISTANCE_FAR);

    expect(near).toBe(CAPITAL_KILL_TRAUMA_CARRIER);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(near);
    expect(far).toBe(0);
  });
});
