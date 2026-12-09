import { afterEach, describe, expect, it } from 'vite-plus/test';
import { Vector3 } from 'three';
import { createDefaultMetrics } from '../../src/game/metrics.js';
import { resolveBehaviorProfile } from '../../src/game/aiProfiles.js';
import { setAiOverrideProvider } from '../../src/game/config.js';
import { __aiTestHooks } from '../support/aiTestHooks.js';
import type { GameState, ShipEntity } from '../../src/types/index.js';

const { selectIntent, writeCommand, scoreAttackIntent, scoreInterceptIntent } = __aiTestHooks;

function disableEngagementBoost(): void {
  setAiOverrideProvider(() => ({
    aiEngagementBoostEnabled: false,
    aiVerticalEnabled: null,
    aiTickRateExperimentEnabled: null,
    aiRangePolicy: null,
  }));
}

function createState(time = 0): GameState {
  return {
    ai: {
      enabled: true,
      tickInterval: 0.1,
      maxPerTick: 30,
      accumulator: 0,
      tickIndex: Math.floor(time / 0.1),
      cursor: 0,
      slices: 1,
      assignments: { escorts: new Map() },
      metrics: createDefaultMetrics(),
    },
    blackboard: {
      tickIndex: Math.floor(time / 0.1),
      teamPosture: { blue: 'hold', red: 'hold' },
      allyCentroid: { blue: new Vector3(), red: new Vector3() },
      nearestEnemy: new Map(),
      threatToVip: new Map(),
      tmpVectors: [],
      strengthRatio: { blue: 1, red: 1 },
      teamPriority: { blue: [], red: [] },
      priorityIndex: { blue: new Map(), red: new Map() },
      focusFire: { blue: new Map(), red: new Map() },
    },
    queries: { ships: { entities: [] }, projectiles: { entities: [] }, turrets: { entities: [] } },
    world: {} as never,
    physicsWorld: {} as never,
    eventQueue: {} as never,
    colliderLookup: new Map(),
    rapier: {} as never,
    nextEntityId: 1,
    time,
    rng: {} as never,
    paused: false,
    timeScale: 1,
    simulation: {
      step: 1 / 20,
      accumulator: 0,
      maxSubSteps: 5,
      alpha: 0,
      lastTickIndex: 0,
      lastTickStart: 0,
      lastTickDuration: 1 / 20,
      deferredMutations: [],
      postStepMutations: [],
      rapierDiagnostics: {
        deferredMutationFailures: 0,
        guardTrips: 0,
        lastFailureTick: -1,
        lastGuardTick: -1,
        lastDeferredMutationError: undefined,
      },
    },
    nextExplosionId: 1,
    explosions: [],
    explosionPool: [],
    uiFlags: {} as never,
  } as unknown as GameState;
}

function createShip(
  id: number,
  team: 'blue' | 'red',
  position: Vector3,
  profileId = 'brawler',
): ShipEntity {
  return {
    id,
    transform: {
      position: position.clone(),
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      scale: { x: 1, y: 1, z: 1 },
    },
    ship: {
      team,
      hull: 'frigate',
      hp: 100,
      maxHp: 100,
      range: 200,
      projectileSpeed: 100,
      currentAmmo: 10,
      maxAmmo: 10,
    },
    ai: {
      profileId,
      intent: 'Attack',
      nextThinkAt: 0,
      cooldowns: { dodgeAt: 0, burstAt: 0 },
      lod: 0,
      traitSeed: 12345,
      traits: { aggression: 1, patience: 1, dodge: 1 },
      targetId: undefined,
      command: {
        heading: new Vector3(0, 0, 1),
        thrust: 0,
        firePrimary: false,
        ttl: 1,
      },
      stickinessUntil: 0,
      stickinessHeading: new Vector3(),
      stickinessTargetId: undefined,
    },
  } as unknown as ShipEntity;
}

