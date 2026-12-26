// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import {
  DEFAULT_FLEET_BUDGET,
  FLEET_PRESETS,
  FLEET_PRESET_LIST,
  HULL_POINT_COSTS,
  computeFleetCost,
  computeFleetShipCount,
  computeFormationOffsets,
  createEmptyRosterCounts,
  expandRosterToHulls,
  isFleetWithinBudget,
  type FleetPresetId,
  type FormationPreset,
  type TeamFleetSpec,
} from '../../src/config/fleetComposer.js';
import { FleetComposerPanel } from '../../src/components/FleetComposerPanel.js';

afterEach(() => {
  cleanup();
});

describe('fleetComposer config & helpers', () => {
  it('defines exact hull point costs and default budget', () => {
    expect(DEFAULT_FLEET_BUDGET).toBe(1000);
    expect(HULL_POINT_COSTS).toEqual({
      fighter: 50,
      corvette: 120,
      frigate: 180,
      destroyer: 400,
      carrier: 520,
    });
  });

  it('computes fleet cost and enforces budget limits', () => {
    const counts = {
      fighter: 2, // 100
      corvette: 2, // 240
      frigate: 1, // 180
      destroyer: 1, // 400
      carrier: 0, // 0
    };
    expect(computeFleetCost(counts)).toBe(920);
    expect(isFleetWithinBudget(counts)).toBe(true);
    expect(isFleetWithinBudget(counts, 920)).toBe(true);
    expect(isFleetWithinBudget(counts, 919)).toBe(false);

    const overBudget = { ...counts, carrier: 1 }; // 1440
    expect(computeFleetCost(overBudget)).toBe(1440);
    expect(isFleetWithinBudget(overBudget)).toBe(false);

    expect(isFleetWithinBudget({ ...createEmptyRosterCounts(), fighter: -1 })).toBe(false);
    expect(isFleetWithinBudget({ ...createEmptyRosterCounts(), fighter: 1.5 })).toBe(false);
  });

  it('expands roster counts into deterministic ordered hull lists', () => {
    const hulls = expandRosterToHulls({
      fighter: 2,
      corvette: 1,
      frigate: 0,
      destroyer: 1,
      carrier: 1,
    });
    expect(hulls).toEqual(['fighter', 'fighter', 'corvette', 'destroyer', 'carrier']);
  });

  it('validates all curated fleet presets are non-empty and within budget', () => {
    const requiredIds: FleetPresetId[] = [
      'standard-taskforce',
      'carrier-wing',
      'destroyer-wall',
      'wolfpack',
    ];
    for (const id of requiredIds) {
      const preset = FLEET_PRESETS[id];
      expect(preset).toBeDefined();
      expect(computeFleetShipCount(preset.spec.counts)).toBeGreaterThan(0);
      expect(isFleetWithinBudget(preset.spec.counts, DEFAULT_FLEET_BUDGET)).toBe(true);
    }
    expect(FLEET_PRESET_LIST.length).toBeGreaterThanOrEqual(4);
  });

  it('computes deterministic formation offsets for all 4 formations', () => {
    const hulls = expandRosterToHulls(FLEET_PRESETS['carrier-wing'].spec.counts);
    const formations: FormationPreset[] = ['line', 'wedge', 'carrier-screen', 'flank'];

    expect(computeFormationOffsets([], 'line', 120, 1)).toEqual([]);

    for (const formation of formations) {
      const blueA = computeFormationOffsets(hulls, formation, 120, -1);
      const blueB = computeFormationOffsets(hulls, formation, 120, -1);
      const red = computeFormationOffsets(hulls, formation, 120, 1);

      expect(blueA).toEqual(blueB);
      expect(blueA).toHaveLength(hulls.length);
      expect(red).toHaveLength(hulls.length);

      for (const pos of [...blueA, ...red]) {
        expect(Number.isFinite(pos.x)).toBe(true);
        expect(Number.isFinite(pos.y)).toBe(true);
        expect(Number.isFinite(pos.z)).toBe(true);
        expect(Object.is(pos.x, -0)).toBe(false);
        expect(Object.is(pos.y, -0)).toBe(false);
        expect(Object.is(pos.z, -0)).toBe(false);
      }
    }
  });

  it('positions carrier-screen vanguard ahead of mid-screen and carriers in rear', () => {
    const hulls = ['fighter', 'frigate', 'carrier'] as const;
    const blueOffsets = computeFormationOffsets(hulls, 'carrier-screen', 100, -1);
    // Blue faces +X (teamSign = -1), so larger X is closer to enemy, smaller X is rear
    expect(blueOffsets[0]!.x).toBeGreaterThan(blueOffsets[1]!.x);
    expect(blueOffsets[1]!.x).toBeGreaterThan(blueOffsets[2]!.x);

    const redOffsets = computeFormationOffsets(hulls, 'carrier-screen', 100, 1);
    // Red faces -X (teamSign = +1), so smaller X is closer to enemy, larger X is rear
    expect(redOffsets[0]!.x).toBeLessThan(redOffsets[1]!.x);
    expect(redOffsets[1]!.x).toBeLessThan(redOffsets[2]!.x);
  });

  it('splits flank formation into opposing Z wings and wedge with tip forward', () => {
    const hulls = ['fighter', 'fighter', 'corvette', 'destroyer'] as const;
    const wedge = computeFormationOffsets(hulls, 'wedge', 100, 1);
    expect(wedge[0]!.x).toBe(0);
    expect(wedge[0]!.z).toBe(0);
    expect(wedge[1]!.x).toBeGreaterThan(0);
    expect(wedge[1]!.z).toBe(-wedge[2]!.z);

    const flank = computeFormationOffsets(hulls, 'flank', 100, 1);
    expect(flank[0]!.z).toBeLessThan(0);
    expect(flank[1]!.z).toBeGreaterThan(0);
  });
});

