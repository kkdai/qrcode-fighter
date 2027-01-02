import { CHARACTERS } from '../gen/registry.ts';
import {
  ACTIONS,
  CHAR_HEIGHT,
  MAX_TICKS,
  STAGE_MAX_X,
  TICKS_PER_SECOND,
  UNIT_PER_PX,
  getSpecial,
  getUsableSpecials,
} from '../sim/index.ts';
import type { FighterState, MatchState, Side } from '../sim/index.ts';
import {
  IMPACT_PROFILES,
  SHIELDED_BOUNCE_DEG,
  SHIELDED_BOUNCE_PX,
  computeHitstopMs,
  deriveImpactEvents,
} from './impact.ts';
import type { ImpactEvent, ImpactZone } from './impact.ts';
import { PALETTES } from './palettes.ts';
import {
  getSheetRenderScale,
  resolveFighterFrame,
  resolveProjectileSpriteName,
  resolveTrapSpriteName,
} from './sprites.ts';
import type { LoadedEffects, LoadedSpriteSheet } from './sprites.ts';
import {
  computeCanvasResolution,
  drawNightMarketBackground,
  drawNightMarketForeground,
} from './stage.ts';
import type { StageRenderContext } from './stage.ts';

export { computeCanvasResolution };

const CANVAS_W = 800;
const CANVAS_H = 450;
const STAGE_MARGIN_X = 48;
const STAGE_DRAW_W = CANVAS_W - STAGE_MARGIN_X * 2;
const FLOOR_TOP_Y = 230;

// Reusable offscreen canvas for iOS-Safari-safe sprite white hit flash (no ctx.filter)
let flashScratchCanvas: HTMLCanvasElement | null = null;
let flashScratchCtx: CanvasRenderingContext2D | null = null;

// Pre-generated soft-edged irregular blood stain sprite & reusable compositing layer (zero per-frame gradients)
let bloodStainSprite: HTMLCanvasElement | null = null;
let bloodLayerCanvas: HTMLCanvasElement | null = null;
let bloodLayerCtx: CanvasRenderingContext2D | null = null;

