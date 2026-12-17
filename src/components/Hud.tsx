import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { Vector3 } from 'three';
import type { GameState, MatchState, ShipEntity } from '../types/index.js';
import { useOptionalGameState } from '../app/context.js';
import { useArchetypeEntities } from '../hooks/useArchetypeEntities.js';
import type React from 'react';
import { AfterActionReportModal } from './AfterActionReportModal.js';
import { FleetComposerPanel } from './FleetComposerPanel.js';
import { HudHealthLayer } from './HudHealthLayer.js';
import { ProgressionPanel } from './ProgressionPanel.js';
import { useUiStore } from '../app/uiStore.js';
import { SettingsDrawer, DebugDrawer } from './HudToggleDrawer.js';
import { formatPercentRounded } from '../utils/format.js';
import { clamp } from '../utils/math.js';
import { ErrorCountsPanel } from '../debug/ErrorCountsPanel.js';
import { useWorkerMatch } from '../hooks/useWorkerMatch.js';
import { useWorkerShipCounts } from '../hooks/useWorkerShipCounts.js';
import { useWorkerHudTelemetry } from '../hooks/useWorkerHudTelemetry.js';
import {
  computeFormationOffsets,
  expandRosterToHulls,
  type TeamFleetSpec,
} from '../config/fleetComposer.js';
import type { MatchModeId } from '../config/matchModes.js';
import { SPAWN_CONFIG, clampToWorld } from '../game/config.js';
import { DEFAULT_GAME_SEED } from '../game/createGameState.js';
import { destroyEntity } from '../game/entityLifecycle.js';
import { resetExplosionOverflowWarning } from '../game/explosions.js';
import { clearImpactVfxEvents } from '../game/impactEvents.js';
import { buildAfterActionReport, clearMatchStats } from '../game/matchStats.js';
import { resetMetrics } from '../game/metrics.js';
import { requestReset } from '../game/resetGame.js';
import { SHIP_STATS, spawnShip } from '../game/ships.js';
import { enqueuePostPhysicsMutation } from '../game/simulationQueue.js';
import { clearMatchModeState, initMatchMode } from '../game/systems/matchModes.js';
import { clearDatalinkState } from '../game/systems/sensorDepth.js';
import { encodeMatchUrl, encodeRosterCompact } from '../utils/matchUrlCodec.js';

const LazyAiDebugOverlay = lazy(() =>
  import('./AiDebugOverlay.js').then((m) => ({ default: m.AiDebugOverlay })),
);
const LazyExplosionDebugOverlay = lazy(() =>
  import('./ExplosionDebugOverlay.js').then((m) => ({ default: m.ExplosionDebugOverlay })),
);

interface TeamSummary {
  team: 'blue' | 'red';
  ships: number;
  hp: number;
  maxHp: number;
}

/**
 * Root component for the Heads-Up Display (HUD).
 * Renders team summaries, debug overlays, and health bars.
 *
 * @returns {React.ReactElement} The HUD UI.
 */
