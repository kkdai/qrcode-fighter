#!/usr/bin/env node
/**
 * Composes public/ui/icons.webp (160px cells, 6x7): rows 0-5 = character id, column = move slot; row 6 = attack, defend.
 * Figures come from closeups.py and buttons.py; the energy effects are drawn here, one shape per kind of move.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const W = process.env.CHARFORGE_WORK;
if (!W) throw new Error('set CHARFORGE_WORK');
const OUT = fileURLToPath(new URL('../../public/ui/', import.meta.url));
const url = (f) => `data:image/png;base64,${readFileSync(`${W}/icons/${f}.png`).toString('base64')}`;
// [effect, hue, light hue] per slot, in the order of src/sim/specials.ts
const SETS = [
  ['knight', [['slash', 14, 40], ['sparks', 32, 48], ['dash', 210, 200], ['wave', 8, 36], ['impact', 24, 46], ['flurry', 350, 20]]],
  ['ranger', [['spin', 165, 150], ['dash', 190, 180], ['bolt', 215, 195], ['crescents', 150, 140], ['impact', 260, 230], ['flurry', 185, 165]]],
  ['archer', [['bolt', 12, 42], ['volley', 30, 48], ['trap', 285, 300], ['spin', 205, 190], ['dome', 215, 195], ['rain', 350, 25]]],
  ['priestess', [['impact', 42, 52], ['trap', 48, 56], ['blink', 190, 55], ['beam', 38, 52], ['dome', 45, 55], ['lightning', 225, 205]]],
  ['druid', [['slash', 110, 90], ['volley', 80, 70], ['roots', 35, 60], ['mist', 305, 320], ['dash', 140, 110], ['heal', 130, 100]]],
  ['raider', [['chain', 205, 190], ['bubble', 185, 175], ['wave', 205, 185], ['blink', 235, 205], ['beam', 200, 185], ['vortex', 195, 175]]],
];
const cells = [];
SETS.forEach(([n, fx], row) => fx.forEach(([kind, h, h2], col) => cells.push({ row, col, kind, h, h2, src: url(`${n}-${col}`) })));
cells.push({ row: 6, col: 0, kind: 'flame', h: 14, h2: 42, src: url('attack'), full: true });
cells.push({ row: 6, col: 1, kind: 'dome', h: 212, h2: 195, src: url('defend'), full: true });

const browser = await chromium.launch();
const page = await browser.newPage();
const r = await page.evaluate(async (cells) => {
  const S = 320;
  const out = document.createElement('canvas');
  out.width = 960; out.height = 1120;
  const O = out.getContext('2d');
  O.imageSmoothingQuality = 'high';
  for (const c of cells) {
    let seed = (c.row * 7 + c.col * 13 + 5) * 7919;
    const rnd = (a = 0, b = 1) => { seed = (seed * 16807) % 2147483647; return a + (b - a) * (seed / 2147483647); };
    const img = new Image(); img.src = c.src; await img.decode();
    const cv = document.createElement('canvas'); cv.width = cv.height = S;
    const g = cv.getContext('2d');
    const hsl = (h, s, l, a = 1) => `hsla(${h},${s}%,${l}%,${a})`;
    const bg = g.createRadialGradient(170, 150, 10, 160, 160, 235);
    bg.addColorStop(0, hsl(c.h2, 85, 46)); bg.addColorStop(0.38, hsl(c.h, 80, 27)); bg.addColorStop(1, hsl(c.h, 70, 5));
    g.fillStyle = bg; g.fillRect(0, 0, S, S);
    // a glowing stroke: wide soft halo, then a hot core
    const glow = (path, w, a = 1, ctx = g) => {
      ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      for (const [k, l, al, b] of [[3.4, 50, 0.25, 9], [1.7, 60, 0.55, 4], [0.7, 88, 0.95, 0]]) {
        ctx.filter = b ? `blur(${b}px)` : 'none'; ctx.strokeStyle = hsl(l > 80 ? c.h2 : c.h, 100, l, al * a); ctx.lineWidth = w * k;
        ctx.beginPath(); path(ctx); ctx.stroke();
      }
      ctx.restore();
    };
    const orb = (x, y, rad, a = 1) => {
      const q = g.createRadialGradient(x, y, 0, x, y, rad); q.addColorStop(0, hsl(c.h2, 100, 94, a)); q.addColorStop(0.3, hsl(c.h2, 100, 66, a * 0.85)); q.addColorStop(1, hsl(c.h, 100, 45, 0));
      g.save(); g.globalCompositeOperation = 'lighter'; g.fillStyle = q; g.fillRect(x - rad, y - rad, rad * 2, rad * 2); g.restore();
    };
    // one tapering crescent
    const blade = (x, y, rad, a0, a1, w, al = 1) => {
      g.save(); g.globalCompositeOperation = 'lighter';
      for (const [b, l, k] of [[12, 50, 1.5], [3, 66, 1], [0, 92, 0.42]]) {
        g.filter = b ? `blur(${b}px)` : 'none'; g.fillStyle = hsl(l > 80 ? c.h2 : c.h, 100, l, al * (b ? 0.7 : 0.95)); g.beginPath();
        for (let i = 0; i <= 40; i += 1) { const t = i / 40; const q = a0 + (a1 - a0) * t; g.lineTo(x + rad * Math.cos(q), y + rad * Math.sin(q)); }
        for (let i = 40; i >= 0; i -= 1) { const t = i / 40; const q = a0 + (a1 - a0) * t; const d = rad - w * k * Math.sin(Math.PI * t) ** 0.8 * (0.35 + t); g.lineTo(x + d * Math.cos(q), y + d * Math.sin(q)); }
        g.fill();
      }
      g.restore();
    };
    const rays = (x, y, n, a) => { for (let i = 0; i < n; i += 1) { const q = rnd(0, 6.283), r0 = rnd(30, 90), r1 = r0 + rnd(50, 170); glow((k) => { k.moveTo(x + r0 * Math.cos(q), y + r0 * Math.sin(q)); k.lineTo(x + r1 * Math.cos(q), y + r1 * Math.sin(q)); }, rnd(0.8, 2.6), a); } };
    const motes = (n, a = 1) => { for (let i = 0; i < n; i += 1) orb(rnd(0, S), rnd(0, S), rnd(4, 13), a); };
    const figure = () => {
      g.save();
      g.shadowColor = hsl(c.h2, 100, 62, 0.95); g.shadowBlur = 20;
      if (c.full) g.drawImage(img, -12, -12, S + 24, S + 24); else g.drawImage(img, -34, -30, 372, 372);
      g.restore();
      if (!c.full) { // tint the figure towards the light of the move
        const t = document.createElement('canvas'); t.width = t.height = S; const k = t.getContext('2d'); k.drawImage(img, -34, -30, 372, 372); k.globalCompositeOperation = 'source-atop';
        const q = k.createLinearGradient(S, 0, 0, S); q.addColorStop(0, hsl(c.h2, 100, 60, 0.55)); q.addColorStop(0.6, hsl(c.h, 90, 30, 0.14)); q.addColorStop(1, hsl(c.h, 80, 6, 0.6)); k.fillStyle = q; k.fillRect(0, 0, S, S); g.save(); g.globalCompositeOperation = 'overlay'; g.drawImage(t, 0, 0); g.restore();
      }
    };
    const line = (x0, y0, x1, y1) => (k) => { k.moveTo(x0, y0); k.lineTo(x1, y1); };
    const zig = (x0, y0, x1, y1, n, j) => { const p = [[x0, y0]]; for (let i = 1; i < n; i += 1) p.push([x0 + ((x1 - x0) * i) / n + rnd(-j, j), y0 + ((y1 - y0) * i) / n + rnd(-j * 0.3, j * 0.3)]); p.push([x1, y1]); return (k) => p.forEach(([a, b], i) => (i ? k.lineTo(a, b) : k.moveTo(a, b))); };
    const ell = (x, y, rx, ry, a0 = 0, a1 = 6.2832, rot = 0) => (k) => k.ellipse(x, y, rx, ry, rot, a0, a1);
    const back = { spin: 1, dash: 1, dome: 1, trap: 1, mist: 1, vortex: 1, blink: 1, heal: 1, flame: 1, rain: 1, lightning: 1, roots: 1 };
    const fx = {
      slash: () => { blade(120, 190, 190, -1.5, 0.75, 62); motes(10); },
      sparks: () => { rays(250, 150, 16, 0.9); orb(255, 150, 85); motes(26); },
      dash: () => { for (let i = 0; i < 15; i += 1) { const y = rnd(20, 300); glow(line(-10, y, rnd(110, 320), y - 12), rnd(1, 4.5), 0.75); } orb(275, 170, 100, 0.9); },
      wave: () => { blade(150, 175, 160, -1.25, 1.25, 80); blade(120, 175, 150, -1, 1, 34, 0.6); motes(12); },
      impact: () => { orb(262, 215, 125); rays(262, 215, 14, 0.9); glow(ell(262, 225, 66, 24), 3.5); },
      flurry: () => { for (const [x, y, q] of [[120, 120, -0.4], [110, 190, 0], [140, 230, 0.35], [90, 90, 0.5]]) blade(x, y, 175, q - 0.75, q + 0.6, 24, 0.9); motes(8); },
      spin: () => { glow(ell(160, 205, 145, 52), 7); glow(ell(160, 205, 118, 38, 0.6, 4.6), 4, 0.8); glow(ell(160, 180, 150, 60, 2, 5.6), 3, 0.7); },
      bolt: () => { glow(line(40, 185, 285, 130), 6); orb(282, 131, 82); for (let i = 0; i < 7; i += 1) glow(line(rnd(60, 150), rnd(140, 220), rnd(190, 270), rnd(122, 150)), 1.6, 0.7); motes(8); },
      crescents: () => { blade(120, 110, 160, -0.75, 0.75, 38); blade(150, 235, 130, -0.7, 0.75, 32); motes(8); },
      volley: () => { for (let i = 0; i < 5; i += 1) { const y = 62 + i * 46; glow(line(95 + i * 13, y + 14, 275 - (i % 2) * 26, y), 3.2, 0.9); orb(277 - (i % 2) * 26, y, 32); } },
      trap: () => { glow(ell(185, 262, 128, 42), 4); glow(ell(185, 262, 88, 28), 2.6); for (let i = 0; i < 9; i += 1) { const q = (i * 6.283) / 9; glow(line(185 + 88 * Math.cos(q), 262 + 28 * Math.sin(q), 185 + 128 * Math.cos(q), 262 + 42 * Math.sin(q)), 2); } orb(185, 262, 110, 0.75); },
      dome: () => { glow(ell(160, 168, 142, 142), 7); orb(160, 168, 160, 0.35); glow(ell(160, 168, 120, 120, 3.6, 5.1), 4, 0.8); },
      rain: () => { for (let i = 0; i < 15; i += 1) { const x = rnd(30, 330), y = rnd(-20, 200); glow(line(x, y, x - 24, y + rnd(50, 100)), rnd(1.5, 3.4), 0.85); } },
      blink: () => { for (let i = 3; i > 0; i -= 1) { g.save(); g.globalAlpha = 0.2 + 0.1 * (3 - i); g.globalCompositeOperation = 'lighter'; g.filter = `blur(${i * 2}px) hue-rotate(40deg) brightness(1.6)`; g.drawImage(img, -34 - i * 46, -30, 372, 372); g.restore(); } rays(190, 160, 10, 0.6); },
      beam: () => { glow(line(165, 172, 340, 150), 20); glow(line(165, 172, 340, 150), 8); orb(175, 171, 75); for (let i = 0; i < 3; i += 1) glow(ell(215 + i * 38, 165 - i * 5, 9, 34 - i * 4), 2.4, 0.8); },
      lightning: () => { glow(zig(250, -10, 215, 275, 8, 30), 7); glow(zig(250, -10, 110, 200, 7, 24), 3, 0.8); glow(zig(235, 90, 320, 230, 5, 20), 2.6, 0.8); orb(215, 275, 105); },
      roots: () => { for (let i = 0; i < 6; i += 1) { const x = 130 + i * 35; glow((k) => { k.moveTo(x, 330); k.bezierCurveTo(x - 32, 260, x + 42, 230, x + rnd(-22, 22), rnd(110, 190)); }, rnd(4, 9), 0.85); } orb(215, 300, 125, 0.7); },
      mist: () => { g.save(); g.globalCompositeOperation = 'lighter'; g.filter = 'blur(14px)'; for (let i = 0; i < 16; i += 1) { g.fillStyle = hsl(rnd(c.h - 15, c.h2 + 15), 80, 50, 0.3); g.beginPath(); g.arc(rnd(60, 320), rnd(60, 300), rnd(24, 62), 0, 7); g.fill(); } g.restore(); motes(28, 0.9); },
      heal: () => { orb(165, 150, 175, 0.55); for (let i = 0; i < 7; i += 1) { const x = rnd(30, 295), y = rnd(30, 270), q = rnd(9, 19); glow((k) => { k.moveTo(x - q, y); k.lineTo(x + q, y); k.moveTo(x, y - q); k.lineTo(x, y + q); }, q * 0.34, 0.9); } glow(ell(160, 285, 120, 30), 4); },
      chain: () => { for (let i = 0; i < 9; i += 1) glow(ell(70 + i * 27, 255 - i * 14, 15, 8, 0, 6.2832, -0.48), 3, 0.9); orb(292, 135, 72, 0.9); blade(190, 150, 110, -1, 0.9, 20, 0.8); },
      bubble: () => { glow(ell(245, 150, 66, 66), 5); orb(245, 150, 82, 0.55); glow(ell(245, 150, 48, 48, 3.5, 4.7), 5, 0.9); for (let i = 0; i < 9; i += 1) { const q = rnd(6, 15); glow(ell(rnd(130, 310), rnd(30, 300), q, q), 1.6, 0.85); } },
      vortex: () => { for (let i = 0; i < 3; i += 1) glow((k) => { for (let t = 0; t < 60; t += 1) { const q = t * 0.16 + i * 2.09, d = 12 + t * 2.7; k.lineTo(170 + d * Math.cos(q), 180 + d * 0.72 * Math.sin(q)); } }, 5.5, 0.9); orb(170, 180, 105, 0.6); },
      flame: () => { orb(150, 165, 190, 0.8); rays(150, 165, 16, 0.6); for (let i = 0; i < 22; i += 1) { const x = rnd(20, 300), y = rnd(90, 320); glow((k) => { k.moveTo(x, y); k.bezierCurveTo(x - 26, y - 42, x + 32, y - 66, x + rnd(0, 44), y - rnd(90, 170)); }, rnd(3, 9), 0.5); } motes(14); },
    }[c.kind];
    if (back[c.kind]) { fx(); figure(); if (c.kind === 'dome' && !c.full) glow(ell(160, 168, 142, 142, 0.2, 2.4), 6, 0.8); if (c.kind === 'flame') motes(16); } else { figure(); fx(); }
    const v = g.createRadialGradient(160, 150, 110, 160, 160, 235); v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,8,.72)'); g.fillStyle = v; g.fillRect(0, 0, S, S);
    O.drawImage(cv, c.col * 160, c.row * 160, 160, 160);
  }
  return { webp: out.toDataURL('image/webp', 0.88), png: out.toDataURL('image/png') };
}, cells);
await browser.close();
const bytes = (u) => Buffer.from(u.split(',')[1], 'base64');
mkdirSync(OUT, { recursive: true });
writeFileSync(`${OUT}icons.webp`, bytes(r.webp));
writeFileSync(`${W}/out/icons.png`, bytes(r.png));
console.log('icons.webp', `${Math.round(bytes(r.webp).length / 1024)}KB`);
