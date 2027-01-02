// Mixes CC0 recordings into one sound pack: public/sfx/sfx.flac + sfx.json (name -> [[startSec, durSec], ...]).
// Usage: node tools/sfx/build.mjs <folder with the unpacked sources, see README.md>   (needs ffmpeg)
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const SR = 32000;
const root = process.argv[2];
if (!root) throw new Error('usage: node tools/sfx/build.mjs <sources folder>');

const index = new Map();
(function walk(d) {
  for (const n of readdirSync(d)) {
    const p = join(d, n);
    if (n === '__MACOSX') continue;
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(wav|ogg|flac)$/i.test(n)) index.set(basename(n).toLowerCase(), p);
  }
})(root);

const db = (x) => 10 ** (x / 20);
const cache = new Map();
function load(name) {
  if (!cache.has(name)) {
    const p = index.get(name.toLowerCase());
    if (!p) throw new Error(`missing source: ${name}`);
    const b = execFileSync('ffmpeg', ['-v', 'error', '-i', p, '-ac', '1', '-ar', String(SR), '-f', 'f32le', '-'], { maxBuffer: 1 << 28 });
    cache.set(name, new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)));
  }
  return cache.get(name);
}
/** RBJ low/high-pass */
function biquad(x, type, f, q = 0.707) {
  const w = (2 * Math.PI * f) / SR, c = Math.cos(w), a = Math.sin(w) / (2 * q), s = type === 'lp' ? 1 - c : 1 + c;
  const b0 = s / 2, b1 = type === 'lp' ? s : -s, a0 = 1 + a, a1 = -2 * c, a2 = 1 - a;
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i += 1) {
    const v = (b0 * x[i] + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2) / a0;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}
const loudest = (x, n = Math.round(SR * 0.04)) => {
  let s = 0, m = 0;
  for (let i = 0; i < x.length; i += 1) {
    s += x[i] ** 2 - (i >= n ? x[i - n] ** 2 : 0);
    if (s > m) m = s;
  }
  return Math.sqrt(m / n);
};
/** One source: cut, drop leading silence, change speed, filter, then level to 0 dB (40 ms RMS) plus `g`. */
function layer({ src, at = 0, len = 0.5, rate = 1, hp, lp, g = 0, delay = 0, keepLead = false }) {
  let x = load(src).slice(Math.round(at * SR));
  if (!keepLead) {
    const pk = x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    const i = x.findIndex((v) => Math.abs(v) > pk * 0.06);
    x = x.slice(Math.max(0, i - 32));
  }
  const n = Math.min(Math.round(len * SR), Math.floor(x.length / rate) - 1);
  let y = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const p = i * rate, k = Math.floor(p);
    y[i] = x[k] + (x[k + 1] - x[k]) * (p - k);
  }
  if (hp) y = biquad(y, 'hp', hp);
  if (lp) y = biquad(y, 'lp', lp);
  const k = db(g) / (loudest(y) || 1), f = Math.min(n, Math.round(0.05 * SR));
  for (let i = 0; i < n; i += 1) y[i] *= k * Math.min(1, (n - i) / f) * Math.min(1, (i + 1) / 24);
  return { y, d: Math.round(delay * SR) };
}
function mix(layers, level) {
  const L = layers.map(layer);
  const out = new Float32Array(Math.max(...L.map((l) => l.d + l.y.length)));
  for (const l of L) for (let i = 0; i < l.y.length; i += 1) out[l.d + i] += l.y[i];
  const k = db(level) / loudest(out);
  for (let i = 0; i < out.length; i += 1) {
    const v = out[i] * k, a = Math.abs(v);
    out[i] = a <= 0.6 ? v : Math.sign(v) * (0.6 + 0.35 * Math.tanh((a - 0.6) / 0.35)); // soft ceiling 0.95
  }
  return out;
}

// ---- recipes -------------------------------------------------------------
const STONE = ['L1', 'R1', 'L2', 'R2'].map((n) => `Fantozzi-Stone${n}.flac`);
const SOLE = {
  metal: ['step_metal.ogg', 'step_metal (2).ogg', 'step_metal (3).ogg', 'step_metal (4).ogg'],
  leather: ['step_lth1.ogg', 'step_lth2.ogg', 'step_lth33.ogg', 'step_lth4.ogg'],
  cloth: ['step_cloth1.ogg', 'step_cloth2.ogg', 'step_cloth3.ogg', 'step_cloth4.ogg'],
};
const wet = (i, g) => ({ src: i % 2 ? 'splash2_0.wav' : 'splash1_0.wav', len: 0.16, rate: 1.25 + 0.1 * i, hp: 700, g });
const clips = {};
const add = (name, level, ...variants) => { clips[name] = variants.map((v) => mix(v, level)); };

