import { useEffect, useMemo, useRef } from 'react';
import type React from 'react';
import { useFrame } from '@react-three/fiber';
import { Vector3 } from 'three';
import { useNullableGameState } from '../app/context.js';
import {
  SpatialAudioEngine,
  computeDistanceGain,
  computeStereoPan,
  type SfxKind,
} from '../audio/spatialAudioEngine.js';
import type { ShipHull } from '../types/index.js';

export interface SpatialAudioControllerProps {
  /** Whether spatial audio output is enabled. */
  enabled: boolean;
  /** Master volume in [0, 1]. */
  volume: number;
  /** Whether simulation/audio playback is paused. */
  paused: boolean;
}

const MAX_AUDIO_DISTANCE = 4000;
const MAX_COMBAT_SFX_PER_FRAME = 6;
const MIN_AUDIBLE_GAIN = 0.01;

function hullExplosionScale(hull: ShipHull): number {
  switch (hull) {
    case 'carrier':
      return 2.4;
    case 'destroyer':
      return 2.0;
    case 'frigate':
      return 1.5;
    case 'corvette':
      return 1.25;
    case 'fighter':
    default:
      return 1.0;
  }
}

function resolveBulletSfxKind(bulletType?: string): SfxKind {
  if (!bulletType) return 'laser';
  if (bulletType.startsWith('missile:') || bulletType.startsWith('torpedo:')) {
    return 'missile';
  }
  if (bulletType === 'bullet:flak') {
    return 'flak';
  }
  return 'laser';
}

/**
 * Headless R3F controller that unlocks WebAudio on first user gesture,
 * gates playback on mute/pause/tab-visibility, and triggers spatially
 * attenuated procedural SFX for new explosions, shield impacts, and shots.
 */
