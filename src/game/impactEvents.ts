import type { DamageType, GameState, ShipHull } from '../types/index.js';

export const IMPACT_VFX_RING_CAPACITY = 128;

export interface ImpactVfxPosition {
  x: number;
  y: number;
  z: number;
}

export interface ImpactVfxEventInput {
  position: Readonly<ImpactVfxPosition>;
  damageType: DamageType;
  shieldHit: boolean;
  damage: number;
  targetHull: ShipHull;
}

export interface ImpactVfxEvent {
  id: number;
  seed: number;
  time: number;
  position: ImpactVfxPosition;
  damageType: DamageType;
  shieldHit: boolean;
  damage: number;
  targetHull: ShipHull;
}

interface ImpactVfxRingBuffer {
  slots: ImpactVfxEvent[];
  head: number;
  tail: number;
  count: number;
  nextId: number;
}

const impactBuffersByState = new WeakMap<GameState, ImpactVfxRingBuffer>();

function createEmptySlot(): ImpactVfxEvent {
  return {
    id: 0,
    seed: 0,
    time: 0,
    position: { x: 0, y: 0, z: 0 },
    damageType: 'kinetic',
    shieldHit: false,
    damage: 0,
    targetHull: 'fighter',
  };
}

function getOrCreateBuffer(state: GameState): ImpactVfxRingBuffer {
  let buffer = impactBuffersByState.get(state);
  if (!buffer) {
    const slots = Array.from({ length: IMPACT_VFX_RING_CAPACITY }, createEmptySlot);
    buffer = {
      slots,
      head: 0,
      tail: 0,
      count: 0,
      nextId: 1,
    };
    impactBuffersByState.set(state, buffer);
  }
  return buffer;
}

function computeDeterministicSeed(
  id: number,
  time: number,
  position: Readonly<ImpactVfxPosition>,
): number {
  let h = (id * 0x9e3779b1) | 0;
  h ^= Math.imul(Math.round(time * 1000) | 0, 0x85ebca6b);
  h ^= Math.imul(Math.round(position.x * 100) | 0, 0xc2b2ae35);
  h ^= Math.imul(Math.round(position.y * 100) | 0, 0x27d4eb2f);
  h ^= Math.imul(Math.round(position.z * 100) | 0, 0x165667b1);
  return h >>> 0;
}

function copyEvent(dst: ImpactVfxEvent, src: ImpactVfxEvent): void {
  dst.id = src.id;
  dst.seed = src.seed;
  dst.time = src.time;
  dst.position.x = src.position.x;
  dst.position.y = src.position.y;
  dst.position.z = src.position.z;
  dst.damageType = src.damageType;
  dst.shieldHit = src.shieldHit;
  dst.damage = src.damage;
  dst.targetHull = src.targetHull;
}

/**
 * Records an impact VFX event into the per-`GameState` ring buffer.
 * When full, the oldest un-drained event is overwritten.
 * Never mutates `state.rng` so simulation determinism is preserved.
 */
export function recordImpactVfxEvent(state: GameState, event: ImpactVfxEventInput): ImpactVfxEvent {
  const buffer = getOrCreateBuffer(state);
  const slot = buffer.slots[buffer.tail]!;
  const id = buffer.nextId++;

  slot.id = id;
  slot.seed = computeDeterministicSeed(id, state.time, event.position);
  slot.time = state.time;
  slot.position.x = Number.isFinite(event.position.x) ? event.position.x : 0;
  slot.position.y = Number.isFinite(event.position.y) ? event.position.y : 0;
  slot.position.z = Number.isFinite(event.position.z) ? event.position.z : 0;
  slot.damageType = event.damageType;
  slot.shieldHit = event.shieldHit;
  slot.damage = Number.isFinite(event.damage) ? Math.max(0, event.damage) : 0;
  slot.targetHull = event.targetHull;

  buffer.tail = (buffer.tail + 1) % IMPACT_VFX_RING_CAPACITY;
  if (buffer.count === IMPACT_VFX_RING_CAPACITY) {
    buffer.head = buffer.tail;
  } else {
    buffer.count += 1;
  }

  return slot;
}

/**
 * Drains all pending impact VFX events in FIFO order and empties the ring buffer.
 * Pass an existing `out` array to reuse event objects across frames with zero allocations.
 */
export function drainImpactVfxEvents(state: GameState, out?: ImpactVfxEvent[]): ImpactVfxEvent[] {
  const buffer = impactBuffersByState.get(state);
  if (!buffer || buffer.count === 0) {
    if (out) {
      out.length = 0;
      return out;
    }
    return [];
  }

  const target = out ?? [];
  const count = buffer.count;
  for (let i = 0; i < count; i += 1) {
    const idx = (buffer.head + i) % IMPACT_VFX_RING_CAPACITY;
    const src = buffer.slots[idx]!;
    let dst = target[i];
    if (!dst) {
      dst = createEmptySlot();
      target[i] = dst;
    }
    copyEvent(dst, src);
  }
  target.length = count;

  buffer.head = 0;
  buffer.tail = 0;
  buffer.count = 0;

  return target;
}

/**
 * Clears all pending impact VFX events for a `GameState`.
 */
export function clearImpactVfxEvents(state: GameState): void {
  const buffer = impactBuffersByState.get(state);
  if (!buffer) return;
  buffer.head = 0;
  buffer.tail = 0;
  buffer.count = 0;
}

/**
 * Returns the number of queued impact VFX events for a `GameState`.
 */
export function peekImpactVfxEventCount(state: GameState): number {
  return impactBuffersByState.get(state)?.count ?? 0;
}