describe('FleetComposerPanel', () => {
  it('renders nothing when open is false', () => {
    render(
      React.createElement(FleetComposerPanel, {
        open: false,
        onClose: vi.fn(),
        onLaunch: vi.fn(),
      }),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('updates counts, live budget, presets, selectors, and disables launch when over budget or empty', () => {
    const onLaunch = vi.fn();
    const onClose = vi.fn();
    const initialBlue: TeamFleetSpec = {
      counts: { fighter: 1, corvette: 0, frigate: 0, destroyer: 0, carrier: 0 },
      formation: 'line',
      doctrine: 'balanced',
    };
    const initialRed: TeamFleetSpec = {
      counts: { fighter: 2, corvette: 0, frigate: 0, destroyer: 0, carrier: 0 },
      formation: 'wedge',
      doctrine: 'aggressive',
    };

    render(
      React.createElement(FleetComposerPanel, {
        open: true,
        budget: 600,
        initialBlue,
        initialRed,
        onClose,
        onLaunch,
      }),
    );

    expect(screen.getByRole('dialog')).toBeDefined();
    expect(screen.getByTestId('blue-budget').textContent).toContain('50 / 600');
    expect(screen.getByTestId('red-budget').textContent).toContain('100 / 600');

    const launchBtn = screen.getByRole('button', { name: 'Launch Battle' }) as HTMLButtonElement;
    expect(launchBtn.disabled).toBe(false);

    // Decrement Blue fighter to 0 -> empty fleet disables launch
    fireEvent.click(screen.getByRole('button', { name: 'Decrease Blue Fighter' }));
    expect(screen.getByTestId('blue-fighter-count').textContent).toBe('0');
    expect(launchBtn.disabled).toBe(true);

    // Add 2 Carriers to Blue -> 1040 / 600 -> over budget disables launch
    fireEvent.click(screen.getByRole('button', { name: 'Increase Blue Carrier' }));
    fireEvent.click(screen.getByRole('button', { name: 'Increase Blue Carrier' }));
    expect(screen.getByTestId('blue-budget').textContent).toContain('1040 / 600');
    expect(launchBtn.disabled).toBe(true);

    // Remove 1 Carrier -> 520 / 600 -> valid again
    fireEvent.click(screen.getByRole('button', { name: 'Decrease Blue Carrier' }));
    expect(screen.getByTestId('blue-budget').textContent).toContain('520 / 600');
    expect(launchBtn.disabled).toBe(false);

    // Change Blue formation & doctrine
    fireEvent.change(screen.getByLabelText('Blue Formation'), {
      target: { value: 'carrier-screen' },
    });
    fireEvent.change(screen.getByLabelText('Blue Doctrine'), {
      target: { value: 'defensive' },
    });

    // Apply Wolfpack preset to Red (960 pts > 600 -> disables launch)
    const redSection = screen.getByRole('region', { name: 'Red Fleet' });
    fireEvent.click(within(redSection).getByRole('button', { name: 'Wolfpack' }));
    expect(screen.getByTestId('red-budget').textContent).toContain('960 / 600');
    expect(launchBtn.disabled).toBe(true);

    // Bring Red back within 600 budget by removing corvettes & frigates
    for (let i = 0; i < 4; i++) {
      fireEvent.click(screen.getByRole('button', { name: 'Decrease Red Corvette' }));
    }
    fireEvent.click(screen.getByRole('button', { name: 'Decrease Red Frigate' }));
    expect(screen.getByTestId('red-budget').textContent).toContain('300 / 600');
    expect(launchBtn.disabled).toBe(false);

    fireEvent.click(launchBtn);
    expect(onLaunch).toHaveBeenCalledTimes(1);
    const [launchedBlue, launchedRed] = onLaunch.mock.calls[0]!;
    expect(launchedBlue).toEqual({
      counts: { fighter: 0, corvette: 0, frigate: 0, destroyer: 0, carrier: 1 },
      formation: 'carrier-screen',
      doctrine: 'defensive',
    });
    expect(launchedRed).toEqual({
      counts: { fighter: 6, corvette: 0, frigate: 0, destroyer: 0, carrier: 0 },
      formation: 'flank',
      doctrine: 'skirmish',
    });

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
