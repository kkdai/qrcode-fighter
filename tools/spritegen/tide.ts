import { KEY_COLORS, PixelCanvas } from './draw.ts';
import {
  ACTION_ORDER,
  AX,
  AY,
  FRAME_SIZE_160,
  drawArcSmear,
  drawDizzyStars,
  drawFaceFeatures,
  drawGuardGlint,
  finishCharacterFrame,
  packCharacterSheet160,
  solveElbow,
  solveKnee,
} from './rig160.ts';
import type { Expression, Vec2 } from './rig160.ts';

/**
 * 5: 深藍（潛水員）— Broad athletic swimmer silhouette, oversized cyan diving mask + snorkel,
 * twin metal oxygen tanks on back, sleek wetsuit with panel stripes, heavy weighted diving boots,
 * steel anchor & chain grab/wave/water-jet specials.
 */
type TidePose = {
  hip: Vec2;
  shoulder: Vec2;
  head: Vec2;
  frontFoot: Vec2;
  backFoot: Vec2;
  frontHand: Vec2;
  backHand: Vec2;
  expr?: Expression;
  lying?: boolean;
  dizzyStars?: boolean;
  hideTanks?: boolean;
  backFx?: (c: PixelCanvas, p: TidePose) => void;
  solidFx?: (c: PixelCanvas, p: TidePose) => void;
  frontFx?: (c: PixelCanvas, p: TidePose) => void;
};

function tp(p: Partial<TidePose>): TidePose {
  return {
    hip: p.hip ?? [0, -46],
    shoulder: p.shoulder ?? [2, -82],
    head: p.head ?? [4, -101],
    frontFoot: p.frontFoot ?? [16, 0],
    backFoot: p.backFoot ?? [-16, 0],
    frontHand: p.frontHand ?? [22, -60],
    backHand: p.backHand ?? [-20, -58],
    expr: p.expr ?? 'neutral',
    lying: p.lying ?? false,
    dizzyStars: p.dizzyStars ?? false,
    hideTanks: p.hideTanks ?? false,
    backFx: p.backFx,
    solidFx: p.solidFx,
    frontFx: p.frontFx,
  };
}

function drawDiveBoot(c: PixelCanvas, foot: Vec2, isFront: boolean): void {
  const fx = AX + foot[0];
  const fy = AY + foot[1];
  // Heavy weighted diving boot with metallic sole!
  c.fillShadedRect(
    fx - 9,
    fy - 11,
    21,
    8,
    isFront ? KEY_COLORS.accentHi : KEY_COLORS.accentLight,
    KEY_COLORS.accentLight,
    KEY_COLORS.accentDark,
    2,
  );
  c.fillRect(fx - 10, fy - 4, 23, 4, KEY_COLORS.forgeMetalDark);
}

function drawTideArm(c: PixelCanvas, shoulder: Vec2, hand: Vec2, isFront: boolean): void {
  const sx = AX + shoulder[0];
  const sy = AY + shoulder[1];
  const hx = AX + hand[0];
  const hy = AY + hand[1];
  const el = solveElbow(shoulder, hand, -5);
  const ex = AX + el[0];
  const ey = AY + el[1];

  const priMid = isFront ? KEY_COLORS.primaryLight : KEY_COLORS.primaryDark;
  const priHi = isFront ? KEY_COLORS.primaryHi : undefined;
  c.drawCapsule(sx, sy, ex, ey, 6.8, priMid, KEY_COLORS.primaryDark, priHi);
  c.drawCapsule(ex, ey, hx, hy, 6.0, priMid, KEY_COLORS.primaryDark, priHi);
  // Neoprene cuff + heavy diver glove
  c.fillShadedEllipse(hx, hy, 6.8, 6.2, KEY_COLORS.accentHi, KEY_COLORS.accentLight, KEY_COLORS.accentDark);
}

