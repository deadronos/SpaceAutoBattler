import React from 'react';
import { afterEach, describe, expect, it } from 'vite-plus/test';
import { cleanup, render, screen } from '@testing-library/react';
import {
  MatchObjectiveBanner,
  formatZoneOwnerLabel,
} from '../../src/components/MatchObjectiveBanner.js';
import { getZoneOwnerColorHex } from '../../src/components/layers/MatchObjectiveLayer.js';
import {
  areMatchObjectiveSnapshotsEqual,
  buildMatchObjectiveSnapshot,
  type MatchObjectiveSnapshot,
} from '../../src/hooks/useMatchObjective.js';
import { createGameState, disposeGameState, spawnInitialFleets } from '../../src/game/state.js';
import { getMatchObjectiveState, initMatchMode } from '../../src/game/systems/matchModes.js';
import { CONTROL_ZONES_CONFIG, WAVE_SURVIVAL_CONFIG } from '../../src/config/matchModes.js';

afterEach(() => {
  cleanup();
});

function makeSnapshot(overrides: Partial<MatchObjectiveSnapshot>): MatchObjectiveSnapshot {
  return {
    mode: 'annihilation',
    zone: {
      blueTickets: 0,
      redTickets: 0,
      targetTickets: CONTROL_ZONES_CONFIG.targetTickets,
      owner: null,
    },
    wave: {
      waveNumber: 1,
      maxWaves: WAVE_SURVIVAL_CONFIG.maxWaves,
      wavesCleared: 0,
    },
    flagships: {
      blue: null,
      red: null,
    },
    ...overrides,
  };
}

describe('MatchObjectiveBanner & objective snapshots (#851)', () => {
  it('renders nothing for null snapshots or annihilation mode', () => {
    const { container, rerender } = render(<MatchObjectiveBanner snapshot={null} />);
    expect(container.firstChild).toBeNull();

    rerender(<MatchObjectiveBanner snapshot={makeSnapshot({ mode: 'annihilation' })} />);
    expect(container.firstChild).toBeNull();
  });

  it('renders Control Zones ticket progress bars and all owner badge states', () => {
    const snapshot = makeSnapshot({
      mode: 'control-zones',
      zone: { blueTickets: 45, redTickets: 20, targetTickets: 100, owner: 'blue' },
    });

    const { rerender } = render(<MatchObjectiveBanner snapshot={snapshot} />);
    expect(screen.getByTestId('objective-control-zones')).toBeTruthy();
    expect(screen.getByTestId('zone-owner-badge').textContent).toBe('Alliance');

    const bars = screen.getAllByRole('progressbar');
    expect(bars).toHaveLength(2);
    expect(bars[0]!.getAttribute('aria-label')).toBe('Alliance control tickets');
    expect(bars[0]!.getAttribute('aria-valuenow')).toBe('45');
    expect(bars[0]!.getAttribute('aria-valuemax')).toBe('100');
    expect(bars[1]!.getAttribute('aria-label')).toBe('Reavers control tickets');
    expect(bars[1]!.getAttribute('aria-valuenow')).toBe('20');

    rerender(
      <MatchObjectiveBanner
        snapshot={makeSnapshot({
          mode: 'control-zones',
          zone: { blueTickets: 45, redTickets: 60, targetTickets: 100, owner: 'red' },
        })}
      />,
    );
    expect(screen.getByTestId('zone-owner-badge').textContent).toBe('Reavers');

    rerender(
      <MatchObjectiveBanner
        snapshot={makeSnapshot({
          mode: 'control-zones',
          zone: { blueTickets: 45, redTickets: 60, targetTickets: 100, owner: 'contested' },
        })}
      />,
    );
    expect(screen.getByTestId('zone-owner-badge').textContent).toBe('Contested');

    rerender(
      <MatchObjectiveBanner
        snapshot={makeSnapshot({
          mode: 'control-zones',
          zone: { blueTickets: 0, redTickets: 0, targetTickets: 100, owner: null },
        })}
      />,
    );
    expect(screen.getByTestId('zone-owner-badge').textContent).toBe('Unclaimed');

    expect(formatZoneOwnerLabel('blue')).toBe('Alliance');
    expect(formatZoneOwnerLabel('red')).toBe('Reavers');
    expect(formatZoneOwnerLabel('contested')).toBe('Contested');
    expect(formatZoneOwnerLabel(null)).toBe('Unclaimed');
  });

  it('renders Wave Survival wave counter and waves-cleared summary', () => {
    render(
      <MatchObjectiveBanner
        snapshot={makeSnapshot({
          mode: 'wave-survival',
          wave: { waveNumber: 4, maxWaves: 10, wavesCleared: 3 },
        })}
      />,
    );

    expect(screen.getByTestId('objective-wave-survival')).toBeTruthy();
    expect(screen.getByTestId('wave-counter').textContent).toBe('Wave 4 / 10');
    expect(screen.getByTestId('waves-cleared').textContent).toContain('3');
  });

  it('renders Flagship Assassination vitals for living and destroyed flagships', () => {
    render(
      <MatchObjectiveBanner
        snapshot={makeSnapshot({
          mode: 'flagship',
          flagships: {
            blue: {
              id: 1,
              hull: 'carrier',
              alive: true,
              hp: 240,
              maxHp: 320,
              shield: 180,
              maxShield: 255,
            },
            red: {
              id: 2,
              hull: 'destroyer',
              alive: false,
              hp: 0,
              maxHp: 250,
              shield: 0,
              maxShield: 300,
            },
          },
        })}
      />,
    );

    expect(screen.getByTestId('objective-flagship')).toBeTruthy();
    expect(screen.getByTestId('flagship-blue-vitals').textContent).toContain('240 / 320 HP');
    expect(screen.getByTestId('flagship-blue-vitals').textContent).toContain('180 / 255 SHD');
    expect(screen.getByTestId('flagship-red-vitals').textContent).toContain('Destroyed');
  });

  it('builds stable snapshots from GameState and detects meaningful diffs', async () => {
    const state = await createGameState();
    try {
      spawnInitialFleets(state);

      initMatchMode(state, 'annihilation');
      expect(buildMatchObjectiveSnapshot(state, 'annihilation')).toBeNull();

      initMatchMode(state, 'control-zones');
      const snap1 = buildMatchObjectiveSnapshot(state, 'control-zones');
      const snap2 = buildMatchObjectiveSnapshot(state, 'control-zones');
      expect(snap1).not.toBeNull();
      expect(areMatchObjectiveSnapshotsEqual(snap1, snap2)).toBe(true);

      const obj = getMatchObjectiveState(state)!;
      obj.zone.blueTickets = 12;
      obj.zone.owner = 'blue';
      const snap3 = buildMatchObjectiveSnapshot(state, 'control-zones');
      expect(areMatchObjectiveSnapshotsEqual(snap1, snap3)).toBe(false);
      expect(snap3?.zone.blueTickets).toBe(12);
      expect(snap3?.zone.owner).toBe('blue');

      initMatchMode(state, 'flagship');
      const flagSnap = buildMatchObjectiveSnapshot(state, 'flagship');
      expect(flagSnap?.flagships.blue?.alive).toBe(true);
      expect(flagSnap?.flagships.red?.alive).toBe(true);
    } finally {
      disposeGameState(state);
    }
  });

  it('maps Control Zones owners to distinct 3D ring colors', () => {
    const colors = [
      getZoneOwnerColorHex('blue'),
      getZoneOwnerColorHex('red'),
      getZoneOwnerColorHex('contested'),
      getZoneOwnerColorHex(null),
    ];
    expect(new Set(colors).size).toBe(4);
  });
});
