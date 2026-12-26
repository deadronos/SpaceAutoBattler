import { useFrame } from '@react-three/fiber';
import { useRef, useState } from 'react';
import type { ReactElement } from 'react';
import type { Group } from 'three';
import { useOptionalSimulationBridge } from '../../app/context.js';
import type { WorkerShipMeta } from '../../game/SimulationBridge.js';
import { DEFAULT_TRANSFORM_CAPACITY } from '../../worker/transformsLayout.js';
import { useShipModel } from '../ship/ShipModel.js';

export interface WorkerShipRosterEntry extends WorkerShipMeta {
  id: number;
  slot: number;
}

export function getWorkerModelScale(transformScale: number): number {
  const safeScale = Number.isFinite(transformScale) && transformScale > 0 ? transformScale : 1;
  return safeScale * safeScale;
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

function rosterSignature(roster: readonly WorkerShipRosterEntry[]): string {
  let signature = '';
  for (const entry of roster) {
    signature += `${entry.id}:${entry.slot}:${entry.hull}:${entry.team}|`;
  }
  return signature;
}

interface WorkerShipModelProps {
  entry: WorkerShipRosterEntry;
}

function WorkerShipModel({ entry }: WorkerShipModelProps): ReactElement {
  const bridge = useOptionalSimulationBridge();
  const groupRef = useRef<Group>(null);
  const { scene } = useShipModel(entry.hull);

  useFrame(() => {
    const group = groupRef.current;
    if (!group || !bridge) return;

    const views = bridge.getLatestViews();
    const slot = bridge.getShipSlots().get(entry.id);
    if (!views || slot === undefined) {
      group.visible = false;
      return;
    }

    const positionOffset = slot * 3;
    const rotationOffset = slot * 4;
    group.position.set(
      views.positions[positionOffset] ?? 0,
      views.positions[positionOffset + 1] ?? 0,
      views.positions[positionOffset + 2] ?? 0,
    );
    group.quaternion.set(
      views.rotations[rotationOffset] ?? 0,
      views.rotations[rotationOffset + 1] ?? 0,
      views.rotations[rotationOffset + 2] ?? 0,
      views.rotations[rotationOffset + 3] ?? 1,
    );
    group.scale.setScalar(getWorkerModelScale(views.scales[slot] ?? 1));
    group.visible = true;
  });

  return (
    <group ref={groupRef} visible={false} dispose={null}>
      {scene ? <primitive object={scene} dispose={null} /> : null}
    </group>
  );
}

export function WorkerShipsLayer({
  capacity = DEFAULT_TRANSFORM_CAPACITY,
}: {
  capacity?: number;
}): ReactElement {
  const bridge = useOptionalSimulationBridge();
  const [roster, setRoster] = useState<readonly WorkerShipRosterEntry[]>([]);
  const rosterSignatureRef = useRef('');

  useFrame(() => {
    if (!bridge) return;

    const nextRoster = buildWorkerShipRoster(bridge.getShipSlots(), bridge.getShipMeta(), capacity);
    const nextSignature = rosterSignature(nextRoster);
    if (nextSignature === rosterSignatureRef.current) return;

    rosterSignatureRef.current = nextSignature;
    setRoster(nextRoster);
  });

  return (
    <>
      {roster.map((entry) => (
        <WorkerShipModel key={entry.id} entry={entry} />
      ))}
    </>
  );
}