export function Hud(): React.ReactElement {
  const state = useOptionalGameState();
  // Call the hook unconditionally; it accepts a nullable archetype and will
  // return an empty array when `state` is null. This avoids conditional hook
  // usage which can trigger React hook invariant errors.
  const ships = useArchetypeEntities<ShipEntity>(state ? state.queries.ships : null);

  const [baseBlue, baseRed] = useMemo(() => summarize(ships), [ships]);
  // In worker-only mode the render-only state owns no ships; prefer the
  // worker's per-team hull/shield telemetry when available, falling back to
  // per-team ship counts while keeping local hull totals.
  const workerShipCounts = useWorkerShipCounts();
  const workerHudTelemetry = useWorkerHudTelemetry();
  const blue: TeamSummary = workerHudTelemetry
    ? {
        team: 'blue',
        ships: workerHudTelemetry.blue.ships,
        hp: workerHudTelemetry.blue.hp,
        maxHp: workerHudTelemetry.blue.maxHp,
      }
    : workerShipCounts
      ? { ...baseBlue, ships: workerShipCounts.blue }
      : baseBlue;
  const red: TeamSummary = workerHudTelemetry
    ? {
        team: 'red',
        ships: workerHudTelemetry.red.ships,
        hp: workerHudTelemetry.red.hp,
        maxHp: workerHudTelemetry.red.maxHp,
      }
    : workerShipCounts
      ? { ...baseRed, ships: workerShipCounts.red }
      : baseRed;
  const hudHealthBarsEnabled = useUiStore((s) => s.hudHealthBarsEnabled);
  const aiDebugEnabled = useUiStore((s) => Boolean(s.aiDebugEnabled));
  const explosionDebugEnabled = useUiStore((s) => Boolean(s.explosionDebugEnabled));
  const selectedShipId = useUiStore((s) => s.selectedShipId);
  const cameraFollowEnabled = useUiStore((s) => s.cameraFollowEnabled);
  const paused = useUiStore((s) => s.paused);
  const timeScale = useUiStore((s) => s.timeScale);
  const fleetComposerOpen = useUiStore((s) => Boolean(s.fleetComposerOpen));
  const setFleetComposerOpen = useUiStore((s) => s.setFleetComposerOpen);
  const matchMode = useUiStore((s) => s.matchMode ?? 'annihilation');
  const sectorPreset = useUiStore((s) => s.sectorPreset ?? 'deep-space');
  const setCameraFollowEnabled = useUiStore((s) => s.setCameraFollowEnabled);
  const selectShip = useUiStore((s) => s.selectShip);
  const showDevErrors = import.meta.env.DEV;
  const [dismissedEndedTick, setDismissedEndedTick] = useState<number | null>(null);
  const [lastCustomSpecs, setLastCustomSpecs] = useState<{
    blue: TeamFleetSpec;
    red: TeamFleetSpec;
  } | null>(null);

  useEffect(() => {
    if (!state) return;
    initMatchMode(state, matchMode);
  }, [state, matchMode]);

  const selectedShip = useMemo(
    () => (selectedShipId != null ? ships.find((ship) => ship.id === selectedShipId) : undefined),
    [ships, selectedShipId],
  );
  // In worker-only mode the render-only state never receives simulation
  // updates; prefer the worker's match lifecycle when it is available.
  const workerMatch = useWorkerMatch();
  const match = workerMatch ?? state?.match;
  const battleSubtitle = formatBattleSubtitle(
    Boolean(state),
    blue.ships,
    red.ships,
    paused,
    timeScale,
    match,
  );

  const endedKey = match?.phase === 'ended' ? (match.endedAtTick ?? 0) : null;
  const aarOpen = endedKey !== null && dismissedEndedTick !== endedKey;
  const matchWinner = match?.winner;
  const aarReport = useMemo(() => {
    if (!aarOpen || !state) return null;
    const report = buildAfterActionReport(state);
    if (matchWinner && report.winner !== matchWinner) {
      return { ...report, winner: matchWinner };
    }
    return report;
  }, [aarOpen, state, matchWinner]);

  const shareUrl = useMemo(() => {
    if (!aarOpen) return undefined;
    const base =
      typeof window !== 'undefined' ? `${window.location.origin}${window.location.pathname}` : '/';
    return encodeMatchUrl(base, {
      seed: DEFAULT_GAME_SEED,
      mode: matchMode,
      sector: sectorPreset,
      blue: lastCustomSpecs ? encodeRosterCompact(lastCustomSpecs.blue.counts) : undefined,
      red: lastCustomSpecs ? encodeRosterCompact(lastCustomSpecs.red.counts) : undefined,
    });
  }, [aarOpen, matchMode, sectorPreset, lastCustomSpecs]);

  const handleCloseFleetComposer = useCallback(() => {
    setFleetComposerOpen?.(false);
  }, [setFleetComposerOpen]);

  const handleLaunchCustomBattle = useCallback(
    (blueSpec: TeamFleetSpec, redSpec: TeamFleetSpec) => {
      setLastCustomSpecs({ blue: blueSpec, red: redSpec });
      setDismissedEndedTick(null);
      if (state) {
        enqueuePostPhysicsMutation(state, () => {
          launchCustomFleetBattle(state, blueSpec, redSpec, matchMode);
        });
      }
      setFleetComposerOpen?.(false);
    },
    [state, matchMode, setFleetComposerOpen],
  );

  const handleCloseAar = useCallback(() => {
    setDismissedEndedTick(endedKey ?? 0);
  }, [endedKey]);

  const handleRematch = useCallback(() => {
    setDismissedEndedTick(null);
    if (!state) return;
    if (lastCustomSpecs) {
      enqueuePostPhysicsMutation(state, () => {
        launchCustomFleetBattle(state, lastCustomSpecs.blue, lastCustomSpecs.red, matchMode);
      });
      return;
    }
    requestReset(state);
    if (matchMode !== 'annihilation') {
      enqueuePostPhysicsMutation(state, () => {
        initMatchMode(state, matchMode);
      });
    }
  }, [state, lastCustomSpecs, matchMode]);

  return (
    <div className="hud">
      <HudHealthLayer />
      {aiDebugEnabled ? (
        <Suspense fallback={null}>
          <LazyAiDebugOverlay />
        </Suspense>
      ) : null}
      {explosionDebugEnabled ? (
        <Suspense fallback={null}>
          <LazyExplosionDebugOverlay />
        </Suspense>
      ) : null}
      <ProgressionPanel />
      <div className="hud-panel">
        <div className="hud-panel__header">
          <div>
            <h2>Space Auto Battler</h2>
            <p className="subtitle">{battleSubtitle}</p>
          </div>
          <div className="hud-panel__actions" role="group" aria-label="HUD controls">
            <SettingsDrawer />
            <DebugDrawer />
          </div>
        </div>
        <div className="team-grid">
          <TeamCard summary={blue} />
          <TeamCard summary={red} />
        </div>
        <p className="hint">
          Ships automatically maneuver, acquire targets, and fire when in range.
        </p>
        {hudHealthBarsEnabled ? null : (
          <p className="hud-health-fallback" role="status">
            HUD health overlays disabled — average hull integrity: Alliance{' '}
            {formatTeamPercent(blue)} · Reavers {formatTeamPercent(red)}.
          </p>
        )}
        {selectedShipId != null ? (
          <div className="hud-selection-status" role="status">
            <span className="hud-selection-status__label">
              Selected ship #{selectedShipId}
              {selectedShip
                ? ` (${selectedShip.ship.team === 'blue' ? 'Alliance' : 'Reavers'} ${selectedShip.ship.hull})`
                : ''}
            </span>
            <span className="hud-selection-status__actions">
              <button
                type="button"
                className={`hud-selection-status__btn${
                  cameraFollowEnabled ? ' hud-selection-status__btn--active' : ''
                }`}
                aria-pressed={cameraFollowEnabled}
                onClick={() => setCameraFollowEnabled(!cameraFollowEnabled)}
              >
                {cameraFollowEnabled ? 'Unfollow' : 'Follow'}
              </button>
              <button
                type="button"
                className="hud-selection-status__btn"
                onClick={() => selectShip(null)}
              >
                Clear
              </button>
            </span>
          </div>
        ) : null}
      </div>
      {showDevErrors ? <ErrorCountsPanel /> : null}
      <FleetComposerPanel
        open={fleetComposerOpen}
        initialBlue={lastCustomSpecs?.blue}
        initialRed={lastCustomSpecs?.red}
        onClose={handleCloseFleetComposer}
        onLaunch={handleLaunchCustomBattle}
      />
      <AfterActionReportModal
        open={aarOpen}
        report={aarReport}
        shareUrl={shareUrl}
        onClose={handleCloseAar}
        onRematch={handleRematch}
      />
    </div>
  );
}

