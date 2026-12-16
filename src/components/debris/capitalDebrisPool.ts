import type { ExplosionEvent, ShipHull } from '../../types/index.js';
import { clamp01 } from '../../utils/math.js';
import { SeededRng } from '../../utils/rng.js';

export const DEFAULT_CAPITAL_DEBRIS_CAPACITY = 96;
export const DEFAULT_CAPITAL_DEBRIS_LIFETIME = 7.5;

const CAPITAL_HULLS: ReadonlySet<ShipHull> = new Set(['destroyer', 'carrier']);
const DEFAULT_EMBER_RGB: readonly [number, number, number] = [1.0, 0.45, 0.16];

export interface CapitalDebrisFragment {
  active: boolean;
  px: number;
  py: number;
  pz: number;
  vx: number;
  vy: number;
  vz: number;
  ax: number;
  ay: number;
  az: number;
  angle: number;
  spin: number;
  sx: number;
  sy: number;
  sz: number;
  age: number;
  lifetime: number;
  emberIntensity: number;
  baseR: number;
  baseG: number;
  baseB: number;
}

export interface CapitalDebrisPool {
  capacity: number;
  fragments: CapitalDebrisFragment[];
  activeCount: number;
  lastTime: number;
  seenExplosionIds: Set<number>;
}

export type CapitalExplosionInput = Pick<
  ExplosionEvent,
  'id' | 'seed' | 'hull' | 'position' | 'radius' | 'palette' | 'startTime'
>;

export function isCapitalHull(hull: ShipHull): boolean {
  return CAPITAL_HULLS.has(hull);
}

/**
 * Computes normalized ember emissive intensity [0..1] for a debris fragment.
 * Starts bright at spawn (age = 0) and cools smoothly to 0 at lifetime.
 */
export function computeEmberIntensity(age: number, lifetime: number): number {
  const safeLifetime = Math.max(lifetime, 1e-6);
  const t = clamp01(age / safeLifetime);
  const remaining = 1 - t;
  return remaining * remaining;
}

/**
 * Computes scale multiplier so fragments hold shape for most of their life
 * and shrink smoothly during the final 25% before deactivation.
 */
export function computeDebrisScaleFade(age: number, lifetime: number): number {
  const safeLifetime = Math.max(lifetime, 1e-6);
  const t = clamp01(age / safeLifetime);
  if (t <= 0.75) return 1;
  return clamp01((1 - t) / 0.25);
}

