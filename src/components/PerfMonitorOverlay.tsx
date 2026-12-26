import { useEffect, useRef, useState } from 'react';
import type React from 'react';
import type { WebGLRenderer } from 'three';
import { useUiStore } from '../app/uiStore.js';
import { clamp } from '../utils/math.js';

const PANEL_CLASS = 'hud-perf-monitor';
const PANEL_MARGIN = 8;
const SAMPLE_INTERVAL_MS = 250;

type Point = { x: number; y: number };

type DragState = {
  active: boolean;
  origin: Point;
  start: Point;
  size: Point;
};

export interface PerfMonitorOverlayProps {
  /** Optional ref to the active Three.js WebGLRenderer for draw-call and memory stats. */
  glRef?: React.RefObject<WebGLRenderer | null>;
}

interface MetricElements {
  fps: HTMLSpanElement;
  frameMs: HTMLSpanElement;
  calls: HTMLSpanElement;
  triangles: HTMLSpanElement;
  geometries: HTMLSpanElement;
  textures: HTMLSpanElement;
}

function createMetricRow(label: string, initialValue: string): [HTMLDivElement, HTMLSpanElement] {
  const row = document.createElement('div');
  row.style.display = 'flex';
  row.style.justifyContent = 'space-between';
  row.style.gap = '12px';

  const labelEl = document.createElement('span');
  labelEl.textContent = label;
  labelEl.style.color = 'rgba(200, 218, 240, 0.72)';

  const valueEl = document.createElement('span');
  valueEl.textContent = initialValue;
  valueEl.style.fontVariantNumeric = 'tabular-nums';
  valueEl.style.fontWeight = '600';

  row.append(labelEl, valueEl);
  return [row, valueEl];
}

function buildPanelElement(): { root: HTMLDivElement; metrics: MetricElements } {
  const root = document.createElement('div');
  root.className = PANEL_CLASS;
  root.setAttribute('role', 'region');
  root.setAttribute('aria-label', 'Performance monitor');
  root.style.position = 'fixed';
  root.style.right = 'auto';
  root.style.bottom = 'auto';
  root.style.zIndex = '1000';
  root.style.minWidth = '168px';
  root.style.padding = '8px 10px';
  root.style.borderRadius = '8px';
  root.style.background = 'rgba(8, 14, 24, 0.86)';
  root.style.border = '1px solid rgba(110, 168, 254, 0.28)';
  root.style.boxShadow = '0 4px 16px rgba(0, 0, 0, 0.45)';
  root.style.color = '#e6f1ff';
  root.style.fontFamily = 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
  root.style.fontSize = '11px';
  root.style.lineHeight = '1.45';
  root.style.userSelect = 'none';
  root.style.backdropFilter = 'blur(6px)';

  const title = document.createElement('div');
  title.textContent = 'PERF MONITOR';
  title.style.fontSize = '10px';
  title.style.letterSpacing = '0.08em';
  title.style.color = '#7cb7ff';
  title.style.marginBottom = '4px';
  title.style.borderBottom = '1px solid rgba(110, 168, 254, 0.2)';
  title.style.paddingBottom = '3px';
  root.append(title);

  const [fpsRow, fps] = createMetricRow('FPS', '0');
  const [frameMsRow, frameMs] = createMetricRow('Frame', '0.0 ms');
  const [callsRow, calls] = createMetricRow('Calls', '0');
  const [trianglesRow, triangles] = createMetricRow('Tris', '0');
  const [geometriesRow, geometries] = createMetricRow('Geoms', '0');
  const [texturesRow, textures] = createMetricRow('Tex', '0');

  root.append(fpsRow, frameMsRow, callsRow, trianglesRow, geometriesRow, texturesRow);

  return {
    root,
    metrics: { fps, frameMs, calls, triangles, geometries, textures },
  };
}

function formatCompactCount(value: number): string {
  if (!Number.isFinite(value)) return '0';
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return String(Math.round(value));
}

function writeRendererMetrics(metrics: MetricElements, gl: WebGLRenderer | null | undefined): void {
  const info = gl?.info;
  if (!info) return;
  metrics.calls.textContent = formatCompactCount(info.render?.calls ?? 0);
  metrics.triangles.textContent = formatCompactCount(info.render?.triangles ?? 0);
  metrics.geometries.textContent = formatCompactCount(info.memory?.geometries ?? 0);
  metrics.textures.textContent = formatCompactCount(info.memory?.textures ?? 0);
}

