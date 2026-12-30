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
 * 1: 風鈴（快遞員）— Tall, agile, slim silhouette; courier visor cap + flowing ponytail,
 * sporty jacket, crossbody leather messenger bag with golden delivery bell, sneakers,
 * kick-focused attacks & delivery parcel/wind-blade specials.
 */
type ChimePose = {
  hip: Vec2;
  shoulder: Vec2;
  head: Vec2;
  frontFoot: Vec2;
  backFoot: Vec2;
  frontHand: Vec2;
  backHand: Vec2;
  ponyDy?: number;
  expr?: Expression;
  lying?: boolean;
  dizzyStars?: boolean;
  hideBag?: boolean;
  backFx?: (c: PixelCanvas, p: ChimePose) => void;
  solidFx?: (c: PixelCanvas, p: ChimePose) => void;
  frontFx?: (c: PixelCanvas, p: ChimePose) => void;
};

function cp(p: Partial<ChimePose>): ChimePose {
  return {
    hip: p.hip ?? [0, -52],
    shoulder: p.shoulder ?? [2, -88],
    head: p.head ?? [4, -106],
    frontFoot: p.frontFoot ?? [14, 0],
    backFoot: p.backFoot ?? [-14, 0],
    frontHand: p.frontHand ?? [20, -68],
    backHand: p.backHand ?? [-16, -64],
    ponyDy: p.ponyDy ?? 0,
    expr: p.expr ?? 'neutral',
    lying: p.lying ?? false,
    dizzyStars: p.dizzyStars ?? false,
    hideBag: p.hideBag ?? false,
    backFx: p.backFx,
    solidFx: p.solidFx,
    frontFx: p.frontFx,
  };
}

function drawSneaker(c: PixelCanvas, foot: Vec2, isFront: boolean): void {
  const fx = AX + foot[0];
  const fy = AY + foot[1];
  const hi = isFront ? KEY_COLORS.accentHi : KEY_COLORS.accentLight;
  const mid = isFront ? KEY_COLORS.accentLight : KEY_COLORS.accentDark;
  c.fillShadedRect(fx - 7, fy - 9, 17, 7, hi, mid, KEY_COLORS.accentDark, 1);
  // Crisp white sneaker sole + stripe
  c.fillRect(fx - 8, fy - 3, 19, 3, KEY_COLORS.white);
  c.fillRect(fx + 2, fy - 7, 4, 2, KEY_COLORS.white);
}

function drawSlimArm(
  c: PixelCanvas,
  shoulder: Vec2,
  hand: Vec2,
  isFront: boolean,
): void {
  const sx = AX + shoulder[0];
  const sy = AY + shoulder[1];
  const hx = AX + hand[0];
  const hy = AY + hand[1];
  const el = solveElbow(shoulder, hand, -4);
  const ex = AX + el[0];
  const ey = AY + el[1];

  const priMid = isFront ? KEY_COLORS.primaryLight : KEY_COLORS.primaryDark;
  const priHi = isFront ? KEY_COLORS.primaryHi : undefined;
  const skinMid = isFront ? KEY_COLORS.forgeSkinMid : KEY_COLORS.forgeSkinDark;
  const skinHi = isFront ? KEY_COLORS.forgeSkinHi : KEY_COLORS.forgeSkinMid;

  // Sleek windbreaker sleeve + bare forearm + fingerless glove
  c.drawCapsule(sx, sy, ex, ey, 5.2, priMid, KEY_COLORS.primaryDark, priHi);
  c.drawCapsule(ex, ey, hx, hy, 4.4, skinMid, KEY_COLORS.forgeSkinDark, skinHi);
  c.fillShadedEllipse(hx, hy, 5.2, 4.8, KEY_COLORS.accentHi, KEY_COLORS.accentLight, KEY_COLORS.accentDark);
}

