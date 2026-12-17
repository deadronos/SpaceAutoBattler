import { describe, expect, it } from 'vitest';
import { Vector3 } from 'three';
import {
  createAutoCamDirectorState,
  DEFAULT_AUTO_CAM_CONFIG,
  resetAutoCamDirectorState,
  stepAutoCamDirector,
  type AutoCamConfig,
} from '../../src/renderer/cameraRig/autoCamDirector.js';
import type { ExplosionEvent, ShipEntity, ShipHull, Team } from '../../src/types/index.js';

function makeShip(
  id: number,
  team: Team,
  hull: ShipHull,
  x: number,
  y = 0,
  z = 0,
  hp = 100,
  maxHp = 100,
): ShipEntity {
  return {
    id,
    transform: {
      position: new Vector3(x, y, z),
    },
    ship: {
      team,
      hull,
      hp,
      maxHp,
    },
  } as unknown as ShipEntity;
}

function makeExplosion(
  id: number,
  hull: ShipHull,
  x: number,
  y = 0,
  z = 0,
  elapsed = 0.2,
  duration = 3.0,
): ExplosionEvent {
  return {
    id,
    seed: id,
    faction: 'alliance',
    hull,
    position: new Vector3(x, y, z),
    radius: hull === 'carrier' ? 40 : 25,
    startTime: 0,
    duration,
    lightDuration: 1,
    lightFalloff: 2,
    lightColor: '#ffaa44',
    flashIntensity: 1.5,
    shockwave: { delay: 0, duration: 1, maxRadius: 50 },
    fireball: { delay: 0, duration: 1 },
    debris: { count: 10, speed: [5, 20] },
    particles: { sparks: 10, plasma: 10, smoke: 10 },
    palette: { flash: '#fff', shockwave: '#fa0', fireballHot: '#f60', smoke: '#333' },
    elapsed,
    lightElapsed: elapsed,
  } as unknown as ExplosionEvent;
}

