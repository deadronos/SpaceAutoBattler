import { describe, expect, it } from 'vite-plus/test';
import { Vector3, Quaternion } from 'three';
import {
  DEFAULT_DATALINK_LATENCY_SECONDS,
  HULL_SENSOR_SIGNATURES,
  MIN_SUBSYSTEM_SENSOR_MULTIPLIER,
  clearDatalinkState,
  computeEffectiveDetectionRange,
  computeHullSignature,
  computeSubsystemSensorMultiplier,
  getRelayedContacts,
  publishDatalinkContact,
} from '../../src/game/systems/sensorDepth.js';
import { ensureSensorState, updateSensorSystem } from '../../src/game/systems/sensors.js';
import { createDefaultDoctrineState } from '../../src/game/aiDoctrine.js';
import { createDefaultMetrics } from '../../src/game/metrics.js';
import { createSubsystems } from '../../src/game/subsystems.js';
import type { GameState, ShipEntity, ShipHull } from '../../src/types/index.js';

function createMinimalState(): GameState {
  return {
    ai: {
      enabled: true,
      tickInterval: 0.1,
      maxPerTick: 30,
      accumulator: 0,
      tickIndex: 0,
      cursor: 0,
      slices: 1,
      assignments: { escorts: new Map() },
      metrics: createDefaultMetrics(),
      doctrine: createDefaultDoctrineState(),
    },
    blackboard: {
      tickIndex: 0,
      teamPosture: { blue: 'hold', red: 'hold' },
      allyCentroid: { blue: new Vector3(), red: new Vector3() },
      nearestEnemy: new Map(),
      threatToVip: new Map(),
      tmpVectors: [],
      strengthRatio: { blue: 1, red: 1 },
      teamPriority: { blue: [], red: [] },
      priorityIndex: { blue: new Map(), red: new Map() },
      focusFire: { blue: new Map(), red: new Map() },
      visibleEnemies: { blue: new Map(), red: new Map() },
      teamCounts: { blue: 0, red: 0 },
    },
    match: { phase: 'active', winner: null, endedAtTick: null, hasCombatants: false },
    sensors: {
      lastUpdateTick: -1,
      visibilityByTeam: { blue: new Map(), red: new Map() },
      decayRate: 0.65,
      threshold: 0.18,
      staleDecay: 0.55,
    },
    queries: { ships: { entities: [] }, projectiles: { entities: [] }, turrets: { entities: [] } },
    world: {} as never,
    physicsWorld: {} as never,
    eventQueue: {} as never,
    colliderLookup: new Map(),
    shipById: new Map(),
    rapier: {} as never,
    nextEntityId: 1,
    nextExplosionId: 1,
    time: 0,
    rng: {} as never,
    paused: false,
    timeScale: 1,
    simulation: {
      step: 1 / 20,
      accumulator: 0,
      maxSubSteps: 5,
      profileSubsystems: false,
      profileSampleRate: 1,
      enableSubsystemGuards: true,
      alpha: 0,
      lastTickIndex: 0,
      lastTickStart: 0,
      lastTickDuration: 1 / 20,
      deferredMutations: [],
      postStepMutations: [],
      rapierDiagnostics: {
        deferredMutationFailures: 0,
        guardTrips: 0,
        lastFailureTick: -1,
        lastGuardTick: -1,
        lastDeferredMutationError: undefined,
        stepPanics: 0,
        lastStepPanicTick: -1,
        lastStepPanicTime: 0,
        lastStepPanicDelta: 0,
        lastStepPanicMessage: undefined,
        lastStepPanicStack: undefined,
        lastStepPanicTimestamp: 0,
        subsystemFailures: 0,
        lastSubsystemFailureTick: -1,
        lastSubsystemFailureMessage: undefined,
        lastSubsystemFailureStack: undefined,
        lastSubsystemFailureTimestamp: 0,
      },
      subsystemTimings: {
        durations: {},
        lastTickIndex: -1,
        lastTickTime: 0,
      },
    },
    uiFlags: { hudHealthBars: false },
    explosions: [],
    explosionPool: [],
    progressionEvents: new Map(),
  } as GameState;
}

