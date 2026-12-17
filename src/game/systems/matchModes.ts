import { Vector3 } from 'three';
import type { GameState, MatchWinner, ShipEntity, ShipHull, Team } from '../../types/index.js';
import {
  CONTROL_ZONES_CONFIG,
  DEFAULT_MATCH_MODE,
  WAVE_SURVIVAL_CONFIG,
  type MatchModeId,
} from '../../config/matchModes.js';
import { spawnShip } from '../ships.js';
import { SPAWN_CONFIG, WORLD_HALF, clampToWorld } from '../config.js';

/**
 * Ticket and ownership state for Control Zones mode.
 */
export interface MatchZoneState {
  blueTickets: number;
  redTickets: number;
  targetTickets: number;
  owner: Team | 'contested' | null;
}

/**
 * Per-`GameState` objective tracking for all match modes.
 */
export interface MatchObjectiveState {
  mode: MatchModeId;
  flagshipIds: { blue: number | null; red: number | null };
  waveNumber: number;
  wavesCleared: number;
  zone: MatchZoneState;
}

/**
 * Result returned by `stepMatchObjective`.
 */
export interface MatchObjectiveStepResult {
  winner: MatchWinner;
  waveAdvanced?: boolean;
}

const HULL_TIER_RANK: Readonly<Record<ShipHull, number>> = {
  carrier: 5,
  destroyer: 4,
  frigate: 3,
  corvette: 2,
  fighter: 1,
};

const WAVE_HULL_POOLS: readonly (readonly ShipHull[])[] = [
  ['fighter', 'fighter', 'corvette'],
  ['fighter', 'corvette', 'corvette', 'frigate'],
  ['corvette', 'frigate', 'frigate', 'destroyer'],
  ['frigate', 'destroyer', 'destroyer', 'carrier'],
];

const objectiveStateByGame = new WeakMap<GameState, MatchObjectiveState>();

/**
 * Initializes (or resets) match objective state for a `GameState`.
 * Selects team flagships as the highest-tier living ship per team
 * (`carrier > destroyer > frigate > corvette > fighter`).
 */
export function initMatchMode(
  state: GameState,
  mode: MatchModeId = DEFAULT_MATCH_MODE,
): MatchObjectiveState {
  const objectiveState: MatchObjectiveState = {
    mode,
    flagshipIds: {
      blue: selectFlagshipId(state, 'blue'),
      red: selectFlagshipId(state, 'red'),
    },
    waveNumber: 1,
    wavesCleared: 0,
    zone: {
      blueTickets: 0,
      redTickets: 0,
      targetTickets: CONTROL_ZONES_CONFIG.targetTickets,
      owner: null,
    },
  };

  objectiveStateByGame.set(state, objectiveState);
  return objectiveState;
}

/**
 * Retrieves the current `MatchObjectiveState` for a `GameState`, if initialized.
 */
export function getMatchObjectiveState(state: GameState): MatchObjectiveState | undefined {
  return objectiveStateByGame.get(state);
}

/**
 * Clears any stored `MatchObjectiveState` for a `GameState`.
 */
export function clearMatchModeState(state: GameState): void {
  objectiveStateByGame.delete(state);
}

/**
 * Evaluates and advances the active match mode objective for one simulation step.
 */
export function stepMatchObjective(state: GameState, dt: number): MatchObjectiveStepResult {
  const obj = objectiveStateByGame.get(state);
  if (!obj) return { winner: null };

  switch (obj.mode) {
    case 'annihilation':
      // Defers to the standard annihilation check in match.ts.
      return { winner: null };

    case 'flagship':
      return stepFlagshipObjective(state, obj);

    case 'control-zones':
      return stepControlZonesObjective(state, obj, dt);

    case 'wave-survival':
      return stepWaveSurvivalObjective(state, obj);
  }
}

function getShipEntities(state: GameState): ShipEntity[] {
  return (state.queries?.ships?.entities as ShipEntity[] | undefined) ?? [];
}

function selectFlagshipId(state: GameState, team: Team): number | null {
  let bestId: number | null = null;
  let bestRank = -1;

  for (const entity of getShipEntities(state)) {
    const ship = entity.ship;
    if (!ship || ship.team !== team || ship.hp <= 0) continue;

    const rank = HULL_TIER_RANK[ship.hull] ?? 0;
    if (rank > bestRank || (rank === bestRank && (bestId === null || entity.id < bestId))) {
      bestRank = rank;
      bestId = entity.id;
    }
  }

  return bestId;
}

function isShipAlive(state: GameState, shipId: number | null): boolean {
  if (shipId === null) return false;

  const byId = state.shipById?.get(shipId);
  if (byId) {
    return Boolean(byId.ship && byId.ship.hp > 0);
  }

  for (const entity of getShipEntities(state)) {
    if (entity.id === shipId) {
      return Boolean(entity.ship && entity.ship.hp > 0);
    }
  }

  return false;
}

