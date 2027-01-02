// Shared audio helpers for build.mjs and voices.mjs (needs ffmpeg).
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

export const SR = 32000;
const root = process.argv[2];
if (!root) throw new Error('usage: node tools/sfx/<script>.mjs <sources folder>');

const index = new Map();
(function walk(d) {
  for (const n of readdirSync(d)) {
    const p = join(d, n);
    if (n === '__MACOSX') continue;
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(wav|ogg|flac|mp3)$/i.test(n)) index.set(basename(n).toLowerCase(), p);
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
export function mix(layers, level) {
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

/** Writes public/sfx/<out> plus <out>.json: name -> [[startSec, durSec], ...] */
export function pack(clips, out, gapSec, encode) {
  const gap = Math.round(gapSec * SR), map = {}, parts = [];
  let pos = gap;
  for (const [name, list] of Object.entries(clips)) map[name] = list.map((c) => {
    const e = [+(pos / SR).toFixed(5), +(c.length / SR).toFixed(5)];
    parts.push([pos, c]); pos += c.length + gap; return e;
  });
  const pcm = Buffer.alloc(pos * 2);
  for (const [p, c] of parts) c.forEach((v, i) => pcm.writeInt16LE(Math.round(v * 32767), (p + i) * 2));
  mkdirSync('public/sfx', { recursive: true });
  const file = `public/sfx/${out}`;
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 's16le', '-ar', String(SR), '-ac', '1', '-i', '-', ...encode, '-map_metadata', '-1', file], { input: pcm });
  writeFileSync(file.replace(/\.\w+$/, '.json'), `${JSON.stringify(map)}\n`);
  console.log(`${parts.length} clips, ${(pos / SR).toFixed(1)} s, ${(statSync(file).size / 1024).toFixed(0)} KB`);
}
