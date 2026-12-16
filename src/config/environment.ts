import type { PlanetTextureKey } from '../assets/planets.js';
import type { SkyspherTextureKey } from '../assets/skysphere.js';

export interface PlanetBodyConfig {
  id: string;
  textureKey: PlanetTextureKey;
  /** Sphere radius in world units. */
  radius: number;
  /** Planet position in world coordinates. */
  position: { x: number; y: number; z: number };
  /** Optional axial tilt (Euler radians) applied before rotation. */
  tilt?: { x: number; y: number; z: number };
  /** Optional self-rotation definition; time-driven for determinism. */
  rotation?: {
    /** Normalized axis to rotate around. */
    axis: { x: number; y: number; z: number };
    /** Angular speed in radians per simulated second. */
    speed: number;
    /** Initial offset angle in radians (applied at t=0). */
    offset?: number;
  };
  /** Optional custom procedural surface shader (defaults to MeshStandardMaterial). */
  surfaceShader?: 'gasGiant';
  /** Optional emissive boost multiplier derived from texture average. */
  emissiveBoost?: number;
  /** Optional rim-light strength scalar when shader enhancement is enabled. */
  rimStrength?: number;
  /** Optional rim glow color for fresnel effect. */
  rimColor?: string;
  /** Optional atmosphere shell strength (0 disables the atmosphere for this planet). */
  atmosphereStrength?: number;
  /** Optional atmosphere glow color. */
  atmosphereColor?: string;
  /** Optional fresnel falloff exponent for the atmosphere limb glow. */
  atmosphereFalloff?: number;
  /** Optional ring system configuration. */
  rings?: {
    innerRadius: number;
    outerRadius: number;
    color?: string;
    opacity?: number;
    rotationSpeed?: number;
    /** Brightness multiplier applied to the ring base color (artist tweak). */
    brightness?: number;
    /** Fresnel highlight strength to control view-dependent rim brightness. */
    fresnelStrength?: number;
    /** Optional tint color to bias the ring toward a specific hue (e.g., blue-white). */
    tintColor?: string;
    /** Optional tint mix factor (0..1). If unspecified, the renderer will pick a conservative default when postprocessing is off. */
    tintMix?: number;
    /** If true, this ring should be rendered only via bloom (artist opt-in). When set the renderer/bloom manager will be allowed to use bloom-only routing for the material. */
    bloomOnly?: boolean;
    /** Procedural banding frequency (controls number of visible narrow bands). Higher = more bands. */
    bandFrequency?: number;
    /** Strength of banding contrast (0..1). */
    bandStrength?: number;
    /** Scale used for subtle positional jitter/irregularity of bands. */
    bandNoiseScale?: number;
    /** How much darker bands are compared to base (0..1). */
    bandDarkness?: number;
    /** Strength of planet shadowing on the ring (0=no shadow, 1=full shadow). */
    shadowStrength?: number;
    /** Soft penumbra size as a fraction of planet radius (0..1). Controls how wide the soft shadow edge is. */
    penumbra?: number;
  };
}

export interface StarLightConfig {
  /** Hex color string applied to the key directional light. */
  color: string;
  /** Light intensity (Three.js units). */
  intensity: number;
  /** Normalized direction vector pointing from origin toward the light. */
  direction: { x: number; y: number; z: number };
  /** Distance multiplier for placing the light from origin along -direction. */
  distance: number;
  /** Optional ambient fill color for low-frequency sky lighting. */
  ambientColor?: string;
  /** Optional ambient intensity multiplier. */
  ambientIntensity?: number;
  /** Optional cool fill/rim directional light color from the opposite side. */
  fillColor?: string;
  /** Optional cool fill/rim directional light intensity. */
  fillIntensity?: number;
  /** Optional IBL environment intensity for metallic/PBR reflections. */
  environmentIntensity?: number;
}

export interface SkysphereConfig {
  /** Texture key for the skysphere background */
  textureKey: SkyspherTextureKey;
  /** Radius of the skysphere in world units */
  radius?: number;
  /** Overall opacity of the skysphere */
  opacity?: number;
}

export interface StarDiskHazeConfig {
  /** Strength of the haze taper (0 disables taper, 1 removes rim haze entirely). */
  taperStrength?: number;
  /** Facing cosine threshold below which the haze begins to fade out. */
  edgeFadeThreshold?: number;
  /** Exponent applied to the smoothstep controlling how aggressively the haze collapses. */
  edgeExponent?: number;
}

export interface StarDiskBoundaryConfig {
  /** Normalized radius (0-1) where boundary feathering begins. */
  featherStart?: number;
  /** Exponent controlling falloff steepness near the rim. */
  featherExponent?: number;
  /** Minimum alpha multiplier preserved at the rim. */
  alphaFloor?: number;
}

export interface StarDiskConfig {
  /** Billboard radius in world units; higher values make the sun larger on screen. */
  size?: number;
  /** Final alpha multiplier applied after shader calculations. */
  opacity?: number;
  /** Offsets the disk away from the light based on StarLight.distance (keeps parallax consistent). */
  distanceMultiplier?: number;
  /** Optional haze taper controls for rim falloff. */
  haze?: StarDiskHazeConfig;
  /** Optional boundary feather configuration for alpha roll-off. */
  boundary?: StarDiskBoundaryConfig;
  /** Normalized (0..1) radius to define an opaque core for depth pre-pass. */
  depthCoreRadius?: number;
}

