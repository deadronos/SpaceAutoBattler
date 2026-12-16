import {
  AFTERBURNER_CONFIGS,
  DEFAULT_SALVO_CONFIGS,
  type AfterburnerConfig,
  type SalvoConfig,
} from '../../config/combatRhythms.js';
import type { ProjectileCategory } from '../../types/combat.js';
import type { ShipHull } from '../../types/index.js';

/**
 * Per-weapon runtime state tracking salvo burst progress and reload state.
 */
export interface SalvoRuntime {
  shotsRemaining: number;
  isReloading: boolean;
}

/**
 * Result of consuming a single shot from a salvo runtime.
 */
export interface SalvoStepResult {
  nextCooldown: number;
  isReloading: boolean;
  shotsRemaining: number;
}

/**
 * Per-ship runtime state tracking afterburner energy and hysteresis lock.
 */
export interface AfterburnerRuntime {
  hull: ShipHull;
  energy: number;
  maxEnergy: number;
  active: boolean;
  lockedUntilRecovered: boolean;
}

/**
 * Result of stepping an afterburner runtime for one simulation tick.
 */
export interface AfterburnerStepResult {
  active: boolean;
  speedMultiplier: number;
  energyRatio: number;
}

const salvoRuntimes = new WeakMap<object, SalvoRuntime>();
const afterburnerRuntimes = new WeakMap<object, AfterburnerRuntime>();

function normalizeBurstCount(burstCount: number): number {
  if (!Number.isFinite(burstCount) || burstCount < 1) {
    return 1;
  }
  return Math.floor(burstCount);
}

const SALVO_CONFIG_TABLE: Readonly<Record<string, SalvoConfig>> = DEFAULT_SALVO_CONFIGS;

/**
 * Resolves the salvo configuration for a weapon by category or bulletType key.
 * Returns undefined for weapons without a configured salvo rhythm.
 */
export function getSalvoConfigForWeapon(
  category?: ProjectileCategory | (string & {}) | null,
  bulletType?: string | null,
): SalvoConfig | undefined {
  if (bulletType && SALVO_CONFIG_TABLE[bulletType]) {
    return SALVO_CONFIG_TABLE[bulletType];
  }
  if (category && SALVO_CONFIG_TABLE[category]) {
    return SALVO_CONFIG_TABLE[category];
  }
  if (bulletType) {
    const colonIndex = bulletType.indexOf(':');
    if (colonIndex !== -1) {
      const prefix = bulletType.slice(0, colonIndex);
      if (SALVO_CONFIG_TABLE[prefix]) {
        return SALVO_CONFIG_TABLE[prefix];
      }
      const suffix = bulletType.slice(colonIndex + 1);
      if (SALVO_CONFIG_TABLE[suffix]) {
        return SALVO_CONFIG_TABLE[suffix];
      }
    }
  }
  return undefined;
}

/**
 * Creates a fresh salvo runtime initialized to a full burst.
 */
export function createSalvoRuntime(config: SalvoConfig): SalvoRuntime {
  return {
    shotsRemaining: normalizeBurstCount(config.burstCount),
    isReloading: false,
  };
}

/**
 * Resets an existing salvo runtime back to a full, ready-to-fire burst.
 */
export function resetSalvoRuntime(runtime: SalvoRuntime, config: SalvoConfig): SalvoRuntime {
  runtime.shotsRemaining = normalizeBurstCount(config.burstCount);
  runtime.isReloading = false;
  return runtime;
}

/**
 * Advances the salvo state machine when a shot is fired and returns the next cooldown.
 * When the final shot of a burst is consumed, enters reload state and returns `reloadTime`.
 */
export function consumeSalvoShot(runtime: SalvoRuntime, config: SalvoConfig): SalvoStepResult {
  const burstCount = normalizeBurstCount(config.burstCount);

  if (runtime.isReloading || runtime.shotsRemaining <= 0) {
    runtime.shotsRemaining = burstCount;
    runtime.isReloading = false;
  }

  runtime.shotsRemaining -= 1;

  if (runtime.shotsRemaining <= 0) {
    runtime.shotsRemaining = 0;
    runtime.isReloading = true;
    return {
      nextCooldown: Math.max(0, config.reloadTime),
      isReloading: true,
      shotsRemaining: 0,
    };
  }

  return {
    nextCooldown: Math.max(0, config.burstInterval),
    isReloading: false,
    shotsRemaining: runtime.shotsRemaining,
  };
}

