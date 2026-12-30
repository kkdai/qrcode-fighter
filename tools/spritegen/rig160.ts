import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { KEY_COLORS, PixelCanvas } from './draw.ts';
import type { RGBA } from './draw.ts';
import { encodePng } from './png.ts';

export const FRAME_SIZE_160 = 160;
export const AX = 80;
export const AY = 148;
// 114px character * 0.83 = ~95px on 800x450 canvas (~1.15x larger than original 82px)
export const RENDER_SCALE_160 = 0.83;

export type Vec2 = readonly [number, number];
export type Expression = 'neutral' | 'fierce' | 'hurt' | 'ko';

export const ACTION_ORDER = [
  'idle',
  'walk',
  'run',
  'jump',
  'punch',
  'runAttack',
  'airAttack',
  'defend',
  'hurt',
  'fall',
  'getup',
  'ko',
  'special0',
  'special1',
  'special2',
  'special3',
  'special4',
  'special5',
] as const;

export function solveKnee(hip: Vec2, foot: Vec2, bendForward: number): Vec2 {
  const mx = (hip[0] + foot[0]) / 2;
  const my = (hip[1] + foot[1]) / 2;
  return [mx + bendForward, my - 2];
}

export function solveElbow(shoulder: Vec2, hand: Vec2, bendBack: number): Vec2 {
  const mx = (shoulder[0] + hand[0]) / 2;
  const my = (shoulder[1] + hand[1]) / 2;
  return [mx + bendBack, my + 5];
}

export function drawRotatedBox(
  c: PixelCanvas,
  cx: number,
  cy: number,
  w: number,
  h: number,
  angle: number,
  hi: RGBA,
  mid: RGBA,
  dark: RGBA,
  outline = true,
): void {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const hw = w / 2;
  const hh = h / 2;
  const pad = Math.ceil(Math.hypot(hw, hh)) + 2;
  const x0 = Math.floor(cx - pad);
  const x1 = Math.ceil(cx + pad);
  const y0 = Math.floor(cy - pad);
  const y1 = Math.ceil(cy + pad);

  for (let py = y0; py <= y1; py += 1) {
    for (let px = x0; px <= x1; px += 1) {
      const dx = px - cx;
      const dy = py - cy;
      const lx = dx * cos + dy * sin;
      const ly = -dx * sin + dy * cos;
      if (Math.abs(lx) > hw || Math.abs(ly) > hh) continue;

      if (outline && (Math.abs(lx) > hw - 1.3 || Math.abs(ly) > hh - 1.3)) {
        c.setPixel(px, py, KEY_COLORS.forgeOutline);
      } else {
        const worldLight = (-dx - dy) / Math.max(1, pad);
        if (ly < -hh + 3.5 || worldLight > 0.25) {
          c.setPixel(px, py, hi);
        } else if (ly > hh - 3.5 || worldLight < -0.2) {
          c.setPixel(px, py, dark);
        } else {
          c.setPixel(px, py, mid);
        }
      }
    }
  }
}

export function drawArcSmear(
  c: PixelCanvas,
  cx: number,
  cy: number,
  rIn: number,
  rOut: number,
  startAngle: number,
  endAngle: number,
  outerColor: RGBA = KEY_COLORS.fxGlow,
  midColor: RGBA = KEY_COLORS.forgeFxBright,
  tipColor: RGBA = KEY_COLORS.white,
): void {
  c.drawArc(cx, cy, rIn, rOut, startAngle, endAngle, outerColor);
  c.drawArc(cx, cy, rIn + (rOut - rIn) * 0.45, rOut, startAngle, endAngle, midColor);
  c.drawArc(cx, cy, rOut - 2.5, rOut, startAngle, endAngle, tipColor);
}

