import { useFrame } from '@react-three/fiber';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { RefObject } from 'react';
import type { Group } from 'three';
import type { ShipEntity } from '../types/index.js';
import { useOptionalGameState } from '../app/context.js';
import { clamp01 } from '../utils/math.js';
import { createSmoothingConfig, type SmoothingConfig } from './interpolation/config.js';
import {
  createInterpolationState,
  resetInterpolationState,
  type InterpolationState,
} from './interpolation/state.js';
import { updateInterpolation } from './interpolation/updateInterpolation.js';
import {
  resolveEntityDetailLevelFromParts,
  resolveInterpolationPolicy,
} from './interpolation/detailPolicy.js';

export { kToAlpha } from './interpolation/math.js';
export type { InterpolationState } from './interpolation/state.js';
export type { SmoothingConfig } from './interpolation/config.js';
export { updateInterpolation };

export function useShipInterpolation(
  entity: ShipEntity,
  rootRef: RefObject<Group | null>,
  visualRef?: RefObject<Group | null>,
): {
  state: InterpolationState;
  smoothing: SmoothingConfig;
} {
  const state = useOptionalGameState();
  const lastTickIndex = state?.simulation.lastTickIndex ?? 0;

  const smoothing = useMemo(() => createSmoothingConfig(entity.ship.motion), [entity.ship.motion]);

  const entityDetail = useMemo(
    () => resolveEntityDetailLevelFromParts(entity.ship.visualDetailLevel, entity.ai?.lod),
    [entity.ship.visualDetailLevel, entity.ai?.lod],
  );
  const policy = useMemo(
    () => resolveInterpolationPolicy(entity.ship.motion?.visual, entityDetail),
    [entity.ship.motion, entityDetail],
  );

  const [bankValueBox] = useState(() => ({ current: 0 }));
  const bankVelocityRef = useRef(0);
  const [lastTickIndexBox] = useState(() => ({ current: -1 }));

  const interpolationState = useMemo(
    () => createInterpolationState(bankValueBox, lastTickIndexBox),
    [bankValueBox, lastTickIndexBox],
  );

  useLayoutEffect(() => {
    resetInterpolationState(
      interpolationState,
      entity,
      lastTickIndex,
      bankValueBox,
      bankVelocityRef,
      lastTickIndexBox,
    );
  }, [entity, entity.id, lastTickIndex, interpolationState, bankValueBox, lastTickIndexBox]);

  useFrame((_, dt) => {
    const root = rootRef.current;
    if (!root) return;

    const sim = state?.simulation;
    const tickIndex = sim?.lastTickIndex ?? lastTickIndexBox.current;
    const alpha = sim ? clamp01(sim.alpha) : 1;
    const time = state?.time ?? 0;

    updateInterpolation(
      entity,
      interpolationState,
      smoothing,
      alpha,
      dt,
      time,
      tickIndex,
      bankValueBox,
      bankVelocityRef,
      lastTickIndexBox,
      policy,
    );

    root.position.copy(interpolationState.interpPosition);
    root.quaternion.copy(interpolationState.interpRotation);
    root.scale.setScalar(entity.transform.scale);

    if (visualRef?.current) {
      const visual = visualRef.current;
      visual.position.copy(interpolationState.visualOffset);
      visual.quaternion
        .copy(interpolationState.inverseInterpRotation)
        .multiply(interpolationState.finalRotation);
      visual.scale.setScalar(entity.transform.scale);
    }
  });

  return {
    state: interpolationState,
    smoothing,
  };
}
