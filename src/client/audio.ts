import type { MatchState, Side } from '../sim/index.ts';
import {
  VOICE_PRIORITY,
  createFoleyState,
  deriveFoley,
  fighterXToPan,
} from './foley.ts';
import type { FoleyState, VoiceKind } from './foley.ts';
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

export type SamplePriority = 'low' | 'normal' | 'high';

export type PlaySampleOptions = {
  gain?: number;
  pan?: number;
  rate?: number;
  delay?: number;
  priority?: SamplePriority;
  /** Pitch randomization half-range (defaults to 0.04 for SFX, 0.02 for voice). */
  rateJitter?: number;
  /** Per-fighter voice channel slot (0 or 1); enables priority arbitration + 30ms fade-out interrupt. */
  voiceSide?: Side;
  voiceKind?: VoiceKind;
};

export type SampleManifest = Record<string, Array<[number, number]>>;

export type SoundEngineDeps = {
  fetchImpl?: typeof fetch;
  audioContextCtor?: typeof AudioContext;
  manifestUrl?: string;
  audioUrl?: string;
  voiceManifestUrl?: string;
  voiceAudioUrl?: string;
  /** Override build-time __HAS_VOICE__ flag (primarily for tests). */
  voiceEnabled?: boolean;
};

type WebkitWindow = Window & {
  webkitAudioContext?: typeof AudioContext;
};

type ActiveSampleHandle = {
  priority: SamplePriority;
  isVoice: boolean;
  voiceSide?: Side;
  voicePriority?: number;
  stopImmediate: () => void;
  fadeOutAndStop: (fadeSec: number) => void;
};

type PackLoadState = 'idle' | 'fetching' | 'fetched' | 'decoding' | 'ready' | 'failed';

type SamplePack = {
  readonly id: 'sfx' | 'voice';
  readonly manifestUrl: string;
  readonly audioUrl: string;
  readonly available: boolean;
  manifest: SampleManifest | null;
  rawBytes: ArrayBuffer | null;
  buffer: AudioBuffer | null;
  loadState: PackLoadState;
  loadPromise: Promise<void> | null;
};

const VARIATION_PITCH_OFFSETS = [-0.07, -0.035, 0, 0.035, 0.07] as const;
const VARIATION_GAIN_OFFSETS = [-0.12, -0.05, 0.02, 0.08, 0.13] as const;
const DEFAULT_MANIFEST_URL = './sfx/sfx.json';
const DEFAULT_AUDIO_URL = './sfx/sfx.flac';
const DEFAULT_VOICE_MANIFEST_URL = './sfx/voice.json';
const DEFAULT_VOICE_AUDIO_URL = './sfx/voice.mp3';
const VOICE_INTERRUPT_FADE_SEC = 0.03;

function defaultVoiceAvailable(): boolean {
  return typeof __HAS_VOICE__ !== 'undefined' && __HAS_VOICE__ === true;
}

function decodeAudioBufferCompat(ctx: AudioContext, raw: ArrayBuffer): Promise<AudioBuffer> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const onOk = (buf: AudioBuffer): void => {
      if (settled) return;
      settled = true;
      resolve(buf);
    };
    const onErr = (err: unknown): void => {
      if (settled) return;
      settled = true;
      reject(err instanceof Error ? err : new Error(String(err)));
    };
    try {
      const copy = raw.slice(0);
      const maybePromise = ctx.decodeAudioData(copy, onOk, onErr);
      if (maybePromise && typeof (maybePromise as Promise<AudioBuffer>).then === 'function') {
        (maybePromise as Promise<AudioBuffer>).then(onOk, onErr);
      }
    } catch (err) {
      onErr(err);
    }
  });
}

