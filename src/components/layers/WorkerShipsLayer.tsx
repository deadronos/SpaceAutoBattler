import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import type { ReactElement } from 'react';
import {
  DoubleSide,
  MeshBasicMaterial,
  Quaternion,
  RingGeometry,
  Vector3,
  type Group,
} from 'three';
import { useOptionalSimulationBridge } from '../../app/context.js';
import { useUiStore } from '../../app/uiStore.js';
import { TEAM_COLORS } from '../../config/renderer.js';
import type { WorkerShipMeta } from '../../game/SimulationBridge.js';
import type { ShipHull } from '../../types/index.js';
import { DEFAULT_TRANSFORM_CAPACITY } from '../../worker/transformsLayout.js';
import { FALLBACK_RADIUS_BY_HULL, useShipModel } from '../ship/ShipModel.js';

const TEAM_RING_ROTATION = [-Math.PI / 2, 0, 0] as const;
const WORKER_INTERPOLATION_RATE = 18;
const WORKER_SNAP_DISTANCE_SQ = 250 * 250;
const SELECTED_RING_COLOR = '#fde047';

const ALL_HULLS: readonly ShipHull[] = ['fighter', 'corvette', 'frigate', 'destroyer', 'carrier'];

export interface WorkerShipRosterEntry extends WorkerShipMeta {
  id: number;
  slot: number;
}

export function getWorkerModelScale(transformScale: number): number {
  const safeScale = Number.isFinite(transformScale) && transformScale > 0 ? transformScale : 1;
  return safeScale * safeScale;
}

export function getWorkerTeamColor(team: WorkerShipMeta['team']): string {
  return TEAM_COLORS[team];
}

/**
 * Computes a frame-rate-independent exponential smoothing factor in `[0, 1]`
 * for interpolating worker ship transforms between 20 Hz simulation snapshots.
 */
export function computeWorkerInterpolationAlpha(
  deltaSeconds: number,
  rate = WORKER_INTERPOLATION_RATE,
): number {
  if (!Number.isFinite(deltaSeconds) || deltaSeconds <= 0) return 0;
  if (!Number.isFinite(rate) || rate <= 0) return 1;
  return Math.min(1, Math.max(0, 1 - Math.exp(-deltaSeconds * rate)));
}

export function buildWorkerShipRoster(
  slots: ReadonlyMap<number, number>,
  meta: ReadonlyMap<number, WorkerShipMeta>,
  capacity: number,
): WorkerShipRosterEntry[] {
  const roster: WorkerShipRosterEntry[] = [];

  for (const [id, slot] of slots) {
    const shipMeta = meta.get(id);
    if (!shipMeta) continue;

    roster.push({ id, slot, ...shipMeta });
    if (roster.length >= capacity) break;
  }

  roster.sort((a, b) => a.id - b.id);
  return roster;
}

interface SharedRingResources {
  geometries: Record<ShipHull, RingGeometry>;
  materials: {
    blue: MeshBasicMaterial;
    red: MeshBasicMaterial;
    selected: MeshBasicMaterial;
  };
}

function createSharedRingResources(): SharedRingResources {
  const geometries = {} as Record<ShipHull, RingGeometry>;
  for (const hull of ALL_HULLS) {
    const radius = FALLBACK_RADIUS_BY_HULL[hull];
    geometries[hull] = new RingGeometry(radius * 1.05, radius * 1.24, 48);
  }
  const createRingMaterial = (color: string, opacity: number): MeshBasicMaterial =>
    new MeshBasicMaterial({
      color,
      transparent: true,
      opacity,
      side: DoubleSide,
      depthWrite: false,
      toneMapped: false,
    });

  return {
    geometries,
    materials: {
      blue: createRingMaterial(getWorkerTeamColor('blue'), 0.85),
      red: createRingMaterial(getWorkerTeamColor('red'), 0.85),
      selected: createRingMaterial(SELECTED_RING_COLOR, 1),
    },
  };
}

function disposeSharedRingResources(resources: SharedRingResources): void {
  for (const hull of ALL_HULLS) {
    resources.geometries[hull].dispose();
  }
  resources.materials.blue.dispose();
  resources.materials.red.dispose();
  resources.materials.selected.dispose();
}

interface WorkerShipModelProps {
  entry: WorkerShipRosterEntry;
  ringGeometry: RingGeometry;
  teamRingMaterial: MeshBasicMaterial;
  selectedRingMaterial: MeshBasicMaterial;
}

