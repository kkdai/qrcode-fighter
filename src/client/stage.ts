export const STAGE_LOGICAL_W = 800;
export const STAGE_LOGICAL_H = 450;
export const STAGE_FLOOR_Y = 230;

export const LAYER_PAD_X = 160;
export const LAYER_PAD_TOP = 60;
export const LAYER_PAD_BOTTOM = 60;
export const LAYER_SPAN_W = STAGE_LOGICAL_W + LAYER_PAD_X * 2; // 1120

export const PARALLAX_FACTORS = {
  sky: 0.25,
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

// ---------------------------------------------------------------------------
// Realistic stage image layers & lightweight ambient FX sprites
// ---------------------------------------------------------------------------

// Logical placement rectangles (all width = 1120, x = -160)
const SKY_DEST = { x: -LAYER_PAD_X, y: -34, w: LAYER_SPAN_W, h: 264 } as const;
const NEAR_DEST = { x: -LAYER_PAD_X, y: -34, w: LAYER_SPAN_W, h: 268 } as const; // bottom = 234 (overlaps ground at 228)
const GROUND_DEST = { x: -LAYER_PAD_X, y: 228, w: LAYER_SPAN_W, h: 250 } as const;
const FG_DEST = { x: -LAYER_PAD_X, y: 424, w: LAYER_SPAN_W, h: 52 } as const;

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

const STAGE_KEYS = ['sky', 'near', 'ground', 'foreground', 'crowd'] as const;
type StageKey = (typeof STAGE_KEYS)[number];

const STAGE_URLS: Readonly<Record<StageKey, string>> = {
  sky: './stage/sky.webp',
  near: './stage/near.webp',
  ground: './stage/ground.webp',
  foreground: './stage/foreground.webp',
  crowd: './stage/crowd.webp',
};

export type StageAssets = Record<StageKey, StageBitmap | null>;

type AmbientFxSprites = {
  steamPuff: HTMLCanvasElement;
  emberDot: HTMLCanvasElement;
  lampGlow: HTMLCanvasElement;
};

let stageAssets: StageAssets = {
  sky: null,
  near: null,
  ground: null,
  foreground: null,
  crowd: null,
};
const stageInFlight: Partial<Record<StageKey, Promise<StageBitmap | null>>> = {};
let stageAutoLoadTriggered = false;
let fxSprites: AmbientFxSprites | null = null;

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

/**
 * Test hook to reset stage asset cache and optionally inject a custom decoder.
 */
export function resetStageAssetsForTest(decoder?: StageImageDecoder): void {
  stageAssets = {
    sky: null,
    near: null,
    ground: null,
    foreground: null,
    crowd: null,
  };
  for (const key of STAGE_KEYS) {
    delete stageInFlight[key];
  }
  stageAutoLoadTriggered = false;
  stageImageDecoder = decoder ?? decodeStageImage;
}

/**
 * Loads and pre-decodes the 5 realistic stage textures (single 2x copy; no duplicate 1x cache).
 * - Already-loaded layers are reused without reloading.
 * - Any layer that previously failed (null) is retried on the next call (e.g., next match).
 * - Concurrent calls share in-flight promises per layer.
 */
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

/**
 * Waits for stage assets before starting a match, bounded by timeoutMs (default 3000ms).
 */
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

function createSmallSprite(
  size: number,
  draw: (ctx: CanvasRenderingContext2D, size: number) => void,
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) draw(ctx, size);
  return canvas;
}