export function drawFaceFeatures(
  c: PixelCanvas,
  cx: number,
  cy: number,
  expr: Expression,
  opts?: { browColor?: RGBA; mouthY?: number; eyeY?: number },
): void {
  const browColor = opts?.browColor ?? KEY_COLORS.hairDark;
  const ey = cy + (opts?.eyeY ?? -3);
  const my = cy + (opts?.mouthY ?? 5);

  if (expr === 'ko') {
    for (let d = -2; d <= 2; d += 1) {
      c.setPixel(cx + 3 + d, ey + d, KEY_COLORS.forgeOutline);
      c.setPixel(cx + 3 + d, ey - d, KEY_COLORS.forgeOutline);
      c.setPixel(cx + 9 + d, ey + d, KEY_COLORS.forgeOutline);
      c.setPixel(cx + 9 + d, ey - d, KEY_COLORS.forgeOutline);
    }
    c.fillRect(cx + 3, my, 6, 4, KEY_COLORS.forgeOutline);
  } else if (expr === 'hurt') {
    c.fillRect(cx + 1, ey - 1, 4, 2, KEY_COLORS.forgeOutline);
    c.fillRect(cx + 3, ey + 1, 3, 2, KEY_COLORS.forgeOutline);
    c.fillRect(cx + 8, ey - 1, 4, 2, KEY_COLORS.forgeOutline);
    c.fillRect(cx + 7, ey + 1, 3, 2, KEY_COLORS.forgeOutline);
    c.fillRect(cx + 2, my - 1, 8, 5, KEY_COLORS.forgeOutline);
    c.fillRect(cx + 3, my, 6, 2, KEY_COLORS.white);
  } else if (expr === 'fierce') {
    c.drawCapsule(cx + 1, ey - 3, cx + 12, ey - 1, 1.1, browColor);
    c.fillRect(cx + 2, ey - 1, 4, 3, KEY_COLORS.white);
    c.fillRect(cx + 4, ey - 1, 2, 3, KEY_COLORS.forgeOutline);
    c.fillRect(cx + 8, ey - 1, 4, 3, KEY_COLORS.white);
    c.fillRect(cx + 10, ey - 1, 2, 3, KEY_COLORS.forgeOutline);
    c.fillRect(cx + 2, my - 1, 9, 4, KEY_COLORS.forgeOutline);
    c.fillRect(cx + 3, my, 7, 2, KEY_COLORS.white);
  } else {
    c.fillRect(cx + 2, ey - 3, 10, 2, browColor);
    c.fillRect(cx + 2, ey - 1, 3, 3, KEY_COLORS.white);
    c.fillRect(cx + 4, ey - 1, 2, 3, KEY_COLORS.forgeOutline);
    c.fillRect(cx + 8, ey - 1, 3, 3, KEY_COLORS.white);
    c.fillRect(cx + 10, ey - 1, 2, 3, KEY_COLORS.forgeOutline);
    c.fillRect(cx + 3, my, 6, 2, KEY_COLORS.forgeOutline);
  }
}

export function drawDizzyStars(c: PixelCanvas, cx: number, cy: number): void {
  c.fillCircle(cx - 8, cy - 22, 3, KEY_COLORS.forgeFxBright);
  c.fillCircle(cx + 4, cy - 25, 3.5, KEY_COLORS.fxGlow);
  c.fillCircle(cx + 15, cy - 20, 2.5, KEY_COLORS.forgeFxBright);
}

export function drawGuardGlint(c: PixelCanvas, xOffset = 30): void {
  c.fillRect(AX + xOffset, AY - 98, 5, 68, KEY_COLORS.fxCyan);
  c.fillRect(AX + xOffset + 2, AY - 92, 2, 56, KEY_COLORS.white);
}

export function finishCharacterFrame(c: PixelCanvas): void {
  c.addOutline(KEY_COLORS.forgeOutline);
  c.addOutline(KEY_COLORS.forgeOutline);
}

export function packCharacterSheet160(
  code: string,
  rows: ReadonlyArray<{ name: string; duration: number; frames: PixelCanvas[] }>,
  outDir: string,
): void {
  let maxCols = 0;
  for (const r of rows) {
    if (r.frames.length > maxCols) maxCols = r.frames.length;
  }

  const sheetW = maxCols * FRAME_SIZE_160;
  const sheetH = rows.length * FRAME_SIZE_160;
  const sheet = new PixelCanvas(sheetW, sheetH);

  const actionsMeta: Record<
    string,
    { frames: Array<{ x: number; y: number; w: number; h: number }>; duration: number; anchor: [number, number] }
  > = {};

  rows.forEach((row, rowIdx) => {
    const rects: Array<{ x: number; y: number; w: number; h: number }> = [];
    row.frames.forEach((frame, colIdx) => {
      const x = colIdx * FRAME_SIZE_160;
      const y = rowIdx * FRAME_SIZE_160;
      sheet.blit(frame, x, y);
      rects.push({ x, y, w: FRAME_SIZE_160, h: FRAME_SIZE_160 });
    });
    actionsMeta[row.name] = {
      frames: rects,
      duration: row.duration,
      anchor: [AX, AY],
    };
  });

  writeFileSync(resolve(outDir, `${code}.png`), encodePng(sheetW, sheetH, sheet.data));
  writeFileSync(
    resolve(outDir, `${code}.json`),
    `${JSON.stringify(
      {
        code,
        frameSize: [FRAME_SIZE_160, FRAME_SIZE_160],
        anchor: [AX, AY],
        renderScale: RENDER_SCALE_160,
        actions: actionsMeta,
      },
      null,
      2,
    )}\n`,
  );
}
