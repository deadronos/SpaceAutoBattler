import { describe, it, expect } from 'vite-plus/test';
import type { ShipStats } from '../../src/types/index.js';
import {
  CARRIER_STATS,
  CORVETTE_STATS,
  DESTROYER_STATS,
  FIGHTER_STATS,
  FRIGATE_STATS,
} from '../../src/data/ships/index.js';

/**
 * Raw offensive/defensive proxies for the destroyer rebalance (#752).
 *
 * These mirror the methodology in `docs/game-balance-report.md`: DPS is
 * `damage / fireRate` summed over the primary weapon and every turret (perfect
 * uptime, no arcs, no damage types), durability is `maxHp + maxShield`, and the
 * TTK proxy is `durability / DPS`. The duel advantage compares those proxies
 * for two hulls; a value above 1 means the first hull wins the raw exchange.
 */
function rawDps(stats: ShipStats): number {
  let total = stats.damage / stats.fireRate;
  for (const turret of stats.turrets ?? []) {
    total += turret.damage / turret.fireRate;
  }
  return total;
}

function durability(stats: ShipStats): number {
  return stats.maxHp + (stats.maxShield ?? 0);
}

function ttkProxy(stats: ShipStats): number {
  return durability(stats) / rawDps(stats);
}

function duelAdvantage(attacker: ShipStats, defender: ShipStats): number {
  const attackerKillTime = durability(defender) / rawDps(attacker);
  const defenderKillTime = durability(attacker) / rawDps(defender);
  return defenderKillTime / attackerKillTime;
}

describe('destroyer balance bounds (#752)', () => {
  it("keeps shield regen below a single fighter's raw DPS", () => {
    // A lone fighter must be able to make progress against the destroyer's
    // shields instead of being fully out-regenerated.
    expect(DESTROYER_STATS.shieldRegen ?? 0).toBeLessThan(rawDps(FIGHTER_STATS));
  });

  it('keeps the raw-duel advantage over a frigate at or below 4x', () => {
    expect(duelAdvantage(DESTROYER_STATS, FRIGATE_STATS)).toBeLessThanOrEqual(4);
  });

  it('keeps the raw-duel advantage over a carrier at or below 1.5x', () => {
    expect(duelAdvantage(DESTROYER_STATS, CARRIER_STATS)).toBeLessThanOrEqual(1.5);
  });

  it('keeps the destroyer TTK proxy at or below 6', () => {
    expect(ttkProxy(DESTROYER_STATS)).toBeLessThanOrEqual(6);
  });

  it('keeps the destroyer as the top raw-DPS hull so the rebalance does not gut it', () => {
    const destroyerDps = rawDps(DESTROYER_STATS);
    for (const other of [FIGHTER_STATS, CORVETTE_STATS, FRIGATE_STATS, CARRIER_STATS]) {
      expect(destroyerDps).toBeGreaterThan(rawDps(other));
    }
  });

  it('keeps the destroyer more durable than the frigate', () => {
    expect(durability(DESTROYER_STATS)).toBeGreaterThan(durability(FRIGATE_STATS));
  });
});
