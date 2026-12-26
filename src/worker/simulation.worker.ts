import type { MainToWorkerMessage, WorkerToMainMessage } from './protocol.js';
import { createGameState, spawnInitialFleets } from '../game/state.js';
import { initMatchMode } from '../game/systems/matchModes.js';
import { SeededRng } from '../utils/rng.js';
import { SlotAllocator } from './slotAllocator.js';
import { createSharedTransformPage, createTransformSoAViews } from './transformsLayout.js';
import { createWorkerState } from './workerState.js';
import { emitSnapshot, returnTransferBuffer } from './snapshotEmitter.js';
import {
  advanceWorkerSimulation,
  applyWorkerCustomFleet,
  applyWorkerMatchMode,
  applyWorkerReset,
  applyWorkerSpawnShip,
  sanitizeWorkerTimeScale,
} from './workerControls.js';
import { setAiOverrideProvider } from '../game/config.js';

type WorkerScope = {
  postMessage: (message: unknown, transfer?: Transferable[]) => void;
  setInterval: typeof setInterval;
  clearInterval: typeof clearInterval;
  close: () => void;
  onmessage: ((event: MessageEvent) => void) | null;
};

const workerScope = globalThis as unknown as WorkerScope;

const ws = createWorkerState();
setAiOverrideProvider(() => ws.aiOverrides);

function post(message: WorkerToMainMessage): void {
  workerScope.postMessage(message);
}

function postWithTransfer(message: WorkerToMainMessage, transfer: Transferable[]): void {
  workerScope.postMessage(message, transfer);
}

function log(...args: unknown[]): void {
  if (!ws.debugEnabled) return;
  try {
    console.log('[sim-worker]', ...args);
  } catch {
    // ignore
  }
}

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

function startLoop(): void {
  if (ws.loopId !== null) return;

  if (!ws.state || !ws.layout || !ws.slots) {
    throw new Error('Worker loop started before init completed');
  }

  const dt = ws.state.simulation.step;
  const stepMs = Math.max(1, Math.round(dt * 1000));
  ws.loopId = workerScope.setInterval(() => {
    if (!ws.state || !ws.layout || !ws.slots) return;

    const steps = advanceWorkerSimulation(ws, nowMs());
    if (steps > 0) {
      emitSnapshot(ws, ws.state, post, postWithTransfer);
    }
  }, stepMs);
}

function stopLoop(): void {
  if (ws.loopId === null) return;
  workerScope.clearInterval(ws.loopId);
  ws.loopId = null;
}

workerScope.onmessage = (event: MessageEvent) => {
  void (async () => {
    const message = event.data as MainToWorkerMessage;

    try {
      switch (message.type) {
        case 'init': {
          ws.debugEnabled = Boolean(message.debug);
          ws.aiOverrides = message.aiOverrides;
          ws.timeScale = sanitizeWorkerTimeScale(message.timeScale);
          ws.matchMode = message.matchMode ?? 'annihilation';
          ws.emitCombatEvents = message.emitCombatEvents ?? false;
          ws.accumulator = 0;
          ws.lastStepTimestamp = null;

          const initLayout = message.transforms.layout;
          ws.layout = initLayout;
          ws.sharedPages =
            message.transforms.sharedPages?.map((buffer) =>
              createSharedTransformPage(initLayout, buffer),
            ) ?? [];

          ws.slots = new SlotAllocator(initLayout.capacity);

          ws.state = await createGameState();
          ws.rapierLoaded = true;
          ws.state.rng = new SeededRng(message.seed);
          spawnInitialFleets(ws.state);
          if (ws.matchMode !== 'annihilation') {
            initMatchMode(ws.state, ws.matchMode);
          }

          ws.paused = Boolean(message.startPaused);

          if (ws.sharedPages.length === 0) {
            ws.liveBuffer = new ArrayBuffer(initLayout.totalBytes);
            ws.views = createTransformSoAViews(initLayout, ws.liveBuffer);
            ws.transferBuffers = [
              new ArrayBuffer(initLayout.totalBytes),
              new ArrayBuffer(initLayout.totalBytes),
            ];
          }

          startLoop();
          post({
            type: 'ready',
            sabSupported: typeof SharedArrayBuffer !== 'undefined',
            rapierLoaded: ws.rapierLoaded,
            usingShared: ws.sharedPages.length > 0,
            layout: ws.layout,
          });
          // Emit an initial snapshot so paused or immediate-render clients see the fleet right away.
          emitSnapshot(ws, ws.state, post, postWithTransfer);
          log('ready');
          return;
        }

        case 'setAiOverrides': {
          ws.aiOverrides = message.aiOverrides;
          return;
        }

        case 'returnBuffer': {
          returnTransferBuffer(ws, message.buffer);
          return;
        }

        case 'setPaused': {
          ws.paused = message.paused;
          if (ws.paused) {
            ws.lastStepTimestamp = null;
          }
          return;
        }

        case 'setTimeScale': {
          ws.timeScale = sanitizeWorkerTimeScale(message.timeScale);
          return;
        }

        case 'setMatchMode': {
          applyWorkerMatchMode(ws, message.matchMode);
          return;
        }

        case 'reset': {
          if (applyWorkerReset(ws, message.matchMode) && ws.state) {
            emitSnapshot(ws, ws.state, post, postWithTransfer);
          }
          return;
        }

        case 'launchCustomFleet': {
          if (
            applyWorkerCustomFleet(ws, message.blue, message.red, message.matchMode) &&
            ws.state
          ) {
            emitSnapshot(ws, ws.state, post, postWithTransfer);
          }
          return;
        }

        case 'spawnShip': {
          if (applyWorkerSpawnShip(ws, message.team) && ws.state) {
            emitSnapshot(ws, ws.state, post, postWithTransfer);
          }
          return;
        }

        case 'setCombatEventsEnabled': {
          ws.emitCombatEvents = message.enabled;
          return;
        }

        case 'ping': {
          post({ type: 'pong', nonce: message.nonce, now: Date.now() });
          return;
        }

        case 'shutdown': {
          stopLoop();
          workerScope.close();
          return;
        }

        default: {
          const exhaustive: never = message;
          throw new Error(`Unhandled message: ${String(exhaustive)}`);
        }
      }
    } catch (error) {
      const err = error as Error;
      post({
        type: 'error',
        message: err.message || String(error),
        stack: err.stack,
      });
    }
  })();
};
