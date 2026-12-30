import { CHARACTERS } from '../gen/registry.ts';
import type { CharacterId, MoveSlot, PaletteId } from '../gen/types.ts';
import { getSpecial } from '../sim/index.ts';
import type { FighterState } from '../sim/index.ts';
import { PALETTES } from './palettes.ts';

export type FrameRect = { x: number; y: number; w: number; h: number };
export type ActionMeta = { frames: FrameRect[]; duration: number; anchor: [number, number] };
export type SheetMeta = {
  code: string;
  frameSize: [number, number];
  anchor: [number, number];
  renderScale?: number;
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

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
}

function lighten(rgb: [number, number, number]): [number, number, number] {
  return [
    Math.min(255, Math.round(rgb[0] + (255 - rgb[0]) * 0.36)),
    Math.min(255, Math.round(rgb[1] + (255 - rgb[1]) * 0.36)),
    Math.min(255, Math.round(rgb[2] + (255 - rgb[2]) * 0.36)),
  ];
}

function darken(rgb: [number, number, number]): [number, number, number] {
  return [
    Math.floor(rgb[0] * 0.68),
    Math.floor(rgb[1] * 0.68),
    Math.floor(rgb[2] * 0.68),
  ];
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load image: ${src}`));
    img.src = src;
  });
}

function applyPaletteSwap(img: HTMLImageElement, paletteId: PaletteId): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.drawImage(img, 0, 0);
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const d = imgData.data;

  const p = PALETTES[paletteId];
  const hairL = hexToRgb(p.hair);
  const hairH = lighten(hairL);
  const hairD = darken(hairL);
  const priL = hexToRgb(p.primary);
  const priH = lighten(priL);
  const priD = darken(priL);
  const secL = hexToRgb(p.secondary);
  const secH = lighten(secL);
  const secD = darken(secL);
  const accL = hexToRgb(p.accent);
  const accH = lighten(accL);
  const accD = darken(accL);

  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) continue;
    const r = d[i]!;
    const g = d[i + 1]!;
    const b = d[i + 2]!;

    let rep: [number, number, number] | null = null;
    if (r === 255 && g === 140 && b === 255) rep = hairH;
    else if (r === 255 && g === 0 && b === 255) rep = hairL;
    else if (r === 176 && g === 0 && b === 176) rep = hairD;
    else if (r === 255 && g === 140 && b === 140) rep = priH;
    else if (r === 255 && g === 0 && b === 0) rep = priL;
    else if (r === 176 && g === 0 && b === 0) rep = priD;
    else if (r === 140 && g === 255 && b === 140) rep = secH;
    else if (r === 0 && g === 255 && b === 0) rep = secL;
    else if (r === 0 && g === 176 && b === 0) rep = secD;
    else if (r === 140 && g === 140 && b === 255) rep = accH;
    else if (r === 0 && g === 0 && b === 255) rep = accL;
    else if (r === 0 && g === 0 && b === 176) rep = accD;

    if (rep !== null) {
      d[i] = rep[0];
      d[i + 1] = rep[1];
      d[i + 2] = rep[2];
    }
  }

  ctx.putImageData(imgData, 0, 0);
  return canvas;
}

const rawSheetCache = new Map<string, Promise<{ img: HTMLImageElement; meta: SheetMeta }>>();
const swappedCache = new Map<string, Promise<LoadedSpriteSheet>>();
let effectsPromise: Promise<LoadedEffects> | null = null;

function loadRawSheet(code: string): Promise<{ img: HTMLImageElement; meta: SheetMeta }> {
  let promise = rawSheetCache.get(code);
  if (!promise) {
    promise = Promise.all([
      loadImage(`./sprites/${code}.png`),
      fetch(`./sprites/${code}.json`).then((r) => {
        if (!r.ok) throw new Error(`Failed to load sprites/${code}.json`);
        return r.json() as Promise<SheetMeta>;
      }),
    ]).then(([img, meta]) => ({ img, meta }));
    rawSheetCache.set(code, promise);
  }
  return promise;
}

export function loadCharacterSprite(
  characterId: CharacterId,
  paletteId: PaletteId,
): Promise<LoadedSpriteSheet> {
  const code = CHARACTERS[characterId].code;
  const key = `${code}:${paletteId}`;
  let promise = swappedCache.get(key);
  if (!promise) {
    promise = loadRawSheet(code).then(({ img, meta }) => ({
      canvas: applyPaletteSwap(img, paletteId),
      meta,
    }));
    swappedCache.set(key, promise);
  }
  return promise;
}

export function loadEffects(): Promise<LoadedEffects> {
  if (!effectsPromise) {
    effectsPromise = Promise.all([
      loadImage('./sprites/effects.png'),
      fetch('./sprites/effects.json').then((r) => {
        if (!r.ok) throw new Error('Failed to load sprites/effects.json');
        return r.json() as Promise<EffectsMeta>;
      }),
    ]).then(([image, meta]) => ({ image, meta }));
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
    const sp = getSpecial(f.characterId, f.specialSlot);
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
  return { rect: act.frames[safeIdx]!, anchor: act.anchor };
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
