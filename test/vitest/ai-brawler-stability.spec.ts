import { describe, expect, it } from 'vite-plus/test';
import { AI_PROFILES, resolveBehaviorProfile } from '../../src/game/aiProfiles.js';
import { collectTestMetrics, runAIScenario } from '../support/aiScenarioHarness.js';
import type { AIScenarioConfig } from '../support/aiScenarioHarness.js';

function createBrawlerScenario(
  hull: 'corvette' | 'frigate',
  seed: number,
  ticks = 120,
): AIScenarioConfig {
  return {
    name: `brawler-stability-${hull}-${seed}`,
    ticks,
    tickInterval: 0.1,
    seed,
    ships: [
      {
        id: 1,
        team: 'blue',
        hull,
        position: [0, 0, 0],
        profileId: 'brawler',
        hp: 200,
        maxHp: 200,
      },
      {
        id: 2,
        team: 'red',
        hull,
        position: [215, 0, 0],
        profileId: 'brawler',
        hp: 200,
        maxHp: 200,
      },
      {
        id: 3,
        team: 'blue',
        hull: 'fighter',
        position: [-60, 0, 80],
        profileId: 'escort',
        hp: 80,
        maxHp: 80,
      },
      {
        id: 4,
        team: 'red',
        hull: 'destroyer',
        position: [380, 0, -60],
        profileId: 'artillery',
        hp: 260,
        maxHp: 260,
      },
    ],
  };
}

function measureBrawlerStability(hull: 'corvette' | 'frigate', seed: number, ticks = 120) {
  const log = runAIScenario(createBrawlerScenario(hull, seed, ticks));
  const brawlerIds = new Set([1, 2]);
  const lastIntent = new Map<number, string>();
  const lastThrust = new Map<number, number>();
  let intentSwitches = 0;
  let attackTicks = 0;
  let thrustDeltaSum = 0;
  let thrustSamples = 0;

  for (const entry of log.entries) {
    for (const cmd of entry.commands) {
      if (!brawlerIds.has(cmd.id)) continue;
      if (cmd.intent === 'Attack') {
        attackTicks += 1;
      }
      const prevIntent = lastIntent.get(cmd.id);
      if (prevIntent !== undefined && prevIntent !== cmd.intent) {
        intentSwitches += 1;
      }
      lastIntent.set(cmd.id, cmd.intent);

      const prevThrust = lastThrust.get(cmd.id);
      if (prevThrust !== undefined) {
        thrustDeltaSum += Math.abs(cmd.thrust - prevThrust);
        thrustSamples += 1;
      }
      lastThrust.set(cmd.id, cmd.thrust);
    }
  }

  const metrics = collectTestMetrics(log);
  return {
    log,
    intentSwitches,
    switchesPerShipTick: intentSwitches / (brawlerIds.size * ticks),
    attackTicks,
    avgThrustDelta: thrustSamples > 0 ? thrustDeltaSum / thrustSamples : 0,
    headingAmpAvg: metrics.headingAmplitude.avg ?? 0,
  };
}

describe('Brawler AI profile stability (#796)', () => {
  it('keeps brawler profile parameters within stabilized tuning bounds', () => {
    const brawler = resolveBehaviorProfile('brawler');
    expect(brawler).toBe(AI_PROFILES.brawler);
    expect(brawler.style).toBe('brawler');
    expect(brawler.desiredRange).toEqual([120, 220]);
    expect(brawler.aggression).toBeGreaterThanOrEqual(0.6);
    expect(brawler.aggression).toBeLessThanOrEqual(0.85);
    expect(brawler.patience).toBeGreaterThanOrEqual(0.4);
    expect(brawler.patience).toBeLessThanOrEqual(0.7);
  });

  it('produces deterministic decisions across identical seeded runs', () => {
    const first = measureBrawlerStability('corvette', 777, 60);
    const second = measureBrawlerStability('corvette', 777, 60);

    expect(first.log.entries).toEqual(second.log.entries);
    expect(first.intentSwitches).toBe(second.intentSwitches);
  });

  it.each(['corvette', 'frigate'] as const)(
    'maintains low intent-switch frequency and bounded heading/thrust oscillation for %s hulls',
    (hull) => {
      const seeds = [101, 777, 2029, 4041];
      for (const seed of seeds) {
        const result = measureBrawlerStability(hull, seed, 120);
        expect(result.attackTicks).toBeGreaterThan(0);
        expect(result.switchesPerShipTick).toBeLessThanOrEqual(0.1);
        expect(result.avgThrustDelta).toBeLessThan(0.1);
        expect(result.headingAmpAvg).toBeLessThan(0.25);
      }
    },
  );
});
