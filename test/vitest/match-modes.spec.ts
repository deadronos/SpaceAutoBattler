import { afterEach, describe, expect, it } from 'vite-plus/test';
import { Vector3 } from 'three';
import {
  CONTROL_ZONES_CONFIG,
  DEFAULT_MATCH_MODE,
  MATCH_MODE_CONFIGS,
  MATCH_MODE_LIST,
  WAVE_SURVIVAL_CONFIG,
} from '../../src/config/matchModes.js';
import { createGameState } from '../../src/game/createGameState.js';
import { spawnShip } from '../../src/game/ships.js';
import {
  clearMatchModeState,
  getMatchObjectiveState,
  initMatchMode,
  stepMatchObjective,
} from '../../src/game/systems/matchModes.js';
import type { GameState, ShipEntity, ShipHull, Team } from '../../src/types/index.js';
import { SeededRng } from '../../src/utils/rng.js';
import { createTestGameState, createTestShip } from './helpers/fixtures.js';

function createShipWithHull(
  id: number,
  team: Team,
  hull: ShipHull,
  position: Vector3 = new Vector3(),
): ShipEntity {
  const ship = createTestShip(id, team, position);
  ship.ship.hull = hull;
  return ship;
}

const createdStates: GameState[] = [];

function trackState(state: GameState): GameState {
  createdStates.push(state);
  return state;
}

afterEach(() => {
  while (createdStates.length > 0) {
    const state = createdStates.pop();
    if (state) {
      clearMatchModeState(state);
    }
  }
});

describe('matchModes config', () => {
  it('exports default mode, mode list, and mode configs with expected tunables', () => {
    expect(DEFAULT_MATCH_MODE).toBe('annihilation');
    expect(MATCH_MODE_LIST.map((m) => m.id)).toEqual([
      'annihilation',
      'flagship',
      'wave-survival',
      'control-zones',
    ]);

    expect(MATCH_MODE_CONFIGS['control-zones'].controlZones).toEqual({
      zoneRadius: 450,
      ticketsPerSecond: 10,
      targetTickets: 100,
    });
    expect(CONTROL_ZONES_CONFIG).toEqual({
      zoneRadius: 450,
      ticketsPerSecond: 10,
      targetTickets: 100,
    });

    expect(MATCH_MODE_CONFIGS['wave-survival'].waveSurvival).toEqual({
      interWaveRepairFraction: 0.35,
      maxWaves: 10,
    });
    expect(WAVE_SURVIVAL_CONFIG).toEqual({
      interWaveRepairFraction: 0.35,
      maxWaves: 10,
    });
  });
});

describe('matchModes lifecycle & annihilation', () => {
  it('isolates objective state per GameState and clears cleanly', () => {
    const stateA = trackState(createTestGameState());
    const stateB = trackState(createTestGameState());

    expect(getMatchObjectiveState(stateA)).toBeUndefined();

    initMatchMode(stateA, 'flagship');
    initMatchMode(stateB, 'control-zones');

    expect(getMatchObjectiveState(stateA)?.mode).toBe('flagship');
    expect(getMatchObjectiveState(stateB)?.mode).toBe('control-zones');

    clearMatchModeState(stateA);
    expect(getMatchObjectiveState(stateA)).toBeUndefined();
    expect(getMatchObjectiveState(stateB)?.mode).toBe('control-zones');
  });

  it('returns null winner in annihilation mode to defer to match.ts', () => {
    const blue = createTestShip(1, 'blue', new Vector3(0, 0, 0));
    const red = createTestShip(2, 'red', new Vector3(100, 0, 0));
    red.ship.hp = 0;

    const state = trackState(
      createTestGameState({
        queries: {
          ships: { entities: [blue, red] },
          shipsWithCommands: { entities: [blue, red] },
          projectiles: { entities: [] },
          turrets: { entities: [] },
        },
      }),
    );

    initMatchMode(state, 'annihilation');
    expect(stepMatchObjective(state, 1)).toEqual({ winner: null });
  });
});

