import { Vector3 } from 'three';
import type { GameState, ShipEntity } from '../../../types/index.js';
import { recordShotHelper } from '../../metrics.js';
import { fireProjectile } from '../projectiles.js';
import type { ShipDecision } from './aiExecutor.js';
import { TEMP_DIR, TEMP_POS, TEMP_REL_POS } from './sharedTemps.js';
import { getShipVelocity } from '../../combat/aiming.js';
import { computeInterceptPoint, shouldUseBallisticLead } from '../../combat/ballisticLead.js';
import { PRIMARY_WEAPON_ARC_COS } from '../../combat/firingArc.js';
import { resolveProjectileInfo } from '../../../utils/projectileInfo.js';
import { TEMP_TARGET_VEL } from '../../../utils/tempVectors.js';
import { getForwardFromQuaternion } from '../../../utils/vector.js';

function isFiniteVector(v: Vector3): boolean {
  return Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
}

/**
 * Resolves the direction the primary weapon should fire along.
 * Aims at the lead-predicted target position when one exists; otherwise falls
 * back to the steering heading. Never returns a degenerate/NaN direction.
 */
function resolveAimDirection(
  ship: ShipEntity,
  target: ShipEntity | null,
  heading: Vector3,
  out: Vector3,
): Vector3 {
  if (target) {
    const info = resolveProjectileInfo(ship.ship.bulletType);
    if (shouldUseBallisticLead(info.category, ship.ship.projectileSpeed) && !info.config.homing) {
      const targetVel = getShipVelocity(target, TEMP_TARGET_VEL);
      computeInterceptPoint(
        ship.transform.position,
        target.transform.position,
        targetVel,
        ship.ship.projectileSpeed,
        TEMP_POS,
      );
      out.copy(TEMP_POS).sub(ship.transform.position);
    } else {
      out.copy(target.transform.position).sub(ship.transform.position);
    }
    if (isFiniteVector(out) && out.lengthSq() > 1e-10) {
      return out.normalize();
    }
  }

  out.copy(heading);
  if (!isFiniteVector(out) || out.lengthSq() < 1e-5) {
    getForwardFromQuaternion(ship.transform.rotation, out);
  }
  if (!isFiniteVector(out) || out.lengthSq() < 1e-10) {
    out.set(0, 0, 1);
  }
  return out.normalize();
}

/**
 * Handles weapon firing based on the ship's decision.
 * Manages cooldowns, muzzle flashes, and projectile spawning.
 *
 * Aiming is decoupled from the steering heading: the primary weapon fires at a
 * lead-predicted target direction, gated by the ship's forward firing arc.
 *
 * @param {GameState} state - The game state.
 * @param {ShipEntity} ship - The ship entity.
 * @param {ShipDecision} decision - The firing decision.
 * @param {ShipEntity | null} preferredTarget - The preferred target (also used for metrics).
 */
export function handleShipWeapons(
  state: GameState,
  ship: ShipEntity,
  decision: ShipDecision,
  preferredTarget: ShipEntity | null,
): void {
  if (!decision.firePrimary || ship.ship.cooldown > 0) {
    return;
  }

  const fireDir = resolveAimDirection(ship, preferredTarget, decision.heading, TEMP_DIR);
  const forward = getForwardFromQuaternion(ship.transform.rotation, TEMP_REL_POS);
  if (forward.lengthSq() > 1e-10 && fireDir.dot(forward.normalize()) < PRIMARY_WEAPON_ARC_COS) {
    return;
  }

  (ship.muzzleFlashes ??= []).push({
    local: new Vector3(0, 0, ship.transform.scale * 1.6),
    t0: state.time,
    amp: 1,
    bulletType: ship.ship.bulletType,
  });

  recordShotHelper(state, ship, preferredTarget);

  fireProjectile(state, ship, fireDir);
  ship.ship.cooldown = ship.ship.fireRate;
}
