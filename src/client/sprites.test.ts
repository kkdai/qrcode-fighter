import { describe, expect, it } from 'vitest';
import type { FighterState } from '../sim/index.ts';
import { PALETTES } from './palettes.ts';
import {
  PromiseLruCache,
  SPRITE_CACHE_MAX_ENTRIES,
  computePreviewPlacement,
  drawPortraitPreview,
  recolorSpritePixels,
  resolveFighterFrame,
  toneSpritePaletteRgb,
} from './sprites.ts';
import type { LoadedSpriteSheet, SheetMeta } from './sprites.ts';

describe('PromiseLruCache (sprite sheet memory cap)', () => {
  it('enforces max capacity of 4, refreshes recency on read, and reloads evicted entries cleanly', async () => {
    expect(SPRITE_CACHE_MAX_ENTRIES).toBe(4);
    const cache = new PromiseLruCache<string, { id: string; intact: boolean }>(4);
    const loadCounts = new Map<string, number>();

    const load = (id: string) =>
      cache.getOrLoad(id, async () => {
        loadCounts.set(id, (loadCounts.get(id) ?? 0) + 1);
        return { id, intact: true };
      });

    const a = await load('forge:0');
    const b = await load('chime:1');
    const c = await load('ember:2');
    const d = await load('volt:3');
    expect(cache.size()).toBe(4);
    expect(cache.keys()).toEqual(['forge:0', 'chime:1', 'ember:2', 'volt:3']);

    // Reading 'forge:0' refreshes its recency -> 'chime:1' becomes the oldest
    const aAgain = await load('forge:0');
    expect(aAgain).toBe(a);
    expect(loadCounts.get('forge:0')).toBe(1);
    expect(cache.keys()).toEqual(['chime:1', 'ember:2', 'volt:3', 'forge:0']);

    // Inserting 5th entry evicts 'chime:1' (oldest) without mutating b's object
    await load('moss:4');
    expect(cache.size()).toBe(4);
    expect(cache.has('chime:1')).toBe(false);
    expect(cache.has('forge:0')).toBe(true);
    expect(b.intact).toBe(true);
    expect(c.intact).toBe(true);
    expect(d.intact).toBe(true);

    // Reloading evicted 'chime:1' invokes loader again and succeeds
    const bReloaded = await load('chime:1');
    expect(loadCounts.get('chime:1')).toBe(2);
    expect(bReloaded.id).toBe('chime:1');
    expect(bReloaded).not.toBe(b);
  });

  it('evicts rejected promises so failed loads are never stuck in cache', async () => {
    const cache = new PromiseLruCache<string, string>(4);
    let attempts = 0;

    await expect(
      cache.getOrLoad('tide:0', async () => {
        attempts += 1;
        throw new Error('network glitch');
      }),
    ).rejects.toThrow('network glitch');

    expect(cache.size()).toBe(0);
    expect(cache.has('tide:0')).toBe(false);

    // Subsequent call retries cleanly and caches the resolved value
    const val = await cache.getOrLoad('tide:0', async () => {
      attempts += 1;
      return 'ok';
    });
    expect(attempts).toBe(2);
    expect(val).toBe('ok');
    expect(cache.has('tide:0')).toBe(true);
  });
});

