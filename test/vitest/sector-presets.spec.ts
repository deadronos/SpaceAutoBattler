// @vitest-environment happy-dom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { cleanup, render } from '@testing-library/react';
import { CELESTIAL_ENVIRONMENT } from '../../src/config/environment.js';
import {
  DEFAULT_SECTOR_PRESET_ID,
  isSectorPresetId,
  readInitialSectorPreset,
  resolveSectorPreset,
  SECTOR_PRESET_LIST,
  SECTOR_PRESETS,
  type SectorPresetId,
} from '../../src/config/sectorPresets.js';
import { FOG_DEFAULTS } from '../../src/game/config/world.js';

const starLightCalls = vi.hoisted(() => [] as Array<Record<string, unknown>>);
const starSphereCalls = vi.hoisted(() => [] as Array<Record<string, unknown>>);
const skysphereCalls = vi.hoisted(() => [] as Array<Record<string, unknown>>);
const mockFog = vi.hoisted(() => ({
  color: {
    hex: '#02030b',
    set(value: string) {
      this.hex = value;
    },
  },
  near: 6400,
  far: 80000,
}));

vi.mock('@react-three/fiber', () => ({
  useThree: () => ({
    scene: { fog: mockFog },
  }),
}));

vi.mock('../../src/components/environment/StarLight.js', () => ({
  StarLight: (props: { config: unknown; children?: React.ReactNode }) => {
    starLightCalls.push(props as unknown as Record<string, unknown>);
    return React.createElement(React.Fragment, null, props.children);
  },
}));

vi.mock('../../src/components/environment/StarSphere.js', () => ({
  StarSphere: (props: Record<string, unknown>) => {
    starSphereCalls.push(props);
    return null;
  },
}));

vi.mock('../../src/components/environment/Skysphere.js', () => ({
  Skysphere: (props: Record<string, unknown>) => {
    skysphereCalls.push(props);
    return null;
  },
}));

vi.mock('../../src/components/environment/PlanetBody.js', () => ({
  PlanetBody: () => null,
}));

vi.mock('../../src/components/environment/ParallaxBillboard.js', () => ({
  ParallaxBillboard: () => null,
}));

import { CelestialEnvironment } from '../../src/components/environment/CelestialEnvironment.js';

const EXPECTED_IDS: readonly SectorPresetId[] = [
  'blue-nebula',
  'binary-red-giant',
  'gas-giant-shadow',
  'asteroid-belt',
];

const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i;

describe('sectorPresets config', () => {
  const originalSearch = window.location.search;

  afterEach(() => {
    window.history.replaceState(null, '', originalSearch || '/');
    vi.restoreAllMocks();
  });

  it('defines all 4 curated presets in SECTOR_PRESETS and SECTOR_PRESET_LIST', () => {
    expect(DEFAULT_SECTOR_PRESET_ID).toBe('blue-nebula');
    expect(Object.keys(SECTOR_PRESETS)).toEqual(EXPECTED_IDS);
    expect(SECTOR_PRESET_LIST.map((preset) => preset.id)).toEqual(EXPECTED_IDS);

    for (const preset of SECTOR_PRESET_LIST) {
      expect(preset.label.length).toBeGreaterThan(0);
      expect(preset.description.length).toBeGreaterThan(0);
      expect(preset.lighting.keyColor).toMatch(HEX_COLOR_RE);
      expect(preset.lighting.rimColor).toMatch(HEX_COLOR_RE);
      expect(preset.lighting.ambientColor).toMatch(HEX_COLOR_RE);
      expect(preset.lighting.keyIntensity).toBeGreaterThan(0);
      expect(preset.lighting.rimIntensity).toBeGreaterThanOrEqual(0);
      expect(preset.lighting.ambientIntensity).toBeGreaterThan(0);
      expect(preset.fog.color).toMatch(HEX_COLOR_RE);
      expect(preset.fog.near).toBeGreaterThan(0);
      expect(preset.fog.far).toBeGreaterThan(preset.fog.near);
      expect(preset.star.tint).toMatch(HEX_COLOR_RE);
      expect(preset.star.scale).toBeGreaterThan(0);
      expect(preset.nebula.tint).toMatch(HEX_COLOR_RE);
    }

    const distinctFogColors = new Set(SECTOR_PRESET_LIST.map((preset) => preset.fog.color));
    expect(distinctFogColors.size).toBe(4);
  });

  it('preserves default lighting, fog, star, and nebula invariants on blue-nebula', () => {
    const preset = SECTOR_PRESETS['blue-nebula'];
    const defaultStarLight = CELESTIAL_ENVIRONMENT.starLight;

    expect(preset.lighting.keyColor).toBe(defaultStarLight.color);
    expect(preset.lighting.keyIntensity).toBe(defaultStarLight.intensity);
    expect(preset.lighting.rimColor).toBe(defaultStarLight.fillColor);
    expect(preset.lighting.rimIntensity).toBe(defaultStarLight.fillIntensity);
    expect(preset.lighting.ambientColor).toBe(defaultStarLight.ambientColor);
    expect(preset.lighting.ambientIntensity).toBe(defaultStarLight.ambientIntensity);

    expect(preset.fog.color).toBe(FOG_DEFAULTS[0]);
    expect(preset.fog.near).toBe(FOG_DEFAULTS[1]);
    expect(preset.fog.far).toBe(FOG_DEFAULTS[2]);

    expect(preset.star.scale).toBe(1.0);
    expect(preset.nebula.tint).toBe('#ffffff');
  });

  it('resolves known ids and falls back to blue-nebula for invalid inputs', () => {
    for (const id of EXPECTED_IDS) {
      expect(isSectorPresetId(id)).toBe(true);
      expect(resolveSectorPreset(id)).toBe(SECTOR_PRESETS[id]);
    }

    expect(resolveSectorPreset('  BINARY-RED-GIANT ')).toBe(SECTOR_PRESETS['binary-red-giant']);
    expect(isSectorPresetId('unknown-sector')).toBe(false);
    expect(isSectorPresetId(null)).toBe(false);

    expect(resolveSectorPreset(undefined)).toBe(SECTOR_PRESETS['blue-nebula']);
    expect(resolveSectorPreset(null)).toBe(SECTOR_PRESETS['blue-nebula']);
    expect(resolveSectorPreset('')).toBe(SECTOR_PRESETS['blue-nebula']);
    expect(resolveSectorPreset('non-existent')).toBe(SECTOR_PRESETS['blue-nebula']);
  });

  it('parses ?sector= query parameter safely with fallback to blue-nebula', () => {
    window.history.replaceState(null, '', '/?sector=gas-giant-shadow');
    expect(readInitialSectorPreset()).toBe('gas-giant-shadow');

    window.history.replaceState(null, '', '/?sector=asteroid-belt');
    expect(readInitialSectorPreset()).toBe('asteroid-belt');

    window.history.replaceState(null, '', '/?sector=invalid-preset');
    expect(readInitialSectorPreset()).toBe('blue-nebula');

    window.history.replaceState(null, '', '/');
    expect(readInitialSectorPreset()).toBe('blue-nebula');
  });
});

