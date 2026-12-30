// M2 browser test: all 36 specials by real keys, CPU specials, palette swap, viewer.html.
//   npm run dev -- --port 5199
//   PLAYWRIGHT=/path/to/node_modules/playwright/index.mjs SHOTS=/tmp/shots node scripts/e2e/m2.mjs
const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright');
const { CHARACTERS } = await import('../../src/gen/registry.ts');
const url = process.env.URL ?? 'http://localhost:5199/';
const shots = process.env.SHOTS ?? 'e2e-shots';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 900, height: 760 } });
const errors = [];
page.on('console', (m) => { if ((m.type() === 'error' || m.type() === 'warning') && !m.text().includes('willReadFrequently')) errors.push(m.text()); }); // that warning is from this script's getImageData
page.on('pageerror', (e) => errors.push(String(e)));
page.on('response', (r) => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
await page.addInitScript(() => {
  const f = { seen: { '1P': new Set(), '2P': new Set() }, cd: new Set(), draws: new Set() };
  window.__f = f;
  const orig = CanvasRenderingContext2D.prototype.fillText;
  CanvasRenderingContext2D.prototype.fillText = function (t, ...r) {
    const m = /^(1P|2P) · (.+)$/.exec(t);
    if (m) f.seen[m[1]].add(m[2]);
    else if (/\[\d+\.\ds\]$/.test(t)) f.cd.add(t.replace(/ \[.*/, '').split(' ')[1]);
    return orig.call(this, t, ...r);
  };
  const draw = CanvasRenderingContext2D.prototype.drawImage;
  CanvasRenderingContext2D.prototype.drawImage = function (img, ...a) {
    if (img instanceof HTMLImageElement && img.src.endsWith('effects.png') && a.length === 8) f.draws.add(`${a[0]},${a[1]}`);
    return draw.call(this, img, ...a);
  };
});
const wait = (ms) => page.waitForTimeout(ms);
const results = [];
const check = (name, ok, extra = '') => { results.push(ok); if (!ok || process.env.VERBOSE) console.log(ok ? 'PASS' : 'FAIL', name, extra); };
const shot = (n) => page.screenshot({ path: `${shots}/${n}.png` });
const reset = () => page.evaluate(() => { const f = window.__f; f.seen['1P'].clear(); f.seen['2P'].clear(); f.cd.clear(); });
const read = () => page.evaluate(() => ({ p1: [...window.__f.seen['1P']], p2: [...window.__f.seen['2P']], cd: [...window.__f.cd] }));

await page.goto(url); await wait(600); await shot('01-select');
await page.selectOption('#mode-select', 'pvp');
const keys = {
  '1P': { def: 'h', atk: 'f', dirs: ['d', 'w', 's'] },
  '2P': { def: 'l', atk: 'j', dirs: ['ArrowLeft', 'ArrowUp', 'ArrowDown'] },
};
let released = 0;
for (let c = 0; c < 6; c++) {
  for (const [combo, slots] of [[0, [0, 1, 2]], [19, [3, 4, 5]]]) {
    for (const s of ['a', 'b']) {
      await page.selectOption(`#char-${s}`, String(c));
      await page.selectOption(`#moves-${s}`, String(combo));
    }
    for (const [who, k] of Object.entries(keys)) {
      for (let i = 0; i < 3; i++) {
        const name = CHARACTERS[c].moves[slots[i]];
        await page.click('#restart-btn'); await wait(150); await reset();
        await page.keyboard.down(k.def); await wait(60);
        await page.keyboard.down(k.dirs[i]); await wait(40);
        await page.keyboard.down(k.atk); await wait(60);
        for (const key of [k.atk, k.dirs[i], k.def]) await page.keyboard.up(key);
        await wait(250);
        if (who === '1P') await shot(`move-${CHARACTERS[c].code}-${slots[i]}`);
        const r = await read();
        const ok = (who === '1P' ? r.p1 : r.p2).includes(name) && r.cd.includes(name);
        check(`${who} ${name}`, ok, JSON.stringify(r)); if (ok) released++;
      }
    }
  }
}
console.log(`specials released by keyboard: ${released}/72 (36 moves x 2 sides)`);
console.log('distinct effect sprites drawn:', await page.evaluate(() => window.__f.draws.size));

// CPU uses specials
await page.selectOption('#mode-select', 'cpu');
await page.selectOption('#char-b', '2'); await page.selectOption('#moves-b', '0');
await page.click('#restart-btn'); await reset(); await wait(15000);
const cpu = (await read()).p2.filter((n) => CHARACTERS[2].moves.includes(n));
check('CPU uses specials', cpu.length > 0, JSON.stringify(cpu)); console.log('CPU used:', cpu.join(','));

// Palette applies in the arena
await page.selectOption('#mode-select', 'pvp');
const arena = [];
for (let p = 0; p < 12; p++) {
  await page.selectOption('#pal-a', String(p)); await page.click('#restart-btn'); await wait(250);
  arena.push(await page.evaluate(() => {
    const d = document.querySelector('#arena').getContext('2d').getImageData(200, 200, 140, 150).data;
    return d.join();
  }));
}
check('arena: 12 palettes all differ', new Set(arena).size === 12, String(new Set(arena).size));

// Viewer
await page.goto(url + 'viewer.html'); await wait(600);
const pixels = () => page.evaluate(() => {
  const d = document.querySelector('#preview').getContext('2d').getImageData(0, 0, 288, 236).data;
  let n = 0, keyed = 0, h = 0;
  for (let i = 0; i < d.length; i += 4) {
    if (!d[i + 3]) continue;
    n++;
    const [r, g, b] = [d[i], d[i + 1], d[i + 2]];
    if ([r, g, b].filter((v) => v === 0).length === 2 && [r, g, b].some((v) => v === 255 || v === 176)) keyed++;
    if (r === 255 && b === 255 && g === 0 || r === 176 && b === 176 && g === 0) keyed++;
    h = (h * 31 + i + r * 7 + g * 11 + b * 13) | 0;
  }
  return { n, keyed, h };
});
let actions = 0;
for (let c = 0; c < 6; c++) {
  await page.selectOption('#char-select', String(c)); await wait(300);
  const buttons = await page.$$eval('#action-list button', (b) => b.map((x) => x.textContent));
  check(`viewer ${c} has 18 actions`, buttons.length === 18);
  for (let i = 0; i < buttons.length; i++) {
    await page.click(`#action-list button:nth-child(${i + 1})`);
    const frames = new Set(); const hashes = new Set(); let blank = 0, keyed = 0, total = 1;
    for (let t = 0; t < 40 && frames.size < total; t++) {
      await wait(40);
      const info = await page.textContent('#info'); const m = /Frame (\d+)\/(\d+)/.exec(info); total = +m[2]; frames.add(m[1]);
      const px = await pixels(); hashes.add(px.h); if (!px.n) blank++; keyed += px.keyed;
    }
    const ok = frames.size === total && !blank && !keyed && (total === 1 || hashes.size > 1);
    check(`viewer ${CHARACTERS[c].code} ${buttons[i]}`, ok, `frames ${frames.size}/${total} distinct ${hashes.size} blank ${blank} keyColorPx ${keyed}`);
    actions++;
  }
  await page.click('#action-list button:nth-child(1)');
  const pal = new Set(); let keyed = 0;
  for (let p = 0; p < 12; p++) {
    await page.selectOption('#palette-select', String(p)); await page.click('#action-list button:nth-child(1)'); await wait(120);
    const px = await pixels(); pal.add(px.h); keyed += px.keyed;
  }
  check(`viewer ${CHARACTERS[c].code} 12 palettes differ`, pal.size === 12 && !keyed, `${pal.size} keyColorPx ${keyed}`);
  await page.selectOption('#palette-select', '0'); await wait(100); await shot(`viewer-${CHARACTERS[c].code}`);
}
console.log('viewer actions played:', actions);
const a = (await pixels()).h; await page.check('#flip-check'); await wait(60);
check('viewer mirror toggle', (await pixels()).h !== a);
await page.click('#play-all-btn'); await wait(2500);
check('viewer auto cycle advances', !(await page.textContent('#info')).includes('· idle ·'));
check('no console errors', errors.length === 0, JSON.stringify(errors.slice(0, 5)));
await browser.close();
console.log(`${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
