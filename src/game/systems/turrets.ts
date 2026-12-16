import { Vector3 } from 'three';
import type { Quaternion } from 'three';
import type {
  GameState,
  ProjectileEntity,
  ShipEntity,
  TurretEntity,
  TurretSpec,
} from '../../types/index.js';
import { recordShotHelper } from '../metrics.js';
import { fireProjectile, TEMP_POS } from './projectiles.js';
import { destroyEntity } from '../state.js';
import { asKinematicBody } from '../physics/safeKinematics.js';
import { enqueueKinematicTransform } from '../physics/kinematicBatch.js';
import { findPointDefenseTarget } from '../utils/targetSelection.js';
import {
  TEMP_TURRET_DIR,
  TEMP_QUAT as TURRET_TEMP_QUAT,
  TEMP_LOCAL_DIR,
  TEMP_TARGET_VEL,
  TEMP_INTERCEPT_TARGET,
} from '../../utils/tempVectors.js';
import { computeInterceptPoint, shouldUseBallisticLead } from '../combat/ballisticLead.js';
import { getShipVelocity } from '../combat/aiming.js';
import { resolveProjectileCategory } from '../../utils/projectileInfo.js';

import { SpatialGrid } from '../../utils/spatialGrid.js';

// Hull size classification for turret priority targeting
const SMALL_HULLS = new Set(['fighter', 'corvette']);
const LARGE_HULLS = new Set(['frigate', 'destroyer', 'carrier']);

const TARGET_GRID_CELL_SIZE = 240;

function hullClass(ship: ShipEntity): number {
  if (SMALL_HULLS.has(ship.ship.hull)) return 0;
  if (LARGE_HULLS.has(ship.ship.hull)) return 1;
  return 2;
}

function createTurretTargetIndex() {
  const shipRank = new Map<ShipEntity, number>();
  return {
    ships: new SpatialGrid<ShipEntity>(TARGET_GRID_CELL_SIZE, (ship) => ship.transform.position),
    shipsByHull: Array.from(
      { length: 3 },
      () => new SpatialGrid<ShipEntity>(TARGET_GRID_CELL_SIZE, (ship) => ship.transform.position),
    ),
    shipRank,
    rank: (ship: ShipEntity) => shipRank.get(ship)!,
    threats: new SpatialGrid<ProjectileEntity>(
      TARGET_GRID_CELL_SIZE,
      (shot) => shot.transform.position,
    ),
    threatRank: new Map<ProjectileEntity, number>(),
    threatCandidates: [] as ProjectileEntity[],
  };
}

const targetIndexes = new WeakMap<GameState, ReturnType<typeof createTurretTargetIndex>>();

function getTargetIndex(state: GameState) {
  let index = targetIndexes.get(state);
  if (!index) {
    index = createTurretTargetIndex();
    targetIndexes.set(state, index);
  }
  return index;
}

function findPriorityTarget(
  index: ReturnType<typeof createTurretTargetIndex>,
  ship: ShipEntity,
  origin: Vector3,
  preferSmall: boolean,
  isEngageable: (candidate: ShipEntity) => boolean,
): ShipEntity | null {
  const isCandidate = (candidate: ShipEntity) =>
    candidate.ship.team !== ship.ship.team && isEngageable(candidate);
  let best: ShipEntity | null = null;
  let bestScore = Infinity;
  const preferredHull = preferSmall ? 0 : 1;
  for (let hull = 0; hull < index.shipsByHull.length; hull++) {
    // Filtering inside the query keeps an unusable preferred hull from
    // shadowing a valid target in another hull grid.
    const candidate = index.shipsByHull[hull]!.queryNearest(origin, isCandidate, index.rank);
    if (!candidate) continue;
    const bonus = hull === preferredHull ? -1000000 : hull === 2 ? 0 : 500000;
    const score = candidate.transform.position.distanceToSquared(origin) + bonus;
    if (
      score < bestScore ||
      (score === bestScore && best && index.rank(candidate) < index.rank(best))
    ) {
      best = candidate;
      bestScore = score;
    }
  }
  return best;
}

