import { useEffect, useState } from 'react';
import type { GameState, ShipEntity, ShipHull, Team } from '../types/index.js';
import {
  CONTROL_ZONES_CONFIG,
  WAVE_SURVIVAL_CONFIG,
  type MatchModeId,
} from '../config/matchModes.js';
import { getMatchObjectiveState } from '../game/systems/matchModes.js';

export interface FlagshipStatusSnapshot {
  id: number;
  hull: ShipHull;
  alive: boolean;
  hp: number;
  maxHp: number;
  shield: number;
  maxShield: number;
}

export interface MatchObjectiveSnapshot {
  mode: MatchModeId;
  zone: {
    blueTickets: number;
    redTickets: number;
    targetTickets: number;
    owner: Team | 'contested' | null;
  };
  wave: {
    waveNumber: number;
    maxWaves: number;
    wavesCleared: number;
  };
  flagships: {
    blue: FlagshipStatusSnapshot | null;
    red: FlagshipStatusSnapshot | null;
  };
}

function findShip(state: GameState, shipId: number | null): ShipEntity | undefined {
  if (shipId === null) return undefined;
  const fromMap = state.shipById?.get(shipId);
  if (fromMap) return fromMap;
  const entities = (state.queries?.ships?.entities as ShipEntity[] | undefined) ?? [];
  return entities.find((entity) => entity.id === shipId);
}

function readFlagshipStatus(
  state: GameState,
  shipId: number | null,
): FlagshipStatusSnapshot | null {
  if (shipId === null) return null;
  const entity = findShip(state, shipId);
  if (!entity || !entity.ship) {
    return {
      id: shipId,
      hull: 'carrier',
      alive: false,
      hp: 0,
      maxHp: 0,
      shield: 0,
      maxShield: 0,
    };
  }
  const ship = entity.ship;
  const hp = Math.max(0, Math.round(ship.hp));
  const maxHp = Math.max(0, Math.round(ship.maxHp));
  const shield = Math.max(0, Math.round(ship.shield));
  const maxShield = Math.max(0, Math.round(ship.maxShield));
  return {
    id: shipId,
    hull: ship.hull,
    alive: ship.hp > 0,
    hp,
    maxHp,
    shield,
    maxShield,
  };
}

/**
 * Builds an immutable HUD-ready snapshot of the current match objective state.
 * Returns `null` for `annihilation` mode or when no `GameState` is available.
 */
export function buildMatchObjectiveSnapshot(
  state: GameState | null,
  fallbackMode: MatchModeId = 'annihilation',
): MatchObjectiveSnapshot | null {
  if (!state) return null;
  const obj = getMatchObjectiveState(state);
  const mode = obj?.mode ?? fallbackMode;
  if (mode === 'annihilation') {
    return null;
  }

  return {
    mode,
    zone: {
      blueTickets: Math.round(obj?.zone.blueTickets ?? 0),
      redTickets: Math.round(obj?.zone.redTickets ?? 0),
      targetTickets: Math.round(obj?.zone.targetTickets ?? CONTROL_ZONES_CONFIG.targetTickets),
      owner: obj?.zone.owner ?? null,
    },
    wave: {
      waveNumber: obj?.waveNumber ?? 1,
      maxWaves: WAVE_SURVIVAL_CONFIG.maxWaves,
      wavesCleared: obj?.wavesCleared ?? 0,
    },
    flagships: {
      blue: readFlagshipStatus(state, obj?.flagshipIds.blue ?? null),
      red: readFlagshipStatus(state, obj?.flagshipIds.red ?? null),
    },
  };
}

function areFlagshipsEqual(
  a: FlagshipStatusSnapshot | null,
  b: FlagshipStatusSnapshot | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.id === b.id &&
    a.hull === b.hull &&
    a.alive === b.alive &&
    a.hp === b.hp &&
    a.maxHp === b.maxHp &&
    a.shield === b.shield &&
    a.maxShield === b.maxShield
  );
}

/**
 * Shallow value equality for `MatchObjectiveSnapshot` so HUD components skip
 * React re-renders when displayed objective values have not changed.
 */
export function areMatchObjectiveSnapshotsEqual(
  a: MatchObjectiveSnapshot | null,
  b: MatchObjectiveSnapshot | null,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.mode === b.mode &&
    a.zone.blueTickets === b.zone.blueTickets &&
    a.zone.redTickets === b.zone.redTickets &&
    a.zone.targetTickets === b.zone.targetTickets &&
    a.zone.owner === b.zone.owner &&
    a.wave.waveNumber === b.wave.waveNumber &&
    a.wave.maxWaves === b.wave.maxWaves &&
    a.wave.wavesCleared === b.wave.wavesCleared &&
    areFlagshipsEqual(a.flagships.blue, b.flagships.blue) &&
    areFlagshipsEqual(a.flagships.red, b.flagships.red)
  );
}

/**
 * Subscribes to throttled match objective snapshots at HUD cadence without
 * triggering per-frame React re-renders when values are unchanged.
 */
export function useMatchObjective(
  state: GameState | null,
  matchMode: MatchModeId,
  intervalMs = 150,
): MatchObjectiveSnapshot | null {
  const [snapshot, setSnapshot] = useState<MatchObjectiveSnapshot | null>(() =>
    buildMatchObjectiveSnapshot(state, matchMode),
  );

  useEffect(() => {
    const sync = (): void => {
      const next = buildMatchObjectiveSnapshot(state, matchMode);
      setSnapshot((prev) => (areMatchObjectiveSnapshotsEqual(prev, next) ? prev : next));
    };

    sync();
    if (!state || matchMode === 'annihilation') {
      return;
    }

    const id = setInterval(sync, Math.max(50, intervalMs));
    return () => clearInterval(id);
  }, [state, matchMode, intervalMs]);

  return snapshot;
}
