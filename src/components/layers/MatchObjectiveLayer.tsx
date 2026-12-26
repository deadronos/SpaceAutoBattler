import { useFrame } from '@react-three/fiber';
import React, { useEffect, useMemo, useRef } from 'react';
import {
  AdditiveBlending,
  DoubleSide,
  MeshBasicMaterial,
  OctahedronGeometry,
  RingGeometry,
  type Group,
  type Mesh,
} from 'three';
import type { ShipEntity, Team } from '../../types/index.js';
import { useOptionalGameState } from '../../app/context.js';
import { CONTROL_ZONES_CONFIG } from '../../config/matchModes.js';
import { getMatchObjectiveState } from '../../game/systems/matchModes.js';
import { RENDER_ORDER_TRANSLUCENT_ADDITIVE } from '../../renderer/sceneLayerOrder.js';

const ZONE_OWNER_COLORS: Readonly<Record<'blue' | 'red' | 'contested' | 'unclaimed', number>> = {
  blue: 0x4cc2ff,
  red: 0xff6f6f,
  contested: 0xf5b942,
  unclaimed: 0x9fb4cc,
};

/** Returns the 3D zone boundary ring hex color for a Control Zones owner state. */
export function getZoneOwnerColorHex(owner: Team | 'contested' | null): number {
  if (owner === 'blue') return ZONE_OWNER_COLORS.blue;
  if (owner === 'red') return ZONE_OWNER_COLORS.red;
  if (owner === 'contested') return ZONE_OWNER_COLORS.contested;
  return ZONE_OWNER_COLORS.unclaimed;
}

function findLivingFlagship(
  state: NonNullable<ReturnType<typeof useOptionalGameState>>,
  shipId: number | null,
): ShipEntity | null {
  if (shipId === null) return null;
  const entity = state.shipById?.get(shipId);
  if (entity && entity.ship && entity.ship.hp > 0) {
    return entity;
  }
  return null;
}

/**
 * Lightweight 3D indicator layer for mode-specific objectives:
 * - Control Zones: arena boundary ring at `CONTROL_ZONES_CONFIG.zoneRadius` colored by owner.
 * - Flagship Assassination: halo ring + overhead crown marker tracking each team's flagship.
 */
