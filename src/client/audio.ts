import type { MatchState } from '../sim/index.ts';
import { deriveImpactEvents } from './impact.ts';
import type { ImpactEvent } from './impact.ts';

export type SoundEffect =
  | 'lightHit'
  | 'mediumHit'
  | 'heavyHit'
  | 'knockdown'
  | 'block'
  | 'whiff'
  | 'jump'
  | 'land'
  | 'special'
  | 'ko'
  | 'matchStart';

type WebkitWindow = Window & {
  webkitAudioContext?: typeof AudioContext;
};

const VARIATION_PITCH_OFFSETS = [-0.07, -0.035, 0, 0.035, 0.07] as const;
const VARIATION_GAIN_OFFSETS = [-0.12, -0.05, 0.02, 0.08, 0.13] as const;

/**
 * Zero-asset procedural Web Audio synthesizer for arcade combat SFX.
 * Uses a DynamicsCompressorNode limiter to prevent clipping when multiple hits overlap.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private enabled = true;
  private activeVoices = 0;
  private readonly maxVoices = 16;
  private readonly lastVariation = new Map<SoundEffect, number>();

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.suspend();
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (this.ctx) return this.ctx;
    const Ctor = window.AudioContext ?? (window as WebkitWindow).webkitAudioContext;
    if (!Ctor) return null;
    try {
      const ctx = new Ctor();
      const master = ctx.createGain();
      master.gain.value = 0.42;

      // Dynamics limiter prevents clipping/distortion on simultaneous multi-hits
      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -10;
      limiter.knee.value = 12;
      limiter.ratio.value = 12;
      limiter.attack.value = 0.002;
      limiter.release.value = 0.08;

      master.connect(limiter);
      limiter.connect(ctx.destination);

      this.ctx = ctx;
      this.masterGain = master;
      this.noiseBuffer = this.createNoiseBuffer(ctx);
      return ctx;
    } catch {
      return null;
    }
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * 1.1);
    const buf = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < length; i += 1) {
      data[i] = Math.random() * 2 - 1;
    }
    return buf;
  }

  /**
   * Must be called inside a user gesture (pointerdown/touchstart/keydown/click)
   * so iOS Safari unlocks Web Audio playback.
   */
  unlock(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    try {
      // Play 1-sample silent buffer for iOS Safari audio unlock
      const silent = ctx.createBuffer(1, 1, 22050);
      const src = ctx.createBufferSource();
      src.buffer = silent;
      src.connect(ctx.destination);
      src.start(0);
    } catch {
      // Ignore unlock errors
    }
  }

  suspend(): void {
    if (!this.ctx) return;
    if (this.ctx.state === 'running') {
      void this.ctx.suspend().catch(() => {});
    }
  }

  /**
   * Picks pitch (±8%) and gain (±15%) variation, never repeating the same
   * variation bucket on consecutive plays of the same sound effect.
   */
  private nextVariation(sfx: SoundEffect): { pitch: number; gain: number } {
    const count = VARIATION_PITCH_OFFSETS.length;
    const prev = this.lastVariation.get(sfx) ?? -1;
    let bucket = Math.floor(Math.random() * count);
    if (bucket === prev) {
      bucket = (bucket + 1 + Math.floor(Math.random() * (count - 1))) % count;
    }
    this.lastVariation.set(sfx, bucket);
    const pitchMicro = (Math.random() * 2 - 1) * 0.01;
    const gainMicro = (Math.random() * 2 - 1) * 0.02;
    return {
      pitch: Math.max(0.92, Math.min(1.08, 1 + VARIATION_PITCH_OFFSETS[bucket]! + pitchMicro)),
      gain: Math.max(0.85, Math.min(1.15, 1 + VARIATION_GAIN_OFFSETS[bucket]! + gainMicro)),
    };
  }

  private playTone(
    ctx: AudioContext,
    type: OscillatorType,
    freqStart: number,
    freqEnd: number,
    durationSec: number,
    gainPeak: number,
    delaySec = 0,
    attackSec = 0.005,
  ): void {
    if (!this.masterGain || this.activeVoices >= this.maxVoices) return;
    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freqStart), now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + durationSec);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + attackSec);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    osc.connect(gain);
    gain.connect(this.masterGain);
    this.activeVoices += 1;
    osc.onended = () => {
      this.activeVoices = Math.max(0, this.activeVoices - 1);
      osc.disconnect();
      gain.disconnect();
    };
    osc.start(now);
    osc.stop(now + durationSec + 0.015);
  }

  private playNoise(
    ctx: AudioContext,
    filterType: BiquadFilterType,
    freqStart: number,
    freqEnd: number,
    durationSec: number,
    gainPeak: number,
    q = 1.2,
    delaySec = 0,
  ): void {
    if (!this.masterGain || !this.noiseBuffer || this.activeVoices >= this.maxVoices) return;
    const now = ctx.currentTime + delaySec;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.Q.value = q;
    filter.frequency.setValueAtTime(Math.max(40, freqStart), now);
    filter.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + durationSec);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.003);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);

    this.activeVoices += 1;
    src.onended = () => {
      this.activeVoices = Math.max(0, this.activeVoices - 1);
      src.disconnect();
      filter.disconnect();
      gain.disconnect();
    };
    src.start(now);
    src.stop(now + durationSec + 0.015);
  }

  play(sfx: SoundEffect): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const { pitch: p, gain: g } = this.nextVariation(sfx);
    switch (sfx) {
      case 'lightHit':
        // Crisp high transient + short tight body thud
        this.playNoise(ctx, 'bandpass', 2200 * p, 780 * p, 0.042, 0.48 * g, 1.6);
        this.playTone(ctx, 'triangle', 215 * p, 82 * p, 0.068, 0.56 * g);
        break;
      case 'mediumHit':
        // Snappy transient + fuller body thump + brief low-mid punch
        this.playNoise(ctx, 'bandpass', 2000 * p, 520 * p, 0.068, 0.62 * g, 1.2);
        this.playTone(ctx, 'triangle', 175 * p, 58 * p, 0.105, 0.66 * g);
        this.playTone(ctx, 'sine', 120 * p, 46 * p, 0.11, 0.5 * g);
        break;
      case 'heavyHit':
        // Sharp crack transient + 120-220Hz phone-audible punch body + deep sub bass drop
        this.playNoise(ctx, 'lowpass', 2600 * p, 360 * p, 0.125, 0.78 * g, 0.9);
        this.playTone(ctx, 'triangle', 195 * p, 118 * p, 0.14, 0.68 * g);
        this.playTone(ctx, 'sawtooth', 148 * p, 42 * p, 0.165, 0.62 * g);
        this.playTone(ctx, 'sine', 98 * p, 34 * p, 0.2, 0.68 * g);
        break;
      case 'knockdown':
        // Heavy layered crack + strong 120-200Hz body smash + long low boom
        this.playNoise(ctx, 'lowpass', 2200 * p, 240 * p, 0.17, 0.82 * g, 0.85);
        this.playTone(ctx, 'triangle', 180 * p, 105 * p, 0.2, 0.74 * g);
        this.playTone(ctx, 'sawtooth', 155 * p, 36 * p, 0.22, 0.66 * g);
        this.playTone(ctx, 'sine', 92 * p, 28 * p, 0.28, 0.74 * g);
        break;
      case 'block':
        // Distinct woody/metallic guard clack (short, higher pitch, hollow)
        this.playNoise(ctx, 'highpass', 1800 * p, 1200 * p, 0.025, 0.35 * g, 2.2);
        this.playTone(ctx, 'triangle', 680 * p, 500 * p, 0.07, 0.52 * g);
        this.playTone(ctx, 'square', 1120 * p, 780 * p, 0.05, 0.22 * g);
        break;
      case 'whiff':
        // Light airy whoosh — unmistakably distinct from hit & block
        this.playNoise(ctx, 'bandpass', 1450 * p, 360 * p, 0.072, 0.26 * g, 2.4);
        break;
      case 'jump':
        this.playTone(ctx, 'sine', 190 * p, 460 * p, 0.09, 0.35 * g);
        break;
      case 'land':
        this.playTone(ctx, 'sine', 96 * p, 42 * p, 0.06, 0.38 * g);
        this.playNoise(ctx, 'lowpass', 420 * p, 120 * p, 0.05, 0.24 * g, 0.7);
        break;
      case 'special':
        this.playTone(ctx, 'sawtooth', 300 * p, 760 * p, 0.14, 0.36 * g);
        this.playTone(ctx, 'triangle', 520 * p, 980 * p, 0.12, 0.3 * g, 0.04);
        break;
      case 'ko':
        // Massive KO impact + 120-220Hz phone-audible body + deep long slowmo rumble (~1.0s)
        this.playNoise(ctx, 'lowpass', 2000 * p, 180 * p, 0.28, 0.88 * g, 0.75);
        this.playTone(ctx, 'triangle', 190 * p, 115 * p, 0.28, 0.78 * g);
        this.playTone(ctx, 'sawtooth', 165 * p, 38 * p, 0.32, 0.68 * g);
        this.playTone(ctx, 'triangle', 142 * p, 96 * p, 0.92, 0.42 * g, 0.08, 0.03);
        this.playTone(ctx, 'sine', 76 * p, 28 * p, 1.05, 0.74 * g, 0.06, 0.025);
        break;
      case 'matchStart':
        this.playTone(ctx, 'triangle', 440, 440, 0.11, 0.42, 0);
        this.playTone(ctx, 'triangle', 660, 660, 0.18, 0.5, 0.11);
        break;
    }
  }
}

