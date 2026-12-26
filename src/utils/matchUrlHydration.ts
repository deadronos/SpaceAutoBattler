import {
  FLEET_PRESETS,
  cloneTeamFleetSpec,
  computeFleetShipCount,
  type TeamFleetSpec,
} from '../config/fleetComposer.js';
import { DEFAULT_GAME_SEED } from '../config/match.js';
import { resolveMatchMode, type MatchModeId } from '../config/matchModes.js';
import { resolveSectorPreset, type SectorPresetId } from '../config/sectorPresets.js';
import { decodeMatchUrl, decodeRosterCompact } from './matchUrlCodec.js';

/**
 * Validated startup match configuration hydrated from a shareable match URL.
 */
export interface HydratedStartupMatchConfig {
  seed: number;
  mode: MatchModeId;
  sector: SectorPresetId;
  customSpecs: { blue: TeamFleetSpec; red: TeamFleetSpec } | null;
  hasExplicitParams: boolean;
}

function buildTeamSpecFromCompact(raw?: string): TeamFleetSpec | null {
  if (!raw) return null;
  const counts = decodeRosterCompact(raw);
  if (!counts || computeFleetShipCount(counts) <= 0) {
    return null;
  }
  return {
    counts,
    formation: 'line',
    doctrine: 'balanced',
  };
}

/**
 * Parses and validates shareable match URL parameters into a safe startup
 * configuration, falling back to canonical defaults for missing or invalid fields.
 */
export function resolveStartupMatchConfig(searchOrUrl: string): HydratedStartupMatchConfig {
  const decoded = decodeMatchUrl(searchOrUrl);

  const seed = decoded.seed ?? DEFAULT_GAME_SEED;
  const mode = resolveMatchMode(decoded.mode);
  const sector = resolveSectorPreset(decoded.sector).id;

  const blueSpec = buildTeamSpecFromCompact(decoded.blue);
  const redSpec = buildTeamSpecFromCompact(decoded.red);

  let customSpecs: { blue: TeamFleetSpec; red: TeamFleetSpec } | null = null;
  if (blueSpec || redSpec) {
    customSpecs = {
      blue: blueSpec ?? cloneTeamFleetSpec(FLEET_PRESETS['standard-taskforce'].spec),
      red: redSpec ?? cloneTeamFleetSpec(FLEET_PRESETS['standard-taskforce'].spec),
    };
  }

  const hasExplicitParams =
    decoded.seed !== undefined ||
    decoded.mode !== undefined ||
    decoded.sector !== undefined ||
    customSpecs !== null;

  return {
    seed,
    mode,
    sector,
    customSpecs,
    hasExplicitParams,
  };
}

/**
 * Reads and resolves startup match configuration from `window.location.search`.
 */
export function readStartupMatchConfig(): HydratedStartupMatchConfig {
  const search = typeof window !== 'undefined' ? window.location.search : '';
  return resolveStartupMatchConfig(search);
}
