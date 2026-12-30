#!/usr/bin/env node
/**
 * Art sample preview generator: outputs comparison & live-battle screenshots to .audit/art/
 *  (a) forge-compare.png: Old Forge (git main) vs New Forge (160x160 3-tone) enlarged side-by-side
 *  (b) stage-battle-844x390.png: Live mobile landscape battle on Taiwan Night Market stage with Forge
 *  (c) hit-fx-moment.png: Impact-frame screenshot showing starburst, sparks, damage bounce & night market stage
 *
 * Usage: npm run build && node scripts/art-preview.mjs
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { generateFighter, qrHash } from '../src/gen/generate.ts';
import { createServerApp } from '../src/server/app.ts';
import { MemoryStore } from '../src/server/memoryStore.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DIST_DIR = resolve(ROOT, 'dist');
const OUT_DIR = resolve(ROOT, '.audit/art');
const GEN_SECRET = 'art-preview-local-secret';

function findForgeQrText() {
  for (let i = 0; i < 500; i += 1) {
    const text = `art-preview-forge-${i}`;
    const f = generateFighter(qrHash(text), GEN_SECRET);
    if (f.characterId === 0) return { text, hash: qrHash(text) };
  }
  throw new Error('Failed to find a Forge QR hash');
}

async function generateComparisonImage(browser) {
  const oldPngBuf = execFileSync('git', ['show', 'main:public/sprites/forge.png'], { cwd: ROOT });
  const oldJsonStr = execFileSync('git', ['show', 'main:public/sprites/forge.json'], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  const newPngBuf = readFileSync(resolve(ROOT, 'public/sprites/forge.png'));
  const newJsonStr = readFileSync(resolve(ROOT, 'public/sprites/forge.json'), 'utf8');

  const oldDataUrl = `data:image/png;base64,${oldPngBuf.toString('base64')}`;
  const newDataUrl = `data:image/png;base64,${newPngBuf.toString('base64')}`;
  const oldMeta = JSON.parse(oldJsonStr);
  const newMeta = JSON.parse(newJsonStr);

  const poses = [
    { label: '待機 idle', action: 'idle', idx: 0 },
    { label: '一拳 jab1', action: 'punch', idx: 1 },
    { label: '上鉤拳 jab3', action: 'punch', idx: 5 },
    { label: '防禦 defend', action: 'defend', idx: 1 },
    { label: '鐵砧拳 sp0', action: 'special0', idx: 1 },
    { label: '大槌落 sp4', action: 'special4', idx: 1 },
    { label: '百鍊連打 sp5', action: 'special5', idx: 1 },
    { label: '受擊 hurt', action: 'hurt', idx: 1 },
  ];

  const page = await browser.newPage({ viewport: { width: 1280, height: 640 }, deviceScaleFactor: 1 });
  await page.setContent(`
    <!doctype html>
    <html>
      <body style="margin:0;background:#121722;color:#f1f5f9;font-family:system-ui,'Noto Sans TC',sans-serif;padding:18px">
        <h2 style="margin:0 0 12px;font-size:18px">鍛哥（鐵匠）新舊美術對比 — 配色 #0（同比例放大）</h2>
        <canvas id="cmp" width="1240" height="560" style="display:block;border-radius:10px;border:1px solid #334155"></canvas>
      </body>
    </html>
  `);

  await page.evaluate(
    async ({ oldDataUrl, newDataUrl, oldMeta, newMeta, poses }) => {
      const loadImg = (src) =>
        new Promise((res, rej) => {
          const i = new Image();
          i.onload = () => res(i);
          i.onerror = rej;
          i.src = src;
        });

      const palette0 = { hair: [43, 45, 66], pri: [230, 57, 70], sec: [69, 123, 157], acc: [244, 162, 97] };
      const lighten = (c) => c.map((v) => Math.min(255, Math.round(v + (255 - v) * 0.36)));
      const darken = (c) => c.map((v) => Math.floor(v * 0.68));
      const swap = (img) => {
        const c = document.createElement('canvas');
        c.width = img.width;
        c.height = img.height;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0);
        const id = ctx.getImageData(0, 0, c.width, c.height);
        const d = id.data;
        const hH = lighten(palette0.hair), hL = palette0.hair, hD = darken(palette0.hair);
        const pH = lighten(palette0.pri), pL = palette0.pri, pD = darken(palette0.pri);
        const sH = lighten(palette0.sec), sL = palette0.sec, sD = darken(palette0.sec);
        const aH = lighten(palette0.acc), aL = palette0.acc, aD = darken(palette0.acc);
        for (let i = 0; i < d.length; i += 4) {
          if (d[i + 3] === 0) continue;
          const r = d[i], g = d[i + 1], b = d[i + 2];
          let rep = null;
          if (r === 255 && g === 140 && b === 255) rep = hH;
          else if (r === 255 && g === 0 && b === 255) rep = hL;
          else if (r === 176 && g === 0 && b === 176) rep = hD;
          else if (r === 255 && g === 140 && b === 140) rep = pH;
          else if (r === 255 && g === 0 && b === 0) rep = pL;
          else if (r === 176 && g === 0 && b === 0) rep = pD;
          else if (r === 140 && g === 255 && b === 140) rep = sH;
          else if (r === 0 && g === 255 && b === 0) rep = sL;
          else if (r === 0 && g === 176 && b === 0) rep = sD;
          else if (r === 140 && g === 140 && b === 255) rep = aH;
          else if (r === 0 && g === 0 && b === 255) rep = aL;
          else if (r === 0 && g === 0 && b === 176) rep = aD;
          if (rep) {
            d[i] = rep[0];
            d[i + 1] = rep[1];
            d[i + 2] = rep[2];
          }
        }
        ctx.putImageData(id, 0, 0);
        return c;
      };

      const oldSheet = swap(await loadImg(oldDataUrl));
      const newSheet = swap(await loadImg(newDataUrl));

      const canvas = document.getElementById('cmp');
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#182032';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      const cols = poses.length;
      const cellW = Math.floor((canvas.width - 90) / cols);
      const rowOldY = 235;
      const rowNewY = 510;

      ctx.fillStyle = '#94a3b8';
      ctx.font = 'bold 14px system-ui, sans-serif';
      ctx.fillText('舊版 96×96', 12, 130);
      ctx.fillStyle = '#fde047';
      ctx.fillText('新版 160×160', 10, 400);

      // Ground baselines
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
      ctx.beginPath();
      ctx.moveTo(85, rowOldY);
      ctx.lineTo(canvas.width - 10, rowOldY);
      ctx.moveTo(85, rowNewY);
      ctx.lineTo(canvas.width - 10, rowNewY);
      ctx.stroke();

      poses.forEach((p, i) => {
        const cx = 90 + i * cellW + cellW / 2;
        ctx.fillStyle = '#e2e8f0';
        ctx.font = 'bold 13px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(p.label, cx, 26);

        // Old (scale 2.0x -> ~136px tall)
        const oldAct = oldMeta.actions[p.action];
        const oldRect = oldAct.frames[Math.min(p.idx, oldAct.frames.length - 1)];
        const oldScale = 2.0;
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(
          oldSheet,
          oldRect.x,
          oldRect.y,
          oldRect.w,
          oldRect.h,
          cx - oldAct.anchor[0] * oldScale,
          rowOldY - oldAct.anchor[1] * oldScale,
          oldRect.w * oldScale,
          oldRect.h * oldScale,
        );

        // New (scale 2.0 * (0.72 / 1.2) = 1.2x -> exact same ~136px tall!)
        const newAct = newMeta.actions[p.action];
        const newRect = newAct.frames[Math.min(p.idx, newAct.frames.length - 1)];
        const newScale = 2.0 * ((newMeta.renderScale ?? 1.2) / 1.2);
        ctx.drawImage(
          newSheet,
          newRect.x,
          newRect.y,
          newRect.w,
          newRect.h,
          cx - newAct.anchor[0] * newScale,
          rowNewY - newAct.anchor[1] * newScale,
          newRect.w * newScale,
          newRect.h * newScale,
        );
      });
    },
    { oldDataUrl, newDataUrl, oldMeta, newMeta, poses },
  );

  await page.locator('#cmp').screenshot({ path: resolve(OUT_DIR, 'forge-compare.png') });
  await page.close();
}

async function generateRosterImage(browser) {
  const chars = [
    { code: 'forge', name: '鍛哥（鐵匠）', palette: { hair: [43, 45, 66], pri: [230, 57, 70], sec: [69, 123, 157], acc: [244, 162, 97] }, spB: 'special4' },
    { code: 'chime', name: '風鈴（快遞員）', palette: { hair: [255, 209, 102], pri: [6, 214, 160], sec: [17, 138, 178], acc: [239, 71, 111] }, spB: 'special2' },
    { code: 'ember', name: '炭叔（烤攤主）', palette: { hair: [61, 44, 46], pri: [214, 40, 40], sec: [0, 48, 73], acc: [252, 191, 73] }, spB: 'special3' },
    { code: 'volt', name: '閃閃（電工）', palette: { hair: [255, 159, 28], pri: [114, 9, 183], sec: [58, 12, 163], acc: [76, 201, 240] }, spB: 'special5' },
    { code: 'moss', name: '青禾（園藝師）', palette: { hair: [27, 67, 50], pri: [82, 183, 136], sec: [45, 106, 79], acc: [216, 243, 220] }, spB: 'special4' },
    { code: 'tide', name: '深藍（潛水員）', palette: { hair: [202, 240, 248], pri: [0, 119, 182], sec: [3, 4, 94], acc: [144, 224, 239] }, spB: 'special4' },
  ];

  const payload = chars.map((ch) => ({
    ...ch,
    dataUrl: `data:image/png;base64,${readFileSync(resolve(ROOT, `public/sprites/${ch.code}.png`)).toString('base64')}`,
    meta: JSON.parse(readFileSync(resolve(ROOT, `public/sprites/${ch.code}.json`), 'utf8')),
  }));

  const page = await browser.newPage({ viewport: { width: 920, height: 1120 }, deviceScaleFactor: 1 });
  await page.setContent(`
    <!doctype html>
    <html>
      <body style="margin:0;background:#121722;color:#f1f5f9;font-family:system-ui,'Noto Sans TC',sans-serif;padding:16px">
        <h2 style="margin:0 0 10px;font-size:18px">全 6 角色 160×160 新畫風一覽（待機 / 出招 / 特技1 / 代表特技）</h2>
        <canvas id="roster" width="880" height="1040" style="display:block;border-radius:10px;border:1px solid #334155"></canvas>
      </body>
    </html>
  `);

  await page.evaluate(async (items) => {
    const loadImg = (src) =>
      new Promise((res, rej) => {
        const i = new Image();
        i.onload = () => res(i);
        i.onerror = rej;
        i.src = src;
      });
    const lighten = (c) => c.map((v) => Math.min(255, Math.round(v + (255 - v) * 0.36)));
    const darken = (c) => c.map((v) => Math.floor(v * 0.68));
    const swap = (img, pal) => {
      const c = document.createElement('canvas');
      c.width = img.width;
      c.height = img.height;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0);
      const id = ctx.getImageData(0, 0, c.width, c.height);
      const d = id.data;
      const hH = lighten(pal.hair), hL = pal.hair, hD = darken(pal.hair);
      const pH = lighten(pal.pri), pL = pal.pri, pD = darken(pal.pri);
      const sH = lighten(pal.sec), sL = pal.sec, sD = darken(pal.sec);
      const aH = lighten(pal.acc), aL = pal.acc, aD = darken(pal.acc);
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] === 0) continue;
        const r = d[i], g = d[i + 1], b = d[i + 2];
        let rep = null;
        if (r === 255 && g === 140 && b === 255) rep = hH;
        else if (r === 255 && g === 0 && b === 255) rep = hL;
        else if (r === 176 && g === 0 && b === 176) rep = hD;
        else if (r === 255 && g === 140 && b === 140) rep = pH;
        else if (r === 255 && g === 0 && b === 0) rep = pL;
        else if (r === 176 && g === 0 && b === 0) rep = pD;
        else if (r === 140 && g === 255 && b === 140) rep = sH;
        else if (r === 0 && g === 255 && b === 0) rep = sL;
        else if (r === 0 && g === 176 && b === 0) rep = sD;
        else if (r === 140 && g === 140 && b === 255) rep = aH;
        else if (r === 0 && g === 0 && b === 255) rep = aL;
        else if (r === 0 && g === 0 && b === 176) rep = aD;
        if (rep) {
          d[i] = rep[0];
          d[i + 1] = rep[1];
          d[i + 2] = rep[2];
        }
      }
      ctx.putImageData(id, 0, 0);
      return c;
    };

    const canvas = document.getElementById('roster');
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#182032';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const rowH = 166;
    const cols = ['待機 idle', '重擊 jab3', '特技0', '代表特技'];
    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 13px system-ui, sans-serif';
    ctx.textAlign = 'center';
    cols.forEach((lbl, ci) => ctx.fillText(lbl, 210 + ci * 185, 22));

    for (let r = 0; r < items.length; r += 1) {
      const ch = items[r];
      const sheet = swap(await loadImg(ch.dataUrl), ch.palette);
      const baseY = 40 + (r + 1) * rowH - 12;

      ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
      ctx.beginPath();
      ctx.moveTo(12, baseY);
      ctx.lineTo(canvas.width - 12, baseY);
      ctx.stroke();

      ctx.fillStyle = '#fde047';
      ctx.font = 'bold 14px system-ui, sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(ch.name, 14, baseY - 62);

      const picks = [
        [ch.meta.actions.idle, 0],
        [ch.meta.actions.punch, 5],
        [ch.meta.actions.special0, 1],
        [ch.meta.actions[ch.spB], 1],
      ];
      picks.forEach(([act, idx], ci) => {
        const rect = act.frames[Math.min(idx, act.frames.length - 1)];
        const cx = 210 + ci * 185;
        const scale = 0.92;
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(
          sheet,
          rect.x,
          rect.y,
          rect.w,
          rect.h,
          cx - act.anchor[0] * scale,
          baseY - act.anchor[1] * scale,
          rect.w * scale,
          rect.h * scale,
        );
      });
    }
  }, payload);

  await page.locator('#roster').screenshot({ path: resolve(OUT_DIR, 'roster.png') });
  await page.close();
}

async function main() {
  if (!existsSync(resolve(DIST_DIR, 'index.html'))) {
    throw new Error('dist/index.html not found. Run `npm run build` first.');
  }
  mkdirSync(OUT_DIR, { recursive: true });

  const server = createServerApp({
    store: new MemoryStore(),
    genSecret: GEN_SECRET,
    staticDir: DIST_DIR,
    silentLog: true,
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const browser = await chromium.launch();
  try {
    // (a) Old vs New Forge comparison sheet + Full 6-character roster sheet
    await generateComparisonImage(browser);
    console.log('Saved .audit/art/forge-compare.png');
    await generateRosterImage(browser);
    console.log('Saved .audit/art/roster.png');

    // Seed a player with Forge fighter via API
    const signupRes = await fetch(`${baseUrl}/api/players`, { method: 'POST' });
    const creds = await signupRes.json();
    const forgeQr = findForgeQrText();
    await fetch(`${baseUrl}/api/scans`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${creds.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ qrHash: forgeQr.hash }),
    });

    // (b) Live mobile landscape battle (844x390) with Forge on Taiwan Night Market stage
    const mobileCtx = await browser.newContext({
      viewport: { width: 844, height: 390 },
      deviceScaleFactor: 1,
      hasTouch: true,
      isMobile: true,
    });
    const page = await mobileCtx.newPage();
    await page.addInitScript((authJson) => {
      localStorage.setItem('qrf:auth', authJson);
    }, JSON.stringify(creds));

    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.locator('#detail-battle-btn').waitFor({ state: 'visible' });
    await page.locator('#detail-battle-btn').click();
    await page.locator('#btn-start-match').click();
    await page.locator('#arena-wrap').waitFor({ state: 'visible' });
    await page.waitForTimeout(500);

    // Measure FPS over ~1.5s while playing on 844x390
    const mobileFps = await page.evaluate(
      () =>
        new Promise((res) => {
          let frames = 0;
          const start = performance.now();
          const tick = () => {
            frames += 1;
            const elapsed = performance.now() - start;
            if (elapsed >= 1500) {
              res(Math.round((frames * 1000) / elapsed));
            } else {
              requestAnimationFrame(tick);
            }
          };
          requestAnimationFrame(tick);
        }),
    );
    await page.screenshot({ path: resolve(OUT_DIR, 'stage-battle-844x390.png') });
    console.log(`Saved .audit/art/stage-battle-844x390.png (mobile ~${mobileFps} fps)`);
    await mobileCtx.close();

    // (b2) Mobile 844x390 zoom-near & zoom-far (PvP so we control exact fighter distance!)
    const zoomCtx = await browser.newContext({
      viewport: { width: 844, height: 390 },
      deviceScaleFactor: 1,
      hasTouch: true,
      isMobile: true,
    });
    const zPage = await zoomCtx.newPage();
    await zPage.addInitScript((authJson) => {
      localStorage.setItem('qrf:auth', authJson);
    }, JSON.stringify(creds));
    await zPage.goto(baseUrl, { waitUntil: 'networkidle' });
    await zPage.locator('#detail-battle-btn').waitFor({ state: 'visible' });
    await zPage.locator('#detail-battle-btn').click();
    await zPage.locator('#mode-select').selectOption('pvp');
    await zPage.locator('#btn-start-match').click();
    await zPage.locator('#arena-wrap').waitFor({ state: 'visible' });
    await zPage.waitForTimeout(350);

    // Move 1P right into close quarters -> camera zooms in (~1.25-1.3x)
    await zPage.keyboard.down('KeyD');
    await zPage.waitForTimeout(1150);
    await zPage.keyboard.up('KeyD');
    await zPage.waitForTimeout(450);
    await zPage.screenshot({ path: resolve(OUT_DIR, 'zoom-near.png') });
    console.log('Saved .audit/art/zoom-near.png');

    // Move 1P far left and 2P far right -> camera pulls back (~1.0x)
    await zPage.keyboard.down('KeyA');
    await zPage.keyboard.down('ArrowRight');
    await zPage.waitForTimeout(1800);
    await zPage.keyboard.up('KeyA');
    await zPage.keyboard.up('ArrowRight');
    await zPage.waitForTimeout(450);
    await zPage.screenshot({ path: resolve(OUT_DIR, 'zoom-far.png') });
    console.log('Saved .audit/art/zoom-far.png');
    await zoomCtx.close();

    // (c) Desktop context (1280x800): deterministic PvP match (Forge vs Forge) to capture exact hit-FX burst!
    const desktopCtx = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 1,
    });
    const dPage = await desktopCtx.newPage();
    await dPage.addInitScript((authJson) => {
      localStorage.setItem('qrf:auth', authJson);
    }, JSON.stringify(creds));

    await dPage.goto(baseUrl, { waitUntil: 'networkidle' });
    await dPage.locator('#detail-battle-btn').waitFor({ state: 'visible' });
    await dPage.locator('#detail-battle-btn').click();
    await dPage.locator('#mode-select').selectOption('pvp');
    await dPage.locator('#btn-start-match').click();
    await dPage.locator('#arena-wrap').waitFor({ state: 'visible' });
    await dPage.waitForTimeout(400);

    // 1P (WASD + F/G/H) walks right into melee range of stationary 2P, then fires heavy 鐵砧拳 (H+D+F)!
    await dPage.keyboard.down('KeyD');
    await dPage.waitForTimeout(1300);
    await dPage.keyboard.down('KeyH');
    await dPage.keyboard.down('KeyF');
    // 鐵砧拳 startup = 12 ticks (~200ms) -> capture ~65ms past impact so blood splatter spray & stains are mid-air & clearly visible!
    await dPage.waitForTimeout(265);
    await dPage.locator('#arena').screenshot({ path: resolve(OUT_DIR, 'hit-fx-moment.png') });
    await dPage.keyboard.up('KeyF');
    await dPage.keyboard.up('KeyH');
    await dPage.keyboard.up('KeyD');

    const desktopFps = await dPage.evaluate(
      () =>
        new Promise((res) => {
          let frames = 0;
          const start = performance.now();
          const tick = () => {
            frames += 1;
            const elapsed = performance.now() - start;
            if (elapsed >= 1200) {
              res(Math.round((frames * 1000) / elapsed));
            } else {
              requestAnimationFrame(tick);
            }
          };
          requestAnimationFrame(tick);
        }),
    );
    console.log(`Saved .audit/art/hit-fx-moment.png (desktop ~${desktopFps} fps)`);

    await desktopCtx.close();
  } finally {
    await browser.close();
    await new Promise((r) => server.close(r));
  }
}

main().catch((err) => {
  console.error('art-preview failed:', err);
  process.exit(1);
});