export function MatchObjectiveLayer(): React.ReactElement {
  const state = useOptionalGameState();
  const zoneMeshRef = useRef<Mesh | null>(null);
  const blueFlagshipGroupRef = useRef<Group | null>(null);
  const redFlagshipGroupRef = useRef<Group | null>(null);
  const blueCrownRef = useRef<Mesh | null>(null);
  const redCrownRef = useRef<Mesh | null>(null);

  const resources = useMemo(() => {
    const outerRadius = CONTROL_ZONES_CONFIG.zoneRadius;
    const innerRadius = Math.max(1, outerRadius - 6);
    const zoneGeometry = new RingGeometry(innerRadius, outerRadius, 96);
    const zoneMaterial = new MeshBasicMaterial({
      color: ZONE_OWNER_COLORS.unclaimed,
      transparent: true,
      opacity: 0.45,
      side: DoubleSide,
      depthWrite: false,
      blending: AdditiveBlending,
    });

    const flagshipRingGeometry = new RingGeometry(1.15, 1.38, 48);
    const flagshipCrownGeometry = new OctahedronGeometry(0.45, 0);

    const blueFlagshipMaterial = new MeshBasicMaterial({
      color: ZONE_OWNER_COLORS.blue,
      transparent: true,
      opacity: 0.85,
      side: DoubleSide,
      depthWrite: false,
      blending: AdditiveBlending,
    });
    const redFlagshipMaterial = new MeshBasicMaterial({
      color: ZONE_OWNER_COLORS.red,
      transparent: true,
      opacity: 0.85,
      side: DoubleSide,
      depthWrite: false,
      blending: AdditiveBlending,
    });

    return {
      zoneGeometry,
      zoneMaterial,
      flagshipRingGeometry,
      flagshipCrownGeometry,
      blueFlagshipMaterial,
      redFlagshipMaterial,
    };
  }, []);

  useEffect(() => {
    return () => {
      resources.zoneGeometry.dispose();
      resources.zoneMaterial.dispose();
      resources.flagshipRingGeometry.dispose();
      resources.flagshipCrownGeometry.dispose();
      resources.blueFlagshipMaterial.dispose();
      resources.redFlagshipMaterial.dispose();
    };
  }, [resources]);

  useFrame((_, delta) => {
    const zoneMesh = zoneMeshRef.current;
    const blueGroup = blueFlagshipGroupRef.current;
    const redGroup = redFlagshipGroupRef.current;
    if (!state) {
      if (zoneMesh) zoneMesh.visible = false;
      if (blueGroup) blueGroup.visible = false;
      if (redGroup) redGroup.visible = false;
      return;
    }

    const obj = getMatchObjectiveState(state);
    const mode = obj?.mode ?? 'annihilation';

    if (zoneMesh) {
      const showZone = mode === 'control-zones';
      zoneMesh.visible = showZone;
      if (showZone && obj) {
        resources.zoneMaterial.color.setHex(getZoneOwnerColorHex(obj.zone.owner));
      }
    }

    const showFlagships = mode === 'flagship' && Boolean(obj);
    const updateFlagshipMarker = (
      group: Group | null,
      crown: Mesh | null,
      shipId: number | null,
    ): void => {
      if (!group) return;
      if (!showFlagships) {
        group.visible = false;
        return;
      }
      const ship = findLivingFlagship(state, shipId);
      if (!ship) {
        group.visible = false;
        return;
      }
      group.visible = true;
      group.position.copy(ship.transform.position);
      const markerScale = Math.max(8, ship.transform.scale * 14);
      group.scale.setScalar(markerScale);
      if (crown) {
        crown.rotation.y += delta * 1.4;
      }
    };

    updateFlagshipMarker(blueGroup, blueCrownRef.current, obj?.flagshipIds.blue ?? null);
    updateFlagshipMarker(redGroup, redCrownRef.current, obj?.flagshipIds.red ?? null);
  });

  return (
    <group name="match-objective-layer">
      <mesh
        ref={zoneMeshRef}
        visible={false}
        rotation={[-Math.PI / 2, 0, 0]}
        geometry={resources.zoneGeometry}
        material={resources.zoneMaterial}
        renderOrder={RENDER_ORDER_TRANSLUCENT_ADDITIVE}
      />
      <group ref={blueFlagshipGroupRef} visible={false}>
        <mesh
          rotation={[-Math.PI / 2, 0, 0]}
          geometry={resources.flagshipRingGeometry}
          material={resources.blueFlagshipMaterial}
          renderOrder={RENDER_ORDER_TRANSLUCENT_ADDITIVE}
        />
        <mesh
          ref={blueCrownRef}
          position={[0, 1.5, 0]}
          geometry={resources.flagshipCrownGeometry}
          material={resources.blueFlagshipMaterial}
          renderOrder={RENDER_ORDER_TRANSLUCENT_ADDITIVE}
        />
      </group>
      <group ref={redFlagshipGroupRef} visible={false}>
        <mesh
          rotation={[-Math.PI / 2, 0, 0]}
          geometry={resources.flagshipRingGeometry}
          material={resources.redFlagshipMaterial}
          renderOrder={RENDER_ORDER_TRANSLUCENT_ADDITIVE}
        />
        <mesh
          ref={redCrownRef}
          position={[0, 1.5, 0]}
          geometry={resources.flagshipCrownGeometry}
          material={resources.redFlagshipMaterial}
          renderOrder={RENDER_ORDER_TRANSLUCENT_ADDITIVE}
        />
      </group>
    </group>
  );
}
