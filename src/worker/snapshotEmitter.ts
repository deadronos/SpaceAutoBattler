import type {
  CreatedEntity,
  WorkerCombatEventBatch,
  WorkerExplosionEvent,
  WorkerProjectileEvent,
  WorkerShieldRippleEvent,
  WorkerToMainMessage,
} from './protocol.js';
import { createTransformSoAViews } from './transformsLayout.js';
import { writeShipTransforms } from './shipTransformWriter.js';
import { copyTransformViews } from './transformViews.js';
import { coerceHull, coerceTeam } from './entityCoercion.js';
import { freeSlot, getOrAllocateSlot } from './shipSlotTable.js';
import type { WorkerState } from './workerState.js';
import type { GameEntity, GameState, MatchState, ProjectileEntity } from '../types/index.js';

type Post = (message: WorkerToMainMessage) => void;
type PostWithTransfer = (message: WorkerToMainMessage, transfer: Transferable[]) => void;

/**
 * Copies the worker's live match state into the snapshot payload. The copy keeps
 * the object immutable for main-thread subscribers (the worker mutates
 * `GameState.match` in place) and degrades to an active match when a test or
 * stub state has no match object.
 */
export function snapshotMatchState(game: GameState): MatchState {
  const match = game.match as MatchState | undefined;
  return {
    phase: match?.phase ?? 'active',
    winner: match?.winner ?? null,
    endedAtTick: match?.endedAtTick ?? null,
    hasCombatants: match?.hasCombatants ?? false,
  };
}

export function computeShipDiffs(
  ws: WorkerState,
  game: GameState,
): { created: CreatedEntity[]; destroyed: number[] } {
  const ships = game.queries.ships.entities as GameEntity[];
  const currentIds = ws.currentShipIds;
  currentIds.clear();
  for (const entity of ships) currentIds.add(entity.id);
  const created: CreatedEntity[] = [];
  const destroyed: number[] = [];

  const forceRefresh = ws.forceRosterRefresh;
  ws.forceRosterRefresh = false;

  for (const id of Array.from(ws.slotByEntityId.keys())) {
    if (!forceRefresh && currentIds.has(id)) continue;
    destroyed.push(id);
    freeSlot(ws, id);
    ws.lastRippleTimeByShipId.delete(id);
  }

  for (const entity of ships) {
    if (ws.slotByEntityId.has(entity.id)) continue;

    const slot = getOrAllocateSlot(ws, entity.id);
    if (slot === null) continue;

    const ship = entity.ship;
    created.push({
      id: entity.id,
      kind: 'ship',
      slot,
      team: coerceTeam(ship?.team),
      hull: coerceHull(ship?.hull),
    });
  }

  return { created, destroyed };
}

