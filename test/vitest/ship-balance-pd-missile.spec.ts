import { describe, it, expect } from 'vite-plus/test';
import { Vector3 } from 'three';
import type { ShipStats, TurretSpec } from '../../src/types/index.js';
import {
  CARRIER_STATS,
  CORVETTE_STATS,
  DESTROYER_STATS,
  FRIGATE_STATS,
} from '../../src/data/ships/index.js';
import {
  createMissileTurret,
  createPointDefenseTurret,
} from '../../src/data/ships/turret-factory.js';

function turretDps(turret: TurretSpec): number {
  return turret.damage / turret.fireRate;
}

function primaryDps(stats: ShipStats): number {
  return stats.damage / stats.fireRate;
}

describe('point-defense turret rebalance (#793)', () => {
  it('keeps factory PD turret in antiProjectile role below frigate primary DPS', () => {
    const pd = createPointDefenseTurret(new Vector3());
    expect(pd.priority).toBe('antiProjectile');
    expect(pd.bulletType).toBe('bullet:flak');
    expect(pd.fireRate).toBeGreaterThanOrEqual(0.4);
    expect(pd.damage).toBeLessThanOrEqual(4);
    expect(turretDps(pd)).toBeLessThan(primaryDps(FRIGATE_STATS));
  });

  it('keeps every hull PD turret below its own primary weapon raw DPS', () => {
    for (const stats of [CORVETTE_STATS, FRIGATE_STATS]) {
      const pdTurrets = (stats.turrets ?? []).filter(
        (turret) => turret.priority === 'antiProjectile',
      );
      expect(pdTurrets.length).toBeGreaterThan(0);
      for (const pd of pdTurrets) {
        expect(turretDps(pd)).toBeLessThan(primaryDps(stats));
      }
    }
  });

  it('keeps corvette PD override tuned down for light hull scale', () => {
    const corvettePd = (CORVETTE_STATS.turrets ?? []).filter(
      (turret) => turret.priority === 'antiProjectile',
    );
    expect(corvettePd.length).toBe(1);
    const [pd] = corvettePd;
    expect(pd).toBeDefined();
    if (!pd) return;
    expect(pd.damage).toBeLessThanOrEqual(3);
    expect(pd.fireRate).toBeGreaterThanOrEqual(0.4);
    expect(turretDps(pd)).toBeLessThanOrEqual(8);
  });
});

describe('missile turret burst smoothing (#795)', () => {
  it('smooths factory missile turret burst damage and cooldown', () => {
    const missile = createMissileTurret(new Vector3());
    expect(missile.projectileCategory).toBe('missile');
    expect(missile.damage).toBeLessThanOrEqual(16);
    expect(missile.fireRate).toBeGreaterThanOrEqual(2.4);
    expect(turretDps(missile)).toBeLessThanOrEqual(7);
  });

  it('smooths corvette, frigate, carrier, and destroyer missile turret overrides', () => {
    const expectations: Array<{
      stats: ShipStats;
      maxDamage: number;
      minFireRate: number;
      maxDps: number;
    }> = [
      { stats: CORVETTE_STATS, maxDamage: 15, minFireRate: 3.0, maxDps: 6 },
      { stats: FRIGATE_STATS, maxDamage: 16, minFireRate: 2.4, maxDps: 7 },
      { stats: CARRIER_STATS, maxDamage: 18, minFireRate: 3.1, maxDps: 6 },
      { stats: DESTROYER_STATS, maxDamage: 22, minFireRate: 3.2, maxDps: 7 },
    ];

    for (const { stats, maxDamage, minFireRate, maxDps } of expectations) {
      const missileTurrets = (stats.turrets ?? []).filter(
        (turret) => turret.projectileCategory === 'missile',
      );
      expect(missileTurrets.length).toBeGreaterThan(0);
      for (const turret of missileTurrets) {
        expect(turret.damage).toBeLessThanOrEqual(maxDamage);
        expect(turret.fireRate).toBeGreaterThanOrEqual(minFireRate);
        expect(turretDps(turret)).toBeLessThanOrEqual(maxDps);
      }
    }
  });
});
