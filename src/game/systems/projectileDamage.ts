import type {
  GameEntity,
  GameState,
  ProjectileEntity,
  ShipEntity,
  ShieldRipple,
} from '../../types/index.js';
import { resolveProjectileCategory } from '../../utils/projectileInfo.js';
import { awardDamageXp, awardKillXp } from '../progression.js';
import { applySubsystemDamage } from '../subsystems.js';
import { applyDamageResultToShip, calculateEffectiveDamage } from '../combat/damage.js';
import {
  applyDirectionalShieldDamage,
  ensureShipShieldArcs,
  resolveHitShieldArc,
  sumShieldArcs,
} from '../combat/directionalShields.js';
import { emitShipKillExplosion } from '../explosions.js';
import { recordImpactVfxEvent } from '../impactEvents.js';
import { recordMatchDamage, recordMatchKill } from '../matchStats.js';
import { AI_CONFIG } from '../config.js';
import {
  accumulateInterruptDamage,
  queueInterrupt,
  queueTargetLossInterrupts,
} from './decision/interrupts.js';
import { safeNormalize } from '../../utils/steering.js';
import { appendCappedMutable } from '../../utils/cappedBuffer.js';
import type { SpatialHash } from '../utils/spatialHash.js';
import { TEMP_PROJECTILE_DAMAGE_RIPPLE_DIR as TEMP_RIPPLE_DIR } from '../../utils/tempVectors.js';

// Per-state reusable buffers. Keyed off GameState so two states stepped in the
// same process cannot share scratch data (see src/game/AGENTS.md).
export interface ProjectileDamageBuffers {
  shipHash: SpatialHash<ShipEntity> | null;
  shipsById: Map<number, ShipEntity>;
  targets: ShipEntity[];
  aoeTargets: ShipEntity[];
  toRemove: Set<GameEntity>;
  targeters: Map<number, ShipEntity[]>;
  targetersBuilt: boolean;
}

const damageBuffersByState = new WeakMap<GameState, ProjectileDamageBuffers>();

export function getDamageBuffers(state: GameState): ProjectileDamageBuffers {
  let buffers = damageBuffersByState.get(state);
  if (!buffers) {
    buffers = {
      shipHash: null,
      shipsById: new Map(),
      targets: [],
      aoeTargets: [],
      toRemove: new Set(),
      targeters: new Map(),
      targetersBuilt: false,
    };
    damageBuffersByState.set(state, buffers);
  }
  return buffers;
}

export const AOE_FALLOFF_MIN_MULTIPLIER = 0.25;

/**
 * Computes the radial splash damage multiplier for an AoE detonation.
 *
 * Uses a linear falloff from 1.0 at the detonation origin down to a floor of
 * `AOE_FALLOFF_MIN_MULTIPLIER` (0.25) at the outer edge (`distance === radius`).
 *
 * @param {number} distance - Distance from detonation origin to target.
 * @param {number} radius - AoE radius.
 * @returns {number} Damage multiplier in [AOE_FALLOFF_MIN_MULTIPLIER, 1].
 */
export function computeAoeFalloffMultiplier(distance: number, radius: number): number {
  if (radius <= 0 || distance <= 0) return 1;
  const normalizedDistance = Math.min(1, distance / radius);
  return Math.max(AOE_FALLOFF_MIN_MULTIPLIER, 1 - normalizedDistance);
}

/**
 * Result of applying projectile damage.
 */
export interface ProjectileDamageOutcome {
  totalDamage: number;
  hullDamage: number;
  destroyed: boolean;
}

/**
 * Applies damage from a projectile impact to a ship.
 *
 * @param {GameState} state - The game state.
 * @param {ProjectileEntity} projectile - The projectile that hit.
 * @param {ShipEntity} ship - The ship that was hit.
 * @param {ShipEntity[]} ships - List of all ships (for context).
 * @param {Map<number, ShipEntity>} shipsById - Lookup map for ships.
 * @param {ProjectileDamageBuffers} buffers - Per-state reusable damage buffers.
 * @param {number} [damageMultiplier=1] - Optional damage multiplier (e.g., radial AoE falloff).
 * @returns {ProjectileDamageOutcome} The outcome of the damage application.
 */
