import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import { SAMPLE_QR_TEXT } from '../../src/gen/generate.ts';
import { CHARACTERS } from '../../src/gen/registry.ts';
import type { CharacterId, MoveSlot } from '../../src/gen/types.ts';
import { KEY_COLORS, PixelCanvas } from './draw.ts';
import { generateForgeSheet } from './forge.ts';
import { encodePng } from './png.ts';

const FRAME_SIZE = 96;
const ANCHOR_X = 48;
const ANCHOR_Y = 88;

type Vec2 = readonly [number, number];

type Pose = {
  hip: Vec2;
  shoulder: Vec2;
  head: Vec2;
  frontFoot: Vec2;
  backFoot: Vec2;
  frontHand: Vec2;
  backHand: Vec2;
  lying?: boolean;
  koEyes?: boolean;
  dizzyStars?: boolean;
  hideDefaultProp?: boolean;
  propMode?: 'idle' | 'windup' | 'strike' | 'guard' | 'cast' | 'recover';
  customDraw?: (c: PixelCanvas, pose: Pose) => void;
};

type BodyProfile = {
  torsoRx: number;
  torsoRy: number;
  headR: number;
  limbR: number;
};

const BODY_PROFILES: Record<CharacterId, BodyProfile> = {
  0: { torsoRx: 14, torsoRy: 15, headR: 10, limbR: 4.6 }, // forge: stocky
  1: { torsoRx: 9, torsoRy: 15, headR: 9, limbR: 3.3 }, // chime: tall & slim
  2: { torsoRx: 16, torsoRy: 14, headR: 10, limbR: 4.0 }, // ember: round
  3: { torsoRx: 11, torsoRy: 14, headR: 9.5, limbR: 3.7 }, // volt: medium
  4: { torsoRx: 10, torsoRy: 14, headR: 9.5, limbR: 3.5 }, // moss: slender
  5: { torsoRx: 13, torsoRy: 15, headR: 10, limbR: 4.3 }, // tide: broad
};

function makePose(p: Partial<Pose>): Pose {
  return {
    hip: p.hip ?? [0, -24],
    shoulder: p.shoulder ?? [1, -46],
    head: p.head ?? [2, -59],
    frontFoot: p.frontFoot ?? [8, 0],
    backFoot: p.backFoot ?? [-8, 0],
    frontHand: p.frontHand ?? [14, -36],
    backHand: p.backHand ?? [-10, -34],
    lying: p.lying,
    koEyes: p.koEyes,
    dizzyStars: p.dizzyStars,
    hideDefaultProp: p.hideDefaultProp,
    propMode: p.propMode ?? 'idle',
    customDraw: p.customDraw,
  };
}

const COMMON_ANIMATIONS: Record<string, { duration: number; poses: Pose[] }> = {
  idle: {
    duration: 18,
    poses: [
      makePose({}),
      makePose({ hip: [0, -22], shoulder: [1, -44], head: [2, -57], frontHand: [14, -34] }),
    ],
  },
  walk: {
    duration: 8,
    poses: [
      makePose({ frontFoot: [12, 0], backFoot: [-11, -2], frontHand: [15, -36], backHand: [-12, -33] }),
      makePose({ frontFoot: [3, 0], backFoot: [-3, 0], hip: [0, -25], shoulder: [1, -47], head: [2, -60] }),
      makePose({ frontFoot: [-10, -2], backFoot: [12, 0], frontHand: [-8, -34], backHand: [14, -36] }),
      makePose({ frontFoot: [2, 0], backFoot: [-2, 0], hip: [0, -25], shoulder: [1, -47], head: [2, -60] }),
    ],
  },
  run: {
    duration: 6,
    poses: [
      makePose({ hip: [2, -23], shoulder: [9, -43], head: [13, -55], frontFoot: [17, -3], backFoot: [-16, -6], frontHand: [20, -38], backHand: [-14, -30] }),
      makePose({ hip: [2, -25], shoulder: [9, -45], head: [13, -57], frontFoot: [4, -4], backFoot: [-5, 0], frontHand: [14, -34], backHand: [-6, -34] }),
      makePose({ hip: [2, -23], shoulder: [9, -43], head: [13, -55], frontFoot: [-15, -6], backFoot: [17, -3], frontHand: [-12, -32], backHand: [20, -37] }),
      makePose({ hip: [2, -25], shoulder: [9, -45], head: [13, -57], frontFoot: [-3, 0], backFoot: [5, -4], frontHand: [8, -36], backHand: [4, -34] }),
    ],
  },
  jump: {
    duration: 10,
    poses: [
      makePose({ hip: [0, -32], shoulder: [2, -54], head: [3, -67], frontFoot: [10, -14], backFoot: [-8, -10], frontHand: [14, -56], backHand: [-12, -48] }),
      makePose({ hip: [0, -30], shoulder: [0, -52], head: [1, -65], frontFoot: [11, -6], backFoot: [-11, -6], frontHand: [16, -42], backHand: [-16, -42] }),
    ],
  },
  punch: {
    duration: 5,
    poses: [
      makePose({ shoulder: [-2, -45], frontHand: [4, -40], backHand: [-12, -38], propMode: 'windup' }),
      makePose({
        shoulder: [5, -46], frontHand: [22, -44], backHand: [-10, -38], frontFoot: [12, 0], propMode: 'strike',
        customDraw: (c, p) => {
          c.fillEllipse(ANCHOR_X + p.frontHand[0] + 6, ANCHOR_Y + p.frontHand[1], 7, 4, KEY_COLORS.fxBright);
        },
      }),
      makePose({ shoulder: [-3, -45], frontHand: [-6, -40], backHand: [6, -38], propMode: 'windup' }),
      makePose({
        shoulder: [6, -45], frontHand: [-10, -38], backHand: [24, -42], frontFoot: [14, 0], propMode: 'strike',
        customDraw: (c, p) => {
          c.fillEllipse(ANCHOR_X + p.backHand[0] + 6, ANCHOR_Y + p.backHand[1], 8, 4, KEY_COLORS.fxBright);
        },
      }),
      makePose({ hip: [-2, -21], shoulder: [-6, -42], head: [-5, -55], frontHand: [-14, -52], backHand: [-10, -34], propMode: 'windup' }),
      makePose({
        hip: [4, -26], shoulder: [8, -49], head: [8, -62], frontHand: [24, -54], backHand: [-8, -36], frontFoot: [14, 0], propMode: 'strike',
        customDraw: (c, p) => {
          c.fillEllipse(ANCHOR_X + p.frontHand[0] + 7, ANCHOR_Y + p.frontHand[1], 9, 6, KEY_COLORS.fxGlow);
          c.fillEllipse(ANCHOR_X + p.frontHand[0] + 8, ANCHOR_Y + p.frontHand[1], 5, 3, KEY_COLORS.fxBright);
        },
      }),
    ],
  },
  runAttack: {
    duration: 6,
    poses: [
      makePose({ hip: [0, -20], shoulder: [8, -39], head: [12, -50], frontHand: [-8, -34], backHand: [-14, -32], propMode: 'windup' }),
      makePose({
        hip: [4, -24], shoulder: [12, -43], head: [16, -54], frontFoot: [14, -4], backFoot: [-16, -6], frontHand: [24, -40], backHand: [-10, -34], propMode: 'strike',
        customDraw: (c) => {
          c.fillRect(ANCHOR_X - 24, ANCHOR_Y - 50, 14, 3, KEY_COLORS.white);
          c.fillRect(ANCHOR_X - 28, ANCHOR_Y - 36, 16, 3, KEY_COLORS.white);
          c.fillEllipse(ANCHOR_X + 30, ANCHOR_Y - 40, 7, 5, KEY_COLORS.fxBright);
        },
      }),
      makePose({ hip: [3, -22], shoulder: [6, -43], head: [7, -56], frontFoot: [14, 0], backFoot: [-10, 0], frontHand: [18, -34], propMode: 'recover' }),
    ],
  },
  airAttack: {
    duration: 6,
    poses: [
      makePose({ hip: [0, -34], shoulder: [-4, -54], head: [-2, -66], frontFoot: [-6, -18], backFoot: [-12, -16], frontHand: [-8, -46], propMode: 'windup' }),
      makePose({
        hip: [2, -32], shoulder: [-4, -52], head: [-2, -64], frontFoot: [24, -22], backFoot: [-12, -18], frontHand: [12, -48], propMode: 'strike',
        customDraw: (c, p) => {
          c.fillEllipse(ANCHOR_X + p.frontFoot[0] + 6, ANCHOR_Y + p.frontFoot[1], 8, 4, KEY_COLORS.fxBright);
        },
      }),
      makePose({ hip: [0, -18], shoulder: [4, -38], head: [6, -50], frontFoot: [10, 0], backFoot: [-10, 0], frontHand: [12, -26], propMode: 'recover' }),
    ],
  },
  defend: {
    duration: 8,
    poses: [
      // Crouched brace raising both forearms in front of face
      makePose({
        hip: [-4, -18], shoulder: [-3, -38], head: [-2, -50],
        frontFoot: [10, 0], backFoot: [-12, 0],
        frontHand: [11, -50], backHand: [7, -44], propMode: 'guard',
      }),
      // Full tight cross-arm guard stance + subtle guard glint
      makePose({
        hip: [-5, -17], shoulder: [-4, -36], head: [-3, -48],
        frontFoot: [12, 0], backFoot: [-13, 0],
        frontHand: [13, -52], backHand: [10, -42], propMode: 'guard',
        customDraw: (c) => {
          c.fillRect(ANCHOR_X + 17, ANCHOR_Y - 58, 4, 42, KEY_COLORS.fxCyan);
          c.fillRect(ANCHOR_X + 18, ANCHOR_Y - 54, 2, 34, KEY_COLORS.white);
        },
      }),
    ],
  },
  hurt: {
    duration: 8,
    poses: [
      makePose({ hip: [-4, -24], shoulder: [-10, -45], head: [-14, -57], frontHand: [6, -44], backHand: [-18, -48], frontFoot: [6, 0], backFoot: [-12, 0] }),
      makePose({ hip: [-6, -23], shoulder: [-13, -44], head: [-17, -56], frontHand: [4, -40], backHand: [-20, -44], frontFoot: [4, 0], backFoot: [-14, 0] }),
    ],
  },
  fall: {
    duration: 10,
    poses: [
      // Tumble airborne
      makePose({ hip: [-4, -30], shoulder: [-16, -42], head: [-24, -48], frontFoot: [14, -18], backFoot: [6, -12], frontHand: [-8, -54], backHand: [-20, -34] }),
      // Impact on ground
      makePose({ hip: [0, -10], shoulder: [-16, -14], head: [-24, -18], frontFoot: [22, -6], backFoot: [14, -12], frontHand: [-6, -18], backHand: [-18, -8], lying: true }),
      // Down: resting on back, head propped slightly, knees bent (conscious)
      makePose({ hip: [0, -8], shoulder: [-15, -13], head: [-22, -20], frontFoot: [18, 0], backFoot: [10, -10], frontHand: [-4, -10], backHand: [-16, -4], lying: true }),
    ],
  },
  getup: {
    duration: 10,
    poses: [
      makePose({ hip: [-2, -14], shoulder: [4, -30], head: [8, -41], frontFoot: [12, 0], backFoot: [-12, 0], frontHand: [14, -10], backHand: [-4, -12] }),
      makePose({ hip: [0, -20], shoulder: [2, -41], head: [3, -54], frontFoot: [10, 0], backFoot: [-10, 0], frontHand: [14, -32], backHand: [-8, -32] }),
    ],
  },
  ko: {
    duration: 16,
    poses: [
      // Completely flat & limp, X-eyes, dizzy stars above head
      makePose({
        hip: [6, -12], shoulder: [-10, -13], head: [-20, -15],
        frontFoot: [28, -8], backFoot: [22, -11],
        frontHand: [-2, -8], backHand: [-14, -20],
        lying: true, koEyes: true, dizzyStars: true, hideDefaultProp: true,
      }),
      makePose({
        hip: [6, -12], shoulder: [-10, -13], head: [-20, -15],
        frontFoot: [28, -8], backFoot: [22, -11],
        frontHand: [-2, -8], backHand: [-14, -20],
        lying: true, koEyes: true, dizzyStars: true, hideDefaultProp: true,
        customDraw: (c) => {
          c.fillCircle(ANCHOR_X - 16, ANCHOR_Y - 32, 2.5, KEY_COLORS.fxBright);
          c.fillCircle(ANCHOR_X - 26, ANCHOR_Y - 29, 2, KEY_COLORS.fxBright);
        },
      }),
    ],
  },
};

