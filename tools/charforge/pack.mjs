#!/usr/bin/env node
/**
 * Packs the frames rendered by anim.py into public/sprites/<code>.webp, <code>.mask.webp and <code>.json.
 * Usage: node tools/charforge/pack.mjs <frames-dir> [code...]
 */
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const CODES = { forge: 'knight', chime: 'ranger', ember: 'archer', volt: 'priestess', moss: 'druid', tide: 'raider' };
const OUT = fileURLToPath(new URL('../../public/sprites/', import.meta.url));
const ANCHOR = [230, 400];
const CELL = [576, 456];
const RENDER_SCALE = 0.47;
const SHEET_W = 2048;

const [framesDir, ...only] = process.argv.slice(2);
if (!framesDir) throw new Error('usage: pack.mjs <frames-dir> [code...]');
const dataUrl = (f) => `data:image/png;base64,${readFileSync(f).toString('base64')}`;
const browser = await chromium.launch();

async function pack(code) {
  const dir = resolve(framesDir, CODES[code]);
  const counts = JSON.parse(readFileSync(resolve(dir, 'meta.json'), 'utf8'));
  const list = [];
  for (const [action, [n]] of Object.entries(counts)) {
    for (let i = 0; i < n; i += 1) {
      list.push({ action, i, src: dataUrl(resolve(dir, `${action}-${i}.png`)), mask: dataUrl(resolve(dir, `${action}-${i}.mask.png`)) });
    }
  }
  const page = await browser.newPage();
  const r = await page.evaluate(
    async ({ list, CELL, SHEET_W }) => {
      const load = async (s) => {
        const i = new Image();
        i.src = s;
        await i.decode();
        return i;
      };
      const PAD = 2;
      const items = await Promise.all(list.map(async (f) => ({ ...f, img: await load(f.src), maskImg: await load(f.mask) })));
      const pixels = (img) => {
        const c = new OffscreenCanvas(...CELL).getContext('2d', { willReadFrequently: true });
        c.drawImage(img, 0, 0);
        return c.getImageData(0, 0, ...CELL).data;
      };
      const sum = [0, 0, 0];
      const cnt = [0, 0, 0];
      let clipped = [];
      for (const f of items) {
        const d = pixels(f.img);
        const m = pixels(f.maskImg);
        let x0 = CELL[0], y0 = CELL[1], x1 = -1, y1 = -1;
        for (let y = 0; y < CELL[1]; y += 1) {
          for (let x = 0; x < CELL[0]; x += 1) {
            const k = (y * CELL[0] + x) * 4;
            if (d[k + 3] < 6) continue;
            x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
            if (d[k + 3] === 255) {
              for (let c = 0; c < 3; c += 1) {
                if (m[k + c] > 200) {
                  sum[c] += 0.2126 * d[k] + 0.7152 * d[k + 1] + 0.0722 * d[k + 2];
                  cnt[c] += 1;
                }
              }
            }
          }
        }
        if (x0 === 0 || y0 === 0 || x1 === CELL[0] - 1 || y1 === CELL[1] - 1) clipped.push(`${f.action}-${f.i}`);
        Object.assign(f, { x0, y0, w: x1 - x0 + 1, h: y1 - y0 + 1 });
      }
      let x = PAD, y = PAD, row = 0;
      for (const f of [...items].sort((a, b) => b.h - a.h)) {
        if (x + f.w + PAD > SHEET_W) { x = PAD; y += row + PAD; row = 0; }
        f.x = x; f.y = y; x += f.w + PAD; row = Math.max(row, f.h);
      }
      const H = y + row + PAD;
      const draw = async (key, type, quality) => {
        const c = document.createElement('canvas');
        c.width = SHEET_W; c.height = H;
        const g = c.getContext('2d');
        for (const f of items) g.drawImage(f[key], f.x0, f.y0, f.w, f.h, f.x, f.y, f.w, f.h);
        return c.toDataURL(type, quality);
      };
      return {
        H, clipped,
        luma: sum.map((s, i) => (cnt[i] ? Math.round(s / cnt[i]) : 0)),
        frames: items.map(({ action, x, y, w, h, x0, y0 }) => ({ action, x, y, w, h, x0, y0 })),
        sheet: await draw('img', 'image/webp', 0.9),
        mask: await draw('maskImg', 'image/webp', 0.8),
      };
    },
    { list, CELL, SHEET_W },
  );
  await page.close();
  const actions = {};
  for (const [action, [, duration]] of Object.entries(counts)) {
    actions[action] = {
      frames: r.frames.filter((f) => f.action === action).map((f) => ({ x: f.x, y: f.y, w: f.w, h: f.h, anchor: [ANCHOR[0] - f.x0, ANCHOR[1] - f.y0] })),
      duration,
      anchor: ANCHOR,
    };
  }
  const meta = { code, frameSize: CELL, anchor: ANCHOR, renderScale: RENDER_SCALE, regionLuma: { primary: r.luma[0], secondary: r.luma[1], hair: r.luma[2] }, actions };
  for (const [name, url] of [[`${code}.webp`, r.sheet], [`${code}.mask.webp`, r.mask]]) writeFileSync(OUT + name, Buffer.from(url.split(',')[1], 'base64'));
  writeFileSync(`${OUT}${code}.json`, `${JSON.stringify(meta)}\n`);
  const kb = (n) => `${Math.round(statSync(OUT + n).size / 1024)}KB`;
  console.log(code, `${SHEET_W}x${r.H}`, kb(`${code}.webp`), 'mask', kb(`${code}.mask.webp`), 'luma', r.luma.join('/'), r.clipped.length ? `CLIPPED ${r.clipped}` : 'no clipping');
}
await Promise.all((only.length ? only : Object.keys(CODES)).map(pack));
await browser.close();
