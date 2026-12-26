/**
 * Match mode identifiers supported by the simulation objective system.
 */
export type MatchModeId = 'annihilation' | 'flagship' | 'wave-survival' | 'control-zones';

/**
 * Tunables for Control Zones mode.
 */
export interface ControlZonesConfig {
  /** Radius around world origin (0, 0, 0) that counts as inside the control zone. */
  zoneRadius: number;
  /** Ticket accrual rate per second when one team holds the zone uncontested. */
  ticketsPerSecond: number;
  /** Ticket count required to win the match. */
  targetTickets: number;
}

/**
 * Tunables for Wave Survival mode.
 */
export interface WaveSurvivalConfig {
  /** Fraction of max HP (and max shield) restored to living blue ships between waves. */
  interWaveRepairFraction: number;
  /** Total number of waves blue must clear to win. */
  maxWaves: number;
}

/**
 * Metadata and mode-specific configuration for a match mode.
 */
export interface MatchModeConfig {
  id: MatchModeId;
  label: string;
  description: string;
  controlZones?: ControlZonesConfig;
  waveSurvival?: WaveSurvivalConfig;
}

/** Default match mode when none is specified. */
export const DEFAULT_MATCH_MODE: MatchModeId = 'annihilation';

/** Default Control Zones tunables. */
export const CONTROL_ZONES_CONFIG: ControlZonesConfig = Object.freeze({
  zoneRadius: 450,
  ticketsPerSecond: 10,
  targetTickets: 100,
});

/** Default Wave Survival tunables. */
export const WAVE_SURVIVAL_CONFIG: WaveSurvivalConfig = Object.freeze({
  interWaveRepairFraction: 0.35,
  maxWaves: 10,
});

/** Canonical configuration map keyed by `MatchModeId`. */
export const MATCH_MODE_CONFIGS: Readonly<Record<MatchModeId, MatchModeConfig>> = Object.freeze({
  annihilation: Object.freeze({
    id: 'annihilation',
    label: 'Annihilation',
    description: 'Eliminate all enemy ships to win the match.',
  }),
  flagship: Object.freeze({
    id: 'flagship',
    label: 'Flagship Assassination',
    description: 'Destroy the enemy flagship to win; lose if your own flagship falls.',
  }),
  'wave-survival': Object.freeze({
    id: 'wave-survival',
    label: 'Wave Survival',
    description: 'Survive escalating waves of enemy reinforcements.',
    waveSurvival: WAVE_SURVIVAL_CONFIG,
  }),
  'control-zones': Object.freeze({
    id: 'control-zones',
    label: 'Control Zones',
    description: 'Hold the central sector zone uncontested to accrue tickets to victory.',
    controlZones: CONTROL_ZONES_CONFIG,
  }),
});

/** Ordered list of all available match modes for UI selection. */
export const MATCH_MODE_LIST: readonly MatchModeConfig[] = Object.freeze([
  MATCH_MODE_CONFIGS.annihilation,
  MATCH_MODE_CONFIGS.flagship,
  MATCH_MODE_CONFIGS['wave-survival'],
  MATCH_MODE_CONFIGS['control-zones'],
]);

/** Type guard checking whether a value is a known `MatchModeId`. */
export function isMatchModeId(value: unknown): value is MatchModeId {
  return (
    typeof value === 'string' && Object.prototype.hasOwnProperty.call(MATCH_MODE_CONFIGS, value)
  );
}

/**
 * Resolves a match mode id, falling back to `DEFAULT_MATCH_MODE` (`'annihilation'`)
 * when omitted or unrecognized.
 */
export function resolveMatchMode(id?: string | null): MatchModeId {
  if (typeof id === 'string') {
    const normalized = id.trim().toLowerCase();
    if (isMatchModeId(normalized)) {
      return normalized;
    }
  }
  return DEFAULT_MATCH_MODE;
}
