import type { Vector3 } from 'three';
import type { ProjectileCategory } from '../../types/combat.js';

/** Default maximum lead time (in seconds) for first-order intercept prediction. */
export const MAX_BALLISTIC_LEAD_TIME = 6;

const EPSILON_SQ = 1e-12;
const QUADRATIC_LINEAR_EPSILON = 1e-6;

function isFiniteVec3(v: Vector3): boolean {
  return Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
}

/**
 * Computes the first-order ballistic intercept point for a constant-velocity target
 * and a constant-speed projectile fired from `muzzlePos`.
 *
 * Solves `|P + V * t|^2 = (s * t)^2` for the smallest positive root `t`, clamped to
 * `[0, maxLeadTime]`. Falls back to `targetPos` (returning `0`) when:
 * - `projectileSpeed <= 0` or non-finite
 * - target is stationary or co-located
 * - discriminant is negative or no positive root exists
 *
 * Pure, deterministic, and zero-allocation: writes the result into `out`.
 *
 * @param {Vector3} muzzlePos - World-space muzzle position.
 * @param {Vector3} targetPos - World-space target position.
 * @param {Vector3} targetVel - World-space target velocity.
 * @param {number} projectileSpeed - Projectile speed in world units per second.
 * @param {Vector3} out - Destination vector for the predicted intercept point.
 * @param {number} [maxLeadTime=MAX_BALLISTIC_LEAD_TIME] - Maximum lead time in seconds.
 * @returns {number} Lead time `t` in seconds, or `0` on fallback.
 */
export function computeInterceptPoint(
  muzzlePos: Vector3,
  targetPos: Vector3,
  targetVel: Vector3,
  projectileSpeed: number,
  out: Vector3,
  maxLeadTime = MAX_BALLISTIC_LEAD_TIME,
): number {
  if (
    !Number.isFinite(projectileSpeed) ||
    projectileSpeed <= 0 ||
    !isFiniteVec3(muzzlePos) ||
    !isFiniteVec3(targetPos) ||
    !isFiniteVec3(targetVel)
  ) {
    out.copy(targetPos);
    return 0;
  }

  const px = targetPos.x - muzzlePos.x;
  const py = targetPos.y - muzzlePos.y;
  const pz = targetPos.z - muzzlePos.z;
  const pSq = px * px + py * py + pz * pz;

  const vx = targetVel.x;
  const vy = targetVel.y;
  const vz = targetVel.z;
  const vSq = vx * vx + vy * vy + vz * vz;

  if (pSq <= EPSILON_SQ || vSq <= EPSILON_SQ) {
    out.copy(targetPos);
    return 0;
  }

  const a = vSq - projectileSpeed * projectileSpeed;
  const b = 2 * (px * vx + py * vy + pz * vz);
  const c = pSq;

  let t = 0;

  if (Math.abs(a) < QUADRATIC_LINEAR_EPSILON) {
    // Target speed ~= projectile speed: linear equation b*t + c = 0.
    if (b < -QUADRATIC_LINEAR_EPSILON) {
      t = -c / b;
    } else {
      out.copy(targetPos);
      return 0;
    }
  } else {
    const discriminant = b * b - 4 * a * c;
    if (discriminant < 0) {
      out.copy(targetPos);
      return 0;
    }

    const sqrtDisc = Math.sqrt(discriminant);
    const inv2a = 0.5 / a;
    const t1 = (-b - sqrtDisc) * inv2a;
    const t2 = (-b + sqrtDisc) * inv2a;

    if (t1 > 0 && t2 > 0) {
      t = Math.min(t1, t2);
    } else if (t1 > 0) {
      t = t1;
    } else if (t2 > 0) {
      t = t2;
    } else {
      out.copy(targetPos);
      return 0;
    }
  }

  if (!Number.isFinite(t) || t <= 0) {
    out.copy(targetPos);
    return 0;
  }

  const clampedMax = Number.isFinite(maxLeadTime) && maxLeadTime > 0 ? maxLeadTime : 0;
  if (clampedMax > 0 && t > clampedMax) {
    t = clampedMax;
  }

  out.set(targetPos.x + vx * t, targetPos.y + vy * t, targetPos.z + vz * t);
  return t;
}

/**
 * Returns `true` when ballistic lead prediction should be applied:
 * non-homing `'bullet'` projectiles (or default uncategorized projectiles)
 * with a finite positive `projectileSpeed`.
 *
 * Excludes `'beam'`, `'missile'`, and `'torpedo'` categories.
 *
 * @param {ProjectileCategory | null | undefined} category - Projectile category.
 * @param {number} projectileSpeed - Projectile speed in world units per second.
 * @returns {boolean} Whether ballistic lead prediction applies.
 */
export function shouldUseBallisticLead(
  category: ProjectileCategory | null | undefined,
  projectileSpeed: number,
): boolean {
  const resolved = category ?? 'bullet';
  if (resolved !== 'bullet') {
    return false;
  }
  return Number.isFinite(projectileSpeed) && projectileSpeed > 0;
}
