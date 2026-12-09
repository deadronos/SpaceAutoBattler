import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { Quaternion, Vector3 } from 'three';
import { createTestGameState, createTestShip } from './helpers/fixtures.js';
import type { GameState, ShipEntity } from '../../src/types/index.js';
import { handleShipWeapons } from '../../src/game/systems/shipControl/weapons.js';
import type { ShipDecision } from '../../src/game/systems/shipControl/aiExecutor.js';

vi.mock('../../src/game/systems/projectiles.js', () => ({
  fireProjectile: vi.fn(),
}));

const { fireProjectile } = await import('../../src/game/systems/projectiles.js');
const fireProjectileMock = fireProjectile as unknown as ReturnType<typeof vi.fn>;

function setupShip(): { ship: ShipEntity; state: GameState } {
  const ship = createTestShip(1, 'blue', new Vector3());
  ship.transform.rotation = new Quaternion();
  ship.ship.velocity = new Vector3();
  const state = createTestGameState();
  state.queries.ships.entities.push(ship);
  state.shipById.set(ship.id, ship);
  return { ship, state };
}

function makeTarget(position: Vector3, velocity = new Vector3()): ShipEntity {
  const target = createTestShip(2, 'red', position);
  target.transform.rotation = new Quaternion();
  target.ship.velocity = velocity;
  return target;
}

function makeDecision(heading: Vector3): ShipDecision {
  return { heading, thrust: 1, firePrimary: true };
}

function firedDirection(): Vector3 {
  return fireProjectileMock.mock.calls[0]![2] as Vector3;
}

describe('primary weapon aiming', () => {
  beforeEach(() => {
    fireProjectileMock.mockClear();
  });

  it('aims at the target instead of the escape/kite heading', () => {
    const { ship, state } = setupShip();
    const target = makeTarget(new Vector3(0, 0, 100));

    // Kite/back-off steering points away from the target while firePrimary stays true.
    handleShipWeapons(state, ship, makeDecision(new Vector3(0, 0, -1)), target);

    expect(fireProjectileMock).toHaveBeenCalledTimes(1);
    const dir = firedDirection();
    expect(dir.z).toBeGreaterThan(0.9);
    expect(dir.x).toBeCloseTo(0, 6);
  });

  it('does not fire when the target is outside the forward weapon arc', () => {
    const { ship, state } = setupShip();
    const target = makeTarget(new Vector3(0, 0, -100));

    handleShipWeapons(state, ship, makeDecision(new Vector3(0, 0, -1)), target);

    expect(fireProjectileMock).not.toHaveBeenCalled();
    expect(ship.ship.cooldown).toBe(0);
    expect(ship.muzzleFlashes?.length ?? 0).toBe(0);
  });

  it('leads a moving target relative to a direct aim', () => {
    const { ship, state } = setupShip();
    ship.ship.projectileSpeed = 100;
    const target = makeTarget(new Vector3(0, 0, 100), new Vector3(50, 0, 0));

    handleShipWeapons(state, ship, makeDecision(new Vector3(0, 0, 1)), target);

    expect(fireProjectileMock).toHaveBeenCalledTimes(1);
    const dir = firedDirection();
    // Direct aim would have zero lateral component; lead must point ahead of the target.
    expect(dir.x).toBeGreaterThan(0.3);
    expect(dir.z).toBeGreaterThan(0.8);
  });
});
