import type {
  AiOverrideSlice,
  MainToWorkerMessage,
  MatchModeId,
  TeamFleetSpec,
  TransformSoALayout,
  WorkerCombatEventBatch,
  WorkerExplosionEvent,
  WorkerProjectileEvent,
  WorkerShieldRippleEvent,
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
import type { MatchState, ShipCounts, ShipHull, Team } from '../types/index.js';

export {
  shouldDebugWorkerSimulation,
  shouldEnableWorkerSimulation,
  shouldForceMainThreadSimulation,
  shouldRenderWorkerShips,
  shouldRenderWorkerShipsOnly,
} from './simulationFeatureFlags.js';

export interface TeamHullTelemetry {
  ships: number;
  hp: number;
  maxHp: number;
  shield: number;
  maxShield: number;
  hpRatio: number;
  shieldRatio: number;
}

export interface WorkerHudTelemetry {
  blue: TeamHullTelemetry;
  red: TeamHullTelemetry;
  totalShips: number;
}

export interface WorkerShipHealth {
  hp: number;
  maxHp: number;
  shield: number;
  maxShield: number;
  hpRatio: number;
  shieldRatio: number;
}

export interface WorkerShipMeta {
  team: 'blue' | 'red';
  hull: ShipHull;
}

const MAX_QUEUED_COMBAT_EVENTS = 256;

function emptyTeamHullTelemetry(): TeamHullTelemetry {
  return {
    ships: 0,
    hp: 0,
    maxHp: 0,
    shield: 0,
    maxShield: 0,
    hpRatio: 0,
    shieldRatio: 0,
  };
}

function clampRatio(value: number, max: number): number {
  if (max <= 0 || !Number.isFinite(value) || !Number.isFinite(max)) return 0;
  return Math.max(0, Math.min(1, value / max));
}

function teamTelemetryEqual(a: TeamHullTelemetry, b: TeamHullTelemetry): boolean {
  return (
    a.ships === b.ships &&
    a.hp === b.hp &&
    a.maxHp === b.maxHp &&
    a.shield === b.shield &&
    a.maxShield === b.maxShield
  );
}

function appendCappedEvents<T>(queue: T[], incoming: readonly T[], cap: number): void {
  if (incoming.length === 0) return;
  for (const item of incoming) {
    queue.push(item);
  }
  if (queue.length > cap) {
    queue.splice(0, queue.length - cap);
  }
}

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
  private rosterVersion = 0;
  private readonly rosterListeners = new Set<() => void>();
  private hudTelemetry: WorkerHudTelemetry = {
    blue: emptyTeamHullTelemetry(),
    red: emptyTeamHullTelemetry(),
    totalShips: 0,
  };
  private readonly hudTelemetryListeners = new Set<() => void>();
  private latestProjectiles: WorkerProjectileEvent[] = [];
  private pendingExplosions: WorkerExplosionEvent[] = [];
  private pendingShieldRipples: WorkerShieldRippleEvent[] = [];
  private readonly combatEventListeners = new Set<() => void>();
  private lastError: { message: string; stack?: string } | null = null;
  private slotByShipId = new Map<number, number>();
  private metaByShipId = new Map<number, WorkerShipMeta>();

  constructor(options: {
    seed: number;
    aiOverrides: AiOverrideSlice;
    capacity?: number;
    startPaused?: boolean;
    timeScale?: number;
    matchMode?: MatchModeId;
    emitCombatEvents?: boolean;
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

        let rosterChanged = false;
        // Process destroyed before created so same-tick ID reuse (e.g. reset / custom fleet)
        // removes stale entries first and then registers the replacement ship cleanly.
        for (const destroyedId of message.destroyed) {
          if (this.slotByShipId.delete(destroyedId)) {
            rosterChanged = true;
          }
          if (this.metaByShipId.delete(destroyedId)) {
            rosterChanged = true;
          }
        }

        for (const created of message.created) {
          if (created.kind !== 'ship') continue;
          const prevSlot = this.slotByShipId.get(created.id);
          const prevMeta = this.metaByShipId.get(created.id);
          if (
            prevSlot !== created.slot ||
            prevMeta?.team !== created.team ||
            prevMeta?.hull !== created.hull
          ) {
            rosterChanged = true;
          }
          this.slotByShipId.set(created.id, created.slot);
          this.metaByShipId.set(created.id, { team: created.team, hull: created.hull });
        }

        if (rosterChanged) {
          this.rosterVersion += 1;
          for (const listener of this.rosterListeners) listener();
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

        this.recomputeHudTelemetry();
        this.ingestCombatEvents(message.events);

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
      timeScale: options.timeScale,
      matchMode: options.matchMode,
      emitCombatEvents: options.emitCombatEvents ?? false,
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

  setTimeScale(timeScale: number): void {
    this.post({ type: 'setTimeScale', timeScale });
  }

  setMatchMode(matchMode: MatchModeId): void {
    this.post({ type: 'setMatchMode', matchMode });
  }

  reset(matchMode?: MatchModeId): void {
    this.post(matchMode ? { type: 'reset', matchMode } : { type: 'reset' });
  }

  launchCustomFleet(blue: TeamFleetSpec, red: TeamFleetSpec, matchMode: MatchModeId): void {
    this.post({ type: 'launchCustomFleet', blue, red, matchMode });
  }

  spawnShip(team: Team): void {
    this.post({ type: 'spawnShip', team });
  }

  setCombatEventsEnabled(enabled: boolean): void {
    this.post({ type: 'setCombatEventsEnabled', enabled });
  }

  getLatestTick(): number | null {
    return this.latestTick;
  }

  /** Monotonic counter incremented whenever worker ship roster membership or slots change. */
  getRosterVersion(): number {
    return this.rosterVersion;
  }

  /** Subscribe to ship roster membership/slot changes (created/destroyed diffs). */
  subscribeRoster(listener: () => void): () => void {
    this.rosterListeners.add(listener);
    return () => {
      this.rosterListeners.delete(listener);
    };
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

  /**
   * Latest per-team hull and shield telemetry aggregated from worker SoA views.
   * Reference-stable until a tally or HP/shield total changes (`useSyncExternalStore`-safe).
   */
  getHudTelemetry(): WorkerHudTelemetry {
    return this.hudTelemetry;
  }

  /** Subscribe to per-team hull/shield telemetry changes. Returns an unsubscribe function. */
  subscribeHudTelemetry(listener: () => void): () => void {
    this.hudTelemetryListeners.add(listener);
    return () => {
      this.hudTelemetryListeners.delete(listener);
    };
  }

  /** Reads per-ship HP and shield values/ratios from the latest worker SoA views. */
  getShipHealth(shipId: number): WorkerShipHealth | null {
    const slot = this.slotByShipId.get(shipId);
    const views = this.getLatestViews();
    if (slot === undefined || !views) return null;

    const hp = views.shipHp[slot] ?? 0;
    const maxHp = views.shipMaxHp[slot] ?? 0;
    const shield = views.shipShield[slot] ?? 0;
    const maxShield = views.shipMaxShield[slot] ?? 0;
    return {
      hp,
      maxHp,
      shield,
      maxShield,
      hpRatio: clampRatio(hp, maxHp),
      shieldRatio: clampRatio(shield, maxShield),
    };
  }

  /** Latest active projectiles reported by the worker snapshot. */
  getLatestProjectiles(): readonly WorkerProjectileEvent[] {
    return this.latestProjectiles;
  }

  /** Drains and returns queued explosion events emitted since the last consumption. */
  consumeExplosionEvents(): WorkerExplosionEvent[] {
    if (this.pendingExplosions.length === 0) return [];
    const drained = this.pendingExplosions;
    this.pendingExplosions = [];
    return drained;
  }

  /** Drains and returns queued shield ripple events emitted since the last consumption. */
  consumeShieldRippleEvents(): WorkerShieldRippleEvent[] {
    if (this.pendingShieldRipples.length === 0) return [];
    const drained = this.pendingShieldRipples;
    this.pendingShieldRipples = [];
    return drained;
  }

  /** Consumes queued explosions/ripples alongside the latest active projectile snapshot. */
  consumeCombatEvents(): WorkerCombatEventBatch {
    return {
      projectiles: this.latestProjectiles,
      explosions: this.consumeExplosionEvents(),
      shieldRipples: this.consumeShieldRippleEvents(),
    };
  }

  /** Subscribe to incoming combat visual event batches. Returns an unsubscribe function. */
  subscribeCombatEvents(listener: () => void): () => void {
    const wasEmpty = this.combatEventListeners.size === 0;
    this.combatEventListeners.add(listener);
    if (wasEmpty) {
      this.setCombatEventsEnabled(true);
    }
    return () => {
      this.combatEventListeners.delete(listener);
      if (this.combatEventListeners.size === 0) {
        this.setCombatEventsEnabled(false);
        this.latestProjectiles = [];
        this.pendingExplosions = [];
        this.pendingShieldRipples = [];
      }
    };
  }

  /** Borrow the latest views for synchronous use. The next snapshot can recycle them. */
  getLatestViews(): ReturnType<typeof createTransformSoAViews> | null {
    return this.latestSharedPage?.views ?? this.latestTransferViews;
  }

  getShipSlots(): ReadonlyMap<number, number> {
    return this.slotByShipId;
  }

  getShipMeta(): ReadonlyMap<number, WorkerShipMeta> {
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
    this.rosterListeners.clear();
    this.hudTelemetryListeners.clear();
    this.combatEventListeners.clear();
    this.latestProjectiles = [];
    this.pendingExplosions = [];
    this.pendingShieldRipples = [];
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

  private recomputeHudTelemetry(): void {
    const views = this.getLatestViews();
    let blueShips = 0;
    let blueHp = 0;
    let blueMaxHp = 0;
    let blueShield = 0;
    let blueMaxShield = 0;
    let redShips = 0;
    let redHp = 0;
    let redMaxHp = 0;
    let redShield = 0;
    let redMaxShield = 0;

    for (const [shipId, meta] of this.metaByShipId) {
      const slot = this.slotByShipId.get(shipId);
      const hp = views && slot !== undefined ? (views.shipHp[slot] ?? 0) : 0;
      const maxHp = views && slot !== undefined ? (views.shipMaxHp[slot] ?? 0) : 0;
      const shield = views && slot !== undefined ? (views.shipShield[slot] ?? 0) : 0;
      const maxShield = views && slot !== undefined ? (views.shipMaxShield[slot] ?? 0) : 0;

      if (meta.team === 'blue') {
        blueShips += 1;
        blueHp += hp;
        blueMaxHp += maxHp;
        blueShield += shield;
        blueMaxShield += maxShield;
      } else {
        redShips += 1;
        redHp += hp;
        redMaxHp += maxHp;
        redShield += shield;
        redMaxShield += maxShield;
      }
    }

    const nextBlue: TeamHullTelemetry = {
      ships: blueShips,
      hp: blueHp,
      maxHp: blueMaxHp,
      shield: blueShield,
      maxShield: blueMaxShield,
      hpRatio: clampRatio(blueHp, blueMaxHp),
      shieldRatio: clampRatio(blueShield, blueMaxShield),
    };
    const nextRed: TeamHullTelemetry = {
      ships: redShips,
      hp: redHp,
      maxHp: redMaxHp,
      shield: redShield,
      maxShield: redMaxShield,
      hpRatio: clampRatio(redHp, redMaxHp),
      shieldRatio: clampRatio(redShield, redMaxShield),
    };

    const previous = this.hudTelemetry;
    if (teamTelemetryEqual(previous.blue, nextBlue) && teamTelemetryEqual(previous.red, nextRed)) {
      return;
    }

    this.hudTelemetry = {
      blue: nextBlue,
      red: nextRed,
      totalShips: blueShips + redShips,
    };
    for (const listener of this.hudTelemetryListeners) listener();
  }

  private ingestCombatEvents(events?: WorkerCombatEventBatch): void {
    // Drop combat visual batches when no consumer is subscribed so shadow mode
    // never accumulates unread explosion/ripple queues.
    if (this.combatEventListeners.size === 0) {
      if (this.latestProjectiles.length > 0) this.latestProjectiles = [];
      if (this.pendingExplosions.length > 0) this.pendingExplosions = [];
      if (this.pendingShieldRipples.length > 0) this.pendingShieldRipples = [];
      return;
    }

    if (!events) {
      if (this.latestProjectiles.length > 0) {
        this.latestProjectiles = [];
        for (const listener of this.combatEventListeners) listener();
      }
      return;
    }

    const hadProjectiles = this.latestProjectiles.length > 0;
    this.latestProjectiles = events.projectiles;
    appendCappedEvents(this.pendingExplosions, events.explosions, MAX_QUEUED_COMBAT_EVENTS);
    appendCappedEvents(this.pendingShieldRipples, events.shieldRipples, MAX_QUEUED_COMBAT_EVENTS);

    if (
      hadProjectiles ||
      events.projectiles.length > 0 ||
      events.explosions.length > 0 ||
      events.shieldRipples.length > 0
    ) {
      for (const listener of this.combatEventListeners) listener();
    }
  }

  private post(message: MainToWorkerMessage, transfer: Transferable[] = []): void {
    this.worker.postMessage(message, transfer);
  }
}
