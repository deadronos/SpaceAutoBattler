import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { SimulationBridge } from '../../src/game/SimulationBridge.js';
import {
  createTransformSoALayout,
  createTransformSoAViews,
} from '../../src/worker/transformsLayout.js';
import type {
  AiOverrideSlice,
  CreatedEntity,
  MainToWorkerMessage,
  WorkerCombatEventBatch,
  WorkerToMainMessage,
} from '../../src/worker/protocol.js';
import type { MatchState } from '../../src/types/index.js';

class FakeWorker {
  static instances: FakeWorker[] = [];

  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  posted: MainToWorkerMessage[] = [];
  terminated = false;

  constructor() {
    FakeWorker.instances.push(this);
  }

  postMessage(message: MainToWorkerMessage): void {
    this.posted.push(message);
  }

  terminate(): void {
    this.terminated = true;
  }

  emit(message: WorkerToMainMessage): void {
    this.onmessage?.({ data: message } as MessageEvent);
  }
}

const AI_OVERRIDES: AiOverrideSlice = {
  aiVerticalEnabled: null,
  aiEngagementBoostEnabled: null,
  aiTickRateExperimentEnabled: null,
  aiRangePolicy: null,
  aiSmoothingEnabled: null,
  aiHysteresisEnabled: null,
  aiVerticalDampingEnabled: null,
};

const ACTIVE_MATCH: MatchState = {
  phase: 'active',
  winner: null,
  endedAtTick: null,
  hasCombatants: true,
};

function buildBuffer(
  capacity: number,
  entries: Array<{ slot: number; hp: number; maxHp: number; shield: number; maxShield: number }>,
): ArrayBuffer {
  const layout = createTransformSoALayout(capacity);
  const buffer = new ArrayBuffer(layout.totalBytes);
  const views = createTransformSoAViews(layout, buffer);
  for (const entry of entries) {
    views.shipHp[entry.slot] = entry.hp;
    views.shipMaxHp[entry.slot] = entry.maxHp;
    views.shipShield[entry.slot] = entry.shield;
    views.shipMaxShield[entry.slot] = entry.maxShield;
  }
  return buffer;
}

