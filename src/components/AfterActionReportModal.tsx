import { useEffect, useId, useState } from 'react';
import type React from 'react';
import type { AfterActionReport } from '../game/matchStats.js';
import type { DamageType, MatchWinner, ShipHull, Team } from '../types/index.js';

export interface AfterActionReportModalProps {
  open: boolean;
  report: AfterActionReport | null;
  shareUrl?: string;
  onClose: () => void;
  onRematch: () => void;
}

const DAMAGE_TYPES: readonly DamageType[] = ['kinetic', 'plasma', 'ion', 'explosive'];

const HULL_LABELS: Record<ShipHull, string> = {
  fighter: 'Fighter',
  corvette: 'Corvette',
  frigate: 'Frigate',
  destroyer: 'Destroyer',
  carrier: 'Carrier',
};

const TEAM_LABELS: Record<Team, string> = {
  blue: 'Alliance',
  red: 'Reavers',
};

function formatWinnerBanner(winner: MatchWinner): string {
  if (winner === 'blue') return 'Alliance Victory';
  if (winner === 'red') return 'Reavers Victory';
  if (winner === 'draw') return 'Mutual Destruction — Draw';
  return 'After-Action Report';
}

function formatDuration(seconds: number): string {
  const safe = Math.max(0, Number.isFinite(seconds) ? Math.round(seconds) : 0);
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function formatNumber(value: number): string {
  return Math.round(Number.isFinite(value) ? value : 0).toLocaleString('en-US');
}

async function copyTextWithFallback(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback
    }
  }

  if (typeof document === 'undefined') {
    return false;
  }

  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();

  let copied = false;
  try {
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  } finally {
    document.body.removeChild(textarea);
  }

  return copied;
}

/**
 * Modal displaying post-match telemetry, MVP highlight, and shareable battle link controls.
 */
export function AfterActionReportModal({
  open,
  report,
  shareUrl,
  onClose,
  onRematch,
}: AfterActionReportModalProps): React.ReactElement | null {
  if (!open || !report) {
    return null;
  }

  return (
    <AfterActionReportModalContent
      report={report}
      shareUrl={shareUrl}
      onClose={onClose}
      onRematch={onRematch}
    />
  );
}

