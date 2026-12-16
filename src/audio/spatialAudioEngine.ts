/**
 * Procedural WebAudio spatial soundscape engine for SpaceAutoBattler.
 *
 * Synthesizes lightweight combat SFX (laser/flak snap, missile whoosh,
 * shield impact hum, and low-pass capital explosion rumble) with strict
 * polyphony capping, pitch jitter, distance attenuation, and stereo panning.
 * Degrades to a safe no-op in headless/Node/Vitest environments where
 * `AudioContext` is unavailable.
 */

export type SfxKind = 'laser' | 'flak' | 'missile' | 'shield' | 'explosion';

export interface Vector3Like {
  x: number;
  y: number;
  z: number;
}

export interface SfxPlayOptions {
  /** Procedural sound preset to synthesize. */
  kind: SfxKind;
  /** Attenuated gain in [0, 1]. Defaults to 1. */
  gain?: number;
  /** Stereo pan in [-1, 1] (-1 = left, 1 = right). Defaults to 0. */
  pan?: number;
  /** Optional size/intensity scale (used primarily for ship explosions). Defaults to 1. */
  scale?: number;
}

export interface SpatialAudioEngineOptions {
  /** Maximum concurrent voices allowed. Defaults to 16. */
  maxVoices?: number;
  /** Optional factory for creating an AudioContext (useful for testing). */
  audioContextFactory?: () => AudioContext | null;
  /** Optional RNG returning values in [0, 1) for pitch jitter. Defaults to `Math.random`. */
  rng?: () => number;
}

interface ActiveVoice {
  stop: () => void;
}

const DEFAULT_MAX_VOICES = 16;
const DEFAULT_VOLUME = 0.7;
const NOISE_BUFFER_SECONDS = 1.2;

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function clampPan(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(-1, Math.min(1, value));
}

/**
 * Computes distance-based gain attenuation using a smooth quadratic rolloff.
 * Returns 1 at distance <= 0, 0 at distance >= maxDistance, and 0 for invalid inputs.
 */
export function computeDistanceGain(distance: number, maxDistance: number): number {
  if (!Number.isFinite(distance) || !Number.isFinite(maxDistance) || maxDistance <= 0) {
    return 0;
  }
  if (distance <= 0) return 1;
  if (distance >= maxDistance) return 0;
  const normalized = 1 - distance / maxDistance;
  return normalized * normalized;
}

/**
 * Computes stereo pan in [-1, 1] from a world position relative to the camera's
 * position and right-hand basis vector. Returns 0 when coincident or degenerate.
 */
export function computeStereoPan(
  worldPos: Vector3Like,
  cameraPos: Vector3Like,
  cameraRight: Vector3Like,
): number {
  const dx = worldPos.x - cameraPos.x;
  const dy = worldPos.y - cameraPos.y;
  const dz = worldPos.z - cameraPos.z;
  const distSq = dx * dx + dy * dy + dz * dz;
  if (!Number.isFinite(distSq) || distSq < 1e-8) {
    return 0;
  }

  const rightLenSq =
    cameraRight.x * cameraRight.x + cameraRight.y * cameraRight.y + cameraRight.z * cameraRight.z;
  if (!Number.isFinite(rightLenSq) || rightLenSq < 1e-8) {
    return 0;
  }

  const invDist = 1 / Math.sqrt(distSq);
  const invRight = 1 / Math.sqrt(rightLenSq);
  const dot = dx * cameraRight.x + dy * cameraRight.y + dz * cameraRight.z;
  return clampPan(dot * invDist * invRight);
}

function defaultAudioContextFactory(): AudioContext | null {
  if (typeof globalThis === 'undefined') return null;
  const g = globalThis as {
    AudioContext?: typeof AudioContext;
    webkitAudioContext?: typeof AudioContext;
  };
  const Ctor = g.AudioContext ?? g.webkitAudioContext;
  if (typeof Ctor !== 'function') return null;
  try {
    return new Ctor();
  } catch {
    return null;
  }
}

function createWhiteNoiseBuffer(
  ctx: AudioContext,
  durationSeconds: number,
  rng: () => number,
): AudioBuffer {
  const sampleRate = ctx.sampleRate || 44100;
  const length = Math.max(1, Math.floor(sampleRate * durationSeconds));
  const buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i += 1) {
    data[i] = rng() * 2 - 1;
  }
  return buffer;
}

/**
 * Procedural WebAudio SFX synthesizer and polyphony-capped mixer.
 */
