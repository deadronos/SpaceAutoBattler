import { describe, expect, it } from 'vite-plus/test';
import { emitSnapshot } from '../../src/worker/snapshotEmitter.js';
import { createWorkerState, type WorkerState } from '../../src/worker/workerState.js';
import {
  createSharedTransformPage,
  createTransformSoAViews,
  createTransformSoALayout,
  SHARED_TRANSFORM_PAGE_OWNERSHIP_BYTES,
} from '../../src/worker/transformsLayout.js';
import { SlotAllocator } from '../../src/worker/slotAllocator.js';
import type { WorkerToMainMessage } from '../../src/worker/protocol.js';
import type { GameState, MatchState } from '../../src/types/index.js';

const ACTIVE_MATCH: MatchState = {
  phase: 'active',
  winner: null,
  endedAtTick: null,
  hasCombatants: true,
};

function makeGame(match: MatchState = ACTIVE_MATCH, tick = 7): GameState {
  return {
    queries: { ships: { entities: [] } },
    simulation: { lastTickIndex: tick },
    time: 1.5,
    match,
  } as unknown as GameState;
}

function createTransferWorkerState(): WorkerState {
  const ws = createWorkerState();
  ws.layout = createTransformSoALayout(8);
  ws.slots = new SlotAllocator(8);
  ws.liveBuffer = new ArrayBuffer(ws.layout.totalBytes);
  ws.views = createTransformSoAViews(ws.layout, ws.liveBuffer);
  return ws;
}

function createSharedWorkerState(): WorkerState {
  const ws = createWorkerState();
  ws.layout = createTransformSoALayout(8);
  ws.slots = new SlotAllocator(8);
  ws.sharedPages = [
    createSharedTransformPage(
      ws.layout,
      new SharedArrayBuffer(ws.layout.totalBytes + SHARED_TRANSFORM_PAGE_OWNERSHIP_BYTES),
    ),
  ];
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

describe('worker snapshot match payload', () => {
  it('includes the match state in transfer-mode snapshots', () => {
    const messages = collectSnapshots(createTransferWorkerState(), makeGame());

    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      type: 'snapshot',
      tick: 7,
      match: { phase: 'active', winner: null, endedAtTick: null, hasCombatants: true },
    });
  });

  it('includes the match state in shared-mode snapshots', () => {
    const messages = collectSnapshots(createSharedWorkerState(), makeGame());

    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      type: 'snapshot',
      sharedPage: 0,
      match: { phase: 'active', winner: null, endedAtTick: null, hasCombatants: true },
    });
  });

  it('carries ended-match results (winner and end tick)', () => {
    const ended: MatchState = {
      phase: 'ended',
      winner: 'red',
      endedAtTick: 42,
      hasCombatants: true,
    };
    const messages = collectSnapshots(createTransferWorkerState(), makeGame(ended));

    expect(messages[0]).toMatchObject({
      type: 'snapshot',
      match: { phase: 'ended', winner: 'red', endedAtTick: 42, hasCombatants: true },
    });
  });

  it('copies the match state so later worker mutations do not leak into emitted messages', () => {
    const liveMatch: MatchState = { ...ACTIVE_MATCH };
    const messages = collectSnapshots(createTransferWorkerState(), makeGame(liveMatch));

    liveMatch.phase = 'ended';
    liveMatch.winner = 'blue';
    liveMatch.endedAtTick = 99;

    expect(messages[0]).toMatchObject({
      match: { phase: 'active', winner: null, endedAtTick: null, hasCombatants: true },
    });
  });

  it('falls back to an active match when the game state has no match object', () => {
    const game = makeGame();
    delete (game as { match?: MatchState }).match;

    const messages = collectSnapshots(createTransferWorkerState(), game);

    expect(messages[0]).toMatchObject({
      match: { phase: 'active', winner: null, endedAtTick: null, hasCombatants: false },
    });
  });
});