export function applyProjectileDamage(
  state: GameState,
  projectile: ProjectileEntity,
  ship: ShipEntity,
  ships: ShipEntity[],
  shipsById: Map<number, ShipEntity>,
  buffers: ProjectileDamageBuffers,
  damageMultiplier = 1,
): ProjectileDamageOutcome {
  const projectileCategory =
    projectile.projectile.category ?? resolveProjectileCategory(projectile.projectile.bulletType);
  const scaledDamage = projectile.projectile.damage * Math.max(0, damageMultiplier);
  const shieldArcs = ensureShipShieldArcs(ship);
  const hitArc = shieldArcs
    ? resolveHitShieldArc(
        ship.transform.position,
        ship.transform.rotation,
        projectile.transform.position,
      )
    : undefined;
  const effectiveShield = shieldArcs && hitArc ? shieldArcs[hitArc] : ship.ship.shield;

  const damageResult = calculateEffectiveDamage(
    scaledDamage,
    projectile.projectile.damageType,
    effectiveShield,
    ship.ship.armor,
  );

  const manager = state.ai;
  const sourceMeta = {
    id: projectile.projectile.sourceId ?? undefined,
    team: projectile.projectile.team,
    bulletType: projectile.projectile.bulletType,
    category: projectileCategory,
  };
  const attackerShip = sourceMeta.id
    ? shipsById.get(sourceMeta.id)
    : ships.find((s) => s.ship.team === sourceMeta.team);
  const shieldHit = damageResult.shieldDamage > 0 && effectiveShield > 0;

  const outcome = applyDamageResultToShip({
    state,
    ship,
    damageResult,
    source: sourceMeta,
    rngSeed: projectile.id + state.time,
    callbacks: {
      emitShieldRipple: ({ strength }) => {
        TEMP_RIPPLE_DIR.copy(projectile.transform.position).sub(ship.transform.position);
        safeNormalize(TEMP_RIPPLE_DIR, TEMP_RIPPLE_DIR);
        const ripple: ShieldRipple = {
          dir: TEMP_RIPPLE_DIR.clone(),
          t0: state.time,
          amp: strength,
        };
        const list = (ship.shieldRipples ??= []);
        appendCappedMutable(list, ripple, 64);
      },
      applySubsystemDamage: (component, hullDamage, rng) => {
        applySubsystemDamage(component, hullDamage, rng);
      },
      onDamageApplied: ({ totalDamage, hullDamage }) => {
        if (totalDamage > 0) {
          recordMatchDamage(state, {
            attackerId: attackerShip?.id ?? sourceMeta.id,
            attackerTeam: sourceMeta.team,
            attackerHull: attackerShip?.ship.hull,
            damageType: projectile.projectile.damageType,
            amount: totalDamage,
          });
        }
        if (totalDamage > 0 && attackerShip) {
          awardDamageXp(
            attackerShip.ship,
            totalDamage,
            state,
            attackerShip.id,
            projectile.projectile.bulletType,
            projectileCategory,
          );
        }

        if (manager && hullDamage > 0) {
          const accumulated = accumulateInterruptDamage(
            manager,
            ship.id,
            hullDamage,
            manager.tickIndex,
          );
          const maxHp = Math.max(1, ship.ship.maxHp);
          if (accumulated / maxHp >= (AI_CONFIG.interruptHpDrop ?? 0.1)) {
            queueInterrupt(manager, {
              shipId: ship.id,
              reason: 'hp-drop',
              tick: manager.tickIndex,
              sourceId: projectile.id,
            });
          }
        }
      },
      onKill: () => {
        if (manager) {
          if (!buffers.targetersBuilt) {
            for (const candidate of ships) {
              const targetId = candidate.ai?.targetId;
              if (targetId == null || targetId === candidate.id) continue;
              const targeters = buffers.targeters.get(targetId);
              if (targeters) targeters.push(candidate);
              else buffers.targeters.set(targetId, [candidate]);
            }
            buffers.targetersBuilt = true;
          }
          queueTargetLossInterrupts(manager, buffers.targeters.get(ship.id), ship.id);
        }
        if (attackerShip) {
          awardKillXp(attackerShip.ship, ship.ship.maxHp, state, attackerShip.id);
        }
        recordMatchKill(state, {
          killerId: attackerShip?.id ?? sourceMeta.id,
          killerTeam: sourceMeta.team,
          killerHull: attackerShip?.ship.hull,
          victimHull: ship.ship.hull,
        });
        emitShipKillExplosion(state, ship, projectile);
      },
    },
  });

  if (shieldArcs && hitArc) {
    if (damageResult.shieldDamage > 0) {
      applyDirectionalShieldDamage(shieldArcs, hitArc, damageResult.shieldDamage);
    }
    ship.ship.shield = sumShieldArcs(shieldArcs);
  }

  if (outcome.totalDamage > 0) {
    recordImpactVfxEvent(state, {
      position: projectile.transform.position,
      damageType: projectile.projectile.damageType,
      shieldHit,
      damage: outcome.totalDamage,
      targetHull: ship.ship.hull,
    });
  }

  return outcome;
}
