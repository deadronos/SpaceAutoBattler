import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import type { ReactElement } from 'react';
import {
  AdditiveBlending,
  Color,
  CylinderGeometry,
  DoubleSide,
  InstancedMesh,
  MeshBasicMaterial,
  Object3D,
  Quaternion,
  RingGeometry,
  SphereGeometry,
  Vector3,
} from 'three';
import { useOptionalSimulationBridge } from '../../app/context.js';
import { TEAM_COLORS } from '../../config/renderer.js';
import type { WorkerExplosionEvent, WorkerShieldRippleEvent } from '../../worker/protocol.js';

const MAX_WORKER_PROJECTILES = 512;
const MAX_WORKER_EXPLOSIONS = 64;
const MAX_WORKER_SHIELD_RIPPLES = 64;
const EXPLOSION_LIFETIME_SECONDS = 0.85;
const SHIELD_RIPPLE_LIFETIME_SECONDS = 0.45;
const UP_AXIS = new Vector3(0, 1, 0);
const FORWARD_AXIS = new Vector3(0, 0, 1);

interface ActiveWorkerExplosion {
  position: [number, number, number];
  radius: number;
  faction: 'alliance' | 'reavers';
  age: number;
}

interface ActiveWorkerShieldRipple {
  shipId: number;
  slot: number;
  dir: [number, number, number];
  amp: number;
  age: number;
}

interface WorkerCombatVfxResources {
  projectileGeo: CylinderGeometry;
  projectileMat: MeshBasicMaterial;
  explosionGeo: SphereGeometry;
  explosionMat: MeshBasicMaterial;
  rippleGeo: RingGeometry;
  rippleMat: MeshBasicMaterial;
}

function createWorkerCombatVfxResources(): WorkerCombatVfxResources {
  return {
    projectileGeo: new CylinderGeometry(0.35, 0.35, 1, 6, 1),
    projectileMat: new MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.95,
      blending: AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    }),
    explosionGeo: new SphereGeometry(1, 12, 10),
    explosionMat: new MeshBasicMaterial({
      color: '#ffffff',
      transparent: true,
      opacity: 0.85,
      blending: AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    }),
    rippleGeo: new RingGeometry(0.7, 1.0, 24),
    rippleMat: new MeshBasicMaterial({
      color: '#7dd3fc',
      transparent: true,
      opacity: 0.8,
      side: DoubleSide,
      blending: AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
    }),
  };
}

function disposeWorkerCombatVfxResources(resources: WorkerCombatVfxResources): void {
  resources.projectileGeo.dispose();
  resources.projectileMat.dispose();
  resources.explosionGeo.dispose();
  resources.explosionMat.dispose();
  resources.rippleGeo.dispose();
  resources.rippleMat.dispose();
}

/**
 * Lightweight instanced combat VFX layer for `?sim_worker_render_only=1`.
 * Subscribes to `SimulationBridge` combat events on mount (enabling worker-side
 * emission only while active) and renders projectiles, explosions, and shield ripples.
 */
