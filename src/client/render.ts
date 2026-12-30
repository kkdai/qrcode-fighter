import { CHARACTERS } from '../gen/registry.ts';
import {
  ACTIONS,
  CHAR_HEIGHT,
  MAX_TICKS,
  STAGE_MAX_X,
  TICKS_PER_SECOND,
  UNIT_PER_PX,
  getSpecial,
} from '../sim/index.ts';
import type { FighterState, MatchState } from '../sim/index.ts';
import { PALETTES } from './palettes.ts';
import {
  getSheetRenderScale,
  resolveFighterFrame,
  resolveProjectileSpriteName,
  resolveTrapSpriteName,
} from './sprites.ts';
import type { LoadedEffects, LoadedSpriteSheet } from './sprites.ts';
import { drawNightMarketStage } from './stage.ts';

const CANVAS_W = 800;
const CANVAS_H = 450;
const STAGE_MARGIN_X = 48;
const STAGE_DRAW_W = CANVAS_W - STAGE_MARGIN_X * 2;
const FLOOR_TOP_Y = 230;

// Reusable offscreen canvas for iOS-Safari-safe sprite white hit flash (no ctx.filter)
let flashScratchCanvas: HTMLCanvasElement | null = null;
let flashScratchCtx: CanvasRenderingContext2D | null = null;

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
};

export type BloodStain = {
  x: number;
  z: number;
  rx: number;
  ry: number;
  life: number;
  maxLife: number;
};

export const MAX_BLOOD_DROPS = 90;
export const MAX_BLOOD_STAINS = 60;

export type HitFxState = {
  flashTicks: [number, number];
  sparks: HitSpark[];
  bursts: HitBurst[];
  guardFlashes: GuardFlash[];
  dustPuffs: DustPuff[];
  bloodDrops: BloodDrop[];
  bloodStains: BloodStain[];
  damageNumbers: DamageNumber[];
  shakeTicks: number;
  shakeMag: number;
  screenFlashTicks: number;
  screenFlashMax: number;
  hitstopFrames: number;
  camX: number;
  camY: number;
  camZoom: number;
};

export type FeedbackSettings = {
  screenShake: boolean;
  haptics: boolean;
  sfx?: boolean;
  bloodFx?: boolean;
};

