import type {
  AiOverrideSlice,
  MainToWorkerMessage,
  TransformSoALayout,
  WorkerToMainMessage,
} from '../worker/protocol.js';
import {
  createSharedTransformPage,
  createTransformSoALayout,
  createTransformSoAViews,
  DEFAULT_TRANSFORM_CAPACITY,
  SHARED_TRANSFORM_PAGE_COUNT,
  SHARED_TRANSFORM_PAGE_OWNERSHIP_BYTES,
} from '../worker/transformsLayout.js';
import { reportLifecycleError } from '../utils/errorReporting.js';
import { sampleShipMotion } from './workerSnapshotSampler.js';
import type { MatchState, ShipCounts } from '../types/index.js';

export {
  shouldDebugWorkerSimulation,
  shouldEnableWorkerSimulation,
  shouldRenderWorkerShips,
  shouldRenderWorkerShipsOnly,
} from './simulationFeatureFlags.js';

export class SimulationBridge {
  private readonly worker: Worker;
  private readyResolve: (() => void) | null = null;
  private readyReject: ((error: Error) => void) | null = null;
  private readonly readyPromise: Promise<void>;
  private isReady = false;
  private readonly debugEnabled: boolean;
  private readonly layout: TransformSoALayout;
  private readonly usingShared: boolean;
  private readonly sharedPages: ReturnType<typeof createSharedTransformPage>[];
  private latestSharedPage: ReturnType<typeof createSharedTransformPage> | null = null;
  private latestTransferBuffer: ArrayBuffer | null = null;
  private latestTransferViews: ReturnType<typeof createTransformSoAViews> | null = null;
  private latestTick: number | null = null;
  private latestShipCount: number | null = null;
  private latestMatch: MatchState | null = null;
  private readonly matchListeners = new Set<() => void>();
  private shipCounts: ShipCounts = { blue: 0, red: 0, total: 0 };
  private readonly shipCountListeners = new Set<() => void>();
  private lastError: { message: string; stack?: string } | null = null;
  private slotByShipId = new Map<number, number>();
  private metaByShipId = new Map<number, { team: 'blue' | 'red' }>();

