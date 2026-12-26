import type { World as ECSWorld } from 'miniplex';
import type { RapierModule, RapierWorld, EventQueue } from './core.js';
import type { GameEntity, GameQueries, TurretEntity, ProgressionEvent } from './ship.js';
import type { AIManagerState, AIBlackboard, SensorState } from './ai.js';
import type { ExplosionEvent } from './renderer.js';
import type { SeededRng } from '../utils/rng.js';
import type { ShipEntity } from './ship.js';
import type { Team } from './gameplay.js';

/**
 * Type representing a mutation to the game world that is deferred until a safe point in the loop.
 */
export type DeferredMutation = () => void;

/**
 * Diagnostics data for the physics engine and simulation safety guards.
 */
export interface RapierDiagnostics {
  /** Number of deferred operations that threw during the latest run. */
  deferredMutationFailures: number;
  /** Number of times safety guards skipped or caught Rapier kinematic calls. */
  guardTrips: number;
  /** Most recent tick index when a deferred mutation failed (-1 if never). */
  lastFailureTick: number;
  /** Most recent tick index when a guard trip occurred (-1 if never). */
  lastGuardTick: number;
  /** Optional message captured from the last deferred mutation error. */
  lastDeferredMutationError?: string | undefined;
  /** Total number of Rapier step panics encountered since startup. */
  stepPanics: number;
  /** Most recent tick index when a Rapier step panic was observed (-1 if never). */
  lastStepPanicTick: number;
  /** Simulation time at which the most recent step panic occurred. */
  lastStepPanicTime: number;
  /** Delta seconds for the tick containing the most recent step panic. */
  lastStepPanicDelta: number;
  /** Error message captured from the most recent step panic. */
  lastStepPanicMessage?: string | undefined;
  /** Stack trace captured from the most recent step panic (if available). */
  lastStepPanicStack?: string | undefined;
  /** Wall-clock timestamp (ms) when the most recent step panic snapshot was recorded. */
  lastStepPanicTimestamp: number;
  /** Number of subsystem-level failures encountered since startup. */
  subsystemFailures: number;
  /** Most recent tick index when a subsystem failure occurred (-1 if never). */
  lastSubsystemFailureTick: number;
  /** Error message captured from the most recent subsystem failure (if available). */
  lastSubsystemFailureMessage?: string | undefined;
  /** Stack trace captured from the most recent subsystem failure (if available). */
  lastSubsystemFailureStack?: string | undefined;
  /** Wall-clock timestamp (ms) when the most recent subsystem failure was recorded. */
  lastSubsystemFailureTimestamp: number;
}

/**
 * Performance timings for individual subsystems in the game loop.
 */
export interface SubsystemTimings {
  /** Wall-clock durations (ms) for the latest tick keyed by subsystem name. */
  durations: Record<string, number>;
  /** Last simulation tick index where timings were recorded. */
  lastTickIndex: number;
  /** Simulation time when timings were captured. */
  lastTickTime: number;
}

/**
 * Clock and timing state for the fixed-timestep simulation.
 */
export interface SimulationClock {
  /** Fixed step size in seconds for simulation updates. */
  step: number;
  /** Accumulated leftover time awaiting the next simulation step. */
  accumulator: number;
  /** Safety bound to avoid spiralling when frames are very long. */
  maxSubSteps: number;
  /** Enable per-subsystem profiling in the simulation loop. */
  profileSubsystems: boolean;
  /** Sample rate (every Nth tick) used when profiling is enabled. */
  profileSampleRate: number;
  /** Toggle defensive guards around each subsystem. */
  enableSubsystemGuards: boolean;
  /** Normalised interpolation factor (0..1) between last and next sim states. */
  alpha: number;
  /** Monotonic tick counter incremented after each simulation step. */
  lastTickIndex: number;
  /** Simulation time at the start of the latest completed tick. */
  lastTickStart: number;
  /** Duration in seconds of the latest completed tick. */
  lastTickDuration: number;
  /** Deferred world mutation queue drained once per tick before the physics step. */
  deferredMutations: DeferredMutation[];
  /** Deferred operations executed immediately after `physicsWorld.step`. */
  postStepMutations: DeferredMutation[];
  /** Aggregated diagnostics capturing Rapier guard trips and deferred failures. */
  rapierDiagnostics: RapierDiagnostics;
  /** Per-subsystem timing diagnostics captured each tick. */
  subsystemTimings: SubsystemTimings;
  /** De-duplication for AI safety warnings; created lazily by `aiSafety`. */
  aiSafetyWarnings?: AiSafetyWarnings;
}

