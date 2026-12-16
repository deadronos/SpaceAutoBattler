import type { GameState, ShipHull, Subsystem, SubsystemType, Team } from '../../types/index.js';
import { clamp } from '../../utils/math.js';

/**
 * Baseline sensor signature multipliers by ship hull class.
 * Larger hulls emit stronger radar/thermal signatures and are detected further away.
 */
export const HULL_SENSOR_SIGNATURES: Record<ShipHull, number> = {
  fighter: 0.72,
  corvette: 0.88,
  frigate: 1.0,
  destroyer: 1.25,
  carrier: 1.45,
};

/** Minimum sensor effectiveness multiplier when all subsystems are damaged/offline. */
export const MIN_SUBSYSTEM_SENSOR_MULTIPLIER = 0.45;

/** Default datalink relay latency (seconds) before scout contacts propagate to teammates. */
export const DEFAULT_DATALINK_LATENCY_SECONDS = 0.35;

const SUBSYSTEM_KEYS: readonly SubsystemType[] = ['engine', 'weapons', 'shields'];
const TIME_EPSILON = 1e-9;

/**
 * Computes the effective sensor signature for a ship hull, combining the hull
 * baseline signature with any explicit `ship.sensorSignature` override.
 */
export function computeHullSignature(hull: ShipHull, explicitSignature?: number): number {
  const hullBase = HULL_SENSOR_SIGNATURES[hull] ?? 1.0;
  if (
    explicitSignature !== undefined &&
    explicitSignature !== null &&
    Number.isFinite(explicitSignature)
  ) {
    return clamp(hullBase * Math.max(0, explicitSignature), 0.1, 3.0);
  }
  return hullBase;
}

/**
 * Computes the observer sensor range multiplier from subsystem health/status.
 * Degrades smoothly as subsystems take damage or go offline, down to a floor
 * of {@link MIN_SUBSYSTEM_SENSOR_MULTIPLIER} so ships are never completely blind.
 */
export function computeSubsystemSensorMultiplier(
  subsystems?: Partial<Record<SubsystemType, Subsystem>> | null,
): number {
  if (!subsystems) return 1.0;

  let totalHealth = 0;
  let count = 0;

  for (const key of SUBSYSTEM_KEYS) {
    const sub = subsystems[key];
    if (!sub || typeof sub.hp !== 'number' || typeof sub.maxHp !== 'number') continue;

    const hpRatio = sub.maxHp > 0 ? clamp(sub.hp / sub.maxHp, 0, 1) : 1;
    let effectiveHealth = hpRatio;
    if (sub.status === 'offline') {
      effectiveHealth = Math.min(hpRatio, 0.25);
    } else if (sub.status === 'damaged') {
      effectiveHealth = Math.min(hpRatio, 0.65);
    }

    totalHealth += effectiveHealth;
    count += 1;
  }

  if (count === 0) return 1.0;

  const avgHealth = clamp(totalHealth / count, 0, 1);
  return MIN_SUBSYSTEM_SENSOR_MULTIPLIER + (1 - MIN_SUBSYSTEM_SENSOR_MULTIPLIER) * avgHealth;
}

/**
 * Computes deterministic effective detection range combining base sensor range,
 * target hull signature, target stealth, and observer subsystem health.
 */
export function computeEffectiveDetectionRange(
  baseRange: number,
  targetHull: ShipHull,
  targetSignature?: number,
  targetStealth?: number,
  observerSubsystems?: Partial<Record<SubsystemType, Subsystem>> | null,
): number {
  if (!Number.isFinite(baseRange) || baseRange <= 0) return 0;

  const signature = computeHullSignature(targetHull, targetSignature);
  const stealth = clamp(targetStealth ?? 0, 0, 0.85);
  const stealthFactor = Math.max(0.15, 1 - stealth);
  const subsystemMult = computeSubsystemSensorMultiplier(observerSubsystems);

  return Math.max(0, baseRange * subsystemMult * signature * stealthFactor);
}

export interface DatalinkContactInput {
  team: Team;
  targetId: number;
  sourceId: number;
  strength: number;
  occluded: boolean;
  distance: number;
  publishedAtTime: number;
  observedTick?: number;
}