function createTestShip(id: number, team: 'blue' | 'red', hull: ShipHull = 'frigate'): ShipEntity {
  return {
    id,
    rigidBody: {} as never,
    collider: {} as never,
    transform: {
      position: new Vector3(),
      rotation: new Quaternion(),
      scale: 1,
    },
    ship: {
      team,
      hull,
      hp: 100,
      maxHp: 100,
      shield: 0,
      maxShield: 0,
      shieldRegen: 0,
      cooldown: 0,
      fireRate: 1,
      damage: 10,
      projectileSpeed: 40,
      range: 220,
      speed: 20,
      bulletType: 'test',
      velocity: new Vector3(),
      angularVelocity: new Vector3(),
      lateralAcceleration: 0,
      motion: {
        mass: 1,
        maxSpeed: 20,
        linearAcceleration: 10,
        linearDamping: 1,
        maxTurnRate: Math.PI,
        angularAcceleration: Math.PI,
        angularDamping: 1,
      },
      sensor: { detectionRange: 600, trackingRange: 720, coneAngle: Math.PI * 0.8, falloff: 0.6 },
      stealth: 0,
      sensorSignature: 1,
      xp: 0,
      level: 1,
      xpToNext: 1,
      damageType: 'kinetic',
      levelBonuses: {} as never,
      subsystems: createSubsystems(100),
      armor: 0,
    },
  } as ShipEntity;
}

