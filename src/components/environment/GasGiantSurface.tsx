import { useEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import { Matrix4, type Group, type Texture } from 'three';
import type { RefObject } from 'react';
import gasGiantVertexShader from '../../renderer/shaders/gasGiant.vertex.glsl';
import gasGiantFragmentShader from '../../renderer/shaders/gasGiant.fragment.glsl';
import { createGlslMaterial } from '../../renderer/materials/createGlslMaterial.js';
import { colorFromConfig } from '../../utils/color.js';

export interface GasGiantSurfaceProps {
  groupRef: RefObject<Group | null>;
  texture: Texture | null;
  fallbackColor: string;
  lightDir: { x: number; y: number; z: number };
  lightColor: string;
  ambientColor: string;
  atmosphereColor: string;
  ringInnerRadius?: number;
  ringOuterRadius?: number;
}

/**
 * Physically inspired Gas Giant cloud-deck material with Lommel-Seeliger
 * scattering, sunset terminator wrap, and analytical ring-shadow projection.
 */
export function GasGiantSurface({
  groupRef,
  texture,
  fallbackColor,
  lightDir,
  lightColor,
  ambientColor,
  atmosphereColor,
  ringInnerRadius = 0,
  ringOuterRadius = 0,
}: GasGiantSurfaceProps): React.ReactElement {
  const { x: lx, y: ly, z: lz } = lightDir;
  const hasRings = ringOuterRadius > ringInnerRadius && ringInnerRadius > 0 ? 1 : 0;

  const material = useMemo(() => {
    return createGlslMaterial({
      name: 'GasGiantSurfaceMaterial',
      uniforms: {
        uMap: { value: texture },
        uHasMap: { value: texture ? 1.0 : 0.0 },
        uFallbackColor: { value: colorFromConfig(fallbackColor) },
        uLightDir: { value: [lx, ly, lz] },
        uLightColor: { value: colorFromConfig(lightColor) },
        uAmbientColor: { value: colorFromConfig(ambientColor) },
        uAtmosphereColor: { value: colorFromConfig(atmosphereColor) },
        uRingInnerRadius: { value: ringInnerRadius },
        uRingOuterRadius: { value: ringOuterRadius },
        uHasRings: { value: hasRings },
        uInvPlanetMatrix: { value: new Matrix4() },
      },
      vertexShader: gasGiantVertexShader,
      fragmentShader: gasGiantFragmentShader,
      prependCommonGlsl: false,
      transparent: false,
      depthWrite: true,
      depthTest: true,
      fog: false,
    });
  }, [
    texture,
    fallbackColor,
    lx,
    ly,
    lz,
    lightColor,
    ambientColor,
    atmosphereColor,
    ringInnerRadius,
    ringOuterRadius,
    hasRings,
  ]);

  useEffect(() => {
    return () => {
      material.dispose();
    };
  }, [material]);

  // Keep uInvPlanetMatrix synced to the planet's live tilted/rotating matrix
  // with zero per-frame allocations.
  useFrame(() => {
    const group = groupRef.current;
    const invUniform = material.uniforms.uInvPlanetMatrix;
    if (!group || !invUniform) return;
    (invUniform.value as Matrix4).copy(group.matrixWorld).invert();
  });

  return <primitive object={material} attach="material" />;
}