export function collectCombatEventBatch(
  ws: WorkerState,
  game: GameState,
): WorkerCombatEventBatch | undefined {
  const projectileEntities = (game.queries?.projectiles?.entities ?? []) as ProjectileEntity[];
  const projectiles: WorkerProjectileEvent[] = [];
  for (const entity of projectileEntities) {
    const proj = entity.projectile;
    const pos = entity.transform?.position;
    if (!proj || !pos) continue;
    const dir = entity.direction;
    const event: WorkerProjectileEvent = {
      id: entity.id,
      team: coerceTeam(proj.team),
      category: proj.category ?? 'bullet',
      position: [pos.x, pos.y, pos.z],
      direction: dir ? [dir.x, dir.y, dir.z] : [0, 0, 1],
    };
    const bulletType = proj.renderKey ?? proj.bulletType;
    if (bulletType) event.bulletType = bulletType;
    if (proj.beam) event.length = proj.beam.maxLength;
    projectiles.push(event);
  }

  const explosions: WorkerExplosionEvent[] = [];
  const gameExplosions = game.explosions ?? [];
  for (const exp of gameExplosions) {
    if (exp.id <= ws.lastEmittedExplosionId) continue;
    ws.lastEmittedExplosionId = exp.id;
    const event: WorkerExplosionEvent = {
      id: exp.id,
      seed: exp.seed,
      faction: exp.faction,
      hull: coerceHull(exp.hull),
      position: [exp.position.x, exp.position.y, exp.position.z],
      radius: exp.radius,
      startTime: exp.startTime,
    };
    if (exp.variant) event.variant = exp.variant;
    explosions.push(event);
  }

  const shieldRipples: WorkerShieldRippleEvent[] = [];
  const ships = (game.queries?.ships?.entities ?? []) as GameEntity[];
  for (const ship of ships) {
    const ripples = ship.shieldRipples;
    if (!ripples || ripples.length === 0) continue;
    const lastTime = ws.lastRippleTimeByShipId.get(ship.id) ?? Number.NEGATIVE_INFINITY;
    let maxTime = lastTime;
    const slot = ws.slotByEntityId.get(ship.id) ?? -1;
    for (const ripple of ripples) {
      if (ripple.t0 <= lastTime) continue;
      if (ripple.t0 > maxTime) maxTime = ripple.t0;
      shieldRipples.push({
        shipId: ship.id,
        slot,
        dir: [ripple.dir.x, ripple.dir.y, ripple.dir.z],
        t0: ripple.t0,
        amp: ripple.amp,
      });
    }
    if (maxTime > lastTime) {
      ws.lastRippleTimeByShipId.set(ship.id, maxTime);
    }
  }

  if (projectiles.length === 0 && explosions.length === 0 && shieldRipples.length === 0) {
    return undefined;
  }

  return { projectiles, explosions, shieldRipples };
}

export function emitSnapshot(
  ws: WorkerState,
  game: GameState,
  post: Post,
  postWithTransfer: PostWithTransfer,
): void {
  if (!ws.layout) return;
  const sharedPage = ws.sharedPages.findIndex((page) => Atomics.load(page.ownership, 0) === 0);
  const page = ws.sharedPages[sharedPage];
  if (ws.sharedPages.length > 0 && !page) return;

  const ships = game.queries.ships.entities as GameEntity[];
  const { created, destroyed } = computeShipDiffs(ws, game);
  const match = snapshotMatchState(game);
  const events = ws.emitCombatEvents ? collectCombatEventBatch(ws, game) : undefined;

  if (page) {
    writeShipTransforms(ws, game, page.views);
    Atomics.store(page.ownership, 0, 1);
    post({
      type: 'snapshot',
      tick: game.simulation.lastTickIndex,
      time: game.time,
      shipCount: ships.length,
      created,
      destroyed,
      match,
      ...(events ? { events } : {}),
      sharedPage,
    });
    return;
  }

  // Copy from the live buffer into a staging buffer, then transfer that staging buffer. Staging
  // buffers come back from the main thread via `returnTransferBuffer`; allocate only when none
  // has been returned yet.
  const buffer = ws.transferBuffers.pop() ?? new ArrayBuffer(ws.layout.totalBytes);
  const stagingViews = createTransformSoAViews(ws.layout, buffer);
  if (ws.views) {
    writeShipTransforms(ws, game, ws.views);
    copyTransformViews(ws.views, stagingViews, ws.slotByEntityId.values());
  }

  postWithTransfer(
    {
      type: 'snapshot',
      tick: game.simulation.lastTickIndex,
      time: game.time,
      shipCount: ships.length,
      created,
      destroyed,
      match,
      ...(events ? { events } : {}),
      buffer,
    },
    [buffer],
  );
}

/** Upper bound on idle staging buffers kept for reuse. */
const MAX_POOLED_TRANSFER_BUFFERS = 4;

/**
 * Takes back a staging buffer the main thread has finished reading so the next snapshot can
 * reuse it. Buffers that no longer match the layout (or exceed the pool cap) are dropped.
 */
export function returnTransferBuffer(ws: WorkerState, buffer: ArrayBuffer): void {
  if (!ws.layout || buffer.byteLength !== ws.layout.totalBytes) return;
  if (ws.transferBuffers.length >= MAX_POOLED_TRANSFER_BUFFERS) return;
  ws.transferBuffers.push(buffer);
}