describe('SimulationBridge telemetry & combat events', () => {
  beforeEach(() => {
    FakeWorker.instances = [];
    vi.stubGlobal('Worker', FakeWorker as unknown as typeof Worker);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('aggregates per-team HP/shield telemetry and computes per-ship ratios', () => {
    const bridge = new SimulationBridge({ seed: 1, capacity: 8, aiOverrides: AI_OVERRIDES });
    const worker = FakeWorker.instances[0]!;
    const listener = vi.fn();
    bridge.subscribeHudTelemetry(listener);

    const created: CreatedEntity[] = [
      { id: 1, kind: 'ship', slot: 0, team: 'blue', hull: 'fighter' },
      { id: 2, kind: 'ship', slot: 1, team: 'blue', hull: 'corvette' },
      { id: 3, kind: 'ship', slot: 2, team: 'red', hull: 'frigate' },
    ];

    worker.emit({
      type: 'snapshot',
      tick: 1,
      time: 0.1,
      shipCount: 3,
      created,
      destroyed: [],
      match: ACTIVE_MATCH,
      buffer: buildBuffer(8, [
        { slot: 0, hp: 50, maxHp: 100, shield: 25, maxShield: 50 },
        { slot: 1, hp: 150, maxHp: 200, shield: 50, maxShield: 100 },
        { slot: 2, hp: 300, maxHp: 400, shield: 0, maxShield: 200 },
      ]),
    });

    expect(listener).toHaveBeenCalledTimes(1);
    expect(bridge.getShipHealth(1)).toEqual({
      hp: 50,
      maxHp: 100,
      shield: 25,
      maxShield: 50,
      hpRatio: 0.5,
      shieldRatio: 0.5,
    });
    expect(bridge.getShipHealth(999)).toBeNull();

    const telemetry = bridge.getHudTelemetry();
    expect(telemetry).toEqual({
      totalShips: 3,
      blue: {
        ships: 2,
        hp: 200,
        maxHp: 300,
        shield: 75,
        maxShield: 150,
        hpRatio: 200 / 300,
        shieldRatio: 75 / 150,
      },
      red: {
        ships: 1,
        hp: 300,
        maxHp: 400,
        shield: 0,
        maxShield: 200,
        hpRatio: 0.75,
        shieldRatio: 0,
      },
    });

    // Identical telemetry on next tick keeps reference stable and does not notify.
    worker.emit({
      type: 'snapshot',
      tick: 2,
      time: 0.2,
      shipCount: 3,
      created: [],
      destroyed: [],
      match: ACTIVE_MATCH,
      buffer: buildBuffer(8, [
        { slot: 0, hp: 50, maxHp: 100, shield: 25, maxShield: 50 },
        { slot: 1, hp: 150, maxHp: 200, shield: 50, maxShield: 100 },
        { slot: 2, hp: 300, maxHp: 400, shield: 0, maxShield: 200 },
      ]),
    });
    expect(bridge.getHudTelemetry()).toBe(telemetry);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('queues and consumes compact combat visual event batches', () => {
    const bridge = new SimulationBridge({ seed: 1, capacity: 8, aiOverrides: AI_OVERRIDES });
    const worker = FakeWorker.instances[0]!;
    const listener = vi.fn();
    const unsubscribe = bridge.subscribeCombatEvents(listener);

    const events: WorkerCombatEventBatch = {
      projectiles: [
        {
          id: 11,
          team: 'blue',
          category: 'bullet',
          position: [1, 2, 3],
          direction: [0, 0, 1],
        },
      ],
      explosions: [
        {
          id: 7,
          seed: 42,
          faction: 'reavers',
          hull: 'fighter',
          position: [4, 5, 6],
          radius: 10,
          startTime: 1.2,
        },
      ],
      shieldRipples: [
        {
          shipId: 1,
          slot: 0,
          dir: [0, 1, 0],
          t0: 1.2,
          amp: 0.6,
        },
      ],
    };

    worker.emit({
      type: 'snapshot',
      tick: 1,
      time: 1.2,
      shipCount: 0,
      created: [],
      destroyed: [],
      match: ACTIVE_MATCH,
      events,
    });

    expect(listener).toHaveBeenCalledTimes(1);
    expect(bridge.getLatestProjectiles()).toHaveLength(1);

    const batch = bridge.consumeCombatEvents();
    expect(batch.projectiles).toHaveLength(1);
    expect(batch.explosions).toHaveLength(1);
    expect(batch.shieldRipples).toHaveLength(1);

    // Drained explosion and ripple queues are now empty.
    expect(bridge.consumeExplosionEvents()).toEqual([]);
    expect(bridge.consumeShieldRippleEvents()).toEqual([]);

    // Snapshot without events clears active projectiles.
    worker.emit({
      type: 'snapshot',
      tick: 2,
      time: 1.3,
      shipCount: 0,
      created: [],
      destroyed: [],
      match: ACTIVE_MATCH,
    });
    expect(bridge.getLatestProjectiles()).toEqual([]);
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    bridge.dispose();
  });

  it('gates worker combat events behind active subscribers and never buffers unread queues', () => {
    const bridge = new SimulationBridge({ seed: 1, capacity: 8, aiOverrides: AI_OVERRIDES });
    const worker = FakeWorker.instances[0]!;

    // Init disables combat events by default until a consumer subscribes.
    expect(worker.posted[0]).toMatchObject({ type: 'init', emitCombatEvents: false });

    // In-flight combat event batch with 0 subscribers is dropped rather than buffered.
    worker.emit({
      type: 'snapshot',
      tick: 1,
      time: 0.1,
      shipCount: 0,
      created: [],
      destroyed: [],
      match: ACTIVE_MATCH,
      events: {
        projectiles: [
          {
            id: 1,
            team: 'blue',
            category: 'bullet',
            position: [0, 0, 0],
            direction: [0, 0, 1],
          },
        ],
        explosions: [
          {
            id: 1,
            seed: 1,
            faction: 'alliance',
            hull: 'fighter',
            position: [0, 0, 0],
            radius: 5,
            startTime: 0.1,
          },
        ],
        shieldRipples: [{ shipId: 1, slot: 0, dir: [0, 1, 0], t0: 0.1, amp: 0.5 }],
      },
    });
    expect(bridge.getLatestProjectiles()).toEqual([]);
    expect(bridge.consumeExplosionEvents()).toEqual([]);
    expect(bridge.consumeShieldRippleEvents()).toEqual([]);

    // First subscriber enables worker combat events; last unsubscribe disables & clears.
    const unsub1 = bridge.subscribeCombatEvents(() => {});
    const unsub2 = bridge.subscribeCombatEvents(() => {});
    expect(worker.posted.filter((m) => m.type === 'setCombatEventsEnabled')).toEqual([
      { type: 'setCombatEventsEnabled', enabled: true },
    ]);

    unsub1();
    expect(worker.posted.filter((m) => m.type === 'setCombatEventsEnabled')).toEqual([
      { type: 'setCombatEventsEnabled', enabled: true },
    ]);

    unsub2();
    expect(worker.posted.filter((m) => m.type === 'setCombatEventsEnabled')).toEqual([
      { type: 'setCombatEventsEnabled', enabled: true },
      { type: 'setCombatEventsEnabled', enabled: false },
    ]);

    bridge.dispose();
  });

  it('tracks monotonic roster versions and notifies roster subscribers only on ship diffs', () => {
    const bridge = new SimulationBridge({ seed: 1, capacity: 8, aiOverrides: AI_OVERRIDES });
    const worker = FakeWorker.instances[0]!;
    const rosterListener = vi.fn();
    bridge.subscribeRoster(rosterListener);

    expect(bridge.getRosterVersion()).toBe(0);

    // Initial spawn increments roster version.
    worker.emit({
      type: 'snapshot',
      tick: 1,
      time: 0.1,
      shipCount: 1,
      created: [{ id: 1, kind: 'ship', slot: 0, team: 'blue', hull: 'fighter' }],
      destroyed: [],
      match: ACTIVE_MATCH,
    });
    expect(bridge.getRosterVersion()).toBe(1);
    expect(rosterListener).toHaveBeenCalledTimes(1);

    // Transform-only tick does not fire roster subscribers.
    worker.emit({
      type: 'snapshot',
      tick: 2,
      time: 0.2,
      shipCount: 1,
      created: [],
      destroyed: [],
      match: ACTIVE_MATCH,
    });
    expect(bridge.getRosterVersion()).toBe(1);
    expect(rosterListener).toHaveBeenCalledTimes(1);

    // Simultaneous destroy + create with unchanged team count still notifies roster subscribers.
    worker.emit({
      type: 'snapshot',
      tick: 3,
      time: 0.3,
      shipCount: 1,
      created: [{ id: 2, kind: 'ship', slot: 0, team: 'blue', hull: 'corvette' }],
      destroyed: [1],
      match: ACTIVE_MATCH,
    });
    expect(bridge.getRosterVersion()).toBe(2);
    expect(rosterListener).toHaveBeenCalledTimes(2);

    bridge.dispose();
  });

  it('forwards timeScale, matchMode, reset, spawnShip, and launchCustomFleet commands', () => {
    const bridge = new SimulationBridge({
      seed: 1,
      capacity: 8,
      timeScale: 2,
      matchMode: 'control-zones',
      aiOverrides: AI_OVERRIDES,
    });
    const worker = FakeWorker.instances[0]!;

    expect(worker.posted[0]).toMatchObject({
      type: 'init',
      timeScale: 2,
      matchMode: 'control-zones',
    });

    bridge.setTimeScale(4);
    bridge.setMatchMode('wave-survival');
    bridge.reset('wave-survival');
    bridge.spawnShip('red');
    const blueSpec = {
      counts: { fighter: 1, corvette: 0, frigate: 0, destroyer: 0, carrier: 0 },
      formation: 'line' as const,
      doctrine: 'balanced' as const,
    };
    const redSpec = {
      counts: { fighter: 0, corvette: 1, frigate: 0, destroyer: 0, carrier: 0 },
      formation: 'wedge' as const,
      doctrine: 'aggressive' as const,
    };
    bridge.launchCustomFleet(blueSpec, redSpec, 'annihilation');

    expect(worker.posted.slice(1)).toEqual([
      { type: 'setTimeScale', timeScale: 4 },
      { type: 'setMatchMode', matchMode: 'wave-survival' },
      { type: 'reset', matchMode: 'wave-survival' },
      { type: 'spawnShip', team: 'red' },
      { type: 'launchCustomFleet', blue: blueSpec, red: redSpec, matchMode: 'annihilation' },
    ]);

    bridge.dispose();
  });
});