/** Checks a ship-local aim direction against the turret's yaw/pitch limits. */
function isDirectionWithinTurretArc(turret: TurretSpec, localDir: Vector3): boolean {
  const yaw = Math.atan2(localDir.x, localDir.z);
  const pitch = Math.asin(Math.max(-1, Math.min(1, localDir.y)));
  const minYaw = turret.minYaw ?? -Math.PI;
  const maxYaw = turret.maxYaw ?? Math.PI;
  const minPitch = turret.minPitch ?? -Math.PI / 2;
  const maxPitch = turret.maxPitch ?? Math.PI / 2;
  return yaw >= minYaw && yaw <= maxYaw && pitch >= minPitch && pitch <= maxPitch;
}

/** Checks whether a world position is in range and inside the turret arc. */
function isWithinTurretLimits(
  turret: TurretSpec,
  invRotation: Quaternion,
  origin: Vector3,
  targetPosition: Vector3,
): boolean {
  const toTarget = TEMP_TURRET_DIR.copy(targetPosition).sub(origin);
  const distanceSq = toTarget.lengthSq();
  const range = Math.max(0, turret.range);
  if (distanceSq > range * range) return false;
  if (distanceSq <= 1e-10) return true;
  toTarget.divideScalar(Math.sqrt(distanceSq));
  const localDir = TEMP_LOCAL_DIR.copy(toTarget).applyQuaternion(invRotation);
  return isDirectionWithinTurretArc(turret, localDir);
}

function getTurretWorldPosition(ship: ShipEntity, turret: TurretSpec): Vector3 {
  const world = TEMP_POS.copy(turret.offset).multiplyScalar(ship.transform.scale);
  world.applyQuaternion(ship.transform.rotation).add(ship.transform.position);
  return world;
}

/**
 * Updates all independent turret entities.
 *
 * @param {GameState} state - The game state.
 * @param {number} delta - The time step.
 */