export class SpatialAudioEngine {
  private readonly maxVoices: number;
  private readonly audioContextFactory: () => AudioContext | null;
  private readonly rng: () => number;

  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private readonly activeVoices = new Set<ActiveVoice>();

  private enabled = true;
  private volume = DEFAULT_VOLUME;
  private paused = false;
  private disposed = false;

  constructor(options: SpatialAudioEngineOptions = {}) {
    this.maxVoices = Math.max(1, Math.floor(options.maxVoices ?? DEFAULT_MAX_VOICES));
    this.audioContextFactory = options.audioContextFactory ?? defaultAudioContextFactory;
    this.rng = options.rng ?? Math.random;
  }

  /**
   * Lazily initializes (if needed) and resumes the underlying AudioContext.
   * Should be called from a user gesture handler; safe no-op in headless environments.
   */
  unlock(): void {
    if (this.disposed) return;

    if (!this.ctx) {
      const created = this.audioContextFactory();
      if (!created) return;
      this.ctx = created;
      this.masterGain = created.createGain();
      this.masterGain.gain.value = this.effectiveMasterGain();
      this.masterGain.connect(created.destination);
      if (typeof created.createBuffer === 'function') {
        this.noiseBuffer = createWhiteNoiseBuffer(created, NOISE_BUFFER_SECONDS, this.rng);
      }
    }

    if (this.ctx.state === 'suspended' && typeof this.ctx.resume === 'function') {
      void this.ctx.resume().catch(() => {
        // Ignore autoplay resume rejections in restricted environments.
      });
    }
  }

  /** Enables or disables audio output immediately. */
  setEnabled(enabled: boolean): void {
    this.enabled = Boolean(enabled);
    this.syncMasterGain();
  }

  /** Sets master volume in [0, 1]. */
  setVolume(volume: number): void {
    this.volume = clamp01(volume);
    this.syncMasterGain();
  }

  /** Mutes or unmutes audio output for pause / background tab gating. */
  setPaused(paused: boolean): void {
    this.paused = Boolean(paused);
    this.syncMasterGain();
  }

  /** Returns the current number of active procedural voices. */
  getActiveVoiceCount(): number {
    return this.activeVoices.size;
  }

  /** Returns true when an AudioContext has been initialized and not disposed. */
  isAvailable(): boolean {
    return !this.disposed && this.ctx !== null;
  }

  /** Returns true when output is muted by enable, pause, volume, or disposal state. */
  isGated(): boolean {
    return this.disposed || !this.enabled || this.paused || this.volume <= 0;
  }

  /**
   * Triggers a procedural SFX if unlocked, ungated, and below the polyphony cap.
   * Returns true if a voice was started, false otherwise.
   */
  play(options: SfxPlayOptions): boolean {
    if (this.isGated()) return false;
    if (!this.ctx || !this.masterGain) return false;
    if (this.activeVoices.size >= this.maxVoices) return false;

    const gain = clamp01(options.gain ?? 1);
    if (gain <= 0.005) return false;

    const pan = clampPan(options.pan ?? 0);
    const scale = Math.max(0.5, Math.min(3, options.scale ?? 1));
    const jitter = 0.92 + this.rng() * 0.16; // +/- 8% pitch jitter

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const outputNode = this.createVoiceOutput(ctx, pan);

    let voice: ActiveVoice | null = null;
    switch (options.kind) {
      case 'laser':
        voice = this.triggerLaser(ctx, outputNode, now, gain, jitter);
        break;
      case 'flak':
        voice = this.triggerFlak(ctx, outputNode, now, gain, jitter);
        break;
      case 'missile':
        voice = this.triggerMissile(ctx, outputNode, now, gain, jitter);
        break;
      case 'shield':
        voice = this.triggerShield(ctx, outputNode, now, gain, jitter);
        break;
      case 'explosion':
        voice = this.triggerExplosion(ctx, outputNode, now, gain, jitter, scale);
        break;
    }

    if (!voice) {
      outputNode.disconnect();
      return false;
    }

    this.activeVoices.add(voice);
    return true;
  }