export interface DatalinkContact {
  team: Team;
  targetId: number;
  sourceId: number;
  strength: number;
  occluded: boolean;
  distance: number;
  publishedAtTime: number;
  availableAtTime: number;
  observedTick: number;
}

/**
 * Deterministic per-GameState contact relay buffer with configurable latency.
 * Scout contacts published to the queue become visible to rear-line teammates
 * once the datalink latency has elapsed.
 */
export class DatalinkRelayQueue {
  private readonly byTeam: Record<Team, Map<number, DatalinkContact>> = {
    blue: new Map(),
    red: new Map(),
  };

  publish(
    input: DatalinkContactInput,
    latencySeconds: number = DEFAULT_DATALINK_LATENCY_SECONDS,
  ): DatalinkContact {
    const latency = Math.max(
      0,
      Number.isFinite(latencySeconds) ? latencySeconds : DEFAULT_DATALINK_LATENCY_SECONDS,
    );
    const availableAtTime = input.publishedAtTime + latency;
    const teamMap = this.byTeam[input.team];
    const existing = teamMap.get(input.targetId);

    let contact: DatalinkContact;
    if (existing && existing.availableAtTime > input.publishedAtTime + TIME_EPSILON) {
      // Preserve earliest in-flight arrival while refreshing contact telemetry.
      contact = {
        team: input.team,
        targetId: input.targetId,
        sourceId: input.sourceId,
        strength: Math.max(existing.strength, input.strength),
        occluded: input.occluded,
        distance: input.distance,
        publishedAtTime: input.publishedAtTime,
        availableAtTime: Math.min(existing.availableAtTime, availableAtTime),
        observedTick: input.observedTick ?? existing.observedTick,
      };
    } else {
      contact = {
        team: input.team,
        targetId: input.targetId,
        sourceId: input.sourceId,
        strength: input.strength,
        occluded: input.occluded,
        distance: input.distance,
        publishedAtTime: input.publishedAtTime,
        availableAtTime,
        observedTick: input.observedTick ?? 0,
      };
    }

    teamMap.set(input.targetId, contact);
    return contact;
  }

  getRelayed(team: Team, currentTime: number): DatalinkContact[] {
    const teamMap = this.byTeam[team];
    const ready: DatalinkContact[] = [];
    for (const contact of teamMap.values()) {
      if (contact.availableAtTime <= currentTime + TIME_EPSILON) {
        ready.push(contact);
      }
    }
    ready.sort((a, b) => a.targetId - b.targetId);
    return ready;
  }

  clear(): void {
    this.byTeam.blue.clear();
    this.byTeam.red.clear();
  }
}

const datalinkQueueByState = new WeakMap<GameState, DatalinkRelayQueue>();

/**
 * Returns (or initializes) the {@link DatalinkRelayQueue} for a given {@link GameState}.
 */
export function getDatalinkRelayQueue(state: GameState): DatalinkRelayQueue {
  let queue = datalinkQueueByState.get(state);
  if (!queue) {
    queue = new DatalinkRelayQueue();
    datalinkQueueByState.set(state, queue);
  }
  return queue;
}

/**
 * Publishes a sensor contact into the state's datalink relay buffer.
 */
export function publishDatalinkContact(
  state: GameState,
  contact: DatalinkContactInput,
  latencySeconds: number = DEFAULT_DATALINK_LATENCY_SECONDS,
): DatalinkContact {
  return getDatalinkRelayQueue(state).publish(contact, latencySeconds);
}

/**
 * Returns all relayed contacts for `team` whose datalink latency has expired by `currentTime`,
 * sorted deterministically by `targetId`.
 */
export function getRelayedContacts(
  state: GameState,
  team: Team,
  currentTime: number,
): DatalinkContact[] {
  return getDatalinkRelayQueue(state).getRelayed(team, currentTime);
}

/**
 * Clears all buffered datalink contacts for the given {@link GameState}.
 */
export function clearDatalinkState(state: GameState): void {
  const queue = datalinkQueueByState.get(state);
  if (queue) {
    queue.clear();
  }
}