describe('recolorSpritePixels (mask-based luminance-preserving palette swap)', () => {
  function hexToRgb(hex: string): [number, number, number] {
    const n = parseInt(hex.replace('#', ''), 16);
    return [(n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
  }

  it('preserves unmasked & transparent pixels, recolors masked channels, and skips zero regionLuma', () => {
    // 4 pixels:
    // 0: transparent (alpha=0)
    // 1: unmasked skin pixel (mask=0,0,0)
    // 2: full primary mask (R=255), luma == regionLuma.primary (k=1)
    // 3: full secondary mask (G=255) with regionLuma.secondary=0 (must remain unchanged)
    const pixels = new Uint8ClampedArray([
      100, 100, 100, 0,
      210, 170, 140, 255,
      100, 100, 100, 255,
      80, 90, 110, 255,
    ]);
    const mask = new Uint8ClampedArray([
      255, 0, 0, 255,
      0, 0, 0, 255,
      255, 0, 0, 255,
      0, 255, 0, 255,
    ]);

    recolorSpritePixels(pixels, mask, 0, { primary: 100, secondary: 0, hair: 60 });

    // Transparent pixel unchanged
    expect([pixels[0], pixels[1], pixels[2], pixels[3]]).toEqual([100, 100, 100, 0]);
    // Unmasked skin pixel unchanged
    expect([pixels[4], pixels[5], pixels[6], pixels[7]]).toEqual([210, 170, 140, 255]);

    // Full primary mask at k=1: 0.15 * orig + 0.85 * toneSpritePaletteRgb(palette[0].primary)
    const [pr, pg, pb] = toneSpritePaletteRgb(hexToRgb(PALETTES[0].primary));
    expect(pixels[8]).toBe(Math.round(100 * 0.15 + pr * 0.85));
    expect(pixels[9]).toBe(Math.round(100 * 0.15 + pg * 0.85));
    expect(pixels[10]).toBe(Math.round(100 * 0.15 + pb * 0.85));
    expect(pixels[11]).toBe(255);

    // Secondary with regionLuma=0 stays untouched
    expect([pixels[12], pixels[13], pixels[14], pixels[15]]).toEqual([80, 90, 110, 255]);
  });

  it('desaturates palette color 35% toward self luminance and scales by 0.82 while keeping all 12 palettes distinct', () => {
    // Pure red [255, 0, 0]: luma = 54.213 -> desat 35% -> [184.725, 18.975, 18.975] -> *0.82
    const [tr, tg, tb] = toneSpritePaletteRgb([255, 0, 0]);
    const luma = 0.2126 * 255;
    expect(tr).toBeCloseTo((255 + (luma - 255) * 0.35) * 0.82, 4);
    expect(tg).toBeCloseTo((0 + (luma - 0) * 0.35) * 0.82, 4);
    expect(tb).toBeCloseTo((0 + (luma - 0) * 0.35) * 0.82, 4);
    // Lower saturation & value than raw neon red
    expect(tr - tg).toBeLessThan(255);
    expect(tr).toBeLessThan(255 * 0.82);

    // All 12 palettes remain pairwise distinct after toning
    const paletteList = Object.values(PALETTES);
    expect(paletteList).toHaveLength(12);
    const toned = paletteList.map((p) => [
      ...toneSpritePaletteRgb(hexToRgb(p.primary)),
      ...toneSpritePaletteRgb(hexToRgb(p.secondary)),
      ...toneSpritePaletteRgb(hexToRgb(p.hair)),
    ]);
    for (let i = 0; i < toned.length; i += 1) {
      for (let j = i + 1; j < toned.length; j += 1) {
        let distSq = 0;
        for (let k = 0; k < 9; k += 1) {
          const d = toned[i]![k]! - toned[j]![k]!;
          distSq += d * d;
        }
        expect(Math.sqrt(distSq), `palette ${i} vs ${j}`).toBeGreaterThan(25);
      }
    }
  });

  it('leaves any region with regionLuma=0 (e.g., volt hair=0) completely unchanged', () => {
    // 3 pixels: pure hair (B=255), pure primary (R=255), pure secondary (G=255)
    const pixels = new Uint8ClampedArray([
      140, 120, 95, 255,
      110, 110, 110, 255,
      90, 130, 100, 255,
    ]);
    const mask = new Uint8ClampedArray([
      0, 0, 255, 255,
      255, 0, 0, 255,
      0, 255, 0, 255,
    ]);

    recolorSpritePixels(pixels, mask, 3, { primary: 70, secondary: 99, hair: 0 });

    // Hair pixel (regionLuma.hair === 0) must be 100% untouched
    expect([pixels[0], pixels[1], pixels[2], pixels[3]]).toEqual([140, 120, 95, 255]);
    // Primary and secondary pixels (non-zero regionLuma) are recolored
    expect([pixels[4], pixels[5], pixels[6]]).not.toEqual([110, 110, 110]);
    expect([pixels[8], pixels[9], pixels[10]]).not.toEqual([90, 130, 100]);
  });

  it('respects fractional mask weights and blends k>1 highlights slightly toward white', () => {
    // Pixel 0: bright hair highlight (luma ~200, regionLuma.hair=100 -> k=2)
    // Pixel 1: half-weight hair mask (B=128) at k=1
    const pixels = new Uint8ClampedArray([
      200, 200, 200, 255,
      100, 100, 100, 255,
    ]);
    const mask = new Uint8ClampedArray([
      0, 0, 255, 255,
      0, 0, 128, 255,
    ]);

    recolorSpritePixels(pixels, mask, 2, { primary: 100, secondary: 100, hair: 100 });

    const [hr, hg, hb] = toneSpritePaletteRgb(hexToRgb(PALETTES[2].hair));
    // At k=2, target = min(255, col*2) mixed 30% toward 255
    const tR = Math.min(255, hr * 2) + (255 - Math.min(255, hr * 2)) * 0.3;
    const tG = Math.min(255, hg * 2) + (255 - Math.min(255, hg * 2)) * 0.3;
    const tB = Math.min(255, hb * 2) + (255 - Math.min(255, hb * 2)) * 0.3;
    expect(pixels[0]).toBe(Math.round(200 * 0.15 + tR * 0.85));
    expect(pixels[1]).toBe(Math.round(200 * 0.15 + tG * 0.85));
    expect(pixels[2]).toBe(Math.round(200 * 0.15 + tB * 0.85));

    // Half-weight mask blends with (128/255) * 0.85
    const w = (128 / 255) * 0.85;
    expect(pixels[4]).toBe(Math.round(100 * (1 - w) + hr * w));
    expect(pixels[5]).toBe(Math.round(100 * (1 - w) + hg * w));
    expect(pixels[6]).toBe(Math.round(100 * (1 - w) + hb * w));
  });

  it('matches exact floating-point reference formula within <= 2/255 across sampled pixels, masks, and palettes', () => {
    const regionLuma = { primary: 54, secondary: 97, hair: 51 };

    function referenceRecolor(
      r: number,
      g: number,
      b: number,
      mR: number,
      mG: number,
      mB: number,
      paletteId: 0 | 3 | 7 | 11,
    ): [number, number, number] {
      const wP = regionLuma.primary > 0 ? mR / 255 : 0;
      const wS = regionLuma.secondary > 0 ? mG / 255 : 0;
      const wH = regionLuma.hair > 0 ? mB / 255 : 0;
      const totalW = wP + wS + wH;
      if (totalW <= 0) return [r, g, b];

      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const calcTarget = (col: readonly [number, number, number], rl: number) => {
        const k = Math.max(0, Math.min(2, luma / rl));
        let tr = Math.min(255, col[0] * k);
        let tg = Math.min(255, col[1] * k);
        let tb = Math.min(255, col[2] * k);
        if (k > 1) {
          const wm = (k - 1) * 0.3;
          tr += (255 - tr) * wm;
          tg += (255 - tg) * wm;
          tb += (255 - tb) * wm;
        }
        return [tr, tg, tb] as const;
      };

      const p = PALETTES[paletteId];
      const pri = toneSpritePaletteRgb(hexToRgb(p.primary));
      const sec = toneSpritePaletteRgb(hexToRgb(p.secondary));
      const hair = toneSpritePaletteRgb(hexToRgb(p.hair));

      let tr = 0;
      let tg = 0;
      let tb = 0;
      if (wP > 0) {
        const [cr, cg, cb] = calcTarget(pri, regionLuma.primary);
        tr += cr * wP;
        tg += cg * wP;
        tb += cb * wP;
      }
      if (wS > 0) {
        const [cr, cg, cb] = calcTarget(sec, regionLuma.secondary);
        tr += cr * wS;
        tg += cg * wS;
        tb += cb * wS;
      }
      if (wH > 0) {
        const [cr, cg, cb] = calcTarget(hair, regionLuma.hair);
        tr += cr * wH;
        tg += cg * wH;
        tb += cb * wH;
      }
      tr /= totalW;
      tg /= totalW;
      tb /= totalW;
      const blend = Math.min(1, totalW) * 0.85;
      const inv = 1 - blend;
      return [
        Math.round(Math.max(0, Math.min(255, r * inv + tr * blend))),
        Math.round(Math.max(0, Math.min(255, g * inv + tg * blend))),
        Math.round(Math.max(0, Math.min(255, b * inv + tb * blend))),
      ];
    }

    const samples: Array<[number, number, number, number, number, number]> = [
      [15, 20, 25, 255, 0, 0],
      [60, 45, 30, 255, 0, 0],
      [120, 140, 180, 0, 255, 0],
      [210, 195, 175, 0, 0, 255],
      [255, 255, 255, 255, 0, 0],
      [90, 100, 110, 128, 128, 0],
      [150, 80, 40, 80, 90, 85],
      [180, 150, 130, 0, 0, 0],
    ];

    let maxDiff = 0;
    for (const pid of [0, 3, 7, 11] as const) {
      const pixels = new Uint8ClampedArray(samples.length * 4);
      const mask = new Uint8ClampedArray(samples.length * 4);
      for (let i = 0; i < samples.length; i += 1) {
        const [r, g, b, mR, mG, mB] = samples[i]!;
        pixels[i * 4] = r;
        pixels[i * 4 + 1] = g;
        pixels[i * 4 + 2] = b;
        pixels[i * 4 + 3] = 255;
        mask[i * 4] = mR;
        mask[i * 4 + 1] = mG;
        mask[i * 4 + 2] = mB;
        mask[i * 4 + 3] = 255;
      }

      recolorSpritePixels(pixels, mask, pid, regionLuma);

      for (let i = 0; i < samples.length; i += 1) {
        const [r, g, b, mR, mG, mB] = samples[i]!;
        const [er, eg, eb] = referenceRecolor(r, g, b, mR, mG, mB, pid);
        maxDiff = Math.max(
          maxDiff,
          Math.abs(pixels[i * 4]! - er),
          Math.abs(pixels[i * 4 + 1]! - eg),
          Math.abs(pixels[i * 4 + 2]! - eb),
        );
      }
    }
    expect(maxDiff).toBeLessThanOrEqual(2);
  });
});

describe('resolveFighterFrame (per-frame anchor & cyclic frame count)', () => {
  const mockMeta: SheetMeta = {
    code: 'forge',
    frameSize: [384, 336],
    anchor: [150, 306],
    renderScale: 0.47,
    actions: {
      idle: {
        duration: 8,
        anchor: [150, 306],
        frames: [
          { x: 0, y: 0, w: 159, h: 259, anchor: [51, 252] },
          { x: 160, y: 0, w: 159, h: 257, anchor: [52, 250] },
          { x: 320, y: 0, w: 159, h: 255 }, // no per-frame anchor -> falls back to action.anchor
        ],
      },
      walk: {
        duration: 4,
        anchor: [150, 306],
        frames: Array.from({ length: 8 }, (_, i) => ({
          x: i * 140,
          y: 300,
          w: 138,
          h: 250,
          anchor: [30 + i, 248] as [number, number],
        })),
      },
    },
  };

  const baseFighter = {
    characterId: 0,
    action: 'idle',
    actionTick: 0,
    specialSlot: null,
    y: 0,
    vy: 0,
  } as unknown as FighterState;

  it('uses per-frame anchor when present and falls back to action.anchor when omitted', () => {
    const f0 = resolveFighterFrame({ ...baseFighter, action: 'idle', actionTick: 0 }, mockMeta);
    expect(f0.anchor).toEqual([51, 252]);

    const f1 = resolveFighterFrame({ ...baseFighter, action: 'idle', actionTick: 8 }, mockMeta);
    expect(f1.anchor).toEqual([52, 250]);

    const f2 = resolveFighterFrame({ ...baseFighter, action: 'idle', actionTick: 16 }, mockMeta);
    expect(f2.anchor).toEqual([150, 306]);
  });

  it('cycles walk across all 8 frames cleanly', () => {
    const f7 = resolveFighterFrame({ ...baseFighter, action: 'walk', actionTick: 28 }, mockMeta);
    expect(f7.anchor).toEqual([37, 248]);
    const fWrap = resolveFighterFrame({ ...baseFighter, action: 'walk', actionTick: 32 }, mockMeta);
    expect(fWrap.anchor).toEqual([30, 248]);
  });
});

describe('computePreviewPlacement (auto-centered fit-inside preview)', () => {
  it('centers tall sprites vertically and horizontally inside square canvas with padding', () => {
    const p = computePreviewPlacement({ w: 159, h: 259 }, 160, 160, 0.08);
    expect(p.dw).toBeLessThanOrEqual(160 * 0.84 + 0.01);
    expect(p.dh).toBeCloseTo(160 * 0.84, 4);
    expect(p.dx).toBeCloseTo((160 - p.dw) / 2, 4);
    expect(p.dy).toBeCloseTo((160 - p.dh) / 2, 4);
    expect(p.dx).toBeGreaterThan(0);
    expect(p.dy).toBeGreaterThan(0);
  });

  it('centers wide sprites without clipping horizontally', () => {
    const p = computePreviewPlacement({ w: 300, h: 150 }, 96, 96, 0.1);
    expect(p.dw).toBeCloseTo(96 * 0.8, 4);
    expect(p.dh).toBeCloseTo(96 * 0.4, 4);
    expect(p.dx).toBeCloseTo(9.6, 4);
    expect(p.dy).toBeCloseTo((96 - p.dh) / 2, 4);
  });
});

describe('drawPortraitPreview (portrait action with idle head-crop fallback)', () => {
  function makeFakeCanvas() {
    const calls: Array<{ args: number[] }> = [];
    const ctx = {
      setTransform: () => {},
      clearRect: () => {},
      drawImage: (_img: unknown, ...args: number[]) => {
        calls.push({ args });
      },
      imageSmoothingEnabled: true,
      imageSmoothingQuality: 'high',
    };
    const canvas = {
      width: 112,
      height: 112,
      style: { width: '', height: '' },
      getContext: () => ctx,
    } as unknown as HTMLCanvasElement;
    return { canvas, calls };
  }

  it('uses actions.portrait.frames[0] directly when present', () => {
    const { canvas, calls } = makeFakeCanvas();
    const sheet = {
      canvas: {} as HTMLCanvasElement,
      meta: {
        id: 'forge',
        characterId: 0,
        frameSize: [288, 288] as [number, number],
        displayHeight: 136,
        actions: {
          idle: { anchor: [144, 270] as [number, number], frames: [{ x: 0, y: 0, w: 160, h: 260 }] },
          portrait: { anchor: [80, 160] as [number, number], frames: [{ x: 500, y: 600, w: 160, h: 160 }] },
        },
      },
    } as unknown as LoadedSpriteSheet;

    drawPortraitPreview(canvas, sheet, 56);
    expect(calls).toHaveLength(1);
    // Draws full portrait frame (sx=500, sy=600, sw=160, sh=160)
    expect(calls[0]!.args.slice(0, 4)).toEqual([500, 600, 160, 160]);
  });

  it('falls back to upper-body/head crop of idle[0] when portrait action is absent', () => {
    const { canvas, calls } = makeFakeCanvas();
    const sheet = {
      canvas: {} as HTMLCanvasElement,
      meta: {
        id: 'forge',
        characterId: 0,
        frameSize: [288, 288] as [number, number],
        displayHeight: 136,
        actions: {
          idle: { anchor: [144, 270] as [number, number], frames: [{ x: 10, y: 20, w: 160, h: 260 }] },
        },
      },
    } as unknown as LoadedSpriteSheet;

    drawPortraitPreview(canvas, sheet, 56);
    expect(calls).toHaveLength(1);
    const [sx, sy, sw, sh] = calls[0]!.args;
    expect(sx).toBeGreaterThanOrEqual(10);
    expect(sy).toBe(20);
    expect(sw).toBe(sh);
    expect(sh).toBeLessThan(260);
  });
});