/**
 * Hybrid Web Audio engine:
 * - Procedural synth for arcade hits, KO rumble, special cue, and zero-asset fallback.
 * - Independent multi-pack loader for CC0 SFX (sfx.flac/json) and optional Voice/Weapon pack (voice.mp3/json).
 * - Per-side voice priority channel (ko > hurt > shout > attack) with 30ms fade-out interrupt.
 * - Shared masterGain + DynamicsCompressorNode limiter.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private enabled = true;

  // Separate voice pools for synth (16) and sampled foley/voice (14)
  private activeVoices = 0;
  private readonly maxVoices = 16;
  private readonly activeSamples = new Set<ActiveSampleHandle>();
  private readonly maxSampleVoices = 14;
  private readonly activeVoiceBySide: [ActiveSampleHandle | null, ActiveSampleHandle | null] = [
    null,
    null,
  ];

  private readonly lastVariation = new Map<SoundEffect, number>();
  private readonly lastSampleVariation = new Map<string, number>();

  private readonly fetchImpl?: typeof fetch;
  private readonly audioContextCtor?: typeof AudioContext;
  private readonly packs: readonly [SamplePack, SamplePack];
  private foleyState: FoleyState = createFoleyState();

  constructor(deps?: SoundEngineDeps) {
    this.fetchImpl = deps?.fetchImpl;
    this.audioContextCtor = deps?.audioContextCtor;
    const voiceAvail = deps?.voiceEnabled ?? defaultVoiceAvailable();
    this.packs = [
      {
        id: 'sfx',
        manifestUrl: deps?.manifestUrl ?? DEFAULT_MANIFEST_URL,
        audioUrl: deps?.audioUrl ?? DEFAULT_AUDIO_URL,
        available: true,
        manifest: null,
        rawBytes: null,
        buffer: null,
        loadState: 'idle',
        loadPromise: null,
      },
      {
        id: 'voice',
        manifestUrl: deps?.voiceManifestUrl ?? DEFAULT_VOICE_MANIFEST_URL,
        audioUrl: deps?.voiceAudioUrl ?? DEFAULT_VOICE_AUDIO_URL,
        available: voiceAvail,
        manifest: null,
        rawBytes: null,
        buffer: null,
        loadState: 'idle',
        loadPromise: null,
      },
    ];
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.suspend();
    } else if (this.packs.some((p) => p.available && p.loadState === 'idle')) {
      void this.preloadSamples();
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  /** True when the core CC0 sfx pack is decoded and ready. */
  hasSamples(): boolean {
    const sfx = this.packs[0];
    return sfx.loadState === 'ready' && sfx.buffer !== null && sfx.manifest !== null;
  }

  /** True when the optional voice/exclusive-weapon pack is decoded and ready. */
  hasVoiceSamples(): boolean {
    const voice = this.packs[1];
    return (
      voice.available &&
      voice.loadState === 'ready' &&
      voice.buffer !== null &&
      voice.manifest !== null
    );
  }

  getActiveSampleVoices(): number {
    return this.activeSamples.size;
  }

  getFoleyState(): FoleyState {
    return this.foleyState;
  }

  /** Resets per-match foley latches and retries any pack whose prior load failed. */
  resetBattleFoley(): void {
    this.foleyState = createFoleyState();
    if (!this.enabled) return;
    let shouldLoad = false;
    for (const pack of this.packs) {
      if (pack.available && (pack.loadState === 'idle' || pack.loadState === 'failed')) {
        pack.loadState = 'idle';
        pack.loadPromise = null;
        shouldLoad = true;
      }
    }
    if (shouldLoad) {
      void this.preloadSamples();
    }
  }

  /**
   * Starts background fetch of all available packs (skipped when audio is disabled).
   * Each pack loads, decodes, and fails independently without throwing or logging console errors.
   */
  preloadSamples(): Promise<void> {
    if (!this.enabled) return Promise.resolve();
    return Promise.all(this.packs.map((pack) => this.loadPack(pack))).then(() => undefined);
  }

  private loadPack(pack: SamplePack): Promise<void> {
    if (!this.enabled || !pack.available) return Promise.resolve();
    if (pack.loadState === 'ready') return Promise.resolve();
    if (pack.loadPromise) return pack.loadPromise;

    const fetcher =
      this.fetchImpl ?? (typeof fetch === 'function' ? fetch.bind(globalThis) : undefined);
    if (!fetcher) {
      pack.loadState = 'failed';
      return Promise.resolve();
    }

    pack.loadState = 'fetching';
    pack.loadPromise = (async () => {
      try {
        const [jsonRes, audioRes] = await Promise.all([
          fetcher(pack.manifestUrl),
          fetcher(pack.audioUrl),
        ]);
        if (!jsonRes.ok || !audioRes.ok) {
          pack.loadState = 'failed';
          return;
        }
        const [manifest, rawBytes] = await Promise.all([
          jsonRes.json() as Promise<SampleManifest>,
          audioRes.arrayBuffer(),
        ]);
        if (!manifest || typeof manifest !== 'object' || rawBytes.byteLength === 0) {
          pack.loadState = 'failed';
          return;
        }
        pack.manifest = manifest;
        pack.rawBytes = rawBytes;
        pack.loadState = 'fetched';

        if (this.ctx) {
          await this.decodePack(pack, this.ctx);
        }
      } catch {
        pack.loadState = 'failed';
      } finally {
        pack.loadPromise = null;
      }
    })();

    return pack.loadPromise;
  }

  private async decodePack(pack: SamplePack, ctx: AudioContext): Promise<void> {
    if (pack.loadState !== 'fetched' || !pack.rawBytes) return;
    pack.loadState = 'decoding';
    try {
      const decoded = await decodeAudioBufferCompat(ctx, pack.rawBytes);
      pack.buffer = decoded;
      pack.rawBytes = null;
      pack.loadState = 'ready';
    } catch {
      pack.buffer = null;
      pack.rawBytes = null;
      pack.loadState = 'failed';
    }
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    const Ctor =
      this.audioContextCtor ??
      (typeof window !== 'undefined'
        ? window.AudioContext ?? (window as WebkitWindow).webkitAudioContext
        : undefined);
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

      for (const pack of this.packs) {
        if (!pack.available) continue;
        if (pack.loadState === 'fetched') {
          void this.decodePack(pack, ctx);
        } else if (this.enabled && pack.loadState === 'idle') {
          void this.loadPack(pack);
        }
      }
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
    // Stop any queued/playing samples & voices immediately so pause/exit is silent and resume never bursts
    for (const handle of this.activeSamples) {
      handle.stopImmediate();
    }
    this.activeSamples.clear();
    this.activeVoiceBySide[0] = null;
    this.activeVoiceBySide[1] = null;
    if (!this.ctx) return;
    if (this.ctx.state === 'running') {
      void this.ctx.suspend().catch(() => {});
    }
  }

  private findSampleInPacks(
    name: string,
  ): { buffer: AudioBuffer; variants: Array<[number, number]> } | null {
    for (const pack of this.packs) {
      if (pack.loadState !== 'ready' || !pack.buffer || !pack.manifest) continue;
      const variants = pack.manifest[name];
      if (variants && variants.length > 0) {
        return { buffer: pack.buffer, variants };
      }
    }
    return null;
  }

  /**
   * Plays a sampled foley or voice slice across all loaded packs.
   * Returns true if started, false if unavailable, suspended, suppressed by higher-priority voice, or dropped by cap.
   */
  playSample(name: string, opts?: PlaySampleOptions): boolean {
    if (!this.enabled) return false;
    const found = this.findSampleInPacks(name);
    if (!found) return false;

    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain) return false;
    if (ctx.state === 'suspended') return false;

    const isVoice = opts?.voiceSide !== undefined && opts?.voiceKind !== undefined;
    const voiceSide = opts?.voiceSide;
    const voicePriority = opts?.voiceKind ? VOICE_PRIORITY[opts.voiceKind] : undefined;

    // Per-fighter voice channel arbitration: ko > hurt > shout > attack
    if (isVoice && voiceSide !== undefined && voicePriority !== undefined) {
      const existing = this.activeVoiceBySide[voiceSide];
      if (existing && existing.voicePriority !== undefined) {
        if (voicePriority < existing.voicePriority) {
          return false;
        }
        existing.fadeOutAndStop(VOICE_INTERRUPT_FADE_SEC);
        this.activeVoiceBySide[voiceSide] = null;
      }
    }

    const priority: SamplePriority =
      opts?.priority ?? (opts?.voiceKind === 'ko' ? 'high' : 'normal');

    if (this.activeSamples.size >= this.maxSampleVoices) {
      if (priority === 'low') {
        // Voice pool full -> drop footsteps first
        return false;
      }
      // Evict an active low-priority (footstep) voice; never evict voices for footsteps
      let evicted = false;
      for (const h of this.activeSamples) {
        if (h.priority === 'low' && !h.isVoice) {
          h.stopImmediate();
          this.activeSamples.delete(h);
          evicted = true;
          break;
        }
      }
      if (!evicted && priority !== 'high') {
        return false;
      }
      // High priority (hit/block/ko) is NEVER dropped
    }

    const { buffer, variants } = found;
    let idx = 0;
    if (variants.length > 1) {
      const prev = this.lastSampleVariation.get(name) ?? -1;
      idx = Math.floor(Math.random() * variants.length);
      if (idx === prev) {
        idx = (idx + 1 + Math.floor(Math.random() * (variants.length - 1))) % variants.length;
      }
    }
    this.lastSampleVariation.set(name, idx);
    const [offset, duration] = variants[idx]!;

    const baseRate = opts?.rate ?? 1;
    const baseGain = opts?.gain ?? 1;
    const jitter = opts?.rateJitter ?? (isVoice ? 0.02 : 0.04);
    const rate = baseRate * (1 - jitter + Math.random() * (jitter * 2));
    const gainVal = Math.max(0.0001, baseGain * (0.9 + Math.random() * 0.2)); // ±10%
    const when = ctx.currentTime + Math.max(0, opts?.delay ?? 0);

    try {
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.value = rate;

      const gainNode = ctx.createGain();
      gainNode.gain.value = gainVal;

      let panner: StereoPannerNode | null = null;
      const pan = opts?.pan;
      if (
        typeof pan === 'number' &&
        Math.abs(pan) > 0.001 &&
        typeof ctx.createStereoPanner === 'function'
      ) {
        panner = ctx.createStereoPanner();
        panner.pan.value = Math.max(-1, Math.min(1, pan));
        src.connect(gainNode);
        gainNode.connect(panner);
        panner.connect(this.masterGain);
      } else {
        src.connect(gainNode);
        gainNode.connect(this.masterGain);
      }

      const cleanup = (): void => {
        this.activeSamples.delete(handle);
        if (isVoice && voiceSide !== undefined && this.activeVoiceBySide[voiceSide] === handle) {
          this.activeVoiceBySide[voiceSide] = null;
        }
        try {
          src.disconnect();
          gainNode.disconnect();
          panner?.disconnect();
        } catch {
          // Ignore disconnect errors
        }
      };

      const handle: ActiveSampleHandle = {
        priority,
        isVoice,
        voiceSide,
        voicePriority,
        stopImmediate: () => {
          try {
            src.stop();
          } catch {
            // Already stopped
          }
          cleanup();
        },
        fadeOutAndStop: (fadeSec: number) => {
          const now = ctx.currentTime;
          try {
            gainNode.gain.setValueAtTime(Math.max(0.0001, gainNode.gain.value), now);
            gainNode.gain.linearRampToValueAtTime(0.0001, now + fadeSec);
            src.stop(now + fadeSec + 0.005);
          } catch {
            cleanup();
          }
          this.activeSamples.delete(handle);
          if (isVoice && voiceSide !== undefined && this.activeVoiceBySide[voiceSide] === handle) {
            this.activeVoiceBySide[voiceSide] = null;
          }
        },
      };

      this.activeSamples.add(handle);
      if (isVoice && voiceSide !== undefined) {
        this.activeVoiceBySide[voiceSide] = handle;
      }
      src.onended = cleanup;
      src.start(when, offset, duration);
      return true;
    } catch {
      return false;
    }
  }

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

  play(sfx: SoundEffect, gainScale = 1): void {
    if (!this.enabled) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const { pitch: p, gain: rawG } = this.nextVariation(sfx);
    const g = rawG * gainScale;
    switch (sfx) {
      case 'lightHit':
        this.playNoise(ctx, 'bandpass', 2200 * p, 780 * p, 0.042, 0.48 * g, 1.6);
        this.playTone(ctx, 'triangle', 215 * p, 82 * p, 0.068, 0.56 * g);
        break;
      case 'mediumHit':
        this.playNoise(ctx, 'bandpass', 2000 * p, 520 * p, 0.068, 0.62 * g, 1.2);
        this.playTone(ctx, 'triangle', 175 * p, 58 * p, 0.105, 0.66 * g);
        this.playTone(ctx, 'sine', 120 * p, 46 * p, 0.11, 0.5 * g);
        break;
      case 'heavyHit':
        this.playNoise(ctx, 'lowpass', 2600 * p, 360 * p, 0.125, 0.78 * g, 0.9);
        this.playTone(ctx, 'triangle', 195 * p, 118 * p, 0.14, 0.68 * g);
        this.playTone(ctx, 'sawtooth', 148 * p, 42 * p, 0.165, 0.62 * g);
        this.playTone(ctx, 'sine', 98 * p, 34 * p, 0.2, 0.68 * g);
        break;
      case 'knockdown':
        this.playNoise(ctx, 'lowpass', 2200 * p, 240 * p, 0.17, 0.82 * g, 0.85);
        this.playTone(ctx, 'triangle', 180 * p, 105 * p, 0.2, 0.74 * g);
        this.playTone(ctx, 'sawtooth', 155 * p, 36 * p, 0.22, 0.66 * g);
        this.playTone(ctx, 'sine', 92 * p, 28 * p, 0.28, 0.74 * g);
        break;
      case 'block':
        this.playNoise(ctx, 'highpass', 1800 * p, 1200 * p, 0.025, 0.35 * g, 2.2);
        this.playTone(ctx, 'triangle', 680 * p, 500 * p, 0.07, 0.52 * g);
        this.playTone(ctx, 'square', 1120 * p, 780 * p, 0.05, 0.22 * g);
        break;
      case 'whiff':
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
  options?: { isCpuOpponent?: boolean; rand?: () => number },
): void {
  if (!sound.isEnabled()) return;

  const impacts = events ?? deriveImpactEvents(prev, next);
  const sfxReady = sound.hasSamples();
  const voiceReady = sound.hasVoiceSamples();

  let weaponBlockSamplePlayed = false;
  if (sfxReady || voiceReady) {
    const foleyEvents = deriveFoley(prev, next, impacts, sound.getFoleyState(), {
      isCpuOpponent: options?.isCpuOpponent,
      voiceEnabled: voiceReady,
      rand: options?.rand,
    });
    for (const fe of foleyEvents) {
      const isVoice = fe.category === 'voice' && fe.voiceKind !== undefined;
      const priority: SamplePriority =
        fe.category === 'footstep'
          ? 'low'
          : fe.category === 'hit' || fe.category === 'block' || fe.voiceKind === 'ko'
            ? 'high'
            : 'normal';
      const pan = fighterXToPan(next.fighters[fe.side].x);
      const played = sound.playSample(fe.name, {
        gain: fe.gain,
        pan,
        rate: fe.rate,
        delay: fe.delay,
        priority,
        ...(isVoice
          ? { voiceSide: fe.side, voiceKind: fe.voiceKind, rateJitter: 0.02 }
          : {}),
      });
      if (played && fe.category === 'block') {
        weaponBlockSamplePlayed = true;
      }
    }
  }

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
        sound.play('block', weaponBlockSamplePlayed ? 0.5 : 1);
        break;
    }
  }

  for (const idx of [0, 1] as const) {
    const pF = prev.fighters[idx];
    const nF = next.fighters[idx];

    if (nF.action === 'special' && (pF.action !== 'special' || nF.attackSeq !== pF.attackSeq)) {
      sound.play('special', sfxReady ? 0.4 : 1);
    } else if (
      !sfxReady &&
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

    if (!sfxReady) {
      if (nF.action === 'jump' && pF.action !== 'jump' && pF.y === 0) {
        sound.play('jump');
      } else if (pF.y > 0 && nF.y === 0) {
        sound.play('land');
      }
    }
  }
}
