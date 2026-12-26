import { describe, it, expect, beforeEach, afterEach } from 'vite-plus/test';
import {
  clearSimulationState,
  createGameState,
  destroyEntity,
  disposeGameState,
  launchCustomFleetBattle,
  requestReset,
  resetGame,
  spawnInitialFleets,
} from '../../src/game/state.js';
import { updateGame } from '../../src/game/systems.js';
import { getMatchObjectiveState } from '../../src/game/systems/matchModes.js';
import { CARRIER_LAUNCH_CONFIG } from '../../src/config/carriers.js';
import type { GameEntity, GameState } from '../../src/types/index.js';

describe('Rapier Reset Stability', () => {
  let state: GameState;

  beforeEach(async () => {
    state = await createGameState();
  });

  afterEach(() => {
    if (state) {
      disposeGameState(state);
    }
  });

  it('initializes SimulationClock with empty post-step queue', () => {
    expect(state.simulation.postStepMutations).toHaveLength(0);
  });

  it('requestReset enqueues a post-step mutation without executing immediately', () => {
    spawnInitialFleets(state);
    const initialEntityCount = state.world.entities.length;

    requestReset(state);

    expect(state.simulation.postStepMutations).toHaveLength(1);
    expect(state.world.entities.length).toBe(initialEntityCount);
  });

  it('drains the post-step queue after the physics step', () => {
    spawnInitialFleets(state);
    const initialEntityCount = state.world.entities.length;
    expect(initialEntityCount).toBeGreaterThan(0);

    requestReset(state);
    expect(state.simulation.postStepMutations).toHaveLength(1);

    updateGame(state, 1 / 60);

    expect(state.simulation.postStepMutations).toHaveLength(0);
    expect(state.world.entities.length).toBeGreaterThan(0);
  });

  it('coalesces multiple reset requests into a single queued operation', () => {
    spawnInitialFleets(state);

    requestReset(state);
    requestReset(state);
    requestReset(state);

    expect(state.simulation.postStepMutations).toHaveLength(1);

    updateGame(state, 1 / 60);

    expect(state.simulation.postStepMutations).toHaveLength(0);
  });

  it('direct resetGame clears any queued post-step resets', () => {
    spawnInitialFleets(state);
    requestReset(state);
    expect(state.simulation.postStepMutations).toHaveLength(1);

    resetGame(state);

    expect(state.simulation.postStepMutations).toHaveLength(0);
  });

  it('uses modern EventQueue initialization', () => {
    expect(state.eventQueue).toBeDefined();
    expect(typeof state.eventQueue.free).toBe('function');
  });

  it('resetGame clears interrupt state and reseeds RNG for deterministic fresh matches', () => {
    spawnInitialFleets(state);
    type SpawnSnapshotEntry = {
      team: string | null;
      hull: string | null;
      position: { x: number; y: number; z: number } | null;
    };
    const toSpawnSnapshot = () =>
      state.queries.ships.entities
        .map((entity: GameEntity): SpawnSnapshotEntry => ({
          team: entity.ship?.team ?? null,
          hull: entity.ship?.hull ?? null,
          position: entity.transform
            ? {
                x: entity.transform.position.x,
                y: entity.transform.position.y,
                z: entity.transform.position.z,
              }
            : null,
        }))
        .sort((a: SpawnSnapshotEntry, b: SpawnSnapshotEntry) => {
          const teamCompare = (a.team ?? '').localeCompare(b.team ?? '');
          if (teamCompare !== 0) return teamCompare;
          const hullCompare = (a.hull ?? '').localeCompare(b.hull ?? '');
          if (hullCompare !== 0) return hullCompare;
          const ax = a.position?.x ?? 0;
          const bx = b.position?.x ?? 0;
          if (ax !== bx) return ax - bx;
          const ay = a.position?.y ?? 0;
          const by = b.position?.y ?? 0;
          if (ay !== by) return ay - by;
          const az = a.position?.z ?? 0;
          const bz = b.position?.z ?? 0;
          return az - bz;
        });
    const initialSpawn = toSpawnSnapshot();

    state.ai.interrupts?.push({ shipId: 1, reason: 'manual', tick: 1 });
    state.ai.interruptState?.cooldownTick.set('manual:1', 10);
    state.ai.interruptState?.damageThisTick.set(1, 42);
    if (state.ai.interruptState) {
      state.ai.interruptState.lastDamageTick = 99;
      state.ai.interruptState.vipThreatAssignments.set(7, 3);
    }
    state.rng.next();
    state.rng.next();

    resetGame(state);

    expect(state.ai.interrupts).toEqual([]);
    expect(state.ai.interruptState?.cooldownTick.size).toBe(0);
    expect(state.ai.interruptState?.damageThisTick.size).toBe(0);
    expect(state.ai.interruptState?.lastDamageTick).toBe(-1);
    expect(state.ai.interruptState?.vipThreatAssignments.size).toBe(0);
    const resetSpawn = toSpawnSnapshot();
    expect(resetSpawn).toEqual(initialSpawn);
  });

  it('resetGame restores match state and carrier hangar reserves', () => {
    spawnInitialFleets(state);

    const carrier = state.queries.ships.entities.find((entity: GameEntity) => entity.carrier);
    expect(carrier?.carrier?.remainingReserve).toBe(CARRIER_LAUNCH_CONFIG.reserve);
    if (carrier?.carrier) carrier.carrier.remainingReserve = 0;

    state.match.phase = 'ended';
    state.match.winner = 'blue';
    state.match.endedAtTick = 42;
    state.match.hasCombatants = true;

    resetGame(state);

    expect(state.match).toEqual({
      phase: 'active',
      winner: null,
      endedAtTick: null,
      hasCombatants: false,
    });
    const resetCarrier = state.queries.ships.entities.find((entity: GameEntity) => entity.carrier);
    expect(resetCarrier?.carrier?.remainingReserve).toBe(CARRIER_LAUNCH_CONFIG.reserve);
  });

  it('clearSimulationState resets entity counters and clears tracking/registry maps', () => {
    spawnInitialFleets(state);
    state.nextEntityId = 42;
    state.nextExplosionId = 13;

    const mockEntity = { id: 999 } as any;
    state.colliderLookup.set(100, mockEntity);
    state.shipById.set(200, mockEntity);
    state.turretsByShip?.set(300, new Set());
    state.progressionEvents.set(400, []);
    state.explosions.push({ id: 1 } as any);
    state.explosionOverflowWarned = true;

    clearSimulationState(state);

    expect(state.world.entities).toHaveLength(0);
    expect(state.nextEntityId).toBe(1);
    expect(state.nextExplosionId).toBe(1);
    expect(state.colliderLookup.size).toBe(0);
    expect(state.shipById.size).toBe(0);
    expect(state.turretsByShip?.size).toBe(0);
    expect(state.progressionEvents.size).toBe(0);
    expect(state.explosions).toHaveLength(0);
    expect(state.explosionOverflowWarned).toBe(false);
  });

  it('resetGame preserves shipById, colliderLookup, turretsByShip, and monotonic entity IDs after respawn', () => {
    spawnInitialFleets(state);
    state.nextEntityId = 500;
    state.nextExplosionId = 13;
    state.progressionEvents.set(400, []);
    state.explosions.push({ id: 1 } as any);
    state.explosionOverflowWarned = true;

    resetGame(state);

    const ships = state.queries.ships.entities;
    const turrets = state.queries.turrets.entities;
    expect(ships.length).toBeGreaterThan(0);
    expect(turrets.length).toBeGreaterThan(0);

    // Non-entity transient state cleared before respawn.
    expect(state.nextExplosionId).toBe(1);
    expect(state.progressionEvents.size).toBe(0);
    expect(state.explosions).toHaveLength(0);
    expect(state.explosionOverflowWarned).toBe(false);

    // Every spawned ship is registered in shipById and colliderLookup.
    expect(state.shipById.size).toBe(ships.length);
    for (const ship of ships) {
      expect(state.shipById.get(ship.id)).toBe(ship);
      expect(state.colliderLookup.get(ship.collider.handle)).toBe(ship);
    }

    // nextEntityId strictly exceeds every spawned entity's ID so future spawns cannot collide.
    const maxEntityId = Math.max(...state.world.entities.map((entity) => entity.id));
    expect(state.nextEntityId).toBeGreaterThan(maxEntityId);

    // turretsByShip tracks every spawned turret; destroying all ships leaves zero orphaned turrets.
    let trackedTurretCount = 0;
    for (const ship of ships) {
      trackedTurretCount += state.turretsByShip?.get(ship.id)?.size ?? 0;
    }
    expect(trackedTurretCount).toBe(turrets.length);

    for (const ship of ships.slice()) {
      destroyEntity(state, ship);
    }
    expect(state.queries.ships.entities).toHaveLength(0);
    expect(state.queries.turrets.entities).toHaveLength(0);
    expect(state.shipById.size).toBe(0);
    expect(state.turretsByShip?.size).toBe(0);
  });

  it('launchCustomFleetBattle reuses clearSimulationState and preserves post-spawn invariants', () => {
    spawnInitialFleets(state);

    launchCustomFleetBattle(
      state,
      {
        counts: { fighter: 1, corvette: 1, frigate: 0, destroyer: 0, carrier: 0 },
        formation: 'line',
        doctrine: 'balanced',
      },
      {
        counts: { fighter: 0, corvette: 0, frigate: 1, destroyer: 1, carrier: 0 },
        formation: 'wedge',
        doctrine: 'aggressive',
      },
      'control-zones',
    );

    const ships = state.queries.ships.entities;
    const turrets = state.queries.turrets.entities;
    expect(ships).toHaveLength(4);
    expect(state.shipById.size).toBe(4);
    expect(getMatchObjectiveState(state)?.mode).toBe('control-zones');

    const maxEntityId = Math.max(...state.world.entities.map((entity) => entity.id));
    expect(state.nextEntityId).toBeGreaterThan(maxEntityId);

    for (const ship of ships) {
      expect(state.shipById.get(ship.id)).toBe(ship);
      expect(state.colliderLookup.get(ship.collider.handle)).toBe(ship);
    }

    let trackedTurretCount = 0;
    for (const ship of ships) {
      trackedTurretCount += state.turretsByShip?.get(ship.id)?.size ?? 0;
    }
    expect(trackedTurretCount).toBe(turrets.length);

    for (const ship of ships.slice()) {
      destroyEntity(state, ship);
    }
    expect(state.queries.turrets.entities).toHaveLength(0);
  });
});
