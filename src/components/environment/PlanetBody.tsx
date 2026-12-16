import { memo, useMemo, useRef } from 'react';
import type { Group } from 'three';
import { Color, Euler, Quaternion, Vector3 } from 'three';
import { useFrame } from '@react-three/fiber';
import { useOptionalGameState } from '../../app/context.js';
import { usePlanetTexture } from '../../hooks/usePlanetTexture.js';
import { usePrefersReducedMotion } from '../../hooks/usePrefersReducedMotion.js';
import type { PlanetBodyConfig } from '../../config/environment.js';
import {
  PLANET_GEOMETRY_SEGMENTS,
  CELESTIAL_ENVIRONMENT,
  PLANET_ATMOSPHERE_SHELL_SCALE,
} from '../../config/environment.js';
import { PlanetRings } from './PlanetRings.js';
import { PlanetRimShell } from './PlanetRimShell.js';
import { PlanetAtmosphere } from './PlanetAtmosphere.js';
import { GasGiantSurface } from './GasGiantSurface.js';

interface PlanetBodyProps {
  config: PlanetBodyConfig;
}

export const PlanetBody = memo(function PlanetBody({
  config,
}: PlanetBodyProps): React.ReactElement {
  const groupRef = useRef<Group>(null);
  const state = useOptionalGameState();
  const reducedMotion = usePrefersReducedMotion();
  const { texture, fallbackColor, error } = usePlanetTexture(config.textureKey);

  const tiltQuat = useMemo(() => {
    if (!config.tilt) {
      return new Quaternion();
    }
    return new Quaternion().setFromEuler(
      new Euler(config.tilt.x, config.tilt.y, config.tilt.z, 'XYZ'),
    );
  }, [config.tilt]);

  const rotationAxis = useMemo(() => {
    if (!config.rotation) {
      return null;
    }
    return new Vector3(
      config.rotation.axis.x,
      config.rotation.axis.y,
      config.rotation.axis.z,
    ).normalize();
  }, [config.rotation]);

  const workingQuat = useMemo(() => new Quaternion(), []);
  const spinQuat = useMemo(() => new Quaternion(), []);

  useFrame(() => {
    const group = groupRef.current;
    if (!group) {
      return;
    }

    workingQuat.copy(tiltQuat);

    // WCAG 2.3.3: when reduced motion is requested, skip the spin block so
    // only the static tilt is applied. The sim-time source is unchanged.
    if (config.rotation && rotationAxis && !reducedMotion) {
      const sim = state?.simulation;
      const elapsed = sim ? sim.lastTickStart + sim.alpha * sim.step : 0;
      const angle = (config.rotation.offset ?? 0) + elapsed * config.rotation.speed;
      spinQuat.setFromAxisAngle(rotationAxis, angle);
      workingQuat.multiply(spinQuat);
    }

    group.quaternion.copy(workingQuat);
  });

  const emissiveColor = useMemo(
    () => new Color(fallbackColor).multiplyScalar(1.2),
    [fallbackColor],
  );
  const emissiveIntensity = config.emissiveBoost ?? 0.05;
  const useRimGlow =
    CELESTIAL_ENVIRONMENT.features?.planetRims !== false && (config.rimStrength ?? 0) > 0;
  // Atmosphere shell is gated by the global feature flag and the per-planet
  // strength; strength 0 disables it for that planet only.
  const useAtmosphere =
    CELESTIAL_ENVIRONMENT.features?.planetAtmosphere !== false &&
    (config.atmosphereStrength ?? 0) > 0;
  const useRings = CELESTIAL_ENVIRONMENT.features?.planetRings !== false && Boolean(config.rings);

  if (error) {
    console.warn(
      '[PlanetBody] Unknown planet texture key',
      { id: config.id, textureKey: config.textureKey },
      error,
    );
  }

  return (
    <group ref={groupRef} position={[config.position.x, config.position.y, config.position.z]}>
      <mesh>
        <sphereGeometry
          args={[config.radius, PLANET_GEOMETRY_SEGMENTS.width, PLANET_GEOMETRY_SEGMENTS.height]}
        />
        {config.surfaceShader === 'gasGiant' ? (
          <GasGiantSurface
            groupRef={groupRef}
            texture={texture}
            fallbackColor={fallbackColor}
            lightDir={CELESTIAL_ENVIRONMENT.starLight.direction}
            lightColor={CELESTIAL_ENVIRONMENT.starLight.color}
            ambientColor={CELESTIAL_ENVIRONMENT.starLight.ambientColor ?? '#1b2240'}
            atmosphereColor={config.atmosphereColor ?? '#ffb870'}
            ringInnerRadius={config.rings?.innerRadius}
            ringOuterRadius={config.rings?.outerRadius}
          />
        ) : (
          <meshStandardMaterial
            attach="material"
            map={texture ?? undefined}
            color={texture ? undefined : fallbackColor}
            metalness={0}
            roughness={0.85}
            emissive={emissiveColor}
            emissiveIntensity={texture ? emissiveIntensity : emissiveIntensity * 0.5}
            envMapIntensity={0.15}
            fog={false}
          />
        )}
      </mesh>
      {useRimGlow && (
        <mesh castShadow={false} receiveShadow={false} renderOrder={5}>
          <sphereGeometry
            args={[
              config.radius * 1.015,
              PLANET_GEOMETRY_SEGMENTS.width,
              PLANET_GEOMETRY_SEGMENTS.height,
            ]}
          />
          <PlanetRimShell
            radius={config.radius * 1.015}
            rimStrength={config.rimStrength ?? 0}
            rimColor={config.rimColor ?? '#ffffff'}
          />
        </mesh>
      )}
      {useAtmosphere && (
        <mesh castShadow={false} receiveShadow={false} renderOrder={4}>
          <sphereGeometry
            args={[
              config.radius * PLANET_ATMOSPHERE_SHELL_SCALE,
              PLANET_GEOMETRY_SEGMENTS.width,
              PLANET_GEOMETRY_SEGMENTS.height,
            ]}
          />
          <PlanetAtmosphere
            strength={config.atmosphereStrength ?? 0}
            color={config.atmosphereColor ?? '#7fb2ff'}
            falloff={config.atmosphereFalloff ?? 3.0}
            lightDir={CELESTIAL_ENVIRONMENT.starLight.direction}
          />
        </mesh>
      )}
      {useRings && config.rings && (
        <PlanetRings
          innerRadius={config.rings.innerRadius}
          outerRadius={config.rings.outerRadius}
          color={config.rings.color}
          opacity={config.rings.opacity}
          rotationSpeed={config.rings.rotationSpeed}
          brightness={config.rings.brightness}
          fresnelStrength={config.rings.fresnelStrength}
          tintColor={config.rings.tintColor}
          tintMix={config.rings.tintMix}
          bloomOnly={config.rings.bloomOnly}
          // Procedural banding passed through from config
          bandFrequency={config.rings.bandFrequency}
          bandStrength={config.rings.bandStrength}
          bandNoiseScale={config.rings.bandNoiseScale}
          bandDarkness={config.rings.bandDarkness}
          // Planet shadowing inputs
          planetCenter={config.position}
          planetRadius={config.radius}
          shadowStrength={config.rings.shadowStrength}
          // penumbra expressed as normalized fraction of planet radius
          penumbra={config.rings.penumbra}
          // Pass the global star direction so the ring shadow faces away from the star
          lightDir={CELESTIAL_ENVIRONMENT.starLight.direction}
          enabled={true}
        />
      )}
    </group>
  );
});