/**
 * Lightweight, draggable WebGL performance overlay mounted directly to `document.body`
 * so it can live inside the R3F `<Canvas>` without pulling in `r3f-perf` or a duplicate
 * `@react-three/drei` runtime.
 */
export function PerfMonitorOverlay({ glRef }: PerfMonitorOverlayProps): React.ReactElement | null {
  const enabled = useUiStore((state) => state.perfMonitorEnabled);
  const position = useUiStore((state) => state.perfMonitorPosition);
  const setPosition = useUiStore((state) => state.setPerfMonitorPosition);
  const [dragging, setDragging] = useState(false);
  const positionRef = useRef<Point>(position);
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    positionRef.current = position;
    const node = panelRef.current;
    if (node) {
      node.style.left = `${position.x}px`;
      node.style.top = `${position.y}px`;
    }
  }, [position]);

  useEffect(() => {
    const node = panelRef.current;
    if (node) {
      node.style.cursor = dragging ? 'grabbing' : 'grab';
    }
  }, [dragging]);

  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || typeof document === 'undefined') {
      return;
    }

    const { root: node, metrics } = buildPanelElement();
    node.style.left = `${positionRef.current.x}px`;
    node.style.top = `${positionRef.current.y}px`;
    node.style.cursor = 'grab';
    document.body.append(node);
    panelRef.current = node;
    writeRendererMetrics(metrics, glRef?.current);

    const drag: DragState = {
      active: false,
      origin: positionRef.current,
      start: { x: 0, y: 0 },
      size: { x: 0, y: 0 },
    };

    const handlePointerMove = (event: PointerEvent) => {
      if (!drag.active) {
        return;
      }

      const deltaX = event.clientX - drag.start.x;
      const deltaY = event.clientY - drag.start.y;
      const nextX = drag.origin.x + deltaX;
      const nextY = drag.origin.y + deltaY;

      const maxX = Math.max(0, window.innerWidth - drag.size.x - PANEL_MARGIN);
      const maxY = Math.max(0, window.innerHeight - drag.size.y - PANEL_MARGIN);

      setPosition({
        x: clamp(nextX, PANEL_MARGIN, maxX),
        y: clamp(nextY, PANEL_MARGIN, maxY),
      });
    };

    const handlePointerUp = () => {
      if (!drag.active) {
        return;
      }
      drag.active = false;
      setDragging(false);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };

    const handlePointerDown = (event: PointerEvent) => {
      if (event.button !== 0) {
        return;
      }

      drag.active = true;
      drag.origin = positionRef.current;
      drag.start = { x: event.clientX, y: event.clientY };
      drag.size = { x: node.offsetWidth, y: node.offsetHeight };
      setDragging(true);
      event.preventDefault();

      window.addEventListener('pointermove', handlePointerMove);
      window.addEventListener('pointerup', handlePointerUp);
    };

    node.addEventListener('pointerdown', handlePointerDown);

    let rafHandle = 0;
    let frameCount = 0;
    let windowStart = performance.now();

    const sampleFrame = (now: number) => {
      frameCount += 1;
      const elapsed = now - windowStart;
      if (elapsed >= SAMPLE_INTERVAL_MS) {
        const fps = (frameCount * 1000) / elapsed;
        const avgFrameMs = elapsed / frameCount;
        metrics.fps.textContent = String(Math.round(fps));
        metrics.frameMs.textContent = `${avgFrameMs.toFixed(1)} ms`;
        writeRendererMetrics(metrics, glRef?.current);
        frameCount = 0;
        windowStart = now;
      }
      rafHandle = window.requestAnimationFrame(sampleFrame);
    };

    rafHandle = window.requestAnimationFrame(sampleFrame);

    return () => {
      if (rafHandle) {
        window.cancelAnimationFrame(rafHandle);
      }
      node.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      node.remove();
      if (panelRef.current === node) {
        panelRef.current = null;
      }
      drag.active = false;
      setDragging(false);
    };
  }, [enabled, glRef, setPosition]);

  return null;
}
