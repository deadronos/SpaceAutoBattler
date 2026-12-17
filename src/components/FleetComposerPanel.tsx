import { useCallback, useEffect, useId, useState } from 'react';
import type React from 'react';
import type { ShipHull, Team } from '../types/index.js';
import {
  DEFAULT_FLEET_BUDGET,
  FLEET_DOCTRINE_OPTIONS,
  FLEET_PRESET_LIST,
  FLEET_PRESETS,
  FORMATION_PRESET_OPTIONS,
  HULL_POINT_COSTS,
  SHIP_HULL_ORDER,
  cloneTeamFleetSpec,
  computeFleetCost,
  computeFleetShipCount,
  isFleetWithinBudget,
  type FleetDoctrine,
  type FormationPreset,
  type TeamFleetSpec,
} from '../config/fleetComposer.js';

export interface FleetComposerPanelProps {
  open: boolean;
  budget?: number;
  initialBlue?: TeamFleetSpec;
  initialRed?: TeamFleetSpec;
  onClose: () => void;
  onLaunch: (blue: TeamFleetSpec, red: TeamFleetSpec) => void;
}

const HULL_LABELS: Record<ShipHull, string> = {
  fighter: 'Fighter',
  corvette: 'Corvette',
  frigate: 'Frigate',
  destroyer: 'Destroyer',
  carrier: 'Carrier',
};

const TEAM_LABELS: Record<Team, string> = {
  blue: 'Blue Fleet',
  red: 'Red Fleet',
};

function getDefaultSpec(initial?: TeamFleetSpec): TeamFleetSpec {
  return cloneTeamFleetSpec(initial ?? FLEET_PRESETS['standard-taskforce'].spec);
}

interface TeamColumnProps {
  team: Team;
  spec: TeamFleetSpec;
  budget: number;
  onChange: (next: TeamFleetSpec) => void;
}

