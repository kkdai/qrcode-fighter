import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHARACTERS } from '../../src/gen/registry.ts';
import type { CharacterId } from '../../src/gen/types.ts';

const EXPECTED_ACTION_FRAMES: Readonly<Record<string, number>> = {
  idle: 6,
  walk: 8,
  run: 8,
  jump: 2,
  punch: 6,
  runAttack: 3,
  airAttack: 3,
  defend: 2,
  hurt: 2,
  fall: 3,
  getup: 2,
  ko: 2,
  special0: 3,
  special1: 3,
  special2: 3,
  special3: 3,
  special4: 3,
  special5: 3,
};

const MAX_CHAR_TOTAL_BYTES = Math.round(1.2 * 1024 * 1024);

type FrameRect = {
  x: number;
  y: number;
  w: number;
  h: number;
  anchor?: [number, number];
};

type SheetMeta = {
  code: string;
  frameSize: [number, number];
  anchor: [number, number];
  renderScale?: number;
  regionLuma?: { primary: number; secondary: number; hair: number };
  actions: Record<string, { frames: FrameRect[]; duration: number; anchor: [number, number] }>;
};

function readWebpDimensions(buf: Buffer): { width: number; height: number } | null {
  if (buf.length < 30) return null;
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WEBP') {
    return null;
  }
  const chunk = buf.toString('ascii', 12, 16);
  if (chunk === 'VP8X') {
    const width = 1 + (buf[24]! | (buf[25]! << 8) | (buf[26]! << 16));
    const height = 1 + (buf[27]! | (buf[28]! << 8) | (buf[29]! << 16));
    return { width, height };
  }
  if (chunk === 'VP8L') {
    if (buf[20] !== 0x2f) return null;
    const bits = buf.readUInt32LE(21);
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >> 14) & 0x3fff) + 1;
    return { width, height };
  }
  if (chunk === 'VP8 ') {
    if (buf[23] !== 0x9d || buf[24] !== 0x01 || buf[25] !== 0x2a) return null;
    const width = buf.readUInt16LE(26) & 0x3fff;
    const height = buf.readUInt16LE(28) & 0x3fff;
    return { width, height };
  }
  return null;
}

function main(): void {
  const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const spritesDir = resolve(rootDir, 'public/sprites');
  const errors: string[] = [];
  let totalActionSets = 0;
  let totalFrames = 0;

  for (const charId of [0, 1, 2, 3, 4, 5] as CharacterId[]) {
    const code = CHARACTERS[charId].code;
    const webpPath = resolve(spritesDir, `${code}.webp`);
    const maskPath = resolve(spritesDir, `${code}.mask.webp`);
    const jsonPath = resolve(spritesDir, `${code}.json`);

    if (!existsSync(webpPath)) {
      errors.push(`Missing WebP: ${webpPath}`);
      continue;
    }
    if (!existsSync(maskPath)) {
      errors.push(`Missing mask WebP: ${maskPath}`);
      continue;
    }
    if (!existsSync(jsonPath)) {
      errors.push(`Missing JSON: ${jsonPath}`);
      continue;
    }

    const totalBytes =
      statSync(webpPath).size + statSync(maskPath).size + statSync(jsonPath).size;
    if (totalBytes >= MAX_CHAR_TOTAL_BYTES) {
      errors.push(
        `${code}: combined size ${(totalBytes / (1024 * 1024)).toFixed(2)}MB exceeds 1.2MB limit`,
      );
    }

    const imgDim = readWebpDimensions(readFileSync(webpPath));
    const maskDim = readWebpDimensions(readFileSync(maskPath));
    if (!imgDim) {
      errors.push(`${code}.webp: invalid WebP header`);
      continue;
    }
    if (!maskDim) {
      errors.push(`${code}.mask.webp: invalid WebP header`);
      continue;
    }
    if (imgDim.width !== maskDim.width || imgDim.height !== maskDim.height) {
      errors.push(
        `${code}: webp (${imgDim.width}x${imgDim.height}) and mask (${maskDim.width}x${maskDim.height}) dimensions differ`,
      );
    }

    const meta = JSON.parse(readFileSync(jsonPath, 'utf8')) as SheetMeta;
    const [cellW, cellH] = meta.frameSize ?? [0, 0];
    if (cellW <= 0 || cellH <= 0) {
      errors.push(`${code}: invalid frameSize ${JSON.stringify(meta.frameSize)}`);
    }

    if (!meta.regionLuma) {
      errors.push(`${code}: missing regionLuma`);
    } else {
      for (const ch of ['primary', 'secondary', 'hair'] as const) {
        const val = meta.regionLuma[ch];
        if (!Number.isFinite(val) || val < 0 || val > 255) {
          errors.push(`${code}: invalid regionLuma.${ch}=${val}`);
        }
      }
    }

    const actionsToCheck: Array<[string, number]> = Object.entries(EXPECTED_ACTION_FRAMES);
    // Optional 19th action: portrait (1 frame)
    if (meta.actions.portrait) {
      actionsToCheck.push(['portrait', 1]);
    }

    for (const [actionName, expectedCount] of actionsToCheck) {
      const action = meta.actions[actionName];
      if (!action || !Array.isArray(action.frames)) {
        errors.push(`${code}: missing action "${actionName}"`);
        continue;
      }
      totalActionSets += 1;
      if (action.frames.length !== expectedCount) {
        errors.push(
          `${code}.${actionName}: expected ${expectedCount} frames, got ${action.frames.length}`,
        );
      }
      action.frames.forEach((rect, idx) => {
        totalFrames += 1;
        if (
          rect.w <= 0 ||
          rect.h <= 0 ||
          rect.x < 0 ||
          rect.y < 0 ||
          rect.x + rect.w > imgDim.width ||
          rect.y + rect.h > imgDim.height
        ) {
          errors.push(
            `${code}.${actionName}[${idx}] rect (${rect.x},${rect.y},${rect.w}x${rect.h}) out of bounds (${imgDim.width}x${imgDim.height})`,
          );
        }

        const anchor = rect.anchor ?? action.anchor;
        if (
          !Array.isArray(anchor) ||
          anchor.length !== 2 ||
          !Number.isFinite(anchor[0]) ||
          !Number.isFinite(anchor[1])
        ) {
          errors.push(`${code}.${actionName}[${idx}] has invalid anchor`);
        } else {
          const [ax, ay] = anchor;
          if (ax < -cellW || ax > cellW * 2 || ay < -cellH * 0.5 || ay > cellH * 1.5) {
            errors.push(
              `${code}.${actionName}[${idx}] anchor [${ax},${ay}] is outside reasonable range for cell ${cellW}x${cellH}`,
            );
          }
        }
      });
    }
  }

  if (errors.length > 0) {
    process.stderr.write(`Sprite check FAILED (${errors.length} issues):\n${errors.join('\n')}\n`);
    process.exit(1);
  }

  process.stdout.write(
    `Sprite check OK: 6 characters, ${totalActionSets} action sets, ${totalFrames} frames (all < 1.2MB).\n`,
  );
}

main();
