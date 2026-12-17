/**
 * Pure, deterministic, zero-allocation cinematic spectator camera director.
 *
 * Evaluates active points of interest (capital kills, capital-ship clashes,
 * fighter/corvette dogfight clusters, and fleet centroid overview), enforces
 * hysteresis (`minHoldSeconds` + `switchScoreMargin`) to prevent camera
 * whiplash, and smoothly damps `outTarget` and `outOffset` in-place.
 */
import type { ExplosionEvent, ShipEntity, ShipHull } from '../../types/index.js';

/** Reason code describing why the Auto-Cam Director chose its current focus. */
export type AutoCamReason = 'capital-kill' | 'capital-clash' | 'dogfight' | 'overview';

/** Configuration parameters for the Auto-Cam Director. */
export interface AutoCamConfig {
  /** Minimum seconds to hold the current valid focus before switching. */
  minHoldSeconds: number;
  /** Score multiplier required for a new candidate to preempt the current focus. */
  switchScoreMargin: number;
  /** Exponential damping rate (per second) for `outTarget`. */
  targetDamping: number;
  /** Exponential damping rate (per second) for `outOffset`. */
  offsetDamping: number;
}

/** Default Auto-Cam Director tuning. */
export const DEFAULT_AUTO_CAM_CONFIG: AutoCamConfig = {
  minHoldSeconds: 4.0,
  switchScoreMargin: 1.35,
  targetDamping: 3.5,
  offsetDamping: 2.5,
};

/** Mutable 3D vector shape (satisfied by `THREE.Vector3` and plain `{ x, y, z }`). */
export interface MutableVec3 {
  x: number;
  y: number;
  z: number;
}

/** Persistent state for the Auto-Cam Director across frames. */
export interface AutoCamDirectorState {
  currentFocusShipId: number | null;
  currentReason: AutoCamReason;
  currentScore: number;
  holdElapsed: number;
  initialized: boolean;
}

/** Result returned by `stepAutoCamDirector`. */
export interface AutoCamStepResult {
  focusShipId: number | null;
  reason: AutoCamReason;
  score: number;
}

const CAPITAL_CLASH_MAX_DIST = 600;
const DOGFIGHT_CLUSTER_RADIUS = 220;
const DOGFIGHT_ENGAGE_RADIUS = 300;

