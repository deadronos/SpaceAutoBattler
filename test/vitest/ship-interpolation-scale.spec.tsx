import { describe, it, expect, afterEach, vi } from 'vite-plus/test';
import React from 'react';
import { render, cleanup } from '@testing-library/react';
import { Group, Quaternion, Vector3 } from 'three';
import type { ShipEntity } from '../../src/types/index.js';
import { useShipInterpolation } from '../../src/hooks/useShipInterpolation.js';
import { SHIP_STATS } from '../../src/data/ships/index.js';

const frameCallbacks: Array<(state: unknown, dt: number) => void> = [];

vi.mock('@react-three/fiber', () => ({
  useFrame: (callback: (state: unknown, dt: number) => void) => {
    frameCallbacks.push(callback);
  },
}));

vi.mock('../../src/app/context.js', () => ({
  useOptionalGameState: () => null,
}));

afterEach(() => {
  cleanup();
  frameCallbacks.length = 0;
  vi.clearAllMocks();
});

function createEntityWithScale(scale: number): ShipEntity {
  return {
    id: 1,
    transform: {
      position: new Vector3(1, 2, 3),
      rotation: new Quaternion(),
      scale,
    },
    ship: {
      hull: 'carrier',
      team: 'blue',
      motion: {
        ...SHIP_STATS.carrier.motion,
      },
      angularVelocity: new Vector3(),
      velocity: new Vector3(),
      lateralAcceleration: 0,
    },
  } as unknown as ShipEntity;
}

describe('useShipInterpolation scale parity', () => {
  it.each([
    ['fighter', SHIP_STATS.fighter.scale],
    ['corvette', SHIP_STATS.corvette.scale],
    ['frigate', SHIP_STATS.frigate.scale],
    ['destroyer', SHIP_STATS.destroyer.scale],
    ['carrier', SHIP_STATS.carrier.scale],
  ])(
    'applies scale once on rootGroup and keeps visualGroup at unit scale for %s',
    (_hull, scale) => {
      const entity = createEntityWithScale(scale);
      const rootGroup = new Group();
      const visualGroup = new Group();
      // Simulate a previously scaled visualGroup to verify it resets to unit scale
      visualGroup.scale.setScalar(2.5);
      rootGroup.add(visualGroup);

      const rootRef = { current: rootGroup };
      const visualRef = { current: visualGroup };

      function Harness(): React.ReactElement | null {
        useShipInterpolation(entity, rootRef, visualRef);
        return null;
      }

      render(<Harness />);
      expect(frameCallbacks.length).toBeGreaterThan(0);

      frameCallbacks[0]!({}, 1 / 60);

      expect(rootGroup.scale.x).toBeCloseTo(scale);
      expect(rootGroup.scale.y).toBeCloseTo(scale);
      expect(rootGroup.scale.z).toBeCloseTo(scale);

      expect(visualGroup.scale.x).toBeCloseTo(1);
      expect(visualGroup.scale.y).toBeCloseTo(1);
      expect(visualGroup.scale.z).toBeCloseTo(1);

      rootGroup.updateMatrixWorld(true);
      const worldScale = new Vector3();
      visualGroup.getWorldScale(worldScale);
      expect(worldScale.x).toBeCloseTo(scale);
      expect(worldScale.y).toBeCloseTo(scale);
      expect(worldScale.z).toBeCloseTo(scale);
    },
  );
});
