import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { SimulationBridge } from '../../src/game/SimulationBridge.js';
import type {
  AiOverrideSlice,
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

function snapshot(match: MatchState, tick = 1): WorkerToMainMessage {
  return {
    type: 'snapshot',
    tick,
    time: 0,
    shipCount: 0,
    created: [],
    destroyed: [],
    match,
  };
}

describe('SimulationBridge match state', () => {
  beforeEach(() => {
    FakeWorker.instances = [];
    vi.stubGlobal('Worker', FakeWorker as unknown as typeof Worker);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('starts without a match state and stores the latest snapshot match', () => {
    const bridge = createBridge();
    const worker = FakeWorker.instances[0]!;

    expect(bridge.getLatestMatch()).toBeNull();

    worker.emit(snapshot(ACTIVE_MATCH));
    expect(bridge.getLatestMatch()).toEqual(ACTIVE_MATCH);

    const ended: MatchState = {
      phase: 'ended',
      winner: 'blue',
      endedAtTick: 12,
      hasCombatants: true,
    };
    worker.emit(snapshot(ended, 2));
    expect(bridge.getLatestMatch()).toEqual(ended);
  });

  it('notifies subscribers once per actual match change', () => {
    const bridge = createBridge();
    const worker = FakeWorker.instances[0]!;
    const listener = vi.fn();
    bridge.subscribeMatch(listener);

    worker.emit(snapshot(ACTIVE_MATCH));
    expect(listener).toHaveBeenCalledTimes(1);

    // A fresh object with identical values must not trigger a React re-render.
    worker.emit(snapshot({ ...ACTIVE_MATCH }, 2));
    expect(listener).toHaveBeenCalledTimes(1);

    worker.emit(
      snapshot({ phase: 'ended', winner: 'draw', endedAtTick: 3, hasCombatants: true }, 3),
    );
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('stops notifying after unsubscribe', () => {
    const bridge = createBridge();
    const worker = FakeWorker.instances[0]!;
    const listener = vi.fn();
    const unsubscribe = bridge.subscribeMatch(listener);

    unsubscribe();
    worker.emit(snapshot(ACTIVE_MATCH));

    expect(listener).not.toHaveBeenCalled();
  });

  it('ignores legacy snapshots that omit match state', () => {
    const bridge = createBridge();
    const worker = FakeWorker.instances[0]!;
    worker.emit(snapshot(ACTIVE_MATCH));

    const legacy = {
      type: 'snapshot',
      tick: 2,
      time: 0,
      shipCount: 0,
      created: [],
      destroyed: [],
    } as unknown as WorkerToMainMessage;
    worker.emit(legacy);

    expect(bridge.getLatestMatch()).toEqual(ACTIVE_MATCH);
  });

  it('drops match subscribers when disposed', () => {
    const bridge = createBridge();
    const worker = FakeWorker.instances[0]!;
    const listener = vi.fn();
    bridge.subscribeMatch(listener);

    bridge.dispose();
    worker.emit(snapshot(ACTIVE_MATCH));

    expect(listener).not.toHaveBeenCalled();
    expect(worker.terminated).toBe(true);
  });
});
