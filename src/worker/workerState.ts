import type { AiOverrideSlice, MatchModeId, TransformSoALayout } from './protocol.js';
import type { SlotAllocator } from './slotAllocator.js';
import type { createSharedTransformPage, createTransformSoAViews } from './transformsLayout.js';
import type { GameState } from '../types/index.js';

export interface WorkerState {
  aiOverrides: AiOverrideSlice;
  debugEnabled: boolean;
  loopId: ReturnType<typeof setInterval> | null;
  rapierLoaded: boolean;
  state: GameState | null;
  paused: boolean;
  timeScale: number;
  matchMode: MatchModeId;
  accumulator: number;
  lastStepTimestamp: number | null;
  emitCombatEvents: boolean;
  /** Forces the next snapshot to re-emit full destroyed/created ship diffs (used after reset/custom fleet). */
  forceRosterRefresh: boolean;
  layout: TransformSoALayout | null;
  sharedPages: ReturnType<typeof createSharedTransformPage>[];
  liveBuffer: ArrayBuffer | null;
  /** Idle staging buffers for transfer-mode snapshots (refilled by the main thread). */
  transferBuffers: ArrayBuffer[];
  views: ReturnType<typeof createTransformSoAViews> | null;
  slots: SlotAllocator | null;
  slotByEntityId: Map<number, number>;
  currentShipIds: Set<number>;
  lastEmittedExplosionId: number;
  lastRippleTimeByShipId: Map<number, number>;
}

export function createWorkerState(): WorkerState {
  return {
    aiOverrides: {
      aiVerticalEnabled: null,
      aiEngagementBoostEnabled: null,
      aiTickRateExperimentEnabled: null,
      aiRangePolicy: null,
      aiSmoothingEnabled: null,
      aiHysteresisEnabled: null,
      aiVerticalDampingEnabled: null,
    },
    debugEnabled: false,
    loopId: null,
    rapierLoaded: false,
    state: null,
    paused: false,
    timeScale: 1,
    matchMode: 'annihilation',
    accumulator: 0,
    lastStepTimestamp: null,
    emitCombatEvents: true,
    forceRosterRefresh: false,
    layout: null,
    sharedPages: [],
    liveBuffer: null,
    transferBuffers: [],
    views: null,
    slots: null,
    slotByEntityId: new Map<number, number>(),
    currentShipIds: new Set<number>(),
    lastEmittedExplosionId: 0,
    lastRippleTimeByShipId: new Map<number, number>(),
  };
}
