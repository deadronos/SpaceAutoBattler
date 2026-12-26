import { useFrame } from '@react-three/fiber';
import React, { useEffect, useMemo, useRef } from 'react';
import type { ReactElement } from 'react';
import {
  Color,
  ConeGeometry,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  Quaternion,
  Vector3,
} from 'three';
import { useOptionalSimulationBridge } from '../../app/context.js';
import { DEFAULT_TRANSFORM_CAPACITY } from '../../worker/transformsLayout.js';

const WORKER_SHIP_VISUAL_SCALE_MULTIPLIER = 12;
const WORKER_SHIP_MIN_VISUAL_SCALE = 8;

export function getWorkerShipVisualScale(transformScale: number): number {
  const safeScale = Number.isFinite(transformScale) && transformScale > 0 ? transformScale : 0;
  return Math.max(safeScale * WORKER_SHIP_VISUAL_SCALE_MULTIPLIER, WORKER_SHIP_MIN_VISUAL_SCALE);
}

export function createWorkerShipGeometry(): ConeGeometry {
  const geometry = new ConeGeometry(0.6, 1.6, 6);
  const position = geometry.getAttribute('position');
  if (!position) {
    geometry.dispose();
    throw new Error('Worker ship geometry is missing position data.');
  }
  const color = new Float32Array(position.count * 3).fill(1);
  geometry.setAttribute('color', new Float32BufferAttribute(color, 3));
  return geometry;
}

export function WorkerShipsLayer({
  capacity = DEFAULT_TRANSFORM_CAPACITY,
}: {
  capacity?: number;
}): ReactElement {
  const bridge = useOptionalSimulationBridge();
  const meshRef = useRef<InstancedMesh>(null);
  const renderedSnapshot = useRef<{
    mesh: InstancedMesh;
    bridge: typeof bridge;
    tick: number;
  } | null>(null);

  const geometry = useMemo(() => createWorkerShipGeometry(), []);
  const material = useMemo(
    () =>
      new MeshBasicMaterial({
        vertexColors: true,
        toneMapped: false,
      }),
    [],
  );

  const temp = useMemo(
    () => ({
      matrix: new Matrix4(),
      pos: new Vector3(),
      quat: new Quaternion(),
      scale: new Vector3(),
      color: new Color('#6fc3ff'),
    }),
    [],
  );

  useEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;

    // Ensure a stable instanceColor buffer so per-instance colors work.
    if (!mesh.instanceColor) {
      mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(capacity * 3), 3);
    }

    return () => {
      if (mesh.instanceColor) {
        mesh.instanceColor = null;
      }
    };
  }, [capacity]);

  useEffect(() => () => geometry.dispose(), [geometry]);
  useEffect(() => () => material.dispose(), [material]);

  useFrame(() => {
    const mesh = meshRef.current;
    if (!mesh || !bridge) return;

    const tick = bridge.getLatestTick();
    const rendered = renderedSnapshot.current;
    if (
      tick === null ||
      (rendered?.mesh === mesh && rendered.bridge === bridge && rendered.tick === tick)
    ) {
      return;
    }
    renderedSnapshot.current = { mesh, bridge, tick };

    const views = bridge.getLatestViews();
    const slots = bridge.getShipSlots();
    const meta = bridge.getShipMeta();

    if (!views || slots.size === 0) {
      mesh.visible = false;
      mesh.count = 0;
      return;
    }

    let index = 0;

    for (const [id, slot] of slots) {
      if (index >= capacity) break;

      const pBase = slot * 3;
      temp.pos.set(
        views.positions[pBase + 0] ?? 0,
        views.positions[pBase + 1] ?? 0,
        views.positions[pBase + 2] ?? 0,
      );

      const rBase = slot * 4;
      temp.quat.set(
        views.rotations[rBase + 0] ?? 0,
        views.rotations[rBase + 1] ?? 0,
        views.rotations[rBase + 2] ?? 0,
        views.rotations[rBase + 3] ?? 1,
      );

      const baseScale = getWorkerShipVisualScale(views.scales[slot] ?? 1);
      temp.scale.setScalar(baseScale);

      temp.matrix.compose(temp.pos, temp.quat, temp.scale);
      mesh.setMatrixAt(index, temp.matrix);

      const team = meta.get(id)?.team ?? 'blue';
      temp.color.set(team === 'red' ? '#ff5a5a' : '#6fc3ff');
      mesh.setColorAt(index, temp.color);

      index += 1;
    }

    mesh.visible = index > 0;
    mesh.count = index;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) {
      mesh.instanceColor.needsUpdate = true;
    }
  });

  return (
    <instancedMesh
      ref={meshRef}
      args={[geometry, material, capacity]}
      matrixAutoUpdate={false}
      frustumCulled={false}
      visible={false}
      renderOrder={5}
    />
  );
}
