import type { Vector3 } from 'three';
import type { GameState, ProjectileEntity, ShipEntity } from '../../types/index.js';
import type { ProjectileCategory } from '../../types/combat.js';
import { resolveProjectileCategory, resolveProjectileInfo } from '../../utils/projectileInfo.js';
import { TEMP_VEC3_0 } from '../../utils/tempVectors.js';
import {
  findFirstOccludingShip,
  getShipHullRadius,
  segmentSphereIntersectionT,
} from '../combat/lineOfSight.js';
import { destroyEntity } from '../state.js';
import { buildSpatialHash, clearSpatialHash, querySpatialHash } from '../utils/spatialHash.js';
import { ensureInterruptState, getInterruptQueue } from './decision/interrupts.js';
import {
  applyProjectileDamage,
  computeAoeFalloffMultiplier,
  getDamageBuffers,
  type ProjectileDamageBuffers,
} from './projectileDamage.js';

const SHIP_GRID_CELL_SIZE = 12;

/**
 * Tests whether the segment from `start` to `end` intersects the sphere
 * centred at `center` with `radius`.
 *
 * Solves the closest-approach quadratic. A segment starting inside the sphere
 * always hits, a zero-length segment degenerates to a point test, and exact
 * tangency counts as a hit. No allocations, so it is safe in the
 * per-projectile hot loop.
 */
function segmentIntersectsSphere(
  start: Vector3,
  end: Vector3,
  center: Vector3,
  radius: number,
): boolean {
  return segmentSphereIntersectionT(start, end, center, radius) !== null;
}

function isProjectileArmed(projectile: ProjectileEntity, now: number): boolean {
  const armingTime = projectile.projectile.armingTime ?? 0;
  if (armingTime <= 0) return true;
  const spawnTime = projectile.projectile.spawnTime;
  if (spawnTime == null) return true;
  return now - spawnTime >= armingTime;
}

function handleBeamProjectile(
  state: GameState,
  projectile: ProjectileEntity,
  ships: ShipEntity[],
  buffers: ProjectileDamageBuffers,
  beamExcludeIds: Set<number>,
  delta: number,
): void {
  const { shipsById, toRemove } = buffers;
  const beam = projectile.projectile.beam;
  projectile.projectile.ttl -= delta;
  if (!beam) {
    toRemove.add(projectile);
    return;
  }

  if (!beam.applied && projectile.projectile.targetId != null) {
    const target = shipsById.get(projectile.projectile.targetId);
    if (target && target.ship.hp > 0 && target.ship.team !== projectile.projectile.team) {
      beamExcludeIds.clear();
      if (projectile.projectile.sourceId != null) {
        beamExcludeIds.add(projectile.projectile.sourceId);
      }
      for (const ship of ships) {
        if (ship.ship.team === projectile.projectile.team) {
          beamExcludeIds.add(ship.id);
        }
      }

      const occlusion = findFirstOccludingShip(
        projectile.transform.position,
        target.transform.position,
        ships,
        beamExcludeIds,
        TEMP_VEC3_0,
      );

      let actualTarget = target;
      if (occlusion && occlusion.ship !== target) {
        actualTarget = occlusion.ship;
        projectile.projectile.targetId = occlusion.ship.id;
        beam.maxLength = occlusion.distance;
        if (beam.hitPoint) {
          beam.hitPoint.copy(TEMP_VEC3_0);
        } else {
          beam.hitPoint = TEMP_VEC3_0.clone();
        }
      } else if (occlusion && !beam.hitPoint) {
        beam.hitPoint = TEMP_VEC3_0.clone();
      }

      const outcome = applyProjectileDamage(
        state,
        projectile,
        actualTarget,
        ships,
        shipsById,
        buffers,
      );
      if (outcome.destroyed) {
        toRemove.add(actualTarget);
      }
    }
    beam.applied = true;
  }

  if (projectile.projectile.ttl <= 0) {
    toRemove.add(projectile);
  }
}

function applyAoeDamage(
  state: GameState,
  projectile: ProjectileEntity,
  ships: ShipEntity[],
  buffers: ProjectileDamageBuffers,
  radius: number,
  primaryTarget: ShipEntity | null,
): void {
  const origin = projectile.transform.position;
  const { shipHash, shipsById, toRemove, aoeTargets } = buffers;
  if (!shipHash) return;
  const nearbyShips = querySpatialHash(shipHash, origin, radius, aoeTargets);
  for (const ship of nearbyShips) {
    if (ship.ship.hp <= 0) continue;
    if (primaryTarget && ship === primaryTarget) continue;
    if (ship.ship.team === projectile.projectile.team) continue;
    const distance = ship.transform.position.distanceTo(origin);
    if (distance > radius) continue;
    const falloffMultiplier = computeAoeFalloffMultiplier(distance, radius);
    const outcome = applyProjectileDamage(
      state,
      projectile,
      ship,
      ships,
      shipsById,
      buffers,
      falloffMultiplier,
    );
    if (outcome.destroyed) {
      toRemove.add(ship);
    }
  }
}

