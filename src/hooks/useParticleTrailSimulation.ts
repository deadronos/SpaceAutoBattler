import React, { useEffect, useMemo, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { Frustum, InstancedBufferGeometry, Matrix4, Mesh, ShaderMaterial, Vector3 } from 'three';
import type { ShipEntity } from '../types/index.js';
import { PARTICLE_TRAILS_CONFIG, THRUSTER_GLOW_CONFIG } from '../config/effects.js';
import { useNullableGameState } from '../app/context.js';
import { useUiStore } from '../app/uiStore.js';
import { usePrefersReducedMotion } from './usePrefersReducedMotion.js';
import { SeededRng } from '../utils/rng.js';
import {
  TRAIL_LOD_FADE_END,
  TRAIL_LOD_FADE_START,
  type ParticleTrailResources,
} from '../renderer/particles/trailResources.js';
import {
  useThrusterAnchors,
  computeThrusterAnchorsWorld as computeAnchorsWorld,
} from '../renderer/particles/useThrusterAnchors.js';
import { markAttributeUpdateRange } from '../renderer/particles/trailUpdateRanges.js';

const TRAIL_RNG_SEED = 0x54524149; // 'TRAI'

/**
 * Computes the smoothstep LOD factor (1 near camera, 0 at/beyond `fadeEnd`)
 * matching the GPU vertex shader's `1.0 - smoothstep(uLodFadeStart, uLodFadeEnd, camDist)`.
 */
export function computeTrailLodFactor(
  distSq: number,
  fadeStart: number = TRAIL_LOD_FADE_START,
  fadeEnd: number = TRAIL_LOD_FADE_END,
): number {
  if (!Number.isFinite(distSq) || distSq >= fadeEnd * fadeEnd) return 0;
  if (distSq <= fadeStart * fadeStart || fadeEnd <= fadeStart) return 1;
  const dist = Math.sqrt(distSq);
  const t = (dist - fadeStart) / (fadeEnd - fadeStart);
  return 1 - t * t * (3 - 2 * t);
}

function commitTrailInstanceCount(
  trailResources: ParticleTrailResources,
  mesh: { visible: boolean },
  filledCount: number,
): void {
  trailResources.geometry.instanceCount = filledCount;
  mesh.visible = filledCount > 0;
}

function resetTrailResources(
  trailResources: ParticleTrailResources,
  mesh: { visible: boolean } | null,
): void {
  trailResources.geometry.instanceCount = 0;
  if (mesh) {
    mesh.visible = false;
  }
}

function writeTrailParticleInstance(
  trailResources: ParticleTrailResources,
  idx: number,
  anchor: Vector3,
  backward: Vector3,
  rng: SeededRng,
  backwardMin: number,
  backwardMax: number,
  lateralJitter: number,
  longitudinalJitter: number,
  scaleJitter: number,
  lifetimeBase: number,
  accumulatedTime: number,
  lodFactor: number,
): void {
  const base3 = idx * 3;
  trailResources.arrays.spawnPosition[base3] = anchor.x;
  trailResources.arrays.spawnPosition[base3 + 1] = anchor.y;
  trailResources.arrays.spawnPosition[base3 + 2] = anchor.z;

  const speed = backwardMin + rng.next() * (backwardMax - backwardMin);
  const jitterX = (rng.next() - 0.5) * 2 * lateralJitter;
  const jitterY = (rng.next() - 0.5) * 2 * lateralJitter;
  const jitterZ = (rng.next() - 0.5) * 2 * longitudinalJitter;

  trailResources.arrays.velocity[base3] = backward.x * speed + jitterX;
  trailResources.arrays.velocity[base3 + 1] = backward.y * speed + jitterY;
  trailResources.arrays.velocity[base3 + 2] = backward.z * speed + jitterZ;

  const lifetimeJitter = 1 - scaleJitter + rng.next() * 2 * scaleJitter;
  trailResources.arrays.lifetime[idx] = lifetimeBase * lifetimeJitter;
  trailResources.arrays.spawnTime[idx] = accumulatedTime;
  trailResources.arrays.scale[idx] =
    (1 - scaleJitter + rng.next() * 2 * scaleJitter) * (0.35 + 0.65 * lodFactor);
}

function syncTrailUniforms(trailResources: ParticleTrailResources, accumulatedTime: number): void {
  if (trailResources.material.uniforms.uTime) {
    trailResources.material.uniforms.uTime.value = accumulatedTime;
  }
  if (trailResources.material.uniforms.uLodFadeStart) {
    trailResources.material.uniforms.uLodFadeStart.value = TRAIL_LOD_FADE_START;
  }
  if (trailResources.material.uniforms.uLodFadeEnd) {
    trailResources.material.uniforms.uLodFadeEnd.value = TRAIL_LOD_FADE_END;
  }
}

/**
 * Per-frame particle trail simulation for ship thrusters.
 * Owns the trail instance buffers' spawn bookkeeping, anchor caches, and RNG state.
 *
 * @param {ShipEntity[]} ships - Ships to emit trails for.
 * @param {ParticleTrailResources} trailResources - GPU resources backing the trail instances.
 * @param {number} [spawnRatePerAnchor] - Particles/sec per anchor at full throttle. Defaults to the
 *   shipped `PARTICLE_TRAILS_CONFIG.spawnRatePerAnchor` (the `high` quality baseline).
 * @returns {React.RefObject<Mesh<InstancedBufferGeometry, ShaderMaterial> | null>} Ref to the trail mesh.
 */
export function useParticleTrailSimulation(
  ships: ShipEntity[],
  trailResources: ParticleTrailResources,
  spawnRatePerAnchor: number = PARTICLE_TRAILS_CONFIG.spawnRatePerAnchor,
): React.RefObject<Mesh<InstancedBufferGeometry, ShaderMaterial> | null> {
  const meshRef = useRef<Mesh<InstancedBufferGeometry, ShaderMaterial>>(null);
  const nextParticleIndex = useRef(0);
  const filledCount = useRef(0);
  const rngRef = useRef(new SeededRng(TRAIL_RNG_SEED));
  const spawnRemainders = useRef<Map<number, number[]>>(new Map());
  const anchorCache = useRef<Map<number, Vector3[]>>(new Map());
  const activeShipIdsRef = useRef<Set<number>>(new Set());
  const backward = useMemo(() => new Vector3(), []);
  const anchorLocalsByHull = useThrusterAnchors();

  // Optimization: Reused objects for culling
  const frustum = useMemo(() => new Frustum(), []);
  const projScreenMatrix = useMemo(() => new Matrix4(), []);
  const camera = useThree((s) => s.camera);

  const gameState = useNullableGameState();
  const paused = useUiStore((s) => s.paused);
  const reducedMotion = usePrefersReducedMotion();
  const lastTimeRef = useRef<number | null>(null);
  const accumulatedTimeRef = useRef(0);

  useEffect(() => {
    nextParticleIndex.current = 0;
    filledCount.current = 0;
    resetTrailResources(trailResources, meshRef.current);
  }, [trailResources]);

  const resolveThrusterAnchorsWorld = (ship: ShipEntity): Vector3[] => {
    const locals = anchorLocalsByHull.get(ship.ship.hull);
    const cache = anchorCache.current;
    const desiredCount =
      locals && locals.length > 0
        ? locals.length
        : THRUSTER_GLOW_CONFIG.anchorsByHull[ship.ship.hull] || 1;
    let anchors = cache.get(ship.id);
    if (!anchors || anchors.length !== desiredCount) {
      anchors = Array.from({ length: desiredCount }, () => new Vector3());
      cache.set(ship.id, anchors);
    }

    return computeAnchorsWorld(
      ship,
      locals,
      anchors,
      desiredCount,
      PARTICLE_TRAILS_CONFIG.tailZFactor,
    );
  };

  useFrame((state, delta) => {
    const mesh = meshRef.current;
    if (!mesh) return;

    const sim = gameState?.simulation;
    const simAlpha = sim && sim.step > 0 ? Math.min(Math.max(sim.alpha, 0), 1) : 0;
    const simTime =
      gameState !== null
        ? gameState.time + (sim ? simAlpha * sim.step : 0)
        : state.clock.getElapsedTime();
    const isPaused = paused || Boolean(gameState?.paused);
    const timeScale = Math.max(gameState?.timeScale ?? 1, 0);

    const isFirstFrame = lastTimeRef.current === null;
    if (isFirstFrame) {
      lastTimeRef.current = simTime;
      accumulatedTimeRef.current = simTime;
    }

    let simDt = simTime - (lastTimeRef.current ?? simTime);
    if (simDt < 0) {
      // Match reset: simulation time jumped backwards, so re-sync trail clock and pool.
      lastTimeRef.current = simTime;
      accumulatedTimeRef.current = simTime;
      nextParticleIndex.current = 0;
      filledCount.current = 0;
      spawnRemainders.current.clear();
      simDt = 0;
    } else {
      lastTimeRef.current = simTime;
      if (!isPaused && !reducedMotion) {
        accumulatedTimeRef.current += simDt;
      }
    }

    syncTrailUniforms(trailResources, accumulatedTimeRef.current);

    // Update Frustum
    // We update every frame because the camera moves
    projScreenMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projScreenMatrix);

    const minThrottle = PARTICLE_TRAILS_CONFIG.minThrottle;
    const backwardMin = PARTICLE_TRAILS_CONFIG.backwardSpeed.min;
    const backwardMax = PARTICLE_TRAILS_CONFIG.backwardSpeed.max;
    const lateralJitter = PARTICLE_TRAILS_CONFIG.lateralJitter;
    const longitudinalJitter = PARTICLE_TRAILS_CONFIG.longitudinalJitter;
    const scaleJitter = PARTICLE_TRAILS_CONFIG.scaleJitter;
    const lifetimeBase = PARTICLE_TRAILS_CONFIG.lifetime;
    const maxParticles = trailResources.arrays.spawnTime.length;

    // WCAG 2.3.3: with reduced motion or pause requested, feed a zero delta so
    // the spawn loop emits nothing while frustum/LOD and remainder bookkeeping
    // continue to run and instanceCount stays stable.
    const actualDelta =
      isPaused || reducedMotion
        ? 0
        : gameState !== null
          ? isFirstFrame
            ? Math.max(0, delta) * timeScale
            : simDt
          : Math.max(0, delta);

    const cameraPos = camera.position;

    const activeShipIds = activeShipIdsRef.current;
    activeShipIds.clear();
    let frameFirstParticleIndex = -1;
    let spawnedParticleCount = 0;

    for (const ship of ships) {
      activeShipIds.add(ship.id);
      const throttle = ship.ai?.command?.thrust ?? 0;
      if (throttle < minThrottle) continue;

      const shipPos = ship.transform.position;

      // 1. Distance LOD (aligned with ship LOD threshold with smooth fade)
      const distSq = cameraPos.distanceToSquared(shipPos);
      const lodFactor = computeTrailLodFactor(distSq);
      if (lodFactor <= 0) {
        continue;
      }

      // 2. Frustum Culling
      // Simple check: is the ship position within the frustum?
      // We could add a radius to containsPoint for better accuracy, but point check is faster
      // and "good enough" for trails usually.
      if (!frustum.containsPoint(shipPos)) {
        continue;
      }

      const anchors = resolveThrusterAnchorsWorld(ship);
      if (anchors.length === 0) continue;

      // Ship rotation is constant across its anchors/spawns this frame, so
      // compute the backward direction once per ship instead of per particle.
      backward.set(0, 0, -1).applyQuaternion(ship.transform.rotation);

      let remainderForShip = spawnRemainders.current.get(ship.id);
      if (!remainderForShip || remainderForShip.length !== anchors.length) {
        remainderForShip = Array.from({ length: anchors.length }, () => 0);
        spawnRemainders.current.set(ship.id, remainderForShip);
      }

      for (let i = 0; i < anchors.length; i++) {
        const anchor = anchors[i];
        if (!anchor) continue;
        const rate = throttle * spawnRatePerAnchor * lodFactor;
        const remainder = remainderForShip[i] ?? 0;
        const desired = rate * actualDelta + remainder;
        const spawnCount = Math.floor(desired);
        remainderForShip[i] = desired - spawnCount;
        if (spawnCount <= 0) continue;

        for (let spawnIndex = 0; spawnIndex < spawnCount; spawnIndex++) {
          const idx = nextParticleIndex.current;
          if (frameFirstParticleIndex === -1) {
            frameFirstParticleIndex = idx;
          }
          spawnedParticleCount++;
          writeTrailParticleInstance(
            trailResources,
            idx,
            anchor,
            backward,
            rngRef.current,
            backwardMin,
            backwardMax,
            lateralJitter,
            longitudinalJitter,
            scaleJitter,
            lifetimeBase,
            accumulatedTimeRef.current,
            lodFactor,
          );

          nextParticleIndex.current = (nextParticleIndex.current + 1) % maxParticles;
          if (filledCount.current < maxParticles) {
            filledCount.current++;
          }
        }
      }
    }

    for (const [shipId] of spawnRemainders.current) {
      if (!activeShipIds.has(shipId)) {
        spawnRemainders.current.delete(shipId);
      }
    }
    for (const [shipId] of anchorCache.current) {
      if (!activeShipIds.has(shipId)) {
        anchorCache.current.delete(shipId);
      }
    }

    if (spawnedParticleCount > 0 && frameFirstParticleIndex !== -1) {
      markAttributeUpdateRange(
        3,
        frameFirstParticleIndex,
        spawnedParticleCount,
        maxParticles,
        trailResources.attributes.spawnPosition,
      );
      markAttributeUpdateRange(
        3,
        frameFirstParticleIndex,
        spawnedParticleCount,
        maxParticles,
        trailResources.attributes.velocity,
      );
      markAttributeUpdateRange(
        1,
        frameFirstParticleIndex,
        spawnedParticleCount,
        maxParticles,
        trailResources.attributes.spawnTime,
      );
      markAttributeUpdateRange(
        1,
        frameFirstParticleIndex,
        spawnedParticleCount,
        maxParticles,
        trailResources.attributes.lifetime,
      );
      markAttributeUpdateRange(
        1,
        frameFirstParticleIndex,
        spawnedParticleCount,
        maxParticles,
        trailResources.attributes.scale,
      );
    }

    commitTrailInstanceCount(trailResources, mesh, filledCount.current);
  });

  return meshRef;
}
