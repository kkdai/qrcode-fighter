import { CHARACTERS } from '../gen/registry.ts';
import type { CharacterId, MoveSlot, PaletteId } from '../gen/types.ts';
import { getSpecial } from '../sim/index.ts';
import type { FighterState } from '../sim/index.ts';
import { PALETTES } from './palettes.ts';

export type FrameRect = {
  x: number;
  y: number;
  w: number;
  h: number;
  anchor?: [number, number];
};

export type RegionLuma = {
  primary: number;
  secondary: number;
  hair: number;
};

export type ActionMeta = {
  frames: FrameRect[];
  duration: number;
  anchor: [number, number];
};

export type SheetMeta = {
  code: string;
  frameSize: [number, number];
  anchor: [number, number];
  renderScale?: number;
  regionLuma?: RegionLuma;
  actions: Record<string, ActionMeta>;
};

export function getSheetRenderScale(meta: SheetMeta): number {
  return meta.renderScale ?? 1.2;
}

export type EffectsMeta = {
  frameSize: [number, number];
  items: Record<string, FrameRect>;
};

export type LoadedSpriteSheet = {
  canvas: HTMLCanvasElement;
  meta: SheetMeta;
};

export type LoadedEffects = {
  image: HTMLImageElement;
  meta: EffectsMeta;
};

