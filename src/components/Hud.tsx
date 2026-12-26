import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import type { MatchState, ShipEntity } from '../types/index.js';
import { useOptionalGameState, useOptionalSimulationBridge } from '../app/context.js';
import { useArchetypeEntities } from '../hooks/useArchetypeEntities.js';
import type React from 'react';
import { HudHealthLayer } from './HudHealthLayer.js';
import { MatchObjectiveBanner } from './MatchObjectiveBanner.js';
import { useUiStore } from '../app/uiStore.js';
import { SettingsDrawer, DebugDrawer } from './HudToggleDrawer.js';
import { formatPercentRounded } from '../utils/format.js';
import { clamp } from '../utils/math.js';
import { ErrorCountsPanel } from '../debug/ErrorCountsPanel.js';
import { useWorkerMatch } from '../hooks/useWorkerMatch.js';
import { useWorkerShipCounts } from '../hooks/useWorkerShipCounts.js';
import { useWorkerHudTelemetry } from '../hooks/useWorkerHudTelemetry.js';
import { useMatchObjective } from '../hooks/useMatchObjective.js';
import type { TeamFleetSpec } from '../config/fleetComposer.js';
import { DEFAULT_SECTOR_PRESET_ID } from '../config/sectorPresets.js';
import { DEFAULT_GAME_SEED } from '../game/createGameState.js';
import { launchCustomFleetBattle } from '../game/customFleetBattle.js';
import { buildAfterActionReport } from '../game/matchStats.js';
import { requestReset } from '../game/resetGame.js';
import { shouldRenderWorkerShipsOnly } from '../game/simulationFeatureFlags.js';
import { enqueuePostPhysicsMutation } from '../game/simulationQueue.js';
import { initMatchMode } from '../game/systems/matchModes.js';
import { encodeMatchUrl, encodeRosterCompact } from '../utils/matchUrlCodec.js';

