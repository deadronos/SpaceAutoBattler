import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { SimulationBridge } from '../../src/game/SimulationBridge.js';
import type {
  AiOverrideSlice,
  CreatedEntity,
  MainToWorkerMessage,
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

function createBridge(): SimulationBridge {
  return new SimulationBridge({ seed: 1, capacity: 8, aiOverrides: AI_OVERRIDES });
}

function ship(id: number, team: 'blue' | 'red', slot = id): CreatedEntity {
  return { id, kind: 'ship', slot, team, hull: 'fighter' };
}

function snapshot(
  created: CreatedEntity[] = [],
  destroyed: number[] = [],
  tick = 1,
): WorkerToMainMessage {
  return {
    type: 'snapshot',
    tick,
    time: 0,
    shipCount: created.length,
    created,
    destroyed,
    match: ACTIVE_MATCH,
  };
}

describe('SimulationBridge ship counts', () => {
  beforeEach(() => {
    FakeWorker.instances = [];
    vi.stubGlobal('Worker', FakeWorker as unknown as typeof Worker);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('starts with empty per-team counts', () => {
    const bridge = createBridge();

    expect(bridge.getShipCounts()).toEqual({ blue: 0, red: 0, total: 0 });
  });

  it('derives per-team counts from created and destroyed ships', () => {
    const bridge = createBridge();
    const worker = FakeWorker.instances[0]!;

    worker.emit(snapshot([ship(1, 'blue'), ship(2, 'blue'), ship(3, 'red')]));
    expect(bridge.getShipCounts()).toEqual({ blue: 2, red: 1, total: 3 });

    worker.emit(snapshot([], [2], 2));
    expect(bridge.getShipCounts()).toEqual({ blue: 1, red: 1, total: 2 });

    worker.emit(snapshot([], [1, 3], 3));
    expect(bridge.getShipCounts()).toEqual({ blue: 0, red: 0, total: 0 });
  });

  it('keeps the same counts object until the tallies actually change', () => {
    const bridge = createBridge();
    const worker = FakeWorker.instances[0]!;
    const initial = bridge.getShipCounts();

    worker.emit(snapshot());
    expect(bridge.getShipCounts()).toBe(initial);

    worker.emit(snapshot([ship(1, 'blue')]));
    expect(bridge.getShipCounts()).not.toBe(initial);
    expect(bridge.getShipCounts()).toEqual({ blue: 1, red: 0, total: 1 });
  });

  it('notifies ship subscribers only when counts change', () => {
    const bridge = createBridge();
    const worker = FakeWorker.instances[0]!;
    const listener = vi.fn();
    bridge.subscribeShips(listener);

    worker.emit(snapshot([ship(1, 'blue')]));
    expect(listener).toHaveBeenCalledTimes(1);

    // No ships created or destroyed: the tallies are unchanged.
    worker.emit(snapshot([], [], 2));
    expect(listener).toHaveBeenCalledTimes(1);

    worker.emit(snapshot([ship(2, 'red')], [], 3));
    expect(listener).toHaveBeenCalledTimes(2);

    worker.emit(snapshot([], [1], 4));
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it('stops notifying after unsubscribe', () => {
    const bridge = createBridge();
    const worker = FakeWorker.instances[0]!;
    const listener = vi.fn();
    const unsubscribe = bridge.subscribeShips(listener);

    unsubscribe();
    worker.emit(snapshot([ship(1, 'blue')]));

    expect(listener).not.toHaveBeenCalled();
  });

  it('drops ship subscribers when disposed', () => {
    const bridge = createBridge();
    const worker = FakeWorker.instances[0]!;
    const listener = vi.fn();
    bridge.subscribeShips(listener);

    bridge.dispose();
    worker.emit(snapshot([ship(1, 'blue')]));

    expect(listener).not.toHaveBeenCalled();
    expect(worker.terminated).toBe(true);
  });
});
