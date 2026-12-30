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
 * 2: 炭叔（烤攤主）— Jolly stout round belly silhouette, knotted hachimaki headband,
 * fluffy vendor towel draped over shoulder, sleeveless grill vest + dark apron, bushy mustache,
 * wooden bamboo fan & sizzling BBQ grill specials.
 */
type EmberPose = {
  hip: Vec2;
  shoulder: Vec2;
  head: Vec2;
  frontFoot: Vec2;
  backFoot: Vec2;
  frontHand: Vec2;
  backHand: Vec2;
  bandDy?: number;
  expr?: Expression;
  lying?: boolean;
  dizzyStars?: boolean;
  hideFan?: boolean;
  fanAngle?: number;
  backFx?: (c: PixelCanvas, p: EmberPose) => void;
  solidFx?: (c: PixelCanvas, p: EmberPose) => void;
  frontFx?: (c: PixelCanvas, p: EmberPose) => void;
};

function ep(p: Partial<EmberPose>): EmberPose {
  return {
    hip: p.hip ?? [0, -40],
    shoulder: p.shoulder ?? [2, -76],
    head: p.head ?? [4, -95],
    frontFoot: p.frontFoot ?? [16, 0],
    backFoot: p.backFoot ?? [-16, 0],
    frontHand: p.frontHand ?? [26, -54],
    backHand: p.backHand ?? [-24, -52],
    bandDy: p.bandDy ?? 0,
    expr: p.expr ?? 'neutral',
    lying: p.lying ?? false,
    dizzyStars: p.dizzyStars ?? false,
    hideFan: p.hideFan ?? false,
    fanAngle: p.fanAngle ?? -0.5,
    backFx: p.backFx,
    solidFx: p.solidFx,
    frontFx: p.frontFx,
  };
}

function drawClog(c: PixelCanvas, foot: Vec2, isFront: boolean): void {
  const fx = AX + foot[0];
  const fy = AY + foot[1];
  c.fillShadedRect(
    fx - 9,
    fy - 9,
    20,
    7,
    isFront ? KEY_COLORS.woodHi : KEY_COLORS.woodMid,
    KEY_COLORS.woodMid,
    KEY_COLORS.woodDark,
    1,
  );
  c.fillRect(fx - 4, fy - 11, 10, 4, KEY_COLORS.accentLight);
  c.fillRect(fx - 10, fy - 3, 22, 3, KEY_COLORS.forgeOutline);
}

function drawEmberArm(c: PixelCanvas, shoulder: Vec2, hand: Vec2, isFront: boolean): void {
  const sx = AX + shoulder[0];
  const sy = AY + shoulder[1];
  const hx = AX + hand[0];
  const hy = AY + hand[1];
  const el = solveElbow(shoulder, hand, -5);
  const ex = AX + el[0];
  const ey = AY + el[1];

  const skinMid = isFront ? KEY_COLORS.forgeSkinMid : KEY_COLORS.forgeSkinDark;
  const skinHi = isFront ? KEY_COLORS.forgeSkinHi : KEY_COLORS.forgeSkinMid;

  c.drawCapsule(sx, sy, ex, ey, 6.8, skinMid, KEY_COLORS.forgeSkinDark, skinHi);
  c.drawCapsule(ex, ey, hx, hy, 5.8, skinMid, KEY_COLORS.forgeSkinDark, skinHi);
  c.fillShadedEllipse(hx, hy, 6.6, 6.0, skinHi, skinMid, KEY_COLORS.forgeSkinDark);
}

