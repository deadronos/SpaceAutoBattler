// @vitest-environment happy-dom
import { describe, it, expect, vi, beforeEach } from 'vite-plus/test';
import React from 'react';
import { render, cleanup } from '@testing-library/react';
import { BufferGeometry, Color } from 'three';
import { TEAM_COLORS } from '../../src/config/effects.js';
import {
  computeContrailDistanceScale,
  getTeamRgb,
  populateEngagementLines,
  populateRangeRing,
  populateRangeRingsForSelection,
  populateTacticalOverlayBuffers,
  TACTICAL_RING_SEGMENTS,
  type TacticalShipSnapshot,
} from '../../src/renderer/tacticalOverlayMath.js';

let capturedUseFrameCallback: (() => void) | null = null;
let mockGameState: {
  queries: { ships: { entities: TacticalShipSnapshot[] } };
  shipById: Map<number, TacticalShipSnapshot>;
} | null = null;

vi.mock('@react-three/fiber', () => ({
  useFrame: (cb: () => void) => {
    capturedUseFrameCallback = cb;
  },
}));

vi.mock('../../src/app/context.js', () => ({
  useOptionalGameState: () => mockGameState,
}));

import { TacticalOverlayLayer } from '../../src/components/layers/TacticalOverlayLayer.js';

function makeShip(
  id: number,
  team: 'blue' | 'red',
  hull: TacticalShipSnapshot['ship']['hull'],
  position: { x: number; y: number; z: number },
  opts?: { hp?: number; range?: number; targetId?: number },
): TacticalShipSnapshot {
  return {
    id,
    transform: { position },
    ship: {
      team,
      hull,
      hp: opts?.hp ?? 100,
      range: opts?.range ?? 400,
    },
    ai: opts?.targetId !== undefined ? { targetId: opts.targetId } : undefined,
  };
}

function makeShipMap(ships: readonly TacticalShipSnapshot[]): Map<number, TacticalShipSnapshot> {
  const map = new Map<number, TacticalShipSnapshot>();
  for (const s of ships) {
    map.set(s.id, s);
  }
  return map;
}

