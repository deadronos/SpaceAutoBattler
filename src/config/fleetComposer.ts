import type { ShipHull } from '../types/index.js';

/** Canonical hull iteration order from lightest to heaviest. */
export const SHIP_HULL_ORDER: readonly ShipHull[] = [
  'fighter',
  'corvette',
  'frigate',
  'destroyer',
  'carrier',
] as const;

/** Point-buy cost per ship hull in the pre-match fleet composer. */
export const HULL_POINT_COSTS: Record<ShipHull, number> = {
  fighter: 50,
  corvette: 120,
  frigate: 180,
  destroyer: 320,
  carrier: 380,
};

/** Default point-buy budget per team. */
export const DEFAULT_FLEET_BUDGET = 1000;

/** Pre-match spatial formation preset for initial fleet deployment. */
export type FormationPreset = 'line' | 'wedge' | 'carrier-screen' | 'flank';

/** High-level fleet tactical doctrine applied to a team. */
export type FleetDoctrine = 'balanced' | 'aggressive' | 'defensive' | 'skirmish';

/** Number of ships of each hull class in a team roster. */
export type FleetRosterCounts = Record<ShipHull, number>;

/** Complete pre-match fleet specification for one team. */
export interface TeamFleetSpec {
  counts: FleetRosterCounts;
  formation: FormationPreset;
  doctrine: FleetDoctrine;
}

/** Identifier for curated fleet presets. */
export type FleetPresetId = 'standard-taskforce' | 'carrier-wing' | 'destroyer-wall' | 'wolfpack';

/** Metadata and fleet specification for a curated preset. */
export interface FleetPresetConfig {
  id: FleetPresetId;
  label: string;
  description: string;
  spec: TeamFleetSpec;
}

/** 3D offset relative to a team's spawn anchor. */
export interface FormationOffset {
  x: number;
  y: number;
  z: number;
}

/** Metadata for UI formation selectors. */
export const FORMATION_PRESET_OPTIONS: readonly {
  id: FormationPreset;
  label: string;
  description: string;
}[] = [
  {
    id: 'line',
    label: 'Line Abreast',
    description: 'Broadside line perpendicular to the enemy approach vector.',
  },
  {
    id: 'wedge',
    label: 'Assault Wedge',
    description: 'Spearhead V-formation with lead ship forward and flanks trailing.',
  },
  {
    id: 'carrier-screen',
    label: 'Carrier Screen',
    description: 'Light escorts forward, heavy hulls mid-line, carriers protected in rear.',
  },
  {
    id: 'flank',
    label: 'Split Flank',
    description: 'Divided port and starboard wings positioned for pincer envelopment.',
  },
] as const;

/** Metadata for UI doctrine selectors. */
export const FLEET_DOCTRINE_OPTIONS: readonly {
  id: FleetDoctrine;
  label: string;
  description: string;
}[] = [
  {
    id: 'balanced',
    label: 'Balanced',
    description: 'Standard engagement range and target priority.',
  },
  {
    id: 'aggressive',
    label: 'Aggressive',
    description: 'Close distance rapidly and press high-value targets.',
  },
  {
    id: 'defensive',
    label: 'Defensive',
    description: 'Hold formation, screen capitals, and prioritize incoming threats.',
  },
  {
    id: 'skirmish',
    label: 'Skirmish',
    description: 'Maintain standoff range and kite heavier hulls.',
  },
] as const;

/** Curated fleet presets within the default 1000-point budget. */
export const FLEET_PRESETS: Record<FleetPresetId, FleetPresetConfig> = {
  'standard-taskforce': {
    id: 'standard-taskforce',
    label: 'Standard Taskforce',
    description: 'Combined-arms squadron with escort screen and destroyer anchor.',
    spec: {
      counts: {
        fighter: 3,
        corvette: 1,
        frigate: 2,
        destroyer: 1,
        carrier: 0,
      },
      formation: 'line',
      doctrine: 'balanced',
    },
  },
  'carrier-wing': {
    id: 'carrier-wing',
    label: 'Carrier Wing',
    description: 'Fleet carrier supported by a protective fighter and corvette screen.',
    spec: {
      counts: {
        fighter: 4,
        corvette: 2,
        frigate: 1,
        destroyer: 0,
        carrier: 1,
      },
      formation: 'carrier-screen',
      doctrine: 'defensive',
    },
  },
  'destroyer-wall': {
    id: 'destroyer-wall',
    label: 'Destroyer Wall',
    description: 'Heavy capital-ship spearhead built for sustained broadside brawling.',
    spec: {
      counts: {
        fighter: 0,
        corvette: 0,
        frigate: 2,
        destroyer: 2,
        carrier: 0,
      },
      formation: 'wedge',
      doctrine: 'aggressive',
    },
  },
  wolfpack: {
    id: 'wolfpack',
    label: 'Wolfpack',
    description: 'Fast, high-count strike group designed to overwhelm from the flanks.',
    spec: {
      counts: {
        fighter: 6,
        corvette: 4,
        frigate: 1,
        destroyer: 0,
        carrier: 0,
      },
      formation: 'flank',
      doctrine: 'skirmish',
    },
  },
};

export const FLEET_PRESET_LIST: readonly FleetPresetConfig[] = Object.values(FLEET_PRESETS);

/** Creates a zeroed roster counts record. */
export function createEmptyRosterCounts(): FleetRosterCounts {
  return {
    fighter: 0,
    corvette: 0,
    frigate: 0,
    destroyer: 0,
    carrier: 0,
  };
}