function drawBambooFan(c: PixelCanvas, hand: Vec2, angle: number, scale = 1): void {
  const gx = AX + hand[0];
  const gy = AY + hand[1];
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const fx = gx + cos * (18 * scale);
  const fy = gy + sin * (18 * scale);
  // Bamboo handle
  c.drawCapsule(gx, gy, fx, fy, 2.2, KEY_COLORS.woodMid, KEY_COLORS.woodDark, KEY_COLORS.woodHi);
  // Round woven fan paddle
  c.fillShadedEllipse(fx, fy, 13 * scale, 11 * scale, KEY_COLORS.woodHi, KEY_COLORS.woodMid, KEY_COLORS.woodDark);
  c.fillShadedEllipse(fx, fy, 8 * scale, 6.5 * scale, KEY_COLORS.accentHi, KEY_COLORS.accentLight, KEY_COLORS.accentDark);
}

function drawEmberHead(c: PixelCanvas, pose: EmberPose): void {
  const cx = AX + pose.head[0];
  const cy = AY + pose.head[1];
  const bdy = pose.bandDy ?? 0;

  // Knotted hachimaki headband tails!
  c.drawCapsule(cx - 12, cy - 8, cx - 26, cy - 12 + bdy, 3.2, KEY_COLORS.accentLight, KEY_COLORS.accentDark, KEY_COLORS.accentHi);
  c.drawCapsule(cx - 12, cy - 6, cx - 25, cy + 1 + bdy, 2.8, KEY_COLORS.accentDark);

  // Round jovial face
  c.fillShadedEllipse(cx, cy, 15, 14, KEY_COLORS.forgeSkinHi, KEY_COLORS.forgeSkinMid, KEY_COLORS.forgeSkinDark);
  // Short cropped hair
  c.fillShadedEllipse(cx - 2, cy - 11, 14, 6, KEY_COLORS.hairHi, KEY_COLORS.hairLight, KEY_COLORS.hairDark);
  // Thick twisted hachimaki band
  c.fillShadedRect(cx - 15, cy - 10, 30, 6, KEY_COLORS.white, KEY_COLORS.accentLight, KEY_COLORS.accentDark, 1);

  // Rosy cheek + big curved grill-master mustache!
  c.fillCircle(cx + 1, cy + 2, 3, KEY_COLORS.fxGlow);
  c.fillShadedEllipse(cx + 6, cy + 4, 10, 3.8, KEY_COLORS.hairHi, KEY_COLORS.hairLight, KEY_COLORS.hairDark);

  drawFaceFeatures(c, cx, cy, pose.expr ?? 'neutral', { eyeY: -3, mouthY: 7 });

  if (pose.dizzyStars) {
    drawDizzyStars(c, cx, cy);
  }
}

