import { describe, it, expect } from 'vite-plus/test';
import { Vector3 } from 'three';
import { CORVETTE_STATS, DESTROYER_STATS } from '../../src/data/ships/index.js';
import {
  createPointDefenseTurret,
  createTorpedoTurret,
} from '../../src/data/ships/turret-factory.js';
import { PROJECTILE_CONFIG } from '../../src/config/projectiles.js';
import { DAMAGE_EFFECTIVENESS } from '../../src/config/progression.js';

function offsetKey(offset: Vector3): string {
  return `${offset.x},${offset.y},${offset.z}`;
}

describe('ship loadout quick fixes (#752)', () => {
  it('gives every destroyer turret a unique mount offset', () => {
    const turrets = DESTROYER_STATS.turrets ?? [];
    expect(turrets.length).toBeGreaterThan(0);
    const keys = turrets.map((turret) => offsetKey(turret.offset));
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('keeps the corvette speed in the buffed 45-55 range', () => {
    expect(CORVETTE_STATS.motion.maxSpeed).toBeGreaterThanOrEqual(45);
    expect(CORVETTE_STATS.motion.maxSpeed).toBeLessThanOrEqual(55);
    // Top-level speed is the AI/weapon range reference and must stay in sync.
    expect(CORVETTE_STATS.speed).toBe(CORVETTE_STATS.motion.maxSpeed);
  });

  it('assigns flak to point defense and explosive to torpedoes', () => {
    expect(PROJECTILE_CONFIG['bullet:flak']).toBeDefined();
    expect(DAMAGE_EFFECTIVENESS.explosive).toBeDefined();

    expect(createPointDefenseTurret(new Vector3()).bulletType).toBe('bullet:flak');
    expect(createTorpedoTurret(new Vector3()).damageType).toBe('explosive');
  });

  it('reaches the flak/explosive assignments from the hull loadouts', () => {
    const corvettePD = (CORVETTE_STATS.turrets ?? []).filter(
      (turret) => turret.priority === 'antiProjectile',
    );
    expect(corvettePD.length).toBeGreaterThan(0);
    expect(corvettePD.every((turret) => turret.bulletType === 'bullet:flak')).toBe(true);

    const destroyerTorpedoes = (DESTROYER_STATS.turrets ?? []).filter(
      (turret) => turret.projectileCategory === 'torpedo',
    );
    expect(destroyerTorpedoes.length).toBeGreaterThan(0);
    expect(destroyerTorpedoes.every((turret) => turret.damageType === 'explosive')).toBe(true);
  });
});
