import { describe, expect, it } from 'vite-plus/test';
import { Quaternion, Vector3 } from 'three';
import {
  computeAttackCommand,
  computeEscortCommand,
  computeKiteCommand,
} from '../../src/game/systems/decision/command-generators.js';
import { computeDodgeStrafe } from '../../src/game/systems/decision/steering.js';
import { applySeparationSteering } from '../../src/game/systems/decision/separation.js';
import { writeCommand } from '../../src/game/systems/decision/command-writer.js';
import type {
  AIState,
  BehaviorProfile,
  GameState,
  ShipEntity,
  Team,
} from '../../src/types/index.js';

function makeShip(
  id: number,
  position: Vector3,
  rotation = new Quaternion(),
  team: Team = 'blue',
  range = 260,
  scale = 1,
): ShipEntity {
  return {
    id,
    transform: {
      position,
      rotation,
      scale,
    },
    ship: {
      team,
      hull: 'fighter',
      hp: 80,
      maxHp: 80,
      range,
      velocity: new Vector3(),
      motion: {},
    },
  } as unknown as ShipEntity;
}

function makeState(ships: ShipEntity[] = [], tickIndex = 0): GameState {
  return {
    ai: {
      tickIndex,
      tickInterval: 0.1,
    },
    queries: {
      ships: { entities: ships },
    },
    blackboard: {
      nearestEnemy: new Map(),
      threatToVip: new Map(),
    },
    shipById: new Map(ships.map((ship) => [ship.id, ship])),
  } as unknown as GameState;
}

function makeProfile(overrides: Partial<BehaviorProfile> = {}): BehaviorProfile {
  return {
    desiredRange: [40, 80],
    orbit: 0,
    aggression: 0.5,
    patience: 0.5,
    dodgeFreq: 0,
    classBias: {},
    style: 'brawler',
    verticalManeuver: 0,
    ...overrides,
  };
}

function makeAi(overrides: Partial<AIState> = {}): AIState {
  return {
    profileId: 'brawler',
    intent: 'Attack',
    nextThinkAt: 0,
    cooldowns: { dodgeAt: 0, burstAt: 0 },
    lod: 0,
    traitSeed: 1234,
    traits: { aggression: 1, patience: 1, dodge: 1 },
    stickinessUntil: 0,
    stickinessHeading: new Vector3(0, 0, 1),
    command: {
      heading: new Vector3(0, 0, 1),
      thrust: 0,
      firePrimary: false,
      ttl: 0,
    },
    ...overrides,
  };
}