/**
 * Retrieves or initializes the WeakMap-backed salvo runtime for an entity/turret object.
 */
export function getOrCreateSalvoRuntime(owner: object, config: SalvoConfig): SalvoRuntime {
  let runtime = salvoRuntimes.get(owner);
  if (!runtime) {
    runtime = createSalvoRuntime(config);
    salvoRuntimes.set(owner, runtime);
  }
  return runtime;
}

/**
 * Retrieves an existing WeakMap-backed salvo runtime without creating one.
 */
export function getSalvoRuntime(owner: object): SalvoRuntime | undefined {
  return salvoRuntimes.get(owner);
}

/**
 * Removes any WeakMap-backed salvo runtime associated with `owner`.
 */
export function clearSalvoRuntime(owner: object): void {
  salvoRuntimes.delete(owner);
}

/**
 * Creates a fresh afterburner runtime for the given ship hull.
 * Non-boost hulls start with zero capacity and always yield a 1.0x speed multiplier.
 */
export function createAfterburnerRuntime(hull: ShipHull): AfterburnerRuntime {
  const config = AFTERBURNER_CONFIGS[hull];
  const maxEnergy = config && config.maxEnergy > 0 ? config.maxEnergy : 0;
  return {
    hull,
    energy: maxEnergy,
    maxEnergy,
    active: false,
    lockedUntilRecovered: false,
  };
}

/**
 * Advances the afterburner state machine by `dt` seconds.
 * Drains energy while boosting, enforces `minEngageRatio` hysteresis after depletion,
 * and recharges smoothly while inactive.
 */
export function stepAfterburner(
  runtime: AfterburnerRuntime,
  config: AfterburnerConfig | undefined,
  wantsBoost: boolean,
  dt: number,
): AfterburnerStepResult {
  if (!config || config.maxEnergy <= 0) {
    runtime.active = false;
    runtime.lockedUntilRecovered = false;
    runtime.maxEnergy = 0;
    runtime.energy = 0;
    return {
      active: false,
      speedMultiplier: 1.0,
      energyRatio: 0,
    };
  }

  const maxEnergy = config.maxEnergy;
  runtime.maxEnergy = maxEnergy;
  runtime.energy = Math.min(maxEnergy, Math.max(0, runtime.energy));

  const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
  const minEngageRatio = Math.min(1, Math.max(0, config.minEngageRatio));

  if (runtime.lockedUntilRecovered) {
    runtime.active = false;
    runtime.energy = Math.min(maxEnergy, runtime.energy + config.rechargePerSecond * safeDt);
    if (runtime.energy / maxEnergy >= minEngageRatio) {
      runtime.lockedUntilRecovered = false;
    }
  } else if (wantsBoost && runtime.energy > 0) {
    runtime.energy = Math.max(0, runtime.energy - config.drainPerSecond * safeDt);
    if (runtime.energy <= 0) {
      runtime.energy = 0;
      runtime.active = false;
      runtime.lockedUntilRecovered = true;
    } else {
      runtime.active = true;
    }
  } else {
    runtime.active = false;
    runtime.energy = Math.min(maxEnergy, runtime.energy + config.rechargePerSecond * safeDt);
  }

  return {
    active: runtime.active,
    speedMultiplier: runtime.active ? config.speedMultiplier : 1.0,
    energyRatio: runtime.energy / maxEnergy,
  };
}

/**
 * Retrieves or initializes the WeakMap-backed afterburner runtime for an entity/ship object.
 */
export function getOrCreateAfterburnerRuntime(owner: object, hull: ShipHull): AfterburnerRuntime {
  let runtime = afterburnerRuntimes.get(owner);
  if (!runtime) {
    runtime = createAfterburnerRuntime(hull);
    afterburnerRuntimes.set(owner, runtime);
  }
  return runtime;
}

/**
 * Retrieves an existing WeakMap-backed afterburner runtime without creating one.
 */
export function getAfterburnerRuntime(owner: object): AfterburnerRuntime | undefined {
  return afterburnerRuntimes.get(owner);
}

/**
 * Removes any WeakMap-backed afterburner runtime associated with `owner`.
 */
export function clearAfterburnerRuntime(owner: object): void {
  afterburnerRuntimes.delete(owner);
}
