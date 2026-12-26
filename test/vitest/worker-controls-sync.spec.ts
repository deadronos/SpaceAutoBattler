import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test';
import { createGameState, disposeGameState, spawnInitialFleets } from '../../src/game/state.js';
import { getMatchObjectiveState } from '../../src/game/systems/matchModes.js';
import {
  advanceWorkerSimulation,
  applyWorkerCustomFleet,
  applyWorkerMatchMode,
  applyWorkerReset,
  applyWorkerSpawnShip,
  sanitizeWorkerTimeScale,
} from '../../src/worker/workerControls.js';
import { createWorkerState, type WorkerState } from '../../src/worker/workerState.js';
import { emitSnapshot } from '../../src/worker/snapshotEmitter.js';
import {
  createTransformSoALayout,
  createTransformSoAViews,
} from '../../src/worker/transformsLayout.js';
import { SlotAllocator } from '../../src/worker/slotAllocator.js';
import type { WorkerToMainMessage } from '../../src/worker/protocol.js';

describe('worker control synchronization & combat event gating', () => {
  let ws: WorkerState;

  beforeEach(async () => {
    ws = createWorkerState();
    ws.layout = createTransformSoALayout(64);
    ws.slots = new SlotAllocator(64);
    ws.liveBuffer = new ArrayBuffer(ws.layout.totalBytes);
    ws.views = createTransformSoAViews(ws.layout, ws.liveBuffer);
    ws.state = await createGameState();
    spawnInitialFleets(ws.state);
  });

  afterEach(() => {
    if (ws.state) {
      disposeGameState(ws.state);
    }
  });

  it('sanitizes and clamps worker timeScale to [0.25, 4]', () => {
    expect(sanitizeWorkerTimeScale(1)).toBe(1);
    expect(sanitizeWorkerTimeScale(0.25)).toBe(0.25);
    expect(sanitizeWorkerTimeScale(4)).toBe(4);
    expect(sanitizeWorkerTimeScale(0.01)).toBe(0.25);
    expect(sanitizeWorkerTimeScale(99)).toBe(4);
    expect(sanitizeWorkerTimeScale(Number.NaN)).toBe(1);
    expect(sanitizeWorkerTimeScale(undefined)).toBe(1);
  });

  it('scales worker fixed-step execution by timeScale and halts while paused', () => {
    const dtMs = ws.state!.simulation.step * 1000;

    ws.timeScale = 1;
    expect(advanceWorkerSimulation(ws, 1000)).toBe(1);
    expect(advanceWorkerSimulation(ws, 1000 + dtMs)).toBe(1);

    // 4x speed advances 4 fixed steps in one base step interval.
    ws.timeScale = 4;
    expect(advanceWorkerSimulation(ws, 1000 + dtMs * 2)).toBe(4);

    // 0.25x speed requires 4 base intervals per fixed step.
    ws.timeScale = 0.25;
    ws.accumulator = 0;
    expect(advanceWorkerSimulation(ws, 1000 + dtMs * 3)).toBe(0);
    expect(advanceWorkerSimulation(ws, 1000 + dtMs * 4)).toBe(0);
    expect(advanceWorkerSimulation(ws, 1000 + dtMs * 5)).toBe(0);
    expect(advanceWorkerSimulation(ws, 1000 + dtMs * 6)).toBe(1);

    // Pausing stops stepping and resets lastStepTimestamp so resuming doesn't burst.
    ws.paused = true;
    expect(advanceWorkerSimulation(ws, 1000 + dtMs * 20)).toBe(0);
    expect(ws.lastStepTimestamp).toBeNull();
  });

  it('applies reset, matchMode, custom fleet, and spawnShip commands cleanly', () => {
    ws.lastEmittedExplosionId = 99;
    ws.lastRippleTimeByShipId.set(1, 5.5);

    expect(applyWorkerMatchMode(ws, 'control-zones')).toBe(true);
    expect(getMatchObjectiveState(ws.state!)?.mode).toBe('control-zones');

    expect(applyWorkerReset(ws, 'wave-survival')).toBe(true);
    expect(ws.lastEmittedExplosionId).toBe(0);
    expect(ws.lastRippleTimeByShipId.size).toBe(0);
    expect(getMatchObjectiveState(ws.state!)?.mode).toBe('wave-survival');

    expect(
      applyWorkerCustomFleet(
        ws,
        {
          counts: { fighter: 2, corvette: 0, frigate: 0, destroyer: 0, carrier: 0 },
          formation: 'line',
          doctrine: 'balanced',
        },
        {
          counts: { fighter: 0, corvette: 1, frigate: 0, destroyer: 0, carrier: 0 },
          formation: 'wedge',
          doctrine: 'aggressive',
        },
        'annihilation',
      ),
    ).toBe(true);
    expect(ws.state!.queries.ships.entities).toHaveLength(3);

    expect(applyWorkerSpawnShip(ws, 'blue')).toBe(true);
    expect(ws.state!.queries.ships.entities).toHaveLength(4);
  });

  it('omits combat event batches when emitCombatEvents is disabled', () => {
    ws.state!.explosions.push({
      id: 1,
      seed: 1,
      faction: 'alliance',
      hull: 'fighter',
      position: { x: 0, y: 0, z: 0 },
      radius: 10,
      startTime: 0.1,
    } as never);

    ws.emitCombatEvents = false;
    const suppressed: WorkerToMainMessage[] = [];
    emitSnapshot(
      ws,
      ws.state!,
      (m) => suppressed.push(m),
      (m) => suppressed.push(m),
    );
    expect(suppressed[0]?.type).toBe('snapshot');
    if (suppressed[0]?.type === 'snapshot') {
      expect(suppressed[0].events).toBeUndefined();
    }

    // Enabling emission later still streams the unemitted explosion.
    ws.emitCombatEvents = true;
    const enabled: WorkerToMainMessage[] = [];
    emitSnapshot(
      ws,
      ws.state!,
      (m) => enabled.push(m),
      (m) => enabled.push(m),
    );
    expect(enabled[0]?.type).toBe('snapshot');
    if (enabled[0]?.type === 'snapshot') {
      expect(enabled[0].events?.explosions).toHaveLength(1);
    }
  });

  it('re-emits destroyed and created diffs when custom fleet reuses entity IDs with new hulls', () => {
    const first: WorkerToMainMessage[] = [];
    emitSnapshot(
      ws,
      ws.state!,
      (m) => first.push(m),
      (m) => first.push(m),
    );
    expect(ws.slotByEntityId.size).toBeGreaterThan(0);

    applyWorkerCustomFleet(
      ws,
      {
        counts: { fighter: 0, corvette: 0, frigate: 0, destroyer: 0, carrier: 1 },
        formation: 'line',
        doctrine: 'balanced',
      },
      {
        counts: { fighter: 0, corvette: 0, frigate: 0, destroyer: 1, carrier: 0 },
        formation: 'line',
        doctrine: 'balanced',
      },
      'annihilation',
    );

    const afterCustom: WorkerToMainMessage[] = [];
    emitSnapshot(
      ws,
      ws.state!,
      (m) => afterCustom.push(m),
      (m) => afterCustom.push(m),
    );
    const snap = afterCustom[0];
    expect(snap?.type).toBe('snapshot');
    if (snap?.type === 'snapshot') {
      expect(snap.destroyed.length).toBeGreaterThan(0);
      expect(snap.created.map((c) => c.hull).sort()).toEqual(['carrier', 'destroyer']);
    }
  });
});