function drawAnchor(c: PixelCanvas, cx: number, cy: number): void {
  c.fillShadedRect(cx - 3, cy - 16, 6, 30, KEY_COLORS.forgeMetalHi, KEY_COLORS.forgeMetalMid, KEY_COLORS.forgeMetalDark, 1);
  c.fillShadedRect(cx - 12, cy - 11, 24, 5, KEY_COLORS.forgeMetalHi, KEY_COLORS.forgeMetalMid, KEY_COLORS.forgeMetalDark, 1);
  c.drawArc(cx, cy + 4, 9, 15, 0.25, Math.PI - 0.25, KEY_COLORS.forgeMetalMid);
  c.fillCircle(cx, cy - 18, 4.5, KEY_COLORS.forgeMetalHi);
}

function drawTideHead(c: PixelCanvas, pose: TidePose): void {
  const cx = AX + pose.head[0];
  const cy = AY + pose.head[1];

  // Snorkel tube rising beside head!
  c.drawCapsule(cx - 12, cy + 6, cx - 16, cy - 22, 3.0, KEY_COLORS.accentLight, KEY_COLORS.accentDark, KEY_COLORS.accentHi);
  c.fillRect(cx - 19, cy - 25, 7, 4, KEY_COLORS.forgeFxBright);

  // Neoprene diving hood + face
  c.fillShadedEllipse(cx, cy, 14, 15, KEY_COLORS.primaryHi, KEY_COLORS.primaryLight, KEY_COLORS.primaryDark);
  c.fillShadedEllipse(cx + 3, cy + 2, 10, 10, KEY_COLORS.forgeSkinHi, KEY_COLORS.forgeSkinMid, KEY_COLORS.forgeSkinDark);

  // Iconic oversized diving goggles with cyan lens & white sheen!
  c.fillShadedRect(cx - 2, cy - 9, 18, 10, KEY_COLORS.accentHi, KEY_COLORS.accentLight, KEY_COLORS.accentDark, 1);
  c.fillRect(cx, cy - 7, 14, 6, KEY_COLORS.fxCyan);
  c.fillRect(cx + 2, cy - 6, 5, 2, KEY_COLORS.white);

  // Lower mouth expression below mask
  if (pose.expr === 'ko') {
    drawFaceFeatures(c, cx, cy, 'ko', { eyeY: -4, mouthY: 6 });
  } else if (pose.expr === 'hurt') {
    c.fillRect(cx + 3, cy + 4, 8, 5, KEY_COLORS.forgeOutline);
    c.fillRect(cx + 4, cy + 5, 6, 2, KEY_COLORS.white);
  } else if (pose.expr === 'fierce') {
    c.fillRect(cx + 3, cy + 4, 9, 4, KEY_COLORS.forgeOutline);
    c.fillRect(cx + 4, cy + 5, 7, 2, KEY_COLORS.white);
  } else {
    c.fillRect(cx + 4, cy + 5, 6, 2, KEY_COLORS.forgeOutline);
  }

  if (pose.dizzyStars) {
    drawDizzyStars(c, cx, cy);
  }
}

