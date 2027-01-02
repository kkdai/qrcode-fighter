export const STAGE_LOGICAL_W = 800;
export const STAGE_LOGICAL_H = 450;
export const STAGE_FLOOR_Y = 230;

export const LAYER_PAD_X = 160;
export const LAYER_PAD_TOP = 60;
export const LAYER_PAD_BOTTOM = 60;
export const LAYER_SPAN_W = STAGE_LOGICAL_W + LAYER_PAD_X * 2; // 1120

export const MAX_BACKING_PIXELS = 2_200_000;

export const PARALLAX_FACTORS = {
  sky: 0.25,
  near: 0.85,
  ground: 1.0,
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
  /** Current logical viewport height (450 on 16:9 desktop, taller on portrait mobile) */
  logicalH?: number;
};

export type CanvasResolution = {
  width: number;
  height: number;
  scale: number;
};

export type ViewportCanvasResolution = CanvasResolution & {
  logicalW: number;
  logicalH: number;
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
 * Computes backing store and variable logical height (logicalW=800, logicalH=800*cssH/cssW)
 * capped at DPR<=2 and total pixels <= 2.2M (drops to scale=1 when degraded).
 */
export function computeViewportCanvasResolution(
  cssWidth: number,
  cssHeight: number,
  dpr: number,
  degraded: boolean,
): ViewportCanvasResolution {
  const safeCssW = Number.isFinite(cssWidth) && cssWidth > 0 ? cssWidth : STAGE_LOGICAL_W;
  const safeCssH =
    Number.isFinite(cssHeight) && cssHeight > 0
      ? cssHeight
      : (safeCssW * STAGE_LOGICAL_H) / STAGE_LOGICAL_W;

  const logicalW = STAGE_LOGICAL_W;
  const logicalH = Math.max(300, Math.min(2000, Math.round((logicalW * safeCssH) / safeCssW)));

  if (degraded) {
    return {
      width: logicalW,
      height: logicalH,
      scale: 1,
      logicalW,
      logicalH,
    };
  }

  const safeDpr = Math.min(2, Math.max(1, Number.isFinite(dpr) && dpr > 0 ? dpr : 1));
  let width = Math.max(logicalW, Math.min(1600, Math.round(safeCssW * safeDpr)));
  let height = Math.max(1, Math.round((width * logicalH) / logicalW));

  if (width * height > MAX_BACKING_PIXELS) {
    const ratio = Math.sqrt(MAX_BACKING_PIXELS / (width * height));
    width = Math.max(logicalW, Math.floor(width * ratio));
    height = Math.max(1, Math.round((width * logicalH) / logicalW));
  }

  return {
    width,
    height,
    scale: width / logicalW,
    logicalW,
    logicalH,
  };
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

  onVisibilityBreak(): void {
    this.slowElapsedMs = 0;
    this.windowSumMs = 0;
    this.windowFrames = 0;
  }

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

// ---------------------------------------------------------------------------
// Full-bleed rain-night stage image layers & data-driven ambient FX
// ---------------------------------------------------------------------------

// World-space placement rectangles (all x = -160, w = 1120)
export const SKY_DEST = { x: -LAYER_PAD_X, y: -760, w: LAYER_SPAN_W, h: 1000 } as const; // -760..240
export const NEAR_DEST = { x: -LAYER_PAD_X, y: -700, w: LAYER_SPAN_W, h: 934 } as const; // -700..234
export const GROUND_DEST = { x: -LAYER_PAD_X, y: 228, w: LAYER_SPAN_W, h: 922 } as const; // 228..1150

// Crowd atlas: 8 spectators x 2 poses (row 0 = stand, row 1 = cheer), 112x184 per cell, foot at (56, 176)
const CROWD_SRC_W = 112;
const CROWD_SRC_H = 184;
const CROWD_FOOT_SRC_X = 56;
const CROWD_FOOT_SRC_Y = 176;
const CROWD_SCALE = 0.5;
const CROWD_DRAW_W = CROWD_SRC_W * CROWD_SCALE; // 56 logical px
const CROWD_DRAW_H = CROWD_SRC_H * CROWD_SCALE; // 92 logical px
const CROWD_FOOT_DRAW_X = CROWD_FOOT_SRC_X * CROWD_SCALE; // 28 logical px
const CROWD_FOOT_DRAW_Y = CROWD_FOOT_SRC_Y * CROWD_SCALE; // 88 logical px

export type StageBitmap = ImageBitmap | HTMLCanvasElement;

const STAGE_KEYS = ['sky', 'near', 'ground', 'crowd'] as const;
type StageKey = (typeof STAGE_KEYS)[number];

const STAGE_URLS: Readonly<Record<StageKey, string>> = {
  sky: './stage/sky.webp',
  near: './stage/near.webp',
  ground: './stage/ground.webp',
  crowd: './stage/crowd.webp',
};

export type StageAssets = Record<StageKey, StageBitmap | null>;

type NeonGlowColor = 'cyan' | 'amber' | 'red' | 'pink' | 'green';

type NeonGlowSpriteSet = Record<NeonGlowColor, HTMLCanvasElement>;

let stageAssets: StageAssets = {
  sky: null,
  near: null,
  ground: null,
  crowd: null,
};
const stageInFlight: Partial<Record<StageKey, Promise<StageBitmap | null>>> = {};
let stageAutoLoadTriggered = false;
let neonGlowSprites: NeonGlowSpriteSet | null = null;

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load stage image: ${src}`));
    img.src = src;
  });
}

async function decodeStageImage(src: string): Promise<StageBitmap | null> {
  if (typeof Image === 'undefined') return null;
  try {
    const img = await loadImageElement(src);
    if (typeof img.decode === 'function') {
      await img.decode().catch(() => {});
    }
    if (typeof createImageBitmap === 'function') {
      return await createImageBitmap(img);
    }
    if (typeof document !== 'undefined') {
      const c = document.createElement('canvas');
      c.width = img.naturalWidth || img.width;
      c.height = img.naturalHeight || img.height;
      const ctx = c.getContext('2d');
      if (ctx) {
        ctx.drawImage(img, 0, 0);
        return c;
      }
    }
    return null;
  } catch {
    return null;
  }
}

type StageImageDecoder = (src: string) => Promise<StageBitmap | null>;
let stageImageDecoder: StageImageDecoder = decodeStageImage;

export function resetStageAssetsForTest(decoder?: StageImageDecoder): void {
  stageAssets = {
    sky: null,
    near: null,
    ground: null,
    crowd: null,
  };
  for (const key of STAGE_KEYS) {
    delete stageInFlight[key];
  }
  stageAutoLoadTriggered = false;
  stageImageDecoder = decoder ?? decodeStageImage;
}

export function loadStageAssets(): Promise<StageAssets> {
  stageAutoLoadTriggered = true;
  const tasks = STAGE_KEYS.map((key) => {
    if (stageAssets[key] !== null) {
      return Promise.resolve(stageAssets[key]);
    }
    let pending = stageInFlight[key];
    if (!pending) {
      pending = Promise.resolve()
        .then(() => stageImageDecoder(STAGE_URLS[key]))
        .catch(() => null)
        .then((bmp) => {
          if (bmp !== null) {
            stageAssets[key] = bmp;
          }
          return bmp;
        })
        .finally(() => {
          if (stageInFlight[key] === pending) {
            delete stageInFlight[key];
          }
        });
      stageInFlight[key] = pending;
    }
    return pending;
  });

  return Promise.all(tasks).then(() => stageAssets);
}

export async function waitForStageAssets(timeoutMs = 3000): Promise<void> {
  const load = loadStageAssets();
  if (timeoutMs <= 0) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      load.then(() => undefined),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function createRadialGlowSprite(rgbaCore: string, rgbaMid: string, rgbaEdge: string): HTMLCanvasElement {
  const size = 96;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const r = size / 2;
    const grad = ctx.createRadialGradient(r, r, 4, r, r, r);
    grad.addColorStop(0, rgbaCore);
    grad.addColorStop(0.45, rgbaMid);
    grad.addColorStop(1, rgbaEdge);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  return canvas;
}

function ensureNeonGlowSprites(): NeonGlowSpriteSet | null {
  if (typeof document === 'undefined') return null;
  if (neonGlowSprites) return neonGlowSprites;
  neonGlowSprites = {
    cyan: createRadialGlowSprite(
      'rgba(56, 189, 248, 0.44)',
      'rgba(14, 165, 233, 0.16)',
      'rgba(14, 165, 233, 0)',
    ),
    amber: createRadialGlowSprite(
      'rgba(251, 191, 36, 0.42)',
      'rgba(245, 158, 11, 0.15)',
      'rgba(245, 158, 11, 0)',
    ),
    red: createRadialGlowSprite(
      'rgba(248, 113, 113, 0.42)',
      'rgba(220, 38, 38, 0.15)',
      'rgba(220, 38, 38, 0)',
    ),
    pink: createRadialGlowSprite(
      'rgba(244, 114, 182, 0.42)',
      'rgba(219, 39, 119, 0.15)',
      'rgba(219, 39, 119, 0)',
    ),
    green: createRadialGlowSprite(
      'rgba(74, 222, 128, 0.42)',
      'rgba(22, 163, 74, 0.15)',
      'rgba(22, 163, 74, 0)',
    ),
  };
  return neonGlowSprites;
}

// ---------------------------------------------------------------------------
// Data-driven positions (spectators, neon signs, rain & ripples)
// ---------------------------------------------------------------------------

export const SPECTATOR_LAYOUT: readonly { x: number; y: number; type: number; phase: number }[] = [
  { x: -78, y: 230, type: 0, phase: 0.4 },
  { x: -50, y: 232, type: 1, phase: 1.5 },
  { x: 14, y: 230, type: 6, phase: 0.7 },
  { x: 35, y: 232, type: 5, phase: 2.1 },
  { x: 174, y: 229, type: 3, phase: 1.0 },
  { x: 196, y: 232, type: 2, phase: 2.4 },
  { x: 217, y: 230, type: 4, phase: 0.3 },
  { x: 348, y: 230, type: 1, phase: 1.8 },
  { x: 370, y: 232, type: 0, phase: 0.6 },
  { x: 392, y: 229, type: 7, phase: 2.7 },
  { x: 536, y: 229, type: 4, phase: 1.3 },
  { x: 558, y: 232, type: 5, phase: 2.9 },
  { x: 579, y: 231, type: 6, phase: 0.9 },
  { x: 734, y: 230, type: 2, phase: 1.6 },
  { x: 758, y: 232, type: 3, phase: 0.2 },
  { x: 892, y: 231, type: 7, phase: 2.2 },
];

export type NeonSignGlowDef = {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly color: NeonGlowColor;
  readonly freqHz: number;
  readonly phase: number;
};

/** Data-driven neon signs & streetlight halos in near-layer world coordinates (< 1Hz breathing). */
export const NEON_GLOW_LAYOUT: readonly NeonSignGlowDef[] = [
  // Neon signs: 茶行, 小吃店, 熱炒, 大旅社, 麵
  { x: -29, y: -106, w: 43, h: 82, color: 'cyan', freqHz: 0.31, phase: 0.0 },
  { x: 317, y: -105, w: 40, h: 115, color: 'amber', freqHz: 0.26, phase: 1.4 },
  { x: 447, y: -149, w: 55, h: 106, color: 'red', freqHz: 0.34, phase: 2.7 },
  { x: 636, y: -164, w: 45, h: 126, color: 'pink', freqHz: 0.29, phase: 4.0 },
  { x: 824, y: -62, w: 52, h: 54, color: 'green', freqHz: 0.36, phase: 5.1 },
  // Streetlight halos
  { x: 348, y: 4, w: 72, h: 72, color: 'amber', freqHz: 0.22, phase: 0.8 },
  { x: 706, y: 4, w: 72, h: 72, color: 'amber', freqHz: 0.24, phase: 3.3 },
];

const GROUND_RIPPLES = [
  { x: 95, y: 268, phase: 0.12, period: 1.7, maxRx: 11 },
  { x: 235, y: 318, phase: 0.45, period: 1.9, maxRx: 13 },
  { x: 390, y: 282, phase: 0.78, period: 1.6, maxRx: 10 },
  { x: 525, y: 356, phase: 0.28, period: 2.1, maxRx: 14 },
  { x: 675, y: 294, phase: 0.62, period: 1.8, maxRx: 11 },
  { x: 170, y: 396, phase: 0.89, period: 2.0, maxRx: 12 },
  { x: 610, y: 422, phase: 0.05, period: 1.85, maxRx: 12 },
] as const;

function drawCroppedBitmap(
  ctx: CanvasRenderingContext2D,
  bmp: StageBitmap,
  destX: number,
  destY: number,
  destW: number,
  destH: number,
  viewMinX: number,
  viewMaxX: number,
): void {
  const clampedMin = Math.max(destX, viewMinX);
  const clampedMax = Math.min(destX + destW, viewMaxX);
  const visW = clampedMax - clampedMin;
  if (visW <= 0) return;

  const scaleX = bmp.width / destW;
  const srcX = (clampedMin - destX) * scaleX;
  const srcW = visW * scaleX;

  ctx.drawImage(bmp, srcX, 0, srcW, bmp.height, clampedMin, destY, visW, destH);
}

function drawRainStreaks(
  ctx: CanvasRenderingContext2D,
  animSec: number,
  reducedMotion: boolean,
  viewMinX: number,
  viewMaxX: number,
  viewMinY: number,
  viewMaxY: number,
  layer: 'back' | 'front',
): void {
  if (reducedMotion) return;
  const count = layer === 'back' ? 28 : 16;
  const speed = layer === 'back' ? 520 : 760;
  const lenY = layer === 'back' ? 22 : 30;
  const slantX = layer === 'back' ? -4.5 : -6.5;
  const spanX = Math.max(400, viewMaxX - viewMinX + 80);
  const spanY = Math.max(450, viewMaxY - viewMinY + 120);

  ctx.save();
  ctx.strokeStyle =
    layer === 'back' ? 'rgba(186, 214, 245, 0.14)' : 'rgba(210, 232, 255, 0.18)';
  ctx.lineWidth = layer === 'back' ? 1 : 1.2;
  ctx.beginPath();
  for (let i = 0; i < count; i += 1) {
    const seed = (i * 2654435761 + (layer === 'front' ? 97 : 13)) >>> 0;
    const xBase = (seed % 1000) / 1000;
    const yBase = ((seed >>> 10) % 1000) / 1000;
    const spdMul = 0.85 + (((seed >>> 20) % 30) / 100);
    const y = viewMinY - 40 + ((yBase * spanY + animSec * speed * spdMul) % spanY);
    const x =
      viewMinX -
      40 +
      (((xBase * spanX + animSec * slantX * 14 * spdMul) % spanX) + spanX) % spanX;
    ctx.moveTo(x, y);
    ctx.lineTo(x + slantX, y + lenY);
  }
  ctx.stroke();
  ctx.restore();
}

function drawGroundRipples(
  ctx: CanvasRenderingContext2D,
  animSec: number,
  reducedMotion: boolean,
  viewMinX: number,
  viewMaxX: number,
): void {
  if (reducedMotion) return;
  ctx.save();
  ctx.lineWidth = 1;
  for (const rp of GROUND_RIPPLES) {
    if (rp.x + 20 < viewMinX || rp.x - 20 > viewMaxX) continue;
    const t = (animSec / rp.period + rp.phase) % 1;
    const rx = 2 + t * rp.maxRx;
    const ry = rx * 0.34;
    const alpha = (1 - t) * 0.18;
    ctx.strokeStyle = `rgba(186, 218, 250, ${alpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(rp.x, rp.y, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
}

function drawNearAmbientDynamic(
  ctx: CanvasRenderingContext2D,
  animSec: number,
  reducedMotion: boolean,
  crowdJumpMs: number,
  crowdCheerMs: number,
  viewMinX: number,
  viewMaxX: number,
): void {
  // 1. Slow breathing neon sign glows & streetlight halos (< 1Hz)
  const glows = ensureNeonGlowSprites();
  if (glows) {
    ctx.save();
    for (const ng of NEON_GLOW_LAYOUT) {
      const drawW = ng.w * 2.1;
      const drawH = ng.h * 1.75;
      if (ng.x + drawW * 0.5 < viewMinX || ng.x - drawW * 0.5 > viewMaxX) continue;
      const wave = reducedMotion
        ? 0.5
        : 0.5 + 0.5 * Math.sin(animSec * Math.PI * 2 * ng.freqHz + ng.phase);
      ctx.globalAlpha = 0.14 + wave * 0.14;
      ctx.drawImage(
        glows[ng.color],
        ng.x - drawW * 0.5,
        ng.y - drawH * 0.5,
        drawW,
        drawH,
      );
    }
    ctx.restore();
  }

  // 2. Spectators from crowd.webp
  const crowdBmp = stageAssets.crowd;
  if (crowdBmp) {
    const cheering = !reducedMotion && crowdCheerMs > 0;
    const jumping = !reducedMotion && !cheering && crowdJumpMs > 0;

    for (const sp of SPECTATOR_LAYOUT) {
      if (sp.x + CROWD_DRAW_W < viewMinX || sp.x - CROWD_DRAW_W > viewMaxX) continue;
      const sway = reducedMotion ? 0 : Math.sin(animSec * 2.1 + sp.phase) * 1.0;
      const poseRow = cheering ? 1 : 0;
      let jumpY = 0;
      if (cheering) {
        jumpY = Math.abs(Math.sin(animSec * 9.8 + sp.phase)) * 5.5;
      } else if (jumping) {
        const u = 1 - Math.min(1, crowdJumpMs / 280);
        jumpY = Math.sin(u * Math.PI) * 4.0;
      }

      ctx.drawImage(
        crowdBmp,
        sp.type * CROWD_SRC_W,
        poseRow * CROWD_SRC_H,
        CROWD_SRC_W,
        CROWD_SRC_H,
        sp.x + sway - CROWD_FOOT_DRAW_X,
        sp.y - CROWD_FOOT_DRAW_Y - jumpY,
        CROWD_DRAW_W,
        CROWD_DRAW_H,
      );
    }
  }
}

/**
 * Draws the rain-night full-bleed stage background layers
 * (edge fills, sky 0.25, near+neon+crowd 0.85, ground 1.0, ground ripples, back rain).
 */
export function drawNightMarketBackground(
  ctx: CanvasRenderingContext2D,
  stageCtx: StageRenderContext,
): void {
  if (!stageAutoLoadTriggered && typeof Image !== 'undefined') {
    void loadStageAssets();
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const animSec = stageCtx.animTimeMs / 1000;
  const logicalH = stageCtx.logicalH ?? STAGE_LOGICAL_H;
  const safeZoom = Math.max(1, stageCtx.camZoom);
  const halfW = STAGE_LOGICAL_W / (2 * safeZoom) + 24;
  const halfH = logicalH / (2 * safeZoom) + 24;
  const viewMinX = stageCtx.camX - halfW;
  const viewMaxX = stageCtx.camX + halfW;
  const viewMinY = stageCtx.camY - halfH;
  const viewMaxY = stageCtx.camY + halfH;

  // Solid edge-color fills so extreme portrait/shake viewports never expose empty space
  ctx.fillStyle = '#090e1c';
  ctx.fillRect(-LAYER_PAD_X - 80, Math.min(viewMinY, SKY_DEST.y) - 80, LAYER_SPAN_W + 160, 240 - Math.min(viewMinY, SKY_DEST.y) + 80);
  ctx.fillStyle = '#121824';
  ctx.fillRect(-LAYER_PAD_X - 80, GROUND_DEST.y, LAYER_SPAN_W + 160, Math.max(viewMaxY, GROUND_DEST.y + GROUND_DEST.h) - GROUND_DEST.y + 120);

  // Layer 1: Sky (0.25 horizontal parallax only)
  if (stageAssets.sky) {
    const offSky = computeLayerOffset(
      PARALLAX_FACTORS.sky,
      stageCtx.camX,
      stageCtx.camY,
      stageCtx.reducedMotion,
      0,
    );
    drawCroppedBitmap(
      ctx,
      stageAssets.sky,
      SKY_DEST.x + offSky.dx,
      SKY_DEST.y,
      SKY_DEST.w,
      SKY_DEST.h,
      viewMinX,
      viewMaxX,
    );
  }

  // Layer 2: Near (0.85 horizontal parallax only) + neon glow + crowd
  const offNear = computeLayerOffset(
    PARALLAX_FACTORS.near,
    stageCtx.camX,
    stageCtx.camY,
    stageCtx.reducedMotion,
    0,
  );
  ctx.save();
  ctx.translate(offNear.dx, 0);
  if (stageAssets.near) {
    drawCroppedBitmap(
      ctx,
      stageAssets.near,
      NEAR_DEST.x,
      NEAR_DEST.y,
      NEAR_DEST.w,
      NEAR_DEST.h,
      viewMinX - offNear.dx,
      viewMaxX - offNear.dx,
    );
  }
  drawNearAmbientDynamic(
    ctx,
    animSec,
    stageCtx.reducedMotion,
    stageCtx.crowdJumpMs,
    stageCtx.crowdCheerMs,
    viewMinX - offNear.dx,
    viewMaxX - offNear.dx,
  );
  ctx.restore();

  // Layer 3: Ground (1.0 exact)
  if (stageAssets.ground) {
    drawCroppedBitmap(
      ctx,
      stageAssets.ground,
      GROUND_DEST.x,
      GROUND_DEST.y,
      GROUND_DEST.w,
      GROUND_DEST.h,
      viewMinX,
      viewMaxX,
    );
  }

  // Rain ripples on wet court & distant back rain streaks
  drawGroundRipples(ctx, animSec, stageCtx.reducedMotion, viewMinX, viewMaxX);
  drawRainStreaks(ctx, animSec, stageCtx.reducedMotion, viewMinX, viewMaxX, viewMinY, viewMaxY, 'back');
}

/**
 * Draws the subtle foreground rain streak layer AFTER fighters and FX.
 * (Old foreground.webp layer has been removed.)
 */
export function drawNightMarketForeground(
  ctx: CanvasRenderingContext2D,
  stageCtx: StageRenderContext,
): void {
  const animSec = stageCtx.animTimeMs / 1000;
  const logicalH = stageCtx.logicalH ?? STAGE_LOGICAL_H;
  const safeZoom = Math.max(1, stageCtx.camZoom);
  const halfW = STAGE_LOGICAL_W / (2 * safeZoom) + 24;
  const halfH = logicalH / (2 * safeZoom) + 24;
  drawRainStreaks(
    ctx,
    animSec,
    stageCtx.reducedMotion,
    stageCtx.camX - halfW,
    stageCtx.camX + halfW,
    stageCtx.camY - halfH,
    stageCtx.camY + halfH,
    'front',
  );
}