  /** Stops all active voices, disconnects nodes, and closes the AudioContext. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;

    for (const voice of Array.from(this.activeVoices)) {
      voice.stop();
    }
    this.activeVoices.clear();

    if (this.masterGain) {
      try {
        this.masterGain.disconnect();
      } catch {
        // Ignore already-disconnected errors during teardown.
      }
      this.masterGain = null;
    }

    if (this.ctx) {
      if (typeof this.ctx.close === 'function') {
        void this.ctx.close().catch(() => {
          // Ignore close errors during teardown.
        });
      }
      this.ctx = null;
    }
    this.noiseBuffer = null;
  }

  private effectiveMasterGain(): number {
    return this.isGated() ? 0 : this.volume;
  }

  private syncMasterGain(): void {
    if (!this.masterGain || !this.ctx) return;
    const target = this.effectiveMasterGain();
    if (typeof this.masterGain.gain.setValueAtTime === 'function') {
      this.masterGain.gain.setValueAtTime(target, this.ctx.currentTime);
    } else {
      this.masterGain.gain.value = target;
    }
  }

  private createVoiceOutput(ctx: AudioContext, pan: number): AudioNode {
    if (!this.masterGain) {
      throw new Error('Master gain is not initialized');
    }
    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.value = pan;
      panner.connect(this.masterGain);
      return panner;
    }
    return this.masterGain;
  }

  private registerVoice(
    primarySource: AudioScheduledSourceNode,
    cleanupNodes: AudioNode[],
    stopExtras?: () => void,
  ): ActiveVoice {
    let cleaned = false;
    const cleanup = (): void => {
      if (cleaned) return;
      cleaned = true;
      this.activeVoices.delete(voice);
      for (const node of cleanupNodes) {
        try {
          node.disconnect();
        } catch {
          // Ignore disconnect errors if node already torn down.
        }
      }
    };

    const voice: ActiveVoice = {
      stop: () => {
        try {
          primarySource.stop();
        } catch {
          // Ignore if already stopped.
        }
        stopExtras?.();
        cleanup();
      },
    };

    primarySource.onended = cleanup;
    return voice;
  }

  private triggerLaser(
    ctx: AudioContext,
    output: AudioNode,
    now: number,
    gain: number,
    jitter: number,
  ): ActiveVoice {
    const duration = 0.09;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(920 * jitter, now);
    osc.frequency.exponentialRampToValueAtTime(210 * jitter, now + duration);

    env.gain.setValueAtTime(0.16 * gain, now);
    env.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc.connect(env);
    env.connect(output);

    const nodes: AudioNode[] = output === this.masterGain ? [osc, env] : [osc, env, output];
    const voice = this.registerVoice(osc, nodes);
    osc.start(now);
    osc.stop(now + duration);
    return voice;
  }

  private triggerFlak(
    ctx: AudioContext,
    output: AudioNode,
    now: number,
    gain: number,
    jitter: number,
  ): ActiveVoice {
    const duration = 0.08;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(340 * jitter, now);
    osc.frequency.exponentialRampToValueAtTime(85 * jitter, now + duration);

    env.gain.setValueAtTime(0.2 * gain, now);
    env.gain.exponentialRampToValueAtTime(0.001, now + duration);

    const nodes: AudioNode[] = [osc, env];
    let noise: AudioBufferSourceNode | null = null;
    if (this.noiseBuffer && typeof ctx.createBufferSource === 'function') {
      noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const noiseEnv = ctx.createGain();
      noiseEnv.gain.setValueAtTime(0.14 * gain, now);
      noiseEnv.gain.exponentialRampToValueAtTime(0.001, now + duration);

      if (typeof ctx.createBiquadFilter === 'function') {
        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(1800 * jitter, now);
        filter.Q.value = 2.0;
        noise.connect(filter);
        filter.connect(noiseEnv);
        nodes.push(filter);
      } else {
        noise.connect(noiseEnv);
      }
      noiseEnv.connect(output);
      nodes.push(noise, noiseEnv);
    }

    osc.connect(env);
    env.connect(output);
    if (output !== this.masterGain) nodes.push(output);

    const voice = this.registerVoice(osc, nodes, () => {
      if (noise) {
        try {
          noise.stop();
        } catch {
          // Ignore if already stopped.
        }
      }
    });

    osc.start(now);
    osc.stop(now + duration);
    if (noise) {
      noise.start(now);
      noise.stop(now + duration);
    }
    return voice;
  }

  private triggerMissile(
    ctx: AudioContext,
    output: AudioNode,
    now: number,
    gain: number,
    jitter: number,
  ): ActiveVoice | null {
    const duration = 0.22;
    if (this.noiseBuffer && typeof ctx.createBufferSource === 'function') {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const env = ctx.createGain();
      env.gain.setValueAtTime(0.001, now);
      env.gain.linearRampToValueAtTime(0.18 * gain, now + 0.04);
      env.gain.exponentialRampToValueAtTime(0.001, now + duration);

      const nodes: AudioNode[] = [noise, env];
      if (typeof ctx.createBiquadFilter === 'function') {
        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.Q.value = 3.0;
        filter.frequency.setValueAtTime(580 * jitter, now);
        filter.frequency.exponentialRampToValueAtTime(2100 * jitter, now + 0.09);
        filter.frequency.exponentialRampToValueAtTime(850 * jitter, now + duration);
        noise.connect(filter);
        filter.connect(env);
        nodes.push(filter);
      } else {
        noise.connect(env);
      }

      env.connect(output);
      if (output !== this.masterGain) nodes.push(output);

      const voice = this.registerVoice(noise, nodes);
      noise.start(now);
      noise.stop(now + duration);
      return voice;
    }

    // Fallback oscillator whoosh if BufferSource is unavailable.
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(260 * jitter, now);
    osc.frequency.exponentialRampToValueAtTime(620 * jitter, now + 0.08);
    osc.frequency.exponentialRampToValueAtTime(200 * jitter, now + duration);
    env.gain.setValueAtTime(0.14 * gain, now);
    env.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(env);
    env.connect(output);
    const nodes: AudioNode[] = output === this.masterGain ? [osc, env] : [osc, env, output];
    const voice = this.registerVoice(osc, nodes);
    osc.start(now);
    osc.stop(now + duration);
    return voice;
  }

  private triggerShield(
    ctx: AudioContext,
    output: AudioNode,
    now: number,
    gain: number,
    jitter: number,
  ): ActiveVoice {
    const duration = 0.18;
    const osc = ctx.createOscillator();
    const env = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(190 * jitter, now);
    osc.frequency.exponentialRampToValueAtTime(115 * jitter, now + duration);

    env.gain.setValueAtTime(0.001, now);
    env.gain.linearRampToValueAtTime(0.22 * gain, now + 0.015);
    env.gain.exponentialRampToValueAtTime(0.001, now + duration);

    const nodes: AudioNode[] = [osc, env];
    if (typeof ctx.createBiquadFilter === 'function') {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(620 * jitter, now);
      osc.connect(filter);
      filter.connect(env);
      nodes.push(filter);
    } else {
      osc.connect(env);
    }

    env.connect(output);
    if (output !== this.masterGain) nodes.push(output);

    const voice = this.registerVoice(osc, nodes);
    osc.start(now);
    osc.stop(now + duration);
    return voice;
  }

  private triggerExplosion(
    ctx: AudioContext,
    output: AudioNode,
    now: number,
    gain: number,
    jitter: number,
    scale: number,
  ): ActiveVoice {
    const duration = Math.min(1.15, 0.42 * scale);
    const sub = ctx.createOscillator();
    const subEnv = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime((95 / Math.sqrt(scale)) * jitter, now);
    sub.frequency.exponentialRampToValueAtTime(28, now + duration);

    subEnv.gain.setValueAtTime(0.32 * gain, now);
    subEnv.gain.exponentialRampToValueAtTime(0.001, now + duration);

    const nodes: AudioNode[] = [sub, subEnv];
    let noise: AudioBufferSourceNode | null = null;
    if (this.noiseBuffer && typeof ctx.createBufferSource === 'function') {
      noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const noiseEnv = ctx.createGain();
      noiseEnv.gain.setValueAtTime(0.28 * gain, now);
      noiseEnv.gain.exponentialRampToValueAtTime(0.001, now + duration);

      if (typeof ctx.createBiquadFilter === 'function') {
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        filter.frequency.setValueAtTime(320 * jitter, now);
        filter.frequency.exponentialRampToValueAtTime(65, now + duration);
        noise.connect(filter);
        filter.connect(noiseEnv);
        nodes.push(filter);
      } else {
        noise.connect(noiseEnv);
      }

      noiseEnv.connect(output);
      nodes.push(noise, noiseEnv);
    }

    sub.connect(subEnv);
    subEnv.connect(output);
    if (output !== this.masterGain) nodes.push(output);

    const voice = this.registerVoice(sub, nodes, () => {
      if (noise) {
        try {
          noise.stop();
        } catch {
          // Ignore if already stopped.
        }
      }
    });

    sub.start(now);
    sub.stop(now + duration);
    if (noise) {
      noise.start(now);
      noise.stop(now + duration);
    }
    return voice;
  }
}