// 36 bespoke special animation sets (startup, active, recovery)
const SPECIAL_POSES: Record<CharacterId, Record<MoveSlot, Pose[]>> = {
  // ===== 0: forge 鍛哥 =====
  0: {
    // 0 鐵砧拳: giant metal anvil-fist punch
    0: [
      makePose({ hip: [-4, -22], shoulder: [-10, -43], head: [-8, -56], frontHand: [-16, -42], backHand: [-10, -34], hideDefaultProp: true }),
      makePose({
        hip: [6, -23], shoulder: [14, -45], head: [14, -58], frontFoot: [18, 0], frontHand: [26, -44], backHand: [-10, -34], hideDefaultProp: true,
        customDraw: (c) => {
          // Huge iron anvil fist!
          c.fillRect(ANCHOR_X + 20, ANCHOR_Y - 56, 22, 18, KEY_COLORS.metalLight);
          c.fillRect(ANCHOR_X + 24, ANCHOR_Y - 43, 18, 5, KEY_COLORS.metalDark);
          c.fillRect(ANCHOR_X + 41, ANCHOR_Y - 54, 5, 14, KEY_COLORS.fxBright);
        },
      }),
      makePose({ hip: [2, -23], shoulder: [5, -45], frontHand: [18, -36] }),
    ],
    // 1 火星濺射: hammer strikes spark spray
    1: [
      makePose({ shoulder: [-4, -45], frontHand: [6, -58], backHand: [10, -34], propMode: 'windup' }),
      makePose({
        shoulder: [6, -44], frontHand: [20, -38], backHand: [12, -36], propMode: 'strike',
        customDraw: (c) => {
          c.fillCircle(ANCHOR_X + 26, ANCHOR_Y - 48, 3.5, KEY_COLORS.fxGlow);
          c.fillCircle(ANCHOR_X + 34, ANCHOR_Y - 40, 3.5, KEY_COLORS.fxBright);
          c.fillCircle(ANCHOR_X + 28, ANCHOR_Y - 30, 3.5, KEY_COLORS.fxGlow);
          c.fillCircle(ANCHOR_X + 39, ANCHOR_Y - 50, 3, KEY_COLORS.fxBright);
          c.fillCircle(ANCHOR_X + 40, ANCHOR_Y - 32, 3, KEY_COLORS.fxBright);
        },
      }),
      makePose({ shoulder: [2, -45], frontHand: [14, -36] }),
    ],
    // 2 風箱衝撞: low shoulder-charge with wind blasts
    2: [
      makePose({ hip: [-5, -18], shoulder: [4, -36], head: [8, -47], frontFoot: [8, 0], backFoot: [-16, 0], frontHand: [-6, -28] }),
      makePose({
        hip: [8, -22], shoulder: [20, -40], head: [22, -50], frontFoot: [22, -4], backFoot: [-20, -6], frontHand: [12, -36], backHand: [-16, -34],
        customDraw: (c) => {
          c.fillEllipse(ANCHOR_X + 28, ANCHOR_Y - 38, 12, 16, KEY_COLORS.fxGlow);
          c.fillRect(ANCHOR_X - 30, ANCHOR_Y - 46, 20, 4, KEY_COLORS.white);
          c.fillRect(ANCHOR_X - 26, ANCHOR_Y - 32, 18, 4, KEY_COLORS.fxBright);
        },
      }),
      makePose({ hip: [2, -22], shoulder: [5, -43], frontFoot: [14, 0] }),
    ],
    // 3 淬火波: plunge hammer & release steam-cyan quenching wave
    3: [
      makePose({ hip: [-2, -20], shoulder: [-2, -42], frontHand: [10, -56], propMode: 'windup' }),
      makePose({
        hip: [4, -20], shoulder: [10, -40], frontFoot: [16, 0], frontHand: [20, -24], propMode: 'strike',
        customDraw: (c) => {
          c.fillEllipse(ANCHOR_X + 34, ANCHOR_Y - 30, 10, 22, KEY_COLORS.fxCyan);
          c.fillEllipse(ANCHOR_X + 36, ANCHOR_Y - 30, 5, 16, KEY_COLORS.white);
        },
      }),
      makePose({ hip: [2, -23], shoulder: [4, -44], frontHand: [16, -32] }),
    ],
    // 4 大槌落: raise giant hammer high overhead -> smash straight down
    4: [
      makePose({
        hip: [-2, -26], shoulder: [-2, -50], head: [-1, -63], frontHand: [2, -70], backHand: [-6, -68], hideDefaultProp: true,
        customDraw: (c) => {
          c.drawCapsule(ANCHOR_X, ANCHOR_Y - 68, ANCHOR_X, ANCHOR_Y - 82, 2.5, KEY_COLORS.hairDark);
          c.fillRect(ANCHOR_X - 16, ANCHOR_Y - 86, 32, 14, KEY_COLORS.metalLight);
          c.fillRect(ANCHOR_X - 16, ANCHOR_Y - 76, 32, 4, KEY_COLORS.metalDark);
        },
      }),
      makePose({
        hip: [4, -17], shoulder: [12, -35], head: [14, -46], frontFoot: [16, 0], backFoot: [-14, 0], frontHand: [22, -16], backHand: [14, -18], hideDefaultProp: true,
        customDraw: (c) => {
          c.drawCapsule(ANCHOR_X + 16, ANCHOR_Y - 18, ANCHOR_X + 30, ANCHOR_Y - 10, 2.5, KEY_COLORS.hairDark);
          c.fillRect(ANCHOR_X + 20, ANCHOR_Y - 22, 20, 16, KEY_COLORS.metalLight);
          c.fillEllipse(ANCHOR_X + 22, ANCHOR_Y - 4, 20, 5, KEY_COLORS.fxGlow);
          c.fillEllipse(ANCHOR_X + 22, ANCHOR_Y - 5, 13, 3, KEY_COLORS.fxBright);
        },
      }),
      makePose({ hip: [2, -20], shoulder: [6, -40], frontHand: [18, -24] }),
    ],
    // 5 百鍊連打: rapid multi-fist flurry
    5: [
      makePose({ hip: [-2, -22], shoulder: [-4, -44], frontHand: [4, -44], backHand: [-8, -36], hideDefaultProp: true }),
      makePose({
        hip: [4, -24], shoulder: [10, -46], frontFoot: [15, 0], frontHand: [28, -48], backHand: [22, -36], hideDefaultProp: true,
        customDraw: (c) => {
          c.fillEllipse(ANCHOR_X + 30, ANCHOR_Y - 56, 7, 4, KEY_COLORS.fxBright);
          c.fillEllipse(ANCHOR_X + 34, ANCHOR_Y - 44, 8, 4, KEY_COLORS.fxGlow);
          c.fillEllipse(ANCHOR_X + 30, ANCHOR_Y - 32, 7, 4, KEY_COLORS.fxBright);
          c.fillCircle(ANCHOR_X + 24, ANCHOR_Y - 56, 4, KEY_COLORS.skinLight);
          c.fillCircle(ANCHOR_X + 26, ANCHOR_Y - 32, 4, KEY_COLORS.skinLight);
        },
      }),
      makePose({ hip: [1, -23], shoulder: [3, -45], frontHand: [16, -38] }),
    ],
  },

  // ===== 1: chime 風鈴 =====
  1: {
    // 0 迴旋踢: spinning high horizontal kick with 360 wind arc
    0: [
      makePose({ hip: [0, -25], shoulder: [-6, -47], head: [-4, -60], frontFoot: [-6, -12], backFoot: [0, 0] }),
      makePose({
        hip: [0, -28], shoulder: [-8, -48], head: [-6, -61], frontFoot: [32, -34], backFoot: [0, 0], frontHand: [-14, -44], backHand: [12, -46],
        customDraw: (c) => {
          c.fillEllipse(ANCHOR_X + 4, ANCHOR_Y - 34, 36, 6, KEY_COLORS.fxCyan);
          c.fillEllipse(ANCHOR_X + 24, ANCHOR_Y - 34, 14, 4, KEY_COLORS.white);
        },
      }),
      makePose({ hip: [0, -24], shoulder: [2, -46], frontFoot: [12, 0] }),
    ],
    // 1 急件衝刺: low aerodynamic speed dash
    1: [
      makePose({ hip: [-4, -16], shoulder: [8, -32], head: [14, -42], frontFoot: [8, 0], backFoot: [-16, 0], frontHand: [-14, -26] }),
      makePose({
        hip: [8, -22], shoulder: [22, -36], head: [28, -45], frontFoot: [18, -6], backFoot: [-22, -10], frontHand: [-18, -32], backHand: [-22, -26],
        customDraw: (c) => {
          c.fillRect(ANCHOR_X - 38, ANCHOR_Y - 46, 28, 3, KEY_COLORS.fxCyan);
          c.fillRect(ANCHOR_X - 42, ANCHOR_Y - 34, 32, 3, KEY_COLORS.white);
          c.fillRect(ANCHOR_X - 34, ANCHOR_Y - 22, 24, 3, KEY_COLORS.fxBright);
        },
      }),
      makePose({ hip: [2, -22], shoulder: [6, -44], frontFoot: [14, 0] }),
    ],
    // 2 紙箱飛擲: holding and throwing a cardboard box!
    2: [
      makePose({
        hip: [-2, -24], shoulder: [-4, -46], frontHand: [4, -58], backHand: [-6, -56],
        customDraw: (c) => {
          c.fillRect(ANCHOR_X - 10, ANCHOR_Y - 76, 18, 16, KEY_COLORS.skinDark);
          c.fillRect(ANCHOR_X - 8, ANCHOR_Y - 74, 14, 12, KEY_COLORS.skinLight);
          c.fillRect(ANCHOR_X - 2, ANCHOR_Y - 76, 3, 16, KEY_COLORS.fxBright);
        },
      }),
      makePose({
        hip: [4, -24], shoulder: [10, -46], frontFoot: [14, 0], frontHand: [26, -48], backHand: [12, -44],
        customDraw: (c) => {
          c.fillRect(ANCHOR_X + 26, ANCHOR_Y - 60, 18, 16, KEY_COLORS.skinDark);
          c.fillRect(ANCHOR_X + 28, ANCHOR_Y - 58, 14, 12, KEY_COLORS.skinLight);
          c.fillRect(ANCHOR_X + 34, ANCHOR_Y - 60, 3, 16, KEY_COLORS.fxBright);
        },
      }),
      makePose({ hip: [1, -24], shoulder: [4, -46], frontHand: [16, -38] }),
    ],
    // 3 鈴風刃: swinging crescent wind blade
    3: [
      makePose({ hip: [-2, -24], shoulder: [-4, -46], frontHand: [-6, -50], backHand: [10, -38] }),
      makePose({
        hip: [3, -24], shoulder: [8, -46], frontFoot: [14, 0], frontHand: [26, -44],
        customDraw: (c) => {
          c.fillEllipse(ANCHOR_X + 34, ANCHOR_Y - 44, 7, 18, KEY_COLORS.fxCyan);
          c.fillEllipse(ANCHOR_X + 37, ANCHOR_Y - 44, 4, 14, KEY_COLORS.white);
          c.fillCircle(ANCHOR_X + 22, ANCHOR_Y - 44, 4, KEY_COLORS.fxBright);
        },
      }),
      makePose({ hip: [1, -24], shoulder: [4, -46], frontHand: [18, -36] }),
    ],
    // 4 二段跳踢: airborne double-jump flying kick!
    4: [
      makePose({ hip: [0, -34], shoulder: [2, -56], head: [3, -69], frontFoot: [12, -18], backFoot: [-8, -14], frontHand: [10, -56] }),
      makePose({
        hip: [2, -40], shoulder: [-6, -60], head: [-4, -72], frontFoot: [32, -36], backFoot: [14, -22], frontHand: [-12, -52], backHand: [10, -54],
        customDraw: (c) => {
          c.fillEllipse(ANCHOR_X + 34, ANCHOR_Y - 36, 10, 5, KEY_COLORS.fxBright);
          c.fillEllipse(ANCHOR_X + 18, ANCHOR_Y - 22, 8, 4, KEY_COLORS.fxCyan);
        },
      }),
      makePose({ hip: [0, -20], shoulder: [4, -40], frontFoot: [10, 0], backFoot: [-10, 0] }),
    ],
    // 5 限時連踢: rapid high/mid/low multi-kick flurry!
    5: [
      makePose({ hip: [-2, -25], shoulder: [-6, -47], head: [-4, -60], frontFoot: [10, -18], backFoot: [-4, 0] }),
      makePose({
        hip: [-2, -26], shoulder: [-8, -48], head: [-6, -61], frontFoot: [30, -38], backFoot: [-4, 0], frontHand: [-12, -44],
        customDraw: (c) => {
          // 3 rapid kick trails (high, mid, low)
          c.drawCapsule(ANCHOR_X + 4, ANCHOR_Y - 28, ANCHOR_X + 34, ANCHOR_Y - 50, 3, KEY_COLORS.fxBright);
          c.drawCapsule(ANCHOR_X + 4, ANCHOR_Y - 26, ANCHOR_X + 38, ANCHOR_Y - 36, 3.5, KEY_COLORS.fxGlow);
          c.drawCapsule(ANCHOR_X + 4, ANCHOR_Y - 24, ANCHOR_X + 34, ANCHOR_Y - 18, 3, KEY_COLORS.fxBright);
        },
      }),
      makePose({ hip: [0, -24], shoulder: [2, -46], frontFoot: [10, 0] }),
    ],
  },

  // ===== 2: ember 炭叔 =====
  2: {
    // 0 炭火彈: tossing glowing charcoal fireball
    0: [
      makePose({ shoulder: [-4, -45], frontHand: [-6, -46], hideDefaultProp: true }),
      makePose({
        shoulder: [8, -46], frontFoot: [14, 0], frontHand: [24, -44], hideDefaultProp: true,
        customDraw: (c) => {
          c.fillCircle(ANCHOR_X + 34, ANCHOR_Y - 44, 10, KEY_COLORS.fxGlow);
          c.fillCircle(ANCHOR_X + 36, ANCHOR_Y - 44, 5, KEY_COLORS.fxBright);
        },
      }),
      makePose({ shoulder: [3, -45], frontHand: [16, -38] }),
    ],
    // 1 竹籤連射: firing thin elongated bamboo skewers!
    1: [
      makePose({ shoulder: [-3, -45], frontHand: [4, -44], hideDefaultProp: true }),
      makePose({
        shoulder: [7, -46], frontFoot: [13, 0], frontHand: [22, -44], hideDefaultProp: true,
        customDraw: (c) => {
          // 3 thin elongated horizontal skewers
          c.fillRect(ANCHOR_X + 18, ANCHOR_Y - 52, 26, 2, KEY_COLORS.fxBright);
          c.fillRect(ANCHOR_X + 22, ANCHOR_Y - 44, 24, 2, KEY_COLORS.white);
          c.fillRect(ANCHOR_X + 16, ANCHOR_Y - 36, 26, 2, KEY_COLORS.fxBright);
        },
      }),
      makePose({ shoulder: [2, -45], frontHand: [14, -38] }),
    ],
    // 2 油鍋潑灑: lifting wok & splashing golden hot oil
    2: [
      makePose({
        hip: [0, -22], shoulder: [-2, -44], frontHand: [12, -40], backHand: [4, -38], hideDefaultProp: true,
        customDraw: (c) => {
          // Black wok held level
          c.fillEllipse(ANCHOR_X + 18, ANCHOR_Y - 40, 12, 5, KEY_COLORS.metalDark);
          c.fillEllipse(ANCHOR_X + 18, ANCHOR_Y - 42, 9, 3, KEY_COLORS.fxGlow);
        },
      }),
      makePose({
        hip: [3, -20], shoulder: [10, -40], frontFoot: [14, 0], frontHand: [22, -32], hideDefaultProp: true,
        customDraw: (c) => {
          // Tipped wok splashing golden oil puddle
          c.fillEllipse(ANCHOR_X + 22, ANCHOR_Y - 34, 10, 6, KEY_COLORS.metalDark);
          c.drawCapsule(ANCHOR_X + 26, ANCHOR_Y - 30, ANCHOR_X + 34, ANCHOR_Y - 6, 3.5, KEY_COLORS.fxGlow);
          c.fillEllipse(ANCHOR_X + 30, ANCHOR_Y - 4, 11, 4, KEY_COLORS.fxBright);
        },
      }),
      makePose({ hip: [1, -23], shoulder: [3, -45], frontHand: [14, -34] }),
    ],
    // 3 熱浪扇: sweeping giant fan blasting red-orange heat waves
    3: [
      makePose({ shoulder: [-6, -45], frontHand: [-10, -54], propMode: 'windup' }),
      makePose({
        shoulder: [10, -45], frontFoot: [15, 0], frontHand: [26, -42], propMode: 'strike',
        customDraw: (c) => {
          // Wide heat wave arcs
          c.fillEllipse(ANCHOR_X + 32, ANCHOR_Y - 54, 5, 11, KEY_COLORS.fxGlow);
          c.fillEllipse(ANCHOR_X + 37, ANCHOR_Y - 38, 5, 13, KEY_COLORS.fxBright);
          c.fillEllipse(ANCHOR_X + 30, ANCHOR_Y - 24, 5, 10, KEY_COLORS.fxGlow);
        },
      }),
      makePose({ shoulder: [3, -45], frontHand: [16, -36] }),
    ],
    // 4 鐵板盾: hoisting rectangular steel griddle plate in front
    4: [
      makePose({ hip: [-2, -21], shoulder: [0, -42], frontHand: [14, -44], backHand: [10, -34], hideDefaultProp: true }),
      makePose({
        hip: [-2, -20], shoulder: [0, -41], frontHand: [16, -44], backHand: [14, -32], hideDefaultProp: true,
        customDraw: (c) => {
          c.fillRect(ANCHOR_X + 16, ANCHOR_Y - 64, 10, 50, KEY_COLORS.metalDark);
          c.fillRect(ANCHOR_X + 18, ANCHOR_Y - 62, 6, 46, KEY_COLORS.metalLight);
          c.fillRect(ANCHOR_X + 26, ANCHOR_Y - 58, 3, 38, KEY_COLORS.fxBright);
        },
      }),
      makePose({ hip: [0, -23], shoulder: [1, -45], frontHand: [14, -36] }),
    ],
    // 5 爆米香: pressure popper explosion!
    5: [
      makePose({ hip: [0, -16], shoulder: [4, -34], head: [6, -45], frontHand: [16, -24], hideDefaultProp: true }),
      makePose({
        hip: [-4, -24], shoulder: [-8, -46], head: [-8, -59], frontHand: [10, -52], hideDefaultProp: true,
        customDraw: (c) => {
          c.fillCircle(ANCHOR_X + 26, ANCHOR_Y - 38, 16, KEY_COLORS.fxGlow);
          c.fillCircle(ANCHOR_X + 26, ANCHOR_Y - 38, 11, KEY_COLORS.fxBright);
          c.fillCircle(ANCHOR_X + 20, ANCHOR_Y - 52, 6, KEY_COLORS.white);
          c.fillCircle(ANCHOR_X + 36, ANCHOR_Y - 46, 6, KEY_COLORS.white);
          c.fillCircle(ANCHOR_X + 32, ANCHOR_Y - 26, 5, KEY_COLORS.white);
        },
      }),
      makePose({ hip: [0, -23], shoulder: [2, -45], frontHand: [14, -36] }),
    ],
  },

  // ===== 3: volt 閃閃 =====
  3: {
    // 0 電弧掌: electric palm thrust with jagged lightning arc
    0: [
      makePose({ shoulder: [-4, -45], frontHand: [-6, -44] }),
      makePose({
        shoulder: [8, -46], frontFoot: [15, 0], frontHand: [26, -44],
        customDraw: (c) => {
          c.drawCapsule(ANCHOR_X + 22, ANCHOR_Y - 44, ANCHOR_X + 31, ANCHOR_Y - 54, 2.5, KEY_COLORS.fxBright);
          c.drawCapsule(ANCHOR_X + 31, ANCHOR_Y - 54, ANCHOR_X + 40, ANCHOR_Y - 40, 2.5, KEY_COLORS.fxCyan);
          c.drawCapsule(ANCHOR_X + 24, ANCHOR_Y - 40, ANCHOR_X + 36, ANCHOR_Y - 32, 2, KEY_COLORS.fxBright);
        },
      }),
      makePose({ shoulder: [3, -45], frontHand: [16, -38] }),
    ],
    // 1 線圈陷阱: kneeling to plant electric Tesla coil on ground
    1: [
      makePose({ hip: [0, -18], shoulder: [4, -38], frontHand: [14, -24] }),
      makePose({
        hip: [2, -15], shoulder: [8, -33], frontFoot: [12, 0], frontHand: [22, -10],
        customDraw: (c) => {
          c.fillRect(ANCHOR_X + 24, ANCHOR_Y - 16, 14, 14, KEY_COLORS.metalDark);
          c.fillRect(ANCHOR_X + 26, ANCHOR_Y - 22, 10, 6, KEY_COLORS.fxCyan);
          c.fillCircle(ANCHOR_X + 31, ANCHOR_Y - 25, 4, KEY_COLORS.fxBright);
        },
      }),
      makePose({ hip: [0, -22], shoulder: [2, -44], frontHand: [14, -34] }),
    ],
    // 2 跳電瞬移: crouched spark -> lightning flash emergence
    2: [
      makePose({ hip: [0, -16], shoulder: [2, -34], head: [3, -46], frontHand: [8, -30], backHand: [-8, -30] }),
      makePose({
        hip: [5, -26], shoulder: [12, -48], head: [14, -60], frontFoot: [16, -2], frontHand: [28, -46],
        customDraw: (c) => {
          c.drawCapsule(ANCHOR_X - 18, ANCHOR_Y - 78, ANCHOR_X - 10, ANCHOR_Y - 46, 3, KEY_COLORS.fxBright);
          c.drawCapsule(ANCHOR_X - 10, ANCHOR_Y - 46, ANCHOR_X - 18, ANCHOR_Y - 14, 3, KEY_COLORS.fxCyan);
          c.fillCircle(ANCHOR_X + 32, ANCHOR_Y - 46, 6, KEY_COLORS.fxCyan);
        },
      }),
      makePose({ hip: [1, -24], shoulder: [3, -46], frontHand: [16, -36] }),
    ],
    // 3 高壓波: two-handed horizontal high-voltage beam
    3: [
      makePose({ shoulder: [-5, -45], frontHand: [2, -44], backHand: [-4, -44] }),
      makePose({
        shoulder: [8, -46], frontFoot: [14, 0], frontHand: [24, -46], backHand: [20, -40],
        customDraw: (c) => {
          c.fillRect(ANCHOR_X + 22, ANCHOR_Y - 50, 21, 10, KEY_COLORS.fxCyan);
          c.fillRect(ANCHOR_X + 22, ANCHOR_Y - 47, 21, 4, KEY_COLORS.white);
          c.drawCapsule(ANCHOR_X + 22, ANCHOR_Y - 52, ANCHOR_X + 41, ANCHOR_Y - 38, 2, KEY_COLORS.fxBright);
        },
      }),
      makePose({ shoulder: [2, -45], frontHand: [16, -38] }),
    ],
    // 4 絕緣護罩: arms crossed inside glowing cyan dome shield
    4: [
      makePose({ hip: [0, -22], shoulder: [0, -44], frontHand: [8, -46], backHand: [-8, -46] }),
      makePose({
        hip: [0, -23], shoulder: [0, -45], frontHand: [14, -48], backHand: [-14, -48],
        customDraw: (c) => {
          // Dome outline rings around character
          c.drawCapsule(ANCHOR_X - 24, ANCHOR_Y - 12, ANCHOR_X - 24, ANCHOR_Y - 64, 2.5, KEY_COLORS.fxCyan);
          c.drawCapsule(ANCHOR_X + 24, ANCHOR_Y - 12, ANCHOR_X + 24, ANCHOR_Y - 64, 2.5, KEY_COLORS.fxCyan);
          c.drawCapsule(ANCHOR_X - 24, ANCHOR_Y - 64, ANCHOR_X + 24, ANCHOR_Y - 64, 2.5, KEY_COLORS.fxBright);
        },
      }),
      makePose({ hip: [0, -24], shoulder: [1, -46], frontHand: [14, -36] }),
    ],
    // 5 雷擊落: arm raised skyward calling down vertical thunderbolt
    5: [
      makePose({ hip: [0, -24], shoulder: [0, -48], head: [0, -61], frontHand: [4, -76], backHand: [-12, -40] }),
      makePose({
        hip: [2, -22], shoulder: [4, -45], frontFoot: [12, 0], frontHand: [18, -68],
        customDraw: (c) => {
          c.drawCapsule(ANCHOR_X + 32, ANCHOR_Y - 80, ANCHOR_X + 26, ANCHOR_Y - 44, 4, KEY_COLORS.fxBright);
          c.drawCapsule(ANCHOR_X + 26, ANCHOR_Y - 44, ANCHOR_X + 34, ANCHOR_Y - 6, 4, KEY_COLORS.fxCyan);
          c.fillEllipse(ANCHOR_X + 32, ANCHOR_Y - 5, 11, 4, KEY_COLORS.white);
        },
      }),
      makePose({ hip: [1, -24], shoulder: [2, -46], frontHand: [14, -42] }),
    ],
  },

  // ===== 4: moss 青禾 =====
  4: {
    // 0 藤鞭: long green thorny vine whip extending across the frame!
    0: [
      makePose({ shoulder: [-5, -45], frontHand: [-10, -52], hideDefaultProp: true }),
      makePose({
        shoulder: [8, -46], frontFoot: [14, 0], frontHand: [20, -44], hideDefaultProp: true,
        customDraw: (c) => {
          c.drawCapsule(ANCHOR_X + 16, ANCHOR_Y - 44, ANCHOR_X + 30, ANCHOR_Y - 50, 2.5, KEY_COLORS.fxGreen);
          c.drawCapsule(ANCHOR_X + 30, ANCHOR_Y - 50, ANCHOR_X + 42, ANCHOR_Y - 42, 2.2, KEY_COLORS.fxGreen);
          c.fillCircle(ANCHOR_X + 28, ANCHOR_Y - 52, 2.2, KEY_COLORS.fxBright);
          c.fillCircle(ANCHOR_X + 38, ANCHOR_Y - 46, 2.2, KEY_COLORS.fxBright);
        },
      }),
      makePose({ shoulder: [2, -45], frontHand: [14, -36] }),
    ],
    // 1 種子彈: flicking burst of green seeds
    1: [
      makePose({ shoulder: [-3, -45], frontHand: [4, -46], hideDefaultProp: true }),
      makePose({
        shoulder: [6, -46], frontFoot: [12, 0], frontHand: [22, -46], hideDefaultProp: true,
        customDraw: (c) => {
          c.fillEllipse(ANCHOR_X + 30, ANCHOR_Y - 52, 5, 3, KEY_COLORS.fxGreen);
          c.fillEllipse(ANCHOR_X + 40, ANCHOR_Y - 44, 5, 3, KEY_COLORS.fxGreen);
          c.fillEllipse(ANCHOR_X + 32, ANCHOR_Y - 36, 5, 3, KEY_COLORS.fxGreen);
        },
      }),
      makePose({ shoulder: [2, -45], frontHand: [14, -36] }),
    ],
    // 2 破土根: slamming hands to earth -> thick roots erupting upward!
    2: [
      makePose({ hip: [0, -26], shoulder: [0, -50], frontHand: [10, -64], backHand: [-10, -64], hideDefaultProp: true }),
      makePose({
        hip: [2, -16], shoulder: [6, -34], head: [8, -46], frontHand: [14, -8], backHand: [-8, -10], hideDefaultProp: true,
        customDraw: (c) => {
          c.drawCapsule(ANCHOR_X + 22, ANCHOR_Y - 2, ANCHOR_X + 20, ANCHOR_Y - 34, 3.8, KEY_COLORS.skinDark);
          c.drawCapsule(ANCHOR_X + 30, ANCHOR_Y - 2, ANCHOR_X + 34, ANCHOR_Y - 42, 3.8, KEY_COLORS.fxGreen);
          c.drawCapsule(ANCHOR_X + 37, ANCHOR_Y - 2, ANCHOR_X + 39, ANCHOR_Y - 28, 3, KEY_COLORS.skinDark);
        },
      }),
      makePose({ hip: [0, -22], shoulder: [2, -44], frontHand: [14, -32] }),
    ],
    // 3 花粉霧: billowing yellow-green pollen cloud
    3: [
      makePose({ hip: [0, -24], shoulder: [-2, -46], frontHand: [12, -52], backHand: [-10, -48], hideDefaultProp: true }),
      makePose({
        hip: [2, -24], shoulder: [4, -46], frontHand: [20, -48], backHand: [-14, -44], hideDefaultProp: true,
        customDraw: (c) => {
          c.fillCircle(ANCHOR_X + 26, ANCHOR_Y - 54, 8, KEY_COLORS.fxBright);
          c.fillCircle(ANCHOR_X + 34, ANCHOR_Y - 40, 9, KEY_COLORS.fxGreen);
          c.fillCircle(ANCHOR_X + 24, ANCHOR_Y - 32, 7, KEY_COLORS.fxBright);
        },
      }),
      makePose({ hip: [0, -24], shoulder: [2, -46], frontHand: [14, -36] }),
    ],
    // 4 修枝斬: giant scissor-slash X-arc with garden shears!
    4: [
      makePose({ hip: [-4, -20], shoulder: [-4, -42], frontHand: [-6, -48], propMode: 'windup' }),
      makePose({
        hip: [7, -23], shoulder: [15, -44], head: [17, -56], frontFoot: [18, -2], frontHand: [26, -42], propMode: 'strike',
        customDraw: (c) => {
          c.drawCapsule(ANCHOR_X + 20, ANCHOR_Y - 62, ANCHOR_X + 40, ANCHOR_Y - 24, 3, KEY_COLORS.white);
          c.drawCapsule(ANCHOR_X + 20, ANCHOR_Y - 24, ANCHOR_X + 40, ANCHOR_Y - 62, 3, KEY_COLORS.fxGreen);
        },
      }),
      makePose({ hip: [2, -23], shoulder: [5, -45], frontHand: [16, -34] }),
    ],
    // 5 回春: praying pose with glowing green healing aura & cross
    5: [
      makePose({ hip: [0, -22], shoulder: [0, -44], frontHand: [8, -46], backHand: [-8, -46], hideDefaultProp: true }),
      makePose({
        hip: [0, -26], shoulder: [0, -49], head: [0, -62], frontHand: [14, -64], backHand: [-14, -64], hideDefaultProp: true,
        customDraw: (c) => {
          c.fillRect(ANCHOR_X - 4, ANCHOR_Y - 84, 8, 18, KEY_COLORS.fxGreen);
          c.fillRect(ANCHOR_X - 9, ANCHOR_Y - 79, 18, 8, KEY_COLORS.fxGreen);
          c.fillCircle(ANCHOR_X - 20, ANCHOR_Y - 38, 4, KEY_COLORS.fxGreen);
          c.fillCircle(ANCHOR_X + 20, ANCHOR_Y - 46, 4, KEY_COLORS.fxGreen);
          c.fillCircle(ANCHOR_X + 18, ANCHOR_Y - 20, 3, KEY_COLORS.fxBright);
        },
      }),
      makePose({ hip: [0, -24], shoulder: [1, -46], frontHand: [14, -36] }),
    ],
  },

  // ===== 5: tide 深藍 =====
  5: {
    // 0 錨鍊鉤: launching heavy metal anchor on a chain!
    0: [
      makePose({ shoulder: [-5, -45], frontHand: [-10, -44], hideDefaultProp: true }),
      makePose({
        shoulder: [8, -46], frontFoot: [15, 0], frontHand: [18, -44], hideDefaultProp: true,
        customDraw: (c) => {
          // Chain links + heavy anchor at tip
          for (let x = 20; x <= 34; x += 5) {
            c.fillCircle(ANCHOR_X + x, ANCHOR_Y - 44, 2.2, KEY_COLORS.metalDark);
          }
          c.fillRect(ANCHOR_X + 36, ANCHOR_Y - 54, 4, 20, KEY_COLORS.metalLight);
          c.fillRect(ANCHOR_X + 38, ANCHOR_Y - 56, 7, 4, KEY_COLORS.fxCyan);
          c.fillRect(ANCHOR_X + 38, ANCHOR_Y - 36, 7, 4, KEY_COLORS.fxCyan);
        },
      }),
      makePose({ shoulder: [2, -45], frontHand: [14, -38] }),
    ],
    // 1 氣泡牢: blowing large cyan-white bubble!
    1: [
      makePose({ shoulder: [-2, -45], frontHand: [8, -46], backHand: [4, -42], hideDefaultProp: true }),
      makePose({
        shoulder: [6, -46], frontFoot: [12, 0], frontHand: [20, -44], hideDefaultProp: true,
        customDraw: (c) => {
          c.fillCircle(ANCHOR_X + 31, ANCHOR_Y - 44, 11, KEY_COLORS.fxCyan);
          c.fillCircle(ANCHOR_X + 27, ANCHOR_Y - 48, 3.5, KEY_COLORS.white);
          c.fillCircle(ANCHOR_X + 22, ANCHOR_Y - 32, 4, KEY_COLORS.fxCyan);
        },
      }),
      makePose({ shoulder: [2, -45], frontHand: [14, -36] }),
    ],
    // 2 浪頭撞: surging forward inside a cresting cyan wave!
    2: [
      makePose({ hip: [-4, -18], shoulder: [6, -36], frontHand: [-6, -30], hideDefaultProp: true }),
      makePose({
        hip: [6, -24], shoulder: [16, -42], head: [20, -54], frontFoot: [16, -4], backFoot: [-16, -6], frontHand: [22, -38], hideDefaultProp: true,
        customDraw: (c) => {
          c.fillEllipse(ANCHOR_X + 28, ANCHOR_Y - 32, 16, 22, KEY_COLORS.fxCyan);
          c.fillEllipse(ANCHOR_X + 32, ANCHOR_Y - 48, 12, 6, KEY_COLORS.white);
        },
      }),
      makePose({ hip: [2, -23], shoulder: [5, -45], frontFoot: [12, 0] }),
    ],
    // 3 深潛突襲: diving low -> bursting upward out of water splash!
    3: [
      makePose({ hip: [0, -14], shoulder: [8, -26], head: [14, -34], frontHand: [18, -12], hideDefaultProp: true }),
      makePose({
        hip: [2, -36], shoulder: [6, -58], head: [8, -71], frontFoot: [10, -14], backFoot: [-10, -10], frontHand: [16, -74], hideDefaultProp: true,
        customDraw: (c) => {
          c.fillEllipse(ANCHOR_X, ANCHOR_Y - 6, 26, 7, KEY_COLORS.fxCyan);
          c.fillCircle(ANCHOR_X - 20, ANCHOR_Y - 20, 5, KEY_COLORS.white);
          c.fillCircle(ANCHOR_X + 22, ANCHOR_Y - 24, 5, KEY_COLORS.white);
        },
      }),
      makePose({ hip: [0, -24], shoulder: [2, -46], frontHand: [14, -36] }),
    ],
    // 4 水壓炮: blasting thick pressurized horizontal water jet!
    4: [
      makePose({ shoulder: [-4, -45], frontHand: [6, -44], backHand: [-4, -42], hideDefaultProp: true }),
      makePose({
        shoulder: [6, -46], frontFoot: [14, 0], frontHand: [20, -44], backHand: [14, -40], hideDefaultProp: true,
        customDraw: (c) => {
          c.fillRect(ANCHOR_X + 18, ANCHOR_Y - 52, 26, 16, KEY_COLORS.fxCyan);
          c.fillRect(ANCHOR_X + 18, ANCHOR_Y - 47, 26, 6, KEY_COLORS.white);
        },
      }),
      makePose({ shoulder: [2, -45], frontHand: [14, -36] }),
    ],
    // 5 漩渦摔: wide grabbing arms inside spinning water vortex!
    5: [
      makePose({ hip: [-2, -23], shoulder: [2, -45], frontHand: [16, -46], backHand: [10, -38], hideDefaultProp: true }),
      makePose({
        hip: [0, -26], shoulder: [4, -48], frontFoot: [14, 0], frontHand: [26, -54], backHand: [-18, -32], hideDefaultProp: true,
        customDraw: (c) => {
          c.fillEllipse(ANCHOR_X + 4, ANCHOR_Y - 24, 30, 7, KEY_COLORS.fxCyan);
          c.fillEllipse(ANCHOR_X + 4, ANCHOR_Y - 46, 26, 6, KEY_COLORS.white);
          c.fillEllipse(ANCHOR_X + 4, ANCHOR_Y - 64, 20, 5, KEY_COLORS.fxCyan);
        },
      }),
      makePose({ hip: [-2, -22], shoulder: [-4, -44], frontHand: [16, -48] }),
    ],
  },
};

