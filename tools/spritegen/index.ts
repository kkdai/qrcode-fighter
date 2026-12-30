import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { SAMPLE_QR_TEXT } from '../../src/gen/generate.ts';
import { generateChimeSheet } from './chime.ts';
import { KEY_COLORS, PixelCanvas } from './draw.ts';
import { generateEmberSheet } from './ember.ts';
import { generateForgeSheet } from './forge.ts';
import { generateMossSheet } from './moss.ts';
import { encodePng } from './png.ts';
import { generateTideSheet } from './tide.ts';
import { generateVoltSheet } from './volt.ts';

type FrameRect = { x: number; y: number; w: number; h: number };

function generateEffectsSheet(outDir: string): void {
  const size = 48;
  const sprites: Array<{ name: string; draw: (c: PixelCanvas) => void }> = [
    {
      // forge 1: 火星濺射 (cluster of glowing furnace sparks)
      name: 'proj_spark',
      draw: (c) => {
        c.fillCircle(14, 18, 5.5, KEY_COLORS.fxGlow);
        c.fillCircle(14, 18, 2.8, KEY_COLORS.forgeFxBright);
        c.fillCircle(30, 24, 7.5, KEY_COLORS.fxGlow);
        c.fillCircle(31, 24, 4.5, KEY_COLORS.forgeFxBright);
        c.fillCircle(32, 23, 2, KEY_COLORS.white);
        c.fillCircle(18, 34, 4.5, KEY_COLORS.fxGlow);
        c.fillCircle(36, 15, 3.8, KEY_COLORS.white);
      },
    },
    {
      // forge 3: 淬火波 (tall gleaming cyan-white steam quench crescent)
      name: 'proj_quench',
      draw: (c) => {
        c.fillEllipse(26, 24, 12, 18, KEY_COLORS.fxCyan);
        c.fillEllipse(29, 24, 7, 13, KEY_COLORS.white);
        c.fillCircle(13, 17, 4, KEY_COLORS.fxCyan);
        c.fillCircle(12, 31, 3.5, KEY_COLORS.white);
      },
    },
    {
      // chime 2: 紙箱飛擲 (3-tone taped cardboard delivery parcel!)
      name: 'proj_box',
      draw: (c) => {
        c.fillShadedRect(9, 10, 30, 28, KEY_COLORS.woodHi, KEY_COLORS.woodMid, KEY_COLORS.woodDark, 3);
        c.fillRect(21, 10, 6, 28, KEY_COLORS.forgeFxBright);
        c.fillRect(11, 22, 26, 3, KEY_COLORS.woodDark);
      },
    },
    {
      // chime 3: 鈴風刃 (razor-sharp twin cyan wind crescent)
      name: 'proj_windblade',
      draw: (c) => {
        c.drawArc(18, 24, 11, 19, -1.15, 1.15, KEY_COLORS.fxCyan);
        c.drawArc(19, 24, 15, 19, -1.0, 1.0, KEY_COLORS.white);
        c.drawArc(11, 24, 7, 12, -0.95, 0.95, KEY_COLORS.fxGreen);
      },
    },
    {
      // ember 0: 炭火彈 (blazing charcoal fireball with trailing embers)
      name: 'proj_charcoal',
      draw: (c) => {
        c.fillEllipse(15, 24, 10, 7, KEY_COLORS.fxGlow);
        c.fillCircle(28, 24, 13, KEY_COLORS.fxGlow);
        c.fillCircle(30, 24, 8, KEY_COLORS.forgeFxBright);
        c.fillCircle(32, 23, 4, KEY_COLORS.white);
      },
    },
    {
      // ember 1: 竹籤連射 (sharp elongated bamboo skewer with grilled tip)
      name: 'proj_skewer',
      draw: (c) => {
        c.fillShadedRect(5, 21, 34, 6, KEY_COLORS.woodHi, KEY_COLORS.woodMid, KEY_COLORS.woodDark, 1);
        c.fillRect(36, 21, 6, 6, KEY_COLORS.forgeFxBright);
        c.fillShadedRect(9, 19, 9, 10, KEY_COLORS.fxGlow, KEY_COLORS.leatherMid, KEY_COLORS.leatherDark, 1);
      },
    },
    {
      // volt 3: 高壓波 (jagged electric high-voltage bolt)
      name: 'proj_hvbolt',
      draw: (c) => {
        c.drawCapsule(7, 29, 20, 16, 4.2, KEY_COLORS.fxCyan);
        c.drawCapsule(20, 16, 26, 32, 4.2, KEY_COLORS.forgeFxBright);
        c.drawCapsule(26, 32, 40, 18, 4.2, KEY_COLORS.white);
      },
    },
    {
      // moss 1: 種子彈 (3-tone aerodynamic glowing seed)
      name: 'proj_seed',
      draw: (c) => {
        c.fillShadedEllipse(24, 24, 13, 8, KEY_COLORS.fxGreen, KEY_COLORS.secondaryLight, KEY_COLORS.secondaryDark);
        c.fillCircle(30, 22, 3.5, KEY_COLORS.white);
        c.fillEllipse(13, 24, 5, 3, KEY_COLORS.forgeFxBright);
      },
    },
    {
      // tide 1: 氣泡牢 (iridescent trapping water bubble)
      name: 'proj_bubble',
      draw: (c) => {
        c.fillCircle(24, 24, 16, KEY_COLORS.fxCyan);
        c.fillCircle(24, 24, 11, KEY_COLORS.secondaryHi);
        c.fillCircle(19, 18, 5, KEY_COLORS.white);
        c.fillCircle(29, 30, 2.5, KEY_COLORS.white);
      },
    },
    {
      // tide 4: 水壓炮 (thick pressurized horizontal water cannon jet!)
      name: 'proj_waterjet',
      draw: (c) => {
        c.fillRect(6, 14, 32, 20, KEY_COLORS.fxCyan);
        c.fillRect(6, 19, 32, 10, KEY_COLORS.white);
        c.fillCircle(37, 24, 5, KEY_COLORS.white);
      },
    },
    {
      // ember 2: 油鍋潑灑 (sizzling golden oil puddle trap)
      name: 'trap_oil',
      draw: (c) => {
        c.fillEllipse(24, 32, 19, 9, KEY_COLORS.fxGlow);
        c.fillEllipse(24, 30, 13, 6, KEY_COLORS.forgeFxBright);
        c.fillCircle(17, 23, 3, KEY_COLORS.forgeFxBright);
        c.fillCircle(31, 21, 3, KEY_COLORS.fxGlow);
        c.fillCircle(24, 18, 2.5, KEY_COLORS.white);
      },
    },
    {
      // volt 1: 線圈陷阱 (sparking ground Tesla coil trap)
      name: 'trap_coil',
      draw: (c) => {
        c.fillShadedRect(11, 22, 26, 18, KEY_COLORS.forgeMetalHi, KEY_COLORS.forgeMetalMid, KEY_COLORS.forgeMetalDark, 2);
        c.fillRect(15, 15, 18, 8, KEY_COLORS.woodMid);
        c.fillCircle(24, 12, 6, KEY_COLORS.fxCyan);
        c.fillCircle(24, 12, 3, KEY_COLORS.white);
      },
    },
  ];

  const sheetW = sprites.length * size;
  const sheetH = size;
  const sheet = new PixelCanvas(sheetW, sheetH);
  const items: Record<string, FrameRect> = {};

  sprites.forEach((sp, i) => {
    const cell = new PixelCanvas(size, size);
    sp.draw(cell);
    cell.addOutline(KEY_COLORS.forgeOutline);
    cell.addOutline(KEY_COLORS.forgeOutline);
    sheet.blit(cell, i * size, 0);
    items[sp.name] = { x: i * size, y: 0, w: size, h: size };
  });

  writeFileSync(resolve(outDir, 'effects.png'), encodePng(sheetW, sheetH, sheet.data));
  writeFileSync(
    resolve(outDir, 'effects.json'),
    `${JSON.stringify({ frameSize: [size, size], items }, null, 2)}\n`,
  );
}