export function updateTurrets(state: GameState, delta: number): void {
  const turrets = state.queries.turrets.entities as TurretEntity[];
  let index: ReturnType<typeof createTurretTargetIndex> | undefined;
  let threatsBuilt = false;
  let hullsBuilt = false;
  for (const t of turrets) {
    const ship = t.turret.parent;
    const origin = getTurretWorldPosition(ship, t.turret);
    enqueueKinematicTransform(state, asKinematicBody(t.rigidBody), origin);

    t.turret.cooldown = Math.max(0, t.turret.cooldown - delta);
    if (t.turret.cooldown > 0) continue;

    if (!index) {
      index = getTargetIndex(state);
      index.shipRank.clear();
      const ships = state.queries.ships.entities as ShipEntity[];
      index.ships.repopulate(ships);
      for (let i = 0; i < ships.length; i++) index.shipRank.set(ships[i]!, i);
    }

    const invRotation = TURRET_TEMP_QUAT.copy(ship.transform.rotation).invert();
    const canEngage = (candidate: ShipEntity) =>
      isWithinTurretLimits(t.turret, invRotation, origin, candidate.transform.position);

    let target: ShipEntity | null = null;
    let projectileTarget: ProjectileEntity | null = null;
    if (t.turret.priority === 'antiProjectile') {
      if (!threatsBuilt) {
        index.threats.clear();
        index.threatRank.clear();
        const projectiles = state.queries.projectiles.entities as ProjectileEntity[];
        for (let i = 0; i < projectiles.length; i++) {
          const projectile = projectiles[i]!;
          const { homing, category } = projectile.projectile;
          if (!homing && category !== 'missile' && category !== 'torpedo') continue;
          index.threats.insert(projectile);
          index.threatRank.set(projectile, i);
        }
        threatsBuilt = true;
      }
      const threats = index.threats.queryBroad(
        origin,
        Math.max(0, t.turret.range),
        index.threatCandidates,
      );
      // Drop threats outside the turret arc so an unreachable threat cannot
      // shadow another interceptable one (or a ship fallback).
      let kept = 0;
      for (let i = 0; i < threats.length; i++) {
        const threat = threats[i]!;
        if (isWithinTurretLimits(t.turret, invRotation, origin, threat.transform.position)) {
          threats[kept++] = threat;
        }
      }
      threats.length = kept;
      projectileTarget = findPointDefenseTarget(
        state,
        {
          origin,
          team: ship.ship.team,
          maxRange: t.turret.range,
          preferTargetId: ship.id,
        },
        threats,
        index.threatRank,
      );
    }

    if (!projectileTarget && t.turret.priority && t.turret.priority !== 'any') {
      if (!hullsBuilt) {
        for (const grid of index.shipsByHull) grid.clear();
        for (const candidate of index.shipRank.keys()) {
          index.shipsByHull[hullClass(candidate)]!.insert(candidate);
        }
        hullsBuilt = true;
      }
      target = findPriorityTarget(
        index,
        ship,
        origin,
        t.turret.priority === 'antiFighter',
        canEngage,
      );
    }

    if (!projectileTarget && !target) {
      target = index.ships.queryNearest(
        origin,
        (candidate) => candidate.ship.team !== ship.ship.team && canEngage(candidate),
        index.rank,
      );
    }
    if (!projectileTarget && !target) continue;
    const targetPos = projectileTarget
      ? projectileTarget.transform.position
      : target!.transform.position;
    const toTarget = TEMP_TURRET_DIR.copy(targetPos).sub(origin);
    const dist = toTarget.length();
    if (dist > t.turret.range) continue;
    if (dist > 1e-5) toTarget.divideScalar(dist);
    else toTarget.set(0, 0, 1);

    // Lead moving ship targets for ballistic turrets; beams, missiles/torpedoes,
    // and PD shots resolve without ballistic lead.
    const turretCategory =
      t.turret.projectileCategory ?? resolveProjectileCategory(t.turret.bulletType);
    if (
      target &&
      !projectileTarget &&
      shouldUseBallisticLead(turretCategory, t.turret.projectileSpeed)
    ) {
      const targetVelocity = getShipVelocity(target, TEMP_TARGET_VEL);
      computeInterceptPoint(
        origin,
        target.transform.position,
        targetVelocity,
        t.turret.projectileSpeed,
        TEMP_INTERCEPT_TARGET,
      );
      toTarget.copy(TEMP_INTERCEPT_TARGET).sub(origin);
      const leadLenSq = toTarget.lengthSq();
      if (leadLenSq > 1e-10) {
        toTarget.divideScalar(Math.sqrt(leadLenSq));
      } else {
        toTarget.set(0, 0, 1);
      }
    }

    const localAim = TEMP_LOCAL_DIR.copy(toTarget).applyQuaternion(invRotation);
    if (!isDirectionWithinTurretArc(t.turret, localAim)) continue;
    recordShotHelper(state, ship, projectileTarget ? null : target, dist);

    if (projectileTarget) {
      // Point defense resolves the interception directly: spawning a
      // projectile and destroying its target in the same tick would only
      // create a dummy shot.
      const projectiles = state.queries.projectiles.entities;
      const last = projectiles[projectiles.length - 1];
      const removedRank = index.threatRank.get(projectileTarget)!;
      index.threatRank.delete(projectileTarget);
      destroyEntity(state, projectileTarget);
      // Miniplex fills a removed slot with the tail. Preserve its updated
      // query order for later turrets without rebuilding the projectile grid.
      if (
        last &&
        last !== projectileTarget &&
        projectiles[removedRank] === last &&
        index.threatRank.has(last)
      ) {
        index.threatRank.set(last, removedRank);
      }
    } else {
      fireProjectile(state, ship, toTarget, {
        originPosition: origin,
        override: {
          damage: t.turret.damage,
          projectileSpeed: t.turret.projectileSpeed,
          range: t.turret.range,
          bulletType: t.turret.bulletType,
          damageType: t.turret.damageType,
          targetId: target!.id,
          projectileCategory: t.turret.projectileCategory,
        },
        targetId: target!.id,
      });
    }
    t.turret.cooldown = t.turret.fireRate;
  }
}
