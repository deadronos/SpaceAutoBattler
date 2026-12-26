import { Vector3 } from 'three';
import type { GameState } from '../types/index.js';
import {
  computeFormationOffsets,
  expandRosterToHulls,
  type TeamFleetSpec,
} from '../config/fleetComposer.js';
import type { MatchModeId } from '../config/matchModes.js';
import { SPAWN_CONFIG, clampToWorld } from './config.js';
import { activateDoctrine, resolveDoctrineCardForFleet } from './aiDoctrine.js';
import { clearSimulationState } from './resetGame.js';
import { SHIP_STATS, spawnShip } from './ships.js';
import { initMatchMode } from './systems/matchModes.js';

/**
 * Clears the current simulation state and spawns two custom fleets with the
 * requested formations and match mode.
 *
 * @param {GameState} state - The game state to reset and populate.
 * @param {TeamFleetSpec} blueSpec - Alliance fleet composition and formation.
 * @param {TeamFleetSpec} redSpec - Reavers fleet composition and formation.
 * @param {MatchModeId} matchMode - Match mode to initialize after spawning.
 */
export function launchCustomFleetBattle(
  state: GameState,
  blueSpec: TeamFleetSpec,
  redSpec: TeamFleetSpec,
  matchMode: MatchModeId,
): void {
  clearSimulationState(state);

  const maxRange = Math.max(...Object.values(SHIP_STATS).map((stats) => stats.range));
  const separation = Math.max(200, maxRange * SPAWN_CONFIG.initialSeparationFactor);
  const halfSeparation = separation * 0.5;
  const spacing = Math.max(120, separation * 0.25);
  const blueAnchor = new Vector3(-halfSeparation, 0, 0);
  const redAnchor = new Vector3(halfSeparation, 0, 0);

  const spawnTeam = (
    team: 'blue' | 'red',
    spec: TeamFleetSpec,
    anchor: Vector3,
    opposingAnchor: Vector3,
    teamSign: -1 | 1,
  ): void => {
    const hulls = expandRosterToHulls(spec.counts);
    const offsets = computeFormationOffsets(hulls, spec.formation, spacing, teamSign);
    for (let i = 0; i < hulls.length; i++) {
      const hull = hulls[i]!;
      const offset = offsets[i] ?? { x: 0, y: 0, z: 0 };
      const position = new Vector3(anchor.x + offset.x, anchor.y + offset.y, anchor.z + offset.z);
      clampToWorld(position);
      const dx = opposingAnchor.x - position.x;
      const dz = opposingAnchor.z - position.z;
      const heading = dx * dx + dz * dz < 1e-8 ? 0 : Math.atan2(dx, dz);
      spawnShip(state, { hull, team, position, heading });
    }
  };

  spawnTeam('blue', blueSpec, blueAnchor, redAnchor, -1);
  spawnTeam('red', redSpec, redAnchor, blueAnchor, 1);
  activateDoctrine(state, 'blue', resolveDoctrineCardForFleet(blueSpec.doctrine));
  activateDoctrine(state, 'red', resolveDoctrineCardForFleet(redSpec.doctrine));
  initMatchMode(state, matchMode);
}