/**
 * Resolves projectile collisions and timeouts.
 * Sweeps each projectile's travelled segment against ships using a spatial
 * hash for the broad phase, then applies damage/AoE effects.
 *
 * @param {GameState} state - The game state.
 * @param {number} delta - The time step.
 */
export function resolveProjectiles(state: GameState, delta: number): void {
  const ships = state.queries.ships.entities as ShipEntity[];
  const buffers = getDamageBuffers(state);

  // Reuse the per-state spatial hash to avoid allocations
  if (!buffers.shipHash) {
    buffers.shipHash = buildSpatialHash(
      ships,
      SHIP_GRID_CELL_SIZE,
      (ship) => ship.transform.position,
    );
  } else {
    clearSpatialHash(buffers.shipHash, ships);
  }
  const shipSpatialHash = buffers.shipHash;

  // Reuse the per-state shipsById map
  buffers.shipsById.clear();
  for (const ship of ships) {
    buffers.shipsById.set(ship.id, ship);
  }
  const shipsById = buffers.shipsById;
  const maxShipImpactRadius = ships.reduce(
    (radius, ship) => Math.max(radius, getShipHullRadius(ship)),
    0,
  );
  const projectiles = state.queries.projectiles.entities as ProjectileEntity[];
  const { toRemove, targets } = buffers;
  toRemove.clear();
  buffers.targeters.clear();
  buffers.targetersBuilt = false;
  let beamExcludeIds: Set<number> | null = null;
  const manager = state.ai;
  if (manager) {
    ensureInterruptState(manager);
    getInterruptQueue(manager);
  }

  for (const projectile of projectiles) {
    const category: ProjectileCategory =
      projectile.projectile.category ?? resolveProjectileCategory(projectile.projectile.bulletType);

    if (category === 'beam') {
      beamExcludeIds ??= new Set<number>();
      handleBeamProjectile(state, projectile, ships, buffers, beamExcludeIds, delta);
      continue;
    }

    projectile.projectile.ttl -= delta;
    if (projectile.projectile.ttl <= 0) {
      toRemove.add(projectile);
      continue;
    }

    const currentPosition = projectile.transform.position;
    // Missing history (e.g. hand-built test entities) degrades to a point test.
    const previousPosition = projectile.projectile.previousPosition ?? currentPosition;
    const sweepDistance = previousPosition.distanceTo(currentPosition);

    // Proximity fuse check
    if (projectile.projectile.proximityFuse && isProjectileArmed(projectile, state.time)) {
      const fuseRadius = projectile.projectile.proximityFuse.radius;
      const fuseTargets = querySpatialHash(
        shipSpatialHash,
        currentPosition,
        sweepDistance + fuseRadius,
        targets,
      );

      let triggered = false;
      for (const target of fuseTargets) {
        if (target.ship.hp <= 0) continue;
        if (target.ship.team === projectile.projectile.team) continue;
        if (
          segmentIntersectsSphere(
            previousPosition,
            currentPosition,
            target.transform.position,
            fuseRadius,
          )
        ) {
          triggered = true;
          break;
        }
      }

      if (triggered) {
        toRemove.add(projectile);
        if (projectile.projectile.aoeRadius && projectile.projectile.aoeRadius > 0) {
          applyAoeDamage(state, projectile, ships, buffers, projectile.projectile.aoeRadius, null);
        }
        continue;
      }
    }

    const info = resolveProjectileInfo(projectile.projectile.bulletType);
    const projRadius =
      info.config.colliderRadius ?? Math.max(0.08, projectile.transform.scale * 1.2);
    // Cover the whole swept segment: any ship the segment can touch lies
    // within `sweepDistance + maxShipImpactRadius + projRadius` of the endpoint.
    const searchRadius = sweepDistance + maxShipImpactRadius + projRadius;

    const nearbyShips = querySpatialHash(shipSpatialHash, currentPosition, searchRadius, targets);

    for (const ship of nearbyShips) {
      if (ship.ship.hp <= 0) continue;
      const impactRadius = getShipHullRadius(ship) + projRadius;
      if (ship.ship.team === projectile.projectile.team) continue;
      if (
        !segmentIntersectsSphere(
          previousPosition,
          currentPosition,
          ship.transform.position,
          impactRadius,
        )
      ) {
        continue;
      }
      if (!isProjectileArmed(projectile, state.time)) {
        // Not armed yet — skip damage but allow future collisions.
        continue;
      }

      const outcome = applyProjectileDamage(state, projectile, ship, ships, shipsById, buffers);
      toRemove.add(projectile);

      if (outcome.destroyed) {
        toRemove.add(ship);
      }

      if (projectile.projectile.aoeRadius && projectile.projectile.aoeRadius > 0) {
        applyAoeDamage(state, projectile, ships, buffers, projectile.projectile.aoeRadius, ship);
      }
      break;
    }
  }

  for (const entity of toRemove) {
    destroyEntity(state, entity);
  }
  toRemove.clear();
  targets.length = 0;
  buffers.aoeTargets.length = 0;
  buffers.targeters.clear();
  buffers.targetersBuilt = false;
}
