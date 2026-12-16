import type { ShipComponent, ShipEntity, Subsystem } from '../types/index.js';
import { clamp01 } from '../utils/math.js';
import { SeededRng } from '../utils/rng.js';

export type VentSubsystemKind = 'engine' | 'weapons';

export const DEFAULT_VENT_CAPACITY = 256;
export const DEFAULT_VENT_LIFETIME = 1.1;

export interface VentEmissionConfig {
  rate: number;
  speed: number;
  scale: number;
  intensity: number;
}

export interface VentParticle {
  active: boolean;
  kind: VentSubsystemKind;
  px: number;
  py: number;
  pz: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  lifetime: number;
  baseScale: number;
  intensity: number;
}

interface ShipVentAccumulator {
  engine: number;
  weapons: number;
}

export interface SubsystemVentPool {
  capacity: number;
  particles: VentParticle[];
  activeCount: number;
  lastTime: number;
  accumulators: Map<number, ShipVentAccumulator>;
  rng: SeededRng;
  baseSeed: number;
}

export type VentShipInput = Pick<ShipEntity, 'id' | 'transform'> & {
  ship: Pick<ShipComponent, 'hp' | 'subsystems'>;
};

const VENT_CONFIGS: Record<VentSubsystemKind, Record<Subsystem['status'], VentEmissionConfig>> = {
  engine: {
    online: { rate: 0, speed: 0, scale: 0, intensity: 0 },
    damaged: { rate: 4, speed: 4.5, scale: 0.45, intensity: 0.75 },
    offline: { rate: 9, speed: 6.5, scale: 0.65, intensity: 1.0 },
  },
  weapons: {
    online: { rate: 0, speed: 0, scale: 0, intensity: 0 },
    damaged: { rate: 4, speed: 3.2, scale: 0.4, intensity: 0.7 },
    offline: { rate: 9, speed: 4.8, scale: 0.58, intensity: 1.0 },
  },
};

export function getSubsystemVentRate(status: Subsystem['status']): number {
  switch (status) {
    case 'damaged':
      return 4;
    case 'offline':
      return 9;
    case 'online':
    default:
      return 0;
  }
}

export function getSubsystemVentParams(
  subsystem: VentSubsystemKind,
  status: Subsystem['status'],
): VentEmissionConfig {
  return VENT_CONFIGS[subsystem][status];
}

export function shouldEmitVenting(ship: Pick<ShipComponent, 'hp' | 'subsystems'>): boolean {
  if (ship.hp <= 0) return false;
  return ship.subsystems.engine.status !== 'online' || ship.subsystems.weapons.status !== 'online';
}

export function computeVentParticleVisuals(
  age: number,
  lifetime: number,
  baseScale: number,
  intensity: number,
): { scale: number; alpha: number; colorMix: number } {
  const safeLifetime = Math.max(lifetime, 1e-6);
  const t = clamp01(age / safeLifetime);
  const remaining = 1 - t;
  const scale = baseScale * (0.45 + 0.9 * t) * (0.2 + 0.8 * remaining);
  const alpha = remaining * remaining * clamp01(intensity);
  const colorMix = remaining;
  return { scale, alpha, colorMix };
}

function createEmptyVentParticle(): VentParticle {
  return {
    active: false,
    kind: 'engine',
    px: 0,
    py: 0,
    pz: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    age: 0,
    lifetime: DEFAULT_VENT_LIFETIME,
    baseScale: 0.4,
    intensity: 0.75,
  };
}

export function createSubsystemVentPool(
  capacity: number = DEFAULT_VENT_CAPACITY,
  seed = 1337,
): SubsystemVentPool {
  const safeCapacity = Math.max(1, Math.floor(capacity));
  const particles: VentParticle[] = new Array<VentParticle>(safeCapacity);
  for (let i = 0; i < safeCapacity; i += 1) {
    particles[i] = createEmptyVentParticle();
  }
  return {
    capacity: safeCapacity,
    particles,
    activeCount: 0,
    lastTime: 0,
    accumulators: new Map<number, ShipVentAccumulator>(),
    rng: new SeededRng(seed),
    baseSeed: seed,
  };
}

export function resetSubsystemVentPool(pool: SubsystemVentPool, seed?: number): void {
  for (const p of pool.particles) {
    p.active = false;
    p.age = 0;
  }
  pool.activeCount = 0;
  pool.lastTime = 0;
  pool.accumulators.clear();
  pool.rng.reset(seed ?? pool.baseSeed);
}

function findInactiveVentIndex(pool: SubsystemVentPool): number {
  for (let i = 0; i < pool.particles.length; i += 1) {
    const p = pool.particles[i];
    if (p && !p.active) return i;
  }
  return -1;
}

function rotateVectorByQuaternion(
  lx: number,
  ly: number,
  lz: number,
  qx: number,
  qy: number,
  qz: number,
  qw: number,
): [number, number, number] {
  const ix = qw * lx + qy * lz - qz * ly;
  const iy = qw * ly + qz * lx - qx * lz;
  const iz = qw * lz + qx * ly - qy * lx;
  const iw = -qx * lx - qy * ly - qz * lz;

  return [
    ix * qw + iw * -qx + iy * -qz - iz * -qy,
    iy * qw + iw * -qy + iz * -qx - ix * -qz,
    iz * qw + iw * -qz + ix * -qy - iy * -qx,
  ];
}

