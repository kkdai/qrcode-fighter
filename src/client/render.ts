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

export type HitFxState = {
  flashTicks: [number, number];
  sparks: HitSpark[];
  bursts: HitBurst[];
  guardFlashes: GuardFlash[];
  dustPuffs: DustPuff[];
  damageNumbers: DamageNumber[];
  shakeTicks: number;
  shakeMag: number;
  screenFlashTicks: number;
  screenFlashMax: number;
  hitstopFrames: number;
};

export type FeedbackSettings = {
  screenShake: boolean;
  haptics: boolean;
};

export function createHitFxState(): HitFxState {
  return {
    flashTicks: [0, 0],
    sparks: [],
    bursts: [],
    guardFlashes: [],
    dustPuffs: [],
    damageNumbers: [],
    shakeTicks: 0,
    shakeMag: 0,
    screenFlashTicks: 0,
    screenFlashMax: 1,
    hitstopFrames: 0,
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
        ctx.drawImage(effects.image, rect.x, rect.y, rect.w, rect.h, sx - 20, groundY - 26, 40, 40);
      }
    } else {
      ctx.fillStyle = tr.armRemaining > 0 ? '#94a3b8' : '#f97316';
      ctx.beginPath();
      ctx.ellipse(sx, groundY, 20, 8, 0, 0, Math.PI * 2);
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
        ctx.drawImage(effects.image, rect.x, rect.y, rect.w, rect.h, -18, -18, 36, 36);
      }
    } else {
      ctx.fillStyle = '#fbbf24';
      ctx.beginPath();
      ctx.arc(0, 0, 10, 0, Math.PI * 2);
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

  // Ground shadow
  const shadowScale = Math.max(0.4, 1 - f.y / 25000);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
  ctx.beginPath();
  ctx.ellipse(sx, groundY, 24 * shadowScale, 8 * shadowScale, 0, 0, Math.PI * 2);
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

  const actionDisplay =
    f.action === 'special' && f.specialSlot !== null
      ? getSpecial(f.characterId, f.specialSlot).name
      : f.action;
  const labelText = `${label} · ${actionDisplay}`;
  const labelX = Math.max(48, Math.min(CANVAS_W - 48, sx));
  const labelY = sy - bodyH - 12 + labelOffsetY;
  ctx.font = 'bold 12px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = '#e2e8f0';
  ctx.fillText(labelText, labelX, labelY);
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

  // 3. Directional Spark Particles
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

function drawSpecialCooldowns(
  ctx: CanvasRenderingContext2D,
  f: FighterState,
  xStart: number,
  alignRight: boolean,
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
    ctx.fillText(`${cmds[i]} ${sp.name} [${cdText}]`, xStart, 78 + i * 14);
  }
}

function drawHud(ctx: CanvasRenderingContext2D, state: MatchState): void {
  const [fA, fB] = state.fighters;
  const charA = CHARACTERS[fA.characterId];
  const charB = CHARACTERS[fB.characterId];

  const barW = 300;
  const barH = 20;
  const barY = 20;

  ctx.fillStyle = '#1e293b';
  ctx.fillRect(24, barY, barW, barH);
  const ratioA = fA.maxHp > 0 ? fA.hp / fA.maxHp : 0;
  ctx.fillStyle = ratioA > 0.25 ? '#22c55e' : '#ef4444';
  ctx.fillRect(24, barY, Math.round(barW * ratioA), barH);
  ctx.strokeStyle = '#94a3b8';
  ctx.lineWidth = 2;
  ctx.strokeRect(24, barY, barW, barH);

  ctx.font = 'bold 13px system-ui, sans-serif';
  ctx.fillStyle = '#f8fafc';
  ctx.textAlign = 'left';
  ctx.fillText(`1P ${charA.name} Lv.${fA.level} (${fA.hp}/${fA.maxHp})`, 24, barY + 38);
  drawSpecialCooldowns(ctx, fA, 24, false);

  const rightBarX = CANVAS_W - 24 - barW;
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(rightBarX, barY, barW, barH);
  const ratioB = fB.maxHp > 0 ? fB.hp / fB.maxHp : 0;
  const fillB = Math.round(barW * ratioB);
  ctx.fillStyle = ratioB > 0.25 ? '#3b82f6' : '#ef4444';
  ctx.fillRect(rightBarX + (barW - fillB), barY, fillB, barH);
  ctx.strokeStyle = '#94a3b8';
  ctx.strokeRect(rightBarX, barY, barW, barH);

  ctx.textAlign = 'right';
  ctx.fillText(`2P ${charB.name} Lv.${fB.level} (${fB.hp}/${fB.maxHp})`, CANVAS_W - 24, barY + 38);
  drawSpecialCooldowns(ctx, fB, CANVAS_W - 24, true);

  const remainingTicks = Math.max(0, MAX_TICKS - state.tick);
  const seconds = Math.ceil(remainingTicks / TICKS_PER_SECOND);
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(CANVAS_W / 2 - 34, 14, 68, 40);
  ctx.strokeStyle = '#64748b';
  ctx.strokeRect(CANVAS_W / 2 - 34, 14, 68, 40);
  ctx.font = 'bold 24px monospace';
  ctx.fillStyle = seconds <= 10 ? '#f87171' : '#f8fafc';
  ctx.textAlign = 'center';
  ctx.fillText(String(seconds).padStart(2, '0'), CANVAS_W / 2, 42);

  if (state.winner !== null) {
    ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
    ctx.fillRect(0, 140, CANVAS_W, 130);

    let title = '平手 DRAW';
    if (state.winner === 0) title = `1P ${charA.name} 獲勝！`;
    if (state.winner === 1) title = `2P ${charB.name} 獲勝！`;

    const reasonText = state.endReason === 'timeout' ? '時間到（HP 比例判定）' : 'KO';

    ctx.font = 'bold 34px system-ui, sans-serif';
    ctx.fillStyle = '#fbbf24';
    ctx.textAlign = 'center';
    ctx.fillText(title, CANVAS_W / 2, 198);

    ctx.font = '16px system-ui, sans-serif';
    ctx.fillStyle = '#cbd5e1';
    ctx.fillText(`${reasonText} — 按「再戰一場」再戰一場`, CANVAS_W / 2, 236);
  }
}

export function renderMatch(
  ctx: CanvasRenderingContext2D,
  state: MatchState,
  assets: RenderAssets,
  fx?: HitFxState,
): void {
  ctx.save();
  if (fx && fx.shakeTicks > 0) {
    const ox = ((fx.shakeTicks % 2 === 0 ? 1 : -1) * fx.shakeMag);
    const oy = ((fx.shakeTicks % 3 === 0 ? -1 : 1) * Math.ceil(fx.shakeMag * 0.6));
    ctx.translate(ox, oy);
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

  drawHud(ctx, state);
}
