import { FOG_DEFAULTS, WORLD_SIZE } from '../game/config/world.js';
import { readQueryParam } from '../utils/queryParams.js';
import { CELESTIAL_ENVIRONMENT } from './environment.js';

/**
 * Identifier for curated sector environment presets.
 *
 * Purely visual/renderer configuration: never affects simulation determinism
 * or `GameState`.
 */
export type SectorPresetId =
  | 'blue-nebula'
  | 'binary-red-giant'
  | 'gas-giant-shadow'
  | 'asteroid-belt';

export interface SectorLightingPreset {
  keyColor: string;
  keyIntensity: number;
  rimColor: string;
  rimIntensity: number;
  ambientColor: string;
  ambientIntensity: number;
}

export interface SectorFogPreset {
  color: string;
  near: number;
  far: number;
}

export interface SectorStarPreset {
  tint: string;
  scale: number;
}

export interface SectorNebulaPreset {
  tint: string;
}

export interface SectorPresetConfig {
  id: SectorPresetId;
  label: string;
  description: string;
  lighting: SectorLightingPreset;
  fog: SectorFogPreset;
  star: SectorStarPreset;
  nebula: SectorNebulaPreset;
}

export const DEFAULT_SECTOR_PRESET_ID: SectorPresetId = 'blue-nebula';

const DEFAULT_STAR_LIGHT = CELESTIAL_ENVIRONMENT.starLight;

export const SECTOR_PRESETS: Record<SectorPresetId, SectorPresetConfig> = {
  'blue-nebula': {
    id: 'blue-nebula',
    label: 'Blue Nebula',
    description:
      'Standard deep-space sector bathed in cool azure nebula light and a golden main-sequence star.',
    lighting: {
      keyColor: DEFAULT_STAR_LIGHT.color,
      keyIntensity: DEFAULT_STAR_LIGHT.intensity,
      rimColor: DEFAULT_STAR_LIGHT.fillColor ?? '#5c82cc',
      rimIntensity: DEFAULT_STAR_LIGHT.fillIntensity ?? 0.3,
      ambientColor: DEFAULT_STAR_LIGHT.ambientColor ?? '#1b2240',
      ambientIntensity: DEFAULT_STAR_LIGHT.ambientIntensity ?? 0.55,
    },
    fog: {
      color: FOG_DEFAULTS[0],
      near: FOG_DEFAULTS[1],
      far: FOG_DEFAULTS[2],
    },
    star: {
      tint: DEFAULT_STAR_LIGHT.color,
      scale: 1.0,
    },
    nebula: {
      tint: '#ffffff',
    },
  },
  'binary-red-giant': {
    id: 'binary-red-giant',
    label: 'Binary Red Giant',
    description: 'Crimson supergiant glare paired with a hot blue-white companion rim light.',
    lighting: {
      keyColor: '#ff784f',
      keyIntensity: 1.35,
      rimColor: '#6aa8ff',
      rimIntensity: 0.42,
      ambientColor: '#2a141c',
      ambientIntensity: 0.6,
    },
    fog: {
      color: '#120509',
      near: WORLD_SIZE * 0.65,
      far: WORLD_SIZE * 8.5,
    },
    star: {
      tint: '#ff6b42',
      scale: 1.35,
    },
    nebula: {
      tint: '#d98070',
    },
  },
  'gas-giant-shadow': {
    id: 'gas-giant-shadow',
    label: 'Gas Giant Shadow',
    description:
      'Eclipsed orbital corridor with cold indigo twilight and stark terminator contrast.',
    lighting: {
      keyColor: '#b8cfff',
      keyIntensity: 0.95,
      rimColor: '#4866a8',
      rimIntensity: 0.38,
      ambientColor: '#0f162b',
      ambientIntensity: 0.45,
    },
    fog: {
      color: '#030612',
      near: WORLD_SIZE * 0.55,
      far: WORLD_SIZE * 7.5,
    },
    star: {
      tint: '#c8dcff',
      scale: 0.78,
    },
    nebula: {
      tint: '#7a96cc',
    },
  },
  'asteroid-belt': {
    id: 'asteroid-belt',
    label: 'Asteroid Belt',
    description:
      'Dusty amber mineral expanse with dense scattering haze and warm reflected rim light.',
    lighting: {
      keyColor: '#ffcf86',
      keyIntensity: 1.15,
      rimColor: '#997856',
      rimIntensity: 0.34,
      ambientColor: '#261e16',
      ambientIntensity: 0.58,
    },
    fog: {
      color: '#0e0a06',
      near: WORLD_SIZE * 0.5,
      far: WORLD_SIZE * 6.5,
    },
    star: {
      tint: '#ffd89c',
      scale: 0.95,
    },
    nebula: {
      tint: '#ccb08a',
    },
  },
};

export const SECTOR_PRESET_LIST: readonly SectorPresetConfig[] = [
  SECTOR_PRESETS['blue-nebula'],
  SECTOR_PRESETS['binary-red-giant'],
  SECTOR_PRESETS['gas-giant-shadow'],
  SECTOR_PRESETS['asteroid-belt'],
];

/** Type guard checking whether a value is a known `SectorPresetId`. */
export function isSectorPresetId(value: unknown): value is SectorPresetId {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(SECTOR_PRESETS, value);
}

/**
 * Resolves a sector preset config by id, falling back to `DEFAULT_SECTOR_PRESET_ID`
 * (`'blue-nebula'`) when omitted or unrecognized.
 */
export function resolveSectorPreset(id?: string | null): SectorPresetConfig {
  if (typeof id === 'string') {
    const normalized = id.trim().toLowerCase();
    if (isSectorPresetId(normalized)) {
      return SECTOR_PRESETS[normalized];
    }
  }
  return SECTOR_PRESETS[DEFAULT_SECTOR_PRESET_ID];
}

/**
 * Reads the initial sector preset from `?sector=...`, safely falling back to
 * `'blue-nebula'` when absent, malformed, or unrecognized.
 */
export function readInitialSectorPreset(): SectorPresetId {
  const raw = readQueryParam('sector');
  return resolveSectorPreset(raw).id;
}