/** Returns a deep copy of a `TeamFleetSpec` so callers never share mutable count objects. */
export function cloneTeamFleetSpec(spec: TeamFleetSpec): TeamFleetSpec {
  return {
    counts: { ...spec.counts },
    formation: spec.formation,
    doctrine: spec.doctrine,
  };
}

/** Normalizes a single hull count to a non-negative integer. */
function normalizeCount(raw: number | undefined): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) {
    return 0;
  }
  return Math.floor(raw);
}

/** Returns total ship count across all hulls in a roster. */
export function computeFleetShipCount(counts: Partial<FleetRosterCounts>): number {
  let total = 0;
  for (const hull of SHIP_HULL_ORDER) {
    total += normalizeCount(counts[hull]);
  }
  return total;
}

/** Computes total point-buy cost for a fleet roster. */
export function computeFleetCost(counts: Partial<FleetRosterCounts>): number {
  let total = 0;
  for (const hull of SHIP_HULL_ORDER) {
    total += normalizeCount(counts[hull]) * HULL_POINT_COSTS[hull];
  }
  return total;
}

/**
 * Returns true when every hull count is a non-negative finite integer and the
 * total point cost does not exceed `budget`.
 */
export function isFleetWithinBudget(
  counts: Partial<FleetRosterCounts>,
  budget: number = DEFAULT_FLEET_BUDGET,
): boolean {
  if (!Number.isFinite(budget) || budget < 0) {
    return false;
  }
  for (const hull of SHIP_HULL_ORDER) {
    const raw = counts[hull] ?? 0;
    if (!Number.isFinite(raw) || raw < 0 || !Number.isInteger(raw)) {
      return false;
    }
  }
  return computeFleetCost(counts) <= budget;
}

/** Expands a roster count map into a deterministic ordered list of `ShipHull` entries. */
export function expandRosterToHulls(counts: Partial<FleetRosterCounts>): ShipHull[] {
  const hulls: ShipHull[] = [];
  for (const hull of SHIP_HULL_ORDER) {
    const count = normalizeCount(counts[hull]);
    for (let i = 0; i < count; i++) {
      hulls.push(hull);
    }
  }
  return hulls;
}

/** Avoids `-0` in deterministic position vectors. */
function cleanZero(value: number): number {
  return value === 0 ? 0 : value;
}

function getCarrierScreenTier(hull: ShipHull): 0 | 1 | 2 {
  if (hull === 'carrier') return 2;
  if (hull === 'destroyer' || hull === 'frigate') return 1;
  return 0;
}

/**
 * Computes deterministic `{ x, y, z }` spawn offsets relative to a team anchor.
 *
 * `teamSign` indicates which side of the X-axis the team spawns on (`-1` for
 * Blue at `-X` facing `+X`; `+1` for Red at `+X` facing `-X`), so positive
 * `teamSign * d` steps toward the rear and `-teamSign * d` steps toward the enemy.
 */
export function computeFormationOffsets(
  hulls: readonly ShipHull[],
  formation: FormationPreset,
  spacing: number = 120,
  teamSign: 1 | -1 = 1,
): FormationOffset[] {
  const count = hulls.length;
  if (count === 0) return [];

  const safeSpacing = Number.isFinite(spacing) && spacing > 0 ? spacing : 120;

  if (formation === 'line') {
    return hulls.map((_, index) => {
      const offset = index - (count - 1) / 2;
      return {
        x: 0,
        y: 0,
        z: cleanZero(offset * safeSpacing * teamSign),
      };
    });
  }

  if (formation === 'wedge') {
    return hulls.map((_, index) => {
      const rank = Math.ceil(index / 2);
      const side = index === 0 ? 0 : index % 2 === 1 ? -1 : 1;
      return {
        x: cleanZero(teamSign * rank * safeSpacing * 0.75),
        y: 0,
        z: cleanZero(side * rank * safeSpacing),
      };
    });
  }

  if (formation === 'carrier-screen') {
    const tiers: [number[], number[], number[]] = [[], [], []];
    hulls.forEach((hull, index) => {
      tiers[getCarrierScreenTier(hull)].push(index);
    });

    const offsets = Array.from<FormationOffset>({ length: count });
    const tierXMultiplier: Record<0 | 1 | 2, number> = {
      0: -0.8, // Vanguard: fighters & corvettes
      1: 0, // Mid-screen: frigates & destroyers
      2: 0.85, // Rear: carriers
    };

    ([0, 1, 2] as const).forEach((tier) => {
      const indices = tiers[tier];
      const tierLen = indices.length;
      indices.forEach((shipIndex, posInTier) => {
        const zOffset = (posInTier - (tierLen - 1) / 2) * safeSpacing;
        offsets[shipIndex] = {
          x: cleanZero(teamSign * tierXMultiplier[tier] * safeSpacing),
          y: 0,
          z: cleanZero(zOffset * teamSign),
        };
      });
    });

    return offsets;
  }

  // 'flank': two echeloned wings separated along Z
  return hulls.map((_, index) => {
    const wing = index % 2 === 0 ? -1 : 1;
    const wingIndex = Math.floor(index / 2);
    return {
      x: cleanZero(teamSign * wingIndex * safeSpacing * 0.6),
      y: 0,
      z: cleanZero(wing * (safeSpacing * 1.2 + wingIndex * safeSpacing * 0.75)),
    };
  });
}
