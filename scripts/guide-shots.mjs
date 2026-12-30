#!/usr/bin/env node
/**
 * Generates screenshots for /guide.html into public/guide/*.png using an
 * in-process MemoryStore server + Playwright Chromium.
 *
 * Usage: npm run build && node scripts/guide-shots.mjs
 */
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { createServerApp } from '../src/server/app.ts';
import { MemoryStore } from '../src/server/memoryStore.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DIST_DIR = resolve(ROOT, 'dist');
const OUT_DIR = resolve(ROOT, 'public/guide');

async function main() {
  if (!existsSync(resolve(DIST_DIR, 'index.html'))) {
    throw new Error('dist/index.html not found. Run `npm run build` first.');
  }
  mkdirSync(OUT_DIR, { recursive: true });

  const server = createServerApp({
    store: new MemoryStore(),
    genSecret: 'guide-screenshot-local-secret',
    staticDir: DIST_DIR,
    silentLog: true,
  });

  await new Promise((resolveListen) => server.listen(0, '127.0.0.1', resolveListen));
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  const browser = await chromium.launch();
  try {
    // 1. Home collection + full sample fighter detail (name, 3 moves, battle button)
    const portraitCtx = await browser.newContext({
      viewport: { width: 390, height: 760 },
      deviceScaleFactor: 1,
      hasTouch: true,
      isMobile: true,
    });
    const page = await portraitCtx.newPage();
    await page.goto(baseUrl, { waitUntil: 'networkidle' });
    await page.locator('#btn-sample-start').waitFor({ state: 'visible' });
    await page.locator('#btn-sample-start').click();
    await page.locator('#detail-card').waitFor({ state: 'visible' });
    await page.waitForTimeout(500); // allow sprite sheet to draw on canvas
    await page.locator('#detail-card').scrollIntoViewIfNeeded();
    await page.waitForTimeout(100);
    await page.locator('#detail-card').screenshot({ path: resolve(OUT_DIR, 'home-sample.png') });

    // 2. Scan page (mobile portrait 390x600)
    await page.setViewportSize({ width: 390, height: 600 });
    await page.locator('#nav-scan').click();
    await page.locator('#view-scan.active').waitFor({ state: 'visible' });
    await page.waitForTimeout(200);
    await page.screenshot({ path: resolve(OUT_DIR, 'scan-page.png') });

    // 3. Mobile landscape battle screen (844x390)
    await page.setViewportSize({ width: 844, height: 390 });
    await page.locator('#nav-home').click();
    await page.locator('#detail-battle-btn').click();
    await page.locator('#btn-start-match').click();
    await page.locator('#arena-wrap').waitFor({ state: 'visible' });
    await page.waitForTimeout(600); // allow sprites & special button labels to render
    await page.screenshot({ path: resolve(OUT_DIR, 'battle-mobile.png') });

    await portraitCtx.close();
  } finally {
    await browser.close();
    await new Promise((resolveClose) => server.close(resolveClose));
  }

  const files = ['home-sample.png', 'scan-page.png', 'battle-mobile.png'];
  let totalBytes = 0;
  for (const name of files) {
    const size = statSync(resolve(OUT_DIR, name)).size;
    totalBytes += size;
    console.log(`Generated public/guide/${name}: ${(size / 1024).toFixed(1)} KB`);
  }
  console.log(`Total size: ${(totalBytes / 1024).toFixed(1)} KB`);
  if (totalBytes >= 800 * 1024) {
    throw new Error(`Guide screenshots exceed 800KB limit (${totalBytes} bytes)`);
  }
}

main().catch((err) => {
  console.error('guide-shots failed:', err);
  process.exit(1);
});