function drawEmberFrame(pose: EmberPose): PixelCanvas {
  const c = new PixelCanvas(FRAME_SIZE_160, FRAME_SIZE_160);
  pose.backFx?.(c, pose);

  // 1. Back leg (sturdy)
  const backKnee = solveKnee(pose.hip, pose.backFoot, pose.lying ? 0 : 5);
  c.drawCapsule(AX + pose.hip[0] - 5, AY + pose.hip[1], AX + backKnee[0], AY + backKnee[1], 8.2, KEY_COLORS.secondaryDark);
  c.drawCapsule(AX + backKnee[0], AY + backKnee[1], AX + pose.backFoot[0], AY + pose.backFoot[1] - 5, 7.0, KEY_COLORS.secondaryDark);
  drawClog(c, pose.backFoot, false);

  // 2. Back arm
  drawEmberArm(c, [pose.shoulder[0] - 16, pose.shoulder[1] + 4], pose.backHand, false);

  // 3. Front leg
  const frontKnee = solveKnee(pose.hip, pose.frontFoot, pose.lying ? 0 : 6);
  c.drawCapsule(AX + pose.hip[0] + 5, AY + pose.hip[1], AX + frontKnee[0], AY + frontKnee[1], 8.6, KEY_COLORS.secondaryLight, KEY_COLORS.secondaryDark, KEY_COLORS.secondaryHi);
  c.drawCapsule(AX + frontKnee[0], AY + frontKnee[1], AX + pose.frontFoot[0], AY + pose.frontFoot[1] - 5, 7.4, KEY_COLORS.secondaryLight, KEY_COLORS.secondaryDark, KEY_COLORS.secondaryHi);
  drawClog(c, pose.frontFoot, true);

  // 4. Round stout belly torso! (instantly distinct from Forge's V-shape & Chime's slim build)
  const hx = AX + pose.hip[0];
  const hy = AY + pose.hip[1];
  const sx = AX + pose.shoulder[0];
  const sy = AY + pose.shoulder[1];
  const midX = (hx + sx) / 2;
  const midY = (hy + sy) / 2;

  if (pose.lying) {
    c.fillShadedEllipse(midX, midY, 24, 15, KEY_COLORS.primaryHi, KEY_COLORS.primaryLight, KEY_COLORS.primaryDark);
  } else {
    // Big round belly silhouette
    c.fillShadedEllipse(midX + 2, midY + 3, 27, 23, KEY_COLORS.primaryHi, KEY_COLORS.primaryLight, KEY_COLORS.primaryDark);
    // Lower waist vendor apron (secondary 3-tone) + white towel over shoulder!
    c.fillShadedRect(hx - 21, hy - 6, 44, 22, KEY_COLORS.secondaryHi, KEY_COLORS.secondaryLight, KEY_COLORS.secondaryDark, 2);
    c.fillRect(hx - 22, hy - 8, 46, 5, KEY_COLORS.accentLight);
    // White vendor towel draped over front shoulder
    c.fillShadedRect(sx - 18, sy - 6, 11, 24, KEY_COLORS.white, KEY_COLORS.forgeMetalMid, KEY_COLORS.forgeMetalDark, 1);
  }

  // 5. Head
  drawEmberHead(c, pose);

  // 6. Front arm + bamboo fan
  drawEmberArm(c, [pose.shoulder[0] + 14, pose.shoulder[1] + 4], pose.frontHand, true);
  if (!pose.hideFan) {
    drawBambooFan(c, pose.frontHand, pose.fanAngle ?? -0.5, 1);
  }

  pose.solidFx?.(c, pose);
  finishCharacterFrame(c);
  pose.frontFx?.(c, pose);
  return c;
}

