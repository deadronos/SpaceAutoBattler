import type { ShipHull } from '../types/index.js';

/**
 * Configuration for weapon salvo burst and reload rhythms.
 */
export interface SalvoConfig {
  /** Number of shots fired in a single salvo burst before entering reload. */
  burstCount: number;
  /** Cooldown in seconds between consecutive shots within a burst. */
  burstInterval: number;
  /** Cooldown in seconds after the final shot of a burst before the next salvo. */
  reloadTime: number;
}

/**
 * Built-in salvo profile keys.
 */
export type SalvoProfileKey = 'torpedo' | 'missile' | 'heavy';

/**
 * Curated default salvo profiles keyed by weapon category or type.
 */
export const DEFAULT_SALVO_CONFIGS: Readonly<Record<SalvoProfileKey, SalvoConfig>> = {
  torpedo: {
    burstCount: 2,
    burstInterval: 0.45,
    reloadTime: 5.0,
  },
  missile: {
    burstCount: 3,
    burstInterval: 0.3,
    reloadTime: 3.2,
  },
  heavy: {
    burstCount: 2,
    burstInterval: 0.35,
    reloadTime: 2.2,
  },
};

/**
 * Configuration for hull-specific afterburner energy and boost behavior.
 */
export interface AfterburnerConfig {
  /** Maximum energy capacity of the afterburner capacitor. */
  maxEnergy: number;
  /** Energy drained per second while afterburner is active. */
  drainPerSecond: number;
  /** Energy recharged per second while afterburner is inactive. */
  rechargePerSecond: number;
  /** Minimum energy ratio (0..1) required to re-engage after depletion. */
  minEngageRatio: number;
  /** Speed multiplier applied while afterburner is active. */
  speedMultiplier: number;
}

/**
 * Hull-specific afterburner configurations. Hulls absent from this table do not boost.
 */
export const AFTERBURNER_CONFIGS: Partial<Record<ShipHull, AfterburnerConfig>> = {
  fighter: {
    maxEnergy: 100,
    drainPerSecond: 35,
    rechargePerSecond: 20,
    minEngageRatio: 0.25,
    speedMultiplier: 1.45,
  },
  corvette: {
    maxEnergy: 100,
    drainPerSecond: 30,
    rechargePerSecond: 16,
    minEngageRatio: 0.3,
    speedMultiplier: 1.28,
  },
};

/**
 * Resolves the afterburner configuration for a ship hull, if the hull supports boosting.
 */
export function getAfterburnerConfigForHull(hull: ShipHull): AfterburnerConfig | undefined {
  return AFTERBURNER_CONFIGS[hull];
}
