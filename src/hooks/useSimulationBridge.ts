import { useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import {
  SimulationBridge,
  shouldDebugWorkerSimulation,
  shouldEnableWorkerSimulation,
} from '../game/SimulationBridge.js';
import { useUiStore } from '../app/uiStore.js';
import { readStartupMatchConfig } from '../utils/matchUrlHydration.js';
import { reportE2EError, reportConfigError } from '../utils/errorReporting.js';

export interface SimulationBridgeHandle {
  bridge: SimulationBridge | null;
  bridgeRef: RefObject<SimulationBridge | null>;
}

/**
 * Owns the worker-bridge lifecycle: constructs the `SimulationBridge` when the
 * worker simulation is enabled, keeps it in a ref (for `installE2eDebugSurface`),
 * mirrors pause, timeScale, matchMode, and AI-override UI state onto it, and
 * disposes it on unmount.
 */
export function useSimulationBridge(): SimulationBridgeHandle {
  const simBridgeRef = useRef<SimulationBridge | null>(null);
  const [simBridge, setSimBridge] = useState<SimulationBridge | null>(null);
  const paused = useUiStore((s) => s.paused);
  const timeScale = useUiStore((s) => s.timeScale);
  const matchMode = useUiStore((s) => s.matchMode ?? 'annihilation');
  const aiVerticalEnabled = useUiStore((s) => s.aiVerticalEnabled);
  const aiEngagementBoostEnabled = useUiStore((s) => s.aiEngagementBoostEnabled);
  const aiTickRateExperimentEnabled = useUiStore((s) => s.aiTickRateExperimentEnabled);
  const aiRangePolicy = useUiStore((s) => s.aiRangePolicy);
  const aiSmoothingEnabled = useUiStore((s) => s.aiSmoothingEnabled);
  const aiHysteresisEnabled = useUiStore((s) => s.aiHysteresisEnabled);
  const aiVerticalDampingEnabled = useUiStore((s) => s.aiVerticalDampingEnabled);
  const matchModeMountedRef = useRef(false);

  // Start a worker when explicitly enabled via query flag.
  useEffect(() => {
    if (!shouldEnableWorkerSimulation()) return;
    if (simBridgeRef.current) return;

    const startupConfig = readStartupMatchConfig();
    const initialMode = startupConfig.hasExplicitParams ? startupConfig.mode : matchMode;
    const bridge = new SimulationBridge({
      seed: startupConfig.seed,
      capacity: 4096,
      startPaused: paused,
      timeScale,
      matchMode: initialMode,
      aiOverrides: {
        aiVerticalEnabled,
        aiEngagementBoostEnabled,
        aiTickRateExperimentEnabled,
        aiRangePolicy,
        aiSmoothingEnabled,
        aiHysteresisEnabled,
        aiVerticalDampingEnabled,
      },
      debug: shouldDebugWorkerSimulation(),
    });
    simBridgeRef.current = bridge;
    setSimBridge(bridge);

    void bridge
      .ready()
      .then(() => {
        if (startupConfig.customSpecs && simBridgeRef.current === bridge) {
          bridge.launchCustomFleet(
            startupConfig.customSpecs.blue,
            startupConfig.customSpecs.red,
            initialMode,
          );
        }
      })
      .catch((error) => {
        try {
          globalThis.console?.error?.('[GameProvider] worker init failed', error);
        } catch (logError) {
          reportConfigError('console.error.worker-init', logError);
        }
        reportE2EError('worker-init', error);
      });

    return () => {
      simBridgeRef.current?.dispose();
      simBridgeRef.current = null;
      setSimBridge(null);
      matchModeMountedRef.current = false;
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const bridge = simBridgeRef.current;
    if (!bridge) return;
    bridge.setPaused(paused);
    bridge.setTimeScale(timeScale);
    bridge.setAiOverrides({
      aiVerticalEnabled,
      aiEngagementBoostEnabled,
      aiTickRateExperimentEnabled,
      aiRangePolicy,
      aiSmoothingEnabled,
      aiHysteresisEnabled,
      aiVerticalDampingEnabled,
    });
  }, [
    paused,
    timeScale,
    aiVerticalEnabled,
    aiEngagementBoostEnabled,
    aiTickRateExperimentEnabled,
    aiRangePolicy,
    aiSmoothingEnabled,
    aiHysteresisEnabled,
    aiVerticalDampingEnabled,
  ]);

  useEffect(() => {
    const bridge = simBridgeRef.current;
    if (!bridge) return;
    if (!matchModeMountedRef.current) {
      matchModeMountedRef.current = true;
      return;
    }
    bridge.setMatchMode(matchMode);
  }, [matchMode]);

  return { bridge: simBridge, bridgeRef: simBridgeRef };
}