describe('flagship mode', () => {
  it('selects the highest-tier living ship per team as flagship', () => {
    const blueFighter = createShipWithHull(1, 'blue', 'fighter');
    const blueDestroyer = createShipWithHull(2, 'blue', 'destroyer');
    const blueDeadCarrier = createShipWithHull(3, 'blue', 'carrier');
    blueDeadCarrier.ship.hp = 0;

    const redCorvette = createShipWithHull(4, 'red', 'corvette');
    const redCarrier = createShipWithHull(5, 'red', 'carrier');

    const ships: ShipEntity[] = [
      blueFighter,
      blueDestroyer,
      blueDeadCarrier,
      redCorvette,
      redCarrier,
    ];
    const state = trackState(
      createTestGameState({
        queries: {
          ships: { entities: ships },
          shipsWithCommands: { entities: ships },
          projectiles: { entities: [] },
          turrets: { entities: [] },
        },
      }),
    );

    const obj = initMatchMode(state, 'flagship');
    expect(obj.flagshipIds).toEqual({
      blue: blueDestroyer.id,
      red: redCarrier.id,
    });
  });

  it('declares winner when enemy flagship is destroyed even if escorts survive', () => {
    const blueCarrier = createShipWithHull(1, 'blue', 'carrier');
    const redDestroyer = createShipWithHull(2, 'red', 'destroyer');
    const redFighter = createShipWithHull(3, 'red', 'fighter');

    const ships: ShipEntity[] = [blueCarrier, redDestroyer, redFighter];
    const state = trackState(
      createTestGameState({
        queries: {
          ships: { entities: ships },
          shipsWithCommands: { entities: ships },
          projectiles: { entities: [] },
          turrets: { entities: [] },
        },
      }),
    );

    initMatchMode(state, 'flagship');
    expect(stepMatchObjective(state, 0.1)).toEqual({ winner: null });

    redDestroyer.ship.hp = 0;
    expect(stepMatchObjective(state, 0.1)).toEqual({ winner: 'blue' });
  });

  it('declares red winner when blue flagship is removed and draw when both fall', () => {
    const blueFrigate = createShipWithHull(1, 'blue', 'frigate');
    const redFrigate = createShipWithHull(2, 'red', 'frigate');
    const ships: ShipEntity[] = [blueFrigate, redFrigate];

    const state = trackState(
      createTestGameState({
        queries: {
          ships: { entities: ships },
          shipsWithCommands: { entities: ships },
          projectiles: { entities: [] },
          turrets: { entities: [] },
        },
      }),
    );

    initMatchMode(state, 'flagship');

    // Remove blue flagship from both shipById and entities
    state.shipById.delete(blueFrigate.id);
    ships.splice(0, 1);
    expect(stepMatchObjective(state, 0.1)).toEqual({ winner: 'red' });

    // Destroy remaining red flagship as well
    redFrigate.ship.hp = 0;
    expect(stepMatchObjective(state, 0.1)).toEqual({ winner: 'draw' });
  });
});

describe('control-zones mode', () => {
  it('accrues tickets for uncontested presence, pauses when contested, and wins at targetTickets', () => {
    const blue = createTestShip(1, 'blue', new Vector3(100, 0, 0));
    const red = createTestShip(2, 'red', new Vector3(600, 0, 0)); // outside zoneRadius (450)
    const ships: ShipEntity[] = [blue, red];

    const state = trackState(
      createTestGameState({
        queries: {
          ships: { entities: ships },
          shipsWithCommands: { entities: ships },
          projectiles: { entities: [] },
          turrets: { entities: [] },
        },
      }),
    );

    initMatchMode(state, 'control-zones');

    // Blue alone inside zone for 3s => 30 tickets
    expect(stepMatchObjective(state, 3)).toEqual({ winner: null });
    let obj = getMatchObjectiveState(state)!;
    expect(obj.zone.owner).toBe('blue');
    expect(obj.zone.blueTickets).toBe(30);
    expect(obj.zone.redTickets).toBe(0);

    // Red enters zone => contested, no tickets accrue
    red.transform.position.set(0, 200, 0);
    expect(stepMatchObjective(state, 4)).toEqual({ winner: null });
    obj = getMatchObjectiveState(state)!;
    expect(obj.zone.owner).toBe('contested');
    expect(obj.zone.blueTickets).toBe(30);
    expect(obj.zone.redTickets).toBe(0);

    // Blue leaves zone => red accrues tickets to targetTickets (100)
    blue.transform.position.set(500, 0, 0);
    expect(stepMatchObjective(state, 5)).toEqual({ winner: null });
    expect(getMatchObjectiveState(state)?.zone.redTickets).toBe(50);

    const winResult = stepMatchObjective(state, 5);
    expect(winResult).toEqual({ winner: 'red' });
    expect(getMatchObjectiveState(state)?.zone.redTickets).toBe(100);
  });

  it('ignores dead ships inside the zone', () => {
    const blue = createTestShip(1, 'blue', new Vector3(0, 0, 0));
    blue.ship.hp = 0;

    const state = trackState(
      createTestGameState({
        queries: {
          ships: { entities: [blue] },
          shipsWithCommands: { entities: [blue] },
          projectiles: { entities: [] },
          turrets: { entities: [] },
        },
      }),
    );

    initMatchMode(state, 'control-zones');
    expect(stepMatchObjective(state, 2)).toEqual({ winner: null });
    expect(getMatchObjectiveState(state)?.zone.owner).toBeNull();
    expect(getMatchObjectiveState(state)?.zone.blueTickets).toBe(0);
  });
});

