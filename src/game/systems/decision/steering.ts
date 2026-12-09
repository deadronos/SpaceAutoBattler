import { Vector3 } from 'three';
import type { AIState, BehaviorProfile, ShipEntity } from '../../../types/index.js';
import { clamp } from '../../../utils/math.js';
import { TEMP_DECISION_STEERING_TANGENT } from '../../../utils/tempVectors.js';
import { hashToInt } from './utils.js';
import { seededFloat } from './sharedRng.js';

/** Maximum fraction of a heading that the orbit component may contribute. */
export const ORBIT_MAX_BLEND = 0.6;
/** Orbit influence is reduced outside the preferred band so range control wins. */
const ORBIT_OUT_OF_BAND_SCALE = 0.35;
/** World up used to keep the orbit tangent horizontal. */
const WORLD_UP = Object.freeze(new Vector3(0, 1, 0));

/** Number of AI ticks a dodge strafe burst lasts. */
export const DODGE_BURST_TICKS = 2;
const DODGE_MIN_INTERVAL_TICKS = 3;
const DODGE_MAX_INTERVAL_TICKS = 32;

/**
 * Returns a stable orbit direction (+1 / -1) for a ship.
 *
 * Deriving the sign from the ship id (instead of the current tick or target)
 * keeps a ship circling the same way until it is destroyed, which avoids
 * per-tick clockwise/counter-clockwise jitter.
 *
 * @param {ShipEntity} ship - The AI ship.
 * @returns {number} +1 or -1.
 */
export function getOrbitSign(ship: ShipEntity): number {
  return (hashToInt(ship.id) & 1) === 0 ? 1 : -1;
}

/**
 * Blends a horizontal tangential orbit component into an already-radial heading.
 *
 * The radial component is never removed, so a ship can still close or retreat
 * while orbiting; the tangential weight is capped and reduced outside the
 * preferred range band.
 *
 * @param {Vector3} heading - Unit radial heading, modified in place.
 * @param {Vector3} targetDir - Unit direction from ship to target.
 * @param {BehaviorProfile} profile - Resolved behavior profile (orbit distance).
 * @param {number} desiredMid - Midpoint of the desired range band.
 * @param {boolean} inBand - Whether the target is inside the desired band.
 * @param {number} orbitSign - Stable orbit direction (+1 / -1).
 * @returns {number} Signed orbit weight written to `AICommand.orbit`.
 */
export function blendOrbitHeading(
  heading: Vector3,
  targetDir: Vector3,
  profile: BehaviorProfile,
  desiredMid: number,
  inBand: boolean,
  orbitSign: number,
): number {
  if (profile.orbit <= 0 || heading.lengthSq() < 1e-8) return 0;

  const tangent = TEMP_DECISION_STEERING_TANGENT.crossVectors(WORLD_UP, targetDir);
  if (tangent.lengthSq() < 1e-8) {
    // Target is nearly straight above/below: fall back to a stable horizontal
    // tangent so the orbit never collapses to a zero vector.
    tangent.set(1, 0, 0).cross(targetDir);
    if (tangent.lengthSq() < 1e-8) tangent.set(0, 0, 1);
  }
  tangent.normalize();

  const rangeScale = inBand ? 1 : ORBIT_OUT_OF_BAND_SCALE;
  const weight =
    clamp(profile.orbit / Math.max(1, desiredMid), 0, 1) * ORBIT_MAX_BLEND * rangeScale;
  heading.addScaledVector(tangent, weight * orbitSign).normalize();
  return weight * orbitSign;
}

/**
 * Picks a deterministic dodge direction for a burst.
 *
 * The burst end tick is unique per burst, so the sign stays stable for every
 * tick of the burst while still varying between bursts.
 */
function getDodgeDirection(ai: AIState, burstEndTick: number): number {
  return (hashToInt(ai.traitSeed ^ Math.imul(burstEndTick, 2654435761)) & 1) === 0 ? 1 : -1;
}

/**
 * Computes the lateral strafe input for the current tick, driven by
 * `profile.dodgeFreq`, `ai.traits.dodge`, and `ai.cooldowns.dodgeAt`.
 *
 * A dodge starts only once the cooldown has elapsed, lasts
 * {@link DODGE_BURST_TICKS} ticks with a linear decay, and then returns to 0.
 * The next dodge is scheduled deterministically from the same hash stream, so
 * no shared RNG state is consumed.
 *
 * @param {AIState} ai - AI state carrying cooldowns, seed, and traits.
 * @param {BehaviorProfile} profile - Resolved behavior profile.
 * @param {number} tickIndex - Current AI tick.
 * @returns {number} Strafe input in [-1, 1].
 */
export function computeDodgeStrafe(
  ai: AIState,
  profile: BehaviorProfile,
  tickIndex: number,
): number {
  const cooldowns = ai.cooldowns;
  let strafe = 0;

  if (cooldowns.burstAt > tickIndex) {
    const remaining = cooldowns.burstAt - tickIndex;
    strafe = getDodgeDirection(ai, cooldowns.burstAt) * clamp(remaining / DODGE_BURST_TICKS, 0, 1);
  }

  if (tickIndex >= cooldowns.dodgeAt) {
    const frequency = clamp(profile.dodgeFreq * ai.traits.dodge, 0, 1);
    const roll = seededFloat(ai.traitSeed ^ Math.imul(tickIndex, 0x9e3779b1));
    if (frequency > 0 && roll < frequency) {
      cooldowns.burstAt = tickIndex + DODGE_BURST_TICKS;
      strafe = getDodgeDirection(ai, cooldowns.burstAt);
    }
    const interval = Math.round(
      DODGE_MIN_INTERVAL_TICKS +
        (1 - frequency) * (DODGE_MAX_INTERVAL_TICKS - DODGE_MIN_INTERVAL_TICKS),
    );
    cooldowns.dodgeAt = tickIndex + Math.max(DODGE_MIN_INTERVAL_TICKS, interval);
  }

  return clamp(strafe, -1, 1);
}