function launchCustomFleetBattle(
  state: GameState,
  blueSpec: TeamFleetSpec,
  redSpec: TeamFleetSpec,
  matchMode: MatchModeId,
): void {
  for (const entity of Array.from(state.world.entities)) {
    destroyEntity(state, entity);
  }
  resetMetrics(state.ai.metrics);
  state.rng.reset(DEFAULT_GAME_SEED);
  state.ai.cursor = 0;
  state.ai.accumulator = 0;
  state.ai.tickIndex = 0;
  state.ai.assignments.escorts.clear();
  if (state.ai.interrupts) {
    state.ai.interrupts.length = 0;
  }
  if (state.ai.interruptState) {
    state.ai.interruptState.cooldownTick.clear();
    state.ai.interruptState.damageThisTick.clear();
    state.ai.interruptState.lastDamageTick = -1;
    state.ai.interruptState.vipThreatAssignments.clear();
  }
  state.blackboard.nearestEnemy.clear();
  state.blackboard.threatToVip.clear();
  state.blackboard.teamPosture.blue = 'hold';
  state.blackboard.teamPosture.red = 'hold';
  state.blackboard.allyCentroid.blue.set(0, 0, 0);
  state.blackboard.allyCentroid.red.set(0, 0, 0);
  state.blackboard.focusFire.blue.clear();
  state.blackboard.focusFire.red.clear();
  state.blackboard.visibleEnemies?.blue.clear();
  state.blackboard.visibleEnemies?.red.clear();
  state.blackboard.lastKnownEnemyPosition?.blue.set(0, 0, 0);
  state.blackboard.lastKnownEnemyPosition?.red.set(0, 0, 0);
  if (state.match) {
    state.match.phase = 'active';
    state.match.winner = null;
    state.match.endedAtTick = null;
    state.match.hasCombatants = false;
  }
  state.nextEntityId = 1;
  state.nextExplosionId = 1;
  state.colliderLookup.clear();
  state.shipById.clear();
  state.turretsByShip?.clear();
  state.progressionEvents.clear();
  state.explosions.length = 0;
  resetExplosionOverflowWarning(state);
  clearImpactVfxEvents(state);
  clearDatalinkState(state);
  clearMatchStats(state);
  clearMatchModeState(state);

  const maxRange = Math.max(...Object.values(SHIP_STATS).map((stats) => stats.range));
  const separation = Math.max(200, maxRange * SPAWN_CONFIG.initialSeparationFactor);
  const halfSeparation = separation * 0.5;
  const spacing = Math.max(120, separation * 0.25);
  const blueAnchor = new Vector3(-halfSeparation, 0, 0);
  const redAnchor = new Vector3(halfSeparation, 0, 0);

  const spawnTeam = (
    team: 'blue' | 'red',
    spec: TeamFleetSpec,
    anchor: Vector3,
    opposingAnchor: Vector3,
    teamSign: -1 | 1,
  ): void => {
    const hulls = expandRosterToHulls(spec.counts);
    const offsets = computeFormationOffsets(hulls, spec.formation, spacing, teamSign);
    for (let i = 0; i < hulls.length; i++) {
      const hull = hulls[i]!;
      const offset = offsets[i] ?? { x: 0, y: 0, z: 0 };
      const position = new Vector3(anchor.x + offset.x, anchor.y + offset.y, anchor.z + offset.z);
      clampToWorld(position);
      const dx = opposingAnchor.x - position.x;
      const dz = opposingAnchor.z - position.z;
      const heading = dx * dx + dz * dz < 1e-8 ? 0 : Math.atan2(dx, dz);
      spawnShip(state, { hull, team, position, heading });
    }
  };

  spawnTeam('blue', blueSpec, blueAnchor, redAnchor, -1);
  spawnTeam('red', redSpec, redAnchor, blueAnchor, 1);
  initMatchMode(state, matchMode);
}