function drawChimeHead(c: PixelCanvas, pose: ChimePose): void {
  const cx = AX + pose.head[0];
  const cy = AY + pose.head[1];
  const pdy = pose.ponyDy ?? 0;

  // Long flowing ponytail streaming behind cap!
  c.drawCapsule(cx - 10, cy - 6, cx - 26, cy + 4 + pdy, 5.2, KEY_COLORS.hairLight, KEY_COLORS.hairDark, KEY_COLORS.hairHi);
  c.drawCapsule(cx - 24, cy + 3 + pdy, cx - 34, cy + 12 + pdy * 1.2, 3.6, KEY_COLORS.hairLight, KEY_COLORS.hairDark);
  // Hair tie ring
  c.fillCircle(cx - 11, cy - 5, 3, KEY_COLORS.accentLight);

  // Slender neck & head
  c.fillShadedRect(cx - 4, cy + 9, 8, 9, KEY_COLORS.forgeSkinHi, KEY_COLORS.forgeSkinMid, KEY_COLORS.forgeSkinDark, 1);
  c.fillShadedEllipse(cx, cy, 12, 13, KEY_COLORS.forgeSkinHi, KEY_COLORS.forgeSkinMid, KEY_COLORS.forgeSkinDark);

  // Hair bangs
  c.fillShadedEllipse(cx - 2, cy - 7, 12, 6, KEY_COLORS.hairHi, KEY_COLORS.hairLight, KEY_COLORS.hairDark);
  c.fillPolygon(
    [
      [cx - 12, cy - 6],
      [cx - 10, cy + 5],
      [cx - 5, cy - 2],
    ],
    KEY_COLORS.hairDark,
  );

  // Courier visor cap (accent 3-tone with forward brim!)
  c.fillShadedEllipse(cx - 1, cy - 11, 13, 6.5, KEY_COLORS.accentHi, KEY_COLORS.accentLight, KEY_COLORS.accentDark);
  c.fillShadedRect(cx + 2, cy - 10, 17, 4, KEY_COLORS.accentHi, KEY_COLORS.accentLight, KEY_COLORS.accentDark, 1);
  // Tiny emblem dot on cap
  c.fillRect(cx + 4, cy - 14, 4, 3, KEY_COLORS.forgeFxBright);

  drawFaceFeatures(c, cx, cy, pose.expr ?? 'neutral', { eyeY: -2, mouthY: 6 });

  if (pose.dizzyStars) {
    drawDizzyStars(c, cx, cy);
  }
}

