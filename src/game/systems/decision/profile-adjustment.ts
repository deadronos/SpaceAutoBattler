import type { GameState, ShipEntity, BehaviorProfile } from '../../../types/index.js';
import { applyDoctrineToProfile } from '../../aiDoctrine.js';
import { getEffectiveAIConfig } from '../../config.js';
import { adjustBehaviorProfileRange, isLegacyRangePolicy } from '../../utils/rangePolicy.js';

/**
 * Calculates the effective behavior profile for a ship, applying doctrine modifiers and dynamic adjustments.
 *
 * @param {GameState} state - The game state.
 * @param {ShipEntity} ship - The ship entity.
 * @param {BehaviorProfile} baseProfile - The base profile from static config.
 * @returns {BehaviorProfile} The effective profile.
 */
export function getEffectiveProfile(
  state: GameState,
  ship: ShipEntity,
  baseProfile: BehaviorProfile,
): BehaviorProfile {
  // `rangePolicy` is runtime-overridable from the UI, so resolve it through the
  // effective config instead of the static defaults baked into AI_CONFIG.
  const effectiveAiConfig = getEffectiveAIConfig();
  if (!isLegacyRangePolicy(effectiveAiConfig)) {
    return applyDoctrineToProfile(state, ship, baseProfile);
  }

  const desiredRange = adjustBehaviorProfileRange(
    baseProfile.desiredRange,
    baseProfile.style,
    ship.ship.hull,
    effectiveAiConfig,
  );

  if (desiredRange === baseProfile.desiredRange) {
    return applyDoctrineToProfile(state, ship, baseProfile);
  }

  const adjusted = {
    ...baseProfile,
    desiredRange,
  };
  return applyDoctrineToProfile(state, ship, adjusted);
}
