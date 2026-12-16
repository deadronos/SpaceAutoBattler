import { useFrame } from '@react-three/fiber';
import React, { useEffect, useMemo, useRef } from 'react';
import {
  AdditiveBlending,
  Color,
  DynamicDrawUsage,
  IcosahedronGeometry,
  InstancedBufferAttribute,
  type InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  Quaternion,
  Vector3,
} from 'three';
import { useGameState } from '../../app/context.js';
import { useUiStore } from '../../app/uiStore.js';
import {
  type ImpactVfxKind,
  computeScaledParticleCount,
  getImpactVfxProfile,
  resolveImpactVfxBudget,
} from '../../config/impactVfx.js';
import { type QualityTier, resolveQualitySettings } from '../../config/quality.js';
import { type ImpactVfxEvent, drainImpactVfxEvents } from '../../game/impactEvents.js';
import { useBloomRegistration } from '../../renderer/bloom/index.js';
import type { DamageType } from '../../types/index.js';
import { HIDDEN_MATRIX } from './instancedLayer.js';

export interface ImpactVfxLayerProps {
  /** Optional quality tier override (defaults to resolved UI store quality tier). */
  qualityTier?: QualityTier;
}

interface ImpactParticleSlot {
  active: boolean;
  age: number;
  duration: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  r: number;
  g: number;
  b: number;
  baseScale: number;
  endScale: number;
  emissiveBoost: number;
  kind: ImpactVfxKind;
  seed: number;
}

interface PreparsedColors {
  base: Color;
  shield: Color;
}

const PROFILE_COLORS: Record<DamageType, PreparsedColors> = {
  kinetic: {
    base: new Color(getImpactVfxProfile('kinetic').baseColor),
    shield: new Color(getImpactVfxProfile('kinetic').shieldColor),
  },
  plasma: {
    base: new Color(getImpactVfxProfile('plasma').baseColor),
    shield: new Color(getImpactVfxProfile('plasma').shieldColor),
  },
  ion: {
    base: new Color(getImpactVfxProfile('ion').baseColor),
    shield: new Color(getImpactVfxProfile('ion').shieldColor),
  },
  explosive: {
    base: new Color(getImpactVfxProfile('explosive').baseColor),
    shield: new Color(getImpactVfxProfile('explosive').shieldColor),
  },
};

const TEMP_MATRIX = new Matrix4();
const TEMP_POS = new Vector3();
const TEMP_QUAT = new Quaternion();
const TEMP_SCALE = new Vector3();
const TEMP_DIR = new Vector3();
const TEMP_UP = new Vector3(0, 1, 0);
const TEMP_COLOR = new Color();
const WHITE = new Color('#ffffff');

function createParticlePool(capacity: number): ImpactParticleSlot[] {
  return Array.from({ length: capacity }, (): ImpactParticleSlot => ({
    active: false,
    age: 0,
    duration: 0.3,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    r: 1,
    g: 1,
    b: 1,
    baseScale: 0.4,
    endScale: 0.1,
    emissiveBoost: 2,
    kind: 'spark-burst',
    seed: 0,
  }));
}

function deterministicUnit(seed: number, index: number, salt: number): number {
  let h = (seed ^ Math.imul(index + 1, 0x9e3779b1) ^ Math.imul(salt, 0x85ebca6b)) | 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967296;
}

function findFreeSlotIndex(pool: ImpactParticleSlot[], cursor: number): number {
  const len = pool.length;
  for (let offset = 0; offset < len; offset += 1) {
    const idx = (cursor + offset) % len;
    if (!pool[idx]!.active) return idx;
  }
  return -1;
}

/**
 * Pooled `InstancedMesh` layer that drains impact VFX events from `GameState`
 * and animates weapon-specific impact bursts with zero per-frame Three.js allocations.
 */
