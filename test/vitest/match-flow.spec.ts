import { describe, expect, it } from 'vite-plus/test';
import { Vector3 } from 'three';
import { updateMatchStateSystem } from '../../src/game/systems/match.js';
import type { GameState, MatchConfig, MatchState, ShipEntity } from '../../src/types/index.js';
import { createTestGameState, createTestShip } from './helpers/fixtures.js';

const BASE_MATCH: MatchState = {
  phase: 'active',
  winner: null,
  endedAtTick: null,
  hasCombatants: false,
};

const AUTO_REMATCH: MatchConfig = {
  autoRematch: true,
  rematchDelaySeconds: 1,
};

describe('match state system', () => {
  it('stays active while both teams have living ships', () => {
    const blue = createTestShip(1, 'blue', new Vector3());
    const red = createTestShip(2, 'red', new Vector3());
    const state = createState([blue, red]);

    updateMatchStateSystem(state);

    expect(state.match.phase).toBe('active');
    expect(state.match.winner).toBeNull();
    expect(state.match.endedAtTick).toBeNull();
    expect(state.match.hasCombatants).toBe(true);
  });

  it('does not end the match before any ships have spawned', () => {
    const state = createState([]);

    updateMatchStateSystem(state);
    updateMatchStateSystem(state);

    expect(state.match.phase).toBe('active');
    expect(state.match.winner).toBeNull();
  });

  it('ends with the surviving team as winner when the other team is wiped out', () => {
    const blue = createTestShip(1, 'blue', new Vector3());
    const red = createTestShip(2, 'red', new Vector3());
    const state = createState([blue, red]);
    state.simulation.lastTickIndex = 5;

    updateMatchStateSystem(state);
    expect(state.match.phase).toBe('active');

    red.ship.hp = 0;
    state.simulation.lastTickIndex = 9;
    updateMatchStateSystem(state);

    expect(state.match.phase).toBe('ended');
    expect(state.match.winner).toBe('blue');
    expect(state.match.endedAtTick).toBe(9);
  });

  it('reports a draw when both teams are eliminated', () => {
    const blue = createTestShip(1, 'blue', new Vector3());
    const red = createTestShip(2, 'red', new Vector3());
    const ships = [blue, red];
    const state = createState(ships);
    state.simulation.lastTickIndex = 3;

    updateMatchStateSystem(state);
    expect(state.match.phase).toBe('active');

    ships.length = 0;
    state.simulation.lastTickIndex = 4;
    updateMatchStateSystem(state);

    expect(state.match.phase).toBe('ended');
    expect(state.match.winner).toBe('draw');
    expect(state.match.endedAtTick).toBe(4);
  });

  it('does not queue a rematch when auto-rematch is disabled', () => {
    const state = createEndedState(10);

    state.simulation.lastTickIndex = 500;
    updateMatchStateSystem(state, 0, { ...AUTO_REMATCH, autoRematch: false });

    expect(state.simulation.postStepMutations).toHaveLength(0);
    expect(state.match.phase).toBe('ended');
  });

  it('queues exactly one rematch reset once the delay has passed', () => {
    const state = createEndedState(10);
    const ticksPerSecond = 1 / state.simulation.step;

    state.simulation.lastTickIndex = 10 + Math.ceil(ticksPerSecond) - 1;
    updateMatchStateSystem(state, 0, AUTO_REMATCH);
    expect(state.simulation.postStepMutations).toHaveLength(0);

    state.simulation.lastTickIndex = 10 + Math.ceil(ticksPerSecond);
    updateMatchStateSystem(state, 0, AUTO_REMATCH);
    expect(state.simulation.postStepMutations).toHaveLength(1);

    // Repeated ticks before the queued reset runs must not enqueue more resets.
    state.simulation.lastTickIndex += 1;
    updateMatchStateSystem(state, 0, AUTO_REMATCH);
    state.simulation.lastTickIndex += 1;
    updateMatchStateSystem(state, 0, AUTO_REMATCH);
    expect(state.simulation.postStepMutations).toHaveLength(1);

    // After resetGame restores the match to active, no further reset is queued.
    state.match.phase = 'active';
    state.match.winner = null;
    state.match.endedAtTick = null;
    state.simulation.postStepMutations.length = 0;
    updateMatchStateSystem(state, 0, AUTO_REMATCH);
    expect(state.simulation.postStepMutations).toHaveLength(0);
  });
});

function createState(ships: ShipEntity[]): GameState {
  return createTestGameState({
    queries: {
      ships: { entities: ships },
      shipsWithCommands: { entities: ships },
      projectiles: { entities: [] },
      turrets: { entities: [] },
    },
    match: { ...BASE_MATCH },
  });
}

function createEndedState(endedAtTick: number): GameState {
  const state = createState([]);
  state.match.phase = 'ended';
  state.match.winner = 'blue';
  state.match.endedAtTick = endedAtTick;
  state.match.hasCombatants = true;
  state.simulation.lastTickIndex = endedAtTick;
  return state;
}