describe('tacticalOverlayMath', () => {
  it('assigns distinct team RGB colors matching TEAM_COLORS', () => {
    const blue = getTeamRgb('blue');
    const red = getTeamRgb('red');
    const expectedBlue = new Color(TEAM_COLORS.blue);
    const expectedRed = new Color(TEAM_COLORS.red);

    expect(blue[0]).toBeCloseTo(expectedBlue.r, 5);
    expect(blue[1]).toBeCloseTo(expectedBlue.g, 5);
    expect(blue[2]).toBeCloseTo(expectedBlue.b, 5);

    expect(red[0]).toBeCloseTo(expectedRed.r, 5);
    expect(red[1]).toBeCloseTo(expectedRed.g, 5);
    expect(red[2]).toBeCloseTo(expectedRed.b, 5);

    expect(blue).not.toEqual(red);
  });

  it('generates engagement lines from explicit targetId and nearest-enemy fallback', () => {
    const blue1 = makeShip(1, 'blue', 'fighter', { x: 0, y: 0, z: 0 }, { targetId: 3 });
    const blue2 = makeShip(2, 'blue', 'corvette', { x: 100, y: 10, z: 0 }); // no targetId -> nearest red
    const red1 = makeShip(3, 'red', 'frigate', { x: 200, y: 0, z: 50 }, { targetId: 1 });
    const redDead = makeShip(4, 'red', 'fighter', { x: 105, y: 10, z: 0 }, { hp: 0 });

    const ships = [blue1, blue2, red1, redDead];
    const shipById = makeShipMap(ships);
    const positions = new Float32Array(64 * 3);
    const colors = new Float32Array(64 * 3);

    const vertexCount = populateEngagementLines(ships, shipById, positions, colors);
    // 3 living ships each draw 1 segment = 6 vertices
    expect(vertexCount).toBe(6);

    // Segment 0: blue1 (0,0,0) -> red1 (200,0,50)
    expect(positions[0]).toBe(0);
    expect(positions[1]).toBe(0);
    expect(positions[2]).toBe(0);
    expect(positions[3]).toBe(200);
    expect(positions[4]).toBe(0);
    expect(positions[5]).toBe(50);

    const blueRgb = getTeamRgb('blue');
    expect(colors[0]).toBeCloseTo(blueRgb[0], 5);
    expect(colors[1]).toBeCloseTo(blueRgb[1], 5);
    expect(colors[2]).toBeCloseTo(blueRgb[2], 5);

    // Segment 1: blue2 skips dead redDead and targets living red1
    expect(positions[6]).toBe(100);
    expect(positions[7]).toBe(10);
    expect(positions[8]).toBe(0);
    expect(positions[9]).toBe(200);
    expect(positions[10]).toBe(0);
    expect(positions[11]).toBe(50);

    // Segment 2: red1 -> blue1 with red team color
    const redRgb = getTeamRgb('red');
    expect(colors[12]).toBeCloseTo(redRgb[0], 5);
    expect(colors[13]).toBeCloseTo(redRgb[1], 5);
    expect(colors[14]).toBeCloseTo(redRgb[2], 5);
  });

  it('respects buffer capacity and nearest-fallback toggle', () => {
    const blue1 = makeShip(1, 'blue', 'fighter', { x: 0, y: 0, z: 0 });
    const red1 = makeShip(2, 'red', 'fighter', { x: 50, y: 0, z: 0 });
    const ships = [blue1, red1];
    const shipById = makeShipMap(ships);

    const positions = new Float32Array(12); // max 4 vertices = 2 segments
    const colors = new Float32Array(12);

    // With fallback disabled and no targetId, 0 vertices written
    expect(populateEngagementLines(ships, shipById, positions, colors, 0, false)).toBe(0);

    // With tiny buffer (only 2 vertices = 1 segment capacity), stops cleanly without overflow
    const tinyPos = new Float32Array(6);
    const tinyCol = new Float32Array(6);
    expect(populateEngagementLines(ships, shipById, tinyPos, tinyCol, 0, true)).toBe(2);
  });

  it('populates closed XZ-plane range ring geometry with expected radius', () => {
    const segments = 16;
    const radius = 250;
    const center = { x: 10, y: 25, z: -30 };
    const positions = new Float32Array(segments * 2 * 3);
    const colors = new Float32Array(segments * 2 * 3);
    const blueRgb = getTeamRgb('blue');

    const nextOffset = populateRangeRing(center, radius, blueRgb, positions, colors, 0, segments);
    expect(nextOffset).toBe(segments * 2);

    for (let i = 0; i < nextOffset; i++) {
      const vx = positions[i * 3] ?? 0;
      const vy = positions[i * 3 + 1] ?? 0;
      const vz = positions[i * 3 + 2] ?? 0;
      const dist = Math.hypot(vx - center.x, vz - center.z);
      expect(vy).toBeCloseTo(center.y, 5);
      expect(dist).toBeCloseTo(radius, 3);
    }

    // First vertex and final vertex close the loop
    expect(positions[0] ?? 0).toBeCloseTo(positions[(nextOffset - 1) * 3] ?? 0, 3);
    expect(positions[2] ?? 0).toBeCloseTo(positions[(nextOffset - 1) * 3 + 2] ?? 0, 3);
  });

  it('draws range ring for selected ship, or capital ships when none selected', () => {
    const fighter = makeShip(1, 'blue', 'fighter', { x: 0, y: 0, z: 0 }, { range: 150 });
    const destroyer = makeShip(2, 'blue', 'destroyer', { x: 300, y: 0, z: 0 }, { range: 600 });
    const carrier = makeShip(3, 'red', 'carrier', { x: -300, y: 0, z: 0 }, { range: 800 });
    const ships = [fighter, destroyer, carrier];
    const shipById = makeShipMap(ships);

    const positions = new Float32Array(512 * 3);
    const colors = new Float32Array(512 * 3);

    // Selected fighter -> only 1 ring
    const selectedVerts = populateRangeRingsForSelection(
      ships,
      shipById,
      1,
      positions,
      colors,
      0,
      TACTICAL_RING_SEGMENTS,
    );
    expect(selectedVerts).toBe(TACTICAL_RING_SEGMENTS * 2);

    // None selected -> only capital ships (destroyer + carrier = 2 rings)
    const capitalVerts = populateRangeRingsForSelection(
      ships,
      shipById,
      null,
      positions,
      colors,
      0,
      TACTICAL_RING_SEGMENTS,
    );
    expect(capitalVerts).toBe(TACTICAL_RING_SEGMENTS * 2 * 2);
  });

  it('handles empty ship list cleanly', () => {
    const positions = new Float32Array(128 * 3);
    const colors = new Float32Array(128 * 3);
    const stats = populateTacticalOverlayBuffers({
      ships: [],
      shipById: new Map(),
      selectedShipId: null,
      positions,
      colors,
    });

    expect(stats).toEqual({
      vertexCount: 0,
      engagementSegments: 0,
      ringSegments: 0,
    });
  });

  it('clamps and interpolates contrail distance scale monotonically', () => {
    expect(computeContrailDistanceScale(-50)).toBe(1.0);
    expect(computeContrailDistanceScale(Number.NaN)).toBe(1.0);
    expect(computeContrailDistanceScale(200)).toBe(1.0);
    expect(computeContrailDistanceScale(4000)).toBe(3.5);
    expect(computeContrailDistanceScale(10000)).toBe(3.5);

    const mid = computeContrailDistanceScale(2100);
    expect(mid).toBeCloseTo(2.25, 5);
    expect(computeContrailDistanceScale(1000)).toBeLessThan(computeContrailDistanceScale(3000));
  });
});

