import { Suspense, useEffect, useMemo } from 'react';
import { useThree } from '@react-three/fiber';
import type { Fog } from 'three';
import { CELESTIAL_ENVIRONMENT, type StarLightConfig } from '../../config/environment.js';
import {
  DEFAULT_SECTOR_PRESET_ID,
  resolveSectorPreset,
  type SectorFogPreset,
  type SectorPresetId,
} from '../../config/sectorPresets.js';
import { PlanetBody } from './PlanetBody.js';
import { StarLight } from './StarLight.js';
import { StarSphere } from './StarSphere.js';
import { ParallaxBillboard } from './ParallaxBillboard.js';
import { Skysphere } from './Skysphere.js';

function applySceneFogPreset(fog: unknown, fogPreset: SectorFogPreset): void {
  if (!fog || typeof fog !== 'object') return;
  const target = fog as Partial<Fog>;
  if (target.color && typeof target.color.set === 'function') {
    target.color.set(fogPreset.color);
  }
  if ('near' in target) {
    target.near = fogPreset.near;
  }
  if ('far' in target) {
    target.far = fogPreset.far;
  }
}

export interface CelestialEnvironmentProps {
  /** Active sector visual preset (defaults to `'blue-nebula'`). */
  sectorPreset?: SectorPresetId;
}

export function CelestialEnvironment({
  sectorPreset = DEFAULT_SECTOR_PRESET_ID,
}: CelestialEnvironmentProps): React.ReactElement {
  const { starLight, skysphere, starDisk, planets, parallaxBillboards, features } =
    CELESTIAL_ENVIRONMENT;
  const preset = useMemo(() => resolveSectorPreset(sectorPreset), [sectorPreset]);

  const effectiveStarLight = useMemo<StarLightConfig>(
    () => ({
      ...starLight,
      color: preset.lighting.keyColor,
      intensity: preset.lighting.keyIntensity,
      fillColor: preset.lighting.rimColor,
      fillIntensity: preset.lighting.rimIntensity,
      ambientColor: preset.lighting.ambientColor,
      ambientIntensity: preset.lighting.ambientIntensity,
    }),
    [starLight, preset],
  );

  const effectiveStarSize =
    starDisk?.size !== undefined ? starDisk.size * preset.star.scale : undefined;

  const threeState = useThree();
  const scene = threeState?.scene;

  useEffect(() => {
    applySceneFogPreset(scene?.fog, preset.fog);
  }, [scene, preset.fog]);

  return (
    <group>
      {/* Skysphere renders first to ensure it's behind everything else */}
      {features?.skysphere !== false && skysphere && (
        <Suspense fallback={null}>
          <Skysphere
            textureKey={skysphere.textureKey}
            radius={skysphere.radius}
            opacity={skysphere.opacity}
            color={preset.nebula.tint}
          />
        </Suspense>
      )}
      <StarLight config={effectiveStarLight}>
        {features?.starDisk !== false && (
          // StarSphere replaces the old StarDisk billboard. It is parented
          // under StarLight so it can use the StarLight config to compute
          // its local offset and orientation. Pass through the global
          // starDisk appearance settings so the two implementations stay
          // visually consistent.
          <StarSphere
            key={'StarSphere'}
            config={effectiveStarLight}
            enabled={true}
            size={effectiveStarSize}
            opacity={starDisk?.opacity}
            distanceMultiplier={starDisk?.distanceMultiplier}
            haze={starDisk?.haze}
            boundary={starDisk?.boundary}
            depthCoreRadius={starDisk?.depthCoreRadius}
          />
        )}
      </StarLight>
      <Suspense fallback={null}>
        {(typeof window === 'undefined' ||
          !window.location.search.includes('copilot_hide_planets=1')) &&
          planets.map((planet) => <PlanetBody key={planet.id} config={planet} />)}
      </Suspense>
      {features?.parallaxBillboards !== false && parallaxBillboards && (
        <>
          {parallaxBillboards.map((billboard) => (
            <ParallaxBillboard
              key={billboard.id}
              position={billboard.position}
              size={billboard.size}
              color={billboard.color}
              opacity={billboard.opacity}
              parallaxFactor={billboard.parallaxFactor}
              enabled={true}
            />
          ))}
        </>
      )}
    </group>
  );
}
