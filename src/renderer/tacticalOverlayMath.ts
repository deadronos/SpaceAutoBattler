import { Color } from 'three';
import { TEAM_COLORS } from '../config/effects.js';
import type { ShipHull, Team } from '../types/index.js';
import { clamp } from '../utils/math.js';

/** Default number of line segments per weapon range ring. */
export const TACTICAL_RING_SEGMENTS = 48;

/** Default maximum number of line segments supported by pre-allocated tactical buffers. */
export const TACTICAL_MAX_SEGMENTS = 4096;

/** Default maximum number of vertices (2 vertices per line segment). */
export const TACTICAL_MAX_VERTICES = TACTICAL_MAX_SEGMENTS * 2;

const TWO_PI = Math.PI * 2;

function hexToRgbTuple(hex: string): readonly [number, number, number] {
  const c = new Color(hex);
  return [c.r, c.g, c.b] as const;
}

const TEAM_RGB: Record<Team, readonly [number, number, number]> = {
  blue: hexToRgbTuple(TEAM_COLORS.blue),
  red: hexToRgbTuple(TEAM_COLORS.red),
};

const CAPITAL_HULLS: ReadonlySet<ShipHull> = new Set<ShipHull>(['destroyer', 'carrier']);

/**
 * Minimal ship snapshot required by tactical overlay math helpers.
 * Structurally compatible with {@link ShipEntity} and lightweight test mocks.
 */
export interface TacticalShipSnapshot {
  id: number;
  transform: {
    position: { x: number; y: number; z: number };
  };
  ship: {
    team: Team;
    hull: ShipHull;
    hp: number;
    range: number;
  };
  ai?: {
    targetId?: number;
  };
}

/**
 * Result summary returned by {@link populateTacticalOverlayBuffers}.
 */
export interface TacticalOverlayStats {
  /** Total number of vertices written (2 per line segment). */
  vertexCount: number;
  /** Number of engagement line segments written. */
  engagementSegments: number;
  /** Number of range ring line segments written. */
  ringSegments: number;
}

/**
 * Input parameters for {@link populateTacticalOverlayBuffers}.
 */
export interface PopulateTacticalOverlayOptions {
  ships: readonly TacticalShipSnapshot[];
  shipById: ReadonlyMap<number, TacticalShipSnapshot>;
  selectedShipId: number | null;
  positions: Float32Array;
  colors: Float32Array;
  ringSegments?: number;
  includeNearestFallback?: boolean;
}

/**
 * Returns the normalized `[r, g, b]` tuple for a ship team.
 */
export function getTeamRgb(team: Team): readonly [number, number, number] {
  return TEAM_RGB[team];
}

function writeSegment(
  positions: Float32Array,
  colors: Float32Array,
  vertexOffset: number,
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  r: number,
  g: number,
  b: number,
): number {
  const base = vertexOffset * 3;
  positions[base] = x0;
  positions[base + 1] = y0;
  positions[base + 2] = z0;
  positions[base + 3] = x1;
  positions[base + 4] = y1;
  positions[base + 5] = z1;

  colors[base] = r;
  colors[base + 1] = g;
  colors[base + 2] = b;
  colors[base + 3] = r;
  colors[base + 4] = g;
  colors[base + 5] = b;

  return vertexOffset + 2;
}

function findNearestEnemy(
  ship: TacticalShipSnapshot,
  ships: readonly TacticalShipSnapshot[],
): TacticalShipSnapshot | null {
  const pos = ship.transform.position;
  let best: TacticalShipSnapshot | null = null;
  let bestDistSq = Infinity;

  for (let i = 0; i < ships.length; i++) {
    const candidate = ships[i];
    if (
      !candidate ||
      candidate.id === ship.id ||
      candidate.ship.hp <= 0 ||
      candidate.ship.team === ship.ship.team
    ) {
      continue;
    }
    const dx = candidate.transform.position.x - pos.x;
    const dy = candidate.transform.position.y - pos.y;
    const dz = candidate.transform.position.z - pos.z;
    const distSq = dx * dx + dy * dy + dz * dz;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      best = candidate;
    }
  }

  return best;
}

function resolveTarget(
  ship: TacticalShipSnapshot,
  ships: readonly TacticalShipSnapshot[],
  shipById: ReadonlyMap<number, TacticalShipSnapshot>,
  includeNearestFallback: boolean,
): TacticalShipSnapshot | null {
  const targetId = ship.ai?.targetId;
  if (targetId != null && targetId !== ship.id) {
    const explicit = shipById.get(targetId);
    if (explicit && explicit.ship.hp > 0) {
      return explicit;
    }
  }
  return includeNearestFallback ? findNearestEnemy(ship, ships) : null;
}

/**
 * Populates pre-allocated `Float32Array` position and color buffers with
 * team-colored engagement lines between living ships and their active targets.
 *
 * @returns Updated vertex offset after writing engagement segments.
 */