  constructor(options: {
    seed: number;
    aiOverrides: AiOverrideSlice;
    capacity?: number;
    startPaused?: boolean;
    debug?: boolean;
  }) {
    this.debugEnabled = Boolean(options.debug);
    const capacity = options.capacity ?? DEFAULT_TRANSFORM_CAPACITY;
    this.layout = createTransformSoALayout(capacity);

    const canUseShared =
      typeof SharedArrayBuffer !== 'undefined' &&
      (globalThis as unknown as { crossOriginIsolated?: boolean }).crossOriginIsolated === true;
    this.usingShared = canUseShared;
    const sharedPages = canUseShared
      ? Array.from(
          { length: SHARED_TRANSFORM_PAGE_COUNT },
          () =>
            new SharedArrayBuffer(this.layout.totalBytes + SHARED_TRANSFORM_PAGE_OWNERSHIP_BYTES),
        )
      : undefined;
    this.sharedPages =
      sharedPages?.map((buffer) => createSharedTransformPage(this.layout, buffer)) ?? [];

    this.worker = new Worker(new URL('../worker/simulation.worker.ts', import.meta.url), {
      type: 'module',
    });

    this.readyPromise = new Promise<void>((resolve, reject) => {
      this.readyResolve = resolve;
      this.readyReject = reject;
    });

    this.worker.onmessage = (event: MessageEvent) => {
      const message = event.data as WorkerToMainMessage;
      if (message.type === 'ready') {
        this.isReady = true;
        if (this.debugEnabled) {
          try {
            globalThis.console?.log?.('[SimulationBridge] worker ready', message);
          } catch (error) {
            reportLifecycleError('update', 'SimulationBridge', undefined, error);
          }
        }
        this.readyResolve?.();
        this.readyResolve = null;
        this.readyReject = null;
        return;
      }

      if (message.type === 'error') {
        this.isReady = false;
        this.lastError = { message: message.message, stack: message.stack };
        const error = new Error(message.message);
        if (message.stack) error.stack = message.stack;
        this.readyReject?.(error);
        this.readyResolve = null;
        this.readyReject = null;
        if (this.debugEnabled) {
          try {
            globalThis.console?.error?.('[SimulationBridge] worker error', error);
          } catch (error) {
            reportLifecycleError('update', 'SimulationBridge', undefined, error);
          }
        }
        return;
      }

      if (this.debugEnabled && message.type === 'pong') {
        try {
          globalThis.console?.log?.('[SimulationBridge] pong', message);
        } catch (error) {
          reportLifecycleError('update', 'SimulationBridge', undefined, error);
        }
      }

      if (message.type === 'snapshot') {
        if (message.sharedPage !== undefined) {
          const page = this.sharedPages[message.sharedPage];
          if (!page || Atomics.load(page.ownership, 0) !== 1) return;

          const previous = this.latestSharedPage;
          this.latestSharedPage = page;
          // No main-thread consumer can still be reading the previous page in this callback.
          if (previous !== null) Atomics.store(previous.ownership, 0, 0);
        }

        this.latestTick = message.tick;
        this.latestShipCount = message.shipCount;
        // Protocol compatibility: older/partial snapshots may omit match state.
        if (message.match) this.setLatestMatch(message.match);

        for (const created of message.created) {
          if (created.kind !== 'ship') continue;
          this.slotByShipId.set(created.id, created.slot);
          this.metaByShipId.set(created.id, { team: created.team });
        }

        for (const destroyedId of message.destroyed) {
          this.slotByShipId.delete(destroyedId);
          this.metaByShipId.delete(destroyedId);
        }

        this.recomputeShipCounts();

        if (message.buffer) {
          // Consumers re-read `getLatestViews()` every frame, so the previous snapshot buffer is
          // no longer referenced once a newer one arrives: hand it back for reuse.
          const previous = this.latestTransferBuffer;
          if (previous) {
            this.post({ type: 'returnBuffer', buffer: previous }, [previous]);
          }
          this.latestTransferBuffer = message.buffer;
          this.latestTransferViews = createTransformSoAViews(this.layout, message.buffer);
          if (this.debugEnabled) {
            try {
              const x = this.latestTransferViews.positions[0] ?? 0;
              globalThis.console?.log?.('[SimulationBridge] snapshot', {
                tick: message.tick,
                ships: message.shipCount,
                firstX: x,
                created: message.created.length,
                destroyed: message.destroyed.length,
              });
            } catch (error) {
              reportLifecycleError('update', 'SimulationBridge', undefined, error);
            }
          }
        }

        return;
      }

      // Phase 1: ignore other messages unless explicitly handled by a caller.
    };

    this.worker.onerror = (event: ErrorEvent) => {
      this.isReady = false;
      this.lastError = {
        message: event.message || 'Worker error',
        stack: typeof event.error?.stack === 'string' ? event.error.stack : undefined,
      };

      const error = new Error(this.lastError.message);
      if (this.lastError.stack) error.stack = this.lastError.stack;
      this.readyReject?.(error);
      this.readyResolve = null;
      this.readyReject = null;

      if (this.debugEnabled) {
        try {
          globalThis.console?.error?.('[SimulationBridge] worker.onerror', event);
        } catch (error) {
          reportLifecycleError('update', 'SimulationBridge', undefined, error);
        }
      }
    };

    this.worker.onmessageerror = () => {
      this.isReady = false;
      this.lastError = { message: 'Worker message deserialization failed' };
    };

    this.post({
      type: 'init',
      seed: options.seed,
      aiOverrides: options.aiOverrides,
      transforms: {
        layout: this.layout,
        sharedPages,
      },
      startPaused: options.startPaused,
      debug: options.debug,
    });
  }

  ready(): Promise<void> {
    return this.readyPromise;
  }

  getStatus(): {
    ready: boolean;
    tick: number | null;
    shipCount: number | null;
    usingShared: boolean;
    error: { message: string; stack?: string } | null;
  } {
    return {
      ready: this.isReady,
      tick: this.latestTick,
      shipCount: this.latestShipCount,
      usingShared: this.usingShared,
      error: this.lastError,
    };
  }