function WorkerShipModel({
  entry,
  ringGeometry,
  teamRingMaterial,
  selectedRingMaterial,
}: WorkerShipModelProps): ReactElement {
  const bridge = useOptionalSimulationBridge();
  const isSelected = useUiStore((s) => s.selectedShipId === entry.id);
  const groupRef = useRef<Group>(null);
  const targetPosRef = useRef(new Vector3());
  const targetQuatRef = useRef(new Quaternion());
  const hasInitialTransformRef = useRef(false);
  const { scene } = useShipModel(entry.hull);

  const handlePointerDown = useCallback(
    (event: ThreeEvent<PointerEvent>) => {
      event.stopPropagation();
      useUiStore.getState().selectShip(entry.id);
    },
    [entry.id],
  );

  useFrame((_, delta) => {
    const group = groupRef.current;
    if (!group || !bridge) return;

    const views = bridge.getLatestViews();
    const slot = bridge.getShipSlots().get(entry.id);
    if (!views || slot === undefined) {
      group.visible = false;
      hasInitialTransformRef.current = false;
      return;
    }

    const positionOffset = slot * 3;
    const rotationOffset = slot * 4;
    const targetPos = targetPosRef.current.set(
      views.positions[positionOffset] ?? 0,
      views.positions[positionOffset + 1] ?? 0,
      views.positions[positionOffset + 2] ?? 0,
    );
    const targetQuat = targetQuatRef.current.set(
      views.rotations[rotationOffset] ?? 0,
      views.rotations[rotationOffset + 1] ?? 0,
      views.rotations[rotationOffset + 2] ?? 0,
      views.rotations[rotationOffset + 3] ?? 1,
    );
    const targetScale = getWorkerModelScale(views.scales[slot] ?? 1);

    if (
      !hasInitialTransformRef.current ||
      group.position.distanceToSquared(targetPos) > WORKER_SNAP_DISTANCE_SQ
    ) {
      group.position.copy(targetPos);
      group.quaternion.copy(targetQuat);
      group.scale.setScalar(targetScale);
      hasInitialTransformRef.current = true;
    } else {
      const alpha = computeWorkerInterpolationAlpha(delta);
      group.position.lerp(targetPos, alpha);
      group.quaternion.slerp(targetQuat, alpha);
      const nextScale = group.scale.x + (targetScale - group.scale.x) * alpha;
      group.scale.setScalar(nextScale);
    }

    group.visible = true;
  });

  return (
    <group ref={groupRef} visible={false} dispose={null} onPointerDown={handlePointerDown}>
      {scene ? <primitive object={scene} dispose={null} /> : null}
      <mesh
        rotation={TEAM_RING_ROTATION}
        renderOrder={6}
        geometry={ringGeometry}
        material={isSelected ? selectedRingMaterial : teamRingMaterial}
        scale={isSelected ? 1.15 : 1}
        dispose={null}
      />
    </group>
  );
}

const EMPTY_ROSTER: readonly WorkerShipRosterEntry[] = [];
const NOOP_UNSUBSCRIBE = () => {};
const ZERO_SNAPSHOT = () => 0;

export function WorkerShipsLayer({
  capacity = DEFAULT_TRANSFORM_CAPACITY,
}: {
  capacity?: number;
}): ReactElement {
  const bridge = useOptionalSimulationBridge();
  const ringResources = useMemo(() => createSharedRingResources(), []);

  useEffect(() => () => disposeSharedRingResources(ringResources), [ringResources]);

  const subscribeRoster = useCallback(
    (onStoreChange: () => void) =>
      bridge ? bridge.subscribeRoster(onStoreChange) : NOOP_UNSUBSCRIBE,
    [bridge],
  );
  const getRosterVersion = useCallback(() => (bridge ? bridge.getRosterVersion() : 0), [bridge]);
  const rosterVersion = useSyncExternalStore(subscribeRoster, getRosterVersion, ZERO_SNAPSHOT);

  const roster = useMemo(() => {
    if (!bridge || rosterVersion < 0) return EMPTY_ROSTER;
    return buildWorkerShipRoster(bridge.getShipSlots(), bridge.getShipMeta(), capacity);
  }, [bridge, capacity, rosterVersion]);

  return (
    <>
      {roster.map((entry) => (
        <WorkerShipModel
          key={entry.id}
          entry={entry}
          ringGeometry={ringResources.geometries[entry.hull]}
          teamRingMaterial={ringResources.materials[entry.team]}
          selectedRingMaterial={ringResources.materials.selected}
        />
      ))}
    </>
  );
}