export function SpatialAudioController({
  enabled,
  volume,
  paused,
}: SpatialAudioControllerProps): React.ReactElement | null {
  const state = useNullableGameState();
  const engine = useMemo(() => new SpatialAudioEngine(), []);
  const rightVec = useMemo(() => new Vector3(), []);

  const lastExplosionIdRef = useRef(0);
  const lastEventTimeRef = useRef(0);
  const documentHiddenRef = useRef(
    typeof document !== 'undefined' ? Boolean(document.hidden) : false,
  );

  // Unlock WebAudio on the first pointer or keyboard gesture.
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;

    const handleGesture = (): void => {
      engine.unlock();
      window.removeEventListener('pointerdown', handleGesture);
      window.removeEventListener('keydown', handleGesture);
    };

    window.addEventListener('pointerdown', handleGesture, { passive: true });
    window.addEventListener('keydown', handleGesture, { passive: true });

    return () => {
      window.removeEventListener('pointerdown', handleGesture);
      window.removeEventListener('keydown', handleGesture);
    };
  }, [engine]);

  // Auto-mute when the browser tab becomes hidden.
  useEffect(() => {
    if (typeof document === 'undefined') return undefined;

    const handleVisibilityChange = (): void => {
      documentHiddenRef.current = Boolean(document.hidden);
      engine.setPaused(paused || documentHiddenRef.current);
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [engine, paused]);

  // Sync user controls to the audio engine.
  useEffect(() => {
    engine.setEnabled(enabled);
  }, [engine, enabled]);

  useEffect(() => {
    engine.setVolume(volume);
  }, [engine, volume]);

  useEffect(() => {
    engine.setPaused(paused || documentHiddenRef.current);
  }, [engine, paused]);

  // Dispose audio resources on unmount.
  useEffect(() => () => engine.dispose(), [engine]);

  useFrame(({ camera }) => {
    if (!state) return;

    // Reset cursors when a new match/resetGame rewinds state counters.
    if (state.nextExplosionId <= lastExplosionIdRef.current) {
      lastExplosionIdRef.current = Math.max(0, state.nextExplosionId - 1);
    }
    if (state.time < lastEventTimeRef.current) {
      lastEventTimeRef.current = state.time;
    }

    const gated = engine.isGated() || !engine.isAvailable();

    // Always advance explosion cursor so unmuting doesn't replay stale explosions.
    let maxSeenExplosionId = lastExplosionIdRef.current;
    rightVec.set(1, 0, 0).applyQuaternion(camera.quaternion);

    const explosions = state.explosions;
    for (let i = 0; i < explosions.length; i += 1) {
      const exp = explosions[i];
      if (!exp || exp.id <= lastExplosionIdRef.current) continue;
      if (exp.id > maxSeenExplosionId) {
        maxSeenExplosionId = exp.id;
      }
      if (gated) continue;

      const distance = camera.position.distanceTo(exp.position);
      const gain = computeDistanceGain(distance, MAX_AUDIO_DISTANCE);
      if (gain <= MIN_AUDIBLE_GAIN) continue;

      const pan = computeStereoPan(exp.position, camera.position, rightVec);
      engine.play({
        kind: 'explosion',
        gain,
        pan,
        scale: hullExplosionScale(exp.hull),
      });
    }
    lastExplosionIdRef.current = maxSeenExplosionId;

    const prevTime = lastEventTimeRef.current;
    if (state.time <= prevTime) return;
    lastEventTimeRef.current = state.time;
    if (gated) return;

    let combatTriggered = 0;
    const ships = state.queries.ships.entities;
    for (let i = 0; i < ships.length && combatTriggered < MAX_COMBAT_SFX_PER_FRAME; i += 1) {
      const ship = ships[i];
      if (!ship) continue;

      const ripples = ship.shieldRipples;
      if (ripples && ripples.length > 0) {
        for (let r = ripples.length - 1; r >= 0; r -= 1) {
          const ripple = ripples[r];
          if (!ripple || ripple.t0 <= prevTime) break;
          const distance = camera.position.distanceTo(ship.transform.position);
          const gain =
            computeDistanceGain(distance, MAX_AUDIO_DISTANCE) * Math.max(0.4, ripple.amp);
          if (gain > MIN_AUDIBLE_GAIN) {
            const pan = computeStereoPan(ship.transform.position, camera.position, rightVec);
            if (engine.play({ kind: 'shield', gain, pan })) {
              combatTriggered += 1;
              if (combatTriggered >= MAX_COMBAT_SFX_PER_FRAME) break;
            }
          }
        }
      }

      if (combatTriggered >= MAX_COMBAT_SFX_PER_FRAME) break;

      const shipFlashes = ship.muzzleFlashes;
      if (shipFlashes && shipFlashes.length > 0) {
        for (let f = shipFlashes.length - 1; f >= 0; f -= 1) {
          const flash = shipFlashes[f];
          if (!flash || flash.t0 <= prevTime) break;
          const distance = camera.position.distanceTo(ship.transform.position);
          const gain = computeDistanceGain(distance, MAX_AUDIO_DISTANCE);
          if (gain > MIN_AUDIBLE_GAIN) {
            const pan = computeStereoPan(ship.transform.position, camera.position, rightVec);
            if (engine.play({ kind: resolveBulletSfxKind(flash.bulletType), gain, pan })) {
              combatTriggered += 1;
              if (combatTriggered >= MAX_COMBAT_SFX_PER_FRAME) break;
            }
          }
        }
      }
    }

    const turrets = state.queries.turrets.entities;
    for (let i = 0; i < turrets.length && combatTriggered < MAX_COMBAT_SFX_PER_FRAME; i += 1) {
      const turret = turrets[i];
      if (!turret) continue;
      const flashes = turret.muzzleFlashes;
      if (!flashes || flashes.length === 0) continue;

      for (let f = flashes.length - 1; f >= 0; f -= 1) {
        const flash = flashes[f];
        if (!flash || flash.t0 <= prevTime) break;
        const distance = camera.position.distanceTo(turret.transform.position);
        const gain = computeDistanceGain(distance, MAX_AUDIO_DISTANCE);
        if (gain > MIN_AUDIBLE_GAIN) {
          const pan = computeStereoPan(turret.transform.position, camera.position, rightVec);
          if (engine.play({ kind: resolveBulletSfxKind(flash.bulletType), gain, pan })) {
            combatTriggered += 1;
            if (combatTriggered >= MAX_COMBAT_SFX_PER_FRAME) break;
          }
        }
      }
    }
  });

  return null;
}

export default SpatialAudioController;
