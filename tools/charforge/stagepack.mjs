#!/usr/bin/env node
/**
 * Packs the layers rendered by stage.py and the spectators from villagers.py into public/stage/*.webp.
 * Logical rows: sky -760..240 (1x), near -700..234 (2x), ground 228..1150 (2x).
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

const W = process.env.CHARFORGE_WORK;
if (!W) throw new Error('set CHARFORGE_WORK');
const d = (f) => `data:image/png;base64,${readFileSync(`${W}/out/${f}.png`).toString('base64')}`;
const S = Object.fromEntries(['sky', 'near', 'ground'].map((k) => [k, d(`stage-${k}`)]));
const V = [0, 1].map((r) => [0, 1, 2, 3, 4, 5, 6, 7].map((i) => d(`v${i}-${r}`)));
const browser = await chromium.launch();
const page = await browser.newPage();
const r = await page.evaluate(
  async ({ S, V }) => {
    const load = async (s) => { const i = new Image(); i.src = s; await i.decode(); return i; };
    const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; return [c, g]; };
    const out = {}, keep = {};
    // bloom: bright parts, blurred and screened back
    const layer = async (k, w, h, q, bloom) => {
      const img = await load(S[k]);
      const [c, g] = canvas(w, h);
      g.drawImage(img, 0, 0, w, h);
      for (const [b, a] of bloom) {
        const [t, x] = canvas(w, h);
        x.filter = `brightness(.62) contrast(2.6) blur(${b}px)`; x.drawImage(img, 0, 0, w, h);
        g.globalAlpha = a; g.globalCompositeOperation = 'screen'; g.drawImage(t, 0, 0);
      }
      g.globalAlpha = 1; g.globalCompositeOperation = 'destination-in'; g.drawImage(img, 0, 0, w, h); // keep the roof line clean
      out[k] = c.toDataURL('image/webp', q); keep[k] = c;
    };
    await layer('sky', 1120, 1000, 0.84, [[4, 0.5]]);
    await layer('near', 2240, 1868, 0.86, [[10, 0.45], [44, 0.4]]);
    await layer('ground', 2240, 1844, 0.84, [[26, 0.22]]);
    const [c, g] = canvas(896, 368);
    for (let r = 0; r < 2; r += 1) for (let i = 0; i < 8; i += 1) g.drawImage(await load(V[r][i]), i * 112, r * 184);
    const im = g.getImageData(0, 0, 896, 368), D = im.data;
    for (let k = 0; k < D.length; k += 4) { D[k] *= 0.66; D[k + 1] *= 0.62; D[k + 2] *= 0.66; }
    g.putImageData(im, 0, 0); out.crowd = c.toDataURL('image/webp', 0.9);
    const [t, h] = canvas(1560, 2820);
    h.drawImage(keep.sky, -340, 0, 2240, 2000); h.drawImage(keep.near, -340, 120); h.drawImage(keep.ground, -340, 1976);
    [-50, 14, 35, 174, 196, 217, 348, 370, 392, 536, 558, 579, 734, 758].forEach((x, i) => h.drawImage(c, (i % 8) * 112, i % 5 === 0 ? 184 : 0, 112, 184, (x + 160) * 2 - 56 - 340, (230 + (i % 3) + 760) * 2 - 176, 112, 184));
    out.preview = t.toDataURL('image/png');
    return out;
  },
  { S, V },
);
const bytes = (u) => Buffer.from(u.split(',')[1], 'base64');
for (const n of ['sky', 'near', 'ground', 'crowd']) { writeFileSync(new URL(`../../public/stage/${n}.webp`, import.meta.url), bytes(r[n])); console.log(n, `${Math.round(bytes(r[n]).length / 1024)}KB`); }
writeFileSync(`${W}/out/stage-preview.png`, bytes(r.preview));
await browser.close();