function drawChimeFrame(pose: ChimePose): PixelCanvas {
  const c = new PixelCanvas(FRAME_SIZE_160, FRAME_SIZE_160);
  pose.backFx?.(c, pose);

  // 1. Back leg (long & slender!)
  const backKnee = solveKnee(pose.hip, pose.backFoot, pose.lying ? 0 : 7);
  c.drawCapsule(
    AX + pose.hip[0] - 2,
    AY + pose.hip[1],
    AX + backKnee[0],
    AY + backKnee[1],
    5.6,
    KEY_COLORS.secondaryDark,
  );
  c.drawCapsule(
    AX + backKnee[0],
    AY + backKnee[1],
    AX + pose.backFoot[0],
    AY + pose.backFoot[1] - 5,
    4.8,
    KEY_COLORS.secondaryDark,
  );
  drawSneaker(c, pose.backFoot, false);

  // 2. Back arm
  drawSlimArm(c, [pose.shoulder[0] - 6, pose.shoulder[1] + 2], pose.backHand, false);

  // 3. Front leg
  const frontKnee = solveKnee(pose.hip, pose.frontFoot, pose.lying ? 0 : 8);
  c.drawCapsule(
    AX + pose.hip[0] + 2,
    AY + pose.hip[1],
    AX + frontKnee[0],
    AY + frontKnee[1],
    6.0,
    KEY_COLORS.secondaryLight,
    KEY_COLORS.secondaryDark,
    KEY_COLORS.secondaryHi,
  );
  c.drawCapsule(
    AX + frontKnee[0],
    AY + frontKnee[1],
    AX + pose.frontFoot[0],
    AY + pose.frontFoot[1] - 5,
    5.1,
    KEY_COLORS.secondaryLight,
    KEY_COLORS.secondaryDark,
    KEY_COLORS.secondaryHi,
  );
  drawSneaker(c, pose.frontFoot, true);

  // 4. Slim athletic courier jacket torso
  const hx = AX + pose.hip[0];
  const hy = AY + pose.hip[1];
  const sx = AX + pose.shoulder[0];
  const sy = AY + pose.shoulder[1];
  if (pose.lying) {
    c.drawCapsule(hx, hy, sx, sy, 10, KEY_COLORS.primaryLight, KEY_COLORS.primaryDark, KEY_COLORS.primaryHi);
  } else {
    c.fillPolygon(
      [
        [sx - 14, sy - 2],
        [sx + 14, sy - 2],
        [hx + 11, hy + 5],
        [hx - 11, hy + 5],
      ],
      KEY_COLORS.primaryLight,
    );
    c.fillPolygon(
      [
        [sx - 13, sy - 1],
        [sx + 1, sy - 1],
        [hx - 1, hy + 3],
        [hx - 10, hy + 3],
      ],
      KEY_COLORS.primaryHi,
    );
    c.fillPolygon(
      [
        [sx + 6, sy - 1],
        [sx + 14, sy - 1],
        [hx + 11, hy + 5],
        [hx + 4, hy + 5],
      ],
      KEY_COLORS.primaryDark,
    );
    // White sporty chest stripe + zipper
    c.fillRect(sx - 11, sy + 7, 22, 4, KEY_COLORS.white);
    c.fillRect(sx + 1, sy - 1, 2, hy - sy + 4, KEY_COLORS.primaryDark);

    // Crossbody courier messenger bag + golden bell!
    if (!pose.hideBag) {
      c.drawCapsule(sx + 10, sy - 1, hx - 12, hy + 2, 2.2, KEY_COLORS.leatherDark);
      c.fillShadedRect(hx - 22, hy - 6, 17, 15, KEY_COLORS.leatherHi, KEY_COLORS.leatherMid, KEY_COLORS.leatherDark, 2);
      c.fillRect(hx - 21, hy - 5, 15, 5, KEY_COLORS.accentLight);
      // Iconic golden delivery bell hanging from bag!
      c.fillCircle(hx - 13, hy + 11, 4, KEY_COLORS.forgeFxBright);
      c.fillCircle(hx - 14, hy + 10, 1.5, KEY_COLORS.white);
    }
  }

  // 5. Head
  drawChimeHead(c, pose);

  // 6. Front arm
  drawSlimArm(c, [pose.shoulder[0] + 5, pose.shoulder[1] + 2], pose.frontHand, true);

  // 7. Solid props
  pose.solidFx?.(c, pose);

  finishCharacterFrame(c);

  // 8. Luminous energy FX
  pose.frontFx?.(c, pose);
  return c;
}

