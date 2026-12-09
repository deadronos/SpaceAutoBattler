import { Vector3 } from 'three';
import type { GameState, ShipEntity } from '../../../types/index.js';
import { SpatialGrid } from '../../../utils/spatialGrid.js';
import { TEMP_DECISION_SEPARATION } from '../../../utils/tempVectors.js';
import { hashToInt } from './utils.js';

/** Broad-phase cell size for the local separation query. */
export const SEPARATION_CELL_SIZE = 32;
/** Separation radius per hull scale unit (hull collider radius scales with it). */
export const SEPARATION_RADIUS_PER_SCALE = 18;
/** Hard cap on how much separation may rotate a combat heading. */
export const MAX_SEPARATION_BLEND = 0.35;
/** Converts accumulated inverse-distance overlap into a heading blend. */
const SEPARATION_GAIN = 24;

const WORLD_UP = Object.freeze(new Vector3(0, 1, 0));

interface SeparationScratch {
  grid: SpatialGrid<ShipEntity>;
  tickIndex: number;
  neighbors: ShipEntity[];
}

// Per-state scratch keyed off GameState so two states stepped in the same
// process cannot share a grid or query buffer. The grid is repopulated once per
// AI tick, so per-ship queries stay local instead of scanning every ship.
const scratchByState = new WeakMap<GameState, SeparationScratch>();

function getScratch(state: GameState): SeparationScratch {
  let scratch = scratchByState.get(state);
  if (!scratch) {
    scratch = {
      grid: new SpatialGrid<ShipEntity>(SEPARATION_CELL_SIZE, (ship) => ship.transform.position),
      tickIndex: Number.NaN,
      neighbors: [],
    };
    scratchByState.set(state, scratch);
  }
  return scratch;
}

/**
 * Returns the separation radius for a ship, derived from its hull scale.
 *
 * @param {ShipEntity} ship - The ship entity.
 * @returns {number} Separation radius in world units.
 */
export function getSeparationRadius(ship: ShipEntity): number {
  const scale = ship.transform.scale;
  return SEPARATION_RADIUS_PER_SCALE * (Number.isFinite(scale) && scale > 0 ? scale : 1);
}

/**
 * Adds a local ship-to-ship separation vector to a heading.
 *
 * Neighbours are found through a per-state spatial grid (rebuilt once per AI
 * tick), weighted by inverse distance and hull radius, and the resulting blend
 * is capped by {@link MAX_SEPARATION_BLEND} so avoidance can never fully
 * override combat intent. The function is allocation-free per ship apart from
 * the reused query buffer and shared scratch vectors.
 *
 * @param {GameState} state - The game state (provides ships and tick index).
 * @param {ShipEntity} ship - The ship being steered.
 * @param {Vector3} heading - Heading vector, modified in place.
 * @returns {number} Applied blend weight (0 when nothing was applied).
 */
export function applySeparationSteering(
  state: GameState,
  ship: ShipEntity,
  heading: Vector3,
): number {
  const ships = state.queries?.ships?.entities as ShipEntity[] | undefined;
  if (!ships || ships.length <= 1) return 0;

  const tickIndex = state.ai?.tickIndex ?? 0;
  const scratch = getScratch(state);
  if (scratch.tickIndex !== tickIndex) {
    scratch.grid.repopulate(ships, SEPARATION_CELL_SIZE);
    scratch.tickIndex = tickIndex;
  }

  const radius = getSeparationRadius(ship);
  const neighbors = scratch.grid.query(ship.transform.position, radius, scratch.neighbors);
  if (neighbors.length === 0) return 0;

  const push = TEMP_DECISION_SEPARATION.set(0, 0, 0);
  let hasContribution = false;
  for (const other of neighbors) {
    if (other === ship || !other.ship || other.ship.hp <= 0) continue;

    const dx = ship.transform.position.x - other.transform.position.x;
    const dy = ship.transform.position.y - other.transform.position.y;
    const dz = ship.transform.position.z - other.transform.position.z;
    const distanceSq = dx * dx + dy * dy + dz * dz;

    if (distanceSq < 1e-8) {
      // Exactly co-located: push along a stable axis, opposite for each ship.
      push.x += ship.id < other.id ? -1 : 1;
      hasContribution = true;
      continue;
    }

    const combinedRadius = radius + getSeparationRadius(other);
    if (distanceSq >= combinedRadius * combinedRadius) continue;

    const distance = Math.sqrt(distanceSq);
    const overlap = 1 - distance / combinedRadius;
    const weight = overlap / distance;
    push.x += dx * weight;
    push.y += dy * weight;
    push.z += dz * weight;
    hasContribution = true;
  }

  if (!hasContribution) return 0;

  const magnitude = push.length();
  if (magnitude < 1e-8) return 0;
  push.divideScalar(magnitude);

  // A push exactly opposite the heading cannot change course after
  // renormalization, so choose a stable lateral escape direction instead.
  if (heading.lengthSq() > 1e-8) {
    const along = heading.dot(push) / heading.length();
    if (along < -0.95) {
      push.crossVectors(heading, WORLD_UP);
      if (push.lengthSq() < 1e-8) {
        push.set(1, 0, 0);
      } else {
        push.normalize();
      }
      if ((hashToInt(ship.id) & 1) === 0) push.negate();
    }
  }

  const blend = Math.min(MAX_SEPARATION_BLEND, magnitude * SEPARATION_GAIN);
  heading.addScaledVector(push, blend);
  const length = heading.length();
  if (length > 1e-8) heading.divideScalar(length);
  return blend;
}