function TeamFleetColumn({ team, spec, budget, onChange }: TeamColumnProps): React.ReactElement {
  const teamLabel = TEAM_LABELS[team];
  const teamPrefix = team === 'blue' ? 'Blue' : 'Red';
  const accentColor = team === 'blue' ? 'var(--blue, #5ab8ff)' : 'var(--red, #ff6f6f)';
  const cost = computeFleetCost(spec.counts);
  const shipCount = computeFleetShipCount(spec.counts);
  const withinBudget = isFleetWithinBudget(spec.counts, budget);
  const isEmpty = shipCount === 0;
  const formationId = useId();
  const doctrineId = useId();

  const handleAdjustHull = (hull: ShipHull, delta: number) => {
    const current = spec.counts[hull] ?? 0;
    const nextCount = Math.max(0, current + delta);
    if (nextCount === current) return;
    onChange({
      ...spec,
      counts: {
        ...spec.counts,
        [hull]: nextCount,
      },
    });
  };

  const handleApplyPreset = (presetSpec: TeamFleetSpec) => {
    onChange(cloneTeamFleetSpec(presetSpec));
  };

  const handleFormationChange = (event: React.ChangeEvent<HTMLSelectElement>) => {
    onChange({
      ...spec,
      formation: event.target.value as FormationPreset,
    });
  };

  const handleDoctrineChange = (event: React.ChangeEvent<HTMLSelectElement>) => {
    onChange({
      ...spec,
      doctrine: event.target.value as FleetDoctrine,
    });
  };

  return (
    <section
      className={`fleet-composer__column fleet-composer__column--${team}`}
      aria-label={teamLabel}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '12px',
        padding: '14px',
        borderRadius: '10px',
        border: `1px solid ${withinBudget ? 'var(--panel-border, rgba(90, 184, 255, 0.3))' : 'rgba(255, 111, 111, 0.75)'}`,
        background: 'rgba(7, 15, 32, 0.65)',
      }}
    >
      <div
        className="fleet-composer__column-header"
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
        }}
      >
        <h3
          className="fleet-composer__team-title"
          style={{ margin: 0, fontSize: '1rem', fontWeight: 700, color: accentColor }}
        >
          {teamLabel}
        </h3>
        <div
          className={`fleet-composer__budget${withinBudget ? '' : ' fleet-composer__budget--over'}`}
          data-testid={`${team}-budget`}
          style={{
            fontSize: '0.875rem',
            fontWeight: 600,
            color: withinBudget ? '#e3f1ff' : '#ff8c8c',
            fontVariantNumeric: 'tabular-nums',
          }}
        >
          {cost} / {budget} pts
        </div>
      </div>

      <div
        className="fleet-composer__presets"
        role="group"
        aria-label={`${teamPrefix} presets`}
        style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}
      >
        {FLEET_PRESET_LIST.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className="fleet-composer__preset-btn"
            onClick={() => handleApplyPreset(preset.spec)}
            style={{
              padding: '4px 8px',
              fontSize: '0.75rem',
              borderRadius: '6px',
              border: '1px solid rgba(90, 184, 255, 0.28)',
              background: 'rgba(15, 29, 58, 0.75)',
              color: '#d9ebff',
              cursor: 'pointer',
            }}
          >
            {preset.label}
          </button>
        ))}
      </div>

      <div
        className="fleet-composer__roster"
        style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}
      >
        {SHIP_HULL_ORDER.map((hull) => {
          const count = spec.counts[hull] ?? 0;
          const hullLabel = HULL_LABELS[hull];
          const hullCost = HULL_POINT_COSTS[hull];
          return (
            <div
              key={hull}
              className="fleet-composer__hull-row"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '10px',
                padding: '6px 8px',
                borderRadius: '6px',
                background: 'rgba(10, 22, 46, 0.55)',
              }}
            >
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                <span style={{ fontSize: '0.875rem', fontWeight: 600, color: '#e9f3ff' }}>
                  {hullLabel}
                </span>
                <span style={{ fontSize: '0.75rem', color: '#9bb8d8' }}>{hullCost} pts</span>
              </div>

              <div
                className="fleet-composer__stepper"
                style={{ display: 'flex', alignItems: 'center', gap: '8px' }}
              >
                <button
                  type="button"
                  aria-label={`Decrease ${teamPrefix} ${hullLabel}`}
                  disabled={count <= 0}
                  onClick={() => handleAdjustHull(hull, -1)}
                  style={{
                    width: '28px',
                    height: '28px',
                    borderRadius: '6px',
                    border: '1px solid rgba(90, 184, 255, 0.3)',
                    background: count <= 0 ? 'rgba(15, 29, 58, 0.3)' : 'rgba(15, 29, 58, 0.9)',
                    color: count <= 0 ? '#687d96' : '#e9f3ff',
                    cursor: count <= 0 ? 'not-allowed' : 'pointer',
                  }}
                >
                  -
                </button>
                <span
                  data-testid={`${team}-${hull}-count`}
                  aria-label={`${teamPrefix} ${hullLabel} count`}
                  style={{
                    minWidth: '24px',
                    textAlign: 'center',
                    fontSize: '0.875rem',
                    fontWeight: 600,
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  {count}
                </span>
                <button
                  type="button"
                  aria-label={`Increase ${teamPrefix} ${hullLabel}`}
                  onClick={() => handleAdjustHull(hull, 1)}
                  style={{
                    width: '28px',
                    height: '28px',
                    borderRadius: '6px',
                    border: '1px solid rgba(90, 184, 255, 0.3)',
                    background: 'rgba(15, 29, 58, 0.9)',
                    color: '#e9f3ff',
                    cursor: 'pointer',
                  }}
                >
                  +
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <div
        className="fleet-composer__selectors"
        style={{
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          gap: '10px',
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <label htmlFor={formationId} style={{ fontSize: '0.75rem', color: '#9bb8d8' }}>
            Formation
          </label>
          <select
            id={formationId}
            aria-label={`${teamPrefix} Formation`}
            value={spec.formation}
            onChange={handleFormationChange}
            style={{
              padding: '6px 8px',
              borderRadius: '6px',
              border: '1px solid rgba(90, 184, 255, 0.3)',
              background: 'rgba(10, 22, 46, 0.9)',
              color: '#e9f3ff',
              fontSize: '0.8125rem',
            }}
          >
            {FORMATION_PRESET_OPTIONS.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <label htmlFor={doctrineId} style={{ fontSize: '0.75rem', color: '#9bb8d8' }}>
            Doctrine
          </label>
          <select
            id={doctrineId}
            aria-label={`${teamPrefix} Doctrine`}
            value={spec.doctrine}
            onChange={handleDoctrineChange}
            style={{
              padding: '6px 8px',
              borderRadius: '6px',
              border: '1px solid rgba(90, 184, 255, 0.3)',
              background: 'rgba(10, 22, 46, 0.9)',
              color: '#e9f3ff',
              fontSize: '0.8125rem',
            }}
          >
            {FLEET_DOCTRINE_OPTIONS.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {!withinBudget ? (
        <p role="status" style={{ margin: 0, fontSize: '0.75rem', color: '#ff8c8c' }}>
          {teamLabel} exceeds the {budget} pt budget.
        </p>
      ) : isEmpty ? (
        <p role="status" style={{ margin: 0, fontSize: '0.75rem', color: '#ffcf7a' }}>
          {teamLabel} must contain at least 1 ship.
        </p>
      ) : null}
    </section>
  );
}

/**
 * Accessible pre-match fleet composer modal allowing point-buy hull selection,
 * quick presets, spatial formation, and fleet doctrine for both teams.
 */
export function FleetComposerPanel({
  open,
  budget = DEFAULT_FLEET_BUDGET,
  initialBlue,
  initialRed,
  onClose,
  onLaunch,
}: FleetComposerPanelProps): React.ReactElement | null {
  if (!open) {
    return null;
  }

  return (
    <FleetComposerModalContent
      budget={budget}
      initialBlue={initialBlue}
      initialRed={initialRed}
      onClose={onClose}
      onLaunch={onLaunch}
    />
  );
}

function FleetComposerModalContent({
  budget,
  initialBlue,
  initialRed,
  onClose,
  onLaunch,
}: Omit<FleetComposerPanelProps, 'open'> & { budget: number }): React.ReactElement {
  const titleId = useId();
  const [blueSpec, setBlueSpec] = useState<TeamFleetSpec>(() => getDefaultSpec(initialBlue));
  const [redSpec, setRedSpec] = useState<TeamFleetSpec>(() => getDefaultSpec(initialRed));

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  const handleLaunch = useCallback(() => {
    onLaunch(cloneTeamFleetSpec(blueSpec), cloneTeamFleetSpec(redSpec));
  }, [blueSpec, redSpec, onLaunch]);

  const effectiveBudget = Number.isFinite(budget) && budget >= 0 ? budget : DEFAULT_FLEET_BUDGET;
  const blueValid =
    computeFleetShipCount(blueSpec.counts) > 0 &&
    isFleetWithinBudget(blueSpec.counts, effectiveBudget);
  const redValid =
    computeFleetShipCount(redSpec.counts) > 0 &&
    isFleetWithinBudget(redSpec.counts, effectiveBudget);
  const launchDisabled = !blueValid || !redValid;

  return (
    <div
      className="fleet-composer__backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1000,
        pointerEvents: 'auto',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '16px',
        background: 'rgba(3, 6, 16, 0.76)',
        backdropFilter: 'blur(6px)',
      }}
    >
      <div
        className="fleet-composer__dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        style={{
          width: 'min(920px, 100%)',
          maxHeight: '90vh',
          overflowY: 'auto',
          display: 'flex',
          flexDirection: 'column',
          gap: '16px',
          padding: '20px',
          borderRadius: '14px',
          border: '1px solid var(--panel-border, rgba(90, 184, 255, 0.3))',
          background: 'var(--panel-bg, rgba(7, 15, 32, 0.92))',
          color: '#e9f3ff',
          boxShadow: '0 24px 64px rgba(0, 0, 0, 0.6)',
        }}
      >
        <div
          className="fleet-composer__header"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
          }}
        >
          <div>
            <h2 id={titleId} style={{ margin: 0, fontSize: '1.25rem', fontWeight: 700 }}>
              Pre-Match Fleet Composer
            </h2>
            <p style={{ margin: '4px 0 0', fontSize: '0.8125rem', color: '#9bb8d8' }}>
              Configure hull rosters, spatial formations, and squad doctrines within{' '}
              {effectiveBudget} pts per fleet.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close fleet composer"
            onClick={onClose}
            style={{
              padding: '6px 10px',
              borderRadius: '8px',
              border: '1px solid rgba(90, 184, 255, 0.3)',
              background: 'rgba(15, 29, 58, 0.8)',
              color: '#e9f3ff',
              cursor: 'pointer',
            }}
          >
            Close
          </button>
        </div>

        <div
          className="fleet-composer__columns"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
            gap: '16px',
          }}
        >
          <TeamFleetColumn
            team="blue"
            spec={blueSpec}
            budget={effectiveBudget}
            onChange={setBlueSpec}
          />
          <TeamFleetColumn
            team="red"
            spec={redSpec}
            budget={effectiveBudget}
            onChange={setRedSpec}
          />
        </div>

        <div
          className="fleet-composer__footer"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: '10px',
          }}
        >
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: '8px 14px',
              borderRadius: '8px',
              border: '1px solid rgba(90, 184, 255, 0.3)',
              background: 'transparent',
              color: '#d9ebff',
              cursor: 'pointer',
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={launchDisabled}
            onClick={handleLaunch}
            style={{
              padding: '8px 18px',
              borderRadius: '8px',
              border: '1px solid rgba(90, 184, 255, 0.5)',
              background: launchDisabled ? 'rgba(40, 62, 94, 0.5)' : 'rgba(40, 130, 220, 0.9)',
              color: launchDisabled ? '#8ca4c0' : '#ffffff',
              fontWeight: 700,
              cursor: launchDisabled ? 'not-allowed' : 'pointer',
            }}
          >
            Launch Battle
          </button>
        </div>
      </div>
    </div>
  );
}