function spawnVentParticle(
  pool: SubsystemVentPool,
  ship: VentShipInput,
  kind: VentSubsystemKind,
  config: VentEmissionConfig,
): boolean {
  const slot = findInactiveVentIndex(pool);
  if (slot === -1) return false;

  const s = Math.max(0.5, ship.transform.scale);
  const localX =
    kind === 'engine' ? pool.rng.range(-0.22, 0.22) * s : pool.rng.range(-0.3, 0.3) * s;
  const localY = kind === 'engine' ? pool.rng.range(-0.1, 0.15) * s : 0.35 * s;
  const localZ = kind === 'engine' ? -0.55 * s : 0.25 * s;

  const q = ship.transform.rotation;
  const [wx, wy, wz] = rotateVectorByQuaternion(localX, localY, localZ, q.x, q.y, q.z, q.w);

  // Vent direction: engine vents backward/outward, weapons vents upward/outward
  const dirLocalX = pool.rng.range(-0.35, 0.35);
  const dirLocalY = kind === 'engine' ? pool.rng.range(-0.2, 0.35) : pool.rng.range(0.55, 1.0);
  const dirLocalZ = kind === 'engine' ? -1.0 : pool.rng.range(-0.25, 0.35);
  const dirLen = Math.hypot(dirLocalX, dirLocalY, dirLocalZ) || 1;
  const [vxDir, vyDir, vzDir] = rotateVectorByQuaternion(
    dirLocalX / dirLen,
    dirLocalY / dirLen,
    dirLocalZ / dirLen,
    q.x,
    q.y,
    q.z,
    q.w,
  );

  const p = pool.particles[slot];
  if (!p) return false;
  p.active = true;
  p.kind = kind;
  p.px = ship.transform.position.x + wx;
  p.py = ship.transform.position.y + wy;
  p.pz = ship.transform.position.z + wz;
  p.vx = vxDir * config.speed;
  p.vy = vyDir * config.speed;
  p.vz = vzDir * config.speed;
  p.age = 0;
  p.lifetime = DEFAULT_VENT_LIFETIME * pool.rng.range(0.75, 1.2);
  p.baseScale = config.scale * Math.max(0.7, Math.min(s * 0.4, 2.2));
  p.intensity = config.intensity;

  pool.activeCount += 1;
  return true;
}

/**
 * Advances active venting particles and emits new plasma/smoke particles from
 * living ships with damaged or offline engine/weapons subsystems.
 */
export function stepSubsystemVentPool(
  pool: SubsystemVentPool,
  time: number,
  delta: number,
  ships: readonly VentShipInput[],
): number {
  if (time < pool.lastTime) {
    resetSubsystemVentPool(pool);
  }
  pool.lastTime = time;

  const safeDelta = Math.max(0, delta);
  const drag = Math.max(0, 1 - 0.5 * safeDelta);

  for (const p of pool.particles) {
    if (!p.active) continue;

    p.age += safeDelta;
    if (p.age >= p.lifetime) {
      p.active = false;
      pool.activeCount = Math.max(0, pool.activeCount - 1);
      continue;
    }

    p.px += p.vx * safeDelta;
    p.py += p.vy * safeDelta;
    p.pz += p.vz * safeDelta;
    p.vx *= drag;
    p.vy *= drag;
    p.vz *= drag;
  }

  for (const ship of ships) {
    if (ship.ship.hp <= 0) {
      pool.accumulators.delete(ship.id);
      continue;
    }

    const engineStatus = ship.ship.subsystems.engine.status;
    const weaponsStatus = ship.ship.subsystems.weapons.status;
    if (engineStatus === 'online' && weaponsStatus === 'online') {
      const existing = pool.accumulators.get(ship.id);
      if (existing) {
        existing.engine = 0;
        existing.weapons = 0;
      }
      continue;
    }

    let acc = pool.accumulators.get(ship.id);
    if (!acc) {
      acc = { engine: 0, weapons: 0 };
      pool.accumulators.set(ship.id, acc);
    }

    if (engineStatus !== 'online') {
      const cfg = getSubsystemVentParams('engine', engineStatus);
      acc.engine += cfg.rate * safeDelta;
      while (acc.engine >= 1) {
        acc.engine -= 1;
        if (!spawnVentParticle(pool, ship, 'engine', cfg)) {
          acc.engine = 0;
          break;
        }
      }
    } else {
      acc.engine = 0;
    }

    if (weaponsStatus !== 'online') {
      const cfg = getSubsystemVentParams('weapons', weaponsStatus);
      acc.weapons += cfg.rate * safeDelta;
      while (acc.weapons >= 1) {
        acc.weapons -= 1;
        if (!spawnVentParticle(pool, ship, 'weapons', cfg)) {
          acc.weapons = 0;
          break;
        }
      }
    } else {
      acc.weapons = 0;
    }
  }

  return pool.activeCount;
}
