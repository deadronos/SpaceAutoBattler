import type { Vector3 } from 'three';
import type {
  GameState,
  ShipEntity,
  SensorState,
  SensorVisibility,
  Team,
} from '../../types/index.js';
import { ensureDoctrineState, getDoctrineSensorModifiers } from '../aiDoctrine.js';
import { getForwardFromQuaternion } from '../../utils/vector.js';
import { clamp } from '../../utils/math.js';
import { SpatialGrid } from '../../utils/spatialGrid.js';
import {
  TEMP_SENSORS_FORWARD as TMP_FORWARD,
  TEMP_SENSORS_VECTOR as TMP_VECTOR,
  TEMP_SENSORS_DIRECTION as TMP_DIRECTION,
} from '../../utils/tempVectors.js';
import { computeHullSignature, computeSubsystemSensorMultiplier } from './sensorDepth.js';

const DEFAULT_SPATIAL_GRID_CELL_SIZE = 300;
const MIN_SPATIAL_GRID_CELL_SIZE = 40;
const MAX_SPATIAL_GRID_CELL_SIZE = 300;
const TARGET_SHIPS_PER_CELL = 8;

// Per-state spatial grid for broad-phase culling. Keyed off GameState so two
// states stepped in the same process cannot share scratch data.
interface SensorBroadphase {
  grid: SpatialGrid<ShipEntity> | null;
  cellSize: number;
  queryBuffer: ShipEntity[];
}

const sensorBroadphaseByState = new WeakMap<GameState, SensorBroadphase>();

function getSensorBroadphase(state: GameState): SensorBroadphase {
  let broadphase = sensorBroadphaseByState.get(state);
  if (!broadphase) {
    broadphase = { grid: null, cellSize: DEFAULT_SPATIAL_GRID_CELL_SIZE, queryBuffer: [] };
    sensorBroadphaseByState.set(state, broadphase);
  }
  return broadphase;
}

/**
 * Returns the current sensor broad-phase grid for a state, or `null` when the
 * sensor system has not populated one yet.
 *
 * `updateSensorSystem` repopulates this grid immediately before `manager.ts`
 * calls `refreshBlackboard` on the same tick, so the blackboard can reuse it for
 * nearest-enemy queries instead of scanning every ship pair. Callers that invoke
 * `refreshBlackboard` directly (without a sensor update) receive `null` and must
 * fall back to the full scan.
 *
 * @param {GameState} state - The game state.
 * @returns {SpatialGrid<ShipEntity> | null} The populated grid, or `null`.
 */
export function getSensorBroadphaseGrid(state: GameState): SpatialGrid<ShipEntity> | null {
  return getSensorBroadphase(state).grid;
}

function ensureVisibleMaps(state: GameState): void {
  if (!state.blackboard.visibleEnemies) {
    state.blackboard.visibleEnemies = { blue: new Map(), red: new Map() };
    return;
  }
  if (!state.blackboard.visibleEnemies.blue) {
    state.blackboard.visibleEnemies.blue = new Map();
  }
  if (!state.blackboard.visibleEnemies.red) {
    state.blackboard.visibleEnemies.red = new Map();
  }
}

/**
 * Ensures the sensor state is initialized on the game state.
 *
 * @param {GameState} state - The game state.
 * @returns {SensorState} The initialized sensor state.
 */
export function ensureSensorState(state: GameState): SensorState {
  if (!state.sensors) {
    state.sensors = {
      lastUpdateTick: -1,
      visibilityByTeam: {
        blue: new Map(),
        red: new Map(),
      },
      decayRate: 0.65,
      threshold: 0.18,
      staleDecay: 0.55,
    };
  }
  ensureVisibleMaps(state);
  return state.sensors;
}

function computeOccluded(
  source: ShipEntity,
  target: ShipEntity,
  direction: Vector3,
  distance: number,
  grid: SpatialGrid<ShipEntity>,
): boolean {
  const cosThreshold = Math.cos(0.14);

  return grid.hasOccluderOnSegment(
    source.transform.position,
    target.transform.position,
    direction,
    distance,
    source,
    target,
    cosThreshold,
  );
}

function computeAdaptiveGridCellSize(ships: ShipEntity[]): number {
  if (ships.length <= 1) {
    return DEFAULT_SPATIAL_GRID_CELL_SIZE;
  }

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;

  for (const ship of ships) {
    const { x, y, z } = ship.transform.position;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }

  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);
  const spanZ = Math.max(1, maxZ - minZ);
  const battlefieldVolume = spanX * spanY * spanZ;
  const targetCellVolume = (battlefieldVolume * TARGET_SHIPS_PER_CELL) / ships.length;
  const rawCellSize = Math.cbrt(Math.max(1, targetCellVolume));

  return clamp(rawCellSize, MIN_SPATIAL_GRID_CELL_SIZE, MAX_SPATIAL_GRID_CELL_SIZE);
}

function decayContacts(
  state: GameState,
  sensorState: SensorState,
  retention: Record<Team, number>,
): void {
  for (const team of ['blue', 'red'] as const) {
    const map = sensorState.visibilityByTeam[team];
    const retentionScale = clamp(retention[team] ?? 1, 0.25, 2);
    for (const [id, vis] of map) {
      if (vis.lastSeenTick === state.ai.tickIndex) continue;
      vis.strength *= Math.pow(sensorState.staleDecay, retentionScale);
      if (vis.strength < sensorState.threshold * 0.5) {
        map.delete(id);
      }
    }
  }
}

/**
 * Updates the sensor system, recalculating visibility and occlusion for all ships.
 *
 * @param {GameState} state - The game state.
 * @param {ShipEntity[]} ships - The list of active ships.
 */