function ensureAmbientFxSprites(): AmbientFxSprites | null {
  if (typeof document === 'undefined') return null;
  if (fxSprites) return fxSprites;

  const steamPuff = createSmallSprite(48, (ctx, size) => {
    const r = size / 2;
    const grad = ctx.createRadialGradient(r, r, 2, r, r, r);
    grad.addColorStop(0, 'rgba(240, 236, 228, 0.52)');
    grad.addColorStop(0.5, 'rgba(226, 224, 218, 0.22)');
    grad.addColorStop(1, 'rgba(226, 224, 218, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  });

  const emberDot = createSmallSprite(16, (ctx, size) => {
    const r = size / 2;
    const grad = ctx.createRadialGradient(r, r, 0.5, r, r, r);
    grad.addColorStop(0, 'rgba(255, 240, 190, 0.95)');
    grad.addColorStop(0.35, 'rgba(255, 160, 64, 0.72)');
    grad.addColorStop(1, 'rgba(255, 110, 32, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  });

  const lampGlow = createSmallSprite(96, (ctx, size) => {
    const r = size / 2;
    const grad = ctx.createRadialGradient(r, r, 4, r, r, r);
    grad.addColorStop(0, 'rgba(255, 196, 112, 0.55)');
    grad.addColorStop(0.45, 'rgba(255, 158, 72, 0.22)');
    grad.addColorStop(1, 'rgba(255, 140, 56, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  });

  fxSprites = { steamPuff, emberDot, lampGlow };
  return fxSprites;
}

// ---------------------------------------------------------------------------
// Dynamic lightweight ambient overlays (crowd, steam, embers, breathing glow)
// ---------------------------------------------------------------------------

// 16 spectators in natural 2-4 person clusters across two depth rows (feet on y=229..233, within [-160, 960])
const SPECTATOR_LAYOUT: readonly { x: number; y: number; type: number; phase: number }[] = [
  // Left overscan cluster
  { x: -78, y: 230, type: 0, phase: 0.4 },
  { x: -50, y: 232, type: 1, phase: 1.5 },
  // Near left alley gap
  { x: 14, y: 230, type: 6, phase: 0.7 },
  { x: 35, y: 232, type: 5, phase: 2.1 },
  // Between stall 1 & stall 2 (cluster of 3)
  { x: 174, y: 229, type: 3, phase: 1.0 },
  { x: 196, y: 232, type: 2, phase: 2.4 },
  { x: 217, y: 230, type: 4, phase: 0.3 },
  // Between stall 2 & stall 3 (cluster of 3)
  { x: 348, y: 230, type: 1, phase: 1.8 },
  { x: 370, y: 232, type: 0, phase: 0.6 },
  { x: 392, y: 229, type: 7, phase: 2.7 },
  // Between stall 3 & stall 4 (cluster of 3)
  { x: 536, y: 229, type: 4, phase: 1.3 },
  { x: 558, y: 232, type: 5, phase: 2.9 },
  { x: 579, y: 231, type: 6, phase: 0.9 },
  // Right of stall 4 (cluster of 2)
  { x: 734, y: 230, type: 2, phase: 1.6 },
  { x: 758, y: 232, type: 3, phase: 0.2 },
  // Right overscan
  { x: 892, y: 231, type: 7, phase: 2.2 },
];

const STEAM_PLUMES = [
  { x: 90, baseY: 192, baseAlpha: 0.36, height: 62, seed: 0 },
  { x: 256, baseY: 190, baseAlpha: 0.34, height: 58, seed: 1.7 },
  { x: 438, baseY: 192, baseAlpha: 0.28, height: 50, seed: 3.1 },
] as const;

const EMBER_SEEDS = [
  { x: 82, baseY: 202, rise: 78, speed: 0.16, drift: 9, size: 7, phase: 0.1 },
  { x: 102, baseY: 198, rise: 70, speed: 0.13, drift: 7, size: 6, phase: 0.55 },
  { x: 244, baseY: 200, rise: 74, speed: 0.15, drift: 8, size: 6.5, phase: 0.28 },
  { x: 268, baseY: 196, rise: 68, speed: 0.12, drift: 10, size: 5.5, phase: 0.72 },
  { x: 428, baseY: 200, rise: 66, speed: 0.14, drift: 8, size: 6, phase: 0.42 },
  { x: 448, baseY: 198, rise: 72, speed: 0.11, drift: 7, size: 5.5, phase: 0.86 },
  { x: 158, baseY: 206, rise: 82, speed: 0.1, drift: 11, size: 5, phase: 0.64 },
  { x: 332, baseY: 204, rise: 76, speed: 0.12, drift: 9, size: 5.5, phase: 0.19 },
] as const;

// Wide soft breathing warm glow (< 1Hz, low alpha, no high-frequency flicker)
const LAMP_GLOWS = [
  { x: 108, y: 164, radius: 118, freqHz: 0.32, phase: 0.0 },
  { x: 280, y: 162, radius: 124, freqHz: 0.28, phase: 1.4 },
  { x: 462, y: 164, radius: 120, freqHz: 0.35, phase: 2.8 },
  { x: 656, y: 166, radius: 114, freqHz: 0.3, phase: 4.1 },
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

function drawNearAmbientDynamic(
  ctx: CanvasRenderingContext2D,
  animSec: number,
  reducedMotion: boolean,
  crowdJumpMs: number,
  crowdCheerMs: number,
  viewMinX: number,
  viewMaxX: number,
): void {
  const sprites = ensureAmbientFxSprites();

  // 1. Soft breathing warm lamp glows (< 1Hz, wide & low alpha)
  if (sprites) {
    ctx.save();
    for (const lg of LAMP_GLOWS) {
      if (lg.x + lg.radius < viewMinX || lg.x - lg.radius > viewMaxX) continue;
      const wave = reducedMotion
        ? 0.5
        : 0.5 + 0.5 * Math.sin(animSec * Math.PI * 2 * lg.freqHz + lg.phase);
      ctx.globalAlpha = 0.08 + wave * 0.07;
      ctx.drawImage(
        sprites.lampGlow,
        lg.x - lg.radius,
        lg.y - lg.radius,
        lg.radius * 2,
        lg.radius * 2,
      );
    }
    ctx.restore();
  }

  // 2. Three rising cooking steam plumes (x ≈ 90, 256, 438, y ≈ 190 upward)
  if (sprites) {
    ctx.save();
    for (const pl of STEAM_PLUMES) {
      if (pl.x + 36 < viewMinX || pl.x - 36 > viewMaxX) continue;
      for (let p = 0; p < 4; p += 1) {
        const cycle = reducedMotion
          ? (p * 0.25 + 0.14) % 1
          : (animSec * 0.34 + p * 0.25 + pl.seed * 0.17) % 1;
        const py = pl.baseY - cycle * pl.height;
        const drift = Math.sin(cycle * 4.2 + p + pl.seed) * (4 + cycle * 6);
        const size = 20 + cycle * 28;
        ctx.globalAlpha = Math.sin(cycle * Math.PI) * pl.baseAlpha;
        ctx.drawImage(sprites.steamPuff, pl.x + drift - size / 2, py - size / 2, size, size);
      }
    }
    ctx.restore();
  }

  // 3. 8 slowly rising warm embers
  if (sprites) {
    ctx.save();
    for (const em of EMBER_SEEDS) {
      if (em.x + 24 < viewMinX || em.x - 24 > viewMaxX) continue;
      const cycle = reducedMotion
        ? em.phase
        : (animSec * em.speed + em.phase) % 1;
      const ex = em.x + Math.sin(cycle * Math.PI * 2 + em.phase * 6) * em.drift;
      const ey = em.baseY - cycle * em.rise;
      const alpha = Math.sin(cycle * Math.PI) * 0.65;
      ctx.globalAlpha = alpha;
      ctx.drawImage(sprites.emberDot, ex - em.size / 2, ey - em.size / 2, em.size, em.size);
    }
    ctx.restore();
  }

  // 4. Spectators from crowd.webp (8 types x 2 poses, 112x184 cell, foot at (56,176), 0.5x display)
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
 * Draws the realistic Taiwan Night Market stage background layers
 * (sky 0.25, near+crowd+ambient 0.85, ground 1.0) inside the camera transform.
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
  const halfW = STAGE_LOGICAL_W / (2 * Math.max(1, stageCtx.camZoom)) + 20;
  const viewMinX = stageCtx.camX - halfW;
  const viewMaxX = stageCtx.camX + halfW;

  // Dark fallback backdrop when images have not yet finished loading (or failed)
  if (!stageAssets.sky) {
    ctx.fillStyle = '#0f1628';
    ctx.fillRect(-LAYER_PAD_X, -LAYER_PAD_TOP, LAYER_SPAN_W, STAGE_FLOOR_Y + LAYER_PAD_TOP);
  } else {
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
      SKY_DEST.y + offSky.dy,
      SKY_DEST.w,
      SKY_DEST.h,
      viewMinX,
      viewMaxX,
    );
  }

  // Near layer (buildings + stalls + ambient FX + crowd, 0.85 parallax, dy=0 so zero seam at bottom=234)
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

  // Ground layer (1.0 exact — zero sliding with fighters, shadows, blood stains, traps)
  if (!stageAssets.ground) {
    ctx.fillStyle = '#1b1f2b';
    ctx.fillRect(
      -LAYER_PAD_X,
      STAGE_FLOOR_Y,
      LAYER_SPAN_W,
      STAGE_LOGICAL_H - STAGE_FLOOR_Y + LAYER_PAD_BOTTOM,
    );
  } else {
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
}

/**
 * Draws the foreground silhouette layer (1.15 parallax) AFTER fighters and ground FX.
 */
export function drawNightMarketForeground(
  ctx: CanvasRenderingContext2D,
  stageCtx: StageRenderContext,
): void {
  const fgBmp = stageAssets.foreground;
  if (!fgBmp) return;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const halfW = STAGE_LOGICAL_W / (2 * Math.max(1, stageCtx.camZoom)) + 20;
  const offFg = computeLayerOffset(
    PARALLAX_FACTORS.foreground,
    stageCtx.camX,
    stageCtx.camY,
    stageCtx.reducedMotion,
    0,
  );
  drawCroppedBitmap(
    ctx,
    fgBmp,
    FG_DEST.x + offFg.dx,
    FG_DEST.y,
    FG_DEST.w,
    FG_DEST.h,
    stageCtx.camX - halfW,
    stageCtx.camX + halfW,
  );
}
