import type { AiOverrideSlice } from '../game/config/aiOverrides.js';
export type { AiOverrideSlice };

import type { MatchState } from '../types/index.js';
export type { MatchState };

import type { TransformSoALayout } from './transformsLayout.js';
export type { TransformSoALayout } from './transformsLayout.js';

export type CreatedEntity = {
  id: number;
  kind: 'ship';
  slot: number;
  team: 'blue' | 'red';
  hull: 'fighter' | 'corvette' | 'frigate' | 'destroyer' | 'carrier';
};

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
      buffer?: ArrayBuffer;
      sharedPage?: number;
    }
  | {
      type: 'error';
      message: string;
      stack?: string;
    };