describe('sensorDepth', () => {
  describe('hull signature scaling', () => {
    it('defines monotonic hull baseline signatures from fighter to carrier', () => {
      expect(HULL_SENSOR_SIGNATURES).toEqual({
        fighter: 0.72,
        corvette: 0.88,
        frigate: 1.0,
        destroyer: 1.25,
        carrier: 1.45,
      });

      expect(computeHullSignature('fighter')).toBeLessThan(computeHullSignature('corvette'));
      expect(computeHullSignature('corvette')).toBeLessThan(computeHullSignature('frigate'));
      expect(computeHullSignature('frigate')).toBeLessThan(computeHullSignature('destroyer'));
      expect(computeHullSignature('destroyer')).toBeLessThan(computeHullSignature('carrier'));
    });

    it('combines hull baseline with explicit sensorSignature overrides', () => {
      expect(computeHullSignature('frigate', 1.0)).toBeCloseTo(1.0, 5);
      expect(computeHullSignature('carrier', 1.2)).toBeCloseTo(1.45 * 1.2, 5);
      expect(computeHullSignature('fighter', 0.5)).toBeCloseTo(0.72 * 0.5, 5);
      expect(computeHullSignature('fighter', 0)).toBeGreaterThanOrEqual(0.1);
    });

    it('detects carriers at longer effective range than fighters', () => {
      const subsystems = createSubsystems(100);
      const fighterRange = computeEffectiveDetectionRange(600, 'fighter', 1, 0, subsystems);
      const carrierRange = computeEffectiveDetectionRange(600, 'carrier', 1, 0, subsystems);
      expect(carrierRange).toBeGreaterThan(fighterRange);
    });

    it('detects enemy carriers when enemy fighters at the same borderline distance stay hidden', () => {
      const state = createMinimalState();
      ensureSensorState(state);
      const observer = createTestShip(1, 'blue', 'frigate');
      const enemyFighter = createTestShip(2, 'red', 'fighter');
      const enemyCarrier = createTestShip(3, 'red', 'carrier');

      observer.transform.position.set(0, 0, 0);
      // Distance inside trackingRange (720) where falloff + fighter signature falls below threshold
      enemyFighter.transform.position.set(0, 0, 680);
      enemyCarrier.transform.position.set(0, 0, 680);

      updateSensorSystem(state, [observer, enemyFighter, enemyCarrier]);

      expect(state.blackboard.visibleEnemies?.blue.has(enemyCarrier.id)).toBe(true);
      expect(state.blackboard.visibleEnemies?.blue.has(enemyFighter.id)).toBe(false);
    });
  });

  describe('subsystem sensor degradation', () => {
    it('returns 1.0 for healthy or absent subsystems', () => {
      expect(computeSubsystemSensorMultiplier(undefined)).toBe(1.0);
      expect(computeSubsystemSensorMultiplier(null)).toBe(1.0);
      expect(computeSubsystemSensorMultiplier({})).toBe(1.0);
      expect(computeSubsystemSensorMultiplier(createSubsystems(100))).toBe(1.0);
    });

    it('degrades smoothly with subsystem damage and enforces the minimum floor', () => {
      const subs = createSubsystems(100);
      subs.weapons.hp = subs.weapons.maxHp * 0.4;
      subs.weapons.status = 'damaged';
      const partialMult = computeSubsystemSensorMultiplier(subs);
      expect(partialMult).toBeLessThan(1.0);
      expect(partialMult).toBeGreaterThan(MIN_SUBSYSTEM_SENSOR_MULTIPLIER);

      subs.engine.hp = 0;
      subs.engine.status = 'offline';
      subs.weapons.hp = 0;
      subs.weapons.status = 'offline';
      subs.shields.hp = 0;
      subs.shields.status = 'offline';
      const offlineMult = computeSubsystemSensorMultiplier(subs);
      expect(offlineMult).toBeCloseTo(MIN_SUBSYSTEM_SENSOR_MULTIPLIER, 5);
    });

    it('reduces long-range detection when observer subsystems are offline without blinding point-blank', () => {
      const healthyState = createMinimalState();
      ensureSensorState(healthyState);
      const healthyObserver = createTestShip(10, 'blue', 'frigate');
      const targetFar = createTestShip(11, 'red', 'frigate');
      targetFar.transform.position.set(0, 0, 400);
      updateSensorSystem(healthyState, [healthyObserver, targetFar]);
      expect(healthyState.blackboard.visibleEnemies?.blue.has(targetFar.id)).toBe(true);

      const damagedState = createMinimalState();
      ensureSensorState(damagedState);
      const damagedObserver = createTestShip(12, 'blue', 'frigate');
      for (const sub of Object.values(damagedObserver.ship.subsystems)) {
        sub.hp = 0;
        sub.status = 'offline';
      }
      const targetFar2 = createTestShip(13, 'red', 'frigate');
      targetFar2.transform.position.set(0, 0, 400);
      const targetPointBlank = createTestShip(14, 'red', 'frigate');
      targetPointBlank.transform.position.set(0, 0, 100);

      updateSensorSystem(damagedState, [damagedObserver, targetFar2, targetPointBlank]);
      expect(damagedState.blackboard.visibleEnemies?.blue.has(targetFar2.id)).toBe(false);
      expect(damagedState.blackboard.visibleEnemies?.blue.has(targetPointBlank.id)).toBe(true);
    });
  });

  describe('datalink relay queue', () => {
    it('buffers contacts until latency expires, sorts deterministically, and clears cleanly', () => {
      const stateA = createMinimalState();
      const stateB = createMinimalState();

      publishDatalinkContact(stateA, {
        team: 'blue',
        targetId: 20,
        sourceId: 1,
        strength: 0.9,
        occluded: false,
        distance: 420,
        publishedAtTime: 1.0,
        observedTick: 20,
      });
      publishDatalinkContact(stateA, {
        team: 'blue',
        targetId: 10,
        sourceId: 2,
        strength: 0.75,
        occluded: true,
        distance: 510,
        publishedAtTime: 1.0,
        observedTick: 20,
      });

      // Before default latency (0.35s) elapses
      expect(getRelayedContacts(stateA, 'blue', 1.2)).toEqual([]);
      // Exactly at expiry
      const relayed = getRelayedContacts(stateA, 'blue', 1.0 + DEFAULT_DATALINK_LATENCY_SECONDS);
      expect(relayed.map((c) => c.targetId)).toEqual([10, 20]);
      // Other team and other GameState remain isolated
      expect(getRelayedContacts(stateA, 'red', 2.0)).toEqual([]);
      expect(getRelayedContacts(stateB, 'blue', 2.0)).toEqual([]);

      clearDatalinkState(stateA);
      expect(getRelayedContacts(stateA, 'blue', 2.0)).toEqual([]);
    });

    it('is deterministic across identical inputs', () => {
      const subs = createSubsystems(100);
      subs.engine.hp = 15;
      subs.engine.status = 'damaged';

      const first = computeEffectiveDetectionRange(600, 'destroyer', 1.5, 0.2, subs);
      const second = computeEffectiveDetectionRange(600, 'destroyer', 1.5, 0.2, subs);
      expect(first).toBe(second);
    });
  });
});