const CHIME_COMMON: Record<string, { duration: number; poses: ChimePose[] }> = {
  idle: {
    duration: 11,
    poses: [
      cp({ hip: [0, -52], shoulder: [2, -88], head: [4, -106], ponyDy: 0 }),
      cp({ hip: [0, -55], shoulder: [2, -91], head: [4, -109], frontHand: [21, -71], backHand: [-17, -67], ponyDy: -3 }),
      cp({ hip: [0, -53], shoulder: [2, -89], head: [4, -107], frontHand: [20, -69], backHand: [-16, -65], ponyDy: 1 }),
      cp({ hip: [0, -50], shoulder: [2, -86], head: [4, -104], frontHand: [19, -66], backHand: [-15, -63], ponyDy: 4 }),
    ],
  },
  walk: {
    duration: 7,
    poses: [
      cp({ frontFoot: [22, 0], backFoot: [-20, -4], frontHand: [24, -68], backHand: [-22, -62], ponyDy: 2 }),
      cp({ hip: [0, -55], shoulder: [2, -91], head: [4, -109], frontFoot: [5, 0], backFoot: [-5, 0], ponyDy: -1 }),
      cp({ frontFoot: [-20, -4], backFoot: [22, 0], frontHand: [-14, -64], backHand: [22, -68], ponyDy: 3 }),
      cp({ hip: [0, -55], shoulder: [2, -91], head: [4, -109], frontFoot: [4, 0], backFoot: [-4, 0], ponyDy: 0 }),
    ],
  },
  run: {
    duration: 5,
    poses: [
      cp({
        hip: [4, -48], shoulder: [18, -82], head: [25, -98],
        frontFoot: [30, -5], backFoot: [-30, -14],
        frontHand: [32, -68], backHand: [-26, -60], ponyDy: -6, expr: 'fierce',
      }),
      cp({
        hip: [4, -52], shoulder: [18, -86], head: [25, -102],
        frontFoot: [8, -10], backFoot: [-8, 0],
        frontHand: [20, -66], backHand: [-12, -64], ponyDy: -3, expr: 'fierce',
      }),
      cp({
        hip: [4, -48], shoulder: [18, -82], head: [25, -98],
        frontFoot: [-28, -14], backFoot: [30, -5],
        frontHand: [-20, -62], backHand: [30, -68], ponyDy: -7, expr: 'fierce',
      }),
      cp({
        hip: [4, -52], shoulder: [18, -86], head: [25, -102],
        frontFoot: [-6, 0], backFoot: [8, -10],
        frontHand: [12, -66], backHand: [6, -64], ponyDy: -2, expr: 'fierce',
      }),
    ],
  },
  jump: {
    duration: 10,
    poses: [
      cp({
        hip: [0, -64], shoulder: [4, -100], head: [6, -116],
        frontFoot: [16, -28], backFoot: [-14, -22],
        frontHand: [24, -96], backHand: [-20, -84], ponyDy: 8, expr: 'fierce',
      }),
      cp({
        hip: [0, -58], shoulder: [0, -94], head: [2, -112],
        frontFoot: [18, -12], backFoot: [-18, -12],
        frontHand: [26, -74], backHand: [-24, -74], ponyDy: -8,
      }),
    ],
  },
  punch: {
    duration: 5,
    poses: [
      // jab1: snappy front snap-kick windup -> kick!
      cp({ hip: [-4, -50], shoulder: [-8, -86], head: [-5, -104], frontFoot: [4, -22], backFoot: [-14, 0], expr: 'fierce' }),
      cp({
        hip: [4, -52], shoulder: [-6, -86], head: [-2, -104],
        frontFoot: [46, -56], backFoot: [-14, 0], frontHand: [22, -76], backHand: [-22, -68], expr: 'fierce',
        frontFx: (c) => drawArcSmear(c, AX + 10, AY - 52, 24, 42, -0.6, 0.35, KEY_COLORS.fxCyan, KEY_COLORS.white),
      }),
      // jab2: reverse high kick windup -> high kick!
      cp({ hip: [-3, -52], shoulder: [-8, -88], head: [-6, -106], frontFoot: [14, 0], backFoot: [-16, -24], expr: 'fierce' }),
      cp({
        hip: [5, -52], shoulder: [-10, -84], head: [-8, -102],
        frontFoot: [10, 0], backFoot: [48, -76], frontHand: [-18, -70], backHand: [24, -72], expr: 'fierce',
        frontFx: (c) => drawArcSmear(c, AX + 12, AY - 58, 26, 44, -0.95, 0.05, KEY_COLORS.fxGlow, KEY_COLORS.forgeFxBright),
      }),
      // jab3: coiled axe-kick windup -> booming overhead heel drop!
      cp({ hip: [-4, -56], shoulder: [-10, -90], head: [-8, -108], frontFoot: [18, -96], backFoot: [-10, 0], expr: 'fierce' }),
      cp({
        hip: [6, -48], shoulder: [10, -82], head: [12, -100],
        frontFoot: [48, -32], backFoot: [-16, 0], frontHand: [-18, -76], backHand: [-24, -66], expr: 'fierce',
        frontFx: (c) => drawArcSmear(c, AX + 14, AY - 56, 24, 46, -1.25, 0.45, KEY_COLORS.fxGlow, KEY_COLORS.forgeFxBright),
      }),
    ],
  },
  runAttack: {
    duration: 6,
    poses: [
      cp({ hip: [-2, -44], shoulder: [12, -76], head: [18, -92], frontFoot: [12, 0], backFoot: [-24, 0], expr: 'fierce' }),
      cp({
        hip: [8, -50], shoulder: [-8, -78], head: [-6, -95],
        frontFoot: [48, -48], backFoot: [-22, -26], frontHand: [18, -76], backHand: [-24, -66],
        expr: 'fierce', ponyDy: -8,
        backFx: (c) => {
          c.fillRect(AX - 56, AY - 84, 30, 4, KEY_COLORS.white);
          c.fillRect(AX - 60, AY - 64, 34, 4, KEY_COLORS.fxCyan);
        },
        frontFx: (c) => {
          c.fillEllipse(AX + 54, AY - 48, 12, 8, KEY_COLORS.fxCyan);
          c.fillEllipse(AX + 56, AY - 48, 6, 4, KEY_COLORS.white);
        },
      }),
      cp({ hip: [4, -46], shoulder: [8, -82], head: [10, -100], frontFoot: [20, 0], backFoot: [-16, 0] }),
    ],
  },
  airAttack: {
    duration: 6,
    poses: [
      cp({ hip: [0, -56], shoulder: [-6, -90], head: [-4, -106], frontFoot: [-8, -32], backFoot: [-18, -26], expr: 'fierce' }),
      cp({
        hip: [4, -52], shoulder: [-8, -84], head: [-6, -100],
        frontFoot: [44, -36], backFoot: [-20, -30], frontHand: [20, -78], backHand: [-20, -74], expr: 'fierce',
        frontFx: (c) => drawArcSmear(c, AX + 12, AY - 52, 22, 40, -0.5, 0.55, KEY_COLORS.fxCyan, KEY_COLORS.white),
      }),
      cp({ hip: [0, -36], shoulder: [8, -70], head: [12, -88], frontFoot: [18, 0], backFoot: [-18, 0] }),
    ],
  },
  defend: {
    duration: 8,
    poses: [
      cp({ hip: [-6, -42], shoulder: [-4, -76], head: [-2, -94], frontFoot: [16, 0], backFoot: [-18, 0], frontHand: [18, -84], backHand: [12, -72], expr: 'fierce' }),
      cp({
        hip: [-8, -40], shoulder: [-6, -74], head: [-4, -92],
        frontFoot: [18, 0], backFoot: [-20, 0], frontHand: [22, -86], backHand: [16, -70], expr: 'fierce',
        frontFx: (c) => drawGuardGlint(c, 30),
      }),
    ],
  },
  hurt: {
    duration: 8,
    poses: [
      cp({ hip: [-8, -50], shoulder: [-18, -84], head: [-24, -100], frontHand: [8, -78], backHand: [-26, -86], expr: 'hurt', ponyDy: -6 }),
      cp({ hip: [-12, -48], shoulder: [-24, -80], head: [-30, -96], frontHand: [4, -72], backHand: [-30, -78], expr: 'hurt', ponyDy: -9 }),
    ],
  },
  fall: {
    duration: 10,
    poses: [
      cp({ hip: [-6, -58], shoulder: [-26, -78], head: [-38, -88], frontFoot: [24, -36], backFoot: [12, -26], expr: 'hurt' }),
      cp({ hip: [2, -16], shoulder: [-22, -22], head: [-34, -28], frontFoot: [38, -8], backFoot: [24, -18], lying: true, expr: 'hurt' }),
      cp({ hip: [0, -12], shoulder: [-24, -20], head: [-36, -32], frontFoot: [32, 0], backFoot: [18, -16], lying: true, expr: 'hurt' }),
    ],
  },
  getup: {
    duration: 10,
    poses: [
      cp({ hip: [-4, -28], shoulder: [8, -58], head: [14, -76], frontFoot: [18, 0], backFoot: [-18, 0], frontHand: [20, -22], expr: 'fierce' }),
      cp({ hip: [0, -44], shoulder: [4, -78], head: [6, -96], frontFoot: [16, 0], backFoot: [-16, 0] }),
    ],
  },
  ko: {
    duration: 16,
    poses: [
      cp({
        hip: [10, -14], shoulder: [-18, -16], head: [-36, -20],
        frontFoot: [46, -10], backFoot: [36, -16], frontHand: [-4, -10], backHand: [-22, -30],
        lying: true, expr: 'ko', dizzyStars: true, hideBag: true,
      }),
      cp({
        hip: [10, -14], shoulder: [-18, -16], head: [-36, -20],
        frontFoot: [46, -10], backFoot: [36, -16], frontHand: [-4, -10], backHand: [-22, -30],
        lying: true, expr: 'ko', dizzyStars: true, hideBag: true,
        frontFx: (c) => {
          c.fillCircle(AX - 26, AY - 48, 3.5, KEY_COLORS.forgeFxBright);
          c.fillCircle(AX - 42, AY - 42, 3, KEY_COLORS.fxGlow);
        },
      }),
    ],
  },
};

