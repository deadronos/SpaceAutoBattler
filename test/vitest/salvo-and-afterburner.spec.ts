import { describe, expect, it } from 'vite-plus/test';
import {
  AFTERBURNER_CONFIGS,
  DEFAULT_SALVO_CONFIGS,
  getAfterburnerConfigForHull,
  type AfterburnerConfig,
  type SalvoConfig,
} from '../../src/config/combatRhythms.js';
import {
  clearAfterburnerRuntime,
  clearSalvoRuntime,
  consumeSalvoShot,
  createAfterburnerRuntime,
  createSalvoRuntime,
  getAfterburnerRuntime,
  getOrCreateAfterburnerRuntime,
  getOrCreateSalvoRuntime,
  getSalvoConfigForWeapon,
  getSalvoRuntime,
  resetSalvoRuntime,
  stepAfterburner,
} from '../../src/game/combat/salvoAndBoost.js';
import type { ShipHull } from '../../src/types/index.js';

describe('Salvo configuration and state machine', () => {
  it('resolves curated salvo profiles for torpedo, missile, and heavy weapons', () => {
    expect(getSalvoConfigForWeapon('torpedo', 'torpedo:standard')).toEqual(
      DEFAULT_SALVO_CONFIGS.torpedo,
    );
    expect(getSalvoConfigForWeapon('missile', 'missile:light')).toEqual(
      DEFAULT_SALVO_CONFIGS.missile,
    );
    expect(getSalvoConfigForWeapon('bullet', 'bullet:heavy')).toEqual(DEFAULT_SALVO_CONFIGS.heavy);
    expect(getSalvoConfigForWeapon(undefined, 'heavy')).toEqual(DEFAULT_SALVO_CONFIGS.heavy);

    expect(getSalvoConfigForWeapon('bullet', 'bullet:laser')).toBeUndefined();
    expect(getSalvoConfigForWeapon('beam', 'beam:laser')).toBeUndefined();
    expect(getSalvoConfigForWeapon(null, null)).toBeUndefined();
  });

  it('cycles through burst -> burst -> reload -> burst deterministically', () => {
    const missileConfig = DEFAULT_SALVO_CONFIGS.missile;
    const runtime = createSalvoRuntime(missileConfig);

    expect(runtime).toEqual({ shotsRemaining: 3, isReloading: false });

    // Shot 1 of 3
    expect(consumeSalvoShot(runtime, missileConfig)).toEqual({
      nextCooldown: missileConfig.burstInterval,
      isReloading: false,
      shotsRemaining: 2,
    });

    // Shot 2 of 3
    expect(consumeSalvoShot(runtime, missileConfig)).toEqual({
      nextCooldown: missileConfig.burstInterval,
      isReloading: false,
      shotsRemaining: 1,
    });

    // Shot 3 of 3 triggers reload
    expect(consumeSalvoShot(runtime, missileConfig)).toEqual({
      nextCooldown: missileConfig.reloadTime,
      isReloading: true,
      shotsRemaining: 0,
    });

    // Shot 1 of next salvo after reload completes
    expect(consumeSalvoShot(runtime, missileConfig)).toEqual({
      nextCooldown: missileConfig.burstInterval,
      isReloading: false,
      shotsRemaining: 2,
    });
  });

  it('supports 2-shot and 1-shot salvo configurations', () => {
    const torpedoConfig = DEFAULT_SALVO_CONFIGS.torpedo;
    const torpedoRuntime = createSalvoRuntime(torpedoConfig);

    expect(consumeSalvoShot(torpedoRuntime, torpedoConfig)).toEqual({
      nextCooldown: torpedoConfig.burstInterval,
      isReloading: false,
      shotsRemaining: 1,
    });
    expect(consumeSalvoShot(torpedoRuntime, torpedoConfig)).toEqual({
      nextCooldown: torpedoConfig.reloadTime,
      isReloading: true,
      shotsRemaining: 0,
    });

    const singleConfig: SalvoConfig = { burstCount: 1, burstInterval: 0.2, reloadTime: 1.5 };
    const singleRuntime = createSalvoRuntime(singleConfig);
    expect(consumeSalvoShot(singleRuntime, singleConfig)).toEqual({
      nextCooldown: 1.5,
      isReloading: true,
      shotsRemaining: 0,
    });
    expect(consumeSalvoShot(singleRuntime, singleConfig)).toEqual({
      nextCooldown: 1.5,
      isReloading: true,
      shotsRemaining: 0,
    });
  });

  it('resets salvo runtime cleanly mid-burst and during reload', () => {
    const config = DEFAULT_SALVO_CONFIGS.heavy;
    const runtime = createSalvoRuntime(config);

    consumeSalvoShot(runtime, config);
    expect(runtime.shotsRemaining).toBe(1);
    resetSalvoRuntime(runtime, config);
    expect(runtime).toEqual({ shotsRemaining: 2, isReloading: false });

    consumeSalvoShot(runtime, config);
    consumeSalvoShot(runtime, config);
    expect(runtime.isReloading).toBe(true);
    expect(runtime.shotsRemaining).toBe(0);

    resetSalvoRuntime(runtime, config);
    expect(runtime).toEqual({ shotsRemaining: 2, isReloading: false });
  });

  it('isolates salvo runtimes per entity via WeakMap helpers', () => {
    const turretA = { id: 'turret-a' };
    const turretB = { id: 'turret-b' };
    const config = DEFAULT_SALVO_CONFIGS.missile;

    expect(getSalvoRuntime(turretA)).toBeUndefined();

    const runtimeA = getOrCreateSalvoRuntime(turretA, config);
    const runtimeB = getOrCreateSalvoRuntime(turretB, config);

    expect(runtimeA).not.toBe(runtimeB);
    consumeSalvoShot(runtimeA, config);
    expect(getSalvoRuntime(turretA)?.shotsRemaining).toBe(2);
    expect(getSalvoRuntime(turretB)?.shotsRemaining).toBe(3);

    clearSalvoRuntime(turretA);
    expect(getSalvoRuntime(turretA)).toBeUndefined();
    expect(getSalvoRuntime(turretB)?.shotsRemaining).toBe(3);
  });
});