function clamp01(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

function isCapitalHull(hull: ShipHull): boolean {
  return hull === 'carrier' || hull === 'destroyer';
}

function distanceSq(
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
): number {
  const dx = ax - bx;
  const dy = ay - by;
  const dz = az - bz;
  return dx * dx + dy * dy + dz * dz;
}

function findShipById(ships: readonly ShipEntity[], id: number): ShipEntity | null {
  for (let i = 0; i < ships.length; i++) {
    const ship = ships[i];
    if (ship && ship.id === id && ship.ship.hp > 0) {
      return ship;
    }
  }
  return null;
}

/**
 * Creates a fresh Auto-Cam Director state.
 */
export function createAutoCamDirectorState(): AutoCamDirectorState {
  return {
    currentFocusShipId: null,
    currentReason: 'overview',
    currentScore: 0,
    holdElapsed: 0,
    initialized: false,
  };
}

/**
 * Resets an existing Auto-Cam Director state in-place.
 */
export function resetAutoCamDirectorState(state: AutoCamDirectorState): void {
  state.currentFocusShipId = null;
  state.currentReason = 'overview';
  state.currentScore = 0;
  state.holdElapsed = 0;
  state.initialized = false;
}

/**
 * Advances the Auto-Cam Director by `dt` seconds, updating `director` and
 * smoothly damping `outTarget` and `outOffset` in-place with zero allocations.
 */
export function stepAutoCamDirector(
  director: AutoCamDirectorState,
  ships: readonly ShipEntity[],
  explosions: readonly ExplosionEvent[],
  dt: number,
  outTarget: MutableVec3,
  outOffset: MutableVec3,
  config: AutoCamConfig = DEFAULT_AUTO_CAM_CONFIG,
): AutoCamStepResult {
  const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
  director.holdElapsed += safeDt;

  // 1. Evaluate best candidate POI across all categories.
  let bestFocusShipId: number | null = null;
  let bestReason: AutoCamReason = 'overview';
  let bestScore = 0;
  let bestTargetX = 0;
  let bestTargetY = 0;
  let bestTargetZ = 0;
  let bestOffsetX = 0;
  let bestOffsetY = 120;
  let bestOffsetZ = 320;

  // 1a. Recent capital explosions (highest priority: score 600..1000).
  let bestExplosionId = -1;
  for (let i = 0; i < explosions.length; i++) {
    const exp = explosions[i];
    if (!exp || !isCapitalHull(exp.hull)) continue;
    if (exp.duration <= 0 || exp.elapsed < 0 || exp.elapsed >= exp.duration) continue;

    const recency = 1 - clamp01(exp.elapsed / exp.duration);
    const base = exp.hull === 'carrier' ? 1000 : 800;
    const score = base * (0.75 + 0.25 * recency);

    if (score > bestScore || (score === bestScore && exp.id > bestExplosionId)) {
      bestScore = score;
      bestExplosionId = exp.id;
      bestFocusShipId = null;
      bestReason = 'capital-kill';
      bestTargetX = exp.position.x;
      bestTargetY = exp.position.y;
      bestTargetZ = exp.position.z;
      bestOffsetX = 0;
      bestOffsetY = exp.hull === 'carrier' ? 55 : 45;
      bestOffsetZ = exp.hull === 'carrier' ? 160 : 130;
    }
  }

  // 1b. Capital-ship close combat (score 200..400).
  const maxClashDistSq = CAPITAL_CLASH_MAX_DIST * CAPITAL_CLASH_MAX_DIST;
  for (let i = 0; i < ships.length; i++) {
    const shipA = ships[i];
    if (!shipA || shipA.ship.hp <= 0 || !isCapitalHull(shipA.ship.hull)) continue;

    const ax = shipA.transform.position.x;
    const ay = shipA.transform.position.y;
    const az = shipA.transform.position.z;

    let nearestEnemy: ShipEntity | null = null;
    let nearestDistSq = maxClashDistSq;

    for (let j = 0; j < ships.length; j++) {
      const shipB = ships[j];
      if (!shipB || shipB.ship.hp <= 0 || shipB.ship.team === shipA.ship.team) continue;

      const dSq = distanceSq(
        ax,
        ay,
        az,
        shipB.transform.position.x,
        shipB.transform.position.y,
        shipB.transform.position.z,
      );
      if (dSq <= nearestDistSq) {
        nearestDistSq = dSq;
        nearestEnemy = shipB;
      }
    }

    if (!nearestEnemy) continue;

    const dist = Math.sqrt(nearestDistSq);
    const proximity = 1 - clamp01(dist / CAPITAL_CLASH_MAX_DIST);
    const hpRatio = shipA.ship.maxHp > 0 ? clamp01(shipA.ship.hp / shipA.ship.maxHp) : 1;
    const enemyCapitalBonus = isCapitalHull(nearestEnemy.ship.hull) ? 50 : 0;
    const score = 200 + 120 * proximity + enemyCapitalBonus + (1 - hpRatio) * 30;

    if (
      score > bestScore ||
      (score === bestScore && (bestFocusShipId === null || shipA.id < bestFocusShipId))
    ) {
      bestScore = score;
      bestFocusShipId = shipA.id;
      bestReason = 'capital-clash';
      bestTargetX = ax * 0.75 + nearestEnemy.transform.position.x * 0.25;
      bestTargetY = ay * 0.75 + nearestEnemy.transform.position.y * 0.25;
      bestTargetZ = az * 0.75 + nearestEnemy.transform.position.z * 0.25;
      bestOffsetX = 0;
      bestOffsetY = shipA.ship.hull === 'carrier' ? 45 : 35;
      bestOffsetZ = shipA.ship.hull === 'carrier' ? 140 : 110;
    }
  }

  // 1c. Fighter / corvette / frigate dogfight clusters (score 60..160).
  const clusterRadiusSq = DOGFIGHT_CLUSTER_RADIUS * DOGFIGHT_CLUSTER_RADIUS;
  const engageRadiusSq = DOGFIGHT_ENGAGE_RADIUS * DOGFIGHT_ENGAGE_RADIUS;
  for (let i = 0; i < ships.length; i++) {
    const shipA = ships[i];
    if (!shipA || shipA.ship.hp <= 0 || isCapitalHull(shipA.ship.hull)) continue;

    const ax = shipA.transform.position.x;
    const ay = shipA.transform.position.y;
    const az = shipA.transform.position.z;

    let clusterCount = 0;
    let nearestEnemy: ShipEntity | null = null;
    let nearestEnemyDistSq = engageRadiusSq;

    for (let j = 0; j < ships.length; j++) {
      const shipB = ships[j];
      if (!shipB || shipB.ship.hp <= 0) continue;

      const dSq = distanceSq(
        ax,
        ay,
        az,
        shipB.transform.position.x,
        shipB.transform.position.y,
        shipB.transform.position.z,
      );
      if (dSq <= clusterRadiusSq) {
        clusterCount++;
      }
      if (shipB.ship.team !== shipA.ship.team && dSq <= nearestEnemyDistSq) {
        nearestEnemyDistSq = dSq;
        nearestEnemy = shipB;
      }
    }

    if (!nearestEnemy) continue;

    const proximity = 1 - clamp01(Math.sqrt(nearestEnemyDistSq) / DOGFIGHT_ENGAGE_RADIUS);
    const density = clamp01((clusterCount - 1) / 6);
    const score = 60 + 60 * density + 40 * proximity;

    if (
      score > bestScore ||
      (score === bestScore && (bestFocusShipId === null || shipA.id < bestFocusShipId))
    ) {
      bestScore = score;
      bestFocusShipId = shipA.id;
      bestReason = 'dogfight';
      bestTargetX = ax * 0.8 + nearestEnemy.transform.position.x * 0.2;
      bestTargetY = ay * 0.8 + nearestEnemy.transform.position.y * 0.2;
      bestTargetZ = az * 0.8 + nearestEnemy.transform.position.z * 0.2;
      bestOffsetX = 0;
      bestOffsetY = 18;
      bestOffsetZ = 55;
    }
  }

  // 1d. Fleet centroid overview fallback when no combat POI is active.
  if (bestScore === 0) {
    let aliveCount = 0;
    let sumX = 0;
    let sumY = 0;
    let sumZ = 0;

    for (let i = 0; i < ships.length; i++) {
      const ship = ships[i];
      if (!ship || ship.ship.hp <= 0) continue;
      aliveCount++;
      sumX += ship.transform.position.x;
      sumY += ship.transform.position.y;
      sumZ += ship.transform.position.z;
    }

    if (aliveCount > 0) {
      const cx = sumX / aliveCount;
      const cy = sumY / aliveCount;
      const cz = sumZ / aliveCount;

      let maxSpreadSq = 0;
      for (let i = 0; i < ships.length; i++) {
        const ship = ships[i];
        if (!ship || ship.ship.hp <= 0) continue;
        const dSq = distanceSq(
          cx,
          cy,
          cz,
          ship.transform.position.x,
          ship.transform.position.y,
          ship.transform.position.z,
        );
        if (dSq > maxSpreadSq) maxSpreadSq = dSq;
      }

      const maxSpread = Math.sqrt(maxSpreadSq);
      bestScore = 10;
      bestReason = 'overview';
      bestFocusShipId = null;
      bestTargetX = cx;
      bestTargetY = cy;
      bestTargetZ = cz;
      bestOffsetX = 0;
      bestOffsetY = Math.max(80, maxSpread * 0.45);
      bestOffsetZ = Math.max(220, maxSpread * 1.15);
    }
  }

  // 2. Enforce hysteresis (`minHoldSeconds` + `switchScoreMargin`).
  let desiredTargetX = bestTargetX;
  let desiredTargetY = bestTargetY;
  let desiredTargetZ = bestTargetZ;
  let desiredOffsetX = bestOffsetX;
  let desiredOffsetY = bestOffsetY;
  let desiredOffsetZ = bestOffsetZ;

  if (!director.initialized) {
    director.initialized = true;
    director.currentFocusShipId = bestFocusShipId;
    director.currentReason = bestReason;
    director.currentScore = bestScore;
    director.holdElapsed = 0;
  } else {
    const sameFocus =
      bestFocusShipId === director.currentFocusShipId && bestReason === director.currentReason;

    if (sameFocus) {
      director.currentScore = bestScore;
    } else {
      // Check if the currently focused target is still valid.
      let currentShip: ShipEntity | null = null;
      let currentValid = false;

      if (director.currentFocusShipId !== null) {
        currentShip = findShipById(ships, director.currentFocusShipId);
        currentValid = currentShip !== null;
      } else if (director.currentReason === 'capital-kill') {
        currentValid = bestReason === 'capital-kill';
      } else {
        currentValid = director.currentReason === 'overview';
      }

      const holdActive = currentValid && director.holdElapsed < config.minHoldSeconds;
      const marginMet =
        !currentValid || bestScore >= director.currentScore * config.switchScoreMargin;

      if (holdActive || !marginMet) {
        // Keep current focus and track its live position if it is a living ship.
        if (currentShip !== null) {
          desiredTargetX = currentShip.transform.position.x;
          desiredTargetY = currentShip.transform.position.y;
          desiredTargetZ = currentShip.transform.position.z;
          desiredOffsetX = 0;
          desiredOffsetY = isCapitalHull(currentShip.ship.hull) ? 40 : 18;
          desiredOffsetZ = isCapitalHull(currentShip.ship.hull) ? 120 : 55;
        } else if (director.currentReason === 'overview') {
          let aliveCount = 0;
          let sumX = 0;
          let sumY = 0;
          let sumZ = 0;
          for (let i = 0; i < ships.length; i++) {
            const ship = ships[i];
            if (!ship || ship.ship.hp <= 0) continue;
            aliveCount++;
            sumX += ship.transform.position.x;
            sumY += ship.transform.position.y;
            sumZ += ship.transform.position.z;
          }
          if (aliveCount > 0) {
            desiredTargetX = sumX / aliveCount;
            desiredTargetY = sumY / aliveCount;
            desiredTargetZ = sumZ / aliveCount;
            desiredOffsetX = 0;
            desiredOffsetY = 120;
            desiredOffsetZ = 320;
          } else {
            desiredTargetX = 0;
            desiredTargetY = 0;
            desiredTargetZ = 0;
            desiredOffsetX = 0;
            desiredOffsetY = 120;
            desiredOffsetZ = 320;
          }
        }
      } else {
        director.currentFocusShipId = bestFocusShipId;
        director.currentReason = bestReason;
        director.currentScore = bestScore;
        director.holdElapsed = 0;
      }
    }
  }

  // 3. Smoothly exponentially damp `outTarget` and `outOffset` in-place.
  if (safeDt > 0) {
    const alphaTarget = 1 - Math.exp(-Math.max(0, config.targetDamping) * safeDt);
    const alphaOffset = 1 - Math.exp(-Math.max(0, config.offsetDamping) * safeDt);

    outTarget.x += (desiredTargetX - outTarget.x) * alphaTarget;
    outTarget.y += (desiredTargetY - outTarget.y) * alphaTarget;
    outTarget.z += (desiredTargetZ - outTarget.z) * alphaTarget;

    outOffset.x += (desiredOffsetX - outOffset.x) * alphaOffset;
    outOffset.y += (desiredOffsetY - outOffset.y) * alphaOffset;
    outOffset.z += (desiredOffsetZ - outOffset.z) * alphaOffset;
  }

  return {
    focusShipId: director.currentFocusShipId,
    reason: director.currentReason,
    score: director.currentScore,
  };
}