function drawCharacterParts(
  c: PixelCanvas,
  charId: CharacterId,
  pose: Pose,
  profile: BodyProfile,
): void {
  const ax = ANCHOR_X;
  const ay = ANCHOR_Y;
  const hipX = ax + pose.hip[0];
  const hipY = ay + pose.hip[1];
  const shX = ax + pose.shoulder[0];
  const shY = ay + pose.shoulder[1];
  const hdX = ax + pose.head[0];
  const hdY = ay + pose.head[1];
  const ffX = ax + pose.frontFoot[0];
  const ffY = ay + pose.frontFoot[1];
  const bfX = ax + pose.backFoot[0];
  const bfY = ay + pose.backFoot[1];
  const fhX = ax + pose.frontHand[0];
  const fhY = ay + pose.frontHand[1];
  const bhX = ax + pose.backHand[0];
  const bhY = ay + pose.backHand[1];

  // Back accessories
  if (charId === 3) {
    c.fillRect(shX - 15, shY - 4, 9, 18, KEY_COLORS.secondaryDark);
    c.fillRect(shX - 16, shY - 10, 4, 8, KEY_COLORS.accentLight);
    c.fillRect(shX - 11, shY - 10, 4, 8, KEY_COLORS.accentLight);
  } else if (charId === 5) {
    c.drawCapsule(shX - 13, shY - 2, shX - 13, hipY + 1, 5, KEY_COLORS.secondaryLight, KEY_COLORS.secondaryDark);
    c.fillRect(shX - 15, shY - 8, 5, 4, KEY_COLORS.metalLight);
  } else if (charId === 1) {
    c.fillRect(hipX - 15, hipY - 8, 12, 11, KEY_COLORS.secondaryLight);
    c.fillRect(hipX - 15, hipY - 8, 12, 4, KEY_COLORS.secondaryDark);
    c.fillCircle(hipX - 9, hipY - 3, 2.2, KEY_COLORS.accentLight);
  }

  // Back leg & arm
  c.drawCapsule(hipX - 3, hipY, bfX, bfY - 2, profile.limbR, KEY_COLORS.secondaryDark);
  c.drawCapsule(shX - 3, shY + 2, bhX, bhY, profile.limbR * 0.9, KEY_COLORS.primaryDark);
  c.fillCircle(bhX, bhY, profile.limbR * 0.95, KEY_COLORS.skinDark);

  // Torso
  const torsoCx = (hipX + shX) / 2;
  const torsoCy = (hipY + shY) / 2;
  if (pose.lying) {
    c.fillEllipse(torsoCx, torsoCy, profile.torsoRy, profile.torsoRx * 0.7, KEY_COLORS.primaryLight);
  } else {
    c.fillEllipse(torsoCx, torsoCy, profile.torsoRx, profile.torsoRy, KEY_COLORS.primaryLight);
    c.fillEllipse(torsoCx - 2, torsoCy + 4, profile.torsoRx * 0.75, profile.torsoRy * 0.65, KEY_COLORS.primaryDark);
  }

  // Character garments
  if (charId === 0) {
    c.fillRect(torsoCx - 9, torsoCy - 4, 18, 19, KEY_COLORS.secondaryLight);
    c.fillRect(torsoCx - 9, torsoCy + 8, 18, 7, KEY_COLORS.secondaryDark);
    c.fillRect(torsoCx - 11, torsoCy - 2, 22, 3, KEY_COLORS.accentLight);
  } else if (charId === 1) {
    c.drawCapsule(shX - 6, shY, hipX + 6, hipY, 2, KEY_COLORS.secondaryDark);
    c.fillCircle(shX + 4, shY + 3, 3, KEY_COLORS.accentLight);
  } else if (charId === 2) {
    c.fillEllipse(torsoCx + 2, torsoCy + 4, 13, 10, KEY_COLORS.secondaryLight);
    c.fillRect(torsoCx - 13, torsoCy + 1, 26, 4, KEY_COLORS.accentLight);
  } else if (charId === 3) {
    c.fillRect(torsoCx - 9, torsoCy - 4, 18, 3, KEY_COLORS.accentLight);
    c.fillRect(torsoCx - 9, torsoCy + 3, 18, 3, KEY_COLORS.accentLight);
  } else if (charId === 4) {
    c.drawCapsule(shX - 7, shY + 1, hipX + 8, hipY - 2, 2.5, KEY_COLORS.secondaryLight, KEY_COLORS.secondaryDark);
    c.fillCircle(torsoCx + 3, torsoCy, 2.5, KEY_COLORS.accentLight);
  } else if (charId === 5) {
    c.fillRect(torsoCx - 8, torsoCy - 6, 16, 12, KEY_COLORS.secondaryDark);
    c.fillRect(torsoCx - 10, torsoCy + 4, 20, 3, KEY_COLORS.accentLight);
  }

  // Front leg & shoes
  c.drawCapsule(hipX + 3, hipY, ffX, ffY - 2, profile.limbR, KEY_COLORS.secondaryLight, KEY_COLORS.secondaryDark);
  c.fillRect(bfX - 4, bfY - 4, 9, 4, KEY_COLORS.accentDark);
  c.fillRect(ffX - 4, ffY - 4, 10, 4, KEY_COLORS.accentLight);

  // Head
  c.fillCircle(hdX, hdY, profile.headR, KEY_COLORS.skinLight);
  if (pose.koEyes) {
    c.setPixel(hdX + 2, hdY - 2, KEY_COLORS.outline);
    c.setPixel(hdX + 5, hdY + 1, KEY_COLORS.outline);
    c.setPixel(hdX + 5, hdY - 2, KEY_COLORS.outline);
    c.setPixel(hdX + 2, hdY + 1, KEY_COLORS.outline);
  } else {
    c.fillRect(hdX + 3, hdY - 2, 3, 3, KEY_COLORS.outline);
    c.setPixel(hdX + 4, hdY - 2, KEY_COLORS.white);
  }

  if (pose.dizzyStars) {
    c.fillCircle(hdX - 4, hdY - 14, 2.5, KEY_COLORS.fxBright);
    c.fillCircle(hdX + 6, hdY - 16, 2.5, KEY_COLORS.fxBright);
  }

  // Headgear / hair
  if (charId === 0) {
    c.fillEllipse(hdX - 1, hdY - 7, 11, 5, KEY_COLORS.hairLight);
    c.fillRect(hdX - 10, hdY - 5, 20, 3, KEY_COLORS.accentLight);
    c.fillEllipse(hdX + 2, hdY + 7, 7, 4, KEY_COLORS.hairDark);
  } else if (charId === 1) {
    c.fillEllipse(hdX - 1, hdY - 6, 10, 5, KEY_COLORS.hairLight);
    c.fillRect(hdX + 2, hdY - 6, 12, 3, KEY_COLORS.hairDark);
    c.drawCapsule(hdX - 9, hdY - 2, hdX - 16, hdY + 5, 3, KEY_COLORS.hairLight, KEY_COLORS.hairDark);
  } else if (charId === 2) {
    c.fillRect(hdX - 10, hdY - 8, 20, 5, KEY_COLORS.hairLight);
    c.drawCapsule(hdX - 10, hdY - 6, hdX - 18, hdY - 1, 2.5, KEY_COLORS.hairLight, KEY_COLORS.hairDark);
    c.drawCapsule(hdX - 10, hdY - 4, hdX - 17, hdY + 3, 2, KEY_COLORS.hairDark);
  } else if (charId === 3) {
    c.fillEllipse(hdX, hdY - 7, 12, 6, KEY_COLORS.hairLight);
    c.fillRect(hdX - 12, hdY - 5, 26, 3, KEY_COLORS.hairDark);
    c.fillRect(hdX + 2, hdY - 11, 5, 5, KEY_COLORS.accentLight);
  } else if (charId === 4) {
    c.fillEllipse(hdX, hdY - 10, 10, 5, KEY_COLORS.hairLight);
    c.fillEllipse(hdX, hdY - 6, 19, 3.5, KEY_COLORS.hairLight);
    c.fillRect(hdX - 10, hdY - 8, 20, 2.5, KEY_COLORS.accentLight);
  } else if (charId === 5) {
    c.fillEllipse(hdX - 1, hdY - 5, 11, 7, KEY_COLORS.hairDark);
    c.fillRect(hdX + 1, hdY - 4, 10, 6, KEY_COLORS.accentLight);
    c.fillRect(hdX + 3, hdY - 3, 6, 4, KEY_COLORS.fxCyan);
  }

  // Front arm & hand
  c.drawCapsule(shX + 3, shY + 2, fhX, fhY, profile.limbR * 0.95, KEY_COLORS.primaryLight, KEY_COLORS.primaryDark);
  const handColor = charId === 3 ? KEY_COLORS.secondaryLight : KEY_COLORS.skinLight;
  c.fillCircle(fhX, fhY, profile.limbR, handColor);

  // Default signature handheld prop (unless overridden by special)
  if (!pose.hideDefaultProp) {
    const strikeExtend = pose.propMode === 'strike' || pose.propMode === 'cast';
    const windup = pose.propMode === 'windup';
    if (charId === 0) {
      const hx = strikeExtend ? fhX + 14 : windup ? fhX - 8 : fhX + 6;
      const hy = strikeExtend ? fhY - 2 : windup ? fhY - 14 : fhY - 12;
      c.drawCapsule(fhX, fhY, hx, hy, 2, KEY_COLORS.hairDark);
      c.fillRect(hx - 6, hy - 6, 13, 10, KEY_COLORS.metalLight);
      c.fillRect(hx - 6, hy + 1, 13, 3, KEY_COLORS.metalDark);
    } else if (charId === 2) {
      const fx = strikeExtend ? fhX + 10 : fhX + 4;
      const fy = strikeExtend ? fhY - 2 : fhY - 6;
      c.fillEllipse(fx, fy, 7, 9, KEY_COLORS.accentLight);
      c.fillRect(fx - 2, fy + 6, 4, 6, KEY_COLORS.hairDark);
    } else if (charId === 4) {
      const sx = strikeExtend ? fhX + 12 : fhX + 5;
      const sy = fhY - 2;
      c.drawCapsule(fhX, fhY, sx, sy - 4, 1.8, KEY_COLORS.metalLight);
      c.drawCapsule(fhX, fhY, sx, sy + 4, 1.8, KEY_COLORS.metalDark);
    } else if (charId === 5) {
      const ax2 = strikeExtend ? fhX + 14 : fhX + 6;
      const ay2 = fhY + 2;
      c.drawCapsule(fhX, fhY, ax2, ay2, 2, KEY_COLORS.metalDark);
      c.fillRect(ax2 - 2, ay2 - 6, 4, 12, KEY_COLORS.metalLight);
      c.fillRect(ax2 + 1, ay2 - 7, 4, 3, KEY_COLORS.accentLight);
      c.fillRect(ax2 + 1, ay2 + 4, 4, 3, KEY_COLORS.accentLight);
    }
  }

  // Bespoke move prop / VFX
  if (pose.customDraw) {
    pose.customDraw(c, pose);
  }
}

