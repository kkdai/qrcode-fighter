import { CHARACTERS } from '../gen/registry.ts';
import {
  ACTIONS,
  CHAR_HEIGHT,
  MAX_TICKS,
  STAGE_MAX_X,
  STAGE_MAX_Z,
  TICKS_PER_SECOND,
  UNIT_PER_PX,
  getSpecial,
} from '../sim/index.ts';
import type { FighterState, MatchState } from '../sim/index.ts';
import { PALETTES } from './palettes.ts';
import {
  resolveFighterFrame,
  resolveProjectileSpriteName,
  resolveTrapSpriteName,
} from './sprites.ts';
import type { LoadedEffects, LoadedSpriteSheet } from './sprites.ts';

const CANVAS_W = 800;
const CANVAS_H = 450;
const STAGE_MARGIN_X = 48;
const STAGE_DRAW_W = CANVAS_W - STAGE_MARGIN_X * 2;
const FLOOR_TOP_Y = 230;
const FLOOR_HEIGHT = STAGE_MAX_Z / UNIT_PER_PX; // 200px

export type RenderAssets = {
  sheets: [LoadedSpriteSheet | null, LoadedSpriteSheet | null];
  effects: LoadedEffects | null;
};

function worldToScreen(x: number, y: number, z: number): { sx: number; sy: number; groundY: number } {
  const sx = STAGE_MARGIN_X + (x / STAGE_MAX_X) * STAGE_DRAW_W;
  const groundY = FLOOR_TOP_Y + z / UNIT_PER_PX;
  const sy = groundY - y / UNIT_PER_PX;
  return { sx, sy, groundY };
}

function drawStage(ctx: CanvasRenderingContext2D): void {
  const skyGrad = ctx.createLinearGradient(0, 0, 0, FLOOR_TOP_Y);
  skyGrad.addColorStop(0, '#162033');
  skyGrad.addColorStop(1, '#263552');
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, CANVAS_W, FLOOR_TOP_Y);

  const floorGrad = ctx.createLinearGradient(0, FLOOR_TOP_Y, 0, FLOOR_TOP_Y + FLOOR_HEIGHT);
  floorGrad.addColorStop(0, '#363d4d');
  floorGrad.addColorStop(1, '#232833');
  ctx.fillStyle = floorGrad;
  ctx.fillRect(0, FLOOR_TOP_Y, CANVAS_W, CANVAS_H - FLOOR_TOP_Y);

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 1;
  for (let z = 0; z <= FLOOR_HEIGHT; z += 50) {
    const gy = FLOOR_TOP_Y + z;
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(CANVAS_W, gy);
    ctx.stroke();
  }
  for (let x = STAGE_MARGIN_X; x <= CANVAS_W - STAGE_MARGIN_X; x += 88) {
    ctx.beginPath();
    ctx.moveTo(x, FLOOR_TOP_Y);
    ctx.lineTo(x, FLOOR_TOP_Y + FLOOR_HEIGHT);
    ctx.stroke();
  }

  ctx.strokeStyle = '#5a6b8c';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, FLOOR_TOP_Y);
  ctx.lineTo(CANVAS_W, FLOOR_TOP_Y);
  ctx.stroke();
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
        ctx.drawImage(
          effects.image,
          rect.x,
          rect.y,
          rect.w,
          rect.h,
          sx - 20,
          groundY - 26,
          40,
          40,
        );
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
    const scale = 1.2;
    ctx.drawImage(
      sheet.canvas,
      rect.x,
      rect.y,
      rect.w,
      rect.h,
      -anchor[0] * scale,
      -anchor[1] * scale,
      rect.w * scale,
      rect.h * scale,
    );
    ctx.restore();
  } else {
    // Fallback while sprite is loading
    const palette = PALETTES[f.paletteId];
    ctx.fillStyle = palette.primary;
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

  // P1 HP bar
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

  // P2 HP bar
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

  // Countdown timer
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
    ctx.fillText(`${reasonText} — 按「重新開始」再戰一場`, CANVAS_W / 2, 236);
  }
}

export function renderMatch(
  ctx: CanvasRenderingContext2D,
  state: MatchState,
  assets: RenderAssets,
): void {
  drawStage(ctx);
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
  }> = [
    { fighter: state.fighters[0], label: '1P', labelOffsetY: 0, sheet: assets.sheets[0] },
    {
      fighter: state.fighters[1],
      label: '2P',
      labelOffsetY: labelsOverlap ? -18 : 0,
      sheet: assets.sheets[1],
    },
  ];
  drawOrder.sort((a, b) => a.fighter.z - b.fighter.z);

  for (const item of drawOrder) {
    drawFighter(ctx, item.fighter, item.label, item.labelOffsetY, item.sheet);
  }

  drawProjectiles(ctx, state, assets.effects);
  drawHud(ctx, state);
}