describe('CelestialEnvironment sectorPreset prop', () => {
  beforeEach(() => {
    starLightCalls.length = 0;
    starSphereCalls.length = 0;
    skysphereCalls.length = 0;
    mockFog.color.set(FOG_DEFAULTS[0]);
    mockFog.near = FOG_DEFAULTS[1];
    mockFog.far = FOG_DEFAULTS[2];
  });

  afterEach(() => {
    cleanup();
  });

  it('applies default blue-nebula lighting, fog, star scale, and nebula tint when omitted', () => {
    render(React.createElement(CelestialEnvironment));

    expect(starLightCalls).toHaveLength(1);
    const starLightConfig = starLightCalls[0]!.config as typeof CELESTIAL_ENVIRONMENT.starLight;
    expect(starLightConfig.color).toBe(CELESTIAL_ENVIRONMENT.starLight.color);
    expect(starLightConfig.intensity).toBe(CELESTIAL_ENVIRONMENT.starLight.intensity);
    expect(starLightConfig.fillColor).toBe(CELESTIAL_ENVIRONMENT.starLight.fillColor);
    expect(starLightConfig.ambientColor).toBe(CELESTIAL_ENVIRONMENT.starLight.ambientColor);

    expect(starSphereCalls[0]!.size).toBe(CELESTIAL_ENVIRONMENT.starDisk?.size);
    expect(skysphereCalls[0]!.color).toBe('#ffffff');
    expect(mockFog.color.hex).toBe(FOG_DEFAULTS[0]);
    expect(mockFog.near).toBe(FOG_DEFAULTS[1]);
    expect(mockFog.far).toBe(FOG_DEFAULTS[2]);
  });

  it('applies preset overrides for binary-red-giant', () => {
    const redGiant = SECTOR_PRESETS['binary-red-giant'];
    render(React.createElement(CelestialEnvironment, { sectorPreset: 'binary-red-giant' }));

    const starLightConfig = starLightCalls[0]!.config as typeof CELESTIAL_ENVIRONMENT.starLight;
    expect(starLightConfig.color).toBe(redGiant.lighting.keyColor);
    expect(starLightConfig.intensity).toBe(redGiant.lighting.keyIntensity);
    expect(starLightConfig.fillColor).toBe(redGiant.lighting.rimColor);
    expect(starLightConfig.fillIntensity).toBe(redGiant.lighting.rimIntensity);
    expect(starLightConfig.ambientColor).toBe(redGiant.lighting.ambientColor);
    expect(starLightConfig.ambientIntensity).toBe(redGiant.lighting.ambientIntensity);

    expect(starSphereCalls[0]!.size).toBe(
      (CELESTIAL_ENVIRONMENT.starDisk?.size ?? 8500) * redGiant.star.scale,
    );
    expect(skysphereCalls[0]!.color).toBe(redGiant.nebula.tint);
    expect(mockFog.color.hex).toBe(redGiant.fog.color);
    expect(mockFog.near).toBe(redGiant.fog.near);
    expect(mockFog.far).toBe(redGiant.fog.far);
  });
});
