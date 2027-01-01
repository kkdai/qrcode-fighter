import { STAGE_MAX_Z } from '../sim/index.ts';

export const STAGE_LOGICAL_W = 800;
export const STAGE_LOGICAL_H = 450;
export const STAGE_FLOOR_Y = 230;

export const LAYER_PAD_X = 160;
export const LAYER_PAD_TOP = 60;
export const LAYER_PAD_BOTTOM = 60;
export const LAYER_SPAN_W = STAGE_LOGICAL_W + LAYER_PAD_X * 2; // 1120

export const PARALLAX_FACTORS = {
  sky: 0.25,
  far: 0.55,
  near: 0.85,
  ground: 1.0,
  foreground: 1.15,
} as const;

export type StageRenderContext = {
  camX: number;
  camY: number;
  camZoom: number;
  resScale: number;
  animTimeMs: number;
  reducedMotion: boolean;
  /** Remaining ms of spectator small-hop reaction after a heavy/knockdown hit */
  crowdJumpMs: number;
  /** Remaining ms of spectator KO cheer (~1500ms) after KO */
  crowdCheerMs: number;
};

export type CanvasResolution = {
  width: number;
  height: number;
  scale: number;
};

/**
 * Computes HiDPI canvas backing resolution clamped to [800, 1600] width
 * while keeping the exact 16:9 aspect ratio (800x450 logical coordinates).
 */
export function computeCanvasResolution(
  cssWidth: number,
  dpr: number,
  degraded: boolean,
): CanvasResolution {
  if (degraded) {
    return { width: STAGE_LOGICAL_W, height: STAGE_LOGICAL_H, scale: 1 };
  }
  const safeCss = Number.isFinite(cssWidth) && cssWidth > 0 ? cssWidth : STAGE_LOGICAL_W;
  const safeDpr = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  const width = Math.max(
    STAGE_LOGICAL_W,
    Math.min(1600, Math.round(safeCss * safeDpr)),
  );
  const height = Math.round((width * STAGE_LOGICAL_H) / STAGE_LOGICAL_W);
  return { width, height, scale: width / STAGE_LOGICAL_W };
}

/**
 * Computes world-space parallax offset for a layer rendered inside the camera transform.
 * factor = 1.0 (ground) yields (0, 0). reducedMotion always yields (0, 0).
 */
export function computeLayerOffset(
  factor: number,
  camX: number,
  camY: number,
  reducedMotion: boolean,
  verticalScale = 0,
): { dx: number; dy: number } {
  if (reducedMotion || factor === 1) {
    return { dx: 0, dy: 0 };
  }
  const dx = (1 - factor) * (camX - STAGE_LOGICAL_W / 2);
  const dy = (1 - factor) * (camY - STAGE_LOGICAL_H / 2) * verticalScale;
  return { dx, dy };
}

/**
 * Verifies that a layer spanning [layerMinX, layerMaxX] with parallax offset `dx`
 * completely covers the visible world X interval [viewMinX, viewMaxX].
 */
export function doesLayerCoverX(
  factor: number,
  zoom: number,
  camX: number,
  reducedMotion: boolean,
  shakePadPx = 14,
): boolean {
  const halfW = STAGE_LOGICAL_W / (2 * Math.max(1, zoom));
  const viewMin = camX - halfW - shakePadPx / Math.max(1, zoom);
  const viewMax = camX + halfW + shakePadPx / Math.max(1, zoom);
  const { dx } = computeLayerOffset(factor, camX, STAGE_LOGICAL_H / 2, reducedMotion);
  const layerMin = -LAYER_PAD_X + dx;
  const layerMax = STAGE_LOGICAL_W + LAYER_PAD_X + dx;
  return layerMin <= viewMin && layerMax >= viewMax;
}

export const AUTO_DEGRADE_THRESHOLD_MS = 22;
export const AUTO_DEGRADE_SUSTAIN_MS = 2000;
export const BACKGROUND_SPIKE_MS = 120;

/**
 * Tracks real frame intervals to automatically step HiDPI down to 800x450
 * when average frame interval exceeds 22ms continuously for ~2 seconds.
 * Long spikes from background tabs (> 120ms) are ignored. Once degraded,
 * stays degraded for the remainder of the match until reset().
 */
export class FrameRateMonitor {
  private degraded = false;
  private slowElapsedMs = 0;
  private windowSumMs = 0;
  private windowFrames = 0;

  isDegraded(): boolean {
    return this.degraded;
  }

  reset(): void {
    this.degraded = false;
    this.slowElapsedMs = 0;
    this.windowSumMs = 0;
    this.windowFrames = 0;
  }

  /** Call when tab becomes hidden/resumed so background pauses never trigger degrade. */
  onVisibilityBreak(): void {
    this.slowElapsedMs = 0;
    this.windowSumMs = 0;
    this.windowFrames = 0;
  }

  /** Records a frame interval in ms. Returns true on the exact frame it transitions to degraded. */
  recordFrame(dtMs: number): boolean {
    if (this.degraded) return false;
    if (!Number.isFinite(dtMs) || dtMs <= 0 || dtMs > BACKGROUND_SPIKE_MS) {
      return false;
    }

    this.windowSumMs += dtMs;
    this.windowFrames += 1;

    if (this.windowSumMs >= 250) {
      const avg = this.windowSumMs / this.windowFrames;
      if (avg > AUTO_DEGRADE_THRESHOLD_MS) {
        this.slowElapsedMs += this.windowSumMs;
        if (this.slowElapsedMs >= AUTO_DEGRADE_SUSTAIN_MS) {
          this.degraded = true;
          return true;
        }
      } else {
        this.slowElapsedMs = 0;
      }
      this.windowSumMs = 0;
      this.windowFrames = 0;
    }
    return false;
  }
}

const STALL_LAMP_WORLD_X = [10500, 29000, 48500, 68500] as const;

/**
 * Computes warm stall-lamp rim-light alpha for a fighter based on proximity to
 * the back-lane night-market stall lamps. Capped strictly at 0.35.
 */
export function computeWarmRimAlpha(worldX: number, worldZ: number): number {
  let minDx = Infinity;
  for (const lx of STALL_LAMP_WORLD_X) {
    const d = Math.abs(worldX - lx);
    if (d < minDx) minDx = d;
  }
  const xFactor = Math.max(0, 1 - minDx / 16000);
  const zRatio = Math.max(0, Math.min(1, worldZ / STAGE_MAX_Z));
  const zFactor = 1 - zRatio * 0.55;
  const alpha = 0.08 + (0.14 + 0.13 * xFactor) * zFactor;
  return Math.max(0.08, Math.min(0.35, alpha));
}

// ---------------------------------------------------------------------------
// Pre-cached HiDPI layers & crowd/vendor/FX sprite atlases
// ---------------------------------------------------------------------------

const CROWD_CELL_W = 36;
const CROWD_CELL_H = 74;
const CROWD_TYPES = 8;
const CROWD_POSES = 3; // 0: stand, 1: jump, 2: cheer

const VENDOR_CELL_W = 48;
const VENDOR_CELL_H = 44;
const VENDOR_TYPES = 4;
const VENDOR_FRAMES = 2;

const FG_TOP_Y = 414;
const FG_H = STAGE_LOGICAL_H - FG_TOP_Y; // 36px strip at bottom edge

type StageLayerCache = {
  scaleKey: number;
  sky: HTMLCanvasElement;
  far: HTMLCanvasElement;
  near: HTMLCanvasElement;
  ground: HTMLCanvasElement;
  foreground: HTMLCanvasElement;
  lanternRed: HTMLCanvasElement;
  lanternAmber: HTMLCanvasElement;
  steamPuff: HTMLCanvasElement;
  crowdAtlas: HTMLCanvasElement;
  vendorAtlas: HTMLCanvasElement;
};

let layerCache: StageLayerCache | null = null;

function createHiDpiCanvas(
  logicalW: number,
  logicalH: number,
  scale: number,
  opaque = false,
): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(logicalW * scale));
  canvas.height = Math.max(1, Math.round(logicalH * scale));
  const ctx = canvas.getContext('2d', opaque ? { alpha: false } : undefined);
  if (!ctx) return null;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  return { canvas, ctx };
}