export function playBattleAudio(
  sound: SoundEngine,
  prev: MatchState,
  next: MatchState,
  events?: readonly ImpactEvent[],
): void {
  if (!sound.isEnabled()) return;

  const impacts = events ?? deriveImpactEvents(prev, next);
  let hitPlayed = false;

  for (const ev of impacts) {
    hitPlayed = true;
    switch (ev.level) {
      case 'ko':
        sound.play('ko');
        break;
      case 'knockdown':
        sound.play('knockdown');
        break;
      case 'heavy':
        sound.play('heavyHit');
        break;
      case 'medium':
        sound.play('mediumHit');
        break;
      case 'light':
        sound.play('lightHit');
        break;
      case 'block':
        sound.play('block');
        break;
    }
  }

  for (const idx of [0, 1] as const) {
    const pF = prev.fighters[idx];
    const nF = next.fighters[idx];

    if (nF.action === 'special' && (pF.action !== 'special' || nF.attackSeq !== pF.attackSeq)) {
      sound.play('special');
    } else if (
      !hitPlayed &&
      nF.attackSeq !== pF.attackSeq &&
      (nF.action === 'jab1' ||
        nF.action === 'jab2' ||
        nF.action === 'jab3' ||
        nF.action === 'runAttack' ||
        nF.action === 'airAttack')
    ) {
      sound.play('whiff');
    }

    if (nF.action === 'jump' && pF.action !== 'jump' && pF.y === 0) {
      sound.play('jump');
    } else if (pF.y > 0 && nF.y === 0) {
      sound.play('land');
    }
  }
}
