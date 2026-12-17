import React, { useRef } from 'react';
import type { Mesh } from 'three';
import { useBloomRegistration } from '../renderer/bloom/index.js';
import { ExplosionSmokeMaterial } from '../renderer/materials/index.js';

// Placeholder explosion mesh; when explosion entities are added, this can be used.
/**
 * Renders a placeholder explosion effect.
 *
 * @param {object} props - Component props.
 * @param {[number, number, number]} [props.position] - World position.
 * @param {number} [props.size] - Scale of the explosion.
 * @returns {React.ReactElement} The rendered explosion mesh.
 */
export function ExplosionObject({
  position = [0, 0, 0],
  size = 1,
}: {
  position?: [number, number, number];
  size?: number;
}): React.ReactElement {
  const ref = useRef<Mesh>(null);
  useBloomRegistration(ref, { group: 'explosions' });
  return (
    <mesh ref={ref} position={position} scale={[size, size, size]} frustumCulled={false}>
      <sphereGeometry args={[1, 16, 16]} />
      <ExplosionSmokeMaterial />
    </mesh>
  );
}

export default ExplosionObject;