const EMBER_COMMON: Record<string, { duration: number; poses: EmberPose[] }> = {
  idle: {
    duration: 12,
    poses: [
      ep({ hip: [0, -40], shoulder: [2, -76], head: [4, -95], fanAngle: -0.6, bandDy: 0 }),
      ep({ hip: [0, -43], shoulder: [2, -79], head: [4, -98], frontHand: [27, -58], fanAngle: -0.35, bandDy: -2 }),
      ep({ hip: [0, -41], shoulder: [2, -77], head: [4, -96], frontHand: [26, -55], fanAngle: -0.25, bandDy: 1 }),
      ep({ hip: [0, -38], shoulder: [2, -74], head: [4, -93], frontHand: [25, -52], fanAngle: -0.5, bandDy: 3 }),
    ],
  },
  walk: {
    duration: 8,
    poses: [
      ep({ frontFoot: [22, 0], backFoot: [-20, -3], frontHand: [28, -56], backHand: [-26, -50] }),
      ep({ hip: [0, -43], shoulder: [2, -79], head: [4, -98], frontFoot: [6, 0], backFoot: [-6, 0] }),
      ep({ frontFoot: [-18, -3], backFoot: [22, 0], frontHand: [18, -52], backHand: [12, -56] }),
      ep({ hip: [0, -43], shoulder: [2, -79], head: [4, -98], frontFoot: [5, 0], backFoot: [-5, 0] }),
    ],
  },
  run: {
    duration: 6,
    poses: [
      ep({ hip: [4, -39], shoulder: [14, -72], head: [20, -89], frontFoot: [28, -4], backFoot: [-26, -10], frontHand: [34, -58], backHand: [-28, -48], expr: 'fierce', fanAngle: -2.2 }),
      ep({ hip: [4, -42], shoulder: [14, -75], head: [20, -92], frontFoot: [8, -7], backFoot: [-8, 0], expr: 'fierce', fanAngle: -2.0 }),
      ep({ hip: [4, -39], shoulder: [14, -72], head: [20, -89], frontFoot: [-24, -10], backFoot: [28, -4], frontHand: [-10, -50], backHand: [28, -56], expr: 'fierce', fanAngle: -2.4 }),
      ep({ hip: [4, -42], shoulder: [14, -75], head: [20, -92], frontFoot: [-6, 0], backFoot: [8, -7], expr: 'fierce', fanAngle: -2.1 }),
    ],
  },
  jump: {
    duration: 10,
    poses: [
      ep({ hip: [0, -52], shoulder: [4, -88], head: [6, -106], frontFoot: [16, -22], backFoot: [-14, -16], frontHand: [28, -84], backHand: [-26, -76], expr: 'fierce' }),
      ep({ hip: [0, -48], shoulder: [0, -84], head: [2, -102], frontFoot: [18, -10], backFoot: [-18, -10], frontHand: [30, -64], backHand: [-28, -64] }),
    ],
  },
  punch: {
    duration: 5,
    poses: [
      ep({ hip: [-4, -40], shoulder: [-8, -75], head: [-5, -94], frontHand: [-4, -68], fanAngle: -2.2, expr: 'fierce' }),
      ep({
        hip: [6, -40], shoulder: [12, -76], head: [14, -95], frontFoot: [24, 0], frontHand: [38, -68], fanAngle: 0.1, expr: 'fierce',
        frontFx: (c) => drawArcSmear(c, AX + 36, AY - 68, 12, 28, -1.1, 0.35, KEY_COLORS.fxGlow, KEY_COLORS.forgeFxBright),
      }),
      ep({ hip: [-4, -40], shoulder: [-8, -75], head: [-5, -94], backHand: [-28, -68], expr: 'fierce' }),
      ep({
        hip: [8, -40], shoulder: [14, -76], head: [16, -95], frontFoot: [26, 0], frontHand: [-10, -58], backHand: [44, -68], expr: 'fierce',
        frontFx: (c) => {
          c.fillEllipse(AX + 54, AY - 68, 12, 7, KEY_COLORS.fxGlow);
          c.fillEllipse(AX + 56, AY - 68, 6, 4, KEY_COLORS.forgeFxBright);
        },
      }),
      ep({ hip: [-6, -34], shoulder: [-10, -68], head: [-8, -86], frontHand: [-16, -54], fanAngle: 2.2, expr: 'fierce' }),
      ep({
        hip: [10, -42], shoulder: [18, -76], head: [20, -95], frontFoot: [26, 0], frontHand: [36, -78], fanAngle: -0.4, expr: 'fierce',
        frontFx: (c) => drawArcSmear(c, AX + 30, AY - 68, 16, 36, -1.2, 0.6, KEY_COLORS.fxGlow, KEY_COLORS.forgeFxBright),
      }),
    ],
  },
  runAttack: {
    duration: 6,
    poses: [
      ep({ hip: [-4, -36], shoulder: [8, -68], head: [14, -85], frontFoot: [14, 0], backFoot: [-24, 0], expr: 'fierce' }),
      ep({
        // Iconic belly-bump charge!
        hip: [14, -40], shoulder: [20, -72], head: [22, -90],
        frontFoot: [26, -6], backFoot: [-26, -10], frontHand: [-18, -62], backHand: [-26, -56], expr: 'fierce', hideFan: true,
        backFx: (c) => {
          c.fillRect(AX - 56, AY - 80, 28, 4, KEY_COLORS.white);
          c.fillRect(AX - 60, AY - 60, 32, 4, KEY_COLORS.forgeFxBright);
        },
        frontFx: (c) => {
          c.fillEllipse(AX + 48, AY - 58, 14, 20, KEY_COLORS.fxGlow);
          c.fillEllipse(AX + 50, AY - 58, 8, 12, KEY_COLORS.forgeFxBright);
        },
      }),
      ep({ hip: [4, -38], shoulder: [8, -74], head: [10, -93], frontFoot: [22, 0], backFoot: [-18, 0] }),
    ],
  },
  airAttack: {
    duration: 6,
    poses: [
      ep({ hip: [0, -48], shoulder: [-4, -82], head: [-2, -100], frontFoot: [-8, -22], backFoot: [-18, -18], expr: 'fierce' }),
      ep({
        hip: [4, -46], shoulder: [6, -78], head: [8, -96],
        frontFoot: [22, -20], backFoot: [-18, -20], frontHand: [32, -56], fanAngle: 0.6, expr: 'fierce',
        frontFx: (c) => drawArcSmear(c, AX + 24, AY - 58, 14, 32, -1.0, 0.7, KEY_COLORS.fxGlow, KEY_COLORS.forgeFxBright),
      }),
      ep({ hip: [0, -30], shoulder: [6, -64], head: [8, -82], frontFoot: [20, 0], backFoot: [-20, 0] }),
    ],
  },
  defend: {
    duration: 8,
    poses: [
      ep({ hip: [-6, -32], shoulder: [-4, -66], head: [-2, -84], frontHand: [22, -74], backHand: [16, -62], fanAngle: -1.4, expr: 'fierce' }),
      ep({
        hip: [-8, -30], shoulder: [-6, -64], head: [-4, -82], frontHand: [24, -76], backHand: [18, -62], fanAngle: -1.5, expr: 'fierce',
        frontFx: (c) => drawGuardGlint(c, 34),
      }),
    ],
  },
  hurt: {
    duration: 8,
    poses: [
      ep({ hip: [-8, -40], shoulder: [-18, -74], head: [-24, -91], frontHand: [10, -72], backHand: [-30, -78], expr: 'hurt', bandDy: -4 }),
      ep({ hip: [-12, -38], shoulder: [-24, -70], head: [-30, -88], frontHand: [6, -64], backHand: [-34, -70], expr: 'hurt', bandDy: -7 }),
    ],
  },
  fall: {
    duration: 10,
    poses: [
      ep({ hip: [-8, -50], shoulder: [-26, -70], head: [-40, -80], frontFoot: [24, -30], backFoot: [12, -20], expr: 'hurt', hideFan: true }),
      ep({ hip: [0, -18], shoulder: [-26, -24], head: [-42, -30], frontFoot: [38, -10], backFoot: [24, -20], lying: true, expr: 'hurt', hideFan: true }),
      ep({ hip: [0, -14], shoulder: [-24, -22], head: [-36, -34], frontFoot: [32, 0], backFoot: [18, -18], lying: true, expr: 'hurt', hideFan: true }),
    ],
  },
  getup: {
    duration: 10,
    poses: [
      ep({ hip: [-4, -24], shoulder: [8, -52], head: [14, -70], frontFoot: [20, 0], backFoot: [-20, 0], frontHand: [24, -18], expr: 'fierce' }),
      ep({ hip: [0, -34], shoulder: [4, -68], head: [6, -87], frontFoot: [18, 0], backFoot: [-18, 0] }),
    ],
  },
  ko: {
    duration: 16,
    poses: [
      ep({
        hip: [10, -18], shoulder: [-16, -20], head: [-36, -24],
        frontFoot: [46, -12], backFoot: [36, -18], frontHand: [-4, -12], backHand: [-22, -34],
        lying: true, expr: 'ko', dizzyStars: true, hideFan: true,
      }),
      ep({
        hip: [10, -18], shoulder: [-16, -20], head: [-36, -24],
        frontFoot: [46, -12], backFoot: [36, -18], frontHand: [-4, -12], backHand: [-22, -34],
        lying: true, expr: 'ko', dizzyStars: true, hideFan: true,
        frontFx: (c) => {
          c.fillCircle(AX - 26, AY - 52, 3.5, KEY_COLORS.forgeFxBright);
          c.fillCircle(AX - 44, AY - 46, 3, KEY_COLORS.fxGlow);
        },
      }),
    ],
  },
};

