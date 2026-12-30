import type { MatchState } from '../sim/index.ts';

export type SoundEffect =
  | 'lightHit'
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
  private readonly maxVoices = 12;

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
    const length = Math.floor(ctx.sampleRate * 0.35);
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

  private jitter(): number {
    return 0.94 + Math.random() * 0.12;
  }

  private playTone(
    ctx: AudioContext,
    type: OscillatorType,
    freqStart: number,
    freqEnd: number,
    durationSec: number,
    gainPeak: number,
    delaySec = 0,
  ): void {
    if (!this.masterGain || this.activeVoices >= this.maxVoices) return;
    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freqStart), now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + durationSec);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.005);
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
    osc.stop(now + durationSec + 0.01);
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
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.004);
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
    src.stop(now + durationSec + 0.01);
  }

  play(sfx: SoundEffect): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const j = this.jitter();
    switch (sfx) {
      case 'lightHit':
        this.playNoise(ctx, 'bandpass', 1800 * j, 600 * j, 0.06, 0.55, 1.4);
        this.playTone(ctx, 'triangle', 190 * j, 68 * j, 0.075, 0.65);
        break;
      case 'heavyHit':
        this.playNoise(ctx, 'lowpass', 2400 * j, 280 * j, 0.14, 0.75, 0.9);
        this.playTone(ctx, 'sawtooth', 150 * j, 42 * j, 0.16, 0.7);
        this.playTone(ctx, 'triangle', 320 * j, 95 * j, 0.09, 0.4);
        break;
      case 'knockdown':
        this.playNoise(ctx, 'lowpass', 1900 * j, 180 * j, 0.19, 0.8, 0.8);
        this.playTone(ctx, 'sawtooth', 240 * j, 40 * j, 0.22, 0.75);
        this.playTone(ctx, 'sine', 110 * j, 34 * j, 0.24, 0.65);
        break;
      case 'block':
        this.playTone(ctx, 'triangle', 540 * j, 420 * j, 0.085, 0.5);
        this.playTone(ctx, 'square', 860 * j, 620 * j, 0.065, 0.25);
        break;
      case 'whiff':
        this.playNoise(ctx, 'bandpass', 1200 * j, 340 * j, 0.065, 0.28, 2.0);
        break;
      case 'jump':
        this.playTone(ctx, 'sine', 190 * j, 460 * j, 0.09, 0.35);
        break;
      case 'land':
        this.playTone(ctx, 'sine', 96 * j, 42 * j, 0.06, 0.38);
        this.playNoise(ctx, 'lowpass', 420 * j, 120 * j, 0.05, 0.25, 0.7);
        break;
      case 'special':
        this.playTone(ctx, 'sawtooth', 300 * j, 760 * j, 0.14, 0.38);
        this.playTone(ctx, 'triangle', 520 * j, 980 * j, 0.12, 0.32, 0.04);
        break;
      case 'ko':
        this.playNoise(ctx, 'lowpass', 1600 * j, 120 * j, 0.32, 0.85, 0.7);
        this.playTone(ctx, 'sawtooth', 220 * j, 44 * j, 0.34, 0.75);
        this.playTone(ctx, 'square', 165 * j, 38 * j, 0.3, 0.45, 0.05);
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
): void {
  if (!sound.isEnabled()) return;

  let hitPlayed = false;
  for (const idx of [0, 1] as const) {
    const pF = prev.fighters[idx];
    const nF = next.fighters[idx];
    const dmg = pF.hp - nF.hp;

    if (dmg > 0) {
      hitPlayed = true;
      if (nF.action === 'ko' && pF.action !== 'ko') {
        sound.play('ko');
      } else if (nF.action === 'defend') {
        sound.play('block');
      } else if (nF.action === 'fall' && pF.action !== 'fall') {
        sound.play('knockdown');
      } else if (dmg >= 65) {
        sound.play('heavyHit');
      } else {
        sound.play('lightHit');
      }
    }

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