describe('orbit steering', () => {
  it('blends a tangential component into kite headings', () => {
    const ship = makeShip(1, new Vector3());
    const target = makeShip(2, new Vector3(0, 0, 300));
    const profile = makeProfile({ orbit: 160, desiredRange: [240, 360], style: 'kiter' });
    const heading = new Vector3();

    const result = computeKiteCommand(makeState(), ship, profile, target, heading);

    // Kite still moves away from the target...
    expect(heading.z).toBeLessThan(-0.5);
    // ...but now with a lateral (tangential) component.
    expect(Math.abs(heading.x)).toBeGreaterThan(0.1);
    expect(Math.abs(result.orbit ?? 0)).toBeGreaterThan(0.1);
    expect(heading.length()).toBeCloseTo(1, 6);
  });

  it('blends a tangential component into attack headings while in band', () => {
    const ship = makeShip(1, new Vector3());
    const target = makeShip(2, new Vector3(0, 0, 300));
    const profile = makeProfile({ orbit: 160, desiredRange: [240, 360], style: 'kiter' });
    const heading = new Vector3();

    const result = computeAttackCommand(makeState(), ship, profile, target, heading);

    expect(heading.z).toBeGreaterThan(0.5);
    expect(Math.abs(heading.x)).toBeGreaterThan(0.1);
    expect(Math.abs(result.orbit ?? 0)).toBeGreaterThan(0.1);
  });

  it('keeps orbit direction stable across ticks for the same ship', () => {
    const ship = makeShip(1, new Vector3());
    const target = makeShip(2, new Vector3(0, 0, 300));
    const profile = makeProfile({ orbit: 160, desiredRange: [240, 360], style: 'kiter' });

    const first = new Vector3();
    computeKiteCommand(makeState([], 1), ship, profile, target, first);
    const second = new Vector3();
    computeKiteCommand(makeState([], 2), ship, profile, target, second);

    expect(Math.sign(first.x)).toBe(Math.sign(second.x));
    expect(Math.abs(first.x)).toBeCloseTo(Math.abs(second.x), 6);
  });

  it('leaves the heading purely radial when orbit is zero', () => {
    const ship = makeShip(1, new Vector3());
    const target = makeShip(2, new Vector3(0, 0, 300));
    const profile = makeProfile({ orbit: 0, desiredRange: [240, 360], style: 'kiter' });
    const heading = new Vector3();

    const result = computeKiteCommand(makeState(), ship, profile, target, heading);

    expect(heading.x).toBeCloseTo(0, 6);
    expect(heading.z).toBeCloseTo(-1, 6);
    expect(result.orbit ?? 0).toBe(0);
  });

  it('keeps closing when far outside the desired band', () => {
    const ship = makeShip(1, new Vector3());
    const target = makeShip(2, new Vector3(0, 0, 900));
    const profile = makeProfile({ orbit: 160, desiredRange: [240, 360], style: 'kiter' });
    const heading = new Vector3();

    computeAttackCommand(makeState(), ship, profile, target, heading);

    expect(heading.z).toBeGreaterThan(0.8);
  });
});

describe('dodge strafe', () => {
  it('does not strafe before the dodge cooldown elapses', () => {
    const ai = makeAi({ cooldowns: { dodgeAt: 50, burstAt: 0 } });
    const profile = makeProfile({ dodgeFreq: 1 });

    for (let tick = 0; tick < 50; tick += 1) {
      expect(computeDodgeStrafe(ai, profile, tick)).toBe(0);
    }
  });

  it('fires a decaying burst once the cooldown elapses, then returns to zero', () => {
    const ai = makeAi({ cooldowns: { dodgeAt: 10, burstAt: 0 } });
    const profile = makeProfile({ dodgeFreq: 1 });

    const burst = computeDodgeStrafe(ai, profile, 10);
    expect(Math.abs(burst)).toBe(1);
    expect(computeDodgeStrafe(ai, profile, 11)).toBeCloseTo(burst * 0.5, 6);
    expect(computeDodgeStrafe(ai, profile, 12)).toBe(0);
  });

  it('is deterministic for the same seed and tick sequence', () => {
    const sequence = (): number[] => {
      const ai = makeAi({ cooldowns: { dodgeAt: 0, burstAt: 0 } });
      const profile = makeProfile({ dodgeFreq: 0.6 });
      const values: number[] = [];
      for (let tick = 0; tick < 60; tick += 1) {
        values.push(computeDodgeStrafe(ai, profile, tick));
      }
      return values;
    };

    expect(sequence()).toEqual(sequence());
  });

  it('never dodges when the profile frequency is zero', () => {
    const ai = makeAi({ cooldowns: { dodgeAt: 0, burstAt: 0 } });
    const profile = makeProfile({ dodgeFreq: 0 });

    for (let tick = 0; tick < 40; tick += 1) {
      expect(computeDodgeStrafe(ai, profile, tick)).toBe(0);
    }
  });

  it('writes orbit and dodge strafe into the AI command', () => {
    const ship = makeShip(1, new Vector3());
    const target = makeShip(2, new Vector3(0, 0, 300), new Quaternion(), 'red');
    const ai = makeAi({ intent: 'Kite', profileId: 'kiter' });
    ship.ai = ai;
    const state = makeState([], 0);
    const profile = makeProfile({
      orbit: 160,
      desiredRange: [240, 360],
      dodgeFreq: 1,
      style: 'kiter',
    });

    writeCommand(state, ship, ai, profile, target, null, null);

    expect(ai.command.orbit ?? 0).not.toBe(0);
    expect(Math.abs(ai.command.strafe ?? 0)).toBeGreaterThan(0);
  });
});