export function populateEngagementLines(
  ships: readonly TacticalShipSnapshot[],
  shipById: ReadonlyMap<number, TacticalShipSnapshot>,
  positions: Float32Array,
  colors: Float32Array,
  vertexOffset = 0,
  includeNearestFallback = true,
): number {
  const maxVertices = Math.min(Math.floor(positions.length / 3), Math.floor(colors.length / 3));
  let cursor = vertexOffset;

  for (let i = 0; i < ships.length; i++) {
    if (cursor + 2 > maxVertices) break;

    const ship = ships[i];
    if (!ship || ship.ship.hp <= 0) continue;

    const target = resolveTarget(ship, ships, shipById, includeNearestFallback);
    if (!target) continue;

    const [r, g, b] = getTeamRgb(ship.ship.team);
    const p0 = ship.transform.position;
    const p1 = target.transform.position;
    cursor = writeSegment(positions, colors, cursor, p0.x, p0.y, p0.z, p1.x, p1.y, p1.z, r, g, b);
  }

  return cursor;
}

/**
 * Populates pre-allocated `Float32Array` buffers with a horizontal XZ-plane
 * weapon range ring centered on `center`.
 *
 * @returns Updated vertex offset after writing ring segments.
 */
export function populateRangeRing(
  center: { x: number; y: number; z: number },
  radius: number,
  color: readonly [number, number, number],
  positions: Float32Array,
  colors: Float32Array,
  vertexOffset = 0,
  segments = TACTICAL_RING_SEGMENTS,
): number {
  if (!Number.isFinite(radius) || radius <= 0 || segments < 3) {
    return vertexOffset;
  }

  const maxVertices = Math.min(Math.floor(positions.length / 3), Math.floor(colors.length / 3));
  const [r, g, b] = color;
  const cx = center.x;
  const cy = center.y;
  const cz = center.z;
  let cursor = vertexOffset;

  let prevX = cx + radius;
  let prevZ = cz;

  for (let i = 1; i <= segments; i++) {
    if (cursor + 2 > maxVertices) break;
    const angle = (i / segments) * TWO_PI;
    const nextX = cx + Math.cos(angle) * radius;
    const nextZ = cz + Math.sin(angle) * radius;

    cursor = writeSegment(positions, colors, cursor, prevX, cy, prevZ, nextX, cy, nextZ, r, g, b);
    prevX = nextX;
    prevZ = nextZ;
  }

  return cursor;
}

/**
 * Populates weapon range rings for the selected ship, or for all living
 * capital ships (`destroyer`, `carrier`) when no ship is selected.
 *
 * @returns Updated vertex offset after writing range ring segments.
 */
export function populateRangeRingsForSelection(
  ships: readonly TacticalShipSnapshot[],
  shipById: ReadonlyMap<number, TacticalShipSnapshot>,
  selectedShipId: number | null,
  positions: Float32Array,
  colors: Float32Array,
  vertexOffset = 0,
  ringSegments = TACTICAL_RING_SEGMENTS,
): number {
  let cursor = vertexOffset;

  if (selectedShipId != null) {
    const selected = shipById.get(selectedShipId);
    if (selected && selected.ship.hp > 0 && selected.ship.range > 0) {
      cursor = populateRangeRing(
        selected.transform.position,
        selected.ship.range,
        getTeamRgb(selected.ship.team),
        positions,
        colors,
        cursor,
        ringSegments,
      );
    }
    return cursor;
  }

  for (let i = 0; i < ships.length; i++) {
    const ship = ships[i];
    if (!ship || ship.ship.hp <= 0 || ship.ship.range <= 0 || !CAPITAL_HULLS.has(ship.ship.hull)) {
      continue;
    }
    cursor = populateRangeRing(
      ship.transform.position,
      ship.ship.range,
      getTeamRgb(ship.ship.team),
      positions,
      colors,
      cursor,
      ringSegments,
    );
  }

  return cursor;
}

/**
 * Populates both engagement lines and weapon range rings into pre-allocated
 * `Float32Array` buffers without any per-frame heap allocations.
 */
export function populateTacticalOverlayBuffers({
  ships,
  shipById,
  selectedShipId,
  positions,
  colors,
  ringSegments = TACTICAL_RING_SEGMENTS,
  includeNearestFallback = true,
}: PopulateTacticalOverlayOptions): TacticalOverlayStats {
  const afterLines = populateEngagementLines(
    ships,
    shipById,
    positions,
    colors,
    0,
    includeNearestFallback,
  );
  const afterRings = populateRangeRingsForSelection(
    ships,
    shipById,
    selectedShipId,
    positions,
    colors,
    afterLines,
    ringSegments,
  );

  return {
    vertexCount: afterRings,
    engagementSegments: Math.floor(afterLines / 2),
    ringSegments: Math.floor((afterRings - afterLines) / 2),
  };
}

/**
 * Computes a distance-based scale multiplier for engine contrails/trails so
 * trails remain readable at wide tactical camera distances.
 *
 * Clamped to `[minScale, maxScale]`.
 */
export function computeContrailDistanceScale(
  cameraDistance: number,
  minDistance = 200,
  maxDistance = 4000,
  minScale = 1.0,
  maxScale = 3.5,
): number {
  if (!Number.isFinite(cameraDistance) || cameraDistance <= minDistance) {
    return minScale;
  }
  if (maxDistance <= minDistance) {
    return maxScale;
  }
  const t = clamp((cameraDistance - minDistance) / (maxDistance - minDistance), 0, 1);
  return minScale + (maxScale - minScale) * t;
}