describe('Afterburner configuration and state machine', () => {
  it('provides boost profiles for fighter (1.45x) and corvette (1.28x)', () => {
    expect(AFTERBURNER_CONFIGS.fighter?.speedMultiplier).toBe(1.45);
    expect(AFTERBURNER_CONFIGS.corvette?.speedMultiplier).toBe(1.28);
    expect(getAfterburnerConfigForHull('fighter')).toBe(AFTERBURNER_CONFIGS.fighter);
    expect(getAfterburnerConfigForHull('corvette')).toBe(AFTERBURNER_CONFIGS.corvette);
    expect(getAfterburnerConfigForHull('frigate')).toBeUndefined();
  });

  it('drains while boosting, enforces minEngageRatio hysteresis on depletion, and recharges smoothly', () => {
    const config: AfterburnerConfig = {
      maxEnergy: 100,
      drainPerSecond: 50,
      rechargePerSecond: 20,
      minEngageRatio: 0.3,
      speedMultiplier: 1.45,
    };
    const runtime = createAfterburnerRuntime('fighter');
    runtime.energy = config.maxEnergy;
    runtime.maxEnergy = config.maxEnergy;

    // 1.0s boost: 100 -> 50 energy
    const step1 = stepAfterburner(runtime, config, true, 1.0);
    expect(step1).toEqual({
      active: true,
      speedMultiplier: 1.45,
      energyRatio: 0.5,
    });

    // Another 1.0s boost: 50 -> 0 energy, depletes and engages hysteresis lock
    const step2 = stepAfterburner(runtime, config, true, 1.0);
    expect(step2).toEqual({
      active: false,
      speedMultiplier: 1.0,
      energyRatio: 0,
    });
    expect(runtime.lockedUntilRecovered).toBe(true);

    // Even with wantsBoost = true, stays locked and recharges while below minEngageRatio (0.3)
    const step3 = stepAfterburner(runtime, config, true, 1.0); // 0 -> 20 (0.20 < 0.30)
    expect(step3).toEqual({
      active: false,
      speedMultiplier: 1.0,
      energyRatio: 0.2,
    });
    expect(runtime.lockedUntilRecovered).toBe(true);

    // Next 0.5s recharge reaches 30 (0.30 >= 0.30), unlocking afterburner without stuttering
    const step4 = stepAfterburner(runtime, config, true, 0.5);
    expect(step4).toEqual({
      active: false,
      speedMultiplier: 1.0,
      energyRatio: 0.3,
    });
    expect(runtime.lockedUntilRecovered).toBe(false);

    // Next tick with wantsBoost = true engages boost cleanly
    const step5 = stepAfterburner(runtime, config, true, 0.1); // 30 -> 25
    expect(step5.active).toBe(true);
    expect(step5.speedMultiplier).toBe(1.45);
    expect(step5.energyRatio).toBeCloseTo(0.25, 6);

    // Recharging with wantsBoost = false clamps smoothly at 1.0
    const step6 = stepAfterburner(runtime, config, false, 10.0);
    expect(step6).toEqual({
      active: false,
      speedMultiplier: 1.0,
      energyRatio: 1.0,
    });
  });

  it('returns 1.0x speedMultiplier and inactive state for non-boost hulls', () => {
    const nonBoostHulls: ShipHull[] = ['frigate', 'destroyer', 'carrier'];
    for (const hull of nonBoostHulls) {
      const runtime = createAfterburnerRuntime(hull);
      const config = getAfterburnerConfigForHull(hull);
      const result = stepAfterburner(runtime, config, true, 0.5);
      expect(result).toEqual({
        active: false,
        speedMultiplier: 1.0,
        energyRatio: 0,
      });
    }
  });

  it('isolates afterburner runtimes per entity via WeakMap helpers', () => {
    const shipA = { id: 'ship-a' };
    const shipB = { id: 'ship-b' };
    const config = AFTERBURNER_CONFIGS.corvette!;

    expect(getAfterburnerRuntime(shipA)).toBeUndefined();

    const runtimeA = getOrCreateAfterburnerRuntime(shipA, 'corvette');
    const runtimeB = getOrCreateAfterburnerRuntime(shipB, 'corvette');

    expect(runtimeA).not.toBe(runtimeB);
    stepAfterburner(runtimeA, config, true, 1.0);
    expect(getAfterburnerRuntime(shipA)!.energy).toBeLessThan(config.maxEnergy);
    expect(getAfterburnerRuntime(shipB)!.energy).toBe(config.maxEnergy);

    clearAfterburnerRuntime(shipA);
    expect(getAfterburnerRuntime(shipA)).toBeUndefined();
  });

  it('produces identical results across repeated deterministic runs', () => {
    const runSequence = () => {
      const salvoConfig = DEFAULT_SALVO_CONFIGS.missile;
      const salvoRuntime = createSalvoRuntime(salvoConfig);
      const boostConfig = AFTERBURNER_CONFIGS.fighter!;
      const boostRuntime = createAfterburnerRuntime('fighter');

      const salvoLog = [];
      const boostLog = [];
      for (let i = 0; i < 12; i += 1) {
        salvoLog.push(consumeSalvoShot(salvoRuntime, salvoConfig));
        boostLog.push(stepAfterburner(boostRuntime, boostConfig, i % 5 !== 4, 0.4));
      }
      return { salvoLog, boostLog };
    };

    expect(runSequence()).toEqual(runSequence());
  });
});
