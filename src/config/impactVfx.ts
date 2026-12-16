import type { QualityTier } from './quality.js';
import type { DamageType } from '../types/index.js';

export type ImpactVfxKind = 'spark-burst' | 'molten-splash' | 'electric-arc' | 'shock-ring';

export interface ImpactVfxProfile {
  damageType: DamageType;
  kind: ImpactVfxKind;
  baseColor: string;
  shieldColor: string;
  particleCount: number;
  duration: number;
  speed: number;
  baseScale: number;
  endScale: number;
  emissiveBoost: number;
  radialSpread: number;
}

export interface ImpactVfxBudget {
  tier: QualityTier;
  maxParticles: number;
  maxEventsPerFrame: number;
  particleScale: number;
}

export const IMPACT_VFX_PROFILES: Record<DamageType, ImpactVfxProfile> = {
  kinetic: {
    damageType: 'kinetic',
    kind: 'spark-burst',
    baseColor: '#ffd180',
    shieldColor: '#9be8ff',
    particleCount: 8,
    duration: 0.28,
    speed: 22,
    baseScale: 0.35,
    endScale: 0.08,
    emissiveBoost: 2.2,
    radialSpread: 1.0,
  },
  plasma: {
    damageType: 'plasma',
    kind: 'molten-splash',
    baseColor: '#ff6b3d',
    shieldColor: '#c480ff',
    particleCount: 10,
    duration: 0.38,
    speed: 14,
    baseScale: 0.55,
    endScale: 0.15,
    emissiveBoost: 2.6,
    radialSpread: 0.85,
  },
  ion: {
    damageType: 'ion',
    kind: 'electric-arc',
    baseColor: '#5ce1ff',
    shieldColor: '#a8f5ff',
    particleCount: 9,
    duration: 0.32,
    speed: 18,
    baseScale: 0.42,
    endScale: 0.12,
    emissiveBoost: 2.8,
    radialSpread: 1.15,
  },
  explosive: {
    damageType: 'explosive',
    kind: 'shock-ring',
    baseColor: '#ff9e44',
    shieldColor: '#7cdbff',
    particleCount: 12,
    duration: 0.45,
    speed: 26,
    baseScale: 0.7,
    endScale: 1.8,
    emissiveBoost: 2.5,
    radialSpread: 1.0,
  },
};

export const IMPACT_VFX_BUDGETS: Record<QualityTier, ImpactVfxBudget> = {
  low: {
    tier: 'low',
    maxParticles: 192,
    maxEventsPerFrame: 12,
    particleScale: 0.35,
  },
  medium: {
    tier: 'medium',
    maxParticles: 512,
    maxEventsPerFrame: 24,
    particleScale: 0.65,
  },
  high: {
    tier: 'high',
    maxParticles: 1024,
    maxEventsPerFrame: 48,
    particleScale: 1.0,
  },
};

/**
 * Resolves the impact VFX particle and event budget for a quality tier.
 * Unknown tiers fall back to `high`.
 */
export function resolveImpactVfxBudget(tier?: QualityTier): ImpactVfxBudget {
  if (tier === 'low' || tier === 'medium' || tier === 'high') {
    return IMPACT_VFX_BUDGETS[tier];
  }
  return IMPACT_VFX_BUDGETS.high;
}

/**
 * Returns the typed VFX profile for a projectile damage type.
 */
export function getImpactVfxProfile(damageType: DamageType): ImpactVfxProfile {
  return IMPACT_VFX_PROFILES[damageType] ?? IMPACT_VFX_PROFILES.kinetic;
}

/**
 * Computes the scaled particle count for an impact profile under a quality budget.
 */
export function computeScaledParticleCount(
  profile: ImpactVfxProfile,
  budget: ImpactVfxBudget,
): number {
  return Math.max(1, Math.round(profile.particleCount * budget.particleScale));
}