describe('autoCamDirector', () => {
  it('falls back to overview at origin when fleet is empty', () => {
    const director = createAutoCamDirectorState();
    const outTarget = new Vector3(100, 50, -80);
    const outOffset = new Vector3(0, 20, 50);

    const res = stepAutoCamDirector(director, [], [], 0.5, outTarget, outOffset);

    expect(res.reason).toBe('overview');
    expect(res.focusShipId).toBeNull();
    expect(res.score).toBe(0);
    expect(outTarget.x).toBeLessThan(100);
    expect(outTarget.y).toBeLessThan(50);
    expect(outTarget.z).toBeGreaterThan(-80);
  });

  it('uses fleet centroid overview when ships are too far apart for combat', () => {
    const director = createAutoCamDirectorState();
    const ships = [
      makeShip(1, 'blue', 'fighter', -1000, 0, 0),
      makeShip(2, 'red', 'fighter', 1000, 0, 0),
    ];
    const outTarget = new Vector3(-500, 0, 0);
    const outOffset = new Vector3(0, 50, 100);

    const res = stepAutoCamDirector(director, ships, [], 0.5, outTarget, outOffset);

    expect(res.reason).toBe('overview');
    expect(res.focusShipId).toBeNull();
    expect(res.score).toBe(10);
    // Target damps toward centroid (0, 0, 0)
    expect(outTarget.x).toBeGreaterThan(-500);
    expect(outTarget.x).toBeLessThanOrEqual(0);
  });

  it('enforces POI priority: capital-kill > capital-clash > dogfight > overview', () => {
    const dogfightShips = [
      makeShip(1, 'blue', 'fighter', 0, 0, 0),
      makeShip(2, 'blue', 'corvette', 30, 0, 0),
      makeShip(3, 'red', 'fighter', 50, 0, 0),
    ];
    const clashShips = [
      ...dogfightShips,
      makeShip(10, 'blue', 'destroyer', 500, 0, 0),
      makeShip(11, 'red', 'carrier', 650, 0, 0),
    ];
    const explosions = [makeExplosion(99, 'carrier', -400, 20, 100, 0.1, 3.0)];

    // Dogfight only
    const d1 = createAutoCamDirectorState();
    const rDogfight = stepAutoCamDirector(d1, dogfightShips, [], 0.1, new Vector3(), new Vector3());
    expect(rDogfight.reason).toBe('dogfight');
    expect(rDogfight.focusShipId).not.toBeNull();

    // Capital clash beats dogfight
    const d2 = createAutoCamDirectorState();
    const rClash = stepAutoCamDirector(d2, clashShips, [], 0.1, new Vector3(), new Vector3());
    expect(rClash.reason).toBe('capital-clash');
    expect([10, 11]).toContain(rClash.focusShipId);
    expect(rClash.score).toBeGreaterThan(rDogfight.score);

    // Capital kill beats capital clash
    const d3 = createAutoCamDirectorState();
    const rKill = stepAutoCamDirector(
      d3,
      clashShips,
      explosions,
      0.1,
      new Vector3(),
      new Vector3(),
    );
    expect(rKill.reason).toBe('capital-kill');
    expect(rKill.focusShipId).toBeNull();
    expect(rKill.score).toBeGreaterThan(rClash.score);
  });

  it('prevents premature switches during the minHoldSeconds hysteresis window', () => {
    const director = createAutoCamDirectorState();
    const outTarget = new Vector3();
    const outOffset = new Vector3();
    const ships = [
      makeShip(1, 'blue', 'fighter', 0, 0, 0),
      makeShip(2, 'red', 'fighter', 40, 0, 0),
    ];

    const first = stepAutoCamDirector(director, ships, [], 0.1, outTarget, outOffset);
    expect(first.reason).toBe('dogfight');
    const initialShipId = first.focusShipId;

    // Introduce a capital-kill explosion while still within minHoldSeconds (4.0s)
    const explosions = [makeExplosion(50, 'carrier', 300, 0, 0, 0.1, 5.0)];
    const duringHold = stepAutoCamDirector(director, ships, explosions, 1.5, outTarget, outOffset);
    expect(duringHold.reason).toBe('dogfight');
    expect(duringHold.focusShipId).toBe(initialShipId);

    // Advance past minHoldSeconds -> now switches to capital-kill
    const afterHold = stepAutoCamDirector(director, ships, explosions, 3.0, outTarget, outOffset);
    expect(afterHold.reason).toBe('capital-kill');
    expect(afterHold.focusShipId).toBeNull();
  });

  it('requires switchScoreMargin to switch after minHoldSeconds expires', () => {
    const config: AutoCamConfig = {
      ...DEFAULT_AUTO_CAM_CONFIG,
      minHoldSeconds: 2.0,
      switchScoreMargin: 1.35,
    };
    const director = createAutoCamDirectorState();
    const outTarget = new Vector3();
    const outOffset = new Vector3();

    // Cluster A: 2 fighters + 1 enemy very close
    const ship1 = makeShip(1, 'blue', 'fighter', 0, 0, 0);
    const ship2 = makeShip(2, 'red', 'fighter', 20, 0, 0);
    // Cluster B far away: slightly more ships, but not 1.35x higher score
    const ship3 = makeShip(3, 'blue', 'fighter', 2000, 0, 0);
    const ship4 = makeShip(4, 'red', 'fighter', 2015, 0, 0);
    const ship5 = makeShip(5, 'blue', 'corvette', 2030, 0, 0);

    const first = stepAutoCamDirector(
      director,
      [ship1, ship2],
      [],
      0.1,
      outTarget,
      outOffset,
      config,
    );
    expect(first.focusShipId).toBe(1);

    // Wait past minHoldSeconds; Cluster B has slightly higher score (< 1.35x), so stay on ship 1
    const held = stepAutoCamDirector(
      director,
      [ship1, ship2, ship3, ship4, ship5],
      [],
      2.5,
      outTarget,
      outOffset,
      config,
    );
    expect(held.focusShipId).toBe(1);
    expect(held.reason).toBe('dogfight');

    // Now introduce a capital-clash (> 1.35x dogfight score) -> switches immediately since hold expired
    const cap1 = makeShip(10, 'blue', 'destroyer', -1000, 0, 0);
    const cap2 = makeShip(11, 'red', 'destroyer', -900, 0, 0);
    const switched = stepAutoCamDirector(
      director,
      [ship1, ship2, ship3, ship4, ship5, cap1, cap2],
      [],
      0.1,
      outTarget,
      outOffset,
      config,
    );
    expect(switched.reason).toBe('capital-clash');
    expect(switched.focusShipId).toBe(10);
  });

  it('switches immediately if the currently focused ship is destroyed', () => {
    const director = createAutoCamDirectorState();
    const outTarget = new Vector3();
    const outOffset = new Vector3();

    const fighterA = makeShip(1, 'blue', 'fighter', 0, 0, 0, 100, 100);
    const fighterB = makeShip(2, 'red', 'fighter', 30, 0, 0, 100, 100);
    const clashA = makeShip(10, 'blue', 'destroyer', 500, 0, 0, 500, 500);
    const clashB = makeShip(11, 'red', 'destroyer', 600, 0, 0, 500, 500);

    // Start focused on dogfight
    const first = stepAutoCamDirector(
      director,
      [fighterA, fighterB],
      [],
      0.1,
      outTarget,
      outOffset,
    );
    expect(first.focusShipId).toBe(1);

    // Focus ship dies (hp <= 0) within hold window -> immediately switches to capital-clash
    fighterA.ship.hp = 0;
    const next = stepAutoCamDirector(
      director,
      [fighterA, fighterB, clashA, clashB],
      [],
      0.2,
      outTarget,
      outOffset,
    );
    expect(next.reason).toBe('capital-clash');
    expect(next.focusShipId).toBe(10);
  });

  it('smoothly damps outTarget and outOffset in-place toward the focus', () => {
    const director = createAutoCamDirectorState();
    const outTarget = new Vector3(0, 0, 0);
    const outOffset = new Vector3(0, 200, 500);
    const targetRef = outTarget;
    const offsetRef = outOffset;

    const ships = [
      makeShip(1, 'blue', 'destroyer', 400, 50, -200),
      makeShip(2, 'red', 'destroyer', 400, 50, -200),
    ];

    let prevDist = outTarget.distanceTo(new Vector3(400, 50, -200));
    for (let i = 0; i < 90; i++) {
      stepAutoCamDirector(director, ships, [], 1 / 30, outTarget, outOffset);
      expect(outTarget).toBe(targetRef);
      expect(outOffset).toBe(offsetRef);
      const dist = outTarget.distanceTo(new Vector3(400, 50, -200));
      expect(dist).toBeLessThanOrEqual(prevDist + 1e-9);
      prevDist = dist;
    }

    expect(outTarget.x).toBeCloseTo(400, 0);
    expect(outTarget.y).toBeCloseTo(50, 0);
    expect(outTarget.z).toBeCloseTo(-200, 0);
    expect(outOffset.y).toBeCloseTo(35, 0);
    expect(outOffset.z).toBeCloseTo(110, 0);
  });

  it('is deterministic and resets cleanly with resetAutoCamDirectorState', () => {
    const ships = [
      makeShip(1, 'blue', 'fighter', 10, 5, -10),
      makeShip(2, 'red', 'fighter', 40, 5, -10),
      makeShip(3, 'blue', 'carrier', 300, 0, 200),
      makeShip(4, 'red', 'destroyer', 450, 0, 200),
    ];
    const explosions = [makeExplosion(7, 'destroyer', 150, 10, -50, 0.5, 3.0)];

    const dA = createAutoCamDirectorState();
    const tA = new Vector3();
    const oA = new Vector3();

    const dB = createAutoCamDirectorState();
    const tB = new Vector3();
    const oB = new Vector3();

    const resA1 = stepAutoCamDirector(dA, ships, explosions, 0.25, tA, oA);
    const resB1 = stepAutoCamDirector(dB, ships, explosions, 0.25, tB, oB);

    expect(resA1).toEqual(resB1);
    expect(tA.toArray()).toEqual(tB.toArray());
    expect(oA.toArray()).toEqual(oB.toArray());

    // Reset dA and replay -> identical results
    resetAutoCamDirectorState(dA);
    tA.set(0, 0, 0);
    oA.set(0, 0, 0);
    const resA2 = stepAutoCamDirector(dA, ships, explosions, 0.25, tA, oA);
    expect(resA2).toEqual(resB1);
    expect(tA.toArray()).toEqual(tB.toArray());
    expect(oA.toArray()).toEqual(oB.toArray());
  });
});
