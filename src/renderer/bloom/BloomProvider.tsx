/**
 * BloomProvider — React context provider for selective bloom rendering.
 *
 * This component manages the bloom registration system, handling:
 * - Layer allocation for bloom groups
 * - Object registration/unregistration
 * - Material colorWrite state management
 * - Layer mask preservation and restoration
 */

import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import type { Camera, Object3D } from 'three';
import { POSTPROCESSING_CONFIG } from '../../config/renderer.js';
import type { BloomContextValue, BloomRegistrationOptions, LayerAllocatorState } from './types.js';
import { FALLBACK_GROUP, LAYER_START } from './constants.js';
import { createAllocatorState, computeLayerMask } from './layerAllocator.js';
import {
  ensureSelectionForGroup,
  addObjectToSelection,
  removeObjectFromSelection,
} from './selectionManager.js';
import { saveLayerMasks, restoreLayerMasks, enableMainPassLayer } from './layerMaskManager.js';
import {
  saveColorWriteState,
  applyBloomColorWrite,
  restoreColorWriteState,
  syncColorWriteForObjects,
} from './materialManager.js';
import type { Selection } from 'postprocessing';
import { reportMaterialError } from '../../utils/errorReporting.js';

const Ctx = createContext<BloomContextValue | null>(null);

/**
 * Provider component that enables selective bloom rendering for child components.
 *
 * @param enabled - Whether bloom postprocessing is active
 * @param children - Child components that can register for bloom
 */
export function BloomProvider({
  enabled,
  children,
}: {
  enabled: boolean;
  children?: React.ReactNode;
}): React.ReactElement | null {
  const [selections] = useState<Map<string, Selection>>(() => new Map());
  const objectGroupRef = useRef<Map<Object3D, string>>(new Map());
  const allocatorRef = useRef<LayerAllocatorState>(createAllocatorState(LAYER_START));
  const defaultGroup = POSTPROCESSING_CONFIG.bloomDefaultGroup ?? FALLBACK_GROUP;

  // Ensure selections exist for all configured groups
  const configuredGroupsArray = useMemo(() => {
    const groups = POSTPROCESSING_CONFIG.bloomGroups ?? {};
    return [...new Set([...Object.keys(groups), defaultGroup])];
  }, [defaultGroup]);

  React.useEffect(() => {
    configuredGroupsArray.forEach((group) => {
      ensureSelectionForGroup(selections, group, allocatorRef.current);
    });
  }, [configuredGroupsArray, selections]);

  const register = React.useCallback(
    (obj: Object3D | null | undefined, options?: BloomRegistrationOptions) => {
      if (!obj) return;
      const isActive = options?.active ?? true;
      const group = options?.group ?? defaultGroup;

      const previousGroup = objectGroupRef.current.get(obj);
      if (!isActive) {
        if (previousGroup) {
          const prevSel = selections.get(previousGroup);
          if (prevSel) removeObjectFromSelection(prevSel, obj);
          objectGroupRef.current.delete(obj);
        }
        return;
      }

      if (previousGroup && previousGroup !== group) {
        const prevSel = selections.get(previousGroup);
        if (prevSel) removeObjectFromSelection(prevSel, obj);
      }

      objectGroupRef.current.set(obj, group);
      const selection = ensureSelectionForGroup(selections, group, allocatorRef.current);

      // Only process if not already in this selection
      if (!selection.has(obj)) {
        // Save state BEFORE adding to selection (selection.add modifies layers)
        saveLayerMasks(obj);
        saveColorWriteState(obj);
        // Add to selection (this modifies the object's layers)
        addObjectToSelection(selection, obj);
        enableMainPassLayer(obj);
        applyBloomColorWrite(obj, enabled);
      }
    },
    [defaultGroup, enabled, selections],
  );

  const unregister = React.useCallback(
    (obj: Object3D | null | undefined) => {
      if (!obj) return;
      const group = objectGroupRef.current.get(obj);
      if (!group) return;

      const selection = selections.get(group);
      if (selection) removeObjectFromSelection(selection, obj);
      objectGroupRef.current.delete(obj);

      restoreColorWriteState(obj);
      restoreLayerMasks(obj);
    },
    [selections],
  );

  const getSelectionLayerMask = useCallback(() => computeLayerMask(selections), [selections]);

  const enableCameraLayers = useCallback(
    (camera: Camera): number => {
      if (!camera?.layers) return 0;
      const prev = camera.layers.mask;
      const mask = computeLayerMask(selections);
      try {
        camera.layers.mask = prev | mask;
      } catch (error) {
        // Expected: Camera layers may be read-only in some contexts
        reportMaterialError('enableCameraLayers', 'camera', error);
      }
      return prev;
    },
    [selections],
  );

  // Sync colorWrite when enabled state changes
  React.useEffect(() => {
    syncColorWriteForObjects(objectGroupRef.current.keys(), enabled);
  }, [enabled]);

  const value = useMemo<BloomContextValue>(
    () => ({
      enabled,
      defaultGroup,
      selections,
      register,
      unregister,
      getSelectionLayerMask,
      enableCameraLayers,
    }),
    [
      enabled,
      defaultGroup,
      selections,
      register,
      unregister,
      getSelectionLayerMask,
      enableCameraLayers,
    ],
  );

  return <Ctx.Provider value={value}>{children ?? null}</Ctx.Provider>;
}

/**
 * Hook to access the bloom context.
 *
 * @returns The bloom context value, or null if not within a BloomProvider
 */
export function useBloomContext(): BloomContextValue | null {
  return useContext(Ctx);
}

/**
 * Hook to register an object for selective bloom rendering.
 *
 * @param ref - React ref to the Object3D to register
 * @param options - Registration options (group name, active state)
 */
export function useBloomRegistration<T extends Object3D>(
  ref: React.RefObject<T | null>,
  options?: BloomRegistrationOptions,
): void {
  const ctx = useBloomContext();
  const registerFn = ctx?.register;
  const unregisterFn = ctx?.unregister;

  React.useEffect(() => {
    const obj = ref.current;
    if (!ctx || !obj || !registerFn || !unregisterFn) return;
    const isActive = options?.active ?? true;
    if (!isActive) {
      unregisterFn(obj);
      return;
    }
    registerFn(obj, options);
    return () => {
      unregisterFn(obj);
    };
  }, [ctx, registerFn, unregisterFn, ref, options]);
}