const CHIME_SPECIALS: Record<number, ChimePose[]> = {
  // 0 迴旋踢: coiled spin -> full 360 horizontal spinning kick with cyan-gold ring!
  0: [
    cp({ hip: [-4, -48], shoulder: [-12, -82], head: [-10, -100], frontFoot: [8, -18], backFoot: [-14, 0], expr: 'fierce' }),
    cp({
      hip: [0, -56], shoulder: [-14, -84], head: [-12, -102],
      frontFoot: [50, -56], backFoot: [-10, 0], frontHand: [-26, -78], backHand: [26, -74], expr: 'fierce',
      frontFx: (c) => {
        drawArcSmear(c, AX, AY - 56, 32, 52, -0.7, 0.7, KEY_COLORS.fxCyan, KEY_COLORS.white);
        drawArcSmear(c, AX, AY - 56, 28, 44, 2.4, 3.8, KEY_COLORS.fxGlow, KEY_COLORS.forgeFxBright);
      },
    }),
    cp({ hip: [2, -50], shoulder: [4, -86], head: [6, -104], frontFoot: [20, 0], backFoot: [-16, 0] }),
  ],

  // 1 急件衝刺: sprinter starting block -> blazing supersonic dash!
  1: [
    cp({ hip: [-10, -34], shoulder: [6, -64], head: [14, -80], frontFoot: [16, 0], backFoot: [-28, 0], frontHand: [22, -14], expr: 'fierce' }),
    cp({
      hip: [16, -48], shoulder: [34, -76], head: [40, -92],
      frontFoot: [36, -8], backFoot: [-36, -16], frontHand: [44, -68], backHand: [-30, -68],
      expr: 'fierce', ponyDy: -10,
      backFx: (c) => {
        c.fillRect(AX - 64, AY - 92, 40, 5, KEY_COLORS.white);
        c.fillRect(AX - 68, AY - 70, 44, 6, KEY_COLORS.fxCyan);
        c.fillRect(AX - 56, AY - 48, 34, 5, KEY_COLORS.forgeFxBright);
      },
      frontFx: (c) => {
        c.fillEllipse(AX + 54, AY - 70, 14, 22, KEY_COLORS.fxCyan);
        c.fillEllipse(AX + 56, AY - 70, 8, 14, KEY_COLORS.white);
      },
    }),
    cp({ hip: [6, -46], shoulder: [10, -82], head: [12, -100], frontFoot: [24, 0], backFoot: [-16, 0] }),
  ],

  // 2 紙箱飛擲: hoisting taped cardboard delivery box overhead -> hurling it forward!
  2: [
    cp({
      hip: [-4, -48], shoulder: [-6, -84], head: [-4, -102],
      frontHand: [8, -110], backHand: [-10, -108], expr: 'fierce',
      solidFx: (c) => {
        c.fillShadedRect(AX - 16, AY - 134, 32, 26, KEY_COLORS.woodHi, KEY_COLORS.woodMid, KEY_COLORS.woodDark, 2);
        c.fillRect(AX - 2, AY - 134, 5, 26, KEY_COLORS.forgeFxBright);
      },
    }),
    cp({
      hip: [8, -48], shoulder: [18, -82], head: [20, -100],
      frontFoot: [24, 0], backFoot: [-20, 0], frontHand: [36, -80], backHand: [-18, -70], expr: 'fierce',
      solidFx: (c) => {
        c.fillShadedRect(AX + 38, AY - 94, 28, 24, KEY_COLORS.woodHi, KEY_COLORS.woodMid, KEY_COLORS.woodDark, 2);
        c.fillRect(AX + 50, AY - 94, 5, 24, KEY_COLORS.forgeFxBright);
        c.fillRect(AX + 40, AY - 84, 24, 3, KEY_COLORS.woodDark);
      },
      frontFx: (c) => {
        c.fillRect(AX + 22, AY - 88, 12, 3, KEY_COLORS.white);
        c.fillRect(AX + 20, AY - 78, 14, 3, KEY_COLORS.forgeFxBright);
      },
    }),
    cp({ hip: [2, -50], shoulder: [4, -86], head: [6, -104], frontHand: [26, -70] }),
  ],

  // 3 鈴風刃: raising golden bell -> ringing twin crescent wind blades!
  3: [
    cp({
      hip: [-4, -50], shoulder: [-6, -86], head: [-4, -104],
      frontHand: [18, -98], backHand: [-16, -68], expr: 'fierce',
      solidFx: (c) => {
        c.fillCircle(AX + 22, AY - 104, 7, KEY_COLORS.forgeFxBright);
        c.fillCircle(AX + 20, AY - 106, 2.5, KEY_COLORS.white);
      },
    }),
    cp({
      hip: [6, -50], shoulder: [14, -84], head: [16, -102],
      frontFoot: [22, 0], backFoot: [-18, 0], frontHand: [32, -74], backHand: [-16, -66], expr: 'fierce',
      frontFx: (c) => {
        drawArcSmear(c, AX + 36, AY - 76, 18, 30, -1.0, 0.9, KEY_COLORS.fxCyan, KEY_COLORS.white);
        drawArcSmear(c, AX + 24, AY - 68, 12, 22, -0.9, 0.8, KEY_COLORS.fxGreen, KEY_COLORS.fxCyan);
      },
    }),
    cp({ hip: [2, -50], shoulder: [4, -86], head: [6, -104] }),
  ],

  // 4 二段跳踢: crouched launch -> soaring aerial double-kick!
  4: [
    cp({ hip: [-4, -36], shoulder: [4, -70], head: [8, -88], frontFoot: [16, 0], backFoot: [-16, 0], expr: 'fierce' }),
    cp({
      hip: [6, -72], shoulder: [-4, -104], head: [-2, -120],
      frontFoot: [48, -76], backFoot: [26, -52], frontHand: [-22, -96], backHand: [22, -98], expr: 'fierce',
      frontFx: (c) => {
        drawArcSmear(c, AX + 18, AY - 74, 20, 38, -0.9, 0.3, KEY_COLORS.fxCyan, KEY_COLORS.white);
        drawArcSmear(c, AX + 12, AY - 58, 16, 30, -0.5, 0.6, KEY_COLORS.fxGlow, KEY_COLORS.forgeFxBright);
      },
    }),
    cp({ hip: [2, -40], shoulder: [8, -74], head: [10, -92], frontFoot: [20, 0], backFoot: [-16, 0] }),
  ],

  // 5 限時連踢: balanced crane stance -> rapid 4-afterimage kick flurry!
  5: [
    cp({ hip: [-4, -52], shoulder: [-6, -88], head: [-4, -106], frontFoot: [10, -34], backFoot: [-12, 0], expr: 'fierce' }),
    cp({
      hip: [4, -52], shoulder: [-10, -84], head: [-8, -102],
      frontFoot: [44, -64], backFoot: [-14, 0], frontHand: [-22, -76], backHand: [20, -76], expr: 'fierce',
      frontFx: (c) => {
        const kicks: readonly [number, number][] = [
          [56, -88],
          [64, -70],
          [62, -52],
          [54, -36],
        ];
        for (const [kx, ky] of kicks) {
          c.drawCapsule(AX + 22, AY + ky + 3, AX + kx, AY + ky, 4.5, KEY_COLORS.fxCyan, undefined, KEY_COLORS.white);
          c.fillShadedEllipse(AX + kx + 4, AY + ky, 7, 5, KEY_COLORS.accentHi, KEY_COLORS.accentLight, KEY_COLORS.accentDark);
        }
      },
    }),
    cp({ hip: [2, -50], shoulder: [4, -86], head: [6, -104] }),
  ],
};

export function generateChimeSheet(outDir: string): void {
  const rows = ACTION_ORDER.map((name) => {
    if (name.startsWith('special')) {
      const slot = Number(name.slice('special'.length));
      return {
        name,
        duration: 8,
        frames: CHIME_SPECIALS[slot]!.map((pose) => drawChimeFrame(pose)),
      };
    }
    const spec = CHIME_COMMON[name]!;
    return {
      name,
      duration: spec.duration,
      frames: spec.poses.map((pose) => drawChimeFrame(pose)),
    };
  });
  packCharacterSheet160('chime', rows, outDir);
}
