import { describe, expect, it } from 'vitest';
import {
  PromiseLruCache,
  SPRITE_CACHE_MAX_ENTRIES,
  computeWarmRimPixels,
} from './sprites.ts';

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

describe('computeWarmRimPixels (pure single-readback rim computation)', () => {
  it('computes exact amber-gold 1-2px top/side edge alpha and leaves interior/transparent zero', () => {
    // 7x7 canvas with a 5x5 solid opaque block at x=1..5, y=1..5
    const w = 7;
    const h = 7;
    const src = new Uint8ClampedArray(w * h * 4);
    for (let y = 1; y <= 5; y += 1) {
      for (let x = 1; x <= 5; x += 1) {
        const idx = (y * w + x) * 4;
        src[idx] = 100;
        src[idx + 1] = 120;
        src[idx + 2] = 140;
        src[idx + 3] = 255;
      }
    }

    const dst = computeWarmRimPixels(src, w, h);
    const px = (x: number, y: number): [number, number, number, number] => {
      const i = (y * w + x) * 4;
      return [dst[i]!, dst[i + 1]!, dst[i + 2]!, dst[i + 3]!];
    };

    // Transparent border stays empty
    expect(px(0, 0)).toEqual([0, 0, 0, 0]);
    expect(px(3, 0)).toEqual([0, 0, 0, 0]);

    // Row y=1 (top1: y-1 is transparent) -> alpha 255
    expect(px(1, 1)).toEqual([255, 186, 108, 255]);
    expect(px(3, 1)).toEqual([255, 186, 108, 255]);
    expect(px(5, 1)).toEqual([255, 186, 108, 255]);

    // Row y=2 corners (top2 && side1) -> alpha 200
    expect(px(1, 2)).toEqual([255, 186, 108, 200]);
    expect(px(5, 2)).toEqual([255, 186, 108, 200]);

    // Row y=2 middle (top2 only) -> alpha 120
    expect(px(3, 2)).toEqual([255, 186, 108, 120]);

    // Row y=4 sides (side1 only) -> alpha 165
    expect(px(1, 4)).toEqual([255, 186, 108, 165]);
    expect(px(5, 4)).toEqual([255, 186, 108, 165]);

    // Deep interior (x=3, y=4) -> zero
    expect(px(3, 4)).toEqual([0, 0, 0, 0]);
    // Bottom center (x=3, y=5, not top1/top2/side1) -> zero
    expect(px(3, 5)).toEqual([0, 0, 0, 0]);
  });
});