function stepFlagshipObjective(
  state: GameState,
  obj: MatchObjectiveState,
): MatchObjectiveStepResult {
  const { blue, red } = obj.flagshipIds;
  // Do not end the match if neither team ever had a flagship assigned.
  if (blue === null && red === null) {
    return { winner: null };
  }

  const blueAlive = isShipAlive(state, blue);
  const redAlive = isShipAlive(state, red);

  if (!blueAlive && !redAlive) return { winner: 'draw' };
  if (!blueAlive) return { winner: 'red' };
  if (!redAlive) return { winner: 'blue' };
  return { winner: null };
}

function stepControlZonesObjective(
  state: GameState,
  obj: MatchObjectiveState,
  dt: number,
): MatchObjectiveStepResult {
  const radiusSq = CONTROL_ZONES_CONFIG.zoneRadius * CONTROL_ZONES_CONFIG.zoneRadius;
  let blueInZone = 0;
  let redInZone = 0;

  for (const entity of getShipEntities(state)) {
    const ship = entity.ship;
    if (!ship || ship.hp <= 0) continue;

    const pos = entity.transform?.position;
    if (!pos) continue;

    const distSq = pos.x * pos.x + pos.y * pos.y + pos.z * pos.z;
    if (distSq <= radiusSq) {
      if (ship.team === 'blue') blueInZone += 1;
      else if (ship.team === 'red') redInZone += 1;
    }
  }

  const safeDt = Math.max(0, dt);

  if (blueInZone > 0 && redInZone > 0) {
    obj.zone.owner = 'contested';
  } else if (blueInZone > 0) {
    obj.zone.owner = 'blue';
    obj.zone.blueTickets = Math.min(
      obj.zone.targetTickets,
      obj.zone.blueTickets + CONTROL_ZONES_CONFIG.ticketsPerSecond * safeDt,
    );
  } else if (redInZone > 0) {
    obj.zone.owner = 'red';
    obj.zone.redTickets = Math.min(
      obj.zone.targetTickets,
      obj.zone.redTickets + CONTROL_ZONES_CONFIG.ticketsPerSecond * safeDt,
    );
  } else {
    obj.zone.owner = null;
  }

  if (obj.zone.blueTickets >= obj.zone.targetTickets) {
    return { winner: 'blue' };
  }
  if (obj.zone.redTickets >= obj.zone.targetTickets) {
    return { winner: 'red' };
  }
  return { winner: null };
}

function stepWaveSurvivalObjective(
  state: GameState,
  obj: MatchObjectiveState,
): MatchObjectiveStepResult {
  const ships = getShipEntities(state);
  const livingBlue: ShipEntity[] = [];
  let livingRedCount = 0;

  for (const entity of ships) {
    const ship = entity.ship;
    if (!ship || ship.hp <= 0) continue;

    if (ship.team === 'blue') livingBlue.push(entity);
    else if (ship.team === 'red') livingRedCount += 1;
  }

  if (livingBlue.length === 0) {
    // Avoid declaring red victory on an empty unspawned world before any wave starts.
    if (ships.length === 0 && obj.wavesCleared === 0) {
      return { winner: null };
    }
    return { winner: 'red' };
  }

  if (livingRedCount > 0) {
    return { winner: null, waveAdvanced: false };
  }

  obj.wavesCleared += 1;
  if (obj.wavesCleared >= WAVE_SURVIVAL_CONFIG.maxWaves) {
    return { winner: 'blue', waveAdvanced: false };
  }

  repairLivingShips(livingBlue, WAVE_SURVIVAL_CONFIG.interWaveRepairFraction);
  obj.waveNumber += 1;
  spawnEscalatingRedWave(state, obj.waveNumber);

  return { winner: null, waveAdvanced: true };
}

function repairLivingShips(ships: readonly ShipEntity[], repairFraction: number): void {
  const fraction = Math.max(0, repairFraction);
  for (const entity of ships) {
    const ship = entity.ship;
    if (!ship || ship.hp <= 0) continue;

    ship.hp = Math.min(ship.maxHp, ship.hp + ship.maxHp * fraction);
    if (ship.maxShield > 0) {
      ship.shield = Math.min(ship.maxShield, ship.shield + ship.maxShield * fraction);
    }
  }
}

function spawnEscalatingRedWave(state: GameState, waveNumber: number): void {
  const shipCount = Math.min(14, 2 + waveNumber);
  const poolIndex = Math.min(
    WAVE_HULL_POOLS.length - 1,
    Math.floor((Math.max(1, waveNumber) - 1) / 2),
  );
  const pool = WAVE_HULL_POOLS[poolIndex] ?? WAVE_HULL_POOLS[0]!;

  const anchorX = WORLD_HALF * 0.35;
  const radialJitter = WORLD_HALF * 0.15;
  const spreadZ = WORLD_HALF * 0.3;
  const verticalSpread = WORLD_HALF * SPAWN_CONFIG.verticalSpreadFactor;

  for (let i = 0; i < shipCount; i++) {
    const hull = state.rng.pick(pool);
    const x = anchorX + (state.rng.next() - 0.5) * radialJitter;
    const y = (state.rng.next() - 0.5) * verticalSpread;
    const z = (state.rng.next() - 0.5) * spreadZ;

    const position = new Vector3(x, y, z);
    clampToWorld(position);

    const heading = Math.atan2(-position.x, -position.z);
    spawnShip(state, {
      hull,
      team: 'red',
      position,
      heading,
    });
  }
}