describe('ship separation', () => {
  it('is a no-op for a lone ship', () => {
    const ship = makeShip(1, new Vector3());
    const state = makeState([ship]);
    const heading = new Vector3(0, 0, 1);

    const blend = applySeparationSteering(state, ship, heading);

    expect(blend).toBe(0);
    expect(heading.x).toBe(0);
    expect(heading.z).toBe(1);
  });

  it('pushes overlapping ships apart', () => {
    const ship = makeShip(1, new Vector3(0, 0, 0));
    const other = makeShip(2, new Vector3(4, 4, 0));
    const state = makeState([ship, other]);
    const heading = new Vector3(1, 0, 0);

    const blend = applySeparationSteering(state, ship, heading);

    expect(blend).toBeGreaterThan(0);
    // The other ship sits at +y, so separation must steer away from it.
    expect(heading.y).toBeLessThan(-0.05);
    expect(heading.length()).toBeCloseTo(1, 6);
  });

  it('resolves exactly co-located ships in opposite directions deterministically', () => {
    const first = makeShip(1, new Vector3());
    const second = makeShip(2, new Vector3());
    const state = makeState([first, second]);
    const firstHeading = new Vector3(0, 0, 1);
    const secondHeading = new Vector3(0, 0, 1);

    applySeparationSteering(state, first, firstHeading);
    applySeparationSteering(state, second, secondHeading);

    expect(firstHeading.x).toBeLessThan(0);
    expect(secondHeading.x).toBeGreaterThan(0);
  });
});

describe('escort engagement', () => {
  it('fires at an aligned threat inside weapon range', () => {
    const ship = makeShip(1, new Vector3());
    const vip = makeShip(3, new Vector3(0, 0, -60));
    const threat = makeShip(2, new Vector3(0, 0, 100), new Quaternion(), 'red');
    const heading = new Vector3();

    const result = computeEscortCommand(
      makeState(),
      ship,
      makeProfile({ style: 'escort' }),
      vip,
      null,
      threat,
      heading,
    );

    expect(result.firePrimary).toBe(true);
    expect(result.targetId).toBe(threat.id);
  });

  it('stays passive when the threat is outside the firing arc', () => {
    const ship = makeShip(1, new Vector3());
    const vip = makeShip(3, new Vector3(0, 0, -60));
    const threat = makeShip(2, new Vector3(0, 0, -100), new Quaternion(), 'red');
    const heading = new Vector3();

    const result = computeEscortCommand(
      makeState(),
      ship,
      makeProfile({ style: 'escort' }),
      vip,
      null,
      threat,
      heading,
    );

    expect(result.firePrimary).toBe(false);
    expect(result.targetId).toBe(vip.id);
  });

  it('stays passive when the threat is out of weapon range', () => {
    const ship = makeShip(1, new Vector3(), new Quaternion(), 'blue', 80);
    const threat = makeShip(2, new Vector3(0, 0, 200), new Quaternion(), 'red');
    const heading = new Vector3();

    const result = computeEscortCommand(
      makeState(),
      ship,
      makeProfile({ style: 'escort' }),
      null,
      null,
      threat,
      heading,
    );

    expect(result.firePrimary).toBe(false);
  });

  it('never fires at an allied ship', () => {
    const ship = makeShip(1, new Vector3());
    const ally = makeShip(2, new Vector3(0, 0, 100), new Quaternion(), 'blue');
    const heading = new Vector3();

    const result = computeEscortCommand(
      makeState(),
      ship,
      makeProfile({ style: 'escort' }),
      null,
      null,
      ally,
      heading,
    );

    expect(result.firePrimary).toBe(false);
  });
});