/** Which AI safety fallbacks have already been reported for this game. */
export interface AiSafetyWarnings {
  /** Whether the forced AI enable has been reported. */
  aiForceEnable: boolean;
  /** Ship ids already reported as missing an AI component. */
  missingAiShipIds: Set<number>;
}

/**
 * Lifecycle phase of a match.
 */
export type MatchPhase = 'active' | 'ended';

/**
 * Outcome of a match: the winning team, a draw when both fleets are eliminated,
 * or null while the match is still active.
 */
export type MatchWinner = Team | 'draw' | null;

/**
 * Match lifecycle state carried on `GameState`.
 */
export interface MatchState {
  /** Current lifecycle phase. */
  phase: MatchPhase;
  /** Winning team, `'draw'`, or null while active. */
  winner: MatchWinner;
  /** Simulation tick at which the match ended (null while active). */
  endedAtTick: number | null;
  /**
   * True once at least one living ship has been observed. Distinguishes a draw
   * (all combatants eliminated) from a match that has not spawned ships yet.
   */
  hasCombatants: boolean;
}

/**
 * Per-team ship tallies derived from simulation snapshots.
 *
 * In worker-only mode the main thread owns a render-only `GameState` with no
 * ships, so the HUD reads these counts from the worker bridge instead.
 */
export interface ShipCounts {
  /** Living ships on the Alliance (blue) team. */
  blue: number;
  /** Living ships on the Reavers (red) team. */
  red: number;
  /** Sum of `blue` and `red`. */
  total: number;
}

/**
 * Tunables for match-end and rematch behaviour.
 */
export interface MatchConfig {
  /** When true, a reset is queued automatically after the match ends. */
  autoRematch: boolean;
  /** Seconds to wait after match end before the auto-rematch queues a reset. */
  rematchDelaySeconds: number;
}

/**
 * Flags controlling HUD UI visibility and features.
 */
export interface HudUiFlags {
  /** Whether HUD health bars are currently enabled. */
  hudHealthBars: boolean;
}

/**
 * The root container for all game state.
 *
 * This object holds the ECS world, physics world, simulation clock, and all other
 * runtime data required to simulate the game. It is designed to be deterministic.
 */
export interface GameState {
  /** Rapier3D module instance. */
  rapier: RapierModule;
  /** Rapier3D physics world instance. */
  physicsWorld: RapierWorld;
  /** Rapier3D event queue for collision events. */
  eventQueue: EventQueue;
  /** Miniplex ECS world containing all entities. */
  world: ECSWorld<GameEntity>;
  /** Map from physics body handles to game entities. */
  colliderLookup: Map<number, GameEntity>;
  /** Constant-time lookup table for ships by entity id. */
  shipById: Map<number, ShipEntity>;
  /** Next available entity ID. */
  nextEntityId: number;
  /** Next available explosion ID. */
  nextExplosionId: number;
  /** Current simulation time in seconds. */
  time: number;
  /** Pre-calculated queries for efficient entity access. */
  queries: GameQueries;
  /** Map from ship entity id -> set of turret entities mounted on that ship. Optional for tests/mocks. */
  turretsByShip?: Map<number, Set<TurretEntity>>;
  /** Seeded random number generator for deterministic simulation. */
  rng: SeededRng;
  /** Active match RNG seed (used for deterministic resets and shareable match URLs). */
  matchSeed?: number;
  /** Whether simulation is paused (authoritative mirror of UI state). */
  paused: boolean;
  /** Global time scale multiplier (1 = real-time). */
  timeScale: number;
  /** Simulation clock bookkeeping used for fixed-step integration and interpolation. */
  simulation: SimulationClock;
  /** AI manager state. */
  ai: AIManagerState;
  /** Sensor system state. */
  sensors?: SensorState;
  /** Shared blackboard for AI decision making. */
  blackboard: AIBlackboard;
  /** Match lifecycle state (active/ended, winner, rematch timing). */
  match: MatchState;
  /** Flags mirrored from the UI store to keep deterministic playback. */
  uiFlags: HudUiFlags;
  /** Active explosion events pooled for renderer consumption. */
  explosions: ExplosionEvent[];
  /** Recycled explosion events available for reuse to maintain determinism. */
  explosionPool: ExplosionEvent[];
  /** Whether an explosion pool overflow warning has already been reported for this game. */
  explosionOverflowWarned?: boolean;
  /** Progression events by ship ID for UI consumption. */
  progressionEvents: Map<number, ProgressionEvent[]>;
}