export function ImpactVfxLayer({ qualityTier }: ImpactVfxLayerProps): React.ReactElement {
  const state = useGameState();
  const qualityPreset = useUiStore((s) => s.qualityPreset);
  const detectedQualityTier = useUiStore((s) => s.detectedQualityTier);
  const resolvedTier = useMemo(
    () => qualityTier ?? resolveQualitySettings(qualityPreset, detectedQualityTier).tier,
    [qualityTier, qualityPreset, detectedQualityTier],
  );
  const budget = useMemo(() => resolveImpactVfxBudget(resolvedTier), [resolvedTier]);

  const meshRef = useRef<InstancedMesh>(null);
  const poolRef = useRef<ImpactParticleSlot[]>([]);
  const cursorRef = useRef(0);
  const drainedRef = useRef<ImpactVfxEvent[]>([]);
  const lastSimTimeRef = useRef<number>(state.time);

  const geometry = useMemo(() => new IcosahedronGeometry(0.5, 0), []);
  const material = useMemo(
    () =>
      new MeshBasicMaterial({
        color: '#ffffff',
        toneMapped: false,
        transparent: true,
        opacity: 0.92,
        blending: AdditiveBlending,
        depthWrite: false,
      }),
    [],
  );

  useBloomRegistration(meshRef, { group: 'explosions' });

  useEffect(() => {
    poolRef.current = createParticlePool(budget.maxParticles);
    cursorRef.current = 0;
    const mesh = meshRef.current;
    if (!mesh) return;
    mesh.count = 0;
    mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    mesh.instanceMatrix.needsUpdate = true;
    if (!mesh.instanceColor) {
      mesh.instanceColor = new InstancedBufferAttribute(
        new Float32Array(budget.maxParticles * 3),
        3,
      );
      for (let i = 0; i < budget.maxParticles; i += 1) {
        mesh.setColorAt(i, WHITE);
        mesh.setMatrixAt(i, HIDDEN_MATRIX);
      }
      mesh.instanceColor.needsUpdate = true;
    }
  }, [budget.maxParticles]);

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

    const pool = poolRef.current;
    if (pool.length === 0) return;

    const prevTime = lastSimTimeRef.current;
    lastSimTimeRef.current = state.time;

    // Reset active particles if simulation time jumped backwards (match reset).
    if (state.time < prevTime) {
      for (let i = 0; i < pool.length; i += 1) {
        pool[i]!.active = false;
      }
      drainedRef.current.length = 0;
    }

    const simDt = state.paused ? 0 : Math.min(0.1, Math.max(0, state.time - prevTime || delta));

    // Drain newly recorded impact events and spawn into the particle pool.
    const events = drainImpactVfxEvents(state, drainedRef.current);
    const eventLimit = Math.min(events.length, budget.maxEventsPerFrame);
    for (let e = 0; e < eventLimit; e += 1) {
      const ev = events[e]!;
      const profile = getImpactVfxProfile(ev.damageType);
      const count = computeScaledParticleCount(profile, budget);
      const colors = PROFILE_COLORS[ev.damageType] ?? PROFILE_COLORS.kinetic;
      const tint = ev.shieldHit ? colors.shield : colors.base;
      const damageScale = Math.min(1.8, Math.max(0.75, Math.sqrt(Math.max(1, ev.damage) / 25)));

      for (let p = 0; p < count; p += 1) {
        const slotIdx = findFreeSlotIndex(pool, cursorRef.current);
        if (slotIdx < 0) break;
        cursorRef.current = (slotIdx + 1) % pool.length;

        const slot = pool[slotIdx]!;
        const theta = deterministicUnit(ev.seed, p, 1) * Math.PI * 2;
        const zDir =
          profile.kind === 'shock-ring'
            ? (deterministicUnit(ev.seed, p, 2) - 0.5) * 0.25
            : deterministicUnit(ev.seed, p, 2) * 2 - 1;
        const xyRadius = Math.sqrt(Math.max(0, 1 - zDir * zDir));
        const speedJitter = 0.65 + deterministicUnit(ev.seed, p, 3) * 0.7;
        const speed = profile.speed * speedJitter * profile.radialSpread;

        slot.active = true;
        slot.age = 0;
        slot.duration = profile.duration * (0.85 + deterministicUnit(ev.seed, p, 4) * 0.3);
        slot.x = ev.position.x;
        slot.y = ev.position.y;
        slot.z = ev.position.z;
        slot.vx = Math.cos(theta) * xyRadius * speed;
        slot.vy = zDir * speed;
        slot.vz = Math.sin(theta) * xyRadius * speed;
        slot.r = tint.r;
        slot.g = tint.g;
        slot.b = tint.b;
        slot.baseScale = profile.baseScale * damageScale;
        slot.endScale = profile.endScale * damageScale;
        slot.emissiveBoost = profile.emissiveBoost;
        slot.kind = profile.kind;
        slot.seed = ev.seed + p;
      }
    }

    // Advance active particles and write instanced matrices/colors.
    let activeCount = 0;
    for (let i = 0; i < pool.length; i += 1) {
      const slot = pool[i]!;
      if (!slot.active) continue;

      slot.age += simDt;
      if (slot.age >= slot.duration) {
        slot.active = false;
        continue;
      }

      const t = slot.age / Math.max(0.001, slot.duration);
      const fade = 1 - t;

      // Advance position with slight drag
      const drag = 1 - Math.min(0.9, t * 0.65);
      slot.x += slot.vx * simDt * drag;
      slot.y += slot.vy * simDt * drag;
      slot.z += slot.vz * simDt * drag;

      TEMP_POS.set(slot.x, slot.y, slot.z);

      if (slot.kind === 'electric-arc') {
        // High-frequency crackle offset
        const jitter = Math.sin(slot.age * 70 + slot.seed) * 0.35 * fade;
        TEMP_POS.x += jitter;
        TEMP_POS.y += Math.cos(slot.age * 63 + slot.seed) * 0.35 * fade;
      }

      const scaleScalar = slot.baseScale + (slot.endScale - slot.baseScale) * t;

      if (slot.kind === 'spark-burst') {
        TEMP_DIR.set(slot.vx, slot.vy, slot.vz);
        if (TEMP_DIR.lengthSq() > 1e-6) {
          TEMP_DIR.normalize();
          TEMP_QUAT.setFromUnitVectors(TEMP_UP, TEMP_DIR);
        } else {
          TEMP_QUAT.identity();
        }
        TEMP_SCALE.set(scaleScalar * 0.45, scaleScalar * 2.2, scaleScalar * 0.45);
      } else if (slot.kind === 'shock-ring') {
        TEMP_QUAT.identity();
        TEMP_SCALE.set(scaleScalar * 1.4, scaleScalar * 0.35, scaleScalar * 1.4);
      } else {
        TEMP_QUAT.identity();
        TEMP_SCALE.setScalar(scaleScalar);
      }

      TEMP_MATRIX.compose(TEMP_POS, TEMP_QUAT, TEMP_SCALE);
      mesh.setMatrixAt(activeCount, TEMP_MATRIX);

      const pulse =
        slot.kind === 'electric-arc'
          ? 0.7 + 0.3 * Math.abs(Math.sin(slot.age * 90 + slot.seed))
          : 1;
      const intensity = fade * fade * slot.emissiveBoost * pulse;
      TEMP_COLOR.setRGB(slot.r * intensity, slot.g * intensity, slot.b * intensity);
      mesh.setColorAt(activeCount, TEMP_COLOR);

      activeCount += 1;
    }

    mesh.count = activeCount;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) {
      mesh.instanceColor.needsUpdate = true;
    }
  });

  return (
    <instancedMesh
      ref={meshRef}
      key={budget.maxParticles}
      args={[geometry, material, budget.maxParticles]}
      frustumCulled={false}
    />
  );
}
