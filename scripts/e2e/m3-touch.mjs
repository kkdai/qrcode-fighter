// M3 phone test: layout in portrait/landscape, multi-touch, double-tap run, specials.
//   PLAYWRIGHT=... SHOTS=... node scripts/e2e/m3-touch.mjs  (vite dev on 5203)
const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright');
const url = process.env.URL ?? 'http://localhost:5203/', SHOTS = process.env.SHOTS ?? 'e2e-shots';
const results = [], errors = [];
const check = (n, ok, x = '') => { results.push(ok); console.log(ok ? 'PASS' : 'FAIL', n, x); };
const browser = await chromium.launch();
const fighter = { id: 'local-x', playerId: 'local-player', qrHash: 'a'.repeat(64), ruleVersion: 'v1', characterId: 0, paletteId: 1, moves: [0, 1, 2], base: { hp: 1000, atk: 100, def: 100 }, growthId: 0, level: 15, xp: 0 };
for (const [name, viewport] of [['portrait', { width: 390, height: 844 }], ['landscape', { width: 844, height: 390 }], ['landscape-small', { width: 667, height: 375 }]]) {
  const context = await browser.newContext({ viewport, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  const page = await context.newPage();
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript((raw) => {
    localStorage.setItem('qrf:collection', raw);
    const f = { p: {}, seen: new Set() }; window.__f = f;
    const orig = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (t, x, y) { const m = /^(1P|2P) · (.+)$/.exec(t); if (m) { f.p[m[1]] = { action: m[2], x, y }; if (m[1] === '1P') f.seen.add(m[2]); } return orig.apply(this, arguments); };
  }, JSON.stringify({ version: 1, fighters: [fighter] }));
  await page.goto(url); await page.waitForTimeout(500);
  await page.screenshot({ path: `${SHOTS}/m-${name}-home.png` });
  const overflowX = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  check(`${name} home: no horizontal overflow`, overflowX <= 0, String(overflowX));
  await page.tap('#nav-battle'); await page.tap('#btn-start-match'); await page.waitForTimeout(500);
  await page.screenshot({ path: `${SHOTS}/m-${name}-battle.png` });
  const geo = await page.evaluate(() => {
    const r = (s) => { const b = document.querySelector(s).getBoundingClientRect(); return { top: Math.round(b.top + scrollY), bottom: Math.round(b.bottom + scrollY), h: Math.round(b.height) }; };
    return { canvas: r('#arena'), pad: r('#touch-controls'), vh: innerHeight, scrollY };
  });
  // usable only if some scroll position shows the whole arena and the whole pad together
  check(`${name}: arena + touch controls fit on one screen`, geo.pad.bottom - geo.canvas.top <= geo.vh, JSON.stringify(geo) + ` need ${geo.pad.bottom - geo.canvas.top}px of ${geo.vh}`);
  const autoVisible = await page.evaluate(() => document.querySelector('#touch-controls').getBoundingClientRect().bottom <= innerHeight);
  check(`${name}: controls visible without manual scrolling after 開打`, autoVisible);

  // multi-touch through CDP (real pointer events, several contacts at once)
  await page.evaluate(() => document.querySelector('#touch-controls').scrollIntoView({ block: 'end' }));
  const cdp = await context.newCDPSession(page);
  const pos = {};
  for (const k of ['left', 'right', 'up', 'down', 'attack', 'jump', 'defend']) { const b = await page.locator(`[data-touch-btn=${k}]`).boundingBox(); pos[k] = { x: b.x + b.width / 2, y: b.y + b.height / 2 }; }
  const down = new Map(); let id = 0;
  const press = async (k) => { down.set(k, { ...pos[k], id: ++id }); await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [...down.values()] }); };
  const lift = async (k) => { down.delete(k); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [...down.values()] }); };
  const wait = (ms) => page.waitForTimeout(ms);
  const restart = async () => { if (down.size) await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] }); down.clear(); await page.evaluate(() => document.querySelector('#btn-start-match').click()); await page.evaluate(() => document.querySelector('#touch-controls').scrollIntoView({ block: 'end' })); await wait(250); await page.evaluate(() => window.__f.seen.clear()); };
  const seen = () => page.evaluate(() => [...window.__f.seen]);
  const me = () => page.evaluate(() => window.__f.p['1P']);
  const pressedCount = () => page.locator('.touch-btn.pressed').count();

  await restart(); let a = await me(); await press('right'); await press('down'); await wait(300); let b = await me(); await lift('right'); await lift('down');
  check(`${name}: two-finger diagonal`, b.x > a.x && b.y > a.y, `${a.x | 0},${a.y} -> ${b.x | 0},${b.y}`);
  await wait(150); check(`${name}: released -> idle, no stuck button`, (await me()).action === 'idle' && (await pressedCount()) === 0);
  await restart(); await press('right'); await wait(60); await lift('right'); await wait(60); await press('right'); await wait(250); await lift('right');
  check(`${name}: double-tap runs`, (await seen()).includes('run'), String(await seen()));
  await restart(); await press('jump'); await wait(150); await press('attack'); await wait(100); await lift('attack'); await lift('jump');
  let s = await seen(); check(`${name}: jump + air attack`, s.includes('jump') && s.includes('airAttack'), String(s));
  for (const [dir, move] of [['right', '鐵砧拳'], ['up', '火星濺射'], ['down', '風箱衝撞']]) {
    await restart(); await press('defend'); await wait(80); await press(dir); await wait(50); await press('attack'); await wait(80);
    await lift('attack'); await lift(dir); await lift('defend'); await wait(150);
    s = await seen(); check(`${name}: special ${move} (3 fingers)`, s.includes(move), String(s));
  }
  // finger slides from ← to → without lifting
  await restart(); await press('left'); await wait(100); a = await me();
  down.set('left', { ...down.get('left'), ...pos.right }); await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [...down.values()] }); await wait(100); const m1 = await me(); await wait(200); b = await me(); await lift('left');
  console.log(`INFO ${name}: slide ← to → : ${b.x > m1.x ? 'switches direction' : 'keeps walking left (no slide support)'}`);
  await context.close();
}
check('no console errors', errors.length === 0, JSON.stringify(errors.slice(0, 5)));
await browser.close();
console.log(`${results.filter(Boolean).length}/${results.length} passed`);