const EMBER_SPECIALS: Record<number, EmberPose[]> = {
  // 0 炭火彈: fanning up a blazing charcoal fireball!
  0: [
    ep({ hip: [-4, -40], shoulder: [-8, -74], head: [-6, -93], frontHand: [-10, -76], fanAngle: -2.2, expr: 'fierce' }),
    ep({
      hip: [8, -40], shoulder: [14, -74], head: [16, -93], frontFoot: [24, 0], frontHand: [36, -66], fanAngle: 0.1, expr: 'fierce',
      frontFx: (c) => {
        c.fillCircle(AX + 60, AY - 66, 14, KEY_COLORS.fxGlow);
        c.fillCircle(AX + 62, AY - 66, 8, KEY_COLORS.forgeFxBright);
        c.fillCircle(AX + 64, AY - 66, 4, KEY_COLORS.white);
      },
    }),
    ep({ hip: [2, -40], shoulder: [4, -76], head: [6, -95] }),
  ],

  // 1 竹籤連射: drawing a fan of 4 thin bamboo skewers and hurling them!
  1: [
    ep({ hip: [-4, -40], shoulder: [-6, -76], head: [-4, -95], frontHand: [8, -82], hideFan: true, expr: 'fierce' }),
    ep({
      hip: [6, -40], shoulder: [14, -74], head: [16, -93], frontFoot: [24, 0], frontHand: [36, -68], hideFan: true, expr: 'fierce',
      solidFx: (c) => {
        for (const dy of [-18, -6, 6, 18]) {
          c.fillRect(AX + 36, AY - 70 + dy, 32, 3, KEY_COLORS.woodHi);
          c.fillRect(AX + 64, AY - 70 + dy, 5, 3, KEY_COLORS.forgeFxBright);
        }
      },
    }),
    ep({ hip: [2, -40], shoulder: [4, -76], head: [6, -95] }),
  ],

  // 2 油鍋潑灑: swinging heavy black iron wok & splashing golden sizzling oil!
  2: [
    ep({
      hip: [-4, -38], shoulder: [-8, -72], head: [-6, -91], frontHand: [-6, -64], hideFan: true, expr: 'fierce',
      solidFx: (c) => {
        c.fillShadedEllipse(AX - 18, AY - 66, 16, 11, KEY_COLORS.forgeMetalMid, KEY_COLORS.forgeMetalDark, KEY_COLORS.forgeOutline);
      },
    }),
    ep({
      hip: [8, -36], shoulder: [16, -70], head: [18, -89], frontFoot: [24, 0], frontHand: [32, -52], hideFan: true, expr: 'fierce',
      solidFx: (c) => {
        c.drawCapsule(AX + 26, AY - 54, AX + 44, AY - 44, 3, KEY_COLORS.woodDark);
        c.fillShadedEllipse(AX + 48, AY - 42, 16, 9, KEY_COLORS.forgeMetalMid, KEY_COLORS.forgeMetalDark, KEY_COLORS.forgeOutline);
      },
      frontFx: (c) => {
        c.fillCircle(AX + 60, AY - 56, 6, KEY_COLORS.fxGlow);
        c.fillCircle(AX + 66, AY - 40, 5, KEY_COLORS.forgeFxBright);
        c.fillCircle(AX + 58, AY - 24, 5, KEY_COLORS.fxGlow);
        c.fillCircle(AX + 68, AY - 20, 4, KEY_COLORS.forgeFxBright);
      },
    }),
    ep({ hip: [2, -40], shoulder: [4, -76], head: [6, -95] }),
  ],

  // 3 熱浪扇: sweeping giant bamboo fan unleashing a broad fiery heatwave!
  3: [
    ep({ hip: [-6, -38], shoulder: [-12, -74], head: [-10, -93], frontHand: [-16, -86], fanAngle: -2.1, expr: 'fierce' }),
    ep({
      hip: [8, -38], shoulder: [16, -74], head: [18, -93], frontFoot: [26, 0], frontHand: [34, -66], hideFan: true, expr: 'fierce',
      solidFx: (c) => drawBambooFan(c, [34, -66], 0.1, 1.35),
      frontFx: (c) => {
        drawArcSmear(c, AX + 30, AY - 66, 26, 44, -0.95, 0.95, KEY_COLORS.fxGlow, KEY_COLORS.forgeFxBright);
      },
    }),
    ep({ hip: [2, -40], shoulder: [4, -76], head: [6, -95] }),
  ],

  // 4 鐵板盾: hoisting a gleaming cast-iron griddle shield across front!
  4: [
    ep({ hip: [-4, -36], shoulder: [-4, -70], head: [-2, -89], frontHand: [16, -74], hideFan: true, expr: 'fierce' }),
    ep({
      hip: [-4, -36], shoulder: [-2, -70], head: [0, -89], frontFoot: [20, 0], backFoot: [-20, 0],
      frontHand: [26, -72], backHand: [20, -54], hideFan: true, expr: 'fierce',
      solidFx: (c) => {
        c.fillShadedRect(AX + 26, AY - 96, 16, 62, KEY_COLORS.forgeMetalHi, KEY_COLORS.forgeMetalMid, KEY_COLORS.forgeMetalDark, 3);
        c.fillRect(AX + 28, AY - 90, 4, 48, KEY_COLORS.white);
      },
      frontFx: (c) => {
        c.fillRect(AX + 44, AY - 92, 4, 54, KEY_COLORS.fxCyan);
      },
    }),
    ep({ hip: [0, -40], shoulder: [2, -76], head: [4, -95] }),
  ],

  // 5 爆米香: covering ears & bracing as a huge golden pressure-popper blast erupts!
  5: [
    ep({ hip: [-6, -34], shoulder: [-8, -68], head: [-6, -87], frontHand: [12, -92], backHand: [-10, -92], hideFan: true, expr: 'fierce' }),
    ep({
      hip: [-10, -34], shoulder: [-14, -68], head: [-12, -87], frontFoot: [16, 0], backFoot: [-22, 0],
      frontHand: [8, -88], backHand: [-14, -88], hideFan: true, expr: 'fierce',
      frontFx: (c) => {
        // Huge pressure-cooked puffed-rice explosion ahead!
        c.fillCircle(AX + 50, AY - 62, 24, KEY_COLORS.fxGlow);
        c.fillCircle(AX + 50, AY - 62, 16, KEY_COLORS.forgeFxBright);
        c.fillCircle(AX + 50, AY - 62, 8, KEY_COLORS.white);
        c.fillCircle(AX + 34, AY - 84, 5, KEY_COLORS.white);
        c.fillCircle(AX + 66, AY - 82, 5, KEY_COLORS.white);
        c.fillCircle(AX + 68, AY - 40, 5, KEY_COLORS.forgeFxBright);
      },
    }),
    ep({ hip: [0, -40], shoulder: [2, -76], head: [4, -95] }),
  ],
};

export function generateEmberSheet(outDir: string): void {
  const rows = ACTION_ORDER.map((name) => {
    if (name.startsWith('special')) {
      const slot = Number(name.slice('special'.length));
      return {
        name,
        duration: 8,
        frames: EMBER_SPECIALS[slot]!.map((pose) => drawEmberFrame(pose)),
      };
    }
    const spec = EMBER_COMMON[name]!;
    return {
      name,
      duration: spec.duration,
      frames: spec.poses.map((pose) => drawEmberFrame(pose)),
    };
  });
  packCharacterSheet160('ember', rows, outDir);
}
