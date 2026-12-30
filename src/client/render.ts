import { CHARACTERS } from '../gen/registry.ts';
import {
  ACTIONS,
  CHAR_HEIGHT,
  MAX_TICKS,
  STAGE_MAX_X,
  STAGE_MAX_Z,
  TICKS_PER_SECOND,
  UNIT_PER_PX,
} from '../sim/index.ts';
import type { FighterState, MatchState } from '../sim/index.ts';
import { PALETTES } from './palettes.ts';

const CANVAS_W = 800;
const CANVAS_H = 450;
const STAGE_MARGIN_X = 48;
const STAGE_DRAW_W = CANVAS_W - STAGE_MARGIN_X * 2;
const FLOOR_TOP_Y = 230;
const FLOOR_HEIGHT = STAGE_MAX_Z / UNIT_PER_PX; // 200px

function worldToScreen(x: number, y: number, z: number): { sx: number; sy: number; groundY: number } {
  const sx = STAGE_MARGIN_X + (x / STAGE_MAX_X) * STAGE_DRAW_W;
  const groundY = FLOOR_TOP_Y + z / UNIT_PER_PX;
  const sy = groundY - y / UNIT_PER_PX;
  return { sx, sy, groundY };
}

function drawStage(ctx: CanvasRenderingContext2D): void {
  // Sky / backdrop
  const skyGrad = ctx.createLinearGradient(0, 0, 0, FLOOR_TOP_Y);
  skyGrad.addColorStop(0, '#162033');
  skyGrad.addColorStop(1, '#263552');
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, CANVAS_W, FLOOR_TOP_Y);

  // Arena floor (z in [0, 20000])
  const floorGrad = ctx.createLinearGradient(0, FLOOR_TOP_Y, 0, FLOOR_TOP_Y + FLOOR_HEIGHT);
  floorGrad.addColorStop(0, '#363d4d');
  floorGrad.addColorStop(1, '#232833');
  ctx.fillStyle = floorGrad;
  ctx.fillRect(0, FLOOR_TOP_Y, CANVAS_W, CANVAS_H - FLOOR_TOP_Y);

  // Depth guide lines
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 1;
  for (let z = 0; z <= FLOOR_HEIGHT; z += 50) {
    const gy = FLOOR_TOP_Y + z;
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(CANVAS_W, gy);
    ctx.stroke();
  }
  for (let x = 100; x < CANVAS_W; x += 100) {
    ctx.beginPath();
    ctx.moveTo(x, FLOOR_TOP_Y);
    ctx.lineTo(x, FLOOR_TOP_Y + FLOOR_HEIGHT);
    ctx.stroke();
  }

  // Horizon border
  ctx.strokeStyle = '#5a6b8c';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, FLOOR_TOP_Y);
  ctx.lineTo(CANVAS_W, FLOOR_TOP_Y);
  ctx.stroke();
}