export interface CelestialEnvironmentConfig {
  planets: PlanetBodyConfig[];
  starLight: StarLightConfig;
  /** Optional skysphere configuration for 360-degree background */
  skysphere?: SkysphereConfig;
  /** Optional star disk appearance settings (size in world units, opacity, and distance multiplier) */
  starDisk?: StarDiskConfig;
  /** Optional parallax billboards for distant objects */
  parallaxBillboards?: Array<{
    id: string;
    position: [number, number, number];
    size: number;
    color?: string;
    opacity?: number;
    parallaxFactor?: number;
  }>;
  /** Feature toggles for safe enable/disable */
  features?: {
    skysphere?: boolean;
    starDisk?: boolean;
    planetRims?: boolean;
    planetRings?: boolean;
    planetAtmosphere?: boolean;
    parallaxBillboards?: boolean;
  };
}

export const CELESTIAL_ENVIRONMENT: CelestialEnvironmentConfig = {
  starLight: {
    color: '#ffd68a',
    intensity: 1.35,
    // Three-quarter side-lighting (star in upper-right sky) so planets show a
    // sunlit terminator + ring shadow and foreground ships catch crisp key light.
    direction: { x: -0.78, y: -0.24, z: 0.578 },
    distance: 36000,
    ambientColor: '#1b2240',
    ambientIntensity: 0.5,
    fillColor: '#668fd9',
    fillIntensity: 0.36,
    environmentIntensity: 0.48,
  },
  skysphere: {
    textureKey: 'richBlueNebulae',
    radius: 45000, // Larger than star light distance to ensure it's behind everything
    opacity: 1.0,
  },
  planets: [
    {
      id: 'gasGiantPrime',
      textureKey: 'gasGiant12',
      surfaceShader: 'gasGiant',
      radius: 2600,
      position: { x: -6800, y: 850, z: -11800 },
      // ~24 deg Saturn-like axial tilt so the ring plane opens cleanly in default view.
      tilt: { x: 0.42, y: 0.35, z: -0.18 },
      rotation: {
        axis: { x: 0, y: 1, z: 0 },
        speed: 0.012,
        offset: 0.6,
      },
      emissiveBoost: 0.005,
      rimStrength: 0,
      rimColor: '#ffba66',
      atmosphereStrength: 0.55,
      atmosphereColor: '#ffc480',
      atmosphereFalloff: 2.6,
      rings: {
        // Saturn-like proportions: 1.25 Rp inner to 2.27 Rp outer.
        innerRadius: 3250,
        outerRadius: 5900,
        // Warm icy-silicate neutral so sunlit ring bands read clearly under key light.
        color: '#c4b8a6',
        opacity: 0.9,
        rotationSpeed: 0.001,
        brightness: 1.0,
        fresnelStrength: 0.5,
        tintColor: '#dfd6c8',
        tintMix: 0.2,
        bloomOnly: false,
        bandFrequency: 48.0,
        bandStrength: 0.72,
        bandNoiseScale: 0.65,
        bandDarkness: 0.52,
        shadowStrength: 0.94,
        penumbra: 0.05,
      },
    },
    {
      id: 'iceCompanion',
      textureKey: 'icePlanet1',
      radius: 520,
      position: { x: 3400, y: -1400, z: -9600 },
      tilt: { x: 0.22, y: -0.15, z: 0 },
      rotation: {
        axis: { x: 0, y: 1, z: 0 },
        speed: 0.008,
        offset: -0.4,
      },
      emissiveBoost: 0.0005,
      rimStrength: 0.22,
      rimColor: '#aaccff',
      atmosphereStrength: 0.42,
      atmosphereColor: '#9fd0ff',
      atmosphereFalloff: 3.2,
    },
  ],
  parallaxBillboards: [
    {
      id: 'distantStar1',
      position: [8000, 2000, -12000],
      size: 600,
      color: '#ffddaa',
      opacity: 0.3,
      parallaxFactor: 0.05,
    },
    {
      id: 'distantNebula',
      position: [-6000, -1000, -15000],
      size: 1200,
      color: '#6688dd',
      opacity: 0.2,
      parallaxFactor: 0.03,
    },
  ],
  // Default star disk settings — tune here to change size/opacity/position globally
  // At starLight.distance = 36000 and CAMERA_DEFAULTS.fov = 55, radius 4800 gives a
  // prominent ~8 deg photosphere (54% core) + ~15 deg corona halo, keeping the near
  // surface (31200) well beyond the planets/arena and far surface (40800) inside
  // Skysphere (45000).
  starDisk: {
    size: 4800,
    opacity: 0.92,
    distanceMultiplier: 1.0,
    haze: {
      taperStrength: 0.85,
      edgeFadeThreshold: 0.3,
      edgeExponent: 2.2,
    },
    boundary: {
      featherStart: 0.82,
      featherExponent: 2.6,
      alphaFloor: 0.02,
    },
    // Normalized radius for the opaque core used for depth occlusion.
    depthCoreRadius: 0.74,
  },
  features: {
    skysphere: true,
    starDisk: true,
    planetRims: true,
    planetRings: true,
    planetAtmosphere: true,
    parallaxBillboards: false,
  },
};

export const PLANET_GEOMETRY_SEGMENTS = {
  width: 96,
  height: 48,
} as const;

/**
 * Radial scale of the planet atmosphere shell relative to the planet radius.
 * Kept in the 1.03–1.06 range so the shell hugs the surface without reading as
 * a separate body.
 */
export const PLANET_ATMOSPHERE_SHELL_SCALE = 1.055;
