import { describe, expect, it } from 'vite-plus/test';
import { Quaternion, Vector3 } from 'three';
import { resolveBehaviorProfile } from '../../src/game/aiProfiles.js';
import { ensureSensorState } from '../../src/game/systems/sensors.js';
import { __aiTestHooks } from '../support/aiTestHooks.js';
import type { GameState, ShipEntity } from '../../src/types/index.js';
import { createTestAIState, createTestGameState, createTestShip } from './helpers/fixtures.js';

const {
  computeAdvanceCommand,
  scoreAdvanceIntent,
  scoreEscortIntent,
  scoreRegroupIntent,
  selectIntent,
} = __aiTestHooks;

const BASE_TRAITS = { aggression: 1, patience: 1, dodge: 1 } as const;

function createSeekingState(): GameState {
  const state = createTestGameState();
  ensureSensorState(state);
  state.sensors!.lastUpdateTick = 0;
  return state;
}

describe('Advance intent (no-contact seek)', () => {
  it('outranks Escort and Regroup when the team has no contact', () => {
    const state = createSeekingState();
    const ship = createTestShip(1, 'blue', new Vector3(0, 0, 0));
    const vip = createTestShip(2, 'blue', new Vector3(-80, 0, 0));
    const profile = resolveBehaviorProfile('escort');

    const advance = scoreAdvanceIntent(state, ship, profile, 'hold', BASE_TRAITS);
    const escort = scoreEscortIntent(ship, profile, vip, state, BASE_TRAITS, {
      vipId: vip.id,
      offset: new Vector3(40, 0, 0),
    });
    const regroup = scoreRegroupIntent(state, ship, profile, 'hold', BASE_TRAITS);

    expect(advance).toBeGreaterThan(escort);
    expect(advance).toBeGreaterThan(regroup);
  });

  it('drops out of contention once a contact is visible', () => {
    const state = createSeekingState();
    const ship = createTestShip(1, 'blue', new Vector3(0, 0, 0));
    const profile = resolveBehaviorProfile('escort');
    state.blackboard.visibleEnemies!.blue.set(99, {
      strength: 1,
      lastSeenTick: 0,
      sourceId: 1,
      occluded: false,
      distance: 300,
    });

    expect(scoreAdvanceIntent(state, ship, profile, 'hold', BASE_TRAITS)).toBe(0);
  });

  it('is selected over Escort when there is no target and no contact', () => {
    const state = createSeekingState();
    const ship = createTestShip(1, 'blue', new Vector3(0, 0, 0));
    const vip = createTestShip(2, 'blue', new Vector3(-80, 0, 0));
    const ai = createTestAIState();
    const profile = resolveBehaviorProfile('escort');
    const assignment = { vipId: vip.id, offset: new Vector3(40, 0, 0) };

    const chosen = selectIntent(state, ship, ai, profile, null, vip, assignment);

    expect(chosen.intent).toBe('Advance');
  });

  it('seeks the map centre when no contact was ever recorded', () => {
    const state = createSeekingState();
    const ship = createTestShip(1, 'blue', new Vector3(300, 0, -150));
    const heading = new Vector3();

    const result = computeAdvanceCommand(state, ship, heading);

    expect(heading.x).toBeCloseTo(-300 / Math.hypot(300, 150), 6);
    expect(heading.y).toBeCloseTo(0, 6);
    expect(heading.z).toBeCloseTo(150 / Math.hypot(300, 150), 6);
    expect(result.thrust).toBe(1);
    expect(result.firePrimary).toBe(false);
    expect(result.targetId).toBeUndefined();
  });

  it('seeks the last known enemy position once contact has been lost', () => {
    const state = createSeekingState();
    state.blackboard.lastKnownEnemyPosition = {
      blue: new Vector3(500, 0, 200),
      red: new Vector3(),
    };
    const ship = createTestShip(1, 'blue', new Vector3(0, 0, 0));
    const heading = new Vector3();

    computeAdvanceCommand(state, ship, heading);

    const length = Math.hypot(500, 200);
    expect(heading.x).toBeCloseTo(500 / length, 6);
    expect(heading.z).toBeCloseTo(200 / length, 6);
  });

  it('falls back to the ship forward vector when already at the seek point', () => {
    const state = createSeekingState();
    const ship = createTestShip(1, 'blue', new Vector3(0, 0, 0));
    ship.transform.rotation = new Quaternion();
    const heading = new Vector3();

    computeAdvanceCommand(state, ship, heading);

    expect(heading.x).toBeCloseTo(0, 6);
    expect(heading.y).toBeCloseTo(0, 6);
    expect(heading.z).toBeCloseTo(1, 6);
  });
});