function drawTideFrame(pose: TidePose): PixelCanvas {
  const c = new PixelCanvas(FRAME_SIZE_160, FRAME_SIZE_160);
  pose.backFx?.(c, pose);

  const hx = AX + pose.hip[0];
  const hy = AY + pose.hip[1];
  const sx = AX + pose.shoulder[0];
  const sy = AY + pose.shoulder[1];

  // 0. Twin Silver/Yellow Oxygen Tanks on back!
  if (!pose.hideTanks && !pose.lying) {
    c.fillShadedRect(sx - 28, sy - 4, 14, 34, KEY_COLORS.forgeMetalHi, KEY_COLORS.forgeMetalMid, KEY_COLORS.forgeMetalDark, 2);
    c.fillShadedRect(sx - 24, sy - 11, 6, 8, KEY_COLORS.accentHi, KEY_COLORS.accentLight, KEY_COLORS.accentDark, 1);
    c.fillRect(sx - 28, sy + 6, 14, 4, KEY_COLORS.accentLight);
    c.fillRect(sx - 28, sy + 20, 14, 4, KEY_COLORS.accentLight);
  }

  // 1. Back leg
  const backKnee = solveKnee(pose.hip, pose.backFoot, pose.lying ? 0 : 6);
  c.drawCapsule(AX + pose.hip[0] - 4, AY + pose.hip[1], AX + backKnee[0], AY + backKnee[1], 7.8, KEY_COLORS.secondaryDark);
  c.drawCapsule(AX + backKnee[0], AY + backKnee[1], AX + pose.backFoot[0], AY + pose.backFoot[1] - 6, 6.8, KEY_COLORS.secondaryDark);
  drawDiveBoot(c, pose.backFoot, false);

  // 2. Back arm
  drawTideArm(c, [pose.shoulder[0] - 11, pose.shoulder[1] + 2], pose.backHand, false);

  // 3. Front leg
  const frontKnee = solveKnee(pose.hip, pose.frontFoot, pose.lying ? 0 : 7);
  c.drawCapsule(AX + pose.hip[0] + 4, AY + pose.hip[1], AX + frontKnee[0], AY + frontKnee[1], 8.2, KEY_COLORS.secondaryLight, KEY_COLORS.secondaryDark, KEY_COLORS.secondaryHi);
  c.drawCapsule(AX + frontKnee[0], AY + frontKnee[1], AX + pose.frontFoot[0], AY + pose.frontFoot[1] - 6, 7.2, KEY_COLORS.secondaryLight, KEY_COLORS.secondaryDark, KEY_COLORS.secondaryHi);
  drawDiveBoot(c, pose.frontFoot, true);

  // 4. Broad athletic wetsuit torso + harness straps + weight belt
  if (pose.lying) {
    c.drawCapsule(hx, hy, sx, sy, 14, KEY_COLORS.primaryLight, KEY_COLORS.primaryDark, KEY_COLORS.primaryHi);
  } else {
    c.fillPolygon(
      [
        [sx - 22, sy - 4],
        [sx + 22, sy - 4],
        [hx + 15, hy + 5],
        [hx - 15, hy + 5],
      ],
      KEY_COLORS.primaryLight,
    );
    c.fillPolygon(
      [
        [sx - 20, sy - 3],
        [sx + 2, sy - 3],
        [hx - 2, hy + 3],
        [hx - 14, hy + 3],
      ],
      KEY_COLORS.primaryHi,
    );
    // Wetsuit chest panel + harness + weight belt
    c.fillShadedRect(sx - 9, sy + 4, 19, 20, KEY_COLORS.secondaryHi, KEY_COLORS.secondaryLight, KEY_COLORS.secondaryDark, 2);
    c.fillRect(sx - 12, sy - 3, 4, hy - sy + 4, KEY_COLORS.accentLight);
    c.fillRect(sx + 9, sy - 3, 4, hy - sy + 4, KEY_COLORS.accentLight);
    c.fillShadedRect(hx - 16, hy - 3, 33, 7, KEY_COLORS.forgeMetalHi, KEY_COLORS.forgeMetalMid, KEY_COLORS.forgeMetalDark, 1);
  }

  // 5. Head
  drawTideHead(c, pose);

  // 6. Front arm
  drawTideArm(c, [pose.shoulder[0] + 10, pose.shoulder[1] + 2], pose.frontHand, true);

  pose.solidFx?.(c, pose);
  finishCharacterFrame(c);
  pose.frontFx?.(c, pose);
  return c;
}

