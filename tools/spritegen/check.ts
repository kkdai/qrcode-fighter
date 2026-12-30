import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHARACTERS } from '../../src/gen/registry.ts';
import type { CharacterId } from '../../src/gen/types.ts';
import { decodePng } from './png.ts';

const REQUIRED_ACTIONS = [
  'idle',
  'walk',
  'run',
  'jump',
  'punch',
  'runAttack',
  'airAttack',
  'defend',
  'hurt',
  'fall',
  'getup',
  'ko',
  'special0',
  'special1',
  'special2',
  'special3',
  'special4',
  'special5',
] as const;

type FrameRect = { x: number; y: number; w: number; h: number };
type SheetMeta = {
  code: string;
  frameSize: [number, number];
  anchor: [number, number];
  actions: Record<string, { frames: FrameRect[]; duration: number; anchor: [number, number] }>;
};

function hasOpaquePixel(
  rgba: Uint8Array,
  sheetW: number,
  sheetH: number,
  rect: FrameRect,
): boolean {
  if (rect.x < 0 || rect.y < 0 || rect.x + rect.w > sheetW || rect.y + rect.h > sheetH) {
    return false;
  }
  for (let y = rect.y; y < rect.y + rect.h; y += 1) {
    for (let x = rect.x; x < rect.x + rect.w; x += 1) {
      if (rgba[(y * sheetW + x) * 4 + 3]! > 0) {
        return true;
      }
    }
  }
  return false;
}

function touchesBorder(
  rgba: Uint8Array,
  sheetW: number,
  rect: FrameRect,
): string | null {
  for (let x = 0; x < rect.w; x += 1) {
    if (rgba[(rect.y * sheetW + (rect.x + x)) * 4 + 3]! > 0) return 'top';
    if (rgba[((rect.y + rect.h - 1) * sheetW + (rect.x + x)) * 4 + 3]! > 0) return 'bottom';
  }
  for (let y = 0; y < rect.h; y += 1) {
    if (rgba[((rect.y + y) * sheetW + rect.x) * 4 + 3]! > 0) return 'left';
    if (rgba[((rect.y + y) * sheetW + (rect.x + rect.w - 1)) * 4 + 3]! > 0) return 'right';
  }
  return null;
}

const MIN_SPECIAL_DIFF_PIXELS = 120;

function countDiffPixels(
  rgba: Uint8Array,
  sheetW: number,
  rectA: FrameRect,
  rectB: FrameRect,
): number {
  let diff = 0;
  for (let y = 0; y < rectA.h; y += 1) {
    for (let x = 0; x < rectA.w; x += 1) {
      const iA = ((rectA.y + y) * sheetW + (rectA.x + x)) * 4;
      const iB = ((rectB.y + y) * sheetW + (rectB.x + x)) * 4;
      if (
        rgba[iA] !== rgba[iB] ||
        rgba[iA + 1] !== rgba[iB + 1] ||
        rgba[iA + 2] !== rgba[iB + 2] ||
        rgba[iA + 3] !== rgba[iB + 3]
      ) {
        diff += 1;
      }
    }
  }
  return diff;
}

function main(): void {
  const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const spritesDir = resolve(rootDir, 'public/sprites');
  const errors: string[] = [];
  let totalActionSets = 0;
  let totalFrames = 0;

  for (const charId of [0, 1, 2, 3, 4, 5] as CharacterId[]) {
    const code = CHARACTERS[charId].code;
    const pngPath = resolve(spritesDir, `${code}.png`);
    const jsonPath = resolve(spritesDir, `${code}.json`);

    if (!existsSync(pngPath)) {
      errors.push(`Missing PNG: ${pngPath}`);
      continue;
    }
    if (!existsSync(jsonPath)) {
      errors.push(`Missing JSON: ${jsonPath}`);
      continue;
    }

    const { width, height, rgba } = decodePng(readFileSync(pngPath));
    const meta = JSON.parse(readFileSync(jsonPath, 'utf8')) as SheetMeta;

    for (const actionName of REQUIRED_ACTIONS) {
      const action = meta.actions[actionName];
      if (!action || action.frames.length === 0) {
        errors.push(`${code}: missing or empty action "${actionName}"`);
        continue;
      }
      totalActionSets += 1;
      action.frames.forEach((rect, idx) => {
        totalFrames += 1;
        if (!hasOpaquePixel(rgba, width, height, rect)) {
          errors.push(`${code}.${actionName}[${idx}] is out-of-bounds or fully transparent`);
        } else {
          const edge = touchesBorder(rgba, width, rect);
          if (edge !== null) {
            errors.push(`${code}.${actionName}[${idx}] touches ${edge} border (clipped)`);
          }
        }
      });
    }

    // Verify all 6 special active frames (index 1) for this character are pairwise distinct
    for (let i = 0; i < 6; i += 1) {
      for (let j = i + 1; j < 6; j += 1) {
        const actA = meta.actions[`special${i}`];
        const actB = meta.actions[`special${j}`];
        const frameA = actA?.frames[1];
        const frameB = actB?.frames[1];
        if (!frameA || !frameB) continue;
        const diff = countDiffPixels(rgba, width, frameA, frameB);
        if (diff < MIN_SPECIAL_DIFF_PIXELS) {
          errors.push(
            `${code}: special${i} and special${j} active frames are too similar (${diff} < ${MIN_SPECIAL_DIFF_PIXELS} diff pixels)`,
          );
        }
      }
    }
  }

  // Check effects sheet
  const fxPng = resolve(spritesDir, 'effects.png');
  const fxJson = resolve(spritesDir, 'effects.json');
  if (!existsSync(fxPng) || !existsSync(fxJson)) {
    errors.push('Missing effects.png or effects.json');
  } else {
    const { width, height, rgba } = decodePng(readFileSync(fxPng));
    const fxMeta = JSON.parse(readFileSync(fxJson, 'utf8')) as { items: Record<string, FrameRect> };
    for (const [name, rect] of Object.entries(fxMeta.items)) {
      if (!hasOpaquePixel(rgba, width, height, rect)) {
        errors.push(`effects.${name} is out-of-bounds or fully transparent`);
      } else {
        const edge = touchesBorder(rgba, width, rect);
        if (edge !== null) {
          errors.push(`effects.${name} touches ${edge} border (clipped)`);
        }
      }
    }
  }

  if (errors.length > 0) {
    process.stderr.write(`Sprite check FAILED (${errors.length} issues):\n${errors.join('\n')}\n`);
    process.exit(1);
  }

  process.stdout.write(
    `Sprite check OK: 6 characters, ${totalActionSets} action sets, ${totalFrames} non-empty frames + effects.\n`,
  );
}

main();
