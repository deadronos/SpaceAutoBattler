import { describe, expect, it } from 'vite-plus/test';
import { emitSnapshot } from '../../src/worker/snapshotEmitter.js';
import { createWorkerState, type WorkerState } from '../../src/worker/workerState.js';
import {
  createTransformSoALayout,
  createTransformSoAViews,
} from '../../src/worker/transformsLayout.js';
import { SlotAllocator } from '../../src/worker/slotAllocator.js';
import type { WorkerToMainMessage } from '../../src/worker/protocol.js';
import type { GameState } from '../../src/types/index.js';

function createTransferWorkerState(capacity = 8): WorkerState {
  const ws = createWorkerState();
  ws.layout = createTransformSoALayout(capacity);
  ws.slots = new SlotAllocator(capacity);
  ws.liveBuffer = new ArrayBuffer(ws.layout.totalBytes);
  ws.views = createTransformSoAViews(ws.layout, ws.liveBuffer);
  return ws;
}

function collectSnapshots(ws: WorkerState, game: GameState): WorkerToMainMessage[] {
  const messages: WorkerToMainMessage[] = [];
  emitSnapshot(
    ws,
    game,
    (message) => messages.push(message),
    (message) => messages.push(message),
  );
  return messages;
}

describe('worker combat visual events & HP/shield SoA streaming', () => {
  it('writes shipHp, shipMaxHp, shipShield, and shipMaxShield into SoA views', () => {
    const ws = createTransferWorkerState();
    const game = {
      queries: {
        ships: {
          entities: [
            {
              id: 10,
              transform: {
                position: { x: 1, y: 2, z: 3 },
                rotation: { x: 0, y: 0, z: 0, w: 1 },
                scale: 1,
              },
              ship: {
                team: 'blue',
                hull: 'corvette',
                hp: 75,
                maxHp: 100,
                shield: 30,
                maxShield: 60,
              },
              ai: { command: { thrust: 0.8 } },
            },
          ],
        },
        projectiles: { entities: [] },
      },
      explosions: [],
      simulation: { lastTickIndex: 1 },
      time: 0.1,
    } as unknown as GameState;

    const [snapshot] = collectSnapshots(ws, game);
    expect(snapshot?.type).toBe('snapshot');
    if (snapshot?.type !== 'snapshot' || !snapshot.buffer) {
      throw new Error('Expected transfer snapshot buffer');
    }

    const views = createTransformSoAViews(ws.layout!, snapshot.buffer);
    expect(views.shipHp[0]).toBe(75);
    expect(views.shipMaxHp[0]).toBe(100);
    expect(views.shipShield[0]).toBe(30);
    expect(views.shipMaxShield[0]).toBe(60);
    expect(views.shipThrust[0]).toBeCloseTo(0.8);
  });

  it('streams projectiles, delta explosions, and delta shield ripples in compact batches', () => {
    const ws = createTransferWorkerState();
    const shipEntity = {
      id: 1,
      transform: {
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        scale: 1,
      },
      ship: { team: 'blue', hull: 'fighter', hp: 40, maxHp: 50, shield: 10, maxShield: 20 },
      shieldRipples: [{ dir: { x: 0, y: 1, z: 0 }, t0: 1.0, amp: 0.7 }],
    };
    const game = {
      queries: {
        ships: { entities: [shipEntity] },
        projectiles: {
          entities: [
            {
              id: 101,
              transform: { position: { x: 5, y: 6, z: 7 } },
              direction: { x: 1, y: 0, z: 0 },
              projectile: {
                team: 'red',
                category: 'beam',
                renderKey: 'beam:laser',
                beam: { maxLength: 120 },
              },
            },
          ],
        },
      },
      explosions: [
        {
          id: 5,
          seed: 99,
          faction: 'reavers',
          hull: 'fighter',
          position: { x: 10, y: 20, z: 30 },
          radius: 8,
          startTime: 1.0,
          variant: 'bullet:plasma',
        },
      ],
      simulation: { lastTickIndex: 10 },
      time: 1.0,
    } as unknown as GameState;

    const [first] = collectSnapshots(ws, game);
    expect(first?.type).toBe('snapshot');
    if (first?.type !== 'snapshot') throw new Error('Expected snapshot');

    expect(first.events).toEqual({
      projectiles: [
        {
          id: 101,
          team: 'red',
          category: 'beam',
          bulletType: 'beam:laser',
          position: [5, 6, 7],
          direction: [1, 0, 0],
          length: 120,
        },
      ],
      explosions: [
        {
          id: 5,
          seed: 99,
          faction: 'reavers',
          hull: 'fighter',
          position: [10, 20, 30],
          radius: 8,
          startTime: 1.0,
          variant: 'bullet:plasma',
        },
      ],
      shieldRipples: [
        {
          shipId: 1,
          slot: 0,
          dir: [0, 1, 0],
          t0: 1.0,
          amp: 0.7,
        },
      ],
    });

    // Second tick with same explosion & ripple, no projectiles -> events omitted.
    game.queries.projectiles.entities = [];
    game.simulation.lastTickIndex = 11;
    const [second] = collectSnapshots(ws, game);
    expect(second?.type).toBe('snapshot');
    if (second?.type !== 'snapshot') throw new Error('Expected snapshot');
    expect(second.events).toBeUndefined();

    // New ripple & new explosion on tick 12 -> only the new ones are emitted.
    shipEntity.shieldRipples.push({ dir: { x: 0, y: 0, z: 1 }, t0: 1.5, amp: 0.9 });
    game.explosions.push({
      id: 6,
      seed: 100,
      faction: 'alliance',
      hull: 'corvette',
      position: { x: -1, y: 0, z: 2 },
      radius: 12,
      startTime: 1.5,
    } as never);
    game.simulation.lastTickIndex = 12;

    const [third] = collectSnapshots(ws, game);
    if (third?.type !== 'snapshot') throw new Error('Expected snapshot');
    expect(third.events?.explosions).toHaveLength(1);
    expect(third.events?.explosions[0]?.id).toBe(6);
    expect(third.events?.shieldRipples).toHaveLength(1);
    expect(third.events?.shieldRipples[0]?.t0).toBe(1.5);
  });
});