function summarize(ships: ShipEntity[]): [TeamSummary, TeamSummary] {
  const summary: Record<'blue' | 'red', TeamSummary> = {
    blue: { team: 'blue', ships: 0, hp: 0, maxHp: 0 },
    red: { team: 'red', ships: 0, hp: 0, maxHp: 0 },
  };

  for (const ship of ships) {
    const entry = summary[ship.ship.team];
    entry.ships += 1;
    entry.hp += Math.max(ship.ship.hp, 0);
    entry.maxHp += ship.ship.maxHp;
  }

  return [summary.blue, summary.red];
}

function TeamCard({ summary }: { summary: TeamSummary }): React.ReactElement {
  const capacity = summary.maxHp > 0 ? summary.hp / summary.maxHp : 0;
  const cls = `team-card team-card--${summary.team}`;
  const level = Math.max(0, Math.min(20, Math.round(Math.min(capacity, 1) * 20)));
  const teamName = summary.team === 'blue' ? 'Alliance' : 'Reavers';

  return (
    <div className={cls}>
      <h3 className="team-name">{teamName}</h3>
      <div className="stat">
        Fleet strength: <strong>{summary.ships}</strong>
      </div>
      <div className="stat">
        Total hull integrity: <strong>{summary.hp.toFixed(0)}</strong>
      </div>
      <div
        className="progress"
        role="progressbar"
        aria-label={`${teamName} hull integrity`}
        aria-valuenow={summary.hp}
        aria-valuemin={0}
        aria-valuemax={summary.maxHp}
      >
        <span className={`progress-fill progress-fill--${level}`} />
      </div>
    </div>
  );
}

// Ripple debug panel removed

function formatTeamPercent(summary: TeamSummary): string {
  if (summary.maxHp <= 0) return '0%';
  const ratio = clamp(summary.hp / summary.maxHp, 0, 1);
  return formatPercentRounded(ratio);
}

function formatBattleSubtitle(
  hasState: boolean,
  blueShips: number,
  redShips: number,
  paused: boolean,
  timeScale: number,
  match?: MatchState,
): string {
  if (!hasState) return 'Preparing battle';
  const totalShips = blueShips + redShips;
  const shipLabel = `${totalShips} ${totalShips === 1 ? 'ship' : 'ships'}`;
  if (match?.phase === 'ended') {
    if (match.winner === 'draw') return `${shipLabel} · Draw`;
    if (match.winner === 'blue') return `${shipLabel} · Alliance victory`;
    if (match.winner === 'red') return `${shipLabel} · Reavers victory`;
  }
  if (totalShips === 0) return `${shipLabel} · Standby`;
  if (blueShips > 0 && redShips === 0) return `${shipLabel} · Alliance victory`;
  if (redShips > 0 && blueShips === 0) return `${shipLabel} · Reavers victory`;
  if (paused) return `${shipLabel} · Paused`;
  const speedSuffix = Number.isFinite(timeScale) && timeScale !== 1 ? ` · ${timeScale}x` : '';
  return `${shipLabel} · Battle active${speedSuffix}`;
}
