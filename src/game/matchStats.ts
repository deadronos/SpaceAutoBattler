import type { DamageType, GameState, MatchWinner, ShipHull, Team } from '../types/index.js';

export interface MatchDamageEntry {
  attackerId?: number;
  attackerTeam: Team;
  attackerHull?: ShipHull;
  damageType: DamageType;
  amount: number;
}

export interface MatchKillEntry {
  killerId?: number;
  killerTeam: Team;
  killerHull?: ShipHull;
  victimHull: ShipHull;
}

export interface TeamCombatStats {
  damageDealt: number;
  kills: number;
  losses: number;
}

export interface MvpShipStats {
  id: number;
  team: Team;
  hull: ShipHull;
  damageDealt: number;
  kills: number;
}

export interface AfterActionReport {
  winner: MatchWinner;
  durationSeconds: number;
  teamStats: {
    blue: TeamCombatStats;
    red: TeamCombatStats;
  };
  damageByType: Record<DamageType, number>;
  pdInterceptions: {
    blue: number;
    red: number;
  };
  mvpShip: MvpShipStats | null;
}

interface InternalMatchStats {
  teamStats: {
    blue: TeamCombatStats;
    red: TeamCombatStats;
  };
  damageByType: Record<DamageType, number>;
  pdInterceptions: {
    blue: number;
    red: number;
  };
  ships: Map<number, MvpShipStats>;
}

const statsByState = new WeakMap<GameState, InternalMatchStats>();

function createEmptyStats(): InternalMatchStats {
  return {
    teamStats: {
      blue: { damageDealt: 0, kills: 0, losses: 0 },
      red: { damageDealt: 0, kills: 0, losses: 0 },
    },
    damageByType: {
      kinetic: 0,
      plasma: 0,
      ion: 0,
      explosive: 0,
    },
    pdInterceptions: {
      blue: 0,
      red: 0,
    },
    ships: new Map(),
  };
}

function getOrCreateStats(state: GameState): InternalMatchStats {
  let stats = statsByState.get(state);
  if (!stats) {
    stats = createEmptyStats();
    statsByState.set(state, stats);
  }
  return stats;
}

/**
 * Records deterministic combat damage dealt during a match.
 */
export function recordMatchDamage(state: GameState, entry: MatchDamageEntry): void {
  if (!Number.isFinite(entry.amount) || entry.amount <= 0) {
    return;
  }

  const stats = getOrCreateStats(state);
  stats.teamStats[entry.attackerTeam].damageDealt += entry.amount;

  if (entry.damageType in stats.damageByType) {
    stats.damageByType[entry.damageType] += entry.amount;
  }

  if (entry.attackerId != null && entry.attackerHull != null) {
    const existing = stats.ships.get(entry.attackerId);
    if (existing) {
      existing.damageDealt += entry.amount;
    } else {
      stats.ships.set(entry.attackerId, {
        id: entry.attackerId,
        team: entry.attackerTeam,
        hull: entry.attackerHull,
        damageDealt: entry.amount,
        kills: 0,
      });
    }
  }
}

/**
 * Records a ship kill and corresponding team loss during a match.
 */
export function recordMatchKill(state: GameState, entry: MatchKillEntry): void {
  const stats = getOrCreateStats(state);
  const victimTeam: Team = entry.killerTeam === 'blue' ? 'red' : 'blue';

  stats.teamStats[entry.killerTeam].kills += 1;
  stats.teamStats[victimTeam].losses += 1;

  if (entry.killerId != null && entry.killerHull != null) {
    const existing = stats.ships.get(entry.killerId);
    if (existing) {
      existing.kills += 1;
    } else {
      stats.ships.set(entry.killerId, {
        id: entry.killerId,
        team: entry.killerTeam,
        hull: entry.killerHull,
        damageDealt: 0,
        kills: 1,
      });
    }
  }
}

/**
 * Records a point-defense interception for the defending team.
 */
export function recordPdInterception(state: GameState, team: Team): void {
  const stats = getOrCreateStats(state);
  stats.pdInterceptions[team] += 1;
}

/**
 * Selects the MVP ship deterministically:
 * 1. Highest damageDealt
 * 2. Highest kills
 * 3. Lowest entity id
 */
function selectMvpShip(ships: Map<number, MvpShipStats>): MvpShipStats | null {
  let best: MvpShipStats | null = null;

  for (const candidate of ships.values()) {
    if (!best) {
      best = candidate;
      continue;
    }
    if (candidate.damageDealt !== best.damageDealt) {
      if (candidate.damageDealt > best.damageDealt) {
        best = candidate;
      }
      continue;
    }
    if (candidate.kills !== best.kills) {
      if (candidate.kills > best.kills) {
        best = candidate;
      }
      continue;
    }
    if (candidate.id < best.id) {
      best = candidate;
    }
  }

  return best ? { ...best } : null;
}

/**
 * Builds an immutable After-Action Report snapshot for the given `GameState`.
 */
export function buildAfterActionReport(state: GameState): AfterActionReport {
  const stats = statsByState.get(state) ?? createEmptyStats();
  const endedAtTick = state.match?.endedAtTick;
  const step = state.simulation?.step;
  const durationSeconds =
    endedAtTick != null && Number.isFinite(step) && step > 0
      ? endedAtTick * step
      : Math.max(0, Number.isFinite(state.time) ? state.time : 0);

  return {
    winner: state.match?.winner ?? null,
    durationSeconds,
    teamStats: {
      blue: { ...stats.teamStats.blue },
      red: { ...stats.teamStats.red },
    },
    damageByType: { ...stats.damageByType },
    pdInterceptions: { ...stats.pdInterceptions },
    mvpShip: selectMvpShip(stats.ships),
  };
}

/**
 * Clears all accumulated match telemetry for the given `GameState`.
 */
export function clearMatchStats(state: GameState): void {
  statsByState.delete(state);
}
