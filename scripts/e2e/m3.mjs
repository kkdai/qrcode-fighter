// M3 browser test (collection, scanning, XP, fair mode, bad storage, touch).
//   npm run dev -- --port 5203 ; npx vite preview --port 5204
//   PLAYWRIGHT=/path/playwright/index.mjs IMG=/path/to/generated-qr-images SHOTS=/tmp/shots node scripts/e2e/m3.mjs
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright');
const url = process.env.URL ?? 'http://localhost:5203/';
const prod = process.env.PROD_URL ?? 'http://localhost:5204/';
const IMG = process.env.IMG, SHOTS = process.env.SHOTS ?? 'e2e-shots';
const texts = JSON.parse(readFileSync(`${IMG}/texts.json`));
const sha = (t) => createHash('sha256').update(t, 'utf8').digest('hex');
const results = [], errors = [];
const check = (name, ok, extra = '') => { results.push(ok); console.log(ok ? 'PASS' : 'FAIL', name, extra); };
const hook = () => {
  const f = { p: {}, hud: [], seen: new Set() };
  window.__f = f;
  const orig = CanvasRenderingContext2D.prototype.fillText;
  CanvasRenderingContext2D.prototype.fillText = function (t, x, y) {
    const m = /^(1P|2P) · (.+)$/.exec(t);
    if (m) { f.p[m[1]] = { action: m[2], x, y }; f.seen.add(m[1] + ':' + m[2]); }
    else { const h = /^([12])P .* Lv\.(\d+) \((\d+)\/(\d+)\)$/.exec(t); if (h) f.hud[h[1] - 1] = { lv: +h[2], hp: +h[3], max: +h[4] }; }
    return orig.apply(this, arguments);
  };
};
async function open(browser, { base = url, init, ctx = {}, label = '' } = {}) {
  const context = await browser.newContext({ viewport: { width: 1000, height: 900 }, ...ctx });
  const page = await context.newPage();
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type()) && !m.text().includes('willReadFrequently')) errors.push(`${label} ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`${label} pageerror ${e.message}`));
  await page.addInitScript(hook);
  if (init) await page.addInitScript(init.fn, init.arg);
  await page.goto(base); await page.waitForTimeout(500);
  return { context, page };
}
const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('qrf:collection') ?? 'null'));
const status = (page) => page.textContent('#scan-status');
async function upload(page, file) {
  await page.click('#nav-scan');
  const before = await status(page);
  await page.setInputFiles('#input-qr-file', `${IMG}/${file}`);
  await page.waitForFunction((b) => { const t = document.querySelector('#scan-status').textContent; return t !== b && !t.startsWith('正在'); }, before, { timeout: 8000 }).catch(() => {});
  await page.waitForTimeout(150);
  return status(page);
}
const fighter = (over = {}) => ({ id: 'local-x', playerId: 'local-player', qrHash: 'a'.repeat(64), ruleVersion: 'v1', characterId: 0, paletteId: 1, moves: [0, 1, 2], base: { hp: 1000, atk: 100, def: 100 }, growthId: 0, level: 1, xp: 0, ...over });
const seed = (fighters) => ({ fn: (raw) => { if (!sessionStorage.getItem('seeded')) { localStorage.setItem('qrf:collection', raw); sessionStorage.setItem('seeded', '1'); } }, arg: JSON.stringify({ version: 1, fighters }) });

const browser = await chromium.launch();
// ---- empty collection + uploads
{
  const { page, context } = await open(browser, { label: 'upload' });
  check('empty guide shown', await page.isVisible('#empty-guide') && !(await page.isVisible('#collection-section')));
  await page.screenshot({ path: `${SHOTS}/01-empty.png` });
  await page.click('#nav-battle');
  check('battle disabled when empty', await page.isDisabled('#btn-start-match'));
  await page.click('#nav-home'); await page.click('#empty-scan-btn');
  check('guide button opens scanner', await page.isVisible('#view-scan'));
  let n = 0;
  for (const k of ['ascii', 'zh', 'url', 'space', 'other']) {
    const s = await upload(page, `${k}.png`); n++;
    const d = await stored(page);
    check(`upload ${k} (${texts[k].length} chars)`, s.startsWith('獲得新') && d?.fighters.length === n && d.fighters.at(-1).qrHash === sha(texts[k]), s);
  }
  const first = (await stored(page)).fighters[0];
  const again = await upload(page, 'ascii.png');
  const d = await stored(page);
  check('rescan returns same fighter', again.includes('已擁有') && d.fighters.length === 5 && JSON.stringify(d.fighters[0]) === JSON.stringify(first), again);
  check('raw QR text not stored', !JSON.stringify(await page.evaluate(() => ({ ...localStorage, ...sessionStorage }))).includes('QRF-TEST'));
  for (const [f, label] of [['transparent.png', 'transparent-background QR'], ['inverted.png', 'inverted QR'], ['big5.png', 'non-UTF-8 (Big5) QR']]) {
    const s = await upload(page, f); check(`upload ${label}`, s.startsWith('獲得新'), s);
  }
  const count = (await stored(page)).fighters.length;
  for (const f of ['../../t4/img/corrupt.png']) { const s = await upload(page, 'corrupt.png'); check('corrupt file: clear message', /無法讀取|找不到/.test(s), s); }
  { await page.click('#nav-scan'); const png = await page.screenshot(); await page.setInputFiles('#input-qr-file', { name: 'noqr.png', mimeType: 'image/png', buffer: png }); await page.waitForTimeout(1500); const s = await status(page); check('non-QR picture: clear message', s.includes('找不到 QRCode'), s); }
  check('failed uploads add nothing', (await stored(page)).fighters.length === count);
  await page.click('#nav-home'); await page.waitForTimeout(400); await page.screenshot({ path: `${SHOTS}/02-collection.png`, fullPage: true });
  // delete
  const before = (await stored(page)).fighters;
  await page.click('.fighter-card:nth-child(2)');
  await page.click('#detail-delete-btn'); await page.waitForTimeout(200);
  const after = (await stored(page)).fighters;
  check('delete removes selected only', after.length === before.length - 1 && !after.some((f) => f.id === before[1].id));
  await page.reload(); await page.waitForTimeout(500);
  check('collection persists over reload', await page.locator('.fighter-card').count() === after.length);
  while (await page.locator('.fighter-card').count()) { await page.click('#detail-delete-btn'); await page.waitForTimeout(100); }
  check('delete all -> empty guide, detail hidden', await page.isVisible('#empty-guide') && !(await page.isVisible('#detail-card')));
  const s = await upload(page, 'zh.png');
  check('rescan after delete recreates Lv.1', s.startsWith('獲得新') && (await stored(page)).fighters[0].level === 1);
  await context.close();
}
// ---- battles, XP, levels, fair mode
async function battle(page, { mode = 'cpu', rule = 'free', p1, win = false } = {}) {
  await page.click('#nav-battle');
  await page.selectOption('#mode-select', mode); await page.selectOption('#rule-select', rule);
  if (p1) await page.selectOption('#pick-p1', p1);
  await page.click('#btn-start-match'); await page.waitForTimeout(400);
  const hud = await page.evaluate(() => window.__f.hud);
  const held = new Set();
  const set = async (k, on) => { if (on === held.has(k)) return; on ? held.add(k) : held.delete(k); await page.keyboard[on ? 'down' : 'up'](k); };
  await page.evaluate(() => document.activeElement.blur());
  const t0 = Date.now();
  while (!(await page.isVisible('#settlement-panel')) && Date.now() - t0 < 100000) {
    if (win) {
      const { p } = await page.evaluate(() => window.__f); const a = p['1P'], b = p['2P'], dx = b.x - a.x, dy = b.y - a.y;
      await set('ArrowRight', dx > 45); await set('ArrowLeft', dx < -45); await set('ArrowDown', dy > 8); await set('ArrowUp', dy < -8);
      await set('j', Math.abs(dx) <= 55 && !held.has('j') && ['idle', 'walk'].includes(a.action));
    }
    await page.waitForTimeout(40);
  }
  for (const k of [...held]) await set(k, false);
  await page.waitForTimeout(300);
  return { hud, title: await page.textContent('#settlement-title'), detail: await page.textContent('#settlement-detail'), end: await page.evaluate(() => window.__f.hud) };
}
{
  const { page, context } = await open(browser, { label: 'battle', init: seed([fighter({ xp: 90 }), fighter({ id: 'local-y', qrHash: 'b'.repeat(64), characterId: 1, level: 30 })]) });
  let r = await battle(page, { p1: 'local-x' });
  let f = (await stored(page)).fighters[0];
  check('CPU loss gives +40 and levels 1->2', /敗北.*\+40/.test(r.title) && f.level === 2 && f.xp === 30 && r.detail.includes('Lv.1 → Lv.2'), `${r.title} | ${r.detail} | lv${f.level} xp${f.xp}`);
  check('free mode: CPU same level as fighter', r.hud[0].lv === 1 && r.hud[1].lv === 1);
  await page.screenshot({ path: `${SHOTS}/03-settle.png`, fullPage: true });
  await page.waitForTimeout(1500);
  check('XP granted once', (await stored(page)).fighters[0].xp === 30);
  await page.click('#btn-rematch'); await page.waitForTimeout(300);
  check('rematch hides settlement, new level', !(await page.isVisible('#settlement-panel')) && (await page.evaluate(() => window.__f.hud[0].lv)) === 2);
  // let the rematch finish too (idle 1P loses again): 30 + 40 = 70
  await page.waitForSelector('#settlement-panel.visible', { timeout: 100000 });
  await page.click('#btn-back-home');
  r = await battle(page, { p1: 'local-x', win: true });
  const f2 = (await stored(page)).fighters[0];
  check('CPU win gives +100', /勝利.*\+100/.test(r.title) && f2.level === 3 && f2.xp === 50, `${r.title} | ${r.detail} | lv${f2.level} xp${f2.xp}`);
  await page.click('#btn-back-home');
  r = await battle(page, { p1: 'local-x', rule: 'fair' });
  check('fair mode: both Lv.15', r.hud[0].lv === 15 && r.hud[1].lv === 15, JSON.stringify(r.hud));
  check('fair mode still awards XP to stored level', (await stored(page)).fighters[0].xp === 90, String((await stored(page)).fighters[0].xp));
  await page.click('#btn-back-home');
  r = await battle(page, { p1: 'local-y' });
  const y = (await stored(page)).fighters[1];
  check('Lv.30 stays capped', y.level === 30 && y.xp === 0, `${r.title} | ${r.detail}`);
  await page.click('#btn-back-home');
  const snap = JSON.stringify(await stored(page));
  await page.click('#nav-battle'); await page.selectOption('#mode-select', 'pvp'); await page.selectOption('#rule-select', 'fair');
  await page.selectOption('#pick-p1', 'local-x'); await page.selectOption('#pick-p2', 'local-y'); await page.click('#btn-start-match'); await page.waitForTimeout(400);
  await page.evaluate(() => { window.__f.seen.clear(); document.activeElement.blur(); });
  await page.keyboard.down('d'); await page.keyboard.down('ArrowLeft'); await page.waitForTimeout(300); await page.keyboard.up('d'); await page.keyboard.up('ArrowLeft');
  const pv = await page.evaluate(() => ({ hud: window.__f.hud, seen: [...window.__f.seen] }));
  check('pvp fair: two picks, Lv.15, both controllable', pv.hud[0].lv === 15 && pv.hud[1].lv === 15 && pv.seen.includes('1P:walk') && pv.seen.includes('2P:walk'));
  // deleting the fighter that is mid-match, pvp no XP
  check('pvp leaves storage untouched', JSON.stringify(await stored(page)) === snap);
  await context.close();
}
// ---- corrupt storage
const bad = {
  'not json': '{oops', null: 'null', number: '42', 'array': '[1,2]', 'wrong version': '{"version":99,"fighters":[]}', 'fighters not array': '{"version":1,"fighters":{}}',
  'junk entries': JSON.stringify({ version: 1, fighters: [null, 1, 'x', {}, fighter({ characterId: 9 }), fighter({ id: 'ok', level: 3 }), fighter({ level: 99 })] }),
  'huge xp': JSON.stringify({ version: 1, fighters: [fighter({ xp: 1e15 })] }),
  'duplicate ids': JSON.stringify({ version: 1, fighters: [fighter(), fighter()] }),
};
for (const [name, raw] of Object.entries(bad)) {
  const { page, context } = await open(browser, { label: `bad:${name}`, init: seed([]) });
  await page.evaluate((r) => localStorage.setItem('qrf:collection', r), raw); await page.reload(); await page.waitForTimeout(400);
  const cards = await page.locator('.fighter-card').count(), guide = await page.isVisible('#empty-guide');
  const s = await upload(page, 'ascii.png');
  check(`bad storage (${name}): page works`, s.startsWith('獲得新') && (cards > 0 || guide), `cards=${cards}`);
  await context.close();
}
for (const [name, fn] of [['setItem throws (quota)', () => { Storage.prototype.setItem = () => { throw new DOMException('full', 'QuotaExceededError'); }; }], ['localStorage access throws (blocked)', () => { Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('blocked', 'SecurityError'); } }); }]]) {
  const before = errors.length;
  const { page, context } = await open(browser, { label: name, init: { fn } });
  const s = await upload(page, 'ascii.png').catch((e) => e.message);
  await page.waitForTimeout(300);
  const visible = await page.locator('.fighter-card').count();
  check(`${name}: user is told or fighter kept`, visible > 0 || /無法|失敗|儲存/.test(s), `status="${s}" cards=${visible} errors=${errors.slice(before).join(';').slice(0, 150)}`);
  errors.length = before;
  await context.close();
}
// ---- production build: no dev text box
{
  const { page, context } = await open(browser, { base: prod, label: 'prod' });
  await page.click('#nav-scan');
  check('prod: dev text box hidden', !(await page.isVisible('#dev-text-box')));
  const s = await upload(page, 'zh.png'); check('prod: upload works', s.startsWith('獲得新'), s);
  await context.close();
}
await browser.close();
// ---- camera
async function cam(file, extraArgs = ['--use-fake-ui-for-media-stream']) {
  const b = await chromium.launch({ args: ['--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${IMG}/${file}`, ...extraArgs] });
  return b;
}
const trackHook = { fn: () => {
  const orig = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  window.__tracks = [];
  navigator.mediaDevices.getUserMedia = async (c) => { await new Promise((r) => setTimeout(r, window.__delay ?? 0)); const s = await orig(c); window.__tracks.push(...s.getTracks()); return s; };
} };
const live = (page) => page.evaluate(() => window.__tracks.filter((t) => t.readyState === 'live').length);
{
  const b = await cam('cam.y4m');
  const { page, context } = await open(b, { label: 'camera', init: trackHook });
  await page.click('#nav-scan'); await page.click('#btn-start-cam'); await page.waitForTimeout(2500);
  const d = await stored(page);
  check('camera scan adds fighter', d?.fighters.length === 1 && d.fighters[0].qrHash === sha('QRF-CAMERA-中文'), await status(page));
  check('camera released after scan', (await live(page)) === 0 && await page.isVisible('#view-home'));
  await page.click('#nav-scan'); await page.click('#btn-start-cam'); await page.waitForTimeout(2500);
  check('camera rescan same fighter', (await stored(page)).fighters.length === 1 && (await status(page)).includes('已擁有'), await status(page));
  await context.close(); await b.close();
}
{
  const b = await cam('blankcam.y4m');
  const { page, context } = await open(b, { label: 'camera-blank', init: trackHook });
  await page.click('#nav-scan'); await page.click('#btn-start-cam'); await page.waitForTimeout(1000);
  check('camera preview running', (await live(page)) === 1 && await page.isVisible('#scan-video'), await status(page));
  await page.screenshot({ path: `${SHOTS}/04-camera.png` });
  await page.click('#btn-stop-cam'); check('stop button releases camera', (await live(page)) === 0);
  await page.click('#btn-start-cam'); await page.waitForTimeout(600); await page.click('#nav-home'); check('leaving view releases camera', (await live(page)) === 0);
  for (const [how, sel] of [['navigate away', '#nav-home'], ['press 關閉相機', '#btn-stop-cam']]) {
    await page.click('#nav-scan'); await page.evaluate(() => { window.__delay = 1500; });
    await page.click('#btn-start-cam'); await page.waitForTimeout(200); await page.click(sel); await page.waitForTimeout(2500);
    const n = await live(page);
    check(`${how} while permission pending: camera not left on`, n === 0, `live tracks=${n} status="${await status(page)}"`);
    await page.click('#nav-scan'); if (await page.isVisible('#btn-stop-cam')) await page.click('#btn-stop-cam'); else if (n) { await page.click('#btn-start-cam'); await page.waitForTimeout(1800); await page.click('#btn-stop-cam'); }
    await page.evaluate(() => { window.__tracks.forEach((t) => t.stop()); window.__delay = 0; });
  }
  await context.close(); await b.close();
}
{
  // headless Chromium cannot produce a real denial (it throws NotSupportedError), so reject like a real browser does
  const b = await cam('blankcam.y4m');
  const { page, context } = await open(b, { label: 'camera-denied', init: { fn: () => { navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('denied', 'NotAllowedError'); }; } } });
  await page.click('#nav-scan'); await page.click('#btn-start-cam'); await page.waitForTimeout(1000);
  const s = await status(page);
  check('permission denied: clear message', s.includes('權限被拒絕'), s);
  check('permission denied: buttons reset', await page.isVisible('#btn-start-cam') && !(await page.isVisible('#btn-stop-cam')) && !(await page.isVisible('#scan-video')));
  await context.close(); await b.close();
}
check('no console errors/warnings', errors.length === 0, JSON.stringify(errors.slice(0, 6)));
console.log(`${results.filter(Boolean).length}/${results.length} passed`);
