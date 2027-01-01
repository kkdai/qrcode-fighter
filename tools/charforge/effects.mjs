#!/usr/bin/env node
/** Paints public/sprites/effects.webp + effects.json (projectiles and traps). Usage: node tools/charforge/effects.mjs */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const OUT = fileURLToPath(new URL('../../public/sprites/', import.meta.url));
const browser = await chromium.launch();
const page = await browser.newPage();
const { url, names } = await page.evaluate(() => {
  const S = 96;
  const glow = (g, x, y, r, stops) => {
    const q = g.createRadialGradient(x, y, 0, x, y, r);
    stops.forEach(([p, c]) => q.addColorStop(p, c));
    g.fillStyle = q;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  };
  const path = (g, pts, close = true) => {
    g.beginPath();
    pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    if (close) g.closePath();
  };
  const lin = (g, x0, y0, x1, y1, stops) => {
    const q = g.createLinearGradient(x0, y0, x1, y1);
    stops.forEach(([p, c]) => q.addColorStop(p, c));
    return q;
  };
  const flame = (g, x, y, len, w) => {
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 26; i += 1) {
      const t = i / 25;
      const yy = y + Math.sin(i * 1.9) * w * 0.35 * t;
      glow(g, x - len * t, yy, w * (1 - 0.72 * t), [[0, `rgba(255,${Math.round(190 - 130 * t)},${Math.round(90 - 80 * t)},${0.32 * (1 - t * 0.7)})`], [1, 'rgba(200,30,0,0)']]);
    }
    glow(g, x, y, w * 0.65, [[0, 'rgba(255,250,215,1)'], [0.4, 'rgba(255,205,95,.85)'], [1, 'rgba(255,110,10,0)']]);
    g.globalCompositeOperation = 'source-over';
  };
  const arrow = (g, y = 48) => {
    g.fillStyle = lin(g, 0, y - 2, 0, y + 2, [[0, '#a87a4a'], [1, '#4a2f18']]);
    g.fillRect(10, y - 1.8, 64, 3.6);
    path(g, [[92, y], [73, y - 6], [77, y], [73, y + 6]]);
    g.fillStyle = lin(g, 0, y - 6, 0, y + 6, [[0, '#f0f4fa'], [0.5, '#8d97a6'], [1, '#414956']]);
    g.fill();
    for (const s of [-1, 1]) {
      path(g, [[8, y + s * 8], [24, y + s * 7], [30, y + s * 1.5], [12, y + s * 1.5]]);
      g.fillStyle = s < 0 ? '#a5382a' : '#6f2018';
      g.fill();
    }
  };
  const crescent = (g, c1, c2) => {
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 9; i += 1) {
      g.beginPath();
      g.arc(28 - i * 1.6, 48, 42, -0.95 + i * 0.04, 0.95 - i * 0.04);
      g.strokeStyle = i < 2 ? c1 : c2;
      g.lineWidth = 7 - i * 0.5;
      g.globalAlpha = 0.85 * (1 - i / 9);
      g.shadowColor = c2;
      g.shadowBlur = 9;
      g.stroke();
    }
  };
  const ART = {
    proj_spark(g) {
      g.globalCompositeOperation = 'lighter';
      [[62, 44, 17], [42, 58, 12], [36, 34, 10], [20, 50, 7], [74, 60, 7]].forEach(([x, y, r]) => glow(g, x, y, r, [[0, 'rgba(255,250,220,1)'], [0.3, 'rgba(255,190,70,.95)'], [1, 'rgba(255,70,0,0)']]));
      g.strokeStyle = 'rgba(255,190,90,.7)';
      g.lineWidth = 2;
      [[62, 44, 26], [42, 58, 20], [36, 34, 18]].forEach(([x, y, l]) => { g.beginPath(); g.moveTo(x, y); g.lineTo(x - l, y + 3); g.stroke(); });
    },
    proj_quench(g) { flame(g, 62, 48, 50, 30); },
    proj_box(g) {
      g.translate(48, 48); g.rotate(-0.35); g.translate(-48, -48);
      path(g, [[92, 48], [46, 38], [42, 48], [46, 58]]);
      g.fillStyle = lin(g, 0, 38, 0, 58, [[0, '#ffffff'], [0.49, '#b6c2d2'], [0.5, '#5a6677'], [1, '#8795a8']]);
      g.fill();
      g.fillStyle = '#3a2315'; g.fillRect(14, 44.5, 28, 7);
      g.fillStyle = '#b98a3e'; g.fillRect(40, 39, 4, 18);
      g.beginPath(); g.arc(11, 48, 5, 0, 7); g.strokeStyle = '#8e99a8'; g.lineWidth = 3; g.stroke();
    },
    proj_windblade(g) { crescent(g, 'rgba(240,255,250,1)', 'rgba(90,225,190,.9)'); },
    proj_charcoal(g) { arrow(g); flame(g, 80, 48, 34, 19); },
    proj_skewer(g) { arrow(g); },
    proj_hvbolt(g) {
      crescent(g, 'rgba(255,255,235,1)', 'rgba(255,190,60,.9)');
      glow(g, 60, 48, 28, [[0, 'rgba(255,245,200,.9)'], [1, 'rgba(255,160,20,0)']]);
    },
    proj_seed(g) {
      glow(g, 50, 48, 38, [[0, 'rgba(120,255,90,.55)'], [1, 'rgba(60,200,40,0)']]);
      g.beginPath(); g.moveTo(82, 48); g.bezierCurveTo(66, 30, 32, 32, 22, 48); g.bezierCurveTo(32, 64, 66, 66, 82, 48);
      g.fillStyle = lin(g, 0, 32, 0, 64, [[0, '#c9f08a'], [0.5, '#5d9a2f'], [1, '#223f10']]); g.fill();
      g.strokeStyle = 'rgba(20,45,10,.6)'; g.lineWidth = 1.5;
      for (const d of [-6, 0, 6]) { g.beginPath(); g.moveTo(26, 48); g.quadraticCurveTo(50, 48 + d * 2, 78, 48); g.stroke(); }
    },
    proj_bubble(g) {
      glow(g, 48, 48, 42, [[0, 'rgba(120,220,255,.06)'], [0.72, 'rgba(110,210,255,.22)'], [0.94, 'rgba(210,248,255,.9)'], [1, 'rgba(180,240,255,0)']]);
      glow(g, 34, 32, 12, [[0, 'rgba(255,255,255,.95)'], [1, 'rgba(255,255,255,0)']]);
      glow(g, 64, 66, 9, [[0, 'rgba(255,255,255,.5)'], [1, 'rgba(255,255,255,0)']]);
    },
    proj_waterjet(g) {
      for (let i = 0; i < 40; i += 1) {
        const t = i / 39;
        glow(g, 84 - 76 * t, 48 + Math.sin(i * 1.3) * 5 * t, 17 * (1 - 0.6 * t), [[0, `rgba(190,238,255,${0.55 * (1 - t * 0.6)})`], [1, 'rgba(30,120,200,0)']]);
      }
      glow(g, 78, 48, 14, [[0, 'rgba(255,255,255,1)'], [1, 'rgba(160,225,255,0)']]);
      g.fillStyle = 'rgba(225,246,255,.85)';
      [[60, 30, 3], [44, 66, 2.6], [30, 36, 2.2], [70, 67, 2]].forEach(([x, y, r]) => { g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); });
    },
    trap_oil(g) {
      glow(g, 48, 74, 44, [[0, 'rgba(0,0,0,.45)'], [1, 'rgba(0,0,0,0)']]);
      [[24, 74], [44, 68], [66, 73], [36, 82], [56, 83], [78, 80]].forEach(([x, y]) => {
        for (const a of [-1.57, -0.45, 2.65, 1.2]) {
          const ex = x + Math.cos(a) * 15, ey = y + Math.sin(a) * (a === -1.57 ? 19 : 10);
          const nx = -Math.sin(a) * 3, ny = Math.cos(a) * 3;
          path(g, [[x + nx, y + ny], [ex, ey], [x - nx, y - ny]]);
          g.fillStyle = lin(g, x - 5, y - 12, x + 6, y + 8, [[0, '#f2f5fa'], [0.5, '#7f8a99'], [1, '#2e353f']]);
          g.fill();
        }
      });
    },
    trap_coil(g) {
      g.translate(48, 72); g.scale(1, 0.42); g.globalCompositeOperation = 'lighter';
      glow(g, 0, 0, 46, [[0, 'rgba(255,205,90,.55)'], [1, 'rgba(255,140,10,0)']]);
      g.strokeStyle = 'rgba(255,225,140,.95)'; g.shadowColor = '#ffa520'; g.shadowBlur = 8;
      for (const r of [42, 34, 15]) { g.lineWidth = r === 42 ? 3.5 : 2; g.beginPath(); g.arc(0, 0, r, 0, 7); g.stroke(); }
      g.lineWidth = 2.4;
      for (let k = 0; k < 2; k += 1) {
        g.beginPath();
        for (let i = 0; i < 4; i += 1) { const a = k * 0.52 + 0.26 + (i * 2 * Math.PI) / 3; g[i ? 'lineTo' : 'moveTo'](Math.cos(a) * 34, Math.sin(a) * 34); }
        g.stroke();
      }
    },
  };
  const names = Object.keys(ART);
  const c = document.createElement('canvas');
  c.width = S * names.length; c.height = S;
  const g = c.getContext('2d');
  names.forEach((n, i) => {
    g.save(); g.beginPath(); g.rect(i * S, 0, S, S); g.clip(); g.translate(i * S, 0);
    ART[n](g);
    g.restore();
  });
  return { url: c.toDataURL('image/webp', 0.92), names };
});
await browser.close();
writeFileSync(`${OUT}effects.webp`, Buffer.from(url.split(',')[1], 'base64'));
writeFileSync(`${OUT}effects.json`, `${JSON.stringify({ frameSize: [96, 96], items: Object.fromEntries(names.map((n, i) => [n, { x: i * 96, y: 0, w: 96, h: 96 }])) }, null, 2)}\n`);