  setAiOverrides(aiOverrides: AiOverrideSlice): void {
    this.post({ type: 'setAiOverrides', aiOverrides });
  }

  ping(nonce: number): void {
    this.post({ type: 'ping', nonce });
  }

  setPaused(paused: boolean): void {
    this.post({ type: 'setPaused', paused });
  }

  getLatestTick(): number | null {
    return this.latestTick;
  }

  /**
   * Latest match lifecycle reported by the worker, or null before the first
   * snapshot. The reference only changes when a value changes, so it is safe
   * for `useSyncExternalStore`.
   */
  getLatestMatch(): MatchState | null {
    return this.latestMatch;
  }

  /** Subscribe to match lifecycle changes. Returns an unsubscribe function. */
  subscribeMatch(listener: () => void): () => void {
    this.matchListeners.add(listener);
    return () => {
      this.matchListeners.delete(listener);
    };
  }

  /**
   * Latest per-team ship counts reported by the worker. The reference only
   * changes when a tally changes, so it is safe for `useSyncExternalStore`.
   */
  getShipCounts(): ShipCounts {
    return this.shipCounts;
  }

  /** Subscribe to per-team ship-count changes. Returns an unsubscribe function. */
  subscribeShips(listener: () => void): () => void {
    this.shipCountListeners.add(listener);
    return () => {
      this.shipCountListeners.delete(listener);
    };
  }

  /** Borrow the latest views for synchronous use. The next snapshot can recycle them. */
  getLatestViews(): ReturnType<typeof createTransformSoAViews> | null {
    return this.latestSharedPage?.views ?? this.latestTransferViews;
  }

  getShipSlots(): ReadonlyMap<number, number> {
    return this.slotByShipId;
  }

  getShipMeta(): ReadonlyMap<number, { team: 'blue' | 'red' }> {
    return this.metaByShipId;
  }

  sampleWorkerShipMotion(limit = 10): {
    tick: number | null;
    shipCount: number | null;
    ships: Array<{
      id: number;
      slot: number;
      position: { x: number; y: number; z: number };
      rotation: { x: number; y: number; z: number; w: number };
      hp: number;
      shield: number;
      thrust: number;
    }>;
  } {
    const views = this.getLatestViews();
    if (!views) {
      return { tick: this.latestTick, shipCount: this.latestShipCount, ships: [] };
    }

    return {
      tick: this.latestTick,
      shipCount: this.latestShipCount,
      ships: sampleShipMotion(views, this.slotByShipId, limit),
    };
  }

  dispose(): void {
    this.matchListeners.clear();
    this.shipCountListeners.clear();
    try {
      this.post({ type: 'shutdown' });
    } catch (error) {
      reportLifecycleError('destroy', 'SimulationWorker', undefined, error);
    }

    this.worker.terminate();
  }

  private setLatestMatch(next: MatchState): void {
    const previous = this.latestMatch;
    if (
      previous &&
      previous.phase === next.phase &&
      previous.winner === next.winner &&
      previous.endedAtTick === next.endedAtTick &&
      previous.hasCombatants === next.hasCombatants
    ) {
      return;
    }

    this.latestMatch = {
      phase: next.phase,
      winner: next.winner,
      endedAtTick: next.endedAtTick,
      hasCombatants: next.hasCombatants,
    };
    for (const listener of this.matchListeners) listener();
  }

  private recomputeShipCounts(): void {
    let blue = 0;
    let red = 0;
    for (const meta of this.metaByShipId.values()) {
      if (meta.team === 'blue') blue += 1;
      else red += 1;
    }

    const previous = this.shipCounts;
    if (previous.blue === blue && previous.red === red) return;

    this.shipCounts = { blue, red, total: blue + red };
    for (const listener of this.shipCountListeners) listener();
  }

  private post(message: MainToWorkerMessage, transfer: Transferable[] = []): void {
    this.worker.postMessage(message, transfer);
  }
}
