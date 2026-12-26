import { useUiStore, type UiState } from '../app/uiStore.js';
import { AI_CONFIG } from '../game/config.js';

export type HudToggleDefinition = {
  id: string;
  label: string;
  description?: string;
  select: (state: UiState) => boolean;
  toggle: () => void;
  disabled?: (state: UiState) => boolean;
};

export const SETTINGS_TOGGLES: HudToggleDefinition[] = [
  {
    id: 'postprocessing',
    label: 'Postprocessing',
    description: 'Selective bloom & FXAA',
    select: (state) => state.postprocessingEnabled,
    toggle: () => {
      useUiStore.getState().togglePostprocessing();
    },
  },
  {
    id: 'hud-bars',
    label: 'HUD Bars',
    description: 'Per-ship health overlays',
    select: (state) => state.hudHealthBarsEnabled,
    toggle: () => {
      const store = useUiStore.getState();
      store.toggleHudHealthBars();
    },
  },
  {
    id: 'camera-shake',
    label: 'Camera Shake',
    description: 'Explosion screen shake + FOV kick',
    select: (state) => state.cameraShakeEnabled,
    toggle: () => {
      useUiStore.getState().toggleCameraShake();
    },
  },
  {
    id: 'camera-follow',
    label: 'Follow Selected Ship',
    description: 'Smooth camera follow on click',
    select: (state) => state.cameraFollowEnabled,
    toggle: () => {
      useUiStore.getState().toggleCameraFollow();
    },
    disabled: (state) => state.selectedShipId === null,
  },
  {
    id: 'progression-panel',
    label: 'Progression Panel',
    description: 'Ship XP, levels, and event tracking',
    select: (state) => state.progressionPanelEnabled,
    toggle: () => {
      useUiStore.getState().toggleProgressionPanel();
    },
  },
  {
    id: 'tactical-overlay',
    label: 'Tactical Overlay',
    description: 'Engagement lines & weapon range rings',
    select: (state) => state.tacticalOverlayEnabled,
    toggle: () => {
      useUiStore.getState().toggleTacticalOverlay();
    },
  },
  {
    id: 'spatial-audio',
    label: 'Spatial Audio',
    description: 'Procedural WebAudio combat SFX',
    select: (state) => state.audioEnabled,
    toggle: () => {
      useUiStore.getState().toggleAudioEnabled();
    },
  },
  {
    id: 'auto-cam',
    label: 'Cinematic Auto-Cam',
    description: 'Automatic spectator director',
    select: (state) => state.autoCamEnabled,
    toggle: () => {
      useUiStore.getState().toggleAutoCam();
    },
  },
  {
    id: 'fleet-composer',
    label: 'Fleet Composer',
    description: 'Point-buy fleet builder & formations',
    select: (state) => state.fleetComposerOpen,
    toggle: () => {
      useUiStore.getState().toggleFleetComposer();
    },
  },
];

export const DEBUG_TOGGLES: HudToggleDefinition[] = [
  {
    id: 'ai-debug',
    label: 'AI Debug',
    description: 'Overlay for AI ticks & decisions',
    select: (state) => state.aiDebugEnabled,
    toggle: () => {
      useUiStore.getState().toggleAiDebug();
    },
    disabled: (state) => !state.aiV2Enabled,
  },
  {
    id: 'explosion-debug',
    label: 'Explosion Debug',
    description: 'Visualize explosion timing + payloads',
    select: (state) => state.explosionDebugEnabled,
    toggle: () => {
      useUiStore.getState().toggleExplosionDebug();
    },
  },
  {
    id: 'perf-monitor',
    label: 'Perf Monitor',
    description: 'Display draggable WebGL performance metrics overlay',
    select: (state) => state.perfMonitorEnabled,
    toggle: () => {
      useUiStore.getState().togglePerfMonitor();
    },
  },
  {
    id: 'profile-subsystems',
    label: 'Profile Subsystems',
    description: 'Capture subsystem timings on sampled ticks',
    select: (state) => state.simProfileSubsystems,
    toggle: () => {
      useUiStore.getState().toggleSimProfileSubsystems();
    },
  },
  {
    id: 'subsystem-guards',
    label: 'Subsystem Guards',
    description: 'Wrap subsystem updates with safety guards + diagnostics',
    select: (state) => state.simEnableSubsystemGuards,
    toggle: () => {
      useUiStore.getState().toggleSimEnableSubsystemGuards();
    },
  },
  {
    id: 'ai-vertical',
    label: 'AI Vertical',
    description: 'Enable 3D vertical maneuvering',
    select: (state) => state.aiVerticalEnabled ?? AI_CONFIG.verticalEnabled,
    toggle: () => {
      useUiStore.getState().toggleAiVertical();
    },
  },
  {
    id: 'ai-engagement-boost',
    label: 'AI Engagement Boost',
    description: 'Enable engagement boost during opening salvo',
    select: (state) => state.aiEngagementBoostEnabled ?? AI_CONFIG.engagementBoostEnabled,
    toggle: () => {
      useUiStore.getState().toggleAiEngagementBoost();
    },
  },
  {
    id: 'ai-tick-experiment',
    label: 'AI Tick Rate Experiment',
    description: 'Enable experimental 15Hz tick rate',
    select: (state) => state.aiTickRateExperimentEnabled ?? AI_CONFIG.tickRateHzExperiment,
    toggle: () => {
      useUiStore.getState().toggleAiTickRateExperiment();
    },
  },
  {
    id: 'ai-smoothing',
    label: 'AI Smoothing',
    description: 'Low-pass filter commanded heading and thrust',
    select: (state) => state.aiSmoothingEnabled ?? AI_CONFIG.smoothingEnabled,
    toggle: () => {
      useUiStore.getState().toggleAiSmoothing?.();
    },
  },
  {
    id: 'ai-hysteresis',
    label: 'AI Hysteresis',
    description: 'Enable hysteresis in desired range checks',
    select: (state) => state.aiHysteresisEnabled ?? AI_CONFIG.hysteresisEnabled,
    toggle: () => {
      useUiStore.getState().toggleAiHysteresis?.();
    },
  },
  {
    id: 'ai-vertical-damping',
    label: 'AI Vertical Damping',
    description: 'Damp repeated large vertical amplitudes',
    select: (state) => state.aiVerticalDampingEnabled ?? AI_CONFIG.verticalDampingEnabled,
    toggle: () => {
      useUiStore.getState().toggleAiVerticalDamping?.();
    },
  },
];
