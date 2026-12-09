import type {
  GameState,
  ShipComponent,
  ShipLevelBonuses,
  TurretEntity,
} from '../../types/index.js';
import { calculateLevelBonus, calculateXpForLevel } from '../../config/progression.js';
import { addProgressionEvent, shouldLogProgressionEvent } from './events.js';

/**
 * Creates an initial zeroed state for ship level bonuses.
 *
 * @returns {ShipLevelBonuses} The initial bonus state.
 */
export function createLevelBonusState(): ShipLevelBonuses {
  return {
    hull: 0,
    shield: 0,
    damage: 0,
    shieldRegen: 0,
    repairRate: 0,
    fireRate: 0,
  };
}

function ensureLevelBonuses(ship: ShipComponent): ShipLevelBonuses {
  if (!ship.levelBonuses) {
    ship.levelBonuses = createLevelBonusState();
  }
  return ship.levelBonuses;
}

function normaliseBonus(value: number): number {
  return Math.max(0, value);
}

function recoverBaseStat(current: number, previousBonus: number): number {
  if (!Number.isFinite(current) || current === 0) {
    return 0;
  }
  const divisor = 1 + Math.max(previousBonus, 0);
  if (divisor <= 0) {
    return 0;
  }
  return current / divisor;
}

/**
 * Apply a stat bonus using the standard pattern:
 * recover base stat, apply new bonus, update levelBonuses
 */
function applyStatBonus(currentValue: number, newBonus: number, previousBonus: number): number {
  const normalisedPrevious = normaliseBonus(previousBonus);
  const baseStat = recoverBaseStat(currentValue, normalisedPrevious);
  return baseStat * (1 + newBonus);
}

function recoverBaseCooldown(current: number, previousBonus: number): number {
  if (!Number.isFinite(current) || current === 0) {
    return 0;
  }
  return current * (1 + Math.max(previousBonus, 0));
}

/**
 * Applies a fire-rate bonus to a cooldown stat. `fireRate` fields store the
 * seconds between shots, so a positive bonus shortens the cooldown instead of
 * lengthening it (the inverse of {@link applyStatBonus}).
 */
function applyCooldownBonus(currentValue: number, newBonus: number, previousBonus: number): number {
  const normalisedPrevious = normaliseBonus(previousBonus);
  const baseCooldown = recoverBaseCooldown(currentValue, normalisedPrevious);
  const divisor = 1 + normaliseBonus(newBonus);
  if (divisor <= 0) {
    return baseCooldown;
  }
  return baseCooldown / divisor;
}

/**
 * Recalculates and applies stats bonuses to a ship based on its current level.
 * Handles derived stats like maxHp, maxShield, damage, etc.
 *
 * @param {ShipComponent} ship - The ship to update.
 * @param {Iterable<TurretEntity>} [turrets] - Turrets owned by the ship, scaled alongside it.
 */
export function applyLevelUpBonuses(ship: ShipComponent, turrets?: Iterable<TurretEntity>): void {
  const levelBonuses = ensureLevelBonuses(ship);

  const hullBonus = normaliseBonus(calculateLevelBonus('hull', ship.level));
  const shieldBonus = normaliseBonus(calculateLevelBonus('shield', ship.level));
  const damageBonus = normaliseBonus(calculateLevelBonus('damage', ship.level));
  const shieldRegenBonus = normaliseBonus(calculateLevelBonus('shieldRegen', ship.level));
  const repairBonus = normaliseBonus(calculateLevelBonus('repairRate', ship.level));
  const fireRateBonus = normaliseBonus(calculateLevelBonus('fireRate', ship.level));

  // Hull: special case - also updates hp with healing
  const previousMaxHp = ship.maxHp;
  const newMaxHp = applyStatBonus(previousMaxHp, hullBonus, levelBonuses.hull);
  ship.maxHp = newMaxHp;
  ship.hp = Math.min(newMaxHp, ship.hp + (newMaxHp - previousMaxHp));
  levelBonuses.hull = hullBonus;

  // Shield
  ship.maxShield = applyStatBonus(ship.maxShield, shieldBonus, levelBonuses.shield);
  levelBonuses.shield = shieldBonus;

  // Damage
  const previousDamageBonus = levelBonuses.damage;
  ship.damage = applyStatBonus(ship.damage, damageBonus, previousDamageBonus);
  levelBonuses.damage = damageBonus;

  // Shield Regen
  ship.shieldRegen = applyStatBonus(
    ship.shieldRegen ?? 0,
    shieldRegenBonus,
    levelBonuses.shieldRegen,
  );
  levelBonuses.shieldRegen = shieldRegenBonus;

  // Fire Rate: `fireRate` is the seconds-between-shots cooldown, so the bonus shortens it.
  const previousFireRateBonus = levelBonuses.fireRate;
  ship.fireRate = applyCooldownBonus(ship.fireRate, fireRateBonus, previousFireRateBonus);
  levelBonuses.fireRate = fireRateBonus;

  // Turrets carry their own copies of damage/cooldown stats, so scale them with the ship.
  if (turrets) {
    for (const turret of turrets) {
      const turretComponent = turret.turret;
      turretComponent.damage = applyStatBonus(
        turretComponent.damage,
        damageBonus,
        previousDamageBonus,
      );
      turretComponent.fireRate = applyCooldownBonus(
        turretComponent.fireRate,
        fireRateBonus,
        previousFireRateBonus,
      );
      turretComponent.cooldown = applyCooldownBonus(
        turretComponent.cooldown,
        fireRateBonus,
        previousFireRateBonus,
      );
    }
  }

  // Repair Rate: special case - applies to all subsystems
  for (const subsystem of Object.values(ship.subsystems)) {
    if (!subsystem) continue;
    subsystem.repairRate = applyStatBonus(
      subsystem.repairRate,
      repairBonus,
      levelBonuses.repairRate,
    );
  }
  levelBonuses.repairRate = repairBonus;
}

/**
 * Checks if a ship has enough XP to level up and applies the level up if so.
 * Can trigger multiple level ups if enough XP is accumulated.
 *
 * @param {ShipComponent} ship - The ship to check.
 * @param {GameState | null} [state] - The game state (for events).
 * @param {number} [shipId] - The ship ID (for events).
 * @returns {boolean} True if the ship leveled up at least once.
 */
export function checkLevelUp(
  ship: ShipComponent,
  state?: GameState | null,
  shipId?: number,
): boolean {
  let leveledUp = false;

  while (ship.xp >= ship.xpToNext) {
    const oldLevel = ship.level;
    ship.level += 1;
    ship.xp -= ship.xpToNext;
    ship.xpToNext = calculateXpForLevel(ship.level + 1) - calculateXpForLevel(ship.level);

    if (shouldLogProgressionEvent(state, shipId) && shipId !== undefined) {
      addProgressionEvent(state, shipId, {
        type: 'levelup',
        details: `Level ${oldLevel} → ${ship.level}`,
      });
    }

    const turrets = shipId !== undefined ? state?.turretsByShip?.get(shipId) : undefined;
    applyLevelUpBonuses(ship, turrets);
    leveledUp = true;
  }

  return leveledUp;
}