export function WorkerCombatVfxLayer(): ReactElement {
  const bridge = useOptionalSimulationBridge();
  const resources = useMemo(() => createWorkerCombatVfxResources(), []);

  const projectileMeshRef = useRef<InstancedMesh>(null);
  const explosionMeshRef = useRef<InstancedMesh>(null);
  const rippleMeshRef = useRef<InstancedMesh>(null);

  const activeExplosionsRef = useRef<ActiveWorkerExplosion[]>([]);
  const activeRipplesRef = useRef<ActiveWorkerShieldRipple[]>([]);

  const dummyRef = useRef(new Object3D());
  const dirVecRef = useRef(new Vector3());
  const quatRef = useRef(new Quaternion());
  const colorRef = useRef(new Color());

  useEffect(() => () => disposeWorkerCombatVfxResources(resources), [resources]);

  useEffect(() => {
    if (!bridge) return;
    const onCombatEvents = () => {
      const incomingExplosions: WorkerExplosionEvent[] = bridge.consumeExplosionEvents();
      const explosions = activeExplosionsRef.current;
      for (const exp of incomingExplosions) {
        explosions.push({
          position: exp.position,
          radius: Math.max(1, exp.radius),
          faction: exp.faction,
          age: 0,
        });
      }
      if (explosions.length > MAX_WORKER_EXPLOSIONS) {
        explosions.splice(0, explosions.length - MAX_WORKER_EXPLOSIONS);
      }

      const incomingRipples: WorkerShieldRippleEvent[] = bridge.consumeShieldRippleEvents();
      const ripples = activeRipplesRef.current;
      for (const ripple of incomingRipples) {
        ripples.push({
          shipId: ripple.shipId,
          slot: ripple.slot,
          dir: ripple.dir,
          amp: ripple.amp,
          age: 0,
        });
      }
      if (ripples.length > MAX_WORKER_SHIELD_RIPPLES) {
        ripples.splice(0, ripples.length - MAX_WORKER_SHIELD_RIPPLES);
      }
    };

    const unsubscribe = bridge.subscribeCombatEvents(onCombatEvents);
    return () => {
      unsubscribe();
      activeExplosionsRef.current = [];
      activeRipplesRef.current = [];
    };
  }, [bridge]);

  useFrame((_, rawDelta) => {
    const dt = Number.isFinite(rawDelta) ? Math.min(0.1, Math.max(0, rawDelta)) : 0;
    const dummy = dummyRef.current;
    const dirVec = dirVecRef.current;
    const quat = quatRef.current;
    const color = colorRef.current;

    // 1. Projectiles
    const projMesh = projectileMeshRef.current;
    if (projMesh) {
      const projectiles = bridge ? bridge.getLatestProjectiles() : [];
      const count = Math.min(projectiles.length, MAX_WORKER_PROJECTILES);
      for (let i = 0; i < count; i++) {
        const proj = projectiles[i]!;
        const [px, py, pz] = proj.position;
        const [dx, dy, dz] = proj.direction;
        dirVec.set(dx, dy, dz);
        if (dirVec.lengthSq() < 1e-8) {
          dirVec.set(0, 0, 1);
        } else {
          dirVec.normalize();
        }
        quat.setFromUnitVectors(UP_AXIS, dirVec);

        const isBeam = proj.category === 'beam';
        const isMissile = proj.category === 'missile' || proj.category === 'torpedo';
        const length = isBeam ? Math.max(8, proj.length ?? 40) : isMissile ? 6 : 4.5;
        const thickness = isBeam ? 0.55 : isMissile ? 0.9 : 0.65;

        dummy.position.set(px, py, pz);
        if (isBeam) {
          dummy.position.addScaledVector(dirVec, length * 0.5);
        }
        dummy.quaternion.copy(quat);
        dummy.scale.set(thickness, length, thickness);
        dummy.updateMatrix();
        projMesh.setMatrixAt(i, dummy.matrix);

        color.set(TEAM_COLORS[proj.team]);
        if (isBeam) color.offsetHSL(0, 0, 0.12);
        projMesh.setColorAt(i, color);
      }
      projMesh.count = count;
      projMesh.instanceMatrix.needsUpdate = true;
      if (projMesh.instanceColor) projMesh.instanceColor.needsUpdate = true;
    }

    // 2. Explosions
    const expMesh = explosionMeshRef.current;
    if (expMesh) {
      const explosions = activeExplosionsRef.current;
      let writeIndex = 0;
      for (let i = 0; i < explosions.length; i++) {
        const exp = explosions[i]!;
        exp.age += dt;
        if (exp.age >= EXPLOSION_LIFETIME_SECONDS) continue;

        const progress = exp.age / EXPLOSION_LIFETIME_SECONDS;
        const scale = exp.radius * (0.35 + progress * 1.15) * (1 - progress * 0.35);
        dummy.position.set(exp.position[0], exp.position[1], exp.position[2]);
        dummy.quaternion.identity();
        dummy.scale.setScalar(Math.max(0.25, scale));
        dummy.updateMatrix();
        expMesh.setMatrixAt(writeIndex, dummy.matrix);

        color.set(exp.faction === 'alliance' ? '#60a5fa' : '#fb923c');
        color.multiplyScalar(Math.max(0.1, 1 - progress));
        expMesh.setColorAt(writeIndex, color);

        explosions[writeIndex] = exp;
        writeIndex += 1;
      }
      explosions.length = writeIndex;
      expMesh.count = writeIndex;
      expMesh.instanceMatrix.needsUpdate = true;
      if (expMesh.instanceColor) expMesh.instanceColor.needsUpdate = true;
    }

    // 3. Shield ripples
    const rippleMesh = rippleMeshRef.current;
    if (rippleMesh) {
      const views = bridge?.getLatestViews() ?? null;
      const slots = bridge?.getShipSlots() ?? null;
      const ripples = activeRipplesRef.current;
      let writeIndex = 0;
      for (let i = 0; i < ripples.length; i++) {
        const ripple = ripples[i]!;
        ripple.age += dt;
        if (ripple.age >= SHIELD_RIPPLE_LIFETIME_SECONDS) continue;

        const slot = slots?.get(ripple.shipId) ?? ripple.slot;
        if (!views || slot < 0 || slot * 3 + 2 >= views.positions.length) continue;

        const progress = ripple.age / SHIELD_RIPPLE_LIFETIME_SECONDS;
        const posOffset = slot * 3;
        const shipScale = views.scales[slot] ?? 1;
        const radius = Math.max(2, shipScale * 3.5);

        dirVec.set(ripple.dir[0], ripple.dir[1], ripple.dir[2]);
        if (dirVec.lengthSq() < 1e-8) {
          dirVec.set(0, 1, 0);
        } else {
          dirVec.normalize();
        }

        dummy.position.set(
          (views.positions[posOffset] ?? 0) + dirVec.x * radius,
          (views.positions[posOffset + 1] ?? 0) + dirVec.y * radius,
          (views.positions[posOffset + 2] ?? 0) + dirVec.z * radius,
        );
        quat.setFromUnitVectors(FORWARD_AXIS, dirVec);
        dummy.quaternion.copy(quat);
        const rippleScale = radius * (0.6 + progress * 0.9) * Math.max(0.4, ripple.amp);
        dummy.scale.setScalar(rippleScale);
        dummy.updateMatrix();
        rippleMesh.setMatrixAt(writeIndex, dummy.matrix);

        color.set('#7dd3fc').multiplyScalar(Math.max(0.1, 1 - progress));
        rippleMesh.setColorAt(writeIndex, color);

        ripples[writeIndex] = ripple;
        writeIndex += 1;
      }
      ripples.length = writeIndex;
      rippleMesh.count = writeIndex;
      rippleMesh.instanceMatrix.needsUpdate = true;
      if (rippleMesh.instanceColor) rippleMesh.instanceColor.needsUpdate = true;
    }
  });

  return (
    <group dispose={null}>
      <instancedMesh
        ref={projectileMeshRef}
        args={[resources.projectileGeo, resources.projectileMat, MAX_WORKER_PROJECTILES]}
        frustumCulled={false}
        renderOrder={7}
        dispose={null}
      />
      <instancedMesh
        ref={explosionMeshRef}
        args={[resources.explosionGeo, resources.explosionMat, MAX_WORKER_EXPLOSIONS]}
        frustumCulled={false}
        renderOrder={8}
        dispose={null}
      />
      <instancedMesh
        ref={rippleMeshRef}
        args={[resources.rippleGeo, resources.rippleMat, MAX_WORKER_SHIELD_RIPPLES]}
        frustumCulled={false}
        renderOrder={9}
        dispose={null}
      />
    </group>
  );
}