function parseHexRgb(hex: string | undefined): readonly [number, number, number] {
  if (!hex || hex[0] !== '#' || (hex.length !== 7 && hex.length !== 4)) {
    return DEFAULT_EMBER_RGB;
  }
  if (hex.length === 4) {
    const h1 = hex.charAt(1);
    const h2 = hex.charAt(2);
    const h3 = hex.charAt(3);
    const r = Number.parseInt(h1 + h1, 16);
    const g = Number.parseInt(h2 + h2, 16);
    const b = Number.parseInt(h3 + h3, 16);
    if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return DEFAULT_EMBER_RGB;
    return [r / 255, g / 255, b / 255];
  }
  const r = Number.parseInt(hex.slice(1, 3), 16);
  const g = Number.parseInt(hex.slice(3, 5), 16);
  const b = Number.parseInt(hex.slice(5, 7), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return DEFAULT_EMBER_RGB;
  return [r / 255, g / 255, b / 255];
}

function createEmptyFragment(): CapitalDebrisFragment {
  return {
    active: false,
    px: 0,
    py: 0,
    pz: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    ax: 0,
    ay: 1,
    az: 0,
    angle: 0,
    spin: 0,
    sx: 1,
    sy: 1,
    sz: 1,
    age: 0,
    lifetime: DEFAULT_CAPITAL_DEBRIS_LIFETIME,
    emberIntensity: 0,
    baseR: DEFAULT_EMBER_RGB[0],
    baseG: DEFAULT_EMBER_RGB[1],
    baseB: DEFAULT_EMBER_RGB[2],
  };
}

export function createCapitalDebrisPool(
  capacity: number = DEFAULT_CAPITAL_DEBRIS_CAPACITY,
): CapitalDebrisPool {
  const safeCapacity = Math.max(1, Math.floor(capacity));
  const fragments: CapitalDebrisFragment[] = new Array<CapitalDebrisFragment>(safeCapacity);
  for (let i = 0; i < safeCapacity; i += 1) {
    fragments[i] = createEmptyFragment();
  }
  return {
    capacity: safeCapacity,
    fragments,
    activeCount: 0,
    lastTime: 0,
    seenExplosionIds: new Set<number>(),
  };
}

export function resetCapitalDebrisPool(pool: CapitalDebrisPool): void {
  for (const frag of pool.fragments) {
    frag.active = false;
    frag.age = 0;
    frag.emberIntensity = 0;
  }
  pool.activeCount = 0;
  pool.lastTime = 0;
  pool.seenExplosionIds.clear();
}

function findInactiveFragmentIndex(pool: CapitalDebrisPool): number {
  for (let i = 0; i < pool.fragments.length; i += 1) {
    const frag = pool.fragments[i];
    if (frag && !frag.active) return i;
  }
  return -1;
}

/**
 * Spawns tumbling hull debris fragments for a destroyed capital ship explosion.
 * Respects the pool capacity cap and returns the number of fragments spawned.
 */
export function spawnCapitalDebrisFromExplosion(
  pool: CapitalDebrisPool,
  explosion: Pick<ExplosionEvent, 'id' | 'seed' | 'hull' | 'position' | 'radius' | 'palette'>,
): number {
  if (!isCapitalHull(explosion.hull)) return 0;
  if (pool.activeCount >= pool.capacity) return 0;

  const desiredCount = explosion.hull === 'carrier' ? 12 : 8;
  const rng = new SeededRng((explosion.seed ^ (explosion.id * 2654435761)) >>> 0);
  const [baseR, baseG, baseB] = parseHexRgb(explosion.palette?.fireballHot);
  const baseRadius = Math.max(1, explosion.radius);

  let spawned = 0;
  for (let i = 0; i < desiredCount; i += 1) {
    const slot = findInactiveFragmentIndex(pool);
    if (slot === -1) break;

    const frag = pool.fragments[slot];
    if (!frag) break;

    // Deterministic spherical direction for fragment scatter
    const theta = rng.range(0, Math.PI * 2);
    const cosPhi = rng.range(-1, 1);
    const sinPhi = Math.sqrt(Math.max(0, 1 - cosPhi * cosPhi));
    const dx = sinPhi * Math.cos(theta);
    const dy = cosPhi;
    const dz = sinPhi * Math.sin(theta);

    const offsetDist = rng.range(0.15, 0.55) * baseRadius;
    const speed = rng.range(0.8, 3.2) * (0.6 + baseRadius * 0.08);

    // Random tumble axis
    const axRaw = rng.range(-1, 1);
    const ayRaw = rng.range(-1, 1);
    const azRaw = rng.range(-1, 1);
    const axLen = Math.hypot(axRaw, ayRaw, azRaw) || 1;

    frag.active = true;
    frag.px = explosion.position.x + dx * offsetDist;
    frag.py = explosion.position.y + dy * offsetDist;
    frag.pz = explosion.position.z + dz * offsetDist;
    frag.vx = dx * speed;
    frag.vy = dy * speed;
    frag.vz = dz * speed;
    frag.ax = axRaw / axLen;
    frag.ay = ayRaw / axLen;
    frag.az = azRaw / axLen;
    frag.angle = rng.range(0, Math.PI * 2);
    frag.spin = rng.range(0.5, 2.2) * (rng.next() < 0.5 ? -1 : 1);

    const chunkBase = Math.max(0.45, baseRadius * 0.14);
    frag.sx = chunkBase * rng.range(0.7, 1.8);
    frag.sy = chunkBase * rng.range(0.25, 0.65);
    frag.sz = chunkBase * rng.range(0.6, 1.5);

    frag.age = 0;
    frag.lifetime = DEFAULT_CAPITAL_DEBRIS_LIFETIME * rng.range(0.8, 1.25);
    frag.emberIntensity = 1;
    frag.baseR = baseR;
    frag.baseG = baseG;
    frag.baseB = baseB;

    pool.activeCount += 1;
    spawned += 1;
  }

  return spawned;
}

/**
 * Advances the capital debris pool by `delta` seconds, spawning new fragments for
 * unseen capital ship explosions and resetting cleanly if `time` resets.
 */
export function stepCapitalDebrisPool(
  pool: CapitalDebrisPool,
  time: number,
  delta: number,
  explosions: readonly CapitalExplosionInput[],
): number {
  if (time < pool.lastTime) {
    resetCapitalDebrisPool(pool);
  }
  pool.lastTime = time;

  for (const explosion of explosions) {
    if (!isCapitalHull(explosion.hull)) continue;
    if (pool.seenExplosionIds.has(explosion.id)) continue;
    pool.seenExplosionIds.add(explosion.id);
    spawnCapitalDebrisFromExplosion(pool, explosion);
  }

  const safeDelta = Math.max(0, delta);
  const drag = Math.max(0, 1 - 0.18 * safeDelta);

  for (const frag of pool.fragments) {
    if (!frag.active) continue;

    frag.age += safeDelta;
    if (frag.age >= frag.lifetime) {
      frag.active = false;
      frag.emberIntensity = 0;
      pool.activeCount = Math.max(0, pool.activeCount - 1);
      continue;
    }

    frag.px += frag.vx * safeDelta;
    frag.py += frag.vy * safeDelta;
    frag.pz += frag.vz * safeDelta;

    frag.vx *= drag;
    frag.vy *= drag;
    frag.vz *= drag;

    frag.angle += frag.spin * safeDelta;
    frag.emberIntensity = computeEmberIntensity(frag.age, frag.lifetime);
  }

  return pool.activeCount;
}
