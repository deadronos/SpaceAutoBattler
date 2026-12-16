import { Quaternion, Vector3 } from 'three';
import type { ShipEntity, ShipHull } from '../../types/index.js';

export type ShieldArcKey = 'fore' | 'aft' | 'port' | 'starboard';

export interface DirectionalShieldArcs {
  fore: number;
  aft: number;
  port: number;
  starboard: number;
  maxPerArc: number;
}

export interface DirectionalShieldDamageResult {
  absorbed: number;
  overflow: number;
  remainingArc: number;
}

const ARC_KEYS: readonly ShieldArcKey[] = ['fore', 'aft', 'port', 'starboard'];

// Scratch math objects for zero-allocation local-space impact resolution.
const SCRATCH_OFFSET = new Vector3();
const SCRATCH_INV_QUAT = new Quaternion();

const shipShieldArcsMap = new WeakMap<object, DirectionalShieldArcs>();

/**
 * Returns true for capital hulls that use 4-quadrant directional shields.
 */
export function isDirectionalShieldHull(hull: ShipHull): boolean {
  return hull === 'destroyer' || hull === 'carrier';
}

/**
 * Creates a 4-quadrant directional shield state for capital hulls, or undefined
 * for light hulls that use a single shield pool.
 */
export function createDirectionalShields(
  hull: ShipHull,
  maxShield: number,
): DirectionalShieldArcs | undefined {
  if (!isDirectionalShieldHull(hull)) {
    return undefined;
  }
  const perArc = Math.max(0, maxShield) / 4;
  return {
    fore: perArc,
    aft: perArc,
    port: perArc,
    starboard: perArc,
    maxPerArc: perArc,
  };
}

/**
 * Returns the total shield hit points across all 4 directional arcs.
 */
export function sumShieldArcs(arcs: DirectionalShieldArcs): number {
  return arcs.fore + arcs.aft + arcs.port + arcs.starboard;
}

/**
 * Resolves which directional shield arc faces an impact position by transforming
 * `(hitPos - shipPos)` into ship-local space with zero allocations.
 */
export function resolveHitShieldArc(
  shipPos: Vector3,
  shipQuat: Quaternion,
  hitPos: Vector3,
): ShieldArcKey {
  SCRATCH_OFFSET.copy(hitPos).sub(shipPos);
  SCRATCH_INV_QUAT.copy(shipQuat).invert();
  SCRATCH_OFFSET.applyQuaternion(SCRATCH_INV_QUAT);

  const absX = Math.abs(SCRATCH_OFFSET.x);
  const absZ = Math.abs(SCRATCH_OFFSET.z);
  if (absZ >= absX) {
    return SCRATCH_OFFSET.z >= 0 ? 'fore' : 'aft';
  }
  return SCRATCH_OFFSET.x >= 0 ? 'starboard' : 'port';
}

/**
 * Applies shield damage to a single directional arc, returning absorbed,
 * overflow, and remaining arc charge.
 */
export function applyDirectionalShieldDamage(
  arcs: DirectionalShieldArcs,
  arc: ShieldArcKey,
  rawDamage: number,
): DirectionalShieldDamageResult {
  const damage = Math.max(0, rawDamage);
  const currentArc = Math.max(0, arcs[arc]);
  const absorbed = Math.min(currentArc, damage);
  const overflow = Math.max(0, damage - absorbed);
  const remainingArc = Math.max(0, currentArc - absorbed);
  arcs[arc] = remainingArc;
  return {
    absorbed,
    overflow,
    remainingArc,
  };
}

/**
 * Evenly distributes shield regeneration across damaged arcs without exceeding
 * `maxPerArc`, returning the updated total shield sum.
 */
export function regenDirectionalShields(arcs: DirectionalShieldArcs, regenAmount: number): number {
  let remaining = Math.max(0, regenAmount);
  if (remaining > 0) {
    for (let pass = 0; pass < 4 && remaining > 1e-9; pass++) {
      let damagedCount = 0;
      for (const key of ARC_KEYS) {
        if (arcs[key] < arcs.maxPerArc) {
          damagedCount++;
        }
      }
      if (damagedCount === 0) {
        break;
      }

      const share = remaining / damagedCount;
      let spent = 0;
      for (const key of ARC_KEYS) {
        const deficit = arcs.maxPerArc - arcs[key];
        if (deficit > 0) {
          const added = Math.min(deficit, share);
          arcs[key] += added;
          spent += added;
        }
      }
      if (spent <= 1e-9) {
        break;
      }
      remaining = Math.max(0, remaining - spent);
    }
  }
  return sumShieldArcs(arcs);
}

/**
 * Returns the directional shield arcs for a ship if initialized.
 */
export function getShipShieldArcs(ship: ShipEntity): DirectionalShieldArcs | undefined {
  return shipShieldArcsMap.get(ship);
}

/**
 * Ensures directional shield arcs exist for capital hulls, initializing or
 * syncing `maxPerArc` from `ship.ship.maxShield` and `ship.ship.shield`.
 * Returns `undefined` for light hulls.
 */
export function ensureShipShieldArcs(ship: ShipEntity): DirectionalShieldArcs | undefined {
  if (!isDirectionalShieldHull(ship.ship.hull)) {
    return undefined;
  }

  let arcs = shipShieldArcsMap.get(ship);
  if (!arcs) {
    arcs = createDirectionalShields(ship.ship.hull, ship.ship.maxShield);
    if (!arcs) {
      return undefined;
    }
    if (ship.ship.maxShield > 0 && ship.ship.shield < ship.ship.maxShield) {
      const ratio = Math.max(0, Math.min(1, ship.ship.shield / ship.ship.maxShield));
      const scaled = arcs.maxPerArc * ratio;
      arcs.fore = scaled;
      arcs.aft = scaled;
      arcs.port = scaled;
      arcs.starboard = scaled;
    }
    shipShieldArcsMap.set(ship, arcs);
    ship.ship.shield = sumShieldArcs(arcs);
    return arcs;
  }

  const expectedMaxPerArc = Math.max(0, ship.ship.maxShield) / 4;
  if (Math.abs(arcs.maxPerArc - expectedMaxPerArc) > 1e-9) {
    arcs.maxPerArc = expectedMaxPerArc;
    for (const key of ARC_KEYS) {
      arcs[key] = Math.min(arcs[key], expectedMaxPerArc);
    }
    ship.ship.shield = sumShieldArcs(arcs);
  }

  return arcs;
}