const TIDE_COMMON: Record<string, { duration: number; poses: TidePose[] }> = {
  idle: {
    duration: 12,
    poses: [
      tp({ hip: [0, -46], shoulder: [2, -82], head: [4, -101] }),
      tp({ hip: [0, -49], shoulder: [2, -85], head: [4, -104], frontHand: [24, -64], backHand: [-21, -61] }),
      tp({ hip: [0, -47], shoulder: [2, -83], head: [4, -102], frontHand: [23, -62], backHand: [-20, -59] }),
      tp({ hip: [0, -44], shoulder: [2, -80], head: [4, -99], frontHand: [21, -58], backHand: [-19, -56] }),
    ],
  },
  walk: {
    duration: 8,
    poses: [
      tp({ frontFoot: [22, 0], backFoot: [-20, -3], frontHand: [26, -62], backHand: [-22, -56] }),
      tp({ hip: [0, -49], shoulder: [2, -85], head: [4, -104], frontFoot: [6, 0], backFoot: [-6, 0] }),
      tp({ frontFoot: [-18, -3], backFoot: [22, 0], frontHand: [-10, -58], backHand: [22, -62] }),
      tp({ hip: [0, -49], shoulder: [2, -85], head: [4, -104], frontFoot: [4, 0], backFoot: [-4, 0] }),
    ],
  },
  run: {
    duration: 6,
    poses: [
      tp({ hip: [4, -44], shoulder: [15, -78], head: [21, -95], frontFoot: [28, -4], backFoot: [-28, -10], frontHand: [32, -62], backHand: [-26, -54], expr: 'fierce' }),
      tp({ hip: [4, -47], shoulder: [15, -81], head: [21, -98], frontFoot: [8, -8], backFoot: [-8, 0], expr: 'fierce' }),
      tp({ hip: [4, -44], shoulder: [15, -78], head: [21, -95], frontFoot: [-26, -10], backFoot: [28, -4], frontHand: [-16, -56], backHand: [30, -62], expr: 'fierce' }),
      tp({ hip: [4, -47], shoulder: [15, -81], head: [21, -98], frontFoot: [-6, 0], backFoot: [8, -8], expr: 'fierce' }),
    ],
  },
  jump: {
    duration: 10,
    poses: [
      tp({ hip: [0, -56], shoulder: [4, -92], head: [6, -110], frontFoot: [16, -24], backFoot: [-14, -18], frontHand: [24, -90], backHand: [-22, -80], expr: 'fierce' }),
      tp({ hip: [0, -52], shoulder: [0, -88], head: [2, -106], frontFoot: [18, -10], backFoot: [-18, -10], frontHand: [28, -68], backHand: [-26, -68] }),
    ],
  },
  punch: {
    duration: 5,
    poses: [
      tp({ hip: [-4, -44], shoulder: [-8, -80], head: [-5, -99], frontHand: [-8, -72], expr: 'fierce' }),
      tp({
        hip: [6, -46], shoulder: [12, -82], head: [14, -101], frontFoot: [24, 0], frontHand: [40, -74], expr: 'fierce',
        frontFx: (c) => drawArcSmear(c, AX + 36, AY - 74, 12, 26, -0.9, 0.35, KEY_COLORS.fxCyan, KEY_COLORS.white),
      }),
      tp({ hip: [-4, -44], shoulder: [-8, -80], head: [-5, -99], backHand: [-26, -72], expr: 'fierce' }),
      tp({
        hip: [8, -46], shoulder: [14, -82], head: [16, -101], frontFoot: [26, 0], frontHand: [-12, -62], backHand: [44, -72], expr: 'fierce',
        frontFx: (c) => {
          c.fillEllipse(AX + 56, AY - 72, 12, 7, KEY_COLORS.fxCyan);
          c.fillEllipse(AX + 58, AY - 72, 6, 4, KEY_COLORS.white);
        },
      }),
      tp({ hip: [-6, -38], shoulder: [-12, -74], head: [-10, -92], frontHand: [-18, -56], expr: 'fierce' }),
      tp({
        hip: [10, -48], shoulder: [18, -84], head: [20, -103], frontFoot: [26, 0], frontHand: [40, -88], expr: 'fierce',
        frontFx: (c) => drawArcSmear(c, AX + 34, AY - 80, 16, 34, -1.1, 0.6, KEY_COLORS.fxCyan, KEY_COLORS.white),
      }),
    ],
  },
  runAttack: {
    duration: 6,
    poses: [
      tp({ hip: [-4, -38], shoulder: [10, -72], head: [16, -89], frontFoot: [14, 0], backFoot: [-26, 0], expr: 'fierce' }),
      tp({
        hip: [12, -44], shoulder: [26, -76], head: [32, -92], frontFoot: [26, -6], backFoot: [-28, -10],
        frontHand: [42, -74], backHand: [-22, -62], expr: 'fierce',
        frontFx: (c) => drawArcSmear(c, AX + 40, AY - 74, 14, 30, -0.9, 0.7, KEY_COLORS.fxCyan, KEY_COLORS.white),
      }),
      tp({ hip: [4, -42], shoulder: [8, -78], head: [10, -97], frontFoot: [22, 0], backFoot: [-18, 0] }),
    ],
  },
  airAttack: {
    duration: 6,
    poses: [
      tp({ hip: [0, -50], shoulder: [-6, -84], head: [-4, -102], frontFoot: [-8, -22], backFoot: [-18, -18], expr: 'fierce' }),
      tp({
        hip: [4, -48], shoulder: [8, -82], head: [10, -100], frontFoot: [28, -22], backFoot: [-18, -22],
        frontHand: [36, -62], expr: 'fierce',
        frontFx: (c) => drawArcSmear(c, AX + 30, AY - 60, 14, 32, -0.9, 0.7, KEY_COLORS.fxCyan, KEY_COLORS.white),
      }),
      tp({ hip: [0, -32], shoulder: [6, -66], head: [8, -84], frontFoot: [20, 0], backFoot: [-20, 0] }),
    ],
  },
  defend: {
    duration: 8,
    poses: [
      tp({ hip: [-6, -36], shoulder: [-4, -70], head: [-2, -88], frontHand: [20, -80], backHand: [14, -68], expr: 'fierce' }),
      tp({
        hip: [-8, -34], shoulder: [-6, -68], head: [-4, -86], frontHand: [22, -82], backHand: [16, -66], expr: 'fierce',
        frontFx: (c) => drawGuardGlint(c, 32),
      }),
    ],
  },
  hurt: {
    duration: 8,
    poses: [
      tp({ hip: [-8, -44], shoulder: [-18, -78], head: [-24, -95], frontHand: [8, -74], backHand: [-28, -80], expr: 'hurt' }),
      tp({ hip: [-12, -42], shoulder: [-24, -74], head: [-30, -92], frontHand: [4, -66], backHand: [-32, -72], expr: 'hurt' }),
    ],
  },
  fall: {
    duration: 10,
    poses: [
      tp({ hip: [-8, -54], shoulder: [-28, -74], head: [-42, -84], frontFoot: [24, -32], backFoot: [12, -22], expr: 'hurt', hideTanks: true }),
      tp({ hip: [0, -18], shoulder: [-28, -24], head: [-44, -30], frontFoot: [38, -10], backFoot: [24, -20], lying: true, expr: 'hurt', hideTanks: true }),
      tp({ hip: [0, -14], shoulder: [-26, -22], head: [-38, -34], frontFoot: [32, 0], backFoot: [18, -18], lying: true, expr: 'hurt', hideTanks: true }),
    ],
  },
  getup: {
    duration: 10,
    poses: [
      tp({ hip: [-4, -24], shoulder: [8, -54], head: [14, -72], frontFoot: [20, 0], backFoot: [-20, 0], frontHand: [22, -20], expr: 'fierce' }),
      tp({ hip: [0, -38], shoulder: [4, -72], head: [6, -91], frontFoot: [18, 0], backFoot: [-18, 0] }),
    ],
  },
  ko: {
    duration: 16,
    poses: [
      tp({
        hip: [10, -18], shoulder: [-18, -20], head: [-36, -24],
        frontFoot: [46, -12], backFoot: [36, -18], frontHand: [-4, -12], backHand: [-22, -34],
        lying: true, expr: 'ko', dizzyStars: true, hideTanks: true,
      }),
      tp({
        hip: [10, -18], shoulder: [-18, -20], head: [-36, -24],
        frontFoot: [46, -12], backFoot: [36, -18], frontHand: [-4, -12], backHand: [-22, -34],
        lying: true, expr: 'ko', dizzyStars: true, hideTanks: true,
        frontFx: (c) => {
          c.fillCircle(AX - 28, AY - 52, 3.5, KEY_COLORS.fxCyan);
          c.fillCircle(AX - 44, AY - 46, 3, KEY_COLORS.white);
        },
      }),
    ],
  },
};