function AfterActionReportModalContent({
  report,
  shareUrl,
  onClose,
  onRematch,
}: Omit<AfterActionReportModalProps, 'open' | 'report'> & {
  report: NonNullable<AfterActionReportModalProps['report']>;
}): React.ReactElement {
  const titleId = useId();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        onClose();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  const resolvedShareUrl = shareUrl ?? (typeof window !== 'undefined' ? window.location.href : '');

  const handleCopy = async (): Promise<void> => {
    if (!resolvedShareUrl) return;
    const ok = await copyTextWithFallback(resolvedShareUrl);
    if (ok) {
      setCopied(true);
    }
  };

  const winnerColor =
    report.winner === 'blue'
      ? 'var(--blue, #5ab8ff)'
      : report.winner === 'red'
        ? 'var(--red, #ff6f6f)'
        : '#e3f1ff';

  return (
    <div
      role="presentation"
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1000,
        pointerEvents: 'auto',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'rgba(3, 6, 16, 0.72)',
        backdropFilter: 'blur(4px)',
        padding: '1rem',
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
        style={{
          width: 'min(560px, 100%)',
          maxHeight: '90vh',
          overflowY: 'auto',
          backgroundColor: 'var(--panel-bg, rgba(7, 15, 32, 0.94))',
          border: '1px solid var(--panel-border, rgba(90, 184, 255, 0.35))',
          borderRadius: '12px',
          padding: '1.25rem 1.5rem',
          color: '#e3f1ff',
          boxShadow: '0 18px 48px rgba(0, 0, 0, 0.6)',
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'baseline',
            gap: '1rem',
            marginBottom: '1rem',
            borderBottom: '1px solid rgba(90, 184, 255, 0.2)',
            paddingBottom: '0.75rem',
          }}
        >
          <h2 id={titleId} style={{ margin: 0, fontSize: '1.25rem', color: winnerColor }}>
            {formatWinnerBanner(report.winner)}
          </h2>
          <span style={{ fontSize: '0.875rem', opacity: 0.85 }}>
            Duration: {formatDuration(report.durationSeconds)}
          </span>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
            gap: '0.75rem',
            marginBottom: '1rem',
          }}
        >
          {(['blue', 'red'] as const).map((team) => {
            const stats = report.teamStats[team];
            const pd = report.pdInterceptions[team];
            const accent = team === 'blue' ? 'var(--blue, #5ab8ff)' : 'var(--red, #ff6f6f)';

            return (
              <section
                key={team}
                aria-label={`${TEAM_LABELS[team]} summary`}
                style={{
                  border: `1px solid ${accent}`,
                  borderRadius: '8px',
                  padding: '0.75rem',
                  backgroundColor: 'rgba(255, 255, 255, 0.03)',
                }}
              >
                <h3 style={{ margin: '0 0 0.5rem', fontSize: '0.95rem', color: accent }}>
                  {TEAM_LABELS[team]}
                </h3>
                <dl style={{ margin: 0, display: 'grid', gap: '0.25rem', fontSize: '0.85rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <dt>Damage Dealt</dt>
                    <dd style={{ margin: 0, fontWeight: 600 }}>
                      {formatNumber(stats.damageDealt)}
                    </dd>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <dt>Kills</dt>
                    <dd style={{ margin: 0, fontWeight: 600 }}>{stats.kills}</dd>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <dt>PD Interceptions</dt>
                    <dd style={{ margin: 0, fontWeight: 600 }}>{pd}</dd>
                  </div>
                </dl>
              </section>
            );
          })}
        </div>

        <section aria-label="Damage by type" style={{ marginBottom: '1rem' }}>
          <h3 style={{ margin: '0 0 0.5rem', fontSize: '0.9rem', opacity: 0.9 }}>Damage by Type</h3>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
              gap: '0.5rem',
            }}
          >
            {DAMAGE_TYPES.map((type) => (
              <div
                key={type}
                style={{
                  border: '1px solid rgba(90, 184, 255, 0.2)',
                  borderRadius: '6px',
                  padding: '0.5rem',
                  textAlign: 'center',
                }}
              >
                <div style={{ fontSize: '0.75rem', textTransform: 'capitalize', opacity: 0.8 }}>
                  {type}
                </div>
                <div style={{ fontSize: '0.9rem', fontWeight: 600 }}>
                  {formatNumber(report.damageByType[type])}
                </div>
              </div>
            ))}
          </div>
        </section>

        <section
          aria-label="MVP ship"
          style={{
            border: '1px solid rgba(255, 215, 110, 0.35)',
            borderRadius: '8px',
            padding: '0.75rem',
            marginBottom: '1.25rem',
            backgroundColor: 'rgba(255, 215, 110, 0.06)',
          }}
        >
          <h3 style={{ margin: '0 0 0.35rem', fontSize: '0.9rem', color: '#ffd76e' }}>MVP Ship</h3>
          {report.mvpShip ? (
            <p style={{ margin: 0, fontSize: '0.875rem' }}>
              <strong>
                {TEAM_LABELS[report.mvpShip.team]} {HULL_LABELS[report.mvpShip.hull]} #
                {report.mvpShip.id}
              </strong>{' '}
              — {formatNumber(report.mvpShip.damageDealt)} dmg · {report.mvpShip.kills} kills
            </p>
          ) : (
            <p style={{ margin: 0, fontSize: '0.875rem', opacity: 0.75 }}>
              No combat telemetry recorded.
            </p>
          )}
        </section>

        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'flex-end',
            gap: '0.5rem',
          }}
        >
          <button
            type="button"
            onClick={() => void handleCopy()}
            disabled={!resolvedShareUrl}
            style={{
              padding: '0.5rem 0.9rem',
              borderRadius: '6px',
              border: '1px solid rgba(90, 184, 255, 0.45)',
              backgroundColor: 'rgba(90, 184, 255, 0.14)',
              color: '#e3f1ff',
              cursor: resolvedShareUrl ? 'pointer' : 'not-allowed',
            }}
          >
            {copied ? 'Copied!' : 'Copy Battle Link'}
          </button>
          <button
            type="button"
            onClick={onRematch}
            style={{
              padding: '0.5rem 0.9rem',
              borderRadius: '6px',
              border: '1px solid rgba(90, 184, 255, 0.6)',
              backgroundColor: 'rgba(90, 184, 255, 0.28)',
              color: '#ffffff',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Rematch
          </button>
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: '0.5rem 0.9rem',
              borderRadius: '6px',
              border: '1px solid rgba(255, 255, 255, 0.25)',
              backgroundColor: 'transparent',
              color: '#e3f1ff',
              cursor: 'pointer',
            }}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