for (const [kind, soles] of Object.entries(SOLE)) {
  const m = kind === 'metal', c = kind === 'cloth';
  add(`step_${kind}`, -17, ...soles.map((s, i) => [
    { src: STONE[i], len: 0.2, rate: m ? 0.85 : c ? 1.1 : 1, lp: c ? 2200 : 4500, g: c ? -3 : 0 },
    { src: s, len: 0.22, hp: 180, g: m ? -1 : -5 },
    ...(m ? [{ src: i % 2 ? 'chainmail2.wav' : 'chainmail1.wav', at: 0.05 * i, len: 0.16, hp: 1500, g: -9 }] : []),
    wet(i, -10),
  ]));
  // both feet land a few ms apart, then the gear settles
  add(`land_${kind}`, -10, ...[0, 2].map((i) => [
    { src: STONE[i], len: 0.28, rate: m ? 0.66 : 0.78, lp: 3200, g: 0 },
    { src: STONE[i + 1], len: 0.24, rate: m ? 0.74 : 0.88, lp: 3200, g: -3, delay: 0.028 },
    { src: 'dropLeather.ogg', len: 0.25, rate: 0.8, lp: 1200, g: -3 },
    m ? { src: 'chainmail1.wav', at: 0.04 * i, len: 0.3, hp: 900, g: -6, delay: 0.02 } : { src: 'cloth-heavy.wav', len: 0.28, hp: 300, g: -10, delay: 0.01 },
    wet(i, -6),
  ]));
}
add('fall_metal', -7, [{ src: 'dropLeather.ogg', len: 0.35, rate: 0.6, lp: 1500 }, { src: 'metalPot2.ogg', len: 0.35, rate: 0.7, lp: 3500, g: -8 }, { src: 'chainmail2.wav', len: 0.4, hp: 700, g: -5, delay: 0.03 }, wet(0, -6)]);
add('fall_soft', -8, ...[0, 1].map((i) => [{ src: 'dropLeather.ogg', len: 0.35, rate: 0.62 + 0.08 * i, lp: 1700 }, { src: 'cloth-heavy.wav', len: 0.35, hp: 250, g: -7, delay: 0.015 }, wet(i, -5)]));

// Recorded weapon swings. `peak` is the loudest moment in the file; it lands 60 ms into the clip, when the blow connects.
const swing = (src, peak, len, rate = 1, more = {}) => ({ src, at: peak - 0.06 * rate, len, rate, hp: 380, keepLead: true, ...more }); // drop the rumble phone speakers cannot play
const ring = (src, rate, g = -12) => ({ src, at: 0.02, len: 0.3, rate, hp: 1800, g, delay: 0.03 });
add('swing_sword', -12, ...[[5.82, 'sword.3.ogg'], [8.0, 'sword.6.ogg'], [0.41, 'sword.4.ogg']].map(([t, r]) => [swing('Katana Swing.wav', t, 0.24), ring(r, 1)]));
add('swing_heavy', -9, ...[[1.65, 'sword.7.ogg'], [5.24, 'sword.9.ogg'], [6.01, 'sword.7.ogg']].map(([t, r]) => [swing('Axe Swing.wav', t, 0.34, 0.68), ring(r, 0.75, -11)]));
add('swing_dagger', -13, ...[1.06, 1.6, 2.66].map((t, i) => [swing('Dagger Swing.wav', t, 0.17, 1.1), { ...ring('sword-unsheathe2.wav', 1.3 + 0.1 * i, -11), len: 0.14 }]));
add('swing_staff', -11, ...[0.3, 0.91, 1.59, 2.38].map((t) => [swing('Spear Swing.wav', t, 0.26, 0.85)]));
add('swing_body', -15, ...['swish-3.wav', 'swish-7.wav', 'swish-9.wav'].map((s) => [{ src: s, len: 0.2, rate: 0.95, hp: 700, keepLead: true }, { src: 'cloth.wav', len: 0.16, hp: 600, g: -10 }]));
add('swing_anchor', -9, ...[2.57, 3.52].map((t, i) => [swing('Axe Swing.wav', t, 0.34, 0.6), { src: i ? 'chainmail2.wav' : 'chainmail1.wav', len: 0.34, rate: 0.72, hp: 500, g: -6 }]));