export function createHitFxState(): HitFxState {
  return {
    flashTicks: [0, 0],
    sparks: [],
    bursts: [],
    guardFlashes: [],
    dustPuffs: [],
    bloodDrops: [],
    bloodStains: [],
    damageNumbers: [],
    shakeTicks: 0,
    shakeMag: 0,
    screenFlashTicks: 0,
    screenFlashMax: 1,
    hitstopFrames: 0,
    camX: CANVAS_W / 2,
    camY: CANVAS_H / 2,
    camZoom: 1.12,
  };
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

export function recordHitFx(
  fx: HitFxState,
  prev: MatchState,
  next: MatchState,
  settings: FeedbackSettings,
): void {
  let anyHit = false;
  let maxHeavy = false;
  let anyKo = false;

  for (const idx of [0, 1] as const) {
    const pF = prev.fighters[idx];
    const nF = next.fighters[idx];

    // Movement & landing dust puffs
    if (pF.y > 0 && nF.y === 0) {
      if (nF.action === 'down' || pF.action === 'fall') {
        // Knockdown impact dust cloud!
        spawnDustBurst(fx, nF.x, nF.z, 6, 170, 9);
      } else {
        // Regular jump landing dust
        spawnDustBurst(fx, nF.x, nF.z, 4, 110, 6);
      }
    } else if (nF.action === 'run' && next.tick % 7 === 0) {
      // Running footstep dust behind runner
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

    const dmg = pF.hp - nF.hp;
    if (dmg <= 0) continue;

    anyHit = true;
    const blocked = nF.action === 'defend';
    const ko = nF.action === 'ko' && pF.action !== 'ko';
    const knockedDown = nF.action === 'fall' || ko;
    const heavy = !blocked && (knockedDown || dmg >= 65);
    if (heavy) maxHeavy = true;
    if (ko) anyKo = true;

    if (blocked) {
      // Blue guard shield flash + blue sparks
      fx.guardFlashes.push({
        x: nF.x + nF.facing * 1200,
        y: nF.y + 4400,
        z: nF.z,
        facing: nF.facing,
        life: 10,
        maxLife: 10,
      });
      for (let s = 0; s < 5; s += 1) {
        const angle = (Math.PI * 2 * s) / 5 + (next.tick % 5) * 0.25;
        fx.sparks.push({
          x: nF.x + nF.facing * 1100,
          y: nF.y + 4400,
          z: nF.z,
          vx: Math.round(Math.cos(angle) * 200),
          vy: Math.round(Math.sin(angle) * 200),
          life: 10,
          maxLife: 10,
          color: s % 2 === 0 ? '#7dd3fc' : '#e0f2fe',
        });
      }
      fx.damageNumbers.push({
        x: nF.x,
        y: nF.y + 6200,
        z: nF.z,
        vy: 260,
        value: dmg,
        heavy: false,
        blocked: true,
        life: 26,
        maxLife: 26,
      });
    } else {
      fx.flashTicks[idx] = heavy ? 6 : 4;
      fx.bursts.push({
        x: nF.x,
        y: nF.y + 4400,
        z: nF.z,
        heavy,
        life: heavy ? 12 : 8,
        maxLife: heavy ? 12 : 8,
        angleOffset: (next.tick % 12) * 0.26,
      });
      fx.damageNumbers.push({
        x: nF.x,
        y: nF.y + 6200,
        z: nF.z,
        vy: heavy ? 420 : 320,
        value: dmg,
        heavy,
        blocked: false,
        life: 34,
        maxLife: 34,
      });

      const sparkCount = heavy ? 12 : 6;
      for (let s = 0; s < sparkCount; s += 1) {
        const angle = (Math.PI * 2 * s) / sparkCount + (next.tick % 7) * 0.2;
        const spd = heavy ? 380 : 230;
        fx.sparks.push({
          x: nF.x,
          y: nF.y + 4200,
          z: nF.z,
          vx: Math.round(Math.cos(angle) * spd),
          vy: Math.round(Math.sin(angle) * spd),
          life: heavy ? 15 : 10,
          maxLife: heavy ? 15 : 10,
          color: s % 3 === 0 ? '#ffffff' : s % 2 === 0 ? '#fde047' : '#fb923c',
        });
      }

      // Pixel-art directional blood splatter (unblocked & unshielded hits only, respects bloodFx toggle)
      const shielded = pF.shieldTicks > 0 || nF.shieldTicks > 0;
      if ((settings.bloodFx ?? true) && !shielded) {
        const opp = next.fighters[idx === 0 ? 1 : 0];
        const sprayDir = nF.x >= opp.x ? 1 : -1;
        const dropCount = heavy ? 18 : 9;
        const bloodColors = ['#ef4444', '#dc2626', '#f87171'] as const;
        for (let b = 0; b < dropCount; b += 1) {
          const seed = (next.tick * 17 + b * 31 + idx * 11) % 100;
          const speedX = (heavy ? 420 : 280) + (seed % 340);
          const speedY = (heavy ? 320 : 220) + ((seed * 7) % 300);
          fx.bloodDrops.push({
            x: nF.x + sprayDir * (1400 + (seed % 900)),
            y: nF.y + 3400 + ((seed * 13) % 2400),
            z: nF.z + ((seed % 5) - 2) * 240,
            vx: Math.round(sprayDir * speedX),
            vy: Math.round(speedY),
            size: heavy ? (b % 3 === 0 ? 8 : 6) : b % 2 === 0 ? 6 : 4,
            color: bloodColors[b % bloodColors.length]!,
            life: 52,
          });
        }
        // Immediate small splash onto pavement directly behind target on heavy hits
        if (heavy) {
          for (let g = 0; g < 3; g += 1) {
            fx.bloodStains.push({
              x: nF.x + sprayDir * (2200 + g * 1300),
              z: nF.z + (g - 1) * 350,
              rx: 9 + (g % 2) * 3,
              ry: 3.5 + (g % 2),
              life: 110,
              maxLife: 110,
            });
          }
          if (fx.bloodStains.length > MAX_BLOOD_STAINS) {
            fx.bloodStains.splice(0, fx.bloodStains.length - MAX_BLOOD_STAINS);
          }
        }
        if (fx.bloodDrops.length > MAX_BLOOD_DROPS) {
          fx.bloodDrops.splice(0, fx.bloodDrops.length - MAX_BLOOD_DROPS);
        }
      }
    }

    // Haptic vibration (gracefully ignored if unsupported or disabled)
    if (settings.haptics && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        if (idx === 0) {
          navigator.vibrate(knockedDown ? 120 : 40);
        } else {
          navigator.vibrate(15);
        }
      } catch {
        // Ignore vibrate errors
      }
    }
  }

  if (anyHit) {
    fx.hitstopFrames = 4;
    if (settings.screenShake) {
      fx.shakeTicks = maxHeavy ? 10 : 5;
      fx.shakeMag = maxHeavy ? 7 : 3;
      if (anyKo) {
        fx.screenFlashTicks = 6;
        fx.screenFlashMax = 6;
      } else if (maxHeavy) {
        fx.screenFlashTicks = 4;
        fx.screenFlashMax = 4;
      }
    }
  }
}

export function tickHitFx(fx: HitFxState): void {
  if (fx.flashTicks[0] > 0) fx.flashTicks[0] -= 1;
  if (fx.flashTicks[1] > 0) fx.flashTicks[1] -= 1;
  if (fx.shakeTicks > 0) fx.shakeTicks -= 1;
  if (fx.screenFlashTicks > 0) fx.screenFlashTicks -= 1;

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
    bd.vy -= 36;
    bd.life -= 1;
    if (bd.y <= 0) {
      fx.bloodStains.push({
        x: bd.x,
        z: bd.z,
        rx: bd.size + 3.5,
        ry: Math.max(2.5, bd.size * 0.6),
        life: 110,
        maxLife: 110,
      });
      if (fx.bloodStains.length > MAX_BLOOD_STAINS) {
        fx.bloodStains.splice(0, fx.bloodStains.length - MAX_BLOOD_STAINS);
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
        ctx.drawImage(effects.image, rect.x, rect.y, rect.w, rect.h, sx - 23, groundY - 30, 46, 46);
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
        ctx.drawImage(effects.image, rect.x, rect.y, rect.w, rect.h, -21, -21, 42, 42);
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

function drawFighter(
  ctx: CanvasRenderingContext2D,
  f: FighterState,
  label: string,
  labelOffsetY: number,
  sheet: LoadedSpriteSheet | null,
  flashing: boolean,
): void {
  const { sx, sy, groundY } = worldToScreen(f.x, f.y, f.z);
  const bodyH = CHAR_HEIGHT / UNIT_PER_PX;
  const spec = ACTIONS[f.action];

  // Ground shadow (scaled 1.15x to match enlarged fighters)
  const shadowScale = Math.max(0.4, 1 - f.y / 25000);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
  ctx.beginPath();
  ctx.ellipse(sx, groundY, 28 * shadowScale, 9 * shadowScale, 0, 0, Math.PI * 2);
  ctx.fill();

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
    ctx.ellipse(sx, sy - 42, 34, 46, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  if (sheet) {
    const { rect, anchor } = resolveFighterFrame(f, sheet.meta);
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.translate(sx, sy);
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
    ctx.fillStyle = flashing ? '#ffffff' : palette.primary;
    ctx.fillRect(sx - 18, sy - bodyH, 36, bodyH);
  }
  ctx.restore();

  // Compact 1P / 2P tag only (no debug action names)
  const labelX = Math.max(28, Math.min(CANVAS_W - 28, sx));
  const labelY = sy - bodyH * 1.16 - 10 + labelOffsetY;
  ctx.font = '800 11px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.lineWidth = 3;
  ctx.strokeStyle = 'rgba(15, 23, 42, 0.9)';
  ctx.strokeText(label, labelX, labelY);
  ctx.fillStyle = label === '1P' ? '#86efac' : '#93c5fd';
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
  // Ground blood stains (dark rim + crimson pixel puddle lingering on pavement before fading)
  for (const st of fx.bloodStains) {
    const { sx, groundY } = worldToScreen(st.x, 0, st.z);
    const alpha = Math.min(0.88, (st.life / st.maxLife) * 1.2);
    const rx = Math.round(st.rx);
    const ry = Math.round(st.ry);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = '#450a0a';
    ctx.fillRect(Math.round(sx - rx - 1), Math.round(groundY - ry - 1), rx * 2 + 2, ry * 2 + 2);
    ctx.fillStyle = '#b91c1c';
    ctx.fillRect(Math.round(sx - rx), Math.round(groundY - ry), rx * 2, ry * 2);
    ctx.restore();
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

  // 3. Directional Spark Particles & Pixel Blood Droplets
  for (const sp of fx.sparks) {
    const { sx, sy } = worldToScreen(sp.x, sp.y, sp.z);
    ctx.save();
    ctx.globalAlpha = Math.max(0, sp.life / sp.maxLife);
    ctx.fillStyle = sp.color;
    ctx.beginPath();
    ctx.arc(sx, sy, 3.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  for (const bd of fx.bloodDrops) {
    const { sx, sy } = worldToScreen(bd.x, bd.y, bd.z);
    const half = Math.floor(bd.size / 2);
    const px = Math.round(sx - half);
    const py = Math.round(sy - half);
    // Crisp dark border so blood pops clearly even over red clothing
    ctx.fillStyle = '#450a0a';
    ctx.fillRect(px - 1, py - 1, bd.size + 2, bd.size + 2);
    ctx.fillStyle = bd.color;
    ctx.fillRect(px, py, bd.size, bd.size);
    if (bd.size >= 6) {
      ctx.fillStyle = '#fecaca';
      ctx.fillRect(px + 1, py + 1, 2, 2);
    }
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
}

export type HudOptions = {
  /** Rendered CSS width of the 800x450 canvas in pixels (defaults to 800). */
  canvasCssWidth?: number;
  /** True when on-screen touch controls (with special buttons) are visible. */
  touchControlsVisible?: boolean;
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
): void {
  const cmds = ['防+前+攻', '防+上+攻', '防+下+攻'] as const;
  ctx.font = '11px system-ui, sans-serif';
  ctx.textAlign = alignRight ? 'right' : 'left';
  for (let i = 0; i < 3; i += 1) {
    const slot = f.moves[i]!;
    const sp = getSpecial(f.characterId, slot);
    const cd = f.cooldowns[i]!;
    const cdText = cd > 0 ? `${(cd / TICKS_PER_SECOND).toFixed(1)}s` : 'OK';
    ctx.fillStyle = cd > 0 ? '#94a3b8' : '#fde047';
    ctx.fillText(`${cmds[i]} ${sp.name} [${cdText}]`, xStart, yStart + i * 14);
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
      drawSpecialCooldowns(ctx, fA, plateLeftX + 8, false, plateY + 70);
      drawSpecialCooldowns(ctx, fB, plateRightX + plateW - 8, true, plateY + 70);
    }
  } else {
    ctx.font = `bold ${layout.nameFontPx}px system-ui, sans-serif`;
    ctx.fillStyle = '#f8fafc';
    ctx.textAlign = 'left';
    ctx.fillText(`1P ${charA.name} Lv.${fA.level} (${fA.hp}/${fA.maxHp})`, 24, barY + 38);
    drawSpecialCooldowns(ctx, fA, 24, false);

    ctx.font = `bold ${layout.nameFontPx}px system-ui, sans-serif`;
    ctx.fillStyle = '#f8fafc';
    ctx.textAlign = 'right';
    ctx.fillText(`2P ${charB.name} Lv.${fB.level} (${fB.hp}/${fB.maxHp})`, CANVAS_W - 24, barY + 38);
    drawSpecialCooldowns(ctx, fB, CANVAS_W - 24, true);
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

  if (state.winner !== null) {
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

function updateCamera(fx: HitFxState, state: MatchState): void {
  const fA = state.fighters[0];
  const fB = state.fighters[1];
  const posA = worldToScreen(fA.x, fA.y, fA.z);
  const posB = worldToScreen(fB.x, fB.y, fB.z);

  // Horizontal span needed (both fighters + generous weapon/knockback margin)
  const spanX = Math.abs(posA.sx - posB.sx) + 300;
  const zoomX = Math.min(1.3, Math.max(1.0, CANVAS_W / spanX));

  // Vertical span needed (keep heads cleanly below HUD cooldowns and feet inside stage)
  const minHeadY = Math.min(posA.sy, posB.sy) - 108;
  const maxFootY = Math.max(posA.groundY, posB.groundY) + 18;
  const spanY = Math.max(250, maxFootY - Math.min(minHeadY, 155)) + 95;
  const zoomY = Math.min(1.3, Math.max(1.0, CANVAS_H / spanY));

  const targetZoom = Math.min(zoomX, zoomY);
  fx.camZoom += (targetZoom - fx.camZoom) * 0.12;
  const zoom = Math.max(1.0, Math.min(1.3, fx.camZoom));

  const halfW = CANVAS_W / (2 * zoom);
  const halfH = CANVAS_H / (2 * zoom);

  const rawCamX = (posA.sx + posB.sx) / 2;
  const targetCamX = Math.max(halfW, Math.min(CANVAS_W - halfW, rawCamX));

  // Ground-anchored vertical framing: keeps fighters centered in open street between HUD and bottom buttons
  const midGroundY = (posA.groundY + posB.groundY) / 2;
  const highestAir = Math.max(fA.y, fB.y) / UNIT_PER_PX;
  const rawCamY = midGroundY - 62 - highestAir * 0.35;
  const targetCamY = Math.max(halfH, Math.min(CANVAS_H - halfH, rawCamY));

  fx.camX += (targetCamX - fx.camX) * 0.14;
  fx.camY += (targetCamY - fx.camY) * 0.14;
  // Re-clamp after lerp so zoomed stage NEVER exposes blank edges
  fx.camX = Math.max(halfW, Math.min(CANVAS_W - halfW, fx.camX));
  fx.camY = Math.max(halfH, Math.min(CANVAS_H - halfH, fx.camY));
}

export function renderMatch(
  ctx: CanvasRenderingContext2D,
  state: MatchState,
  assets: RenderAssets,
  fx?: HitFxState,
  hudOptions?: HudOptions,
): void {
  if (fx) {
    updateCamera(fx, state);
  }

  ctx.save();
  if (fx && fx.shakeTicks > 0) {
    const ox = (fx.shakeTicks % 2 === 0 ? 1 : -1) * fx.shakeMag;
    const oy = (fx.shakeTicks % 3 === 0 ? -1 : 1) * Math.ceil(fx.shakeMag * 0.6);
    ctx.translate(ox, oy);
  }

  if (fx && fx.camZoom > 1.001) {
    ctx.translate(CANVAS_W / 2, CANVAS_H / 2);
    ctx.scale(fx.camZoom, fx.camZoom);
    ctx.translate(-fx.camX, -fx.camY);
  }

  drawNightMarketStage(ctx, state.tick);
  if (fx) {
    drawDustPuffs(ctx, fx);
  }
  drawTraps(ctx, state, assets.effects);

  const posA = worldToScreen(state.fighters[0].x, state.fighters[0].y, state.fighters[0].z);
  const posB = worldToScreen(state.fighters[1].x, state.fighters[1].y, state.fighters[1].z);
  const labelsOverlap =
    Math.abs(posA.sx - posB.sx) < 110 && Math.abs(posA.sy - posB.sy) < 18;

  const drawOrder: Array<{
    fighter: FighterState;
    label: string;
    labelOffsetY: number;
    sheet: LoadedSpriteSheet | null;
    flashing: boolean;
  }> = [
    {
      fighter: state.fighters[0],
      label: '1P',
      labelOffsetY: 0,
      sheet: assets.sheets[0],
      flashing: Boolean(fx && fx.flashTicks[0] > 0),
    },
    {
      fighter: state.fighters[1],
      label: '2P',
      labelOffsetY: labelsOverlap ? -18 : 0,
      sheet: assets.sheets[1],
      flashing: Boolean(fx && fx.flashTicks[1] > 0),
    },
  ];
  drawOrder.sort((a, b) => a.fighter.z - b.fighter.z);

  for (const item of drawOrder) {
    drawFighter(ctx, item.fighter, item.label, item.labelOffsetY, item.sheet, item.flashing);
  }

  drawProjectiles(ctx, state, assets.effects);
  if (fx) {
    drawHitFx(ctx, fx);
  }
  ctx.restore();

  // Soft, brief full-screen flash on heavy hit / KO (respects screenShake setting)
  if (fx && fx.screenFlashTicks > 0) {
    const alpha = (fx.screenFlashTicks / Math.max(1, fx.screenFlashMax)) * 0.22;
    ctx.fillStyle = `rgba(255, 248, 224, ${alpha.toFixed(3)})`;
    ctx.fillRect(0, 0, CANVAS_W, CANVAS_H);
  }

  drawHud(ctx, state, hudOptions);
}
