import React from 'react';
import type { Team } from '../types/index.js';
import type { FlagshipStatusSnapshot, MatchObjectiveSnapshot } from '../hooks/useMatchObjective.js';

export interface MatchObjectiveBannerProps {
  snapshot: MatchObjectiveSnapshot | null;
}

/** Formats a Control Zones owner value into its HUD badge label. */
export function formatZoneOwnerLabel(owner: Team | 'contested' | null): string {
  if (owner === 'blue') return 'Alliance';
  if (owner === 'red') return 'Reavers';
  if (owner === 'contested') return 'Contested';
  return 'Unclaimed';
}

function getZoneOwnerModifier(owner: Team | 'contested' | null): string {
  if (owner === 'blue') return 'blue';
  if (owner === 'red') return 'red';
  if (owner === 'contested') return 'contested';
  return 'unclaimed';
}

function computeProgressLevel(value: number, max: number): number {
  if (max <= 0) return 0;
  const ratio = Math.max(0, Math.min(1, value / max));
  return Math.max(0, Math.min(20, Math.round(ratio * 20)));
}

function FlagshipRow({
  team,
  status,
}: {
  team: Team;
  status: FlagshipStatusSnapshot | null;
}): React.ReactElement {
  const teamLabel = team === 'blue' ? 'Alliance' : 'Reavers';
  const hpText = status
    ? status.alive
      ? `${status.hp} / ${status.maxHp} HP`
      : 'Destroyed'
    : 'Unassigned';
  const shieldText =
    status && status.alive && status.maxShield > 0
      ? ` · ${status.shield} / ${status.maxShield} SHD`
      : '';

  return (
    <div className={`objective-flagship objective-flagship--${team}`}>
      <div className="objective-flagship__header">
        <span className="objective-flagship__team">{teamLabel} Flagship</span>
        <span className="objective-flagship__hull">{status ? status.hull : '—'}</span>
      </div>
      <div className="objective-flagship__vitals" data-testid={`flagship-${team}-vitals`}>
        {hpText}
        {shieldText}
      </div>
    </div>
  );
}

/**
 * Renders mode-specific HUD objective status for Control Zones, Wave Survival,
 * and Flagship Assassination. Renders nothing in Annihilation mode.
 */
export function MatchObjectiveBanner({
  snapshot,
}: MatchObjectiveBannerProps): React.ReactElement | null {
  if (!snapshot || snapshot.mode === 'annihilation') {
    return null;
  }

  if (snapshot.mode === 'control-zones') {
    const { blueTickets, redTickets, targetTickets, owner } = snapshot.zone;
    const ownerLabel = formatZoneOwnerLabel(owner);
    const ownerModifier = getZoneOwnerModifier(owner);
    const blueLevel = computeProgressLevel(blueTickets, targetTickets);
    const redLevel = computeProgressLevel(redTickets, targetTickets);

    return (
      <section
        className="objective-banner"
        aria-label="Control Zones objective"
        data-testid="objective-control-zones"
      >
        <div className="objective-banner__header">
          <span className="objective-banner__title">Control Zones</span>
          <span
            className={`objective-badge objective-badge--${ownerModifier}`}
            data-testid="zone-owner-badge"
          >
            {ownerLabel}
          </span>
        </div>
        <div className="objective-tickets">
          <div className="objective-ticket-row">
            <div className="objective-ticket-row__label">
              <span>Alliance</span>
              <strong>
                {blueTickets} / {targetTickets}
              </strong>
            </div>
            <div
              className="progress"
              role="progressbar"
              aria-label="Alliance control tickets"
              aria-valuenow={blueTickets}
              aria-valuemin={0}
              aria-valuemax={targetTickets}
            >
              <span className={`progress-fill progress-fill--${blueLevel}`} />
            </div>
          </div>
          <div className="objective-ticket-row">
            <div className="objective-ticket-row__label">
              <span>Reavers</span>
              <strong>
                {redTickets} / {targetTickets}
              </strong>
            </div>
            <div
              className="progress"
              role="progressbar"
              aria-label="Reavers control tickets"
              aria-valuenow={redTickets}
              aria-valuemin={0}
              aria-valuemax={targetTickets}
            >
              <span className={`progress-fill progress-fill--${redLevel}`} />
            </div>
          </div>
        </div>
      </section>
    );
  }

  if (snapshot.mode === 'wave-survival') {
    const { waveNumber, maxWaves, wavesCleared } = snapshot.wave;
    return (
      <section
        className="objective-banner"
        aria-label="Wave Survival objective"
        data-testid="objective-wave-survival"
      >
        <div className="objective-banner__header">
          <span className="objective-banner__title">Wave Survival</span>
          <span className="objective-badge objective-badge--blue" data-testid="wave-counter">
            Wave {waveNumber} / {maxWaves}
          </span>
        </div>
        <div className="objective-wave-summary" data-testid="waves-cleared">
          Waves cleared: <strong>{wavesCleared}</strong>
        </div>
      </section>
    );
  }

  return (
    <section
      className="objective-banner"
      aria-label="Flagship Assassination objective"
      data-testid="objective-flagship"
    >
      <div className="objective-banner__header">
        <span className="objective-banner__title">Flagship Assassination</span>
      </div>
      <div className="objective-flagships">
        <FlagshipRow team="blue" status={snapshot.flagships.blue} />
        <FlagshipRow team="red" status={snapshot.flagships.red} />
      </div>
    </section>
  );
}