function renderPoseFrame(charId: CharacterId, pose: Pose): PixelCanvas {
  const frame = new PixelCanvas(FRAME_SIZE, FRAME_SIZE);
  drawCharacterParts(frame, charId, pose, BODY_PROFILES[charId]);
  frame.addOutline(KEY_COLORS.outline);
  return frame;
}

type FrameRect = { x: number; y: number; w: number; h: number };
type ActionMeta = { frames: FrameRect[]; duration: number; anchor: [number, number] };
type SheetMeta = {
  code: string;
  frameSize: [number, number];
  anchor: [number, number];
  actions: Record<string, ActionMeta>;
};

function generateCharacterSheet(charId: CharacterId, outDir: string): void {
  const char = CHARACTERS[charId];
  const actionEntries: Array<{ name: string; duration: number; frames: PixelCanvas[] }> = [];

  for (const [name, def] of Object.entries(COMMON_ANIMATIONS)) {
    actionEntries.push({
      name,
      duration: def.duration,
      frames: def.poses.map((pose) => renderPoseFrame(charId, pose)),
    });
  }

  for (const slot of [0, 1, 2, 3, 4, 5] as MoveSlot[]) {
    const poses = SPECIAL_POSES[charId][slot];
    actionEntries.push({
      name: `special${slot}`,
      duration: 8,
      frames: poses.map((pose) => renderPoseFrame(charId, pose)),
    });
  }

  const maxCols = Math.max(...actionEntries.map((a) => a.frames.length));
  const sheetW = maxCols * FRAME_SIZE;
  const sheetH = actionEntries.length * FRAME_SIZE;
  const sheet = new PixelCanvas(sheetW, sheetH);
  const actionsMeta: Record<string, ActionMeta> = {};

  actionEntries.forEach((entry, row) => {
    const rects: FrameRect[] = [];
    entry.frames.forEach((frame, col) => {
      const fx = col * FRAME_SIZE;
      const fy = row * FRAME_SIZE;
      sheet.blit(frame, fx, fy);
      rects.push({ x: fx, y: fy, w: FRAME_SIZE, h: FRAME_SIZE });
    });
    actionsMeta[entry.name] = {
      frames: rects,
      duration: entry.duration,
      anchor: [ANCHOR_X, ANCHOR_Y],
    };
  });

  const meta: SheetMeta = {
    code: char.code,
    frameSize: [FRAME_SIZE, FRAME_SIZE],
    anchor: [ANCHOR_X, ANCHOR_Y],
    actions: actionsMeta,
  };

  writeFileSync(resolve(outDir, `${char.code}.png`), encodePng(sheetW, sheetH, sheet.data));
  writeFileSync(resolve(outDir, `${char.code}.json`), `${JSON.stringify(meta, null, 2)}\n`);
}