add('hit_blade', -9, ...[['knifeSlice.ogg', 0.2], ['knifeSlice2.ogg', 0.34], ['knifeSlice.ogg', 0.16]].map(([s, at], i) => [{ src: 'chop.ogg', len: 0.2, rate: 1 - 0.07 * i, lp: 4000 }, { src: s, at, len: 0.22, rate: 1 + 0.06 * i, hp: 900, g: -2 }]));
add('hit_wood', -9, ...[1, 0.88].map((r) => [{ src: 'chop.ogg', len: 0.22, rate: r, lp: 2600 }, { src: 'wood-small.wav', len: 0.1, rate: 0.8 * r, g: -6 }]));
add('hit_anchor', -8, [{ src: 'chop.ogg', len: 0.25, rate: 0.72, lp: 2200 }, { src: 'metalPot3.ogg', len: 0.25, rate: 0.6, lp: 3000, g: -6 }, { src: 'chainmail1.wav', len: 0.25, rate: 0.8, g: -9 }]);
add('block_blade', -10, ...['sword_clash.1.ogg', 'sword_clash.4.ogg', 'sword_clash.5.ogg', 'sword_clash.8.ogg'].map((s) => [{ src: s, len: 0.42 }]));
add('block_wood', -10, ...[1, 1.15].map((r) => [{ src: 'wood-small.wav', len: 0.12, rate: 0.7 * r }, { src: 'chop.ogg', len: 0.18, rate: 1.3 * r, hp: 300, g: -4 }]));
add('armor', -12, [{ src: 'armor-light.wav', len: 0.35 }, { src: 'chainmail2.wav', len: 0.35, g: -4 }]);
add('magic', -13, [{ src: 'magic1.wav', len: 0.7 }]);
add('water', -11, [{ src: 'splash2_0.wav', len: 0.6, rate: 0.8 }, { src: 'bubble3.wav', len: 0.4, g: -8 }], [{ src: 'splash1_0.wav', len: 0.5, rate: 0.75 }, { src: 'bubble2.wav', len: 0.4, g: -8 }]);
add('leaves', -14, [{ src: 'cloth-heavy.wav', len: 0.35, rate: 1.2, hp: 1200 }, { src: 'wood-small.wav', len: 0.3, rate: 0.7, g: -8 }]);
// string release, then the arrow passing
add('bow', -9, ...[['Scythian Recurve Shoot.wav', 0.23, 0.04], ['Scythian Recurve Shoot.wav', 3.42, 1.13], ['English Longbow Shoot.wav', 1.28, 0.54]].map(([s, t, w]) => [{ src: s, at: t - 0.02, len: 0.3, keepLead: true }, { src: 'Scythian Recurve Arrow Pass.wav', at: w, len: 0.2, g: -8, delay: 0.03, keepLead: true }]));

// ---- pack ----------------------------------------------------------------
const GAP = Math.round(0.03 * SR), map = {}, parts = [];
let pos = GAP;
for (const [name, list] of Object.entries(clips)) map[name] = list.map((c) => {
  const e = [+(pos / SR).toFixed(5), +(c.length / SR).toFixed(5)];
  parts.push([pos, c]); pos += c.length + GAP; return e;
});
const pcm = Buffer.alloc(pos * 2);
for (const [p, c] of parts) c.forEach((v, i) => pcm.writeInt16LE(Math.round(v * 32767), (p + i) * 2));
mkdirSync('public/sfx', { recursive: true });
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 's16le', '-ar', String(SR), '-ac', '1', '-i', '-', '-compression_level', '12', '-map_metadata', '-1', 'public/sfx/sfx.flac'], { input: pcm });
writeFileSync('public/sfx/sfx.json', `${JSON.stringify(map)}\n`);
console.log(`${parts.length} clips, ${(pos / SR).toFixed(1)} s, ${(statSync('public/sfx/sfx.flac').size / 1024).toFixed(0)} KB`);
