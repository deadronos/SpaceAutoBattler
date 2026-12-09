import type { Quaternion, Vector3 } from 'three';
import type { GameState, ProjectileEntity } from '../../../types/index.js';
import type { ProjectileComponent } from '../../../types/combat.js';
import { enqueuePostPhysicsMutation } from '../../simulationQueue.js';
import {
  createKinematicBodyWithCollider,
  registerColliderHandle,
} from '../../utils/physicsFactory.js';

/**
 * Parameters for spawning a projectile entity with physics.
 */
export interface ProjectileSpawnParams {
  state: GameState;
  position: Vector3;
  rotation: Quaternion;
  visualScale: number;
  colliderRadius: number;
  direction: Vector3;
  projectile: ProjectileComponent;
}

/**
 * Spawns a projectile entity with a physics body and registers it.
 *
 * @param {ProjectileSpawnParams} params - The spawn parameters.
 * @param {(projectile: ProjectileEntity) => void} [onSpawn] - Callback invoked with the created entity.
 */
export function spawnProjectileEntity(
  params: ProjectileSpawnParams,
  onSpawn?: (projectile: ProjectileEntity) => void,
): void {
  const { state, position, rotation, colliderRadius, visualScale, projectile, direction } = params;

  const spawnDirection = direction.clone();

  enqueuePostPhysicsMutation(state, () => {
    const { body, collider } = createKinematicBodyWithCollider(state, {
      position,
      rotation,
      collider: { type: 'ball', radius: colliderRadius },
    });

    const runtime = state.world.add({
      id: state.nextEntityId++,
      rigidBody: body,
      collider,
      transform: {
        position,
        rotation,
        scale: visualScale,
      },
      // Seed the swept-collision origin so the first tick has a valid segment.
      projectile: { ...projectile, previousPosition: position.clone() },
      direction: spawnDirection,
    }) as ProjectileEntity;

    onSpawn?.(runtime);
    registerColliderHandle(state, collider, runtime);
  });
}
