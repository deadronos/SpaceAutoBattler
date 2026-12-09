import type { ShipEntity } from '../../types/index.js';
import { getForwardFromQuaternion } from '../../utils/vector.js';
import { TEMP_COMBAT_FIRING_ARC } from '../../utils/tempVectors.js';

/**
 * Half-angle (radians) of the primary weapon forward firing cone.
 * Primary guns are fixed forward mounts, so a target outside this cone cannot
 * be engaged even when steering requests `firePrimary`.
 */
export const PRIMARY_WEAPON_HALF_ARC = Math.PI / 3;
export const PRIMARY_WEAPON_ARC_COS = Math.cos(PRIMARY_WEAPON_HALF_ARC);

/**
 * Returns whether `target` currently sits inside the ship's forward primary
 * weapon cone.
 *
 * Uses the direct target direction (not lead prediction) so decision code can
 * gate firing requests before the weapon handler runs; the handler still
 * applies the same cone to its lead-predicted aim direction.
 *
 * @param {ShipEntity} ship - The firing ship.
 * @param {ShipEntity} target - The candidate target.
 * @returns {boolean} True when the target is within the forward firing arc.
 */
export function isTargetInPrimaryArc(ship: ShipEntity, target: ShipEntity): boolean {
  const dx = target.transform.position.x - ship.transform.position.x;
  const dy = target.transform.position.y - ship.transform.position.y;
  const dz = target.transform.position.z - ship.transform.position.z;
  const distanceSq = dx * dx + dy * dy + dz * dz;
  if (distanceSq < 1e-8) return false;

  const forward = getForwardFromQuaternion(ship.transform.rotation, TEMP_COMBAT_FIRING_ARC);
  if (forward.lengthSq() < 1e-8) return false;
  forward.normalize();

  const inverseDistance = 1 / Math.sqrt(distanceSq);
  const dot = (dx * forward.x + dy * forward.y + dz * forward.z) * inverseDistance;
  return dot >= PRIMARY_WEAPON_ARC_COS;
}
