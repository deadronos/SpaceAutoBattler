// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { GameState, ShipHull } from '../../src/types/index.js';
import {
  decodeMatchUrl,
  decodeRosterCompact,
  encodeMatchUrl,
  encodeRosterCompact,
} from '../../src/utils/matchUrlCodec.js';
import {
  buildAfterActionReport,
  clearMatchStats,
  recordMatchDamage,
  recordMatchKill,
  recordPdInterception,
} from '../../src/game/matchStats.js';
import { AfterActionReportModal } from '../../src/components/AfterActionReportModal.js';

function createMockGameState(
  overrides: {
    winner?: 'blue' | 'red' | 'draw' | null;
    endedAtTick?: number | null;
    step?: number;
    time?: number;
  } = {},
): GameState {
  return {
    time: overrides.time ?? 0,
    match: {
      phase: overrides.winner ? 'ended' : 'active',
      winner: overrides.winner ?? null,
      endedAtTick: overrides.endedAtTick ?? null,
      hasCombatants: true,
    },
    simulation: {
      step: overrides.step ?? 0.05,
    },
  } as unknown as GameState;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('matchUrlCodec', () => {
  it('round-trips compact rosters for full and partial hull counts', () => {
    const full: Record<ShipHull, number> = {
      fighter: 2,
      corvette: 1,
      frigate: 1,
      destroyer: 1,
      carrier: 1,
    };
    const encoded = encodeRosterCompact(full);
    expect(encoded).toBe('f2-c1-fr1-d1-ca1');
    expect(decodeRosterCompact(encoded)).toEqual(full);

    const partial: Record<ShipHull, number> = {
      fighter: 4,
      corvette: 0,
      frigate: 2,
      destroyer: 0,
      carrier: 0,
    };
    const partialEncoded = encodeRosterCompact(partial);
    expect(partialEncoded).toBe('f4-fr2');
    expect(decodeRosterCompact(partialEncoded)).toEqual(partial);

    const empty: Record<ShipHull, number> = {
      fighter: 0,
      corvette: 0,
      frigate: 0,
      destroyer: 0,
      carrier: 0,
    };
    expect(decodeRosterCompact(encodeRosterCompact(empty))).toEqual(empty);
  });

  it('rejects malformed compact roster strings', () => {
    expect(decodeRosterCompact('')).toBeNull();
    expect(decodeRosterCompact('   ')).toBeNull();
    expect(decodeRosterCompact('invalid')).toBeNull();
    expect(decodeRosterCompact('f2-f3')).toBeNull();
    expect(decodeRosterCompact('f-1')).toBeNull();
    expect(decodeRosterCompact('x2')).toBeNull();
    expect(decodeRosterCompact('f9999')).toBeNull();
  });

  it('round-trips shareable match URLs and handles relative/absolute bases', () => {
    const config = {
      seed: 133742,
      mode: 'skirmish',
      blue: 'f2-c1-fr1-d1-ca1',
      red: 'f3-d2',
      sector: 'nebula-core',
    };

    const url = encodeMatchUrl('https://example.com/battle', config);
    expect(decodeMatchUrl(url)).toEqual(config);

    const relativeUrl = encodeMatchUrl('/play', { seed: 99, mode: 'duel' });
    expect(relativeUrl).toBe('/play?seed=99&mode=duel');
    expect(decodeMatchUrl(relativeUrl)).toEqual({ seed: 99, mode: 'duel' });
    expect(decodeMatchUrl('?seed=42&sector=void_01')).toEqual({
      seed: 42,
      sector: 'void_01',
    });
  });

  it('safely ignores malformed URL parameters without throwing', () => {
    expect(decodeMatchUrl('')).toEqual({});
    expect(decodeMatchUrl('not a url %%%')).toEqual({});
    expect(decodeMatchUrl('?seed=-5&mode=bad%20mode!&blue=x9&red=f2-c1&sector=ok_sector')).toEqual({
      red: 'f2-c1',
      sector: 'ok_sector',
    });
    expect(decodeMatchUrl('?seed=999999999999999')).toEqual({});
    expect(decodeMatchUrl('?seed=12.34')).toEqual({});
  });
});

describe('matchStats', () => {
  it('accumulates damage, kills, losses, and PD interceptions per GameState', () => {
    const stateA = createMockGameState({ winner: 'blue', endedAtTick: 600, step: 0.05 });
    const stateB = createMockGameState({ winner: 'red', time: 18 });

    recordMatchDamage(stateA, {
      attackerId: 10,
      attackerTeam: 'blue',
      attackerHull: 'destroyer',
      damageType: 'kinetic',
      amount: 120,
    });
    recordMatchDamage(stateA, {
      attackerId: 10,
      attackerTeam: 'blue',
      attackerHull: 'destroyer',
      damageType: 'plasma',
      amount: 80,
    });
    recordMatchDamage(stateA, {
      attackerId: 20,
      attackerTeam: 'red',
      attackerHull: 'frigate',
      damageType: 'explosive',
      amount: 95,
    });
    recordMatchDamage(stateA, {
      attackerId: 10,
      attackerTeam: 'blue',
      attackerHull: 'destroyer',
      damageType: 'ion',
      amount: -50, // ignored
    });

    recordMatchKill(stateA, {
      killerId: 10,
      killerTeam: 'blue',
      killerHull: 'destroyer',
      victimHull: 'frigate',
    });
    recordPdInterception(stateA, 'blue');
    recordPdInterception(stateA, 'blue');
    recordPdInterception(stateA, 'red');

    // Separate GameState remains isolated
    recordMatchDamage(stateB, {
      attackerId: 99,
      attackerTeam: 'red',
      attackerHull: 'carrier',
      damageType: 'ion',
      amount: 500,
    });

    const reportA = buildAfterActionReport(stateA);
    expect(reportA.winner).toBe('blue');
    expect(reportA.durationSeconds).toBe(30);
    expect(reportA.teamStats).toEqual({
      blue: { damageDealt: 200, kills: 1, losses: 0 },
      red: { damageDealt: 95, kills: 0, losses: 1 },
    });
    expect(reportA.damageByType).toEqual({
      kinetic: 120,
      plasma: 80,
      ion: 0,
      explosive: 95,
    });
    expect(reportA.pdInterceptions).toEqual({ blue: 2, red: 1 });
    expect(reportA.mvpShip).toEqual({
      id: 10,
      team: 'blue',
      hull: 'destroyer',
      damageDealt: 200,
      kills: 1,
    });

    const reportB = buildAfterActionReport(stateB);
    expect(reportB.durationSeconds).toBe(18);
    expect(reportB.teamStats.red.damageDealt).toBe(500);
    expect(reportB.mvpShip?.id).toBe(99);

    clearMatchStats(stateA);
    const cleared = buildAfterActionReport(stateA);
    expect(cleared.teamStats.blue.damageDealt).toBe(0);
    expect(cleared.mvpShip).toBeNull();
  });

  it('breaks MVP ties deterministically by damageDealt, then kills, then lowest id', () => {
    const state = createMockGameState({ winner: 'draw', time: 45 });

    // Equal damage (300), ship 5 has more kills than ship 2
    recordMatchDamage(state, {
      attackerId: 2,
      attackerTeam: 'blue',
      attackerHull: 'corvette',
      damageType: 'kinetic',
      amount: 300,
    });
    recordMatchDamage(state, {
      attackerId: 5,
      attackerTeam: 'red',
      attackerHull: 'corvette',
      damageType: 'kinetic',
      amount: 300,
    });
    recordMatchKill(state, {
      killerId: 5,
      killerTeam: 'red',
      killerHull: 'corvette',
      victimHull: 'fighter',
    });

    expect(buildAfterActionReport(state).mvpShip?.id).toBe(5);

    // Give ship 2 a kill as well -> equal damage (300) and equal kills (1), lowest id (2) wins
    recordMatchKill(state, {
      killerId: 2,
      killerTeam: 'blue',
      killerHull: 'corvette',
      victimHull: 'fighter',
    });
    expect(buildAfterActionReport(state).mvpShip?.id).toBe(2);
  });
});

describe('AfterActionReportModal', () => {
  const sampleReport = {
    winner: 'blue' as const,
    durationSeconds: 75,
    teamStats: {
      blue: { damageDealt: 1420, kills: 4, losses: 1 },
      red: { damageDealt: 890, kills: 1, losses: 4 },
    },
    damageByType: {
      kinetic: 620,
      plasma: 800,
      ion: 310,
      explosive: 580,
    },
    pdInterceptions: { blue: 7, red: 3 },
    mvpShip: {
      id: 14,
      team: 'blue' as const,
      hull: 'destroyer' as const,
      damageDealt: 780,
      kills: 2,
    },
  };

  it('does not render when closed or when report is null', () => {
    const { rerender } = render(
      React.createElement(AfterActionReportModal, {
        open: false,
        report: sampleReport,
        onClose: vi.fn(),
        onRematch: vi.fn(),
      }),
    );
    expect(screen.queryByRole('dialog')).toBeNull();

    rerender(
      React.createElement(AfterActionReportModal, {
        open: true,
        report: null,
        onClose: vi.fn(),
        onRematch: vi.fn(),
      }),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('renders report metrics and triggers rematch, close, and Escape callbacks', () => {
    const onClose = vi.fn();
    const onRematch = vi.fn();

    render(
      React.createElement(AfterActionReportModal, {
        open: true,
        report: sampleReport,
        shareUrl: 'https://example.com/?seed=42',
        onClose,
        onRematch,
      }),
    );

    expect(screen.getByRole('dialog')).toBeDefined();
    expect(screen.getByText('Alliance Victory')).toBeDefined();
    expect(screen.getByText('Duration: 1:15')).toBeDefined();
    expect(screen.getByText(/Alliance Destroyer #14/)).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: 'Rematch' }));
    expect(onRematch).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('copies the shareable battle link using navigator.clipboard and shows Copied! feedback', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    render(
      React.createElement(AfterActionReportModal, {
        open: true,
        report: sampleReport,
        shareUrl: 'https://example.com/?seed=42&mode=skirmish',
        onClose: vi.fn(),
        onRematch: vi.fn(),
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Copy Battle Link' }));

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('https://example.com/?seed=42&mode=skirmish');
      expect(screen.getByRole('button', { name: 'Copied!' })).toBeDefined();
    });
  });

  it('falls back to document.execCommand copy when navigator.clipboard is unavailable', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: undefined,
      configurable: true,
    });
    const execCommand = vi.fn().mockReturnValue(true);
    Object.defineProperty(document, 'execCommand', {
      value: execCommand,
      configurable: true,
    });

    render(
      React.createElement(AfterActionReportModal, {
        open: true,
        report: sampleReport,
        shareUrl: 'https://example.com/?seed=777',
        onClose: vi.fn(),
        onRematch: vi.fn(),
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Copy Battle Link' }));

    await waitFor(() => {
      expect(execCommand).toHaveBeenCalledWith('copy');
      expect(screen.getByRole('button', { name: 'Copied!' })).toBeDefined();
    });
  });
});