const LazyAiDebugOverlay = lazy(() =>
  import('./AiDebugOverlay.js').then((m) => ({ default: m.AiDebugOverlay })),
);
const LazyExplosionDebugOverlay = lazy(() =>
  import('./ExplosionDebugOverlay.js').then((m) => ({ default: m.ExplosionDebugOverlay })),
);
const LazyFleetComposerPanel = lazy(() =>
  import('./FleetComposerPanel.js').then((m) => ({ default: m.FleetComposerPanel })),
);
const LazyAfterActionReportModal = lazy(() =>
  import('./AfterActionReportModal.js').then((m) => ({ default: m.AfterActionReportModal })),
);
const LazyProgressionPanel = lazy(() =>
  import('./ProgressionPanel.js').then((m) => ({ default: m.ProgressionPanel })),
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
  const bridge = useOptionalSimulationBridge();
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
  const progressionPanelEnabled = useUiStore((s) => Boolean(s.progressionPanelEnabled));
  const selectedShipId = useUiStore((s) => s.selectedShipId);
  const cameraFollowEnabled = useUiStore((s) => s.cameraFollowEnabled);
  const paused = useUiStore((s) => s.paused);
  const timeScale = useUiStore((s) => s.timeScale);
  const fleetComposerOpen = useUiStore((s) => Boolean(s.fleetComposerOpen));
  const setFleetComposerOpen = useUiStore((s) => s.setFleetComposerOpen);
  const matchMode = useUiStore((s) => s.matchMode ?? 'annihilation');
  const matchSeed = useUiStore((s) => s.matchSeed ?? DEFAULT_GAME_SEED);
  const sectorPreset = useUiStore((s) => s.sectorPreset ?? DEFAULT_SECTOR_PRESET_ID);
  const activeCustomSpecs = useUiStore((s) => s.activeCustomSpecs ?? null);
  const setActiveCustomSpecs = useUiStore((s) => s.setActiveCustomSpecs);
  const setCameraFollowEnabled = useUiStore((s) => s.setCameraFollowEnabled);
  const selectShip = useUiStore((s) => s.selectShip);
  const showDevErrors = import.meta.env.DEV;
  const [dismissedEndedTick, setDismissedEndedTick] = useState<number | null>(null);
  const [localCustomSpecs, setLocalCustomSpecs] = useState<{
    blue: TeamFleetSpec;
    red: TeamFleetSpec;
  } | null>(null);
  const lastCustomSpecs = activeCustomSpecs ?? localCustomSpecs;

  useEffect(() => {
    if (!state) return;
    initMatchMode(state, matchMode);
  }, [state, matchMode]);

  const objectiveSnapshot = useMatchObjective(state, matchMode);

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

  const activeSeed = state?.matchSeed ?? matchSeed;
  const shareUrl = useMemo(() => {
    if (!aarOpen) return undefined;
    const base =
      typeof window !== 'undefined' ? `${window.location.origin}${window.location.pathname}` : '/';
    return encodeMatchUrl(base, {
      seed: activeSeed,
      mode: matchMode,
      sector: sectorPreset,
      blue: lastCustomSpecs ? encodeRosterCompact(lastCustomSpecs.blue.counts) : undefined,
      red: lastCustomSpecs ? encodeRosterCompact(lastCustomSpecs.red.counts) : undefined,
    });
  }, [aarOpen, activeSeed, matchMode, sectorPreset, lastCustomSpecs]);

  const handleCloseFleetComposer = useCallback(() => {
    setFleetComposerOpen?.(false);
  }, [setFleetComposerOpen]);

  const handleLaunchCustomBattle = useCallback(
    (blueSpec: TeamFleetSpec, redSpec: TeamFleetSpec) => {
      const nextSpecs = { blue: blueSpec, red: redSpec };
      setLocalCustomSpecs(nextSpecs);
      setActiveCustomSpecs?.(nextSpecs);
      setDismissedEndedTick(null);
      const workerOnly = shouldRenderWorkerShipsOnly();
      if (!workerOnly && state) {
        enqueuePostPhysicsMutation(state, () => {
          launchCustomFleetBattle(state, blueSpec, redSpec, matchMode);
        });
      }
      bridge?.launchCustomFleet(blueSpec, redSpec, matchMode);
      setFleetComposerOpen?.(false);
    },
    [state, bridge, matchMode, setFleetComposerOpen, setActiveCustomSpecs],
  );

  const handleCloseAar = useCallback(() => {
    setDismissedEndedTick(endedKey ?? 0);
  }, [endedKey]);

  const handleRematch = useCallback(() => {
    setDismissedEndedTick(null);
    const workerOnly = shouldRenderWorkerShipsOnly();
    if (lastCustomSpecs) {
      if (!workerOnly && state) {
        enqueuePostPhysicsMutation(state, () => {
          launchCustomFleetBattle(state, lastCustomSpecs.blue, lastCustomSpecs.red, matchMode);
        });
      }
      bridge?.launchCustomFleet(lastCustomSpecs.blue, lastCustomSpecs.red, matchMode);
      return;
    }
    if (!workerOnly && state) {
      requestReset(state);
      if (matchMode !== 'annihilation') {
        enqueuePostPhysicsMutation(state, () => {
          initMatchMode(state, matchMode);
        });
      }
    }
    bridge?.reset(matchMode);
  }, [state, bridge, lastCustomSpecs, matchMode]);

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
      {progressionPanelEnabled ? (
        <Suspense fallback={null}>
          <LazyProgressionPanel />
        </Suspense>
      ) : null}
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
        <MatchObjectiveBanner snapshot={objectiveSnapshot} />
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
      {fleetComposerOpen ? (
        <Suspense fallback={null}>
          <LazyFleetComposerPanel
            open={fleetComposerOpen}
            initialBlue={lastCustomSpecs?.blue}
            initialRed={lastCustomSpecs?.red}
            onClose={handleCloseFleetComposer}
            onLaunch={handleLaunchCustomBattle}
          />
        </Suspense>
      ) : null}
      {aarOpen ? (
        <Suspense fallback={null}>
          <LazyAfterActionReportModal
            open={aarOpen}
            report={aarReport}
            shareUrl={shareUrl}
            onClose={handleCloseAar}
            onRematch={handleRematch}
          />
        </Suspense>
      ) : null}
    </div>
  );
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
