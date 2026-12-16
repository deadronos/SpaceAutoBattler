import { useFrame } from '@react-three/fiber';
import React, { useEffect, useMemo, useRef } from 'react';
import type { InstancedMesh } from 'three';
import {
  BoxGeometry,
  Color,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  Matrix4,
  MeshStandardMaterial,
  Quaternion,
  Vector3,
} from 'three';
import { useGameState } from '../../app/context.js';
import { useBloomRegistration } from '../../renderer/bloom/index.js';
import {
  computeDebrisScaleFade,
  createCapitalDebrisPool,
  DEFAULT_CAPITAL_DEBRIS_CAPACITY,
  resetCapitalDebrisPool,
  stepCapitalDebrisPool,
} from './capitalDebrisPool.js';

export interface CapitalDebrisLayerProps {
  capacity?: number;
}

const TEMP_MATRIX = new Matrix4();
const TEMP_POS = new Vector3();
const TEMP_QUAT = new Quaternion();
const TEMP_AXIS = new Vector3();
const TEMP_SCALE = new Vector3();
const TEMP_COLOR = new Color();
const CHARRED_HULL_COLOR = new Color('#242830');

/**
 * Pooled, capped instanced layer that spawns tumbling capital ship debris hulks
 * with fading ember emissive intensity on destroyer/carrier explosions.
 */
export function CapitalDebrisLayer({
  capacity = DEFAULT_CAPITAL_DEBRIS_CAPACITY,
}: CapitalDebrisLayerProps): React.ReactElement {
  const state = useGameState();
  const meshRef = useRef<InstancedMesh>(null);
  const pool = useMemo(() => createCapitalDebrisPool(capacity), [capacity]);

  const geometry = useMemo(() => new BoxGeometry(1, 1, 1), []);
  const material = useMemo(() => {
    const mat = new MeshStandardMaterial({
      color: '#ffffff',
      emissive: '#ff5a1f',
      emissiveIntensity: 0.9,
      roughness: 0.78,
      metalness: 0.45,
    });
    mat.toneMapped = true;
    return mat;
  }, []);

  useBloomRegistration(meshRef, { group: 'explosions' });

  useEffect(() => {
    const mesh = meshRef.current;
    if (mesh) {
      mesh.count = 0;
      mesh.visible = false;
      mesh.instanceMatrix.setUsage(DynamicDrawUsage);
      mesh.instanceMatrix.needsUpdate = true;
      if (!mesh.instanceColor) {
        mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(pool.capacity * 3), 3);
        mesh.instanceColor.needsUpdate = true;
      }
    }
    return () => {
      resetCapitalDebrisPool(pool);
    };
  }, [pool]);

  useEffect(
    () => () => {
      geometry.dispose();
    },
    [geometry],
  );

  useEffect(
    () => () => {
      material.dispose();
    },
    [material],
  );

  useFrame((_, delta) => {
    const mesh = meshRef.current;
    if (!mesh) return;

    stepCapitalDebrisPool(pool, state.time, Math.min(delta, 0.1), state.explosions);

    let writeIndex = 0;
    for (const frag of pool.fragments) {
      if (!frag.active) continue;

      const scaleFade = computeDebrisScaleFade(frag.age, frag.lifetime);
      if (scaleFade <= 0) continue;

      TEMP_POS.set(frag.px, frag.py, frag.pz);
      TEMP_AXIS.set(frag.ax, frag.ay, frag.az);
      TEMP_QUAT.setFromAxisAngle(TEMP_AXIS, frag.angle);
      TEMP_SCALE.set(frag.sx * scaleFade, frag.sy * scaleFade, frag.sz * scaleFade);
      TEMP_MATRIX.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
      mesh.setMatrixAt(writeIndex, TEMP_MATRIX);

      const glow = frag.emberIntensity;
      TEMP_COLOR.setRGB(
        CHARRED_HULL_COLOR.r + (frag.baseR * 1.8 - CHARRED_HULL_COLOR.r) * glow,
        CHARRED_HULL_COLOR.g + (frag.baseG * 1.4 - CHARRED_HULL_COLOR.g) * glow,
        CHARRED_HULL_COLOR.b + (frag.baseB * 1.2 - CHARRED_HULL_COLOR.b) * glow,
      );
      mesh.setColorAt(writeIndex, TEMP_COLOR);

      writeIndex += 1;
    }

    mesh.count = writeIndex;
    mesh.visible = writeIndex > 0;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor && writeIndex > 0) {
      mesh.instanceColor.needsUpdate = true;
    }
  });

  return (
    <instancedMesh ref={meshRef} args={[geometry, material, pool.capacity]} frustumCulled={false} />
  );
}
