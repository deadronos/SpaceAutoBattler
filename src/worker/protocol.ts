import type { AiOverrideSlice } from '../game/config/aiOverrides.js';
export type { AiOverrideSlice };

import type { TeamFleetSpec } from '../config/fleetComposer.js';
import type { MatchModeId } from '../config/matchModes.js';
import type { MatchState, ShipHull, Team } from '../types/index.js';
import type { ProjectileCategory } from '../types/combat.js';
export type { MatchState, MatchModeId, TeamFleetSpec };

import type { TransformSoALayout } from './transformsLayout.js';
export type { TransformSoALayout } from './transformsLayout.js';

export type CreatedEntity = {
  id: number;
  kind: 'ship';
  slot: number;
  team: 'blue' | 'red';
  hull: 'fighter' | 'corvette' | 'frigate' | 'destroyer' | 'carrier';
};

export interface WorkerProjectileEvent {
  id: number;
  team: Team;
  category: ProjectileCategory;
  bulletType?: string;
  position: [number, number, number];
  direction: [number, number, number];
  length?: number;
}

export interface WorkerExplosionEvent {
  id: number;
  seed: number;
  faction: 'alliance' | 'reavers';
  hull: ShipHull;
  position: [number, number, number];
  radius: number;
  startTime: number;
  variant?: string;
}

export interface WorkerShieldRippleEvent {
  shipId: number;
  slot: number;
  dir: [number, number, number];
  t0: number;
  amp: number;
}

export interface WorkerCombatEventBatch {
  projectiles: WorkerProjectileEvent[];
  explosions: WorkerExplosionEvent[];
  shieldRipples: WorkerShieldRippleEvent[];
}

export type MainToWorkerMessage =
  | {
      type: 'init';
      seed: number;
      aiOverrides: AiOverrideSlice;
      transforms: {
        layout: TransformSoALayout;
        sharedPages?: SharedArrayBuffer[];
      };
      startPaused?: boolean;
      timeScale?: number;
      matchMode?: MatchModeId;
      emitCombatEvents?: boolean;
      debug?: boolean;
    }
  | {
      type: 'setAiOverrides';
      aiOverrides: AiOverrideSlice;
    }
  | {
      type: 'setPaused';
      paused: boolean;
    }
  | {
      type: 'setTimeScale';
      timeScale: number;
    }
  | {
      type: 'setMatchMode';
      matchMode: MatchModeId;
    }
  | {
      type: 'reset';
      matchMode?: MatchModeId;
    }
  | {
      type: 'launchCustomFleet';
      blue: TeamFleetSpec;
      red: TeamFleetSpec;
      matchMode: MatchModeId;
    }
  | {
      type: 'spawnShip';
      team: Team;
    }
  | {
      type: 'setCombatEventsEnabled';
      enabled: boolean;
    }
  | {
      /** Hands a read snapshot buffer back to the worker for reuse (transfer mode only). */
      type: 'returnBuffer';
      buffer: ArrayBuffer;
    }
  | {
      type: 'ping';
      nonce: number;
    }
  | {
      type: 'shutdown';
    };

export type WorkerToMainMessage =
  | {
      type: 'ready';
      sabSupported: boolean;
      rapierLoaded: boolean;
      usingShared: boolean;
      layout: TransformSoALayout;
    }
  | {
      type: 'pong';
      nonce: number;
      now: number;
    }
  | {
      type: 'snapshot';
      tick: number;
      time: number;
      shipCount: number;
      created: CreatedEntity[];
      destroyed: number[];
      /**
       * Match lifecycle copied from the worker's authoritative `GameState.match`.
       * A few primitives only; lets the HUD render victory/defeat while the main
       * thread owns a render-only state.
       */
      match: MatchState;
      events?: WorkerCombatEventBatch;
      buffer?: ArrayBuffer;
      sharedPage?: number;
    }
  | {
      type: 'error';
      message: string;
      stack?: string;
    };