const TIDE_SPECIALS: Record<number, TidePose[]> = {
  // 0 錨鍊鉤: hurling steel anchor & chain links forward!
  0: [
    tp({
      hip: [-6, -44], shoulder: [-10, -78], head: [-8, -97], frontHand: [-12, -84], expr: 'fierce',
      solidFx: (c) => drawAnchor(c, AX - 22, AY - 88),
    }),
    tp({
      hip: [8, -44], shoulder: [16, -78], head: [18, -97], frontFoot: [26, 0], frontHand: [30, -74], expr: 'fierce',
      solidFx: (c) => {
        // Chain links + heavy steel anchor!
        for (let cx = 34; cx <= 52; cx += 6) {
          c.fillCircle(AX + cx, AY - 74, 3, KEY_COLORS.forgeMetalMid);
          c.fillCircle(AX + cx, AY - 74, 1.2, KEY_COLORS.forgeOutline);
        }
        drawAnchor(c, AX + 60, AY - 74);
      },
    }),
    tp({ hip: [2, -46], shoulder: [4, -82], head: [6, -101] }),
  ],

  // 1 氣泡牢: releasing a big shimmering cyan trapping bubble!
  1: [
    tp({ hip: [-4, -46], shoulder: [-4, -82], head: [-2, -101], frontHand: [12, -78], backHand: [4, -72], expr: 'fierce' }),
    tp({
      hip: [6, -46], shoulder: [12, -80], head: [14, -99], frontFoot: [22, 0], frontHand: [30, -76], backHand: [24, -68], expr: 'fierce',
      frontFx: (c) => {
        c.drawArc(AX + 54, AY - 74, 14, 19, 0, Math.PI * 2, KEY_COLORS.fxCyan);
        c.fillCircle(AX + 47, AY - 81, 4, KEY_COLORS.white);
        c.fillCircle(AX + 64, AY - 62, 3, KEY_COLORS.fxCyan);
      },
    }),
    tp({ hip: [2, -46], shoulder: [4, -82], head: [6, -101] }),
  ],

  // 2 浪頭撞: charging forward wrapped in a foaming blue-white wave crest!
  2: [
    tp({ hip: [-10, -34], shoulder: [6, -66], head: [14, -82], frontFoot: [14, 0], backFoot: [-28, 0], expr: 'fierce' }),
    tp({
      hip: [14, -40], shoulder: [30, -70], head: [34, -86], frontFoot: [32, -6], backFoot: [-32, -10],
      frontHand: [28, -64], backHand: [-26, -58], expr: 'fierce',
      frontFx: (c) => {
        drawArcSmear(c, AX + 28, AY - 64, 22, 40, -1.1, 1.0, KEY_COLORS.fxCyan, KEY_COLORS.white);
        c.fillCircle(AX + 56, AY - 92, 6, KEY_COLORS.white);
        c.fillCircle(AX + 62, AY - 44, 5, KEY_COLORS.fxCyan);
      },
    }),
    tp({ hip: [4, -42], shoulder: [8, -78], head: [10, -97] }),
  ],

  // 3 深潛突襲: submerged crouch -> erupting upward out of a splashing water geyser!
  3: [
    tp({
      hip: [0, -24], shoulder: [4, -52], head: [6, -68], frontFoot: [18, 0], backFoot: [-18, 0], expr: 'fierce',
      frontFx: (c) => c.fillEllipse(AX, AY - 6, 32, 8, KEY_COLORS.fxCyan),
    }),
    tp({
      hip: [4, -56], shoulder: [10, -92], head: [12, -110], frontFoot: [20, -22], backFoot: [-16, -16],
      frontHand: [26, -104], backHand: [-20, -82], expr: 'fierce',
      frontFx: (c) => {
        // Tall erupting water geyser splash!
        c.fillRect(AX - 24, AY - 52, 48, 46, KEY_COLORS.fxCyan);
        c.fillRect(AX - 14, AY - 62, 28, 56, KEY_COLORS.white);
        c.fillCircle(AX - 30, AY - 66, 6, KEY_COLORS.fxCyan);
        c.fillCircle(AX + 32, AY - 70, 6, KEY_COLORS.white);
      },
    }),
    tp({ hip: [2, -46], shoulder: [4, -82], head: [6, -101] }),
  ],

  // 4 水壓炮: bracing pressurized nozzle firing a thick white-cyan water jet!
  4: [
    tp({ hip: [-8, -42], shoulder: [-10, -76], head: [-8, -95], frontHand: [4, -72], backHand: [-10, -66], expr: 'fierce' }),
    tp({
      hip: [-4, -42], shoulder: [2, -76], head: [4, -95], frontFoot: [22, 0], backFoot: [-24, 0],
      frontHand: [28, -72], backHand: [18, -64], expr: 'fierce',
      solidFx: (c) => {
        c.fillShadedRect(AX + 22, AY - 78, 16, 12, KEY_COLORS.forgeMetalHi, KEY_COLORS.forgeMetalMid, KEY_COLORS.forgeMetalDark, 1);
      },
      frontFx: (c) => {
        c.fillRect(AX + 38, AY - 84, 36, 24, KEY_COLORS.fxCyan);
        c.fillRect(AX + 38, AY - 78, 36, 12, KEY_COLORS.white);
      },
    }),
    tp({ hip: [0, -46], shoulder: [2, -82], head: [4, -101] }),
  ],

  // 5 漩渦摔: wide grappling embrace -> swirling whirlpool overhead throw!
  5: [
    tp({ hip: [-4, -42], shoulder: [4, -76], head: [6, -95], frontHand: [32, -78], backHand: [24, -64], expr: 'fierce' }),
    tp({
      hip: [0, -48], shoulder: [0, -84], head: [2, -103], frontFoot: [22, 0], backFoot: [-22, 0],
      frontHand: [26, -104], backHand: [-24, -96], expr: 'fierce',
      frontFx: (c) => {
        // Swirling whirlpool vortex rings!
        c.drawArc(AX, AY - 68, 34, 42, -0.4, 2.2, KEY_COLORS.fxCyan);
        c.drawArc(AX, AY - 68, 28, 34, 2.6, 5.2, KEY_COLORS.white);
        c.fillEllipse(AX, AY - 10, 36, 8, KEY_COLORS.fxCyan);
      },
    }),
    tp({ hip: [2, -46], shoulder: [4, -82], head: [6, -101] }),
  ],
};

export function generateTideSheet(outDir: string): void {
  const rows = ACTION_ORDER.map((name) => {
    if (name.startsWith('special')) {
      const slot = Number(name.slice('special'.length));
      return {
        name,
        duration: 8,
        frames: TIDE_SPECIALS[slot]!.map((pose) => drawTideFrame(pose)),
      };
    }
    const spec = TIDE_COMMON[name]!;
    return {
      name,
      duration: spec.duration,
      frames: spec.poses.map((pose) => drawTideFrame(pose)),
    };
  });
  packCharacterSheet160('tide', rows, outDir);
}