export type PreviewPlacement = {
  dx: number;
  dy: number;
  dw: number;
  dh: number;
  scale: number;
};

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load image: ${src}`));
    img.src = src;
  });
}

export const SPRITE_CACHE_MAX_ENTRIES = 4;

const RECOLOR_BLEND_STRENGTH = 0.85;
const HIGHLIGHT_WHITE_MIX = 0.3;
const PALETTE_DESAT_MIX = 0.35;
const PALETTE_VALUE_SCALE = 0.82;
const INV_255 = 1 / 255;

/**
 * Tones down a UI palette RGB color for realistic shaded sprites by desaturating 35%
 * toward its own Rec.709 luminance and scaling brightness by 0.82.
 */
export function toneSpritePaletteRgb(
  rgb: readonly [number, number, number],
): [number, number, number] {
  const [r, g, b] = rgb;
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const dr = r + (luma - r) * PALETTE_DESAT_MIX;
  const dg = g + (luma - g) * PALETTE_DESAT_MIX;
  const db = b + (luma - b) * PALETTE_DESAT_MIX;
  return [
    dr * PALETTE_VALUE_SCALE,
    dg * PALETTE_VALUE_SCALE,
    db * PALETTE_VALUE_SCALE,
  ];
}

function buildRegionLumaLut(
  col: readonly [number, number, number],
  regionLuma: number,
): Float32Array {
  const lut = new Float32Array(256 * 3);
  const invLuma = 1 / regionLuma;
  const cr = col[0];
  const cg = col[1];
  const cb = col[2];
  for (let l = 0; l < 256; l += 1) {
    let k = l * invLuma;
    if (k > 2) k = 2;
    let tr = cr * k;
    let tg = cg * k;
    let tb = cb * k;
    if (tr > 255) tr = 255;
    if (tg > 255) tg = 255;
    if (tb > 255) tb = 255;
    if (k > 1) {
      const whiteMix = (k - 1) * HIGHLIGHT_WHITE_MIX;
      tr += (255 - tr) * whiteMix;
      tg += (255 - tg) * whiteMix;
      tb += (255 - tb) * whiteMix;
    }
    const off = l * 3;
    lut[off] = tr;
    lut[off + 1] = tg;
    lut[off + 2] = tb;
  }
  return lut;
}

/**
 * Pure luminance-preserving mask-based palette recoloring for realistic sprites.
 * - Precomputes a 256-level luminance Float32Array LUT per active region (zero per-pixel allocations).
 * - Mask R = primary, G = secondary, B = hair (0..255 weight per channel); skips immediately when mask is 0.
 * - Unmasked pixels (skin, metal, leather) and regions with regionLuma === 0 remain untouched.
 * - Mutates `pixels` in-place so callers only ever need a single getImageData per image.
 */
export function recolorSpritePixels(
  pixels: Uint8ClampedArray,
  mask: Uint8ClampedArray,
  paletteId: PaletteId,
  regionLuma?: RegionLuma,
): void {
  const lumaP = regionLuma?.primary ?? 0;
  const lumaS = regionLuma?.secondary ?? 0;
  const lumaH = regionLuma?.hair ?? 0;
  if (lumaP <= 0 && lumaS <= 0 && lumaH <= 0) return;

  const p = PALETTES[paletteId];
  const lutP = lumaP > 0 ? buildRegionLumaLut(toneSpritePaletteRgb(hexToRgb(p.primary)), lumaP) : null;
  const lutS = lumaS > 0 ? buildRegionLumaLut(toneSpritePaletteRgb(hexToRgb(p.secondary)), lumaS) : null;
  const lutH = lumaH > 0 ? buildRegionLumaLut(toneSpritePaletteRgb(hexToRgb(p.hair)), lumaH) : null;

  const len = Math.min(pixels.length, mask.length);
  for (let i = 0; i < len; i += 4) {
    const mR = mask[i]!;
    const mG = mask[i + 1]!;
    const mB = mask[i + 2]!;
    if ((mR | mG | mB) === 0) continue;
    if (pixels[i + 3] === 0) continue;

    const wP = lutP !== null ? mR : 0;
    const wS = lutS !== null ? mG : 0;
    const wH = lutH !== null ? mB : 0;
    const totalM = wP + wS + wH;
    if (totalM === 0) continue;

    const r = pixels[i]!;
    const g = pixels[i + 1]!;
    const b = pixels[i + 2]!;
    const idx3 = ((0.2126 * r + 0.7152 * g + 0.0722 * b + 0.5) | 0) * 3;

    let tr = 0;
    let tg = 0;
    let tb = 0;
    if (wP > 0) {
      tr += lutP![idx3]! * wP;
      tg += lutP![idx3 + 1]! * wP;
      tb += lutP![idx3 + 2]! * wP;
    }
    if (wS > 0) {
      tr += lutS![idx3]! * wS;
      tg += lutS![idx3 + 1]! * wS;
      tb += lutS![idx3 + 2]! * wS;
    }
    if (wH > 0) {
      tr += lutH![idx3]! * wH;
      tg += lutH![idx3 + 1]! * wH;
      tb += lutH![idx3 + 2]! * wH;
    }

    const invTotal = 1 / totalM;
    tr *= invTotal;
    tg *= invTotal;
    tb *= invTotal;

    const totalW = totalM >= 255 ? 1 : totalM * INV_255;
    const blend = totalW * RECOLOR_BLEND_STRENGTH;
    const inv = 1 - blend;
    pixels[i] = (r * inv + tr * blend + 0.5) | 0;
    pixels[i + 1] = (g * inv + tg * blend + 0.5) | 0;
    pixels[i + 2] = (b * inv + tb * blend + 0.5) | 0;
  }
}

/**
 * Computes centered fit-inside placement for a character preview frame on a canvas.
 */
export function computePreviewPlacement(
  rect: { w: number; h: number },
  canvasW: number,
  canvasH: number,
  paddingRatio = 0.08,
): PreviewPlacement {
  const pad = Math.max(0, Math.min(0.4, paddingRatio));
  const availW = Math.max(1, canvasW * (1 - pad * 2));
  const availH = Math.max(1, canvasH * (1 - pad * 2));
  const scale = Math.min(availW / Math.max(1, rect.w), availH / Math.max(1, rect.h));
  const dw = rect.w * scale;
  const dh = rect.h * scale;
  const dx = (canvasW - dw) / 2;
  const dy = (canvasH - dh) / 2;
  return { dx, dy, dw, dh, scale };
}

/**
 * Renders a square avatar portrait into a HiDPI canvas (DPR capped at 2).
 * Uses `actions.portrait.frames[0]` when available, otherwise falls back to cropping
 * the head/upper-body region of `actions.idle.frames[0]`.
 */
export function drawPortraitPreview(
  canvas: HTMLCanvasElement,
  sheet: LoadedSpriteSheet,
  cssSize: number,
): void {
  const dpr = Math.min(2, Math.max(1, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1));
  const target = Math.max(1, Math.round(cssSize * dpr));
  if (canvas.width !== target || canvas.height !== target) {
    canvas.width = target;
    canvas.height = target;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssSize, cssSize);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const portraitRect = sheet.meta.actions.portrait?.frames[0];
  if (portraitRect) {
    const p = computePreviewPlacement(portraitRect, cssSize, cssSize, 0.02);
    ctx.drawImage(
      sheet.canvas,
      portraitRect.x,
      portraitRect.y,
      portraitRect.w,
      portraitRect.h,
      p.dx,
      p.dy,
      p.dw,
      p.dh,
    );
    return;
  }

  // Fallback: upper-body/head crop of idle[0]
  const idleRect = sheet.meta.actions.idle?.frames[0];
  if (!idleRect) return;
  const cropH = Math.max(1, Math.round(idleRect.h * 0.48));
  const cropSize = Math.min(idleRect.w, cropH);
  const sx = idleRect.x + Math.round((idleRect.w - cropSize) / 2);
  const sy = idleRect.y;
  ctx.drawImage(sheet.canvas, sx, sy, cropSize, cropSize, 0, 0, cssSize, cssSize);
}

/**
 * Renders the character's idle[0] frame centered and scaled cleanly into a HiDPI preview canvas (DPR capped at 2).
 */
export function drawIdlePreview(
  canvas: HTMLCanvasElement,
  sheet: LoadedSpriteSheet,
  cssW: number,
  cssH: number,
  paddingRatio = 0.08,
): void {
  const act = sheet.meta.actions.idle;
  const rect = act?.frames[0];
  if (!rect) return;

  const dpr = Math.min(2, Math.max(1, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1));
  const targetW = Math.max(1, Math.round(cssW * dpr));
  const targetH = Math.max(1, Math.round(cssH * dpr));
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }
  canvas.style.width = `${cssW}px`;
  canvas.style.height = `${cssH}px`;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  const p = computePreviewPlacement(rect, cssW, cssH, paddingRatio);
  ctx.drawImage(sheet.canvas, rect.x, rect.y, rect.w, rect.h, p.dx, p.dy, p.dw, p.dh);
}

/**
 * Bounded LRU cache for async resource promises.
 * - Updates recency on cache hit.
 * - Evicts only cache references (never mutates or clears returned values).
 * - Removes rejected promises so failed loads are never cached.
 */
export class PromiseLruCache<K, V> {
  private readonly map = new Map<K, Promise<V>>();
  private readonly maxSize: number;

  constructor(maxSize: number) {
    this.maxSize = Math.max(1, maxSize);
  }

  size(): number {
    return this.map.size;
  }

  has(key: K): boolean {
    return this.map.has(key);
  }

  keys(): K[] {
    return Array.from(this.map.keys());
  }

  clear(): void {
    this.map.clear();
  }

  getOrLoad(key: K, loader: () => Promise<V>): Promise<V> {
    const existing = this.map.get(key);
    if (existing !== undefined) {
      // Refresh recency (move to most-recently-used tail of Map)
      this.map.delete(key);
      this.map.set(key, existing);
      return existing;
    }

    const promise = Promise.resolve().then(loader).catch((err) => {
      if (this.map.get(key) === promise) {
        this.map.delete(key);
      }
      throw err;
    });

    this.map.set(key, promise);
    while (this.map.size > this.maxSize) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.map.delete(oldest);
    }

    return promise;
  }
}

function buildRecoloredCanvas(
  img: HTMLImageElement,
  maskImg: HTMLImageElement,
  paletteId: PaletteId,
  regionLuma?: RegionLuma,
): HTMLCanvasElement {
  const w = img.width;
  const h = img.height;

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return canvas;

  ctx.drawImage(img, 0, 0);

  if (regionLuma && (regionLuma.primary > 0 || regionLuma.secondary > 0 || regionLuma.hair > 0)) {
    const maskCanvas = document.createElement('canvas');
    maskCanvas.width = w;
    maskCanvas.height = h;
    const mctx = maskCanvas.getContext('2d', { willReadFrequently: true });
    if (mctx) {
      mctx.drawImage(maskImg, 0, 0, w, h);
      // Exactly one getImageData readback per image
      const imgData = ctx.getImageData(0, 0, w, h);
      const maskData = mctx.getImageData(0, 0, w, h);
      recolorSpritePixels(imgData.data, maskData.data, paletteId, regionLuma);
      ctx.putImageData(imgData, 0, 0);
    }
    // Release temporary mask backing store immediately
    maskCanvas.width = 0;
    maskCanvas.height = 0;
  }

  return canvas;
}

const metaCache = new Map<string, Promise<SheetMeta>>();
const swappedCache = new PromiseLruCache<string, LoadedSpriteSheet>(SPRITE_CACHE_MAX_ENTRIES);
let effectsPromise: Promise<LoadedEffects> | null = null;
let recolorQueue: Promise<void> = Promise.resolve();

/**
 * Serializes CPU-bound sprite recolor tasks and yields to the main thread (`setTimeout(0)`)
 * between characters so concurrent loads do not stack into a single long task.
 */
function enqueueRecolorWork<T>(fn: () => T): Promise<T> {
  const run = recolorQueue.then(
    () =>
      new Promise<T>((resolve, reject) => {
        setTimeout(() => {
          try {
            resolve(fn());
          } catch (err) {
            reject(err);
          }
        }, 0);
      }),
  );
  recolorQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

function loadSheetMeta(code: string): Promise<SheetMeta> {
  let promise = metaCache.get(code);
  if (!promise) {
    promise = fetch(`./sprites/${code}.json`)
      .then((r) => {
        if (!r.ok) throw new Error(`Failed to load sprites/${code}.json`);
        return r.json() as Promise<SheetMeta>;
      })
      .catch((err) => {
        if (metaCache.get(code) === promise) {
          metaCache.delete(code);
        }
        throw err;
      });
    metaCache.set(code, promise);
  }
  return promise;
}

export function loadCharacterSprite(
  characterId: CharacterId,
  paletteId: PaletteId,
): Promise<LoadedSpriteSheet> {
  const code = CHARACTERS[characterId].code;
  const key = `${code}:${paletteId}`;
  return swappedCache.getOrLoad(key, async () => {
    const [img, maskImg, meta] = await Promise.all([
      loadImage(`./sprites/${code}.webp`),
      loadImage(`./sprites/${code}.mask.webp`),
      loadSheetMeta(code),
    ]);
    const canvas = await enqueueRecolorWork(() =>
      buildRecoloredCanvas(img, maskImg, paletteId, meta.regionLuma),
    );
    return { canvas, meta };
  });
}

export function loadEffects(): Promise<LoadedEffects> {
  if (!effectsPromise) {
    const p = Promise.all([
      loadImage('./sprites/effects.webp'),
      fetch('./sprites/effects.json').then((r) => {
        if (!r.ok) throw new Error('Failed to load sprites/effects.json');
        return r.json() as Promise<EffectsMeta>;
      }),
    ])
      .then(([image, meta]) => ({ image, meta }))
      .catch((err) => {
        if (effectsPromise === p) {
          effectsPromise = null;
        }
        throw err;
      });
    effectsPromise = p;
  }
  return effectsPromise;
}

export function resolveFighterFrame(
  f: FighterState,
  meta: SheetMeta,
): { rect: FrameRect; anchor: [number, number] } {
  let actionName = 'idle';
  let frameIdx = 0;

  if (f.action === 'special' && f.specialSlot !== null) {
    actionName = `special${f.specialSlot}`;
    const sp = getSpecial(f.characterId, f.specialSlot, f.specialRev ?? 1);
    if (f.actionTick < sp.startup) {
      frameIdx = 0;
    } else if (f.actionTick < sp.startup + sp.active) {
      frameIdx = 1;
    } else {
      frameIdx = 2;
    }
  } else if (f.action === 'jab1') {
    actionName = 'punch';
    frameIdx = f.actionTick < 4 ? 0 : 1;
  } else if (f.action === 'jab2') {
    actionName = 'punch';
    frameIdx = f.actionTick < 4 ? 2 : 3;
  } else if (f.action === 'jab3') {
    actionName = 'punch';
    frameIdx = f.actionTick < 8 ? 4 : 5;
  } else if (f.action === 'down') {
    actionName = 'fall';
    frameIdx = 2;
  } else if (f.action === 'airLand') {
    actionName = 'airAttack';
    frameIdx = 2;
  } else if (f.action === 'grabbed') {
    actionName = 'hurt';
    frameIdx = 1;
  } else if (f.action === 'runAttack') {
    actionName = 'runAttack';
    frameIdx = f.actionTick < 6 ? 0 : f.actionTick <= 11 ? 1 : 2;
  } else if (f.action === 'airAttack') {
    actionName = 'airAttack';
    frameIdx = f.actionTick < 4 ? 0 : 1;
  } else if (f.action === 'defend') {
    actionName = 'defend';
    frameIdx = f.actionTick < 3 ? 0 : 1;
  } else if (f.action === 'fall') {
    actionName = 'fall';
    frameIdx = f.y > 0 ? 0 : 1;
  } else if (f.action === 'jump') {
    actionName = 'jump';
    frameIdx = f.vy >= 0 ? 0 : 1;
  } else if (meta.actions[f.action]) {
    actionName = f.action;
    const act = meta.actions[actionName]!;
    frameIdx = Math.floor(f.actionTick / Math.max(1, act.duration)) % act.frames.length;
  }

  const act = meta.actions[actionName] ?? meta.actions.idle!;
  const safeIdx = Math.max(0, Math.min(act.frames.length - 1, frameIdx));
  const rect = act.frames[safeIdx]!;
  return { rect, anchor: rect.anchor ?? act.anchor };
}

export function resolveProjectileSpriteName(characterId: CharacterId, slot: MoveSlot): string {
  if (characterId === 0 && slot === 1) return 'proj_spark';
  if (characterId === 0 && slot === 3) return 'proj_quench';
  if (characterId === 1 && slot === 2) return 'proj_box';
  if (characterId === 1 && slot === 3) return 'proj_windblade';
  if (characterId === 2 && slot === 0) return 'proj_charcoal';
  if (characterId === 2 && slot === 1) return 'proj_skewer';
  if (characterId === 3 && slot === 3) return 'proj_hvbolt';
  if (characterId === 4 && slot === 1) return 'proj_seed';
  if (characterId === 5 && slot === 1) return 'proj_bubble';
  return 'proj_waterjet';
}

export function resolveTrapSpriteName(characterId: CharacterId): string {
  return characterId === 3 ? 'trap_coil' : 'trap_oil';
}