function drawVerticalSign(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  bg: string,
  border: string,
  textColor: string,
  glowColor: string,
  chars: readonly string[],
): void {
  ctx.save();
  // Soft layered neon outer glow
  const cx = x + w / 2;
  const cy = y + h / 2;
  const r = Math.max(w, h) * 0.95;
  const glow = ctx.createRadialGradient(cx, cy, 4, cx, cy, r);
  glow.addColorStop(0, glowColor);
  glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(cx - r, cy - r, r * 2, r * 2);

  ctx.fillStyle = border;
  ctx.globalAlpha = 0.28;
  ctx.fillRect(x - 3, y - 3, w + 6, h + 6);
  ctx.globalAlpha = 1;

  ctx.fillStyle = bg;
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = border;
  ctx.lineWidth = 1.6;
  ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);

  ctx.fillStyle = textColor;
  ctx.font = 'bold 12px "Noto Sans TC", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const step = h / (chars.length + 0.5);
  for (let i = 0; i < chars.length; i += 1) {
    ctx.fillText(chars[i]!, x + w / 2, y + step * (i + 0.75));
  }
  ctx.restore();
}

type StallFoodKind = 'skewer' | 'steak' | 'omelette' | 'papaya' | 'side';

function drawStallFoodProps(
  ctx: CanvasRenderingContext2D,
  x: number,
  w: number,
  counterTop: number,
  foodKind: StallFoodKind,
): void {
  const y = counterTop;
  if (foodKind === 'skewer') {
    // Charcoal grill trough with glowing orange embers & skewers
    ctx.fillStyle = '#242730';
    ctx.fillRect(x + 14, y - 6, 42, 6);
    ctx.fillStyle = '#e8682c';
    ctx.fillRect(x + 17, y - 4, 36, 2.5);
    ctx.fillStyle = '#ffbe55';
    ctx.fillRect(x + 22, y - 4, 10, 1.5);
    ctx.fillRect(x + 38, y - 4, 9, 1.5);
    // Lined-up skewers
    ctx.fillStyle = '#9c522d';
    for (let i = 0; i < 6; i += 1) {
      ctx.fillRect(x + 18 + i * 6, y - 7.5, 4, 2.5);
    }
    // Sauce jar & tray on right
    ctx.fillStyle = '#c88c4b';
    ctx.fillRect(x + w - 34, y - 6, 16, 6);
    ctx.fillStyle = '#9c342c';
    ctx.fillRect(x + w - 22, y - 10, 5, 10);
  } else if (foodKind === 'steak') {
    // Wide dark iron griddle + sizzling steaks & sauce bottles
    ctx.fillStyle = '#1d2028';
    ctx.fillRect(x + 14, y - 5, 52, 5);
    ctx.fillStyle = '#5a2d1e';
    ctx.fillRect(x + 20, y - 7, 14, 3);
    ctx.fillRect(x + 40, y - 7, 14, 3);
    ctx.fillStyle = '#e6c255';
    ctx.fillRect(x + 56, y - 6, 6, 2); // egg/noodles
    // Ketchup & black-pepper bottles
    ctx.fillStyle = '#c94138';
    ctx.fillRect(x + w - 36, y - 11, 5, 11);
    ctx.fillStyle = '#d4a648';
    ctx.fillRect(x + w - 28, y - 10, 5, 10);
    ctx.fillStyle = '#cfd6e2';
    ctx.fillRect(x + w - 20, y - 8, 6, 8);
  } else if (foodKind === 'omelette') {
    // Wide round flat iron pan with golden oyster omelette & greens
    ctx.fillStyle = '#262a34';
    ctx.fillRect(x + 16, y - 5, 48, 5);
    ctx.fillStyle = '#dfaa46';
    ctx.fillRect(x + 22, y - 7, 18, 3);
    ctx.fillRect(x + 44, y - 7, 14, 3);
    ctx.fillStyle = '#4e8a4a';
    ctx.fillRect(x + 25, y - 8, 6, 2);
    ctx.fillRect(x + 47, y - 8, 5, 2);
    // Red sweet chili sauce pot & ladle
    ctx.fillStyle = '#d14b3c';
    ctx.fillRect(x + w - 32, y - 8, 12, 8);
    ctx.fillStyle = '#c8d0de';
    ctx.fillRect(x + w - 18, y - 7, 8, 7);
  } else if (foodKind === 'papaya') {
    // Glowing blender with bright orange papaya milk + stacked cups + fruit basket
    ctx.fillStyle = '#c6d4e0';
    ctx.fillRect(x + 18, y - 16, 10, 11);
    ctx.fillStyle = '#f59842';
    ctx.fillRect(x + 19.5, y - 13, 7, 7);
    ctx.fillStyle = '#333b4a';
    ctx.fillRect(x + 17, y - 5, 12, 5);
    // Second blender
    ctx.fillStyle = '#c6d4e0';
    ctx.fillRect(x + 33, y - 15, 9, 10);
    ctx.fillStyle = '#f2c864';
    ctx.fillRect(x + 34.5, y - 12, 6, 6);
    ctx.fillStyle = '#333b4a';
    ctx.fillRect(x + 32, y - 5, 11, 5);
    // Stacked plastic cups + papaya fruit pile
    ctx.fillStyle = '#e8edf5';
    ctx.fillRect(x + w - 42, y - 11, 6, 11);
    ctx.fillRect(x + w - 34, y - 9, 6, 9);
    ctx.fillStyle = '#e07a32';
    ctx.beginPath();
    ctx.arc(x + w - 20, y - 4, 4, 0, Math.PI * 2);
    ctx.arc(x + w - 13, y - 4, 4, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // Side overscan stall warm trays
    ctx.fillStyle = '#b87e42';
    ctx.fillRect(x + 18, y - 6, 26, 6);
    ctx.fillStyle = '#cfd6e2';
    ctx.fillRect(x + w - 34, y - 8, 14, 8);
  }
}

function drawStall(
  ctx: CanvasRenderingContext2D,
  x: number,
  w: number,
  stripeA: string,
  stripeB: string,
  signText: string,
  warmCore: string,
  warmMid: string,
  foodKind: StallFoodKind,
): void {
  const awningTop = 166;
  const awningH = 18;
  const counterTop = 204;
  // Extend +6px past FLOOR_TOP_Y so near-stall base NEVER shows a seam with the ground
  const baseBottom = STAGE_FLOOR_Y + 6;
  const counterH = baseBottom - counterTop;

  // Bright warm lit stall interior concentrated in y = 184..204 (keeps fighter zone high-contrast)
  ctx.fillStyle = '#1e1c24';
  ctx.fillRect(x + 4, awningTop + awningH, w - 8, counterTop - (awningTop + awningH));

  const lampGrad = ctx.createRadialGradient(
    x + w / 2,
    awningTop + awningH + 5,
    3,
    x + w / 2,
    awningTop + awningH + 10,
    w * 0.56,
  );
  lampGrad.addColorStop(0, warmCore);
  lampGrad.addColorStop(0.45, warmMid);
  lampGrad.addColorStop(1, 'rgba(26, 24, 34, 0.08)');
  ctx.fillStyle = lampGrad;
  ctx.fillRect(x + 4, awningTop + awningH, w - 8, counterTop - (awningTop + awningH));

  // Two warm glowing tungsten bulbs hanging under awning
  for (const bx of [x + w * 0.34, x + w * 0.66]) {
    ctx.fillStyle = 'rgba(255, 224, 150, 0.45)';
    ctx.beginPath();
    ctx.arc(bx, awningTop + awningH + 4, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff5d6';
    ctx.fillRect(bx - 2, awningTop + awningH + 2, 4, 4);
  }

  // Support poles
  ctx.fillStyle = '#313a4d';
  ctx.fillRect(x + 3, awningTop + awningH, 4, baseBottom - (awningTop + awningH));
  ctx.fillRect(x + w - 7, awningTop + awningH, 4, baseBottom - (awningTop + awningH));

  // Countertop food props (skewers, steak griddle, oyster omelette, papaya blender)
  drawStallFoodProps(ctx, x, w, counterTop, foodKind);

  // Striped awning with scalloped lower edge
  const stripeW = 12;
  const numStripes = Math.ceil(w / stripeW);
  for (let i = 0; i < numStripes; i += 1) {
    const sx = x + i * stripeW;
    const sw = Math.min(stripeW, x + w - sx);
    ctx.fillStyle = i % 2 === 0 ? stripeA : stripeB;
    ctx.fillRect(sx, awningTop, sw, awningH);
    ctx.beginPath();
    ctx.arc(sx + sw / 2, awningTop + awningH, sw / 2, 0, Math.PI);
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(0, 0, 0, 0.25)';
  ctx.fillRect(x, awningTop, w, 3);

  // Illuminated stall header banner
  ctx.fillStyle = '#242c3e';
  ctx.fillRect(x + w * 0.18, awningTop - 14, w * 0.64, 14);
  ctx.strokeStyle = '#7c889e';
  ctx.lineWidth = 1;
  ctx.strokeRect(x + w * 0.18, awningTop - 14, w * 0.64, 14);
  ctx.fillStyle = '#f2dfb8';
  ctx.font = 'bold 10px "Noto Sans TC", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(signText, x + w / 2, awningTop - 7);

  // Wooden stall counter + warm top lip + wheels
  ctx.fillStyle = '#382c26';
  ctx.fillRect(x + 2, counterTop, w - 4, counterH);
  ctx.fillStyle = '#5c493e';
  ctx.fillRect(x, counterTop, w, 4);
  ctx.fillStyle = '#261d19';
  ctx.fillRect(x + 6, counterTop + 8, w - 12, counterH - 14);
  ctx.fillStyle = '#12151d';
  ctx.beginPath();
  ctx.arc(x + 14, STAGE_FLOOR_Y - 1, 5, Math.PI, 0);
  ctx.arc(x + w - 14, STAGE_FLOOR_Y - 1, 5, Math.PI, 0);
  ctx.fill();
}

function buildSkyLayer(scale: number): HTMLCanvasElement {
  const topY = -30;
  const h = STAGE_FLOOR_Y - topY + 4; // covers y = -30..234
  const built = createHiDpiCanvas(LAYER_SPAN_W, h, scale, true);
  if (!built) return document.createElement('canvas');
  const { canvas, ctx } = built;

  ctx.translate(LAYER_PAD_X, -topY);

  const skyGrad = ctx.createLinearGradient(0, topY, 0, STAGE_FLOOR_Y + 4);
  skyGrad.addColorStop(0, '#090e1c');
  skyGrad.addColorStop(0.55, '#131b31');
  skyGrad.addColorStop(1, '#20263f');
  ctx.fillStyle = skyGrad;
  ctx.fillRect(-LAYER_PAD_X, topY, LAYER_SPAN_W, h);

  // Subtle stars across overscanned sky
  const stars = [
    [-110, 22], [-42, 46], [28, 18], [86, 36], [154, 16], [226, 42],
    [308, 24], [392, 14], [472, 32], [556, 20], [638, 44], [724, 26],
    [792, 48], [864, 20], [924, 38],
  ] as const;
  ctx.fillStyle = 'rgba(226, 232, 240, 0.34)';
  for (const [sx, sy] of stars) {
    ctx.fillRect(sx, sy, 2, 2);
  }

  // Soft crescent moon glow
  const moonGrad = ctx.createRadialGradient(640, 52, 6, 640, 52, 54);
  moonGrad.addColorStop(0, 'rgba(240, 232, 202, 0.28)');
  moonGrad.addColorStop(1, 'rgba(240, 232, 202, 0)');
  ctx.fillStyle = moonGrad;
  ctx.beginPath();
  ctx.arc(640, 52, 54, 0, Math.PI * 2);
  ctx.fill();

  // Distant Taiwan apartment silhouettes + rooftop water towers
  const buildings = [
    { x: -160, w: 84, h: 126 },
    { x: -80, w: 86, h: 138 },
    { x: 0, w: 72, h: 120 },
    { x: 68, w: 84, h: 142 },
    { x: 148, w: 66, h: 108 },
    { x: 210, w: 94, h: 132 },
    { x: 300, w: 76, h: 112 },
    { x: 372, w: 88, h: 138 },
    { x: 456, w: 74, h: 116 },
    { x: 526, w: 92, h: 145 },
    { x: 614, w: 78, h: 118 },
    { x: 688, w: 112, h: 134 },
    { x: 796, w: 84, h: 124 },
    { x: 876, w: 88, h: 138 },
  ];
  for (let i = 0; i < buildings.length; i += 1) {
    const b = buildings[i]!;
    const bTop = STAGE_FLOOR_Y - b.h;
    ctx.fillStyle = i % 2 === 0 ? '#111728' : '#161d31';
    ctx.fillRect(b.x, bTop, b.w, b.h + 10);
    if (i % 3 === 1) {
      ctx.fillStyle = '#1c253b';
      ctx.fillRect(b.x + 16, bTop - 12, 10, 12);
      ctx.fillRect(b.x + 18, bTop - 15, 6, 3);
    }
    ctx.fillStyle = 'rgba(232, 202, 134, 0.17)';
    for (let wy = bTop + 12; wy < 158; wy += 16) {
      for (let wx = b.x + 10; wx < b.x + b.w - 12; wx += 18) {
        if ((wx + wy + i * 7) % 3 !== 0) {
          ctx.fillRect(wx, wy, 7, 9);
        }
      }
    }
  }

  return canvas;
}

function buildFarLayer(scale: number): HTMLCanvasElement {
  const topY = 104;
  const h = 132; // covers y = 104..236
  const built = createHiDpiCanvas(LAYER_SPAN_W, h, scale);
  if (!built) return document.createElement('canvas');
  const { canvas, ctx } = built;
  ctx.translate(LAYER_PAD_X, -topY);

  // Deeper night-market alley: lit mini-stalls & distant silhouettes positioned cleanly
  // to peek through the gaps between the near stalls, giving unmistakable depth!
  const farStalls = [
    { x: -135, w: 72, roof: '#462b34', glow: 'rgba(248, 178, 92, 0.36)' },
    { x: -24, w: 80, roof: '#2a4152', glow: 'rgba(130, 205, 225, 0.30)' },
    { x: 158, w: 78, roof: '#523428', glow: 'rgba(250, 182, 95, 0.38)' },
    { x: 336, w: 82, roof: '#4c2c38', glow: 'rgba(245, 165, 102, 0.38)' },
    { x: 522, w: 84, roof: '#2b4a40', glow: 'rgba(165, 222, 178, 0.32)' },
    { x: 718, w: 84, roof: '#52342c', glow: 'rgba(250, 176, 96, 0.38)' },
    { x: 868, w: 76, roof: '#343c54', glow: 'rgba(225, 180, 115, 0.32)' },
  ];

  for (const fs of farStalls) {
    const sy = 158;
    // Stall recess
    ctx.fillStyle = '#151b2b';
    ctx.fillRect(fs.x, sy, fs.w, STAGE_FLOOR_Y + 4 - sy);
    // Warm lit interior visible through front stall gaps
    const g = ctx.createRadialGradient(
      fs.x + fs.w / 2,
      sy + 18,
      3,
      fs.x + fs.w / 2,
      sy + 24,
      fs.w * 0.55,
    );
    g.addColorStop(0, fs.glow);
    g.addColorStop(1, 'rgba(20, 26, 40, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(fs.x + 3, sy + 9, fs.w - 6, 44);
    // Tiny hanging bulb
    ctx.fillStyle = '#f8e0a8';
    ctx.fillRect(fs.x + fs.w / 2 - 1.5, sy + 11, 3, 3);
    // Far awning
    ctx.fillStyle = fs.roof;
    ctx.fillRect(fs.x - 2, sy, fs.w + 4, 10);
    // Far counter
    ctx.fillStyle = '#252126';
    ctx.fillRect(fs.x + 2, sy + 38, fs.w - 4, STAGE_FLOOR_Y + 4 - (sy + 38));
    // Distant tiny people silhouettes walking past far lane
    ctx.fillStyle = '#0e1320';
    for (const px of [fs.x + 14, fs.x + fs.w - 18]) {
      ctx.fillRect(px - 3, sy + 28, 6, 20);
      ctx.beginPath();
      ctx.arc(px, sy + 25, 2.8, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  return canvas;
}

function buildNearLayer(scale: number): HTMLCanvasElement {
  const topY = 100;
  const h = 138; // covers y = 100..238
  const built = createHiDpiCanvas(LAYER_SPAN_W, h, scale);
  if (!built) return document.createElement('canvas');
  const { canvas, ctx } = built;
  ctx.translate(LAYER_PAD_X, -topY);

  // Vertical neon signs with soft outer glow
  drawVerticalSign(ctx, -130, 114, 22, 54, '#241a28', '#8d649e', '#e2cef0', 'rgba(160, 110, 195, 0.28)', ['麻', '糬']);
  drawVerticalSign(ctx, 14, 114, 22, 56, '#2b1822', '#c85862', '#f7cfc8', 'rgba(225, 95, 105, 0.30)', ['夜', '市', '口']);
  drawVerticalSign(ctx, 184, 108, 22, 52, '#1a2733', '#529db5', '#ccf0fa', 'rgba(85, 185, 215, 0.28)', ['鐵', '板']);
  drawVerticalSign(ctx, 368, 104, 24, 54, '#2b2016', '#c88f46', '#fae2b0', 'rgba(235, 168, 76, 0.30)', ['滷', '味']);
  drawVerticalSign(ctx, 560, 108, 22, 52, '#1f2b24', '#55a67a', '#ccf5dc', 'rgba(90, 195, 138, 0.28)', ['珍', '珠']);
  drawVerticalSign(ctx, 762, 114, 22, 56, '#2b1a1c', '#c8624c', '#fad0c2', 'rgba(232, 108, 82, 0.30)', ['香', '雞', '排']);
  drawVerticalSign(ctx, 922, 114, 22, 54, '#1b2630', '#588eaa', '#cce8f8', 'rgba(95, 165, 205, 0.26)', ['豆', '花']);

  // Bright warm stalls across overscanned [-160..960]
  drawStall(ctx, -118, 124, '#66402e', '#8c8276', '鹽酥雞', 'rgba(255, 196, 108, 0.56)', 'rgba(240, 148, 66, 0.22)', 'side');
  drawStall(ctx, 48, 128, '#743339', '#92867a', '炭烤串燒', 'rgba(255, 198, 104, 0.62)', 'rgba(245, 146, 62, 0.24)', 'skewer');
  drawStall(ctx, 212, 136, '#2e5869', '#92897e', '鐵板牛排', 'rgba(255, 212, 128, 0.60)', 'rgba(242, 168, 82, 0.24)', 'steak');
  drawStall(ctx, 396, 134, '#704a2a', '#948878', '蚵仔煎', 'rgba(255, 198, 108, 0.62)', 'rgba(245, 152, 66, 0.24)', 'omelette');
  drawStall(ctx, 588, 140, '#315c4a', '#92897b', '木瓜牛乳', 'rgba(225, 240, 182, 0.52)', 'rgba(182, 218, 146, 0.20)', 'papaya');
  drawStall(ctx, 790, 126, '#643746', '#8c8178', '愛玉冰', 'rgba(248, 200, 128, 0.52)', 'rgba(225, 158, 88, 0.20)', 'side');

  return canvas;
}

function drawIrregularPuddle(
  ctx: CanvasRenderingContext2D,
  points: readonly (readonly [number, number])[],
  reflections: readonly { x: number; w: number; color: string }[],
): void {
  if (points.length < 3) return;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [px, py] of points) {
    if (px < minX) minX = px;
    if (px > maxX) maxX = px;
    if (py < minY) minY = py;
    if (py > maxY) maxY = py;
  }

  ctx.save();
  ctx.beginPath();
  const last = points[points.length - 1]!;
  const first = points[0]!;
  ctx.moveTo((last[0] + first[0]) / 2, (last[1] + first[1]) / 2);
  for (let i = 0; i < points.length; i += 1) {
    const p0 = points[i]!;
    const p1 = points[(i + 1) % points.length]!;
    ctx.quadraticCurveTo(p0[0], p0[1], (p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2);
  }
  ctx.closePath();

  // Slightly brighter wet mirror sheen than surrounding asphalt (organic puddle, soft edge)
  ctx.fillStyle = 'rgba(52, 64, 88, 0.38)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(148, 168, 204, 0.08)';
  ctx.lineWidth = 1;
  ctx.stroke();

  // Clipped soft vertical stretched reflections of lanterns & neon signs inside the puddle
  ctx.clip();
  for (const r of reflections) {
    const g = ctx.createRadialGradient(
      r.x,
      (minY + maxY) / 2,
      2,
      r.x,
      (minY + maxY) / 2,
      r.w * 0.85,
    );
    g.addColorStop(0, r.color);
    g.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(r.x - r.w, minY, r.w * 2, maxY - minY);
  }
  ctx.restore();
}

function buildGroundLayer(scale: number): HTMLCanvasElement {
  const topY = STAGE_FLOOR_Y - 2;
  const h = STAGE_LOGICAL_H - topY + 24; // covers y = 228..474
  const built = createHiDpiCanvas(LAYER_SPAN_W, h, scale, true);
  if (!built) return document.createElement('canvas');
  const { canvas, ctx } = built;
  ctx.translate(LAYER_PAD_X, -topY);

  // Asphalt street gradient
  const floorGrad = ctx.createLinearGradient(0, STAGE_FLOOR_Y, 0, STAGE_LOGICAL_H + 24);
  floorGrad.addColorStop(0, '#272b38');
  floorGrad.addColorStop(0.5, '#1f2330');
  floorGrad.addColorStop(1, '#161a25');
  ctx.fillStyle = floorGrad;
  ctx.fillRect(-LAYER_PAD_X, topY, LAYER_SPAN_W, h);

  // Curb & muted yellow lane stripe along back edge
  ctx.fillStyle = '#3d4559';
  ctx.fillRect(-LAYER_PAD_X, STAGE_FLOOR_Y, LAYER_SPAN_W, 4);
  ctx.fillStyle = 'rgba(202, 170, 82, 0.30)';
  ctx.fillRect(-LAYER_PAD_X, STAGE_FLOOR_Y + 6, LAYER_SPAN_W, 2);

  // Soft vertical stretched color reflections from stalls & neon signs (brightest near curb, fading forward)
  const verticalReflections = [
    { x: -55, w: 88, len: 130, col0: 'rgba(245, 165, 82, 0.14)', col1: 'rgba(245, 165, 82, 0)' },
    { x: 24, w: 42, len: 120, col0: 'rgba(225, 92, 102, 0.14)', col1: 'rgba(225, 92, 102, 0)' },
    { x: 112, w: 110, len: 155, col0: 'rgba(250, 176, 86, 0.18)', col1: 'rgba(250, 176, 86, 0)' },
    { x: 194, w: 48, len: 135, col0: 'rgba(88, 190, 218, 0.15)', col1: 'rgba(88, 190, 218, 0)' },
    { x: 280, w: 116, len: 160, col0: 'rgba(250, 192, 106, 0.17)', col1: 'rgba(250, 192, 106, 0)' },
    { x: 380, w: 50, len: 145, col0: 'rgba(240, 172, 78, 0.15)', col1: 'rgba(240, 172, 78, 0)' },
    { x: 462, w: 112, len: 155, col0: 'rgba(250, 174, 88, 0.18)', col1: 'rgba(250, 174, 88, 0)' },
    { x: 570, w: 48, len: 135, col0: 'rgba(92, 198, 142, 0.15)', col1: 'rgba(92, 198, 142, 0)' },
    { x: 658, w: 116, len: 150, col0: 'rgba(210, 232, 158, 0.14)', col1: 'rgba(210, 232, 158, 0)' },
    { x: 772, w: 46, len: 125, col0: 'rgba(232, 108, 82, 0.14)', col1: 'rgba(232, 108, 82, 0)' },
    { x: 852, w: 96, len: 130, col0: 'rgba(242, 176, 98, 0.14)', col1: 'rgba(242, 176, 98, 0)' },
  ];
  for (const vr of verticalReflections) {
    // Soft feathered elliptical vertical pool (no hard rectangular side edges!)
    ctx.save();
    ctx.translate(vr.x, STAGE_FLOOR_Y + 4);
    ctx.scale(1, vr.len / (vr.w * 0.65));
    const rad = vr.w * 0.65;
    const g = ctx.createRadialGradient(0, 4, 4, 0, 14, rad);
    g.addColorStop(0, vr.col0);
    g.addColorStop(0.55, vr.col0.replace(/0\.\d+\)$/, '0.07)'));
    g.addColorStop(1, vr.col1);
    ctx.fillStyle = g;
    ctx.fillRect(-rad, 0, rad * 2, rad * 1.4);
    ctx.restore();
  }

  // Perspective pavement grid lines
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.05)';
  ctx.lineWidth = 1;
  const hLines = [254, 284, 322, 368, 422];
  for (const hy of hLines) {
    ctx.beginPath();
    ctx.moveTo(-LAYER_PAD_X, hy);
    ctx.lineTo(STAGE_LOGICAL_W + LAYER_PAD_X, hy);
    ctx.stroke();
  }
  const vpX = STAGE_LOGICAL_W / 2;
  const vpY = 70;
  for (let bx = -240; bx <= STAGE_LOGICAL_W + 240; bx += 115) {
    const t = (STAGE_FLOOR_Y - vpY) / (STAGE_LOGICAL_H - vpY);
    const topX = vpX + (bx - vpX) * t;
    ctx.beginPath();
    ctx.moveTo(topX, STAGE_FLOOR_Y);
    ctx.lineTo(bx, STAGE_LOGICAL_H + 24);
    ctx.stroke();
  }

  // 5 distinct organic irregular puddles (brighter wet reflection pools, NOT dark shadow ovals!)
  drawIrregularPuddle(
    ctx,
    [[58, 290], [74, 282], [96, 285], [116, 279], [142, 286], [150, 294], [130, 302], [104, 298], [76, 303], [54, 296]],
    [
      { x: 96, w: 34, color: 'rgba(250, 184, 96, 0.28)' },
      { x: 128, w: 22, color: 'rgba(235, 118, 108, 0.22)' },
    ],
  );
  drawIrregularPuddle(
    ctx,
    [[202, 348], [224, 338], [248, 342], [272, 336], [296, 346], [292, 358], [264, 365], [238, 358], [212, 362], [194, 354]],
    [
      { x: 224, w: 28, color: 'rgba(102, 202, 228, 0.26)' },
      { x: 268, w: 36, color: 'rgba(250, 198, 116, 0.24)' },
    ],
  );
  drawIrregularPuddle(
    ctx,
    [[436, 274], [458, 266], [482, 270], [508, 266], [524, 276], [512, 286], [484, 284], [456, 288], [434, 281]],
    [
      { x: 472, w: 40, color: 'rgba(252, 184, 98, 0.28)' },
      { x: 504, w: 20, color: 'rgba(245, 214, 138, 0.22)' },
    ],
  );
  drawIrregularPuddle(
    ctx,
    [[536, 360], [562, 348], [592, 352], [626, 346], [652, 358], [642, 370], [608, 376], [574, 370], [546, 374], [528, 366]],
    [
      { x: 572, w: 32, color: 'rgba(104, 212, 156, 0.25)' },
      { x: 618, w: 34, color: 'rgba(220, 236, 168, 0.22)' },
    ],
  );
  drawIrregularPuddle(
    ctx,
    [[690, 288], [716, 278], [742, 282], [768, 279], [780, 290], [762, 300], [732, 297], [702, 302], [686, 294]],
    [
      { x: 722, w: 30, color: 'rgba(240, 196, 120, 0.24)' },
      { x: 758, w: 26, color: 'rgba(235, 118, 92, 0.24)' },
    ],
  );

  // Recessed iron manhole cover (flat, desaturated slate gray — never looks like a trap)
  ctx.save();
  ctx.translate(382, 316);
  ctx.fillStyle = '#1b202b';
  ctx.beginPath();
  ctx.ellipse(0, 0, 22, 8, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(130, 144, 168, 0.26)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.ellipse(0, 0, 19, 6.5, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-12, 0);
  ctx.lineTo(12, 0);
  ctx.moveTo(0, -4);
  ctx.lineTo(0, 4);
  ctx.stroke();
  ctx.restore();

  // Visible but unobtrusive muted paper scraps / receipts on pavement (never red/bright)
  const scraps = [
    [76, 366, 6, 3, 0.25], [156, 258, 5, 2.5, -0.3], [248, 396, 6, 3, 0.4],
    [324, 286, 5, 2.5, -0.2], [344, 384, 6, 2.5, 0.15], [428, 348, 5, 3, -0.35],
    [496, 392, 6, 2.5, 0.3], [526, 266, 5, 2.5, -0.25], [646, 304, 6, 3, 0.2],
    [682, 388, 5, 2.5, -0.4], [748, 342, 6, 3, 0.3], [18, 326, 5, 2.5, -0.15],
  ] as const;
  for (let i = 0; i < scraps.length; i += 1) {
    const [sx, sy, sw, sh, rot] = scraps[i]!;
    ctx.save();
    ctx.translate(sx, sy);
    ctx.rotate(rot);
    ctx.fillStyle = i % 2 === 0 ? 'rgba(154, 162, 178, 0.36)' : 'rgba(176, 164, 144, 0.34)';
    ctx.fillRect(-sw / 2, -sh / 2, sw, sh);
    ctx.restore();
  }

  return canvas;
}

function buildForegroundLayer(scale: number): HTMLCanvasElement {
  const built = createHiDpiCanvas(LAYER_SPAN_W, FG_H, scale);
  if (!built) return document.createElement('canvas');
  const { canvas, ctx } = built;
  ctx.translate(LAYER_PAD_X, -FG_TOP_Y);

  const edgeGrad = ctx.createLinearGradient(0, 432, 0, 450);
  edgeGrad.addColorStop(0, 'rgba(8, 11, 20, 0)');
  edgeGrad.addColorStop(1, 'rgba(8, 11, 20, 0.55)');
  ctx.fillStyle = edgeGrad;
  ctx.fillRect(-LAYER_PAD_X, 432, LAYER_SPAN_W, 18);

  ctx.fillStyle = '#0d111c';
  ctx.fillRect(-90, 422, 74, 28);
  ctx.fillRect(816, 422, 74, 28);

  return canvas;
}

function buildLanternSprite(scale: number, bodyColor: string): HTMLCanvasElement {
  const size = 68;
  const built = createHiDpiCanvas(size, size, scale);
  if (!built) return document.createElement('canvas');
  const { canvas, ctx } = built;
  const cx = size / 2;
  const cy = size / 2;

  // Warm radial halo + complete lantern body/caps/tassel baked into ONE sprite (1 drawImage per lantern!)
  const grad = ctx.createRadialGradient(cx, cy, 3, cx, cy, size / 2);
  grad.addColorStop(0, 'rgba(255, 172, 78, 0.44)');
  grad.addColorStop(0.45, 'rgba(245, 142, 64, 0.18)');
  grad.addColorStop(1, 'rgba(245, 142, 64, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  ctx.fillStyle = bodyColor;
  ctx.beginPath();
  ctx.ellipse(cx, cy, 6.5, 8.5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(255, 224, 150, 0.65)';
  ctx.beginPath();
  ctx.ellipse(cx - 1, cy - 1, 3, 4.5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#241c1b';
  ctx.fillRect(cx - 3, cy - 9, 6, 2);
  ctx.fillRect(cx - 3, cy + 7, 6, 2);
  ctx.fillStyle = '#d49a3f';
  ctx.fillRect(cx - 0.5, cy + 9, 1.5, 5);

  return canvas;
}

function buildSteamPuffSprite(scale: number): HTMLCanvasElement {
  const size = 44;
  const built = createHiDpiCanvas(size, size, scale);
  if (!built) return document.createElement('canvas');
  const { canvas, ctx } = built;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(242, 238, 228, 0.72)');
  grad.addColorStop(0.5, 'rgba(225, 224, 220, 0.34)');
  grad.addColorStop(1, 'rgba(225, 224, 220, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  return canvas;
}

type SpectatorArchetype = {
  height: number;
  shirt: string;
  pants: string;
  hair: string;
  kind: 'longHair' | 'capBoba' | 'ponytailTote' | 'backpack' | 'phone' | 'kid' | 'bag' | 'beanieDrink';
};

const SPECTATOR_ARCHETYPES: readonly SpectatorArchetype[] = [
  { height: 58, shirt: '#3a4b63', pants: '#232a38', hair: '#1d1b24', kind: 'longHair' },
  { height: 62, shirt: '#49563e', pants: '#282c2b', hair: '#231f20', kind: 'capBoba' },
  { height: 56, shirt: '#663c40', pants: '#262936', hair: '#241c1d', kind: 'ponytailTote' },
  { height: 61, shirt: '#5e4b39', pants: '#252933', hair: '#1e1b1f', kind: 'backpack' },
  { height: 57, shirt: '#3b5259', pants: '#232934', hair: '#1f1c26', kind: 'phone' },
  { height: 45, shirt: '#6e5738', pants: '#282e3b', hair: '#201c22', kind: 'kid' },
  { height: 60, shirt: '#425066', pants: '#242934', hair: '#1c1a22', kind: 'bag' },
  { height: 59, shirt: '#574050', pants: '#242733', hair: '#211c24', kind: 'beanieDrink' },
];

function drawSpectatorSprite(
  ctx: CanvasRenderingContext2D,
  arch: SpectatorArchetype,
  pose: 0 | 1 | 2, // 0=stand, 1=jump, 2=cheer
): void {
  // Foot baseline at y = 69, centered horizontally at x = 18 inside 36x74 cell
  const cx = 18;
  const footY = pose === 1 ? 62 : 69;
  const h = arch.height;
  const headR = arch.kind === 'kid' ? 5.2 : 5.8;
  const legH = Math.round(h * 0.42);
  const torsoH = Math.round(h * 0.34);
  const shoulderW = arch.kind === 'kid' ? 13 : 16;
  const hipY = footY - legH;
  const shoulderY = hipY - torsoH;
  const headY = shoulderY - headR - 1.5;

  // Backpack behind torso
  if (arch.kind === 'backpack') {
    ctx.fillStyle = '#3b302a';
    ctx.fillRect(cx - shoulderW / 2 - 4, shoulderY + 2, 5, torsoH - 2);
    ctx.fillStyle = '#6c5a4c';
    ctx.fillRect(cx - shoulderW / 2 - 3.5, shoulderY + 3, 2, 4);
  }

  // Legs & shoes
  ctx.fillStyle = arch.pants;
  if (pose === 1) {
    // Small hop: slight knee bend
    ctx.fillRect(cx - 5.5, hipY, 4.5, legH - 3);
    ctx.fillRect(cx + 1.5, hipY, 4.5, legH - 3);
  } else {
    ctx.fillRect(cx - 5, hipY, 4.2, legH - 2);
    ctx.fillRect(cx + 1, hipY, 4.2, legH - 2);
  }
  ctx.fillStyle = '#141720';
  ctx.fillRect(cx - 5.5, footY - 2.5, 5, 2.5);
  ctx.fillRect(cx + 1, footY - 2.5, 5, 2.5);

  // Torso (rounded shoulders, normal human silhouette)
  ctx.fillStyle = arch.shirt;
  ctx.fillRect(cx - shoulderW / 2, shoulderY + 2, shoulderW, torsoH - 1);
  ctx.beginPath();
  ctx.ellipse(cx, shoulderY + 2.5, shoulderW / 2, 3, 0, Math.PI, 0);
  ctx.fill();

  // Arms + accessories
  ctx.strokeStyle = arch.shirt;
  ctx.lineCap = 'round';
  ctx.lineWidth = arch.kind === 'kid' ? 3 : 3.5;

  if (pose === 2) {
    // Cheer: both arms raised high!
    ctx.beginPath();
    ctx.moveTo(cx - shoulderW / 2 + 1, shoulderY + 4);
    ctx.lineTo(cx - shoulderW / 2 - 4, shoulderY - 9);
    ctx.moveTo(cx + shoulderW / 2 - 1, shoulderY + 4);
    ctx.lineTo(cx + shoulderW / 2 + 4, shoulderY - 9);
    ctx.stroke();
    // Hands
    ctx.fillStyle = '#997a63';
    ctx.fillRect(cx - shoulderW / 2 - 5.5, shoulderY - 11.5, 3, 3);
    ctx.fillRect(cx + shoulderW / 2 + 2.5, shoulderY - 11.5, 3, 3);
  } else {
    // Natural arms at sides / holding item
    ctx.beginPath();
    ctx.moveTo(cx - shoulderW / 2 + 1, shoulderY + 4);
    ctx.lineTo(cx - shoulderW / 2 - 1.5, hipY + 1);
    ctx.moveTo(cx + shoulderW / 2 - 1, shoulderY + 4);
    if (arch.kind === 'capBoba' || arch.kind === 'beanieDrink' || arch.kind === 'phone') {
      ctx.lineTo(cx + shoulderW / 2 + 2.5, shoulderY + 9);
    } else {
      ctx.lineTo(cx + shoulderW / 2 + 1.5, hipY + 1);
    }
    ctx.stroke();

    // Accessories
    if (arch.kind === 'capBoba' || arch.kind === 'beanieDrink') {
      // Boba / hand-shaken drink cup + straw
      ctx.fillStyle = '#d4c3a3';
      ctx.fillRect(cx + shoulderW / 2 + 1, shoulderY + 5, 4.5, 6.5);
      ctx.fillStyle = '#241e1c';
      ctx.fillRect(cx + shoulderW / 2 + 2.8, shoulderY + 1.5, 1.2, 4);
    } else if (arch.kind === 'phone') {
      // Glowing smartphone held up
      ctx.fillStyle = '#bfe8ff';
      ctx.fillRect(cx + shoulderW / 2 + 1.5, shoulderY + 2, 3.2, 5.5);
      ctx.fillStyle = 'rgba(150, 220, 255, 0.28)';
      ctx.beginPath();
      ctx.arc(cx + shoulderW / 2 + 3, shoulderY + 4.5, 5, 0, Math.PI * 2);
      ctx.fill();
    } else if (arch.kind === 'ponytailTote' || arch.kind === 'bag') {
      // Tote / market bag in hand
      ctx.fillStyle = arch.kind === 'ponytailTote' ? '#8c7d6b' : '#7b8794';
      ctx.fillRect(cx - shoulderW / 2 - 4, hipY + 1, 6, 8);
    }
  }

  // Neck + darkened warm skin head
  ctx.fillStyle = '#8b6d57';
  ctx.fillRect(cx - 2, shoulderY - 2, 4, 3);
  ctx.fillStyle = '#9c7c64';
  ctx.beginPath();
  ctx.arc(cx, headY, headR, 0, Math.PI * 2);
  ctx.fill();

  // Hair / hats
  ctx.fillStyle = arch.hair;
  if (arch.kind === 'longHair') {
    ctx.beginPath();
    ctx.arc(cx, headY - 1, headR + 0.6, Math.PI, 0);
    ctx.fill();
    ctx.fillRect(cx - headR - 1, headY - 1, 3.5, 11);
    ctx.fillRect(cx + headR - 2.5, headY - 1, 3.5, 11);
  } else if (arch.kind === 'ponytailTote') {
    ctx.beginPath();
    ctx.arc(cx, headY - 1, headR + 0.4, Math.PI, 0);
    ctx.fill();
    ctx.fillRect(cx + headR - 1, headY - 2, 4, 8);
  } else if (arch.kind === 'capBoba' || arch.kind === 'kid') {
    ctx.fillStyle = arch.kind === 'kid' ? '#7a4b38' : '#323c4e';
    ctx.beginPath();
    ctx.arc(cx, headY - 1.5, headR + 0.5, Math.PI, 0);
    ctx.fill();
    ctx.fillRect(cx - headR, headY - 2, headR * 2 + 3.5, 2.2);
  } else if (arch.kind === 'beanieDrink') {
    ctx.fillStyle = '#6b4248';
    ctx.beginPath();
    ctx.arc(cx, headY - 2, headR + 0.5, Math.PI, 0);
    ctx.fill();
    ctx.fillRect(cx - headR - 0.5, headY - 2.5, (headR + 0.5) * 2, 2.5);
  } else {
    ctx.beginPath();
    ctx.arc(cx, headY - 1, headR + 0.4, Math.PI * 0.92, Math.PI * 0.08);
    ctx.fill();
  }

  // Warm stall-side rim highlight along top of head & shoulders
  ctx.fillStyle = 'rgba(255, 206, 134, 0.42)';
  ctx.fillRect(cx - headR * 0.65, headY - headR - 0.5, headR * 1.3, 1.5);
  ctx.fillRect(cx - shoulderW / 2 + 1, shoulderY + 0.5, shoulderW - 2, 1.4);
}

function buildCrowdAtlas(scale: number): HTMLCanvasElement {
  const built = createHiDpiCanvas(CROWD_CELL_W * CROWD_TYPES, CROWD_CELL_H * CROWD_POSES, scale);
  if (!built) return document.createElement('canvas');
  const { canvas, ctx } = built;

  for (let p = 0; p < CROWD_POSES; p += 1) {
    for (let t = 0; t < CROWD_TYPES; t += 1) {
      ctx.save();
      ctx.translate(t * CROWD_CELL_W, p * CROWD_CELL_H);
      drawSpectatorSprite(ctx, SPECTATOR_ARCHETYPES[t]!, p as 0 | 1 | 2);
      ctx.restore();
    }
  }
  return canvas;
}

function buildVendorAtlas(scale: number): HTMLCanvasElement {
  const built = createHiDpiCanvas(VENDOR_CELL_W * VENDOR_TYPES, VENDOR_CELL_H * VENDOR_FRAMES, scale);
  if (!built) return document.createElement('canvas');
  const { canvas, ctx } = built;

  const configs = [
    { shirt: '#4c3834', apron: '#262b38', hat: '#b84b44', prop: 'tongs' }, // 炭烤串燒
    { shirt: '#344757', apron: '#222630', hat: '#d2cfc6', prop: 'spatula' }, // 鐵板牛排
    { shirt: '#544634', apron: '#2c3532', hat: '#8c6239', prop: 'turner' }, // 蚵仔煎
    { shirt: '#365446', apron: '#d4cab6', hat: '#4f7d64', prop: 'cup' }, // 木瓜牛乳
  ] as const;

  for (let f = 0; f < VENDOR_FRAMES; f += 1) {
    for (let v = 0; v < VENDOR_TYPES; v += 1) {
      const cfg = configs[v]!;
      ctx.save();
      ctx.translate(v * VENDOR_CELL_W, f * VENDOR_CELL_H);
      const cx = 24;
      const baseY = 44;
      const bob = f === 1 ? -1.5 : 0;

      // Upper torso + apron
      ctx.fillStyle = cfg.shirt;
      ctx.fillRect(cx - 10, baseY - 22 + bob, 20, 22);
      ctx.fillStyle = cfg.apron;
      ctx.fillRect(cx - 7, baseY - 19 + bob, 14, 19);
      ctx.fillRect(cx - 5, baseY - 22 + bob, 2, 4);
      ctx.fillRect(cx + 3, baseY - 22 + bob, 2, 4);

      // Head + vendor cap/headband
      ctx.fillStyle = '#a88469';
      ctx.beginPath();
      ctx.arc(cx, baseY - 27 + bob, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = cfg.hat;
      ctx.fillRect(cx - 6.5, baseY - 32 + bob, 13, 3.5);
      ctx.fillRect(cx - 5, baseY - 35 + bob, 10, 3.5);

      // Working arms + utensil motion between frame 0 and frame 1
      ctx.strokeStyle = '#a88469';
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      const handY = f === 0 ? baseY - 9 : baseY - 13;
      ctx.beginPath();
      ctx.moveTo(cx - 9, baseY - 16 + bob);
      ctx.lineTo(cx - 13, handY);
      ctx.moveTo(cx + 9, baseY - 16 + bob);
      ctx.lineTo(cx + 13, f === 0 ? baseY - 12 : baseY - 8);
      ctx.stroke();

      // Utensil / cup in hand
      if (cfg.prop === 'cup') {
        ctx.fillStyle = '#f5a64c';
        ctx.fillRect(cx + 11, (f === 0 ? baseY - 16 : baseY - 12), 5, 6);
      } else {
        ctx.fillStyle = '#cfd8e6';
        ctx.fillRect(cx - 17, handY - 1, 7, 2);
      }

      // Warm overhead bulb rim on vendor cap/shoulders
      ctx.fillStyle = 'rgba(255, 224, 152, 0.5)';
      ctx.fillRect(cx - 4.5, baseY - 35 + bob, 9, 1.5);
      ctx.restore();
    }
  }
  return canvas;
}

function ensureLayerCache(resScale: number): StageLayerCache | null {
  if (typeof document === 'undefined') return null;
  const safeScale = Math.max(1, Math.min(2, resScale));
  const scaleKey = Math.round(safeScale * 100) / 100;
  if (layerCache && layerCache.scaleKey === scaleKey) {
    return layerCache;
  }
  layerCache = {
    scaleKey,
    sky: buildSkyLayer(scaleKey),
    far: buildFarLayer(scaleKey),
    near: buildNearLayer(scaleKey),
    ground: buildGroundLayer(scaleKey),
    foreground: buildForegroundLayer(scaleKey),
    lanternRed: buildLanternSprite(scaleKey, '#b83c36'),
    lanternAmber: buildLanternSprite(scaleKey, '#c96f2e'),
    steamPuff: buildSteamPuffSprite(scaleKey),
    crowdAtlas: buildCrowdAtlas(scaleKey),
    vendorAtlas: buildVendorAtlas(scaleKey),
  };
  return layerCache;
}

// ---------------------------------------------------------------------------
// Dynamic lightweight ambient overlays (pure drawImage + minimal fills, zero allocations)
// ---------------------------------------------------------------------------

function drawLanternsDynamic(
  ctx: CanvasRenderingContext2D,
  cache: StageLayerCache,
  animSec: number,
  reducedMotion: boolean,
  viewMinX: number,
  viewMaxX: number,
): void {
  ctx.save();
  ctx.strokeStyle = 'rgba(15, 20, 30, 0.72)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(-140, 114);
  ctx.quadraticCurveTo(40, 132, 200, 118);
  ctx.quadraticCurveTo(400, 134, 600, 118);
  ctx.quadraticCurveTo(760, 132, 940, 114);
  ctx.stroke();

  const lanternCount = 11;
  for (let i = 0; i < lanternCount; i += 1) {
    const lx = -90 + i * 98;
    if (lx + 38 < viewMinX || lx - 38 > viewMaxX) continue;
    const localPhase = (i % 3) / 3;
    const sag = Math.sin(localPhase * Math.PI) * 9;
    const ly = 116 + sag;

    const sway = reducedMotion ? 0 : Math.sin(animSec * 2.4 + i * 0.9) * 2.2;
    const sprite = i % 2 === 0 ? cache.lanternRed : cache.lanternAmber;
    ctx.drawImage(sprite, lx + sway - 34, ly + 8 - 34, 68, 68);
  }
  ctx.restore();
}

// 16 spectators in natural 2-4 person clusters across two depth rows (feet on y=229..233)
const SPECTATOR_LAYOUT: readonly { x: number; y: number; type: number; phase: number }[] = [
  // Left overscan cluster
  { x: -78, y: 230, type: 0, phase: 0.4 },
  { x: -50, y: 232, type: 1, phase: 1.5 },
  // Near left alley gap
  { x: 14, y: 230, type: 6, phase: 0.7 },
  { x: 35, y: 232, type: 5, phase: 2.1 },
  // Between 炭烤串燒 & 鐵板牛排 (cluster of 3)
  { x: 174, y: 229, type: 3, phase: 1.0 },
  { x: 196, y: 232, type: 2, phase: 2.4 },
  { x: 217, y: 230, type: 4, phase: 0.3 },
  // Between 鐵板牛排 & 蚵仔煎 (cluster of 3)
  { x: 348, y: 230, type: 1, phase: 1.8 },
  { x: 370, y: 232, type: 0, phase: 0.6 },
  { x: 392, y: 229, type: 7, phase: 2.7 },
  // Between 蚵仔煎 & 木瓜牛乳 (cluster of 3)
  { x: 536, y: 229, type: 4, phase: 1.3 },
  { x: 558, y: 232, type: 5, phase: 2.9 },
  { x: 579, y: 231, type: 6, phase: 0.9 },
  // Right of 木瓜牛乳 (cluster of 2)
  { x: 734, y: 230, type: 2, phase: 1.6 },
  { x: 758, y: 232, type: 3, phase: 0.2 },
  // Right overscan
  { x: 892, y: 231, type: 7, phase: 2.2 },
];

const VENDOR_LAYOUT: readonly { x: number; type: number; phase: number }[] = [
  { x: 112, type: 0, phase: 0.0 },
  { x: 280, type: 1, phase: 1.2 },
  { x: 463, type: 2, phase: 2.4 },
  { x: 658, type: 3, phase: 0.7 },
];

function drawNearAmbientDynamic(
  ctx: CanvasRenderingContext2D,
  cache: StageLayerCache,
  animSec: number,
  reducedMotion: boolean,
  crowdJumpMs: number,
  crowdCheerMs: number,
  viewMinX: number,
  viewMaxX: number,
): void {
  const s = cache.scaleKey;

  // 1. Subtle neon flicker on 2 signs (<= 2.2 Hz, small brightness delta)
  if (!reducedMotion) {
    const f1 = Math.sin(animSec * 12.5) > 0.86 ? 0.12 : 0;
    if (f1 > 0) {
      ctx.fillStyle = `rgba(14, 20, 32, ${f1})`;
      ctx.fillRect(184, 108, 22, 52);
    }
    const f2 = Math.sin(animSec * 9.4 + 1.7) > 0.88 ? 0.11 : 0;
    if (f2 > 0) {
      ctx.fillStyle = `rgba(14, 20, 32, ${f2})`;
      ctx.fillRect(368, 104, 24, 54);
    }
  }

  // 2. Vendors behind counters (cached 2-frame sprites stamped via drawImage, viewport-culled)
  for (const v of VENDOR_LAYOUT) {
    if (v.x + 28 < viewMinX || v.x - 28 > viewMaxX) continue;
    const frame = reducedMotion ? 0 : Math.floor(animSec * 2.2 + v.phase) % VENDOR_FRAMES;
    ctx.drawImage(
      cache.vendorAtlas,
      v.type * VENDOR_CELL_W * s,
      frame * VENDOR_CELL_H * s,
      VENDOR_CELL_W * s,
      VENDOR_CELL_H * s,
      v.x - VENDOR_CELL_W / 2,
      204 - VENDOR_CELL_H + 4,
      VENDOR_CELL_W,
      VENDOR_CELL_H,
    );
  }

  // 3. Gently waving stall cloth pennants under awnings
  const pennants = [
    { x: 64, y: 186, col: '#8a3d42' },
    { x: 154, y: 186, col: '#8a3d42' },
    { x: 414, y: 186, col: '#855832' },
    { x: 606, y: 186, col: '#356652' },
  ] as const;
  ctx.save();
  for (let i = 0; i < pennants.length; i += 1) {
    const p = pennants[i]!;
    if (p.x + 14 < viewMinX || p.x - 10 > viewMaxX) continue;
    const wave = reducedMotion ? 0 : Math.sin(animSec * 3.4 + i * 1.6) * 2.5;
    ctx.fillStyle = p.col;
    ctx.beginPath();
    ctx.moveTo(p.x, p.y);
    ctx.lineTo(p.x + 8, p.y);
    ctx.lineTo(p.x + 8 + wave, p.y + 15);
    ctx.lineTo(p.x + 4 + wave * 0.8, p.y + 12);
    ctx.lineTo(p.x + wave, p.y + 15);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // 4. Clearly visible soft-edged rising steam from 炭烤串燒 & 鐵板牛排 (cached steamPuff sprite)
  const steamPlumes = [
    { x: 90, baseAlpha: 0.44, height: 64, seed: 0 }, // 炭烤串燒
    { x: 256, baseAlpha: 0.40, height: 60, seed: 1.7 }, // 鐵板牛排
    { x: 438, baseAlpha: 0.28, height: 48, seed: 3.1 }, // 蚵仔煎
  ] as const;
  ctx.save();
  for (const pl of steamPlumes) {
    if (pl.x + 30 < viewMinX || pl.x - 30 > viewMaxX) continue;
    for (let p = 0; p < 4; p += 1) {
      const cycle = reducedMotion
        ? (p * 0.25 + 0.12) % 1
        : (animSec * 0.36 + p * 0.25 + pl.seed * 0.17) % 1;
      const py = 198 - cycle * pl.height;
      const drift = Math.sin(cycle * 4.5 + p + pl.seed) * (4 + cycle * 6);
      const size = 18 + cycle * 26;
      const alpha = Math.sin(cycle * Math.PI) * pl.baseAlpha;
      ctx.globalAlpha = alpha;
      ctx.drawImage(cache.steamPuff, pl.x + drift - size / 2, py - size / 2, size, size);
    }
  }
  ctx.restore();

  // 5. Spectators in natural clusters (pre-cached sprites stamped via drawImage, viewport-culled)
  const cheering = !reducedMotion && crowdCheerMs > 0;
  const jumping = !reducedMotion && !cheering && crowdJumpMs > 0;

  for (const sp of SPECTATOR_LAYOUT) {
    if (sp.x + 24 < viewMinX || sp.x - 24 > viewMaxX) continue;
    const sway = reducedMotion ? 0 : Math.sin(animSec * 2.1 + sp.phase) * 1.0;
    let pose: 0 | 1 | 2 = 0;
    let jumpY = 0;
    if (cheering) {
      pose = 2;
      jumpY = Math.abs(Math.sin(animSec * 9.8 + sp.phase)) * 5.5;
    } else if (jumping) {
      pose = 1;
      const u = 1 - Math.min(1, crowdJumpMs / 280);
      jumpY = Math.sin(u * Math.PI) * 3.5;
    }

    ctx.drawImage(
      cache.crowdAtlas,
      sp.type * CROWD_CELL_W * s,
      pose * CROWD_CELL_H * s,
      CROWD_CELL_W * s,
      CROWD_CELL_H * s,
      sp.x + sway - CROWD_CELL_W / 2,
      sp.y - 69 - jumpY,
      CROWD_CELL_W,
      CROWD_CELL_H,
    );
  }
}

/**
 * Draws only the horizontally visible slice of a cached overscanned layer canvas
 * so off-screen overscan pixels are never rasterized.
 */
function drawCroppedLayer(
  ctx: CanvasRenderingContext2D,
  layerCanvas: HTMLCanvasElement,
  scaleKey: number,
  layerOriginX: number,
  destY: number,
  logicalH: number,
  viewMinX: number,
  viewMaxX: number,
): void {
  const clampedMin = Math.max(layerOriginX, viewMinX);
  const clampedMax = Math.min(layerOriginX + LAYER_SPAN_W, viewMaxX);
  const visW = clampedMax - clampedMin;
  if (visW <= 0) return;
  const srcX = (clampedMin - layerOriginX) * scaleKey;
  const srcW = visW * scaleKey;
  ctx.drawImage(
    layerCanvas,
    srcX,
    0,
    srcW,
    layerCanvas.height,
    clampedMin,
    destY,
    visW,
    logicalH,
  );
}

/**
 * Draws layers 1-4 of the Taiwan Night Market stage (sky 0.25, far+lanterns 0.55,
 * near stalls+crowd+ambient 0.85, ground 1.0) inside the camera transform.
 */
export function drawNightMarketBackground(
  ctx: CanvasRenderingContext2D,
  stageCtx: StageRenderContext,
): void {
  const cache = ensureLayerCache(stageCtx.resScale);
  const animSec = stageCtx.animTimeMs / 1000;

  if (!cache) {
    ctx.fillStyle = '#141c33';
    ctx.fillRect(-LAYER_PAD_X, -LAYER_PAD_TOP, LAYER_SPAN_W, STAGE_FLOOR_Y + LAYER_PAD_TOP);
    ctx.fillStyle = '#202430';
    ctx.fillRect(-LAYER_PAD_X, STAGE_FLOOR_Y, LAYER_SPAN_W, STAGE_LOGICAL_H - STAGE_FLOOR_Y + LAYER_PAD_BOTTOM);
    return;
  }

  const halfW = STAGE_LOGICAL_W / (2 * Math.max(1, stageCtx.camZoom)) + 20;
  const viewMinX = stageCtx.camX - halfW;
  const viewMaxX = stageCtx.camX + halfW;

  // Layer 1: Sky + distant buildings (0.25 parallax)
  const offSky = computeLayerOffset(
    PARALLAX_FACTORS.sky,
    stageCtx.camX,
    stageCtx.camY,
    stageCtx.reducedMotion,
    0.25,
  );
  drawCroppedLayer(
    ctx,
    cache.sky,
    cache.scaleKey,
    -LAYER_PAD_X + offSky.dx,
    -30 + offSky.dy,
    STAGE_FLOOR_Y + 34,
    viewMinX,
    viewMaxX,
  );

  // Layer 2: Far lit mini-stalls + draped swaying lanterns (0.55 parallax)
  const offFar = computeLayerOffset(
    PARALLAX_FACTORS.far,
    stageCtx.camX,
    stageCtx.camY,
    stageCtx.reducedMotion,
    0.15,
  );
  ctx.save();
  ctx.translate(offFar.dx, offFar.dy);
  drawCroppedLayer(
    ctx,
    cache.far,
    cache.scaleKey,
    -LAYER_PAD_X,
    104,
    132,
    viewMinX - offFar.dx,
    viewMaxX - offFar.dx,
  );
  drawLanternsDynamic(
    ctx,
    cache,
    animSec,
    stageCtx.reducedMotion,
    viewMinX - offFar.dx,
    viewMaxX - offFar.dx,
  );
  ctx.restore();

  // Layer 3: Near stalls + vendors + steam + clustered spectators (0.85 parallax, dy=0 so zero seam!)
  const offNear = computeLayerOffset(
    PARALLAX_FACTORS.near,
    stageCtx.camX,
    stageCtx.camY,
    stageCtx.reducedMotion,
    0,
  );
  ctx.save();
  ctx.translate(offNear.dx, 0);
  drawCroppedLayer(
    ctx,
    cache.near,
    cache.scaleKey,
    -LAYER_PAD_X,
    100,
    138,
    viewMinX - offNear.dx,
    viewMaxX - offNear.dx,
  );
  drawNearAmbientDynamic(
    ctx,
    cache,
    animSec,
    stageCtx.reducedMotion,
    stageCtx.crowdJumpMs,
    stageCtx.crowdCheerMs,
    viewMinX - offNear.dx,
    viewMaxX - offNear.dx,
  );
  ctx.restore();

  // Layer 4: Ground (1.0 exact — zero sliding with fighters, shadows, blood stains, traps)
  drawCroppedLayer(
    ctx,
    cache.ground,
    cache.scaleKey,
    -LAYER_PAD_X,
    STAGE_FLOOR_Y - 2,
    STAGE_LOGICAL_H - (STAGE_FLOOR_Y - 2) + 24,
    viewMinX,
    viewMaxX,
  );
}

/**
 * Draws layer 5 (foreground silhouettes along bottom ~18px & outer corners, 1.15 parallax)
 * AFTER fighters and ground FX, strictly below fighter bodies & HUD.
 */
export function drawNightMarketForeground(
  ctx: CanvasRenderingContext2D,
  stageCtx: StageRenderContext,
): void {
  const cache = ensureLayerCache(stageCtx.resScale);
  if (!cache) return;
  const halfW = STAGE_LOGICAL_W / (2 * Math.max(1, stageCtx.camZoom)) + 20;
  const offFg = computeLayerOffset(
    PARALLAX_FACTORS.foreground,
    stageCtx.camX,
    stageCtx.camY,
    stageCtx.reducedMotion,
    0,
  );
  drawCroppedLayer(
    ctx,
    cache.foreground,
    cache.scaleKey,
    -LAYER_PAD_X + offFg.dx,
    FG_TOP_Y,
    FG_H,
    stageCtx.camX - halfW,
    stageCtx.camX + halfW,
  );
}
