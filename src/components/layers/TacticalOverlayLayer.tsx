import { useFrame } from '@react-three/fiber';
import React, { useEffect, useMemo } from 'react';
import { BufferGeometry, DynamicDrawUsage, Float32BufferAttribute, LineBasicMaterial } from 'three';
import { useOptionalGameState } from '../../app/context.js';
import { RENDER_ORDER_TRANSLUCENT_ADDITIVE } from '../../renderer/sceneLayerOrder.js';
import {
  populateTacticalOverlayBuffers,
  TACTICAL_MAX_VERTICES,
} from '../../renderer/tacticalOverlayMath.js';

export interface TacticalOverlayLayerProps {
  /** Whether tactical readability overlays (engagement lines & range rings) are active. */
  enabled: boolean;
  /** Currently selected ship entity id, or null to show capital ship range rings. */
  selectedShipId: number | null;
}

function updateTacticalOverlayFrame(
  resources: {
    positions: Float32Array;
    colors: Float32Array;
    positionAttr: Float32BufferAttribute;
    colorAttr: Float32BufferAttribute;
    geometry: BufferGeometry;
  },
  state: NonNullable<ReturnType<typeof useOptionalGameState>>,
  selectedShipId: number | null,
): void {
  const { vertexCount } = populateTacticalOverlayBuffers({
    ships: state.queries.ships.entities,
    shipById: state.shipById,
    selectedShipId,
    positions: resources.positions,
    colors: resources.colors,
  });

  if (vertexCount > 0) {
    resources.positionAttr.needsUpdate = true;
    resources.colorAttr.needsUpdate = true;
  }
  resources.geometry.setDrawRange(0, vertexCount);
}

/**
 * Lightweight R3F layer rendering pre-allocated `LineSegments` for tactical
 * engagement lines and weapon range rings. Updates in `useFrame` only when
 * `enabled` is true with zero per-frame geometry or buffer allocations.
 */
export function TacticalOverlayLayer({
  enabled,
  selectedShipId,
}: TacticalOverlayLayerProps): React.ReactElement {
  const state = useOptionalGameState();

  const resources = useMemo(() => {
    const positions = new Float32Array(TACTICAL_MAX_VERTICES * 3);
    const colors = new Float32Array(TACTICAL_MAX_VERTICES * 3);

    const positionAttr = new Float32BufferAttribute(positions, 3);
    positionAttr.setUsage(DynamicDrawUsage);

    const colorAttr = new Float32BufferAttribute(colors, 3);
    colorAttr.setUsage(DynamicDrawUsage);

    const geometry = new BufferGeometry();
    geometry.setAttribute('position', positionAttr);
    geometry.setAttribute('color', colorAttr);
    geometry.setDrawRange(0, 0);

    const material = new LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    });

    return { positions, colors, positionAttr, colorAttr, geometry, material };
  }, []);

  useEffect(() => {
    return () => {
      resources.geometry.dispose();
      resources.material.dispose();
    };
  }, [resources]);

  useEffect(() => {
    if (!enabled) {
      resources.geometry.setDrawRange(0, 0);
    }
  }, [enabled, resources]);

  useFrame(() => {
    if (!enabled || !state) {
      return;
    }

    updateTacticalOverlayFrame(resources, state, selectedShipId);
  });

  return (
    <lineSegments
      visible={enabled}
      geometry={resources.geometry}
      material={resources.material}
      frustumCulled={false}
      renderOrder={RENDER_ORDER_TRANSLUCENT_ADDITIVE}
    />
  );
}
