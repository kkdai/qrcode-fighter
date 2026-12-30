// M1 browser smoke test. Playwright is not a project dependency:
//   npm run dev -- --port 5199
//   PLAYWRIGHT=/path/to/node_modules/playwright/index.mjs SHOTS=/tmp/shots node scripts/e2e/m1.mjs
const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright');
const url = process.env.URL ?? 'http://localhost:5199/';
const shots = process.env.SHOTS ?? 'e2e-shots';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 900, height: 620 } });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
page.on('response', (r) => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
// The game has no test hook: read state back from the text drawn on the canvas.
await page.addInitScript(() => {
  const f = { p: {}, hud: [], seen: { '1P': new Set(), '2P': new Set() } };
  window.__f = f;
  const orig = CanvasRenderingContext2D.prototype.fillText;
  CanvasRenderingContext2D.prototype.fillText = function (t, x, y) {
    const m = /^(1P|2P) · (\w+)$/.exec(t);
    if (m) { f.p[m[1]] = { action: m[2], x, y }; f.seen[m[1]].add(m[2]); }
    else if (/^[12]P .*\(\d+\/\d+\)$/.test(t)) { const r = /\((\d+)\/(\d+)\)/.exec(t); f.hud[t[0] - 1] = +r[1]; }
    else if (/^\d\d$/.test(t)) { f.time = +t; f.over = f.nextOver ?? null; f.nextOver = null; }
    else if (/獲勝|平手/.test(t)) f.over = f.nextOver = t;
    return orig.apply(this, arguments);
  };
});
const read = () => page.evaluate(() => ({ p: window.__f.p, hp: window.__f.hud, time: window.__f.time, over: window.__f.over }));
const resetSeen = () => page.evaluate(() => Object.values(window.__f.seen).forEach((s) => s.clear()));
const seen = () => page.evaluate(() => Object.fromEntries(Object.entries(window.__f.seen).map(([k, v]) => [k, [...v]])));
const wait = (ms) => page.waitForTimeout(ms);
const tap = async (k, ms = 50) => { await page.keyboard.down(k); await wait(ms); await page.keyboard.up(k); };
const shot = (n) => page.screenshot({ path: `${shots}/${n}.png` });
const results = [];
const check = (name, ok, extra = '') => { results.push(ok); console.log(ok ? 'PASS' : 'FAIL', name, extra); };
const restart = async () => { await page.click('#restart-btn'); await wait(150); };

await page.goto(url); await wait(500); await shot('01-start');

async function moves(who, keys) {
  await restart(); await resetSeen();
  const before = (await read()).p[who];
  await tap(keys.right, 250); const walked = (await read()).p[who];
  await tap(keys.down, 200); const deep = (await read()).p[who];
  await restart(); // the CPU closes in within ~1s, so restart before each group
  await tap(keys.left); await wait(50); await page.keyboard.down(keys.left); await wait(200);
  await page.keyboard.up(keys.left); await tap(keys.right, 100); await wait(100); await restart();
  await tap(keys.jump); await wait(200); await shot(`02-${who}-jump`); await tap(keys.attack); await wait(300); await restart();
  await page.keyboard.down(keys.defend); await wait(200); await shot(`03-${who}-defend`); await page.keyboard.up(keys.defend); await restart();
  for (let i = 0; i < 3; i++) { await tap(keys.attack, 40); await wait(110); }
  await wait(800);
  const s = (await seen())[who];
  check(`${who} walk x/z`, walked.x > before.x && deep.y > walked.y, `${before.x},${before.y} -> ${deep.x},${deep.y}`);
  for (const a of ['walk', 'run', 'jump', 'airAttack', 'defend', 'jab1', 'jab2', 'jab3']) check(`${who} ${a}`, s.includes(a));
}

// vs CPU: the preset keys for 1P
await moves('1P', { left: 'ArrowLeft', right: 'ArrowRight', down: 'ArrowDown', attack: 'j', jump: 'k', defend: 'l' });

async function fight(label, p1) {
  await restart();
  const held = new Set();
  const set = async (k, on) => { if (on === held.has(k)) return; on ? held.add(k) : held.delete(k); await page.keyboard[on ? 'down' : 'up'](k); };
  let s, n = 0, mid = false;
  const t0 = Date.now();
  while (!(s = await read()).over && Date.now() - t0 < 110000) {
    if (p1) {
      const a = s.p['1P'], b = s.p['2P'], dx = b.x - a.x, dy = b.y - a.y;
      await set('ArrowRight', dx > 55); await set('ArrowLeft', dx < -55);
      await set('ArrowDown', dy > 10); await set('ArrowUp', dy < -10);
      await set('j', Math.abs(dx) <= 65 && !held.has('j') && ['idle', 'walk'].includes(a.action));
    }
    if (!mid && s.hp[0] + s.hp[1] < 1800) { mid = true; await shot(`04-${label}-mid`); }
    n++; await wait(40);
  }
  for (const k of [...held]) await set(k, false);
  await wait(300); await shot(`05-${label}-end`);
  const end = await read();
  check(`${label}: match decided`, !!end.over, `${end.over} hp=${end.hp} time=${end.time}`);
  await wait(500);
  check(`${label}: frozen after end`, JSON.stringify((await read()).hp) === JSON.stringify(end.hp));
  await restart();
  const r = await read();
  check(`${label}: restart`, !r.over && r.time >= 89 && r.p['1P'].x < 300 && r.hp[0] > end.hp[0] - 1 && r.hp[1] > 0, `hp=${r.hp} time=${r.time}`);
}
await fight('cpu-wins', false);
await shot('06-restarted');
await fight('player-plays', true);

await page.selectOption('#mode-select', 'pvp'); await wait(200); await shot('07-pvp');
await moves('1P', { left: 'a', right: 'd', down: 's', attack: 'f', jump: 'g', defend: 'h' });
await moves('2P', { left: 'ArrowLeft', right: 'ArrowRight', down: 'ArrowDown', attack: 'j', jump: 'k', defend: 'l' });
await restart(); await resetSeen();
await Promise.all([page.keyboard.down('d'), page.keyboard.down('ArrowLeft')]); await wait(300);
const both = await read(); await page.keyboard.up('d'); await page.keyboard.up('ArrowLeft');
check('pvp simultaneous input', both.p['1P'].action === 'walk' && both.p['2P'].action === 'walk');

// blur clears held keys
await restart(); await page.keyboard.down('d'); await wait(100);
await page.evaluate(() => window.dispatchEvent(new Event('blur'))); await wait(100);
check('blur releases keys', (await read()).p['1P'].action === 'idle'); await page.keyboard.up('d');

check('no console errors', errors.length === 0, JSON.stringify(errors));
await browser.close();
console.log(`${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