function generateSampleQrPng(publicDir: string): void {
  const qr = QRCode.create(SAMPLE_QR_TEXT, { errorCorrectionLevel: 'M' });
  const modules = qr.modules.size;
  const scale = 6;
  const margin = 4;
  const dim = (modules + margin * 2) * scale;
  const rgba = new Uint8Array(dim * dim * 4);

  for (let y = 0; y < dim; y += 1) {
    for (let x = 0; x < dim; x += 1) {
      const mx = Math.floor(x / scale) - margin;
      const my = Math.floor(y / scale) - margin;
      const dark =
        mx >= 0 && mx < modules && my >= 0 && my < modules && qr.modules.get(my, mx) === 1;
      const c = dark ? 18 : 255;
      const idx = (y * dim + x) * 4;
      rgba[idx] = c;
      rgba[idx + 1] = c;
      rgba[idx + 2] = c;
      rgba[idx + 3] = 255;
    }
  }

  writeFileSync(resolve(publicDir, 'sample-qr.png'), encodePng(dim, dim, rgba));
}

function main(): void {
  const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const publicDir = resolve(rootDir, 'public');
  const outDir = resolve(publicDir, 'sprites');
  mkdirSync(outDir, { recursive: true });

  generateForgeSheet(outDir);
  generateChimeSheet(outDir);
  generateEmberSheet(outDir);
  generateVoltSheet(outDir);
  generateMossSheet(outDir);
  generateTideSheet(outDir);
  generateEffectsSheet(outDir);
  generateSampleQrPng(publicDir);

  process.stdout.write(`Generated 6 high-res 160x160 character sprite sheets (108 action sets) + 12 effects + sample-qr.png\n`);
}

main();
