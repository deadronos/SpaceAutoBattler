import { RingGeometry } from 'three';

/**
 * Builds a single-layer annular disk geometry for `PlanetRings`.
 *
 * Using `RingGeometry` instead of an extruded slab eliminates front/back
 * double-blending and z-fighting while giving smooth circular curvature.
 *
 * @param {number} innerRadius - Inner radius of the ring.
 * @param {number} outerRadius - Outer radius of the ring.
 * @param {number} segments - Radial segment count around the circumference.
 * @returns {RingGeometry}
 */
export function createPlanetRingGeometry(
  innerRadius: number,
  outerRadius: number,
  segments: number,
): RingGeometry {
  const thetaSegments = Math.max(96, Math.floor(segments));
  return new RingGeometry(innerRadius, outerRadius, thetaSegments, 1);
}