function generateEffectsSheet(outDir: string): void {
  const size = 32;
  const sprites: Array<{ name: string; draw: (c: PixelCanvas) => void }> = [
    {
      // forge 1: 火星濺射
      name: 'proj_spark',
      draw: (c) => {
        c.fillCircle(10, 12, 3.5, KEY_COLORS.fxGlow);
        c.fillCircle(20, 16, 4.5, KEY_COLORS.fxBright);
        c.fillCircle(12, 22, 3, KEY_COLORS.fxGlow);
        c.fillCircle(25, 11, 2.5, KEY_COLORS.white);
      },
    },
    {
      // forge 3: 淬火波
      name: 'proj_quench',
      draw: (c) => {
        c.fillEllipse(18, 16, 8, 12, KEY_COLORS.fxCyan);
        c.fillEllipse(20, 16, 4, 9, KEY_COLORS.white);
        c.fillCircle(9, 12, 3, KEY_COLORS.white);
      },
    },
    {
      // chime 2: 紙箱飛擲
      name: 'proj_box',
      draw: (c) => {
        c.fillRect(6, 7, 20, 18, KEY_COLORS.skinDark);
        c.fillRect(8, 9, 16, 14, KEY_COLORS.skinLight);
        c.fillRect(14, 7, 4, 18, KEY_COLORS.fxBright);
      },
    },
    {
      // chime 3: 鈴風刃
      name: 'proj_windblade',
      draw: (c) => {
        c.drawCapsule(12, 7, 23, 16, 3, KEY_COLORS.fxCyan);
        c.drawCapsule(23, 16, 12, 25, 3, KEY_COLORS.fxCyan);
        c.drawCapsule(16, 10, 24, 16, 1.8, KEY_COLORS.white);
        c.drawCapsule(24, 16, 16, 22, 1.8, KEY_COLORS.white);
      },
    },
    {
      // ember 0: 炭火彈
      name: 'proj_charcoal',
      draw: (c) => {
        c.fillCircle(18, 16, 9, KEY_COLORS.fxGlow);
        c.fillCircle(20, 16, 5, KEY_COLORS.fxBright);
        c.fillEllipse(9, 16, 6, 4, KEY_COLORS.fxGlow);
      },
    },
    {
      // ember 1: 竹籤連射 (thin elongated skewer!)
      name: 'proj_skewer',
      draw: (c) => {
        c.fillRect(3, 14, 24, 4, KEY_COLORS.skinLight);
        c.fillRect(24, 14, 5, 4, KEY_COLORS.fxBright);
        c.fillRect(5, 13, 6, 6, KEY_COLORS.fxGlow);
      },
    },
    {
      // volt 3: 高壓波
      name: 'proj_hvbolt',
      draw: (c) => {
        c.drawCapsule(5, 19, 14, 11, 2.8, KEY_COLORS.fxBright);
        c.drawCapsule(14, 11, 18, 21, 2.8, KEY_COLORS.fxCyan);
        c.drawCapsule(18, 21, 26, 12, 2.8, KEY_COLORS.fxBright);
      },
    },
    {
      // moss 1: 種子彈
      name: 'proj_seed',
      draw: (c) => {
        c.fillEllipse(16, 16, 8, 5, KEY_COLORS.fxGreen);
        c.fillCircle(20, 15, 2.5, KEY_COLORS.white);
      },
    },
    {
      // tide 1: 氣泡牢
      name: 'proj_bubble',
      draw: (c) => {
        c.fillCircle(16, 16, 11, KEY_COLORS.fxCyan);
        c.fillCircle(13, 12, 3.5, KEY_COLORS.white);
      },
    },
    {
      // tide 4: 水壓炮 (pressurized horizontal water jet!)
      name: 'proj_waterjet',
      draw: (c) => {
        c.fillRect(3, 10, 26, 12, KEY_COLORS.fxCyan);
        c.fillRect(3, 13, 26, 6, KEY_COLORS.white);
      },
    },
    {
      // ember 2: 油鍋潑灑
      name: 'trap_oil',
      draw: (c) => {
        c.fillEllipse(16, 21, 13, 6, KEY_COLORS.fxGlow);
        c.fillEllipse(16, 20, 9, 4, KEY_COLORS.fxBright);
        c.fillCircle(12, 16, 2, KEY_COLORS.fxBright);
        c.fillCircle(21, 15, 2, KEY_COLORS.fxGlow);
      },
    },
    {
      // volt 1: 線圈陷阱
      name: 'trap_coil',
      draw: (c) => {
        c.fillRect(8, 14, 16, 12, KEY_COLORS.metalDark);
        c.fillRect(10, 10, 12, 6, KEY_COLORS.fxCyan);
        c.fillCircle(16, 8, 4, KEY_COLORS.fxBright);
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
    cell.addOutline(KEY_COLORS.outline);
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

  for (const charId of [0, 1, 2, 3, 4, 5] as CharacterId[]) {
    if (charId === 0) {
      generateForgeSheet(outDir);
    } else {
      generateCharacterSheet(charId, outDir);
    }
  }
  generateEffectsSheet(outDir);
  generateSampleQrPng(publicDir);

  process.stdout.write(`Generated 6 character sprite sheets (108 action sets) + 12 effects + sample-qr.png\n`);
}

main();
