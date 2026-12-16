import { describe, expect, it, vi } from 'vitest';
import {
  SpatialAudioEngine,
  computeDistanceGain,
  computeStereoPan,
  type SfxKind,
} from '../../src/audio/spatialAudioEngine.js';

interface MockAudioParam {
  value: number;
  setValueAtTime: ReturnType<typeof vi.fn>;
  linearRampToValueAtTime: ReturnType<typeof vi.fn>;
  exponentialRampToValueAtTime: ReturnType<typeof vi.fn>;
}

function makeParam(initial = 0): MockAudioParam {
  const param: MockAudioParam = {
    value: initial,
    setValueAtTime: vi.fn((v: number) => {
      param.value = v;
    }),
    linearRampToValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
  };
  return param;
}

interface MockSourceNode {
  type?: string;
  buffer?: unknown;
  frequency: MockAudioParam;
  onended: (() => void) | null;
  connect: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
  start: ReturnType<typeof vi.fn>;
  stop: ReturnType<typeof vi.fn>;
}

function createMockAudioContext() {
  const sources: MockSourceNode[] = [];
  const panners: Array<{
    pan: MockAudioParam;
    connect: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
  }> = [];
  const gains: Array<{
    gain: MockAudioParam;
    connect: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
  }> = [];

  const makeSource = (): MockSourceNode => {
    const node: MockSourceNode = {
      type: 'sine',
      frequency: makeParam(440),
      onended: null,
      connect: vi.fn(),
      disconnect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
    };
    sources.push(node);
    return node;
  };

  const ctx = {
    state: 'suspended' as AudioContextState,
    currentTime: 10,
    sampleRate: 44100,
    destination: {},
    resume: vi.fn(async () => {
      ctx.state = 'running';
    }),
    close: vi.fn(async () => {
      ctx.state = 'closed';
    }),
    createGain: vi.fn(() => {
      const node = {
        gain: makeParam(1),
        connect: vi.fn(),
        disconnect: vi.fn(),
      };
      gains.push(node);
      return node;
    }),
    createStereoPanner: vi.fn(() => {
      const node = {
        pan: makeParam(0),
        connect: vi.fn(),
        disconnect: vi.fn(),
      };
      panners.push(node);
      return node;
    }),
    createBiquadFilter: vi.fn(() => ({
      type: 'lowpass',
      frequency: makeParam(350),
      Q: makeParam(1),
      connect: vi.fn(),
      disconnect: vi.fn(),
    })),
    createOscillator: vi.fn(makeSource),
    createBufferSource: vi.fn(makeSource),
    createBuffer: vi.fn((_channels: number, length: number) => ({
      getChannelData: () => new Float32Array(length),
    })),
  };

  return {
    ctx: ctx as unknown as AudioContext,
    raw: ctx,
    sources,
    panners,
    gains,
  };
}