describe('wave-survival mode', () => {
  it('repairs blue survivors, spawns escalating red waves, and declares blue victory after maxWaves', async () => {
    const state = trackState(await createGameState());
    state.rng = new SeededRng(4242);

    const blue = spawnShip(state, {
      hull: 'destroyer',
      team: 'blue',
      position: new Vector3(-200, 0, 0),
      heading: Math.PI / 2,
    });
    const red = spawnShip(state, {
      hull: 'fighter',
      team: 'red',
      position: new Vector3(200, 0, 0),
      heading: -Math.PI / 2,
    });

    initMatchMode(state, 'wave-survival');

    // Wave 1 still active
    expect(stepMatchObjective(state, 0.1)).toEqual({ winner: null, waveAdvanced: false });

    // Damage blue and eliminate wave 1 red ship
    blue.ship.hp = blue.ship.maxHp * 0.4;
    blue.ship.shield = 0;
    red.ship.hp = 0;

    const wave2Step = stepMatchObjective(state, 0.1);
    expect(wave2Step).toEqual({ winner: null, waveAdvanced: true });

    const obj = getMatchObjectiveState(state)!;
    expect(obj.wavesCleared).toBe(1);
    expect(obj.waveNumber).toBe(2);
    expect(blue.ship.hp).toBeCloseTo(blue.ship.maxHp * 0.75, 5);
    expect(blue.ship.shield).toBeCloseTo(blue.ship.maxShield * 0.35, 5);

    const livingRedWave2 = (state.queries.ships.entities as ShipEntity[]).filter(
      (s) => s.ship.team === 'red' && s.ship.hp > 0,
    );
    expect(livingRedWave2.length).toBe(4);

    // Clear waves 2 through 10 and verify escalation + final blue victory
    let previousWaveCount = livingRedWave2.length;
    for (let wave = 2; wave < WAVE_SURVIVAL_CONFIG.maxWaves; wave++) {
      for (const ship of state.queries.ships.entities as ShipEntity[]) {
        if (ship.ship.team === 'red') ship.ship.hp = 0;
      }
      const res = stepMatchObjective(state, 0.1);
      expect(res).toEqual({ winner: null, waveAdvanced: true });
      const currentRedCount = (state.queries.ships.entities as ShipEntity[]).filter(
        (s) => s.ship.team === 'red' && s.ship.hp > 0,
      ).length;
      expect(currentRedCount).toBeGreaterThanOrEqual(previousWaveCount);
      previousWaveCount = currentRedCount;
    }

    // Clear final wave (wave 10)
    for (const ship of state.queries.ships.entities as ShipEntity[]) {
      if (ship.ship.team === 'red') ship.ship.hp = 0;
    }
    const victory = stepMatchObjective(state, 0.1);
    expect(victory).toEqual({ winner: 'blue', waveAdvanced: false });
    expect(getMatchObjectiveState(state)?.wavesCleared).toBe(WAVE_SURVIVAL_CONFIG.maxWaves);
  });

  it('declares red victory when all blue ships are destroyed', () => {
    const blue = createTestShip(1, 'blue', new Vector3(-100, 0, 0));
    const red = createTestShip(2, 'red', new Vector3(100, 0, 0));
    const ships: ShipEntity[] = [blue, red];

    const state = trackState(
      createTestGameState({
        queries: {
          ships: { entities: ships },
          shipsWithCommands: { entities: ships },
          projectiles: { entities: [] },
          turrets: { entities: [] },
        },
      }),
    );

    initMatchMode(state, 'wave-survival');
    blue.ship.hp = 0;

    expect(stepMatchObjective(state, 0.1)).toEqual({ winner: 'red' });
  });

  it('spawns identical waves deterministically for identical RNG seeds', async () => {
    const stateA = trackState(await createGameState());
    const stateB = trackState(await createGameState());
    stateA.rng = new SeededRng(9001);
    stateB.rng = new SeededRng(9001);

    spawnShip(stateA, {
      hull: 'frigate',
      team: 'blue',
      position: new Vector3(-200, 0, 0),
      heading: Math.PI / 2,
    });
    spawnShip(stateB, {
      hull: 'frigate',
      team: 'blue',
      position: new Vector3(-200, 0, 0),
      heading: Math.PI / 2,
    });

    initMatchMode(stateA, 'wave-survival');
    initMatchMode(stateB, 'wave-survival');

    stepMatchObjective(stateA, 0.1);
    stepMatchObjective(stateB, 0.1);

    const redA = (stateA.queries.ships.entities as ShipEntity[])
      .filter((s) => s.ship.team === 'red')
      .map((s) => ({
        hull: s.ship.hull,
        x: s.transform.position.x,
        y: s.transform.position.y,
        z: s.transform.position.z,
      }));
    const redB = (stateB.queries.ships.entities as ShipEntity[])
      .filter((s) => s.ship.team === 'red')
      .map((s) => ({
        hull: s.ship.hull,
        x: s.transform.position.x,
        y: s.transform.position.y,
        z: s.transform.position.z,
      }));

    expect(redA).toEqual(redB);
  });
});