export function updateSensorSystem(state: GameState, ships: ShipEntity[]): void {
  const sensorState = ensureSensorState(state);
  const manager = state.ai;
  ensureDoctrineState(manager);
  const tick = manager.tickIndex;
  sensorState.lastUpdateTick = tick;

  const broadphase = getSensorBroadphase(state);
  const nextCellSize = computeAdaptiveGridCellSize(ships);
  if (!broadphase.grid || Math.abs(nextCellSize - broadphase.cellSize) > 1e-3) {
    broadphase.cellSize = nextCellSize;
  }
  const grid = (broadphase.grid ??= new SpatialGrid<ShipEntity>(
    broadphase.cellSize,
    (ship) => ship.transform.position,
  ));
  grid.repopulate(ships, broadphase.cellSize);

  const detectionMultiplier: Record<Team, number> = {
    blue: getDoctrineSensorModifiers(manager, 'blue')?.detectionMultiplier ?? 1,
    red: getDoctrineSensorModifiers(manager, 'red')?.detectionMultiplier ?? 1,
  };
  const stealthBonus: Record<Team, number> = {
    blue: getDoctrineSensorModifiers(manager, 'blue')?.stealthBonus ?? 0,
    red: getDoctrineSensorModifiers(manager, 'red')?.stealthBonus ?? 0,
  };
  const retention: Record<Team, number> = {
    blue: getDoctrineSensorModifiers(manager, 'blue')?.contactRetentionMultiplier ?? 1,
    red: getDoctrineSensorModifiers(manager, 'red')?.contactRetentionMultiplier ?? 1,
  };

  decayContacts(state, sensorState, retention);

  const visibilityByTeam = sensorState.visibilityByTeam;

  for (const source of ships) {
    const sensor = source.ship.sensor;
    if (!sensor) continue;
    const team = source.ship.team;
    const teamDetectionMultiplier = Math.max(0.2, detectionMultiplier[team] ?? 1);
    const subsystemSensorMultiplier = computeSubsystemSensorMultiplier(source.ship.subsystems);
    const effectiveDetectionMultiplier = teamDetectionMultiplier * subsystemSensorMultiplier;
    const detectionRange = sensor.detectionRange * effectiveDetectionMultiplier;
    const trackingRange = sensor.trackingRange * effectiveDetectionMultiplier;
    const coneCos = Math.cos(sensor.coneAngle * 0.5);

    getForwardFromQuaternion(source.transform.rotation, TMP_FORWARD).normalize();

    const nearbyTargets = grid.queryBroad(
      source.transform.position,
      trackingRange,
      broadphase.queryBuffer,
    );
    for (const target of nearbyTargets) {
      if (target === source) continue;
      if (target.ship.team === team) continue;
      TMP_VECTOR.copy(target.transform.position).sub(source.transform.position);
      const distance = TMP_VECTOR.length();
      if (distance <= 1e-5 || distance > trackingRange) continue;

      TMP_DIRECTION.copy(TMP_VECTOR).multiplyScalar(1 / distance);
      const cosAngle = TMP_FORWARD.dot(TMP_DIRECTION);
      if (cosAngle <= -0.1) continue;

      let angleFactor = 0;
      if (cosAngle >= coneCos) {
        angleFactor = (cosAngle - coneCos) / (1 - coneCos);
      } else if (cosAngle > 0) {
        angleFactor = cosAngle * 0.08;
      }
      if (angleFactor <= 0) continue;

      let distanceFactor = 0;
      if (distance <= detectionRange) {
        distanceFactor = 1 - distance / detectionRange;
      } else {
        const span = trackingRange - detectionRange;
        if (span > 1e-5) {
          const normalized = Math.max(0, 1 - (distance - detectionRange) / span);
          distanceFactor = normalized * sensor.falloff;
        }
      }
      if (distanceFactor <= 0) continue;

      const occluded = computeOccluded(source, target, TMP_DIRECTION, distance, grid);
      const occlusionFactor = occluded ? 0.6 : 1;

      const targetDoctrineStealth = clamp(stealthBonus[target.ship.team] ?? 0, 0, 0.8);
      const intrinsicStealth = clamp(target.ship.stealth ?? 0, 0, 0.8);
      const signature = computeHullSignature(target.ship.hull, target.ship.sensorSignature);
      const stealthFactor = Math.max(
        0.15,
        signature * (1 - (intrinsicStealth + targetDoctrineStealth)),
      );

      const strength = clamp(
        distanceFactor * angleFactor * stealthFactor * occlusionFactor,
        0,
        1.5,
      );
      if (strength <= sensorState.threshold) continue;

      const teamMap = visibilityByTeam[team];
      const existing = teamMap.get(target.id);
      if (!existing || strength > existing.strength) {
        teamMap.set(target.id, {
          strength,
          lastSeenTick: tick,
          sourceId: source.id,
          occluded,
          distance,
        } satisfies SensorVisibility);
      } else if (existing) {
        existing.lastSeenTick = tick;
        if (strength > existing.strength) {
          existing.strength = strength;
          existing.sourceId = source.id;
          existing.occluded = occluded;
          existing.distance = distance;
        }
      }
    }
  }

  ensureVisibleMaps(state);
  for (const team of ['blue', 'red'] as const) {
    const visibility = visibilityByTeam[team];
    const targetMap = state.blackboard.visibleEnemies![team];
    targetMap.clear();
    for (const [id, vis] of visibility) {
      if (vis.strength >= sensorState.threshold) {
        targetMap.set(id, vis);
      }
    }
  }
}