describe('computeDistanceGain', () => {
  it('returns 1 at zero or negative distance and 0 at or beyond maxDistance', () => {
    expect(computeDistanceGain(0, 1000)).toBe(1);
    expect(computeDistanceGain(-25, 1000)).toBe(1);
    expect(computeDistanceGain(1000, 1000)).toBe(0);
    expect(computeDistanceGain(1500, 1000)).toBe(0);
  });

  it('attenuates monotonically between 0 and maxDistance', () => {
    const near = computeDistanceGain(200, 1000);
    const mid = computeDistanceGain(500, 1000);
    const far = computeDistanceGain(800, 1000);
    expect(near).toBeGreaterThan(mid);
    expect(mid).toBeGreaterThan(far);
    expect(far).toBeGreaterThan(0);
    expect(mid).toBeCloseTo(0.25, 5);
  });

  it('returns 0 for invalid or non-positive maxDistance', () => {
    expect(computeDistanceGain(100, 0)).toBe(0);
    expect(computeDistanceGain(100, -50)).toBe(0);
    expect(computeDistanceGain(Number.NaN, 1000)).toBe(0);
    expect(computeDistanceGain(100, Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe('computeStereoPan', () => {
  const cameraPos = { x: 0, y: 0, z: 0 };
  const cameraRight = { x: 1, y: 0, z: 0 };

  it('returns 0 when target is coincident or straight ahead/behind', () => {
    expect(computeStereoPan({ x: 0, y: 0, z: 0 }, cameraPos, cameraRight)).toBe(0);
    expect(computeStereoPan({ x: 0, y: 0, z: -500 }, cameraPos, cameraRight)).toBe(0);
    expect(computeStereoPan({ x: 0, y: 50, z: 500 }, cameraPos, cameraRight)).toBe(0);
  });

  it('returns +1 on the right and -1 on the left', () => {
    expect(computeStereoPan({ x: 250, y: 0, z: 0 }, cameraPos, cameraRight)).toBeCloseTo(1, 5);
    expect(computeStereoPan({ x: -250, y: 0, z: 0 }, cameraPos, cameraRight)).toBeCloseTo(-1, 5);
  });

  it('normalizes unscaled cameraRight vectors and handles degenerate right vectors', () => {
    expect(computeStereoPan({ x: 100, y: 0, z: 100 }, cameraPos, { x: 4, y: 0, z: 0 })).toBeCloseTo(
      Math.SQRT1_2,
      5,
    );
    expect(computeStereoPan({ x: 100, y: 0, z: 0 }, cameraPos, { x: 0, y: 0, z: 0 })).toBe(0);
  });
});

describe('SpatialAudioEngine', () => {
  it('is a safe no-op in headless environments without AudioContext', () => {
    const engine = new SpatialAudioEngine({ audioContextFactory: () => null });

    expect(() => engine.unlock()).not.toThrow();
    expect(engine.isAvailable()).toBe(false);
    expect(() => engine.setEnabled(true)).not.toThrow();
    expect(() => engine.setVolume(0.8)).not.toThrow();
    expect(() => engine.setPaused(false)).not.toThrow();
    expect(engine.play({ kind: 'laser', gain: 1, pan: 0 })).toBe(false);
    expect(engine.getActiveVoiceCount()).toBe(0);
    expect(() => engine.dispose()).not.toThrow();
  });

  it('unlocks AudioContext and plays all procedural SFX kinds with stereo pan', () => {
    const mock = createMockAudioContext();
    const engine = new SpatialAudioEngine({
      audioContextFactory: () => mock.ctx,
      rng: () => 0.5,
    });

    // Before unlock, play does not create an AudioContext.
    expect(engine.play({ kind: 'laser' })).toBe(false);
    expect(engine.isAvailable()).toBe(false);

    engine.unlock();
    expect(engine.isAvailable()).toBe(true);
    expect(mock.raw.resume).toHaveBeenCalledTimes(1);

    const kinds: SfxKind[] = ['laser', 'flak', 'missile', 'shield', 'explosion'];
    for (const kind of kinds) {
      expect(engine.play({ kind, gain: 0.8, pan: 0.4, scale: 2 })).toBe(true);
    }

    expect(engine.getActiveVoiceCount()).toBe(kinds.length);
    expect(mock.panners[0]?.pan.value).toBeCloseTo(0.4, 5);
  });

  it('enforces the strict polyphony cap and frees slots when voices end', () => {
    const mock = createMockAudioContext();
    const engine = new SpatialAudioEngine({
      maxVoices: 16,
      audioContextFactory: () => mock.ctx,
      rng: () => 0.5,
    });
    engine.unlock();

    for (let i = 0; i < 16; i += 1) {
      expect(engine.play({ kind: 'laser', gain: 0.5 })).toBe(true);
    }
    expect(engine.getActiveVoiceCount()).toBe(16);

    // 17th concurrent voice must be rejected by the cap.
    expect(engine.play({ kind: 'explosion', gain: 1 })).toBe(false);
    expect(engine.getActiveVoiceCount()).toBe(16);

    // Simulate first voice finishing.
    mock.sources[0]?.onended?.();
    expect(engine.getActiveVoiceCount()).toBe(15);

    // Now a new voice can be triggered.
    expect(engine.play({ kind: 'explosion', gain: 1 })).toBe(true);
    expect(engine.getActiveVoiceCount()).toBe(16);
  });

  it('gates playback and mutes master gain on mute, pause, and zero volume', () => {
    const mock = createMockAudioContext();
    const engine = new SpatialAudioEngine({
      audioContextFactory: () => mock.ctx,
      rng: () => 0.5,
    });
    engine.unlock();

    const masterGain = mock.gains[0];
    expect(masterGain).toBeDefined();

    engine.setVolume(0.5);
    expect(masterGain?.gain.value).toBeCloseTo(0.5, 5);

    engine.setEnabled(false);
    expect(masterGain?.gain.value).toBe(0);
    expect(engine.play({ kind: 'laser', gain: 1 })).toBe(false);

    engine.setEnabled(true);
    expect(masterGain?.gain.value).toBeCloseTo(0.5, 5);

    engine.setPaused(true);
    expect(masterGain?.gain.value).toBe(0);
    expect(engine.play({ kind: 'shield', gain: 1 })).toBe(false);

    engine.setPaused(false);
    expect(masterGain?.gain.value).toBeCloseTo(0.5, 5);
    expect(engine.play({ kind: 'shield', gain: 1 })).toBe(true);

    engine.setVolume(0);
    expect(masterGain?.gain.value).toBe(0);
    expect(engine.play({ kind: 'missile', gain: 1 })).toBe(false);
  });

  it('stops active voices and closes AudioContext on dispose', () => {
    const mock = createMockAudioContext();
    const engine = new SpatialAudioEngine({
      audioContextFactory: () => mock.ctx,
      rng: () => 0.5,
    });
    engine.unlock();
    expect(engine.play({ kind: 'explosion', gain: 1, scale: 2 })).toBe(true);
    expect(engine.getActiveVoiceCount()).toBe(1);

    engine.dispose();
    expect(engine.getActiveVoiceCount()).toBe(0);
    expect(engine.isAvailable()).toBe(false);
    expect(mock.raw.close).toHaveBeenCalledTimes(1);
    expect(engine.play({ kind: 'laser', gain: 1 })).toBe(false);
  });
});
