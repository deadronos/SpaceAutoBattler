import type { Vector3 } from 'three';
import type { ShipEntity, Team } from '../../types/index.js';

/**
 * Multiplier applied to `ship.transform.scale` to approximate a ship's hull
 * bounding sphere radius for swept collision and line-of-sight checks.
 */
export const SHIP_HULL_RADIUS_FACTOR = 0.9;

/**
 * Result returned when a line-of-sight segment intersects a ship hull sphere.
 */
export interface HullOcclusionHit {
  /** The closest occluding ship along the segment. */
  ship: ShipEntity;
  /** World-space distance from `origin` to the impact point. */
  distance: number;
  /** Normalized segment parameter in `[0, 1]` where the impact occurs. */
  t: number;
}

/**
 * Returns the hull bounding sphere radius for a ship.
 */
export function getShipHullRadius(ship: ShipEntity): number {
  return ship.transform.scale * SHIP_HULL_RADIUS_FACTOR;
}

/**
 * Returns the earliest intersection parameter `t` in `[0, 1]` along the
 * segment `origin -> targetPos` with the sphere `(center, radius)`, or `null`
 * if the segment does not intersect the sphere.
 *
 * A segment starting inside or on the sphere returns `0`. Zero-length segments
 * starting outside the sphere return `null`. Zero-allocation; safe for hot paths.
 */
export function segmentSphereIntersectionT(
  origin: Vector3,
  targetPos: Vector3,
  center: Vector3,
  radius: number,
): number | null {
  const dx = targetPos.x - origin.x;
  const dy = targetPos.y - origin.y;
  const dz = targetPos.z - origin.z;
  const fx = origin.x - center.x;
  const fy = origin.y - center.y;
  const fz = origin.z - center.z;

  const c = fx * fx + fy * fy + fz * fz - radius * radius;
  if (c <= 0) return 0;

  const a = dx * dx + dy * dy + dz * dz;
  if (a <= 1e-12) return null;

  const b = 2 * (fx * dx + fy * dy + fz * dz);
  const discriminant = b * b - 4 * a * c;
  if (discriminant < 0) return null;

  const t = (-b - Math.sqrt(discriminant)) / (2 * a);
  if (t < 0 || t > 1) return null;
  return t;
}

function isExcluded(
  id: number,
  excludeIds?: ReadonlySet<number> | readonly number[] | null,
): boolean {
  if (!excludeIds) return false;
  if (Array.isArray(excludeIds)) {
    return excludeIds.includes(id);
  }
  return (excludeIds as ReadonlySet<number>).has(id);
}

/**
 * Sweeps the segment `origin -> targetPos` against living ship hull bounding
 * spheres (`ship.hp > 0`, excluding `excludeIds`) and returns `{ ship, distance, t }`
 * for the closest occluding ship along the segment (or `null` if clear).
 * Writes the world-space impact point into `outHitPoint` if provided.
 *
 * Pure, deterministic (tie-breaks by lower `ship.id`), and zero-allocation.
 */
export function findFirstOccludingShip(
  origin: Vector3,
  targetPos: Vector3,
  ships: readonly ShipEntity[],
  excludeIds?: ReadonlySet<number> | readonly number[] | null,
  outHitPoint?: Vector3,
): HullOcclusionHit | null {
  let bestShip: ShipEntity | null = null;
  let bestT = Infinity;

  for (const ship of ships) {
    if (ship.ship.hp <= 0) continue;
    if (isExcluded(ship.id, excludeIds)) continue;

    const radius = getShipHullRadius(ship);
    const t = segmentSphereIntersectionT(origin, targetPos, ship.transform.position, radius);
    if (t === null) continue;

    if (t < bestT || (t === bestT && bestShip !== null && ship.id < bestShip.id)) {
      bestT = t;
      bestShip = ship;
    }
  }

  if (!bestShip) return null;

  const dx = targetPos.x - origin.x;
  const dy = targetPos.y - origin.y;
  const dz = targetPos.z - origin.z;
  const segmentLength = Math.sqrt(dx * dx + dy * dy + dz * dz);

  if (outHitPoint) {
    outHitPoint.set(origin.x + dx * bestT, origin.y + dy * bestT, origin.z + dz * bestT);
  }

  return {
    ship: bestShip,
    distance: bestT * segmentLength,
    t: bestT,
  };
}

/**
 * Returns `true` if a living allied ship (other than `shooterId`) physically
 * intersects the firing line segment `origin -> targetPos` before reaching `targetPos`.
 *
 * Pure, deterministic, and zero-allocation.
 */
export function isFriendlyHullBlockingLine(
  origin: Vector3,
  targetPos: Vector3,
  friendlyTeam: Team,
  shooterId: number,
  ships: readonly ShipEntity[],
): boolean {
  for (const ship of ships) {
    if (ship.ship.hp <= 0) continue;
    if (ship.ship.team !== friendlyTeam) continue;
    if (ship.id === shooterId) continue;

    const radius = getShipHullRadius(ship);
    if (segmentSphereIntersectionT(origin, targetPos, ship.transform.position, radius) !== null) {
      return true;
    }
  }
  return false;
}