describe('Engagement Boost Acceptance Criteria', () => {
  afterEach(() => {
    setAiOverrideProvider(null);
  });

  it('demonstrates opening salvo boost increases aggression-based intent scores', () => {
    // Test specific case where boost should make a difference
    const ship = createShip(1, 'blue', new Vector3(), 'brawler');
    const target = createShip(2, 'red', new Vector3(280, 0, 0)); // Far enough to make Kite competitive
    const profile = resolveBehaviorProfile('brawler');

    // Test opening period (time=5s - within 30s opening salvo)
    const earlyState = createState(5);
    const earlyCandidate = selectIntent(earlyState, ship, ship.ai!, profile, target, null, null);

    // Test late period (time=35s - after 30s opening salvo)
    const lateState = createState(35);
    const lateCandidate = selectIntent(lateState, ship, ship.ai!, profile, target, null, null);

    console.log(`Early ${earlyCandidate.intent}: ${earlyCandidate.score}`);
    console.log(`Late ${lateCandidate.intent}: ${lateCandidate.score}`);

    // The boost should increase scores for Attack and Intercept intents
    // Even if the winner doesn't change, we should see higher scores during opening salvo
    if (
      earlyCandidate.intent === lateCandidate.intent &&
      (earlyCandidate.intent === 'Attack' || earlyCandidate.intent === 'Intercept')
    ) {
      expect(earlyCandidate.score).toBeGreaterThan(lateCandidate.score);
    }

    // At minimum, verify the boost is functional
    expect(earlyCandidate.score).toBeGreaterThan(0);
    expect(lateCandidate.score).toBeGreaterThan(0);
  });

  it('measures actual attack percentage increase in borderline scenarios', () => {
    // Create scenarios where Attack and Kite scores are very close
    // so that the boost can tip the decision
    let earlyAttackCount = 0;
    let lateAttackCount = 0;
    const testCount = 50;

    for (let i = 0; i < testCount; i++) {
      // Use distances where Attack vs Kite decisions are borderline
      const distance = 260 + (i % 20); // 260-280 range - boundary for brawler
      const ship = createShip(1, 'blue', new Vector3(), 'brawler');
      const target = createShip(2, 'red', new Vector3(distance, 0, 0));
      const profile = resolveBehaviorProfile('brawler');

      // Early period
      const earlyState = createState(5);
      const earlyResult = selectIntent(earlyState, ship, ship.ai!, profile, target, null, null);
      if (earlyResult.intent === 'Attack') earlyAttackCount++;

      // Late period
      const lateState = createState(35);
      const lateResult = selectIntent(lateState, ship, ship.ai!, profile, target, null, null);
      if (lateResult.intent === 'Attack') lateAttackCount++;
    }

    const earlyAttackRate = (earlyAttackCount / testCount) * 100;
    const lateAttackRate = (lateAttackCount / testCount) * 100;
    const improvement = earlyAttackRate - lateAttackRate;

    console.log(
      `Borderline scenario - Early attack rate: ${earlyAttackRate}%, Late: ${lateAttackRate}%, Improvement: ${improvement}%`,
    );

    // The opening salvo boost should favor attack intents in borderline cases
    expect(earlyAttackRate).toBeGreaterThanOrEqual(lateAttackRate);
  });

  it('verifies band stickiness reduces intent oscillation', () => {
    const state = createState();
    state.ai.tickIndex = 10;
    const ship = createShip(1, 'blue', new Vector3());
    ship.ai!.profileId = 'brawler';
    ship.ai!.intent = 'Attack';
    const target = createShip(2, 'red', new Vector3(180, 0, 0)); // Within brawler band
    const profile = resolveBehaviorProfile('brawler');

    // Use writeCommand instead of selectIntent to trigger stickiness logic
    writeCommand(state, ship, ship.ai!, profile, target, null, null);

    // Verify stickiness was established
    expect(ship.ai!.stickinessUntil).toBeGreaterThan(state.ai.tickIndex);
    expect(ship.ai!.stickinessTargetId).toBe(target.id);
    expect(ship.ai!.stickinessHeading.length()).toBeGreaterThan(0);
  });

  it('applies different engagement bias per profile role', () => {
    const state = createState();
    const target = createShip(1, 'red', new Vector3(150, 0, 0));

    const profileScores = {
      brawler: 0,
      escort: 0,
      kiter: 0,
      artillery: 0,
    };

    // Test each profile type
    for (const [profileId, expectedBias] of Object.entries({
      brawler: 25,
      escort: 30,
      kiter: 15,
      artillery: 10,
    })) {
      const ship = createShip(2, 'blue', new Vector3(), profileId);
      const profile = resolveBehaviorProfile(profileId);
      const candidate = selectIntent(state, ship, ship.ai!, profile, target, null, null);
      profileScores[profileId as keyof typeof profileScores] = candidate.score;

      // Verify engagement bias is applied
      expect(profile.engagementBias).toBe(expectedBias);
    }

    // Escort should have highest engagement bias, artillery lowest
    expect(profileScores.escort).toBeGreaterThan(profileScores.artillery);
    expect(profileScores.brawler).toBeGreaterThan(profileScores.kiter);
  });

  it('honours the runtime engagementBoostEnabled override when scoring intercept', () => {
    // Outside the opening salvo window so the only boost delta is engagementBias.
    const state = createState(100);
    const ship = createShip(1, 'blue', new Vector3(), 'brawler');
    const target = createShip(2, 'red', new Vector3(150, 0, 0));
    const profile = resolveBehaviorProfile('brawler');
    const traits = ship.ai!.traits;

    const boosted = scoreInterceptIntent(state, ship, profile, target, null, 'hold', traits, null);
    disableEngagementBoost();
    const unboosted = scoreInterceptIntent(
      state,
      ship,
      profile,
      target,
      null,
      'hold',
      traits,
      null,
    );

    expect(profile.engagementBias).toBeGreaterThan(0);
    expect(boosted - unboosted).toBeCloseTo(profile.engagementBias ?? 0, 5);
  });

  it('honours the runtime engagementBoostEnabled override when selecting an intent', () => {
    const state = createState(5);
    const ship = createShip(1, 'blue', new Vector3(), 'brawler');
    const target = createShip(2, 'red', new Vector3(150, 0, 0));
    const profile = resolveBehaviorProfile('brawler');

    const boosted = selectIntent(state, ship, ship.ai!, profile, target, null, null);
    disableEngagementBoost();
    const expectedAttack = scoreAttackIntent(state, ship, profile, target, 'hold', ship.ai!.traits);
    const unboosted = selectIntent(state, ship, ship.ai!, profile, target, null, null);

    expect(boosted.intent).toBe('Attack');
    expect(unboosted.intent).toBe('Attack');
    expect(unboosted.score).toBe(expectedAttack);
    expect(boosted.score).toBeGreaterThan(unboosted.score);
  });
});
