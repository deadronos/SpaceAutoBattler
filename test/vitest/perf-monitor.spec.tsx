import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test';
import React from 'react';
import type { WebGLRenderer } from 'three';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { PerfMonitorOverlay } from '../../src/components/PerfMonitorOverlay.js';
import { useUiStore } from '../../src/app/uiStore.js';

const PANEL_CLASS = 'hud-perf-monitor';

const DEFAULT_STATE = (() => {
  const snapshot = useUiStore.getState();
  return {
    perfMonitorEnabled: snapshot.perfMonitorEnabled,
    perfMonitorPosition: { ...snapshot.perfMonitorPosition },
  };
})();

function resetStore(): void {
  useUiStore.setState({
    perfMonitorEnabled: DEFAULT_STATE.perfMonitorEnabled,
    perfMonitorPosition: { ...DEFAULT_STATE.perfMonitorPosition },
  });
}

beforeEach(() => {
  resetStore();
});

afterEach(() => {
  cleanup();
  resetStore();
});

describe('PerfMonitorOverlay', () => {
  it('mounts when enabled, supports dragging, and restores position on re-enable', async () => {
    act(() => {
      useUiStore.getState().setPerfMonitorEnabled(true);
    });

    const glRef = {
      current: {
        info: {
          render: { calls: 42, triangles: 12500 },
          memory: { geometries: 18, textures: 7 },
        },
      } as unknown as WebGLRenderer,
    };

    render(<PerfMonitorOverlay glRef={glRef} />);

    await waitFor(() => {
      expect(document.querySelector(`.${PANEL_CLASS}`)).not.toBeNull();
    });

    const panel = document.querySelector(`.${PANEL_CLASS}`) as HTMLDivElement;
    expect(panel.textContent).toContain('42');
    expect(panel.textContent).toContain('12.5k');
    expect(panel.textContent).toContain('18');
    expect(panel.textContent).toContain('7');

    Object.defineProperty(panel, 'offsetWidth', { value: 320, configurable: true });
    Object.defineProperty(panel, 'offsetHeight', { value: 240, configurable: true });
    const initialPosition = useUiStore.getState().perfMonitorPosition;
    expect(initialPosition).toEqual(DEFAULT_STATE.perfMonitorPosition);

    act(() => {
      panel.dispatchEvent(new PointerEvent('pointerdown', { clientX: 40, clientY: 40, button: 0 }));
      window.dispatchEvent(
        new PointerEvent('pointermove', { clientX: 140, clientY: 150, buttons: 1 }),
      );
      window.dispatchEvent(
        new PointerEvent('pointerup', { clientX: 140, clientY: 150, button: 0 }),
      );
    });

    const updatedPosition = useUiStore.getState().perfMonitorPosition;
    expect(updatedPosition.x).toBeGreaterThan(initialPosition.x);
    expect(updatedPosition.y).toBeGreaterThan(initialPosition.y);

    act(() => {
      useUiStore.getState().setPerfMonitorEnabled(false);
    });

    await waitFor(() => {
      expect(document.querySelector(`.${PANEL_CLASS}`)).toBeNull();
    });

    act(() => {
      useUiStore.getState().setPerfMonitorEnabled(true);
    });

    await waitFor(() => {
      expect(document.querySelector(`.${PANEL_CLASS}`)).not.toBeNull();
    });

    const restoredPosition = useUiStore.getState().perfMonitorPosition;
    expect(restoredPosition).toEqual(updatedPosition);
  });
});