describe('TacticalOverlayLayer', () => {
  beforeEach(() => {
    capturedUseFrameCallback = null;
    mockGameState = null;
    cleanup();
    vi.restoreAllMocks();
  });

  it('skips useFrame updates when disabled and disposes geometry on unmount', () => {
    const drawRangeSpy = vi.spyOn(BufferGeometry.prototype, 'setDrawRange');
    const disposeSpy = vi.spyOn(BufferGeometry.prototype, 'dispose');

    const { unmount } = render(
      React.createElement(TacticalOverlayLayer, {
        enabled: false,
        selectedShipId: null,
      }),
    );

    expect(drawRangeSpy).toHaveBeenCalledWith(0, 0);
    const callsBeforeFrame = drawRangeSpy.mock.calls.length;

    // Invoking useFrame callback while disabled should not update drawRange
    expect(capturedUseFrameCallback).toBeTypeOf('function');
    capturedUseFrameCallback?.();
    expect(drawRangeSpy.mock.calls.length).toBe(callsBeforeFrame);

    unmount();
    expect(disposeSpy).toHaveBeenCalledTimes(1);
  });

  it('updates geometry drawRange in useFrame when enabled and resets when disabled', () => {
    const drawRangeSpy = vi.spyOn(BufferGeometry.prototype, 'setDrawRange');
    const blue = makeShip(
      1,
      'blue',
      'destroyer',
      { x: 0, y: 0, z: 0 },
      { targetId: 2, range: 500 },
    );
    const red = makeShip(2, 'red', 'fighter', { x: 250, y: 0, z: 0 }, { targetId: 1, range: 150 });
    const ships = [blue, red];
    mockGameState = {
      queries: { ships: { entities: ships } },
      shipById: makeShipMap(ships),
    };

    const { rerender, unmount } = render(
      React.createElement(TacticalOverlayLayer, {
        enabled: true,
        selectedShipId: 1,
      }),
    );

    expect(capturedUseFrameCallback).toBeTypeOf('function');
    capturedUseFrameCallback?.();
    // 2 engagement lines (4 vertices) + 1 range ring (TACTICAL_RING_SEGMENTS * 2 vertices)
    expect(drawRangeSpy).toHaveBeenLastCalledWith(0, 4 + TACTICAL_RING_SEGMENTS * 2);

    // Toggling off resets drawRange to 0
    rerender(
      React.createElement(TacticalOverlayLayer, {
        enabled: false,
        selectedShipId: null,
      }),
    );
    expect(drawRangeSpy).toHaveBeenLastCalledWith(0, 0);

    unmount();
  });
});