function getBloodStainSprite(): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  if (bloodStainSprite) return bloodStainSprite;

  const w = 64;
  const h = 32;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  if (!ctx) return null;

  // Single uniform dark crimson rgb(74, 8, 10) across overlapping soft lobes:
  // no dark center dot, no bright rim, smooth feathered organic perimeter.
  const lobes = [
    { x: 32, y: 16, rx: 19, ry: 9.5, a0: 0.92 },
    { x: 22, y: 14, rx: 12, ry: 6.5, a0: 0.78 },
    { x: 43, y: 17, rx: 13, ry: 7.0, a0: 0.78 },
    { x: 29, y: 20, rx: 11, ry: 5.5, a0: 0.72 },
    { x: 37, y: 12, rx: 10, ry: 5.2, a0: 0.68 },
  ] as const;

  for (const l of lobes) {
    ctx.save();
    ctx.translate(l.x, l.y);
    ctx.scale(1, l.ry / l.rx);
    const g = ctx.createRadialGradient(0, 0, l.rx * 0.25, 0, 0, l.rx);
    g.addColorStop(0, `rgba(74, 8, 10, ${l.a0})`);
    g.addColorStop(0.62, `rgba(74, 8, 10, ${(l.a0 * 0.68).toFixed(2)})`);
    g.addColorStop(1, 'rgba(74, 8, 10, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, l.rx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  bloodStainSprite = c;
  return bloodStainSprite;
}

function getBloodLayerScratch(w: number, h: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} | null {
  if (typeof document === 'undefined') return null;
  if (!bloodLayerCanvas) {
    bloodLayerCanvas = document.createElement('canvas');
    bloodLayerCtx = bloodLayerCanvas.getContext('2d');
  }
  if (!bloodLayerCtx) return null;
  if (bloodLayerCanvas.width < w || bloodLayerCanvas.height < h) {
    bloodLayerCanvas.width = Math.max(bloodLayerCanvas.width, w);
    bloodLayerCanvas.height = Math.max(bloodLayerCanvas.height, h);
  }
  return { canvas: bloodLayerCanvas, ctx: bloodLayerCtx };
}

function getFlashScratch(w: number, h: number): {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
} | null {
  if (typeof document === 'undefined') return null;
  if (!flashScratchCanvas) {
    flashScratchCanvas = document.createElement('canvas');
    flashScratchCtx = flashScratchCanvas.getContext('2d');
  }
  if (!flashScratchCtx) return null;
  if (flashScratchCanvas.width < w || flashScratchCanvas.height < h) {
    flashScratchCanvas.width = Math.max(flashScratchCanvas.width, w);
    flashScratchCanvas.height = Math.max(flashScratchCanvas.height, h);
  }
  return { canvas: flashScratchCanvas, ctx: flashScratchCtx };
}

export type RenderAssets = {
  sheets: [LoadedSpriteSheet | null, LoadedSpriteSheet | null];
  effects: LoadedEffects | null;
};

export type HitSpark = {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  color: string;
};

export type DamageNumber = {
  x: number;
  y: number;
  z: number;
  vy: number;
  value: number;
  heavy: boolean;
  blocked: boolean;
  life: number;
  maxLife: number;
};

export type HitBurst = {
  x: number;
  y: number;
  z: number;
  heavy: boolean;
  life: number;
  maxLife: number;
  angleOffset: number;
};

export type GuardFlash = {
  x: number;
  y: number;
  z: number;
  facing: -1 | 1;
  life: number;
  maxLife: number;
};

export type DustPuff = {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  radius: number;
  life: number;
  maxLife: number;
};

export type BloodDrop = {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  life: number;
  maxLife: number;
  kind: 'stream' | 'drop' | 'mist';
};

export type BloodStain = {
  x: number;
  z: number;
  rx: number;
  ry: number;
  seed: number;
  life: number;
  maxLife: number;
};

export type FighterRecoilState = {
  active: boolean;
  ageTicks: number;
  holdTicks: number;
  recoverTicks: number;
  dir: -1 | 1;
  maxAngleRad: number;
  pushPx: number;
  squash: number;
  zone: ImpactZone;
  blocked: boolean;
  hitFromBehind: boolean;
};

export type AttackerBounceState = {
  active: boolean;
  ageTicks: number;
  holdTicks: number;
  recoverTicks: number;
  backDir: -1 | 1;
  maxPushPx: number;
  maxAngleRad: number;
};

export type KoVisualState = {
  loser: Side;
  dir: -1 | 1;
  ticks: number;
  xPx: number;
  yPx: number;
  vxPx: number;
  vyPx: number;
  landed: boolean;
};

export const MAX_BLOOD_DROPS = 220;
export const MAX_BLOOD_STAINS = 90;

export type HitFxState = {
  flashTicks: [number, number];
  recoils: [FighterRecoilState, FighterRecoilState];
  bounces: [AttackerBounceState, AttackerBounceState];
  koVisual: KoVisualState | null;
  sparks: HitSpark[];
  bursts: HitBurst[];
  guardFlashes: GuardFlash[];
  dustPuffs: DustPuff[];
  bloodDrops: BloodDrop[];
  bloodStains: BloodStain[];
  damageNumbers: DamageNumber[];
  shakeTicks: number;
  shakeMaxTicks: number;
  shakeMag: number;
  shakeDirX: -1 | 1;
  screenFlashTicks: number;
  screenFlashMax: number;
  camX: number;
  camY: number;
  camZoom: number;
  camZoomKick: number;
  camZoomKickHoldTicks: number;
  effectiveZoom: number;
  koZoomWeight: number;
  koLoser: Side | null;
  reducedMotion: boolean;
  /** Wall-clock ambient animation time in ms (runs independently of state.tick / hitstop / KO) */
  animTimeMs: number;
  /** Remaining ms for spectator heavy-hit hop */
  crowdJumpMs: number;
  /** Remaining ms for spectator KO cheer (~1500ms) */
  crowdCheerMs: number;
};

export type FeedbackSettings = {
  screenShake: boolean;
  haptics: boolean;
  sfx?: boolean;
  bloodFx?: boolean;
  reducedMotion?: boolean;
};

function createIdleRecoil(): FighterRecoilState {
  return {
    active: false,
    ageTicks: 0,
    holdTicks: 0,
    recoverTicks: 8,
    dir: 1,
    maxAngleRad: 0,
    pushPx: 0,
    squash: 0,
    zone: 'body',
    blocked: false,
    hitFromBehind: false,
  };
}

function createIdleBounce(): AttackerBounceState {
  return {
    active: false,
    ageTicks: 0,
    holdTicks: 0,
    recoverTicks: 8,
    backDir: -1,
    maxPushPx: 0,
    maxAngleRad: 0,
  };
}

export function createHitFxState(): HitFxState {
  return {
    flashTicks: [0, 0],
    recoils: [createIdleRecoil(), createIdleRecoil()],
    bounces: [createIdleBounce(), createIdleBounce()],
    koVisual: null,
    sparks: [],
    bursts: [],
    guardFlashes: [],
    dustPuffs: [],
    bloodDrops: [],
    bloodStains: [],
    damageNumbers: [],
    shakeTicks: 0,
    shakeMaxTicks: 1,
    shakeMag: 0,
    shakeDirX: 1,
    screenFlashTicks: 0,
    screenFlashMax: 1,
    camX: CANVAS_W / 2,
    camY: CANVAS_H / 2,
    camZoom: 1.12,
    camZoomKick: 0,
    camZoomKickHoldTicks: 0,
    effectiveZoom: 1.12,
    koZoomWeight: 0,
    koLoser: null,
    reducedMotion: false,
    animTimeMs: 0,
    crowdJumpMs: 0,
    crowdCheerMs: 0,
  };
}

/** Advances independent wall-clock stage animation & crowd reaction timers (even during hitstop/KO). */
export function advanceAmbientTime(fx: HitFxState, dtMs: number): void {
  const dt = Math.max(0, dtMs);
  if (!fx.reducedMotion) {
    fx.animTimeMs += dt;
  }
  if (fx.crowdJumpMs > 0) {
    fx.crowdJumpMs = Math.max(0, fx.crowdJumpMs - dt);
  }
  if (fx.crowdCheerMs > 0) {
    fx.crowdCheerMs = Math.max(0, fx.crowdCheerMs - dt);
  }
}

function spawnDustBurst(
  fx: HitFxState,
  x: number,
  z: number,
  count: number,
  spreadVx: number,
  baseRadius: number,
): void {
  for (let i = 0; i < count; i += 1) {
    const dir = i % 2 === 0 ? -1 : 1;
    const scale = 0.6 + ((i * 37) % 10) * 0.08;
    fx.dustPuffs.push({
      x: x + dir * (400 + i * 250),
      y: 250,
      z,
      vx: Math.round(dir * spreadVx * scale),
      vy: Math.round(80 + (i % 3) * 45),
      radius: baseRadius * (0.8 + (i % 3) * 0.2),
      life: 16,
      maxLife: 16,
    });
  }
}

const DEG_TO_RAD = Math.PI / 180;

export function recordHitFx(
  fx: HitFxState,
  prev: MatchState,
  next: MatchState,
  settings: FeedbackSettings,
  events?: readonly ImpactEvent[],
): void {
  fx.reducedMotion = Boolean(settings.reducedMotion) || !settings.screenShake;

  // Movement & landing dust puffs
  for (const idx of [0, 1] as const) {
    const pF = prev.fighters[idx];
    const nF = next.fighters[idx];
    if (pF.y > 0 && nF.y === 0) {
      if (nF.action === 'down' || pF.action === 'fall') {
        spawnDustBurst(fx, nF.x, nF.z, 6, 170, 9);
      } else {
        spawnDustBurst(fx, nF.x, nF.z, 4, 110, 6);
      }
    } else if (nF.action === 'run' && next.tick % 7 === 0) {
      fx.dustPuffs.push({
        x: nF.x - nF.facing * 900,
        y: 200,
        z: nF.z,
        vx: -nF.facing * 75,
        vy: 55,
        radius: 5.5,
        life: 12,
        maxLife: 12,
      });
    }
  }

  const impacts = events ?? deriveImpactEvents(prev, next);
  if (impacts.length === 0) return;

  const hitstopMs = computeHitstopMs(impacts);
  const holdTicks = Math.max(1, Math.round((hitstopMs / 1000) * TICKS_PER_SECOND));

  let strongestShakeMag = 0;
  let strongestShakeTicks = 0;
  let strongestShakeDir: -1 | 1 = 1;
  let strongestZoomKick = 0;
  let strongestFlashTicks = 0;

  for (const ev of impacts) {
    const profile = IMPACT_PROFILES[ev.level];
    const nV = next.fighters[ev.victim];
    const heavyVisual =
      ev.level === 'heavy' || ev.level === 'knockdown' || ev.level === 'ko';

    // 1. Victim recoil (skipped when shielded)
    if (!ev.shielded) {
      fx.recoils[ev.victim] = {
        active: true,
        ageTicks: 0,
        holdTicks,
        recoverTicks: profile.recoilRecoverTicks,
        dir: ev.dir,
        maxAngleRad: profile.recoilDeg * DEG_TO_RAD,
        pushPx: profile.recoilPushPx,
        squash: profile.recoilSquash,
        zone: ev.zone,
        blocked: ev.level === 'block',
        hitFromBehind: ev.hitFromBehind,
      };
    }

    // Visual KO launch arc (uses existing 'fall' sprite before landing into 'ko')
    if (ev.level === 'ko' && !fx.koVisual) {
      fx.koVisual = {
        loser: ev.victim,
        dir: ev.dir,
        ticks: 0,
        xPx: 0,
        yPx: 2,
        vxPx: ev.dir * 3.4,
        vyPx: 8.8,
        landed: false,
      };
    }

    // Night-market crowd reactions (strictly visual, never alters MatchState/recordedInputs)
    if (ev.level === 'ko') {
      fx.crowdCheerMs = 1500;
    } else if (ev.level === 'heavy' || ev.level === 'knockdown') {
      fx.crowdJumpMs = Math.max(fx.crowdJumpMs, 280);
    }

    // 2. Attacker melee hit-bounce (projectiles & traps never bounce attacker; whiffs have no event)
    if (ev.source === 'melee') {
      const deflected = ev.level === 'block' || ev.shielded;
      const bouncePx = deflected ? SHIELDED_BOUNCE_PX : profile.attackerBouncePx;
      const bounceDeg = deflected ? SHIELDED_BOUNCE_DEG : profile.attackerBounceDeg;
      fx.bounces[ev.attacker] = {
        active: true,
        ageTicks: 0,
        holdTicks,
        recoverTicks: deflected ? 11 : profile.attackerRecoverTicks,
        backDir: ev.dir === 1 ? -1 : 1,
        maxPushPx: bouncePx,
        maxAngleRad: bounceDeg * DEG_TO_RAD,
      };
    }

    // 3. Guard vs Unblocked hit particles
    if (ev.level === 'block') {
      fx.guardFlashes.push({
        x: nV.x + nV.facing * 1200,
        y: nV.y + 4400,
        z: nV.z,
        facing: nV.facing,
        life: 10,
        maxLife: 10,
      });
      for (let s = 0; s < 5; s += 1) {
        const angle = (Math.PI * 2 * s) / 5 + (next.tick % 5) * 0.25;
        fx.sparks.push({
          x: nV.x + nV.facing * 1100,
          y: nV.y + 4400,
          z: nV.z,
          vx: Math.round(Math.cos(angle) * 200),
          vy: Math.round(Math.sin(angle) * 200),
          life: 10,
          maxLife: 10,
          color: s % 2 === 0 ? '#7dd3fc' : '#e0f2fe',
        });
      }
      fx.damageNumbers.push({
        x: nV.x,
        y: nV.y + 6200,
        z: nV.z,
        vy: 260,
        value: ev.damage,
        heavy: false,
        blocked: true,
        life: 26,
        maxLife: 26,
      });
    } else {
      fx.flashTicks[ev.victim] = heavyVisual ? 6 : ev.level === 'medium' ? 5 : 4;
      fx.bursts.push({
        x: nV.x,
        y: nV.y + (ev.zone === 'high' ? 5600 : ev.zone === 'low' ? 2800 : 4400),
        z: nV.z,
        heavy: heavyVisual,
        life: heavyVisual ? 12 : 8,
        maxLife: heavyVisual ? 12 : 8,
        angleOffset: (next.tick % 12) * 0.26,
      });
      fx.damageNumbers.push({
        x: nV.x,
        y: nV.y + 7200,
        z: nV.z,
        vy: heavyVisual ? 420 : 320,
        value: ev.damage,
        heavy: heavyVisual,
        blocked: false,
        life: 34,
        maxLife: 34,
      });

      const sparkCount = heavyVisual ? 12 : ev.level === 'medium' ? 8 : 5;
      for (let s = 0; s < sparkCount; s += 1) {
        const angle = (Math.PI * 2 * s) / sparkCount + (next.tick % 7) * 0.2;
        const spd = heavyVisual ? 380 : ev.level === 'medium' ? 290 : 220;
        fx.sparks.push({
          x: nV.x,
          y: nV.y + 4200,
          z: nV.z,
          vx: Math.round(Math.cos(angle) * spd),
          vy: Math.round(Math.sin(angle) * spd),
          life: heavyVisual ? 15 : 10,
          maxLife: heavyVisual ? 15 : 10,
          color: s % 3 === 0 ? '#ffffff' : s % 2 === 0 ? '#fde047' : '#fb923c',
        });
      }

      // Directional organic pixel blood (unblocked & unshielded hits only, respects bloodFx toggle)
      if ((settings.bloodFx ?? true) && !ev.shielded) {
        const sprayDir = ev.dir;
        const originY =
          nV.y + (ev.zone === 'high' ? 5400 : ev.zone === 'low' ? 2600 : 4100);
        const bloodColors = ['#dc2626', '#b91c1c', '#991b1b', '#ef4444'] as const;

        // Deterministic per-hit PRNG for organic spread (never evenly spaced or chain-like)
        let rng =
          ((next.tick + 1) * 2654435761 + ev.victim * 97 + ev.damage * 31 + fx.bloodDrops.length * 17) >>>
          0;
        const rand = (): number => {
          rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
          return rng / 4294967296;
        };

        // (a) Fan-shaped blood mist erupting from exit side (outside body silhouette along sprayDir)
        const mistCount = profile.bloodMistCount;
        for (let m = 0; m < mistCount; m += 1) {
          const angle = (rand() - 0.42) * 1.4; // fan cone biased slightly upward
          const spd = (heavyVisual ? 380 : 280) + rand() * (heavyVisual ? 520 : 340);
          fx.bloodDrops.push({
            x: nV.x + sprayDir * (1400 + rand() * 1000),
            y: originY + (rand() - 0.5) * 1500,
            z: nV.z + (rand() - 0.5) * 900,
            vx: Math.round(sprayDir * Math.cos(angle) * spd),
            vy: Math.round(Math.sin(angle) * spd + 80 + rand() * 140),
            size: rand() < 0.6 ? 2 : rand() < 0.9 ? 3 : 4,
            color: rand() < 0.45 ? '#ef4444' : rand() < 0.8 ? '#dc2626' : '#b91c1c',
            life: 14 + Math.floor(rand() * 10),
            maxLife: 24,
            kind: 'mist',
          });
        }

        // (b) Prominent broken, tapering main jet erupting from exit side (thick-to-thin, organic gaps)
        for (let st = 0; st < profile.bloodStreamCount; st += 1) {
          if (rand() < 0.16) continue;
          const t = (st + rand() * 0.9) / Math.max(1, profile.bloodStreamCount);
          const angle = 0.14 + (1 - t) * 0.42 + (rand() - 0.5) * 0.34;
          const spd = (heavyVisual ? 560 : 400) + (1 - t) * (heavyVisual ? 540 : 320) + (rand() - 0.5) * 180;
          const size = t < 0.25 ? (rand() < 0.45 ? 6 : 5) : t < 0.6 ? (rand() < 0.55 ? 4 : 3) : (rand() < 0.65 ? 3 : 2);
          fx.bloodDrops.push({
            x: nV.x + sprayDir * (1500 + rand() * 1100),
            y: originY + (rand() - 0.5) * 900,
            z: nV.z + (rand() - 0.5) * 700,
            vx: Math.round(sprayDir * Math.cos(angle) * spd),
            vy: Math.round(Math.sin(angle) * spd),
            size,
            color: bloodColors[Math.floor(rand() * bloodColors.length)]!,
            life: 24 + Math.floor(rand() * 10),
            maxLife: 34,
            kind: 'stream',
          });
        }

        // (c) Scattered droplets fanning out from back side (mostly 2-4px, few 5px; lands ~0.35s)
        for (let b = 0; b < profile.bloodDropCount; b += 1) {
          const angle = -0.22 + rand() * 1.15;
          const spd = (heavyVisual ? 420 : 280) + rand() * (heavyVisual ? 520 : 340);
          const r = rand();
          const size = r < 0.35 ? 2 : r < 0.72 ? 3 : r < 0.9 ? 4 : 5;
          fx.bloodDrops.push({
            x: nV.x + sprayDir * (1350 + rand() * 1100),
            y: originY + (rand() - 0.5) * 1600,
            z: nV.z + (rand() - 0.5) * 1000,
            vx: Math.round(sprayDir * Math.cos(angle) * spd),
            vy: Math.round(Math.sin(angle) * spd),
            size,
            color: bloodColors[Math.floor(rand() * bloodColors.length)]!,
            life: 22 + Math.floor(rand() * 10),
            maxLife: 32,
            kind: 'drop',
          });
        }

        if (fx.bloodDrops.length > MAX_BLOOD_DROPS) {
          fx.bloodDrops.splice(0, fx.bloodDrops.length - MAX_BLOOD_DROPS);
        }
      }
    }

    // Track strongest camera impulse across simultaneous hits
    if (profile.shakeMag > strongestShakeMag) {
      strongestShakeMag = profile.shakeMag;
      strongestShakeTicks = Math.max(
        3,
        Math.round((profile.shakeDurationMs / 1000) * TICKS_PER_SECOND),
      );
      strongestShakeDir = ev.dir;
    }
    if (profile.zoomKick > strongestZoomKick) {
      strongestZoomKick = profile.zoomKick;
    }
    if (profile.screenFlashTicks > strongestFlashTicks) {
      strongestFlashTicks = profile.screenFlashTicks;
    }

    // Haptic vibration
    if (
      settings.haptics &&
      typeof navigator !== 'undefined' &&
      typeof navigator.vibrate === 'function'
    ) {
      try {
        navigator.vibrate(ev.victim === 0 ? profile.hapticVictimMs : profile.hapticAttackerMs);
      } catch {
        // Ignore vibrate errors
      }
    }
  }

  // Camera shake, zoom kick & screen flash respect screenShake / prefers-reduced-motion
  if (!fx.reducedMotion) {
    if (strongestShakeMag > 0) {
      fx.shakeMag = strongestShakeMag;
      fx.shakeTicks = strongestShakeTicks;
      fx.shakeMaxTicks = strongestShakeTicks;
      fx.shakeDirX = strongestShakeDir;
    }
    if (strongestZoomKick > fx.camZoomKick) {
      fx.camZoomKick = strongestZoomKick;
      fx.camZoomKickHoldTicks = Math.min(6, holdTicks);
    }
    if (strongestFlashTicks > fx.screenFlashTicks) {
      fx.screenFlashTicks = strongestFlashTicks;
      fx.screenFlashMax = strongestFlashTicks;
    }
  }
}

export function tickHitFx(fx: HitFxState): void {
  if (fx.flashTicks[0] > 0) fx.flashTicks[0] -= 1;
  if (fx.flashTicks[1] > 0) fx.flashTicks[1] -= 1;
  if (fx.shakeTicks > 0) fx.shakeTicks -= 1;
  if (fx.screenFlashTicks > 0) fx.screenFlashTicks -= 1;
  if (fx.camZoomKickHoldTicks > 0) {
    fx.camZoomKickHoldTicks -= 1;
  } else if (fx.camZoomKick > 0.0005) {
    fx.camZoomKick *= 0.89;
  } else {
    fx.camZoomKick = 0;
  }

  // Advance victim recoil & attacker bounce poses at fixed 60Hz
  for (const idx of [0, 1] as const) {
    const rec = fx.recoils[idx];
    if (rec.active) {
      rec.ageTicks += 1;
      if (rec.ageTicks > rec.holdTicks + rec.recoverTicks) {
        rec.active = false;
      }
    }
    const bnc = fx.bounces[idx];
    if (bnc.active) {
      bnc.ageTicks += 1;
      if (bnc.ageTicks > bnc.holdTicks + bnc.recoverTicks) {
        bnc.active = false;
      }
    }
  }

  // Advance KO visual launch arc (after hitstop hold ends)
  if (fx.koVisual && !fx.koVisual.landed) {
    const rec = fx.recoils[fx.koVisual.loser];
    const inFreeze = rec.active && rec.ageTicks < rec.holdTicks;
    if (!inFreeze) {
      fx.koVisual.ticks += 1;
      fx.koVisual.xPx += fx.koVisual.vxPx;
      fx.koVisual.yPx += fx.koVisual.vyPx;
      fx.koVisual.vxPx *= 0.96;
      fx.koVisual.vyPx -= 0.72;
      if (fx.koVisual.yPx <= 0) {
        fx.koVisual.yPx = 0;
        fx.koVisual.landed = true;
      }
    }
  }

  for (let i = fx.sparks.length - 1; i >= 0; i -= 1) {
    const sp = fx.sparks[i]!;
    sp.x += sp.vx;
    sp.y += sp.vy;
    sp.life -= 1;
    if (sp.life <= 0) fx.sparks.splice(i, 1);
  }
  for (let i = fx.bursts.length - 1; i >= 0; i -= 1) {
    const b = fx.bursts[i]!;
    b.life -= 1;
    if (b.life <= 0) fx.bursts.splice(i, 1);
  }
  for (let i = fx.guardFlashes.length - 1; i >= 0; i -= 1) {
    const g = fx.guardFlashes[i]!;
    g.life -= 1;
    if (g.life <= 0) fx.guardFlashes.splice(i, 1);
  }
  for (let i = fx.dustPuffs.length - 1; i >= 0; i -= 1) {
    const d = fx.dustPuffs[i]!;
    d.x += d.vx;
    d.y += d.vy;
    d.vx = Math.round(d.vx * 0.88);
    d.vy = Math.round(d.vy * 0.9);
    d.radius += 0.35;
    d.life -= 1;
    if (d.life <= 0) fx.dustPuffs.splice(i, 1);
  }
  for (let i = fx.bloodDrops.length - 1; i >= 0; i -= 1) {
    const bd = fx.bloodDrops[i]!;
    bd.x += bd.vx;
    bd.y += bd.vy;
    if (bd.kind === 'mist') {
      // High air drag: fan mist quickly slows and dissipates outside exit side
      bd.vx = Math.round(bd.vx * 0.83);
      bd.vy = Math.round(bd.vy * 0.85 - 10);
    } else {
      // Moderate drag + strong gravity so droplets clear silhouette and land within ~0.35s
      bd.vx = Math.round(bd.vx * 0.93);
      bd.vy -= 56;
    }
    bd.life -= 1;
    if (bd.y <= 0) {
      if (bd.kind !== 'mist') {
        fx.bloodStains.push({
          x: bd.x,
          z: bd.z,
          rx: Math.max(3, bd.size + 2),
          ry: Math.max(1.8, bd.size * 0.48),
          seed: (Math.abs(Math.round(bd.x / 50)) + bd.size * 17) & 0xff,
          life: 120,
          maxLife: 120,
        });
        if (fx.bloodStains.length > MAX_BLOOD_STAINS) {
          fx.bloodStains.splice(0, fx.bloodStains.length - MAX_BLOOD_STAINS);
        }
      }
      fx.bloodDrops.splice(i, 1);
    } else if (bd.life <= 0) {
      fx.bloodDrops.splice(i, 1);
    }
  }
  for (let i = fx.bloodStains.length - 1; i >= 0; i -= 1) {
    const st = fx.bloodStains[i]!;
    st.life -= 1;
    if (st.life <= 0) fx.bloodStains.splice(i, 1);
  }
  for (let i = fx.damageNumbers.length - 1; i >= 0; i -= 1) {
    const dn = fx.damageNumbers[i]!;
    dn.y += dn.vy;
    dn.vy -= 28; // bouncy arc gravity
    if (dn.y < 3600 && dn.vy < 0) {
      dn.y = 3600;
      dn.vy = Math.round(-dn.vy * 0.35);
    }
    dn.life -= 1;
    if (dn.life <= 0) fx.damageNumbers.splice(i, 1);
  }
}

function worldToScreen(x: number, y: number, z: number): { sx: number; sy: number; groundY: number } {
  const sx = STAGE_MARGIN_X + (x / STAGE_MAX_X) * STAGE_DRAW_W;
  const groundY = FLOOR_TOP_Y + z / UNIT_PER_PX;
  const sy = groundY - y / UNIT_PER_PX;
  return { sx, sy, groundY };
}

function drawTraps(ctx: CanvasRenderingContext2D, state: MatchState, effects: LoadedEffects | null): void {
  for (const tr of state.traps) {
    const { sx, groundY } = worldToScreen(tr.x, 0, tr.z);
    ctx.save();
    if (tr.armRemaining > 0) {
      ctx.globalAlpha = 0.45;
    }
    if (effects) {
      const name = resolveTrapSpriteName(tr.characterId);
      const rect = effects.meta.items[name];
      if (rect) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(effects.image, rect.x, rect.y, rect.w, rect.h, sx - 30, groundY - 39, 60, 60);
      }
    } else {
      ctx.fillStyle = tr.armRemaining > 0 ? '#94a3b8' : '#f97316';
      ctx.beginPath();
      ctx.ellipse(sx, groundY, 23, 9, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}

function drawProjectiles(ctx: CanvasRenderingContext2D, state: MatchState, effects: LoadedEffects | null): void {
  for (const p of state.projectiles) {
    const { sx, sy } = worldToScreen(p.x, p.y, p.z);
    ctx.save();
    ctx.translate(sx, sy);
    if (p.facing === -1) ctx.scale(-1, 1);
    if (effects) {
      const name = resolveProjectileSpriteName(p.characterId, p.slot);
      const rect = effects.meta.items[name];
      if (rect) {
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(effects.image, rect.x, rect.y, rect.w, rect.h, -28, -28, 56, 56);
      }
    } else {
      ctx.fillStyle = '#fbbf24';
      ctx.beginPath();
      ctx.arc(0, 0, 12, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}

export type FighterVisualTransform = {
  offsetX: number;
  offsetY: number;
  angleRad: number;
  scaleX: number;
  scaleY: number;
};

function computeAttackLean(f: FighterState): { dx: number; angleRad: number } {
  let startupEnd = -1;
  let activeEnd = -1;
  if (f.action === 'special' && f.specialSlot !== null) {
    const sp = getSpecial(f.characterId, f.specialSlot, f.specialRev ?? 1);
    if (sp.kind !== 'heal' && sp.kind !== 'shield') {
      startupEnd = sp.startup;
      activeEnd = sp.startup + sp.active;
    }
  } else {
    const spec = ACTIONS[f.action];
    if (spec.activeRange) {
      startupEnd = spec.activeRange[0];
      activeEnd = spec.activeRange[1];
    } else if (spec.activeUntilLand !== undefined) {
      startupEnd = spec.activeUntilLand;
      activeEnd = 999;
    }
  }
  if (startupEnd < 0) return { dx: 0, angleRad: 0 };

  if (f.actionTick < startupEnd) {
    // Subtle wind-up lean back before active frame
    return { dx: -f.facing * 2.2, angleRad: -f.facing * 3 * DEG_TO_RAD };
  }
  if (f.actionTick <= activeEnd) {
    // Subtle forward commitment on active frame
    return { dx: f.facing * 3, angleRad: f.facing * 3.5 * DEG_TO_RAD };
  }
  return { dx: 0, angleRad: 0 };
}

export function computeFighterVisualTransform(
  f: FighterState,
  recoil?: FighterRecoilState,
  bounce?: AttackerBounceState,
): FighterVisualTransform {
  let offsetX = 0;
  let offsetY = 0;
  let angleRad = 0;
  let scaleX = 1;
  let scaleY = 1;

  if (recoil && recoil.active) {
    let amount = 0;
    let jitterX = 0;
    if (recoil.ageTicks <= recoil.holdTicks) {
      // Snap rapidly to max angle & hold with horizontal micro-vibration during hitstop
      amount = recoil.ageTicks === 0 ? 0.85 : 1;
      jitterX = (recoil.ageTicks % 2 === 0 ? 1 : -1) * (recoil.blocked ? 1.2 : 2.0);
    } else {
      const u = Math.min(1, (recoil.ageTicks - recoil.holdTicks) / Math.max(1, recoil.recoverTicks));
      // Damped overshoot spring returning to rest
      amount = Math.exp(-u * 3.6) * Math.cos(u * Math.PI * 1.4);
    }

    const posAmt = Math.max(0, amount);
    if (recoil.blocked) {
      // Guard impact: visible backward brace & downward sink to open clear gap with attacker
      offsetX += recoil.dir * recoil.pushPx * amount + jitterX;
      offsetY += 4 * posAmt;
      scaleX *= 1 + recoil.squash * posAmt;
      scaleY *= 1 - recoil.squash * posAmt;
    } else if (recoil.zone === 'high') {
      angleRad += recoil.dir * recoil.maxAngleRad * 1.15 * amount;
      offsetX += recoil.dir * recoil.pushPx * amount + jitterX;
      scaleX *= 1 - recoil.squash * 0.55 * posAmt;
      scaleY *= 1 + recoil.squash * 0.4 * posAmt;
    } else if (recoil.zone === 'low') {
      // Low sweep: legs kicked out in force direction, torso tilts opposite
      angleRad += -recoil.dir * recoil.maxAngleRad * 0.65 * amount;
      offsetX += recoil.dir * recoil.pushPx * 1.1 * amount + jitterX;
      offsetY -= 2 * posAmt;
      scaleX *= 1 + recoil.squash * 0.35 * posAmt;
      scaleY *= 1 - recoil.squash * 0.35 * posAmt;
    } else {
      // Body hit: hunch inward + compress
      angleRad += recoil.dir * recoil.maxAngleRad * 0.78 * amount;
      offsetX += recoil.dir * recoil.pushPx * 0.92 * amount + jitterX;
      offsetY += 3 * posAmt;
      scaleX *= 1 - recoil.squash * 0.95 * posAmt;
      scaleY *= 1 - recoil.squash * 0.45 * posAmt;
    }

    // Clamp angle for knockdown / KO frames so sprite never clips into floor or flips upside down
    if (f.action === 'down' || f.action === 'ko') {
      angleRad = 0;
      offsetY = 0;
    } else if (f.action === 'fall') {
      const maxFallRad = 12 * DEG_TO_RAD;
      angleRad = Math.max(-maxFallRad, Math.min(maxFallRad, angleRad));
    }
  } else if (bounce && bounce.active) {
    if (bounce.ageTicks < bounce.holdTicks) {
      // Brief contact freeze before bouncing back
      offsetX += -bounce.backDir * 1.5;
    } else {
      const u = Math.min(1, (bounce.ageTicks - bounce.holdTicks) / Math.max(1, bounce.recoverTicks));
      const snap = Math.sin(Math.min(1, u * 4.8) * Math.PI * 0.5);
      const decay = Math.pow(1 - u, 1.15);
      const curve = Math.min(1, snap * decay * 1.45);
      offsetX += bounce.backDir * bounce.maxPushPx * curve;
      angleRad += bounce.backDir * bounce.maxAngleRad * curve;
    }
  } else {
    const lean = computeAttackLean(f);
    offsetX += lean.dx;
    angleRad += lean.angleRad;
  }

  // Clamp visual displacement to <= 10px so sim hitboxes remain truthful
  offsetX = Math.max(-10, Math.min(10, offsetX));

  return { offsetX, offsetY, angleRad, scaleX, scaleY };
}

/** Safe horizontal margin (px) so lying KO/fall sprite body never clips outside [0, CANVAS_W]. */
export const KO_BODY_HALF_W = 48;

/** Clamps a KO fighter's visual screen X (including launch displacement) strictly inside the stage. */
export function clampKoVisualX(baseSx: number, xPx: number): number {
  return Math.max(KO_BODY_HALF_W, Math.min(CANVAS_W - KO_BODY_HALF_W, baseSx + xPx));
}

function drawFighter(
  ctx: CanvasRenderingContext2D,
  f: FighterState,
  label: string,
  labelOffsetY: number,
  sheet: LoadedSpriteSheet | null,
  flashing: boolean,
  recoil?: FighterRecoilState,
  bounce?: AttackerBounceState,
  koVisual?: KoVisualState | null,
  degraded = false,
): void {
  const { sx: baseSx, sy: baseSy, groundY } = worldToScreen(f.x, f.y, f.z);
  const koAirborne = Boolean(koVisual && !koVisual.landed && f.action === 'ko');
  const sx = koVisual && f.action === 'ko' ? clampKoVisualX(baseSx, koVisual.xPx) : baseSx;
  const koOffsetY = koAirborne && koVisual ? -koVisual.yPx : 0;
  const sy = baseSy + koOffsetY;
  const renderFighter: FighterState = koAirborne && koVisual
    ? { ...f, action: 'fall', actionTick: Math.min(2, Math.floor(koVisual.ticks / 4)) }
    : f;

  const bodyH = CHAR_HEIGHT / UNIT_PER_PX;
  const spec = ACTIONS[renderFighter.action];
  const vt = computeFighterVisualTransform(renderFighter, recoil, bounce);

  // Ground shadow stays anchored at sim (sx, groundY) (follows KO visual launch horizontally)
  const airHeightPx = f.y / UNIT_PER_PX + (koAirborne && koVisual ? koVisual.yPx : 0);
  const shadowScale = Math.max(0.4, 1 - airHeightPx / 250);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
  ctx.beginPath();
  ctx.ellipse(sx, groundY, 28 * shadowScale, 9 * shadowScale, 0, 0, Math.PI * 2);
  ctx.fill();

  // Wet-ground character reflection (single extra drawImage per fighter; disabled in degraded mode)
  if (sheet && !degraded) {
    const { rect, anchor } = resolveFighterFrame(renderFighter, sheet.meta);
    const scale = getSheetRenderScale(sheet.meta);
    const dx = -anchor[0] * scale;
    const dy = -anchor[1] * scale;
    const dw = rect.w * scale;
    const dh = rect.h * scale;
    const reflY = groundY + airHeightPx;
    const reflAlpha = 0.19 * Math.max(0.2, 1 - airHeightPx / 240);

    ctx.save();
    ctx.beginPath();
    ctx.rect(sx + vt.offsetX - dw, groundY - 2, dw * 2, dh * 0.78);
    ctx.clip();
    ctx.globalAlpha = spec.invincible && f.action !== 'ko' ? reflAlpha * 0.65 : reflAlpha;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'low';
    ctx.translate(sx + vt.offsetX, reflY + vt.offsetY);
    if (vt.angleRad !== 0) ctx.rotate(-vt.angleRad * 0.5);
    ctx.scale(vt.scaleX * (f.facing === -1 ? -1 : 1), -0.76 * vt.scaleY);
    ctx.drawImage(sheet.canvas, rect.x, rect.y, rect.w, rect.h, dx, dy, dw, dh);
    ctx.restore();
  }

  ctx.save();
  if (spec.invincible && f.action !== 'ko') {
    ctx.globalAlpha = 0.65;
  }

  // Shield aura
  if (f.shieldTicks > 0) {
    ctx.strokeStyle = 'rgba(96, 165, 250, 0.85)';
    ctx.fillStyle = 'rgba(96, 165, 250, 0.18)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(sx + vt.offsetX, sy - 42 + vt.offsetY, 34, 46, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  if (sheet) {
    const { rect, anchor } = resolveFighterFrame(renderFighter, sheet.meta);
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    // Pivot around feet (sx, sy) with visual offset, world-space rotation, and squash/stretch
    ctx.translate(sx + vt.offsetX, sy + vt.offsetY);
    if (vt.angleRad !== 0) ctx.rotate(vt.angleRad);
    if (vt.scaleX !== 1 || vt.scaleY !== 1) ctx.scale(vt.scaleX, vt.scaleY);
    if (f.facing === -1) ctx.scale(-1, 1);
    const scale = getSheetRenderScale(sheet.meta);
    const dx = -anchor[0] * scale;
    const dy = -anchor[1] * scale;
    const dw = rect.w * scale;
    const dh = rect.h * scale;

    if (flashing) {
      const scratch = getFlashScratch(rect.w, rect.h);
      if (scratch) {
        const sctx = scratch.ctx;
        sctx.clearRect(0, 0, rect.w, rect.h);
        sctx.globalCompositeOperation = 'source-over';
        sctx.drawImage(sheet.canvas, rect.x, rect.y, rect.w, rect.h, 0, 0, rect.w, rect.h);
        sctx.globalCompositeOperation = 'source-atop';
        sctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
        sctx.fillRect(0, 0, rect.w, rect.h);
        sctx.globalCompositeOperation = 'source-over';
        ctx.drawImage(scratch.canvas, 0, 0, rect.w, rect.h, dx, dy, dw, dh);
      } else {
        ctx.drawImage(sheet.canvas, rect.x, rect.y, rect.w, rect.h, dx, dy, dw, dh);
      }
    } else {
      ctx.drawImage(sheet.canvas, rect.x, rect.y, rect.w, rect.h, dx, dy, dw, dh);
    }
    ctx.restore();
  } else {
    const palette = PALETTES[f.paletteId];
    ctx.save();
    ctx.translate(sx + vt.offsetX, sy + vt.offsetY);
    if (vt.angleRad !== 0) ctx.rotate(vt.angleRad);
    if (vt.scaleX !== 1 || vt.scaleY !== 1) ctx.scale(vt.scaleX, vt.scaleY);
    ctx.fillStyle = flashing ? '#ffffff' : palette.primary;
    ctx.fillRect(-18, -bodyH, 36, bodyH);
    ctx.restore();
  }
  ctx.restore();

  // Compact P1 / CPU / P2 tag only (no debug action names)
  const labelX = Math.max(28, Math.min(CANVAS_W - 28, sx + vt.offsetX));
  const labelY = sy - bodyH * 1.16 - 10 + labelOffsetY;
  ctx.font = '800 11px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.9)';
  ctx.strokeText(label, labelX, labelY);
  ctx.fillStyle = label === 'P1' || label === '1P' ? '#86efac' : '#93c5fd';
  ctx.fillText(label, labelX, labelY);
}

function drawStarburst(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  points: number,
  rOuter: number,
  rInner: number,
  angleOffset: number,
): void {
  ctx.beginPath();
  for (let i = 0; i < points * 2; i += 1) {
    const r = i % 2 === 0 ? rOuter : rInner;
    const a = angleOffset + (Math.PI * i) / points;
    const px = sx + Math.cos(a) * r;
    const py = sy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fill();
}

function drawDustPuffs(ctx: CanvasRenderingContext2D, fx: HitFxState): void {
  // Uniform dark-crimson rgb(74,8,10) soft-edged ground blood stains, composited with <= 0.75 cap
  if (fx.bloodStains.length > 0) {
    const stainSprite = getBloodStainSprite();
    if (stainSprite) {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;

      for (const st of fx.bloodStains) {
        const { sx, groundY } = worldToScreen(st.x, 0, st.z);
        const halfW = Math.max(6, st.rx * 1.6);
        const halfH = Math.max(3.5, st.ry * 1.8);
        if (sx - halfW < minX) minX = sx - halfW;
        if (sx + halfW > maxX) maxX = sx + halfW;
        if (groundY - halfH < minY) minY = groundY - halfH;
        if (groundY + halfH > maxY) maxY = groundY + halfH;
      }

      const ox = Math.floor(minX) - 2;
      const oy = Math.floor(minY) - 2;
      const bw = Math.min(1200, Math.max(1, Math.ceil(maxX - ox) + 2));
      const bh = Math.min(400, Math.max(1, Math.ceil(maxY - oy) + 2));
      const scratch = getBloodLayerScratch(bw, bh);

      if (scratch) {
        const bctx = scratch.ctx;
        bctx.clearRect(0, 0, bw, bh);
        bctx.imageSmoothingEnabled = true;
        bctx.imageSmoothingQuality = 'high';

        for (const st of fx.bloodStains) {
          const { sx, groundY } = worldToScreen(st.x, 0, st.z);
          const drawW = Math.max(10, st.rx * 2.9);
          const drawH = Math.max(5, st.ry * 2.9);
          const rot = (((st.seed & 15) - 7.5) / 15) * 0.42;
          const flipX = (st.seed & 16) !== 0 ? -1 : 1;
          const flipY = (st.seed & 32) !== 0 ? -1 : 1;
          const stainAlpha = Math.min(1, (st.life / st.maxLife) * 1.25);

          bctx.save();
          bctx.globalAlpha = stainAlpha;
          bctx.translate(sx - ox, groundY - oy);
          bctx.rotate(rot);
          bctx.scale(flipX, flipY);
          bctx.drawImage(stainSprite, -drawW / 2, -drawH / 2, drawW, drawH);
          bctx.restore();
        }

        ctx.save();
        ctx.globalAlpha = 0.75;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(scratch.canvas, 0, 0, bw, bh, ox, oy, bw, bh);
        ctx.restore();
      }
    }
  }

  for (const d of fx.dustPuffs) {
    const { sx, sy } = worldToScreen(d.x, d.y, d.z);
    const t = d.life / d.maxLife;
    ctx.save();
    ctx.globalAlpha = t * 0.42;
    ctx.fillStyle = '#cbd5e1';
    ctx.beginPath();
    ctx.arc(sx, sy, d.radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function drawHitFx(ctx: CanvasRenderingContext2D, fx: HitFxState): void {
  // 1. Light & Heavy Hit Starbursts + Radial Lines + Shockwave Ring
  for (const b of fx.bursts) {
    const { sx, sy } = worldToScreen(b.x, b.y, b.z);
    const progress = 1 - b.life / b.maxLife;
    const alpha = Math.max(0, b.life / b.maxLife);
    ctx.save();
    ctx.globalAlpha = alpha;

    if (b.heavy) {
      // Expanding shockwave ring
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = Math.max(1.5, 4 * alpha);
      ctx.beginPath();
      ctx.arc(sx, sy, 14 + progress * 34, 0, Math.PI * 2);
      ctx.stroke();

      // Radial speed lines
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2;
      for (let r = 0; r < 8; r += 1) {
        const a = b.angleOffset + (Math.PI * 2 * r) / 8;
        const r0 = 10 + progress * 16;
        const r1 = 22 + progress * 28;
        ctx.beginPath();
        ctx.moveTo(sx + Math.cos(a) * r0, sy + Math.sin(a) * r0);
        ctx.lineTo(sx + Math.cos(a) * r1, sy + Math.sin(a) * r1);
        ctx.stroke();
      }

      // 8-point heavy starburst
      ctx.fillStyle = '#fb923c';
      drawStarburst(ctx, sx, sy, 8, 28 * (0.7 + progress * 0.5), 11, b.angleOffset);
      ctx.fillStyle = '#fef08a';
      drawStarburst(ctx, sx, sy, 8, 17 * (0.8 + progress * 0.3), 6, b.angleOffset);
    } else {
      // Light 4-point crisp starburst + short rays
      ctx.strokeStyle = '#fef08a';
      ctx.lineWidth = 1.5;
      for (let r = 0; r < 4; r += 1) {
        const a = b.angleOffset + (Math.PI * 2 * r) / 4 + Math.PI / 4;
        ctx.beginPath();
        ctx.moveTo(sx + Math.cos(a) * 8, sy + Math.sin(a) * 8);
        ctx.lineTo(sx + Math.cos(a) * (18 + progress * 10), sy + Math.sin(a) * (18 + progress * 10));
        ctx.stroke();
      }
      ctx.fillStyle = '#ffffff';
      drawStarburst(ctx, sx, sy, 4, 16 * (0.8 + progress * 0.35), 5, b.angleOffset);
    }
    ctx.restore();
  }

  // 2. Blue Guard Shield Flash
  for (const g of fx.guardFlashes) {
    const { sx, sy } = worldToScreen(g.x, g.y, g.z);
    const progress = 1 - g.life / g.maxLife;
    const alpha = Math.max(0, g.life / g.maxLife);
    ctx.save();
    ctx.globalAlpha = alpha * 0.9;
    ctx.strokeStyle = '#38bdf8';
    ctx.fillStyle = 'rgba(56, 189, 248, 0.28)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(sx, sy, 10 + progress * 10, 26 + progress * 14, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = '#e0f2fe';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.ellipse(sx, sy, 6 + progress * 7, 18 + progress * 10, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // 3. Soft-Glow Directional Spark Particles
  for (const sp of fx.sparks) {
    const { sx, sy } = worldToScreen(sp.x, sp.y, sp.z);
    const lifeRatio = Math.max(0, sp.life / sp.maxLife);
    const angle = Math.atan2(-sp.vy, sp.vx);
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(angle);
    // Soft outer glow halo
    ctx.globalAlpha = lifeRatio * 0.28;
    ctx.fillStyle = sp.color;
    ctx.beginPath();
    ctx.ellipse(0, 0, 8.5, 5.2, 0, 0, Math.PI * 2);
    ctx.fill();
    // Bright feathered core
    ctx.globalAlpha = lifeRatio * 0.92;
    ctx.fillStyle = sp.color;
    ctx.beginPath();
    ctx.ellipse(0, 0, 4.4, 2.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = lifeRatio * 0.85;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(0.8, 0, 1.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // 4. Bouncing Damage Numbers
  for (const dn of fx.damageNumbers) {
    const { sx, sy } = worldToScreen(dn.x, dn.y, dn.z);
    const age = dn.maxLife - dn.life;
    const popScale = age < 5 ? 1.3 - age * 0.06 : 1;
    ctx.save();
    ctx.translate(sx, sy);
    ctx.scale(popScale, popScale);
    ctx.globalAlpha = Math.min(1, (dn.life / dn.maxLife) * 1.4);
    ctx.font = dn.heavy
      ? '900 25px system-ui, sans-serif'
      : dn.blocked
        ? '700 15px system-ui, sans-serif'
        : '800 19px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#0f172a';
    ctx.strokeText(`-${dn.value}`, 0, 0);
    ctx.fillStyle = dn.blocked ? '#7dd3fc' : dn.heavy ? '#fb923c' : '#fde047';
    ctx.fillText(`-${dn.value}`, 0, 0);
    ctx.restore();
  }

  // 5. Foreground Realistic Droplet & Streak Blood Spray (drawn in front of fighters, sparks & numbers)
  for (const bd of fx.bloodDrops) {
    const { sx, sy } = worldToScreen(bd.x, bd.y, bd.z);
    const lifeRatio = Math.max(0, bd.life / Math.max(1, bd.maxLife));
    if (bd.kind === 'mist') {
      ctx.save();
      ctx.globalAlpha = lifeRatio * 0.52;
      ctx.fillStyle = bd.color;
      const r = Math.max(1.2, bd.size * 0.55);
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      continue;
    }

    const speed = Math.hypot(bd.vx, bd.vy);
    const stretch = Math.min(2.4, 1.15 + speed / 520);
    const angle = Math.atan2(-bd.vy, bd.vx);
    const headR = Math.max(1.2, bd.size * 0.42);
    const tailLen = headR * (1.8 + stretch * 1.4);

    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(angle);
    ctx.globalAlpha = Math.min(0.92, lifeRatio * 1.25);

    // Smooth teardrop silhouette: rounded leading head tapering cleanly into velocity trail
    ctx.fillStyle = bd.color;
    ctx.beginPath();
    ctx.arc(headR * 0.35, 0, headR, -Math.PI * 0.55, Math.PI * 0.55);
    ctx.quadraticCurveTo(-tailLen * 0.4, headR * 0.45, -tailLen, 0);
    ctx.quadraticCurveTo(-tailLen * 0.4, -headR * 0.45, headR * 0.35, -headR * 0.98);
    ctx.closePath();
    ctx.fill();

    // Subtle deeper core on larger droplets
    if (bd.size >= 4) {
      ctx.fillStyle = 'rgba(69, 10, 10, 0.42)';
      ctx.beginPath();
      ctx.ellipse(headR * 0.25, 0, headR * 0.65, headR * 0.5, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}

export type HudOptions = {
  /** Rendered CSS width of the 800x450 canvas in pixels (defaults to 800). */
  canvasCssWidth?: number;
  /** True when on-screen touch controls (with special buttons) are visible. */
  touchControlsVisible?: boolean;
  /** Hide winner banner during KO finish slowmo until sequence completes (defaults to true). */
  showWinnerBanner?: boolean;
  /** True when FrameRateMonitor has degraded quality (disables wet-ground reflections). */
  degraded?: boolean;
  /** Skip canvas HUD when unified HTML/CSS HUD overlay is active. */
  skipCanvasHud?: boolean;
  /** Overhead label for right-side fighter ('CPU' in CPU mode, 'P2' in PvP; defaults to 'P2'). */
  p2Label?: 'CPU' | 'P2';
};

export type HudLayout = {
  compact: boolean;
  showSpecialList: boolean;
  nameFontPx: number;
  hpFontPx: number;
  timerFontPx: number;
  bannerTitlePx: number;
  bannerSubPx: number;
};

export function computeHudLayout(options?: HudOptions): HudLayout {
  const cssW = options?.canvasCssWidth ?? CANVAS_W;
  const touchVisible = options?.touchControlsVisible ?? false;
  const compact = cssW > 0 && cssW < 600;
  // Hide redundant canvas move list only on narrow screens where touch controls are visible
  const showSpecialList = !(compact && touchVisible);

  if (!compact) {
    return {
      compact: false,
      showSpecialList,
      nameFontPx: 13,
      hpFontPx: 13,
      timerFontPx: 24,
      bannerTitlePx: 34,
      bannerSubPx: 16,
    };
  }

  const scale = Math.max(0.35, cssW / CANVAS_W);
  return {
    compact: true,
    showSpecialList,
    // Keep actual displayed CSS font >= ~10.5-11px at 390px width without overflowing 326px side plates
    nameFontPx: Math.min(26, Math.max(20, Math.ceil(11 / scale))),
    hpFontPx: Math.min(24, Math.max(19, Math.ceil(10.5 / scale))),
    timerFontPx: Math.min(34, Math.max(28, Math.ceil(14 / scale))),
    bannerTitlePx: Math.min(48, Math.max(38, Math.ceil(17 / scale))),
    bannerSubPx: Math.min(30, Math.max(24, Math.ceil(11.5 / scale))),
  };
}

function drawSpecialCooldowns(
  ctx: CanvasRenderingContext2D,
  f: FighterState,
  xStart: number,
  alignRight: boolean,
  yStart = 78,
  singleSpecial?: boolean,
): void {
  const usable = getUsableSpecials(f, singleSpecial);
  const cmds = ['防+前+攻', '防+上+攻', '防+下+攻'] as const;
  ctx.font = '11px system-ui, sans-serif';
  ctx.textAlign = alignRight ? 'right' : 'left';
  for (let i = 0; i < usable.length; i += 1) {
    const item = usable[i]!;
    const cdText = item.cooldown > 0 ? `${(item.cooldown / TICKS_PER_SECOND).toFixed(1)}s` : '可用';
    ctx.fillStyle = item.cooldown > 0 ? '#94a3b8' : '#fde047';
    const label = singleSpecial
      ? `絕招 ${item.spec.name} [${cdText}]`
      : `${cmds[i]} ${item.spec.name} [${cdText}]`;
    ctx.fillText(label, xStart, yStart + i * 14);
  }
}

function drawHpBar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  ratio: number,
  healthyColor: string,
  alignRight: boolean,
): void {
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(x, y, w, h);
  const fillW = Math.round(w * ratio);
  ctx.fillStyle = ratio > 0.25 ? healthyColor : '#ef4444';
  ctx.fillRect(alignRight ? x + (w - fillW) : x, y, fillW, h);
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 2;
  ctx.strokeRect(x, y, w, h);
}

function drawTimerBox(
  ctx: CanvasRenderingContext2D,
  seconds: number,
  boxW: number,
  boxH: number,
  boxY: number,
  textY: number,
  fontPx: number,
): void {
  const boxX = CANVAS_W / 2 - boxW / 2;
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(boxX, boxY, boxW, boxH);
  ctx.strokeStyle = '#64748b';
  ctx.lineWidth = 2;
  ctx.strokeRect(boxX, boxY, boxW, boxH);
  ctx.font = `bold ${fontPx}px monospace`;
  ctx.fillStyle = seconds <= 10 ? '#f87171' : '#f8fafc';
  ctx.textAlign = 'center';
  ctx.fillText(String(seconds).padStart(2, '0'), CANVAS_W / 2, textY);
}

function drawHud(ctx: CanvasRenderingContext2D, state: MatchState, hudOptions?: HudOptions): void {
  const [fA, fB] = state.fighters;
  const charA = CHARACTERS[fA.characterId];
  const charB = CHARACTERS[fB.characterId];
  const layout = computeHudLayout(hudOptions);

  const barW = layout.compact ? 326 : 300;
  const barH = layout.compact ? 22 : 20;
  const barY = layout.compact ? 14 : 20;
  const barLeftX = layout.compact ? 16 : 24;
  const barRightX = CANVAS_W - barLeftX - barW;

  drawHpBar(ctx, barLeftX, barY, barW, barH, fA.maxHp > 0 ? fA.hp / fA.maxHp : 0, '#22c55e', false);
  drawHpBar(ctx, barRightX, barY, barW, barH, fB.maxHp > 0 ? fB.hp / fB.maxHp : 0, '#3b82f6', true);

  // Semi-transparent dark backplates behind 1P & 2P labels
  const plateW = layout.compact ? barW : 246;
  const plateH = layout.compact ? (layout.showSpecialList ? 104 : 60) : 70;
  const plateY = barY + barH + (layout.compact ? 5 : 4);
  const plateLeftX = layout.compact ? barLeftX : 18;
  const plateRightX = CANVAS_W - plateLeftX - plateW;

  ctx.fillStyle = layout.compact ? 'rgba(11, 16, 28, 0.78)' : 'rgba(11, 16, 28, 0.72)';
  ctx.fillRect(plateLeftX, plateY, plateW, plateH);
  ctx.fillRect(plateRightX, plateY, plateW, plateH);
  ctx.strokeStyle = layout.compact ? 'rgba(148, 163, 184, 0.28)' : 'rgba(148, 163, 184, 0.22)';
  ctx.lineWidth = 1;
  ctx.strokeRect(plateLeftX + 0.5, plateY + 0.5, plateW - 1, plateH - 1);
  ctx.strokeRect(plateRightX + 0.5, plateY + 0.5, plateW - 1, plateH - 1);

  if (layout.compact) {
    const maxTextW = barW - 16;
    const line1Y = plateY + 26;
    const line2Y = plateY + 52;

    ctx.font = `bold ${layout.nameFontPx}px system-ui, sans-serif`;
    ctx.fillStyle = '#f8fafc';
    ctx.textAlign = 'left';
    ctx.fillText(`1P ${charA.name}`, plateLeftX + 8, line1Y, maxTextW);
    ctx.textAlign = 'right';
    ctx.fillText(`2P ${charB.name}`, plateRightX + plateW - 8, line1Y, maxTextW);

    ctx.font = `bold ${layout.hpFontPx}px system-ui, sans-serif`;
    ctx.fillStyle = '#cbd5e1';
    ctx.textAlign = 'left';
    ctx.fillText(`Lv.${fA.level} (${fA.hp}/${fA.maxHp})`, plateLeftX + 8, line2Y, maxTextW);
    ctx.textAlign = 'right';
    ctx.fillText(`Lv.${fB.level} (${fB.hp}/${fB.maxHp})`, plateRightX + plateW - 8, line2Y, maxTextW);

    if (layout.showSpecialList) {
      drawSpecialCooldowns(ctx, fA, plateLeftX + 8, false, plateY + 70, state.singleSpecial);
      drawSpecialCooldowns(ctx, fB, plateRightX + plateW - 8, true, plateY + 70, state.singleSpecial);
    }
  } else {
    ctx.font = `bold ${layout.nameFontPx}px system-ui, sans-serif`;
    ctx.fillStyle = '#f8fafc';
    ctx.textAlign = 'left';
    ctx.fillText(`1P ${charA.name} Lv.${fA.level} (${fA.hp}/${fA.maxHp})`, 24, barY + 38);
    drawSpecialCooldowns(ctx, fA, 24, false, 78, state.singleSpecial);

    ctx.font = `bold ${layout.nameFontPx}px system-ui, sans-serif`;
    ctx.fillStyle = '#f8fafc';
    ctx.textAlign = 'right';
    ctx.fillText(`2P ${charB.name} Lv.${fB.level} (${fB.hp}/${fB.maxHp})`, CANVAS_W - 24, barY + 38);
    drawSpecialCooldowns(ctx, fB, CANVAS_W - 24, true, 78, state.singleSpecial);
  }

  const remainingTicks = Math.max(0, MAX_TICKS - state.tick);
  const seconds = Math.ceil(remainingTicks / TICKS_PER_SECOND);
  drawTimerBox(
    ctx,
    seconds,
    layout.compact ? 84 : 68,
    layout.compact ? 48 : 40,
    layout.compact ? 10 : 14,
    layout.compact ? 44 : 42,
    layout.timerFontPx,
  );

  if (state.winner !== null && (hudOptions?.showWinnerBanner ?? true)) {
    const bannerY = layout.compact ? 132 : 140;
    const bannerH = layout.compact ? 156 : 130;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
    ctx.fillRect(0, bannerY, CANVAS_W, bannerH);

    let title = '平手 DRAW';
    if (state.winner === 0) title = `1P ${charA.name} 獲勝！`;
    if (state.winner === 1) title = `2P ${charB.name} 獲勝！`;

    const reasonText = state.endReason === 'timeout' ? '時間到（HP 比例判定）' : 'KO';

    ctx.font = `bold ${layout.bannerTitlePx}px system-ui, sans-serif`;
    ctx.fillStyle = '#fbbf24';
    ctx.textAlign = 'center';
    ctx.fillText(title, CANVAS_W / 2, layout.compact ? 202 : 198, CANVAS_W - 36);

    ctx.font = `bold ${layout.bannerSubPx}px system-ui, sans-serif`;
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText(`${reasonText} — 點「再戰一場」繼續挑戰`, CANVAS_W / 2, layout.compact ? 256 : 236, CANVAS_W - 36);
  }
}

export type CameraTarget = {
  camX: number;
  camY: number;
  zoom: number;
  isPortrait: boolean;
};

/**
 * Pure camera framing helper for both landscape (16:9 / mobile landscape) and portrait viewports.
 * In portrait (logicalH > 500), zooms 1.0..2.0 based on fighter spacing and frames fighter feet
 * at ~56% of screen height (within 52–60%), keeping both fighters inside the viewport.
 */
export function computeCameraTarget(
  state: MatchState,
  fx: HitFxState,
  logicalH = CANVAS_H,
): CameraTarget {
  const fA = state.fighters[0];
  const fB = state.fighters[1];
  const posA = worldToScreen(fA.x, fA.y, fA.z);
  const posB = worldToScreen(fB.x, fB.y, fB.z);
  const isPortrait = logicalH > 500;
  const koActive = !fx.reducedMotion && fx.koZoomWeight > 0.001 && fx.koLoser !== null;

  if (isPortrait) {
    // Portrait: zoom 1.0..2.0 so fighters stay comfortably inside [0, 800] with margin
    const spanX = Math.abs(posA.sx - posB.sx) + 220;
    const baseTargetZoom = Math.min(2.0, Math.max(1.0, CANVAS_W / spanX));
    const koTargetZoom = Math.min(2.0, Math.max(1.6, baseTargetZoom + 0.35));
    const zoom = koActive
      ? baseTargetZoom + (koTargetZoom - baseTargetZoom) * fx.koZoomWeight
      : baseTargetZoom;

    const halfW = CANVAS_W / (2 * zoom);
    const halfH = logicalH / (2 * zoom);

    let rawCamX = (posA.sx + posB.sx) / 2;
    const avgGroundY = (posA.groundY + posB.groundY) / 2;
    // Place fighter feet at 56% of screen height:
    // logicalH/2 + (avgGroundY - camY) * zoom = 0.56 * logicalH  =>  camY = avgGroundY - 0.06 * logicalH / zoom
    let rawCamY = avgGroundY - (0.06 * logicalH) / zoom;

    if (koActive && fx.koLoser !== null) {
      const loserPos = fx.koLoser === 0 ? posA : posB;
      const koOffX = fx.koVisual && fx.koVisual.loser === fx.koLoser ? fx.koVisual.xPx : 0;
      const koOffY = fx.koVisual && fx.koVisual.loser === fx.koLoser && !fx.koVisual.landed ? -fx.koVisual.yPx : 0;
      const focusX = clampKoVisualX(loserPos.sx, koOffX);
      const focusY = loserPos.sy + koOffY - 44;
      rawCamX = rawCamX + (focusX - rawCamX) * fx.koZoomWeight;
      rawCamY = rawCamY + (focusY - rawCamY) * fx.koZoomWeight;
    }

    const camX = Math.max(halfW, Math.min(CANVAS_W - halfW, rawCamX));
    const minCamY = -760 + halfH;
    const maxCamY = 1150 - halfH;
    const camY = minCamY <= maxCamY ? Math.max(minCamY, Math.min(maxCamY, rawCamY)) : 195;

    return { camX, camY, zoom, isPortrait: true };
  }

  // Landscape / desktop framing
  const spanX = Math.abs(posA.sx - posB.sx) + 300;
  const zoomX = Math.min(1.3, Math.max(1.0, CANVAS_W / spanX));

  const minHeadY = Math.min(posA.sy, posB.sy) - 108;
  const maxFootY = Math.max(posA.groundY, posB.groundY) + 18;
  const spanY = Math.max(250, maxFootY - Math.min(minHeadY, 155)) + 95;
  const zoomY = Math.min(1.3, Math.max(1.0, logicalH / spanY));

  const baseTargetZoom = Math.min(zoomX, zoomY);
  const zoom = koActive
    ? baseTargetZoom + (1.6 - baseTargetZoom) * fx.koZoomWeight
    : baseTargetZoom;

  const halfW = CANVAS_W / (2 * zoom);
  const halfH = logicalH / (2 * zoom);

  let rawCamX = (posA.sx + posB.sx) / 2;
  let rawCamY = (posA.groundY + posB.groundY) / 2 - 62 - (Math.max(fA.y, fB.y) / UNIT_PER_PX) * 0.35;

  if (koActive && fx.koLoser !== null) {
    const loserPos = fx.koLoser === 0 ? posA : posB;
    const koOffX = fx.koVisual && fx.koVisual.loser === fx.koLoser ? fx.koVisual.xPx : 0;
    const koOffY = fx.koVisual && fx.koVisual.loser === fx.koLoser && !fx.koVisual.landed ? -fx.koVisual.yPx : 0;
    const focusX = clampKoVisualX(loserPos.sx, koOffX);
    const focusY = loserPos.sy + koOffY - 44;
    rawCamX = rawCamX + (focusX - rawCamX) * fx.koZoomWeight;
    rawCamY = rawCamY + (focusY - rawCamY) * fx.koZoomWeight;
  }

  const camX = Math.max(halfW, Math.min(CANVAS_W - halfW, rawCamX));
  const minCamY = Math.min(CANVAS_H / 2, halfH);
  const maxCamY = Math.max(CANVAS_H / 2, CANVAS_H - halfH);
  const camY = Math.max(minCamY, Math.min(maxCamY, rawCamY));

  return { camX, camY, zoom, isPortrait: false };
}

function updateCamera(fx: HitFxState, state: MatchState, logicalH = CANVAS_H): void {
  const target = computeCameraTarget(state, fx, logicalH);
  const koActive = !fx.reducedMotion && fx.koZoomWeight > 0.001 && fx.koLoser !== null;

  const zoomLerp = koActive ? 0.52 : 0.12;
  fx.camZoom += (target.zoom - fx.camZoom) * zoomLerp;
  const maxZoom = target.isPortrait ? 2.0 : 1.65;
  const zoom = Math.max(1.0, Math.min(maxZoom, fx.camZoom));

  const halfW = CANVAS_W / (2 * zoom);
  const halfH = logicalH / (2 * zoom);

  const posLerp = koActive ? 0.52 : 0.14;
  fx.camX += (target.camX - fx.camX) * posLerp;
  fx.camY += (target.camY - fx.camY) * posLerp;

  // Re-clamp after lerp so zoomed stage NEVER exposes blank edges
  fx.camX = Math.max(halfW, Math.min(CANVAS_W - halfW, fx.camX));
  if (target.isPortrait) {
    const minCamY = -760 + halfH;
    const maxCamY = 1150 - halfH;
    fx.camY = minCamY <= maxCamY ? Math.max(minCamY, Math.min(maxCamY, fx.camY)) : 195;
  } else {
    const minCamY = Math.min(CANVAS_H / 2, halfH);
    const maxCamY = Math.max(CANVAS_H / 2, CANVAS_H - halfH);
    fx.camY = Math.max(minCamY, Math.min(maxCamY, fx.camY));
  }
}

export function renderMatch(
  ctx: CanvasRenderingContext2D,
  state: MatchState,
  assets: RenderAssets,
  fx?: HitFxState,
  hudOptions?: HudOptions,
): void {
  // Apply base HiDPI scale transform so all drawing uses 800 x logicalH logical coordinates
  const resScale =
    ctx.canvas && ctx.canvas.width > 0 ? ctx.canvas.width / CANVAS_W : 1;
  const logicalH =
    ctx.canvas && ctx.canvas.height > 0 && resScale > 0
      ? ctx.canvas.height / resScale
      : CANVAS_H;

  if (fx) {
    updateCamera(fx, state, logicalH);
  }

  ctx.setTransform(resScale, 0, 0, resScale, 0, 0);

  ctx.save();
  let ox = 0;
  let oy = 0;
  if (fx && !fx.reducedMotion && fx.shakeTicks > 0) {
    const elapsed = Math.max(0, fx.shakeMaxTicks - fx.shakeTicks);
    const progress = elapsed / Math.max(1, fx.shakeMaxTicks);
    const decay = Math.exp(-progress * 3.8);
    // Directional exponential-decay shake along force vector
    ox = fx.shakeDirX * fx.shakeMag * decay * Math.cos(progress * Math.PI * 5);
    oy = fx.shakeMag * 0.35 * decay * Math.sin(progress * Math.PI * 6.5);
  }

  const isPortrait = logicalH > 500;
  let effectiveCamX = CANVAS_W / 2;
  let effectiveCamY = logicalH / 2;

  if (fx) {
    const zoomKick = fx.reducedMotion ? 0 : fx.camZoomKick;
    const minShakeZoom =
      ox !== 0 || oy !== 0
        ? 1 + Math.max((Math.abs(ox) * 2 + 2) / CANVAS_W, (Math.abs(oy) * 2 + 2) / logicalH)
        : 1;
    const maxEffZoom = isPortrait ? 2.08 : 1.68;
    const effZoom = Math.max(minShakeZoom, Math.min(maxEffZoom, fx.camZoom + zoomKick));
    fx.effectiveZoom = effZoom;

    const halfW = CANVAS_W / (2 * effZoom);
    const halfH = logicalH / (2 * effZoom);
    const padX = Math.abs(ox) / effZoom;
    const padY = Math.abs(oy) / effZoom;
    const minX = Math.min(CANVAS_W / 2, halfW + padX);
    const maxX = Math.max(CANVAS_W / 2, CANVAS_W - halfW - padX);
    effectiveCamX = Math.max(minX, Math.min(maxX, fx.camX));

    if (isPortrait) {
      const minY = -760 + halfH + padY;
      const maxY = 1150 - halfH - padY;
      effectiveCamY = minY <= maxY ? Math.max(minY, Math.min(maxY, fx.camY)) : 195;
    } else {
      const minY = Math.min(CANVAS_H / 2, halfH + padY);
      const maxY = Math.max(CANVAS_H / 2, CANVAS_H - halfH - padY);
      effectiveCamY = Math.max(minY, Math.min(maxY, fx.camY));
    }

    if (effZoom > 1.001 || ox !== 0 || oy !== 0 || isPortrait || Math.abs(logicalH - CANVAS_H) > 1) {
      ctx.translate(CANVAS_W / 2 + ox, logicalH / 2 + oy);
      ctx.scale(effZoom, effZoom);
      ctx.translate(-effectiveCamX, -effectiveCamY);
    }
  }

  const stageCtx: StageRenderContext = {
    camX: effectiveCamX,
    camY: effectiveCamY,
    camZoom: fx ? fx.effectiveZoom : 1,
    resScale,
    animTimeMs: fx ? fx.animTimeMs : (state.tick / TICKS_PER_SECOND) * 1000,
    reducedMotion: Boolean(fx?.reducedMotion),
    crowdJumpMs: fx ? fx.crowdJumpMs : 0,
    crowdCheerMs: fx ? fx.crowdCheerMs : 0,
    logicalH,
  };

  drawNightMarketBackground(ctx, stageCtx);
  if (fx) {
    drawDustPuffs(ctx, fx);
  }
  drawTraps(ctx, state, assets.effects);

  const posA = worldToScreen(state.fighters[0].x, state.fighters[0].y, state.fighters[0].z);
  const posB = worldToScreen(state.fighters[1].x, state.fighters[1].y, state.fighters[1].z);
  const labelsOverlap =
    Math.abs(posA.sx - posB.sx) < 110 && Math.abs(posA.sy - posB.sy) < 18;

  const p2OverheadLabel = hudOptions?.p2Label ?? 'P2';
  const drawOrder: Array<{
    side: Side;
    fighter: FighterState;
    label: string;
    labelOffsetY: number;
    sheet: LoadedSpriteSheet | null;
    flashing: boolean;
  }> = [
    {
      side: 0,
      fighter: state.fighters[0],
      label: 'P1',
      labelOffsetY: 0,
      sheet: assets.sheets[0],
      flashing: Boolean(fx && fx.flashTicks[0] > 0),
    },
    {
      side: 1,
      fighter: state.fighters[1],
      label: p2OverheadLabel,
      labelOffsetY: labelsOverlap ? -18 : 0,
      sheet: assets.sheets[1],
      flashing: Boolean(fx && fx.flashTicks[1] > 0),
    },
  ];
  drawOrder.sort((a, b) => a.fighter.z - b.fighter.z);

  const degraded = Boolean(hudOptions?.degraded);
  for (const item of drawOrder) {
    drawFighter(
      ctx,
      item.fighter,
      item.label,
      item.labelOffsetY,
      item.sheet,
      item.flashing,
      fx?.recoils[item.side],
      fx?.bounces[item.side],
      fx?.koVisual && fx.koVisual.loser === item.side ? fx.koVisual : null,
      degraded,
    );
  }

  drawProjectiles(ctx, state, assets.effects);
  if (fx) {
    drawHitFx(ctx, fx);
  }
  drawNightMarketForeground(ctx, stageCtx);
  ctx.restore();

  // Soft, brief full-screen flash on heavy hit / KO (respects screenShake & reducedMotion)
  if (fx && !fx.reducedMotion && fx.screenFlashTicks > 0) {
    const alpha = (fx.screenFlashTicks / Math.max(1, fx.screenFlashMax)) * 0.22;
    ctx.fillStyle = `rgba(255, 248, 224, ${alpha.toFixed(3)})`;
    ctx.fillRect(0, 0, CANVAS_W, logicalH);
  }

  if (!hudOptions?.skipCanvasHud) {
    drawHud(ctx, state, hudOptions);
  }
}
