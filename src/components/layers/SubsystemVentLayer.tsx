import { useFrame } from '@react-three/fiber';
import React, { useEffect, useMemo, useRef } from 'react';
import type { InstancedMesh } from 'three';
import {
  AdditiveBlending,
  Color,
  DynamicDrawUsage,
  InstancedBufferAttribute,
  Matrix4,
  MeshBasicMaterial,
  Quaternion,
  SphereGeometry,
  Vector3,
} from 'three';
import { useGameState } from '../../app/context.js';
import { useArchetypeEntities } from '../../hooks/useArchetypeEntities.js';
import { useBloomRegistration } from '../../renderer/bloom/index.js';
import {
  computeVentParticleVisuals,
  createSubsystemVentPool,
  DEFAULT_VENT_CAPACITY,
  resetSubsystemVentPool,
  stepSubsystemVentPool,
} from '../../renderer/subsystemVentMath.js';
import type { Archetype, GameEntity, ShipEntity } from '../../types/index.js';

export interface SubsystemVentLayerProps {
  archetype?: Archetype<GameEntity, ['ship']>;
  capacity?: number;
}

const TEMP_MATRIX = new Matrix4();
const TEMP_POS = new Vector3();
const TEMP_QUAT = new Quaternion();
const TEMP_SCALE = new Vector3();
const TEMP_COLOR = new Color();

const ENGINE_PLASMA_COLOR = new Color('#ff8a3d');
const WEAPONS_PLASMA_COLOR = new Color('#6fd6ff');
const VENT_SMOKE_COLOR = new Color('#475569');

/**
 * Pooled instanced VFX layer that emits localized plasma/smoke venting particles
 * from living ships whose engine or weapons subsystems are damaged or offline.
 */
export function SubsystemVentLayer({
  archetype,
  capacity = DEFAULT_VENT_CAPACITY,
}: SubsystemVentLayerProps): React.ReactElement {
  const state = useGameState();
  const ships = useArchetypeEntities<ShipEntity>(archetype ?? state.queries.ships);
  const meshRef = useRef<InstancedMesh>(null);
  const pool = useMemo(() => createSubsystemVentPool(capacity), [capacity]);

  const geometry = useMemo(() => new SphereGeometry(0.5, 8, 6), []);
  const material = useMemo(() => {
    const mat = new MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.78,
      blending: AdditiveBlending,
      depthWrite: false,
    });
    mat.toneMapped = false;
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
      resetSubsystemVentPool(pool);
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

    stepSubsystemVentPool(pool, state.time, Math.min(delta, 0.1), ships);

    let writeIndex = 0;
    for (const p of pool.particles) {
      if (!p.active) continue;

      const visuals = computeVentParticleVisuals(p.age, p.lifetime, p.baseScale, p.intensity);
      if (visuals.scale <= 0.001 || visuals.alpha <= 0.001) continue;

      TEMP_POS.set(p.px, p.py, p.pz);
      TEMP_SCALE.setScalar(visuals.scale);
      TEMP_MATRIX.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
      mesh.setMatrixAt(writeIndex, TEMP_MATRIX);

      const hotColor = p.kind === 'engine' ? ENGINE_PLASMA_COLOR : WEAPONS_PLASMA_COLOR;
      TEMP_COLOR.copy(VENT_SMOKE_COLOR)
        .lerp(hotColor, visuals.colorMix)
        .multiplyScalar(visuals.alpha * 1.4);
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