function drawFighter(
  ctx: CanvasRenderingContext2D,
  f: FighterState,
  label: string,
  labelOffsetY: number,
): void {
  const palette = PALETTES[f.paletteId];
  const { sx, sy, groundY } = worldToScreen(f.x, f.y, f.z);
  const bodyH = CHAR_HEIGHT / UNIT_PER_PX; // 80px
  const bodyW = 36;
  const spec = ACTIONS[f.action];

  // Ground shadow
  const shadowScale = Math.max(0.4, 1 - f.y / 25000);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
  ctx.beginPath();
  ctx.ellipse(sx, groundY, 22 * shadowScale, 8 * shadowScale, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.save();
  if (spec.invincible && f.action !== 'ko') {
    ctx.globalAlpha = 0.65;
  }

  const isDownPose = f.action === 'down' || f.action === 'ko';
  if (isDownPose) {
    // Lying flat on ground
    ctx.fillStyle = palette.primary;
    ctx.fillRect(sx - 34, sy - 18, 68, 18);
    ctx.fillStyle = palette.hair;
    ctx.fillRect(f.facing === 1 ? sx - 34 : sx + 16, sy - 20, 18, 18);
  } else {
    // Legs (secondary)
    ctx.fillStyle = palette.secondary;
    ctx.fillRect(sx - bodyW / 2 + 2, sy - 26, bodyW - 4, 26);

    // Torso (primary)
    ctx.fillStyle = f.action === 'hurt' ? '#ffffff' : palette.primary;
    ctx.fillRect(sx - bodyW / 2, sy - 58, bodyW, 34);

    // Head + hair
    ctx.fillStyle = '#f3d5b5';
    ctx.fillRect(sx - 13, sy - bodyH, 26, 22);
    ctx.fillStyle = palette.hair;
    ctx.fillRect(sx - 14, sy - bodyH, 28, 8);

    // Facing indicator (eye visor + forward stripe)
    ctx.fillStyle = '#111620';
    const eyeX = f.facing === 1 ? sx + 4 : sx - 10;
    ctx.fillRect(eyeX, sy - bodyH + 11, 6, 4);

    // Accent belt / trim
    ctx.fillStyle = palette.accent;
    ctx.fillRect(sx - bodyW / 2, sy - 30, bodyW, 5);

    // Guard shield visual
    if (f.action === 'defend') {
      ctx.fillStyle = f.actionTick >= (spec.guardStartup ?? 3)
        ? 'rgba(96, 165, 250, 0.45)'
        : 'rgba(148, 163, 184, 0.25)';
      ctx.strokeStyle = '#93c5fd';
      ctx.lineWidth = 2;
      const shieldX = f.facing === 1 ? sx + 16 : sx - 28;
      ctx.fillRect(shieldX, sy - 64, 12, 54);
      ctx.strokeRect(shieldX, sy - 64, 12, 54);
    }

    // Active attack hitbox visual
    const isActive =
      (spec.activeRange !== null &&
        f.actionTick >= spec.activeRange[0] &&
        f.actionTick <= spec.activeRange[1]) ||
      (spec.activeUntilLand !== undefined && f.actionTick >= spec.activeUntilLand && f.y > 0);

    if (isActive) {
      const rangePx = (spec.hitboxRange / STAGE_MAX_X) * STAGE_DRAW_W;
      const hitX = f.facing === 1 ? sx : sx - rangePx;
      ctx.fillStyle = 'rgba(251, 191, 36, 0.35)';
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 2;
      ctx.fillRect(hitX, sy - 58, rangePx, 36);
      ctx.strokeRect(hitX, sy - 58, rangePx, 36);
    }
  }
  ctx.restore();

  // Player tag + current action name above head (clamped horizontally inside canvas)
  const labelText = `${label} · ${f.action}`;
  const labelX = Math.max(48, Math.min(CANVAS_W - 48, sx));
  const labelY = sy - bodyH - 8 + labelOffsetY;
  ctx.font = 'bold 12px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = '#e2e8f0';
  ctx.fillText(labelText, labelX, labelY);
}

function drawHud(ctx: CanvasRenderingContext2D, state: MatchState): void {
  const [fA, fB] = state.fighters;
  const charA = CHARACTERS[fA.characterId];
  const charB = CHARACTERS[fB.characterId];

  const barW = 300;
  const barH = 20;
  const barY = 24;

  // P1 HP bar (left)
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

  // P2 HP bar (right, fills right-to-left)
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

  // Countdown timer (center)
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

  // Winner overlay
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

export function renderMatch(ctx: CanvasRenderingContext2D, state: MatchState): void {
  drawStage(ctx);

  // Detect close nameplates and stagger 2P upward so labels never overlap
  const posA = worldToScreen(state.fighters[0].x, state.fighters[0].y, state.fighters[0].z);
  const posB = worldToScreen(state.fighters[1].x, state.fighters[1].y, state.fighters[1].z);
  const labelsOverlap =
    Math.abs(posA.sx - posB.sx) < 110 && Math.abs(posA.sy - posB.sy) < 18;

  // Depth sort by z (smaller z = further back, drawn first)
  const drawOrder: Array<{ fighter: FighterState; label: string; labelOffsetY: number }> = [
    { fighter: state.fighters[0], label: '1P', labelOffsetY: 0 },
    { fighter: state.fighters[1], label: '2P', labelOffsetY: labelsOverlap ? -18 : 0 },
  ];
  drawOrder.sort((a, b) => a.fighter.z - b.fighter.z);

  for (const item of drawOrder) {
    drawFighter(ctx, item.fighter, item.label, item.labelOffsetY);
  }

  drawHud(ctx, state);
}
