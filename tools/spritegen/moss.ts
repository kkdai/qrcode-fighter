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
 * 4: 青禾（園藝師）— Slender graceful silhouette, wide-brimmed woven straw sun hat with ribbon
 * & sprouting green leaf, gardening overalls + seed pouch, gleaming pruning shears & living vines.
 */
type MossPose = {
  hip: Vec2;
  shoulder: Vec2;
  head: Vec2;
  frontFoot: Vec2;
  backFoot: Vec2;
  frontHand: Vec2;
  backHand: Vec2;
  hatDy?: number;
  expr?: Expression;
  lying?: boolean;
  dizzyStars?: boolean;
  hideShears?: boolean;
  shearsAngle?: number;
  backFx?: (c: PixelCanvas, p: MossPose) => void;
  solidFx?: (c: PixelCanvas, p: MossPose) => void;
  frontFx?: (c: PixelCanvas, p: MossPose) => void;
};

function mp(p: Partial<MossPose>): MossPose {
  return {
    hip: p.hip ?? [0, -50],
    shoulder: p.shoulder ?? [2, -86],
    head: p.head ?? [4, -104],
    frontFoot: p.frontFoot ?? [14, 0],
    backFoot: p.backFoot ?? [-14, 0],
    frontHand: p.frontHand ?? [22, -64],
    backHand: p.backHand ?? [-16, -62],
    hatDy: p.hatDy ?? 0,
    expr: p.expr ?? 'neutral',
    lying: p.lying ?? false,
    dizzyStars: p.dizzyStars ?? false,
    hideShears: p.hideShears ?? false,
    shearsAngle: p.shearsAngle ?? -0.35,
    backFx: p.backFx,
    solidFx: p.solidFx,
    frontFx: p.frontFx,
  };
}

function drawGardenBoot(c: PixelCanvas, foot: Vec2, isFront: boolean): void {
  const fx = AX + foot[0];
  const fy = AY + foot[1];
  c.fillShadedRect(
    fx - 7,
    fy - 11,
    17,
    9,
    isFront ? KEY_COLORS.leatherHi : KEY_COLORS.leatherMid,
    KEY_COLORS.leatherMid,
    KEY_COLORS.leatherDark,
    1,
  );
  c.fillRect(fx - 8, fy - 3, 19, 3, KEY_COLORS.forgeOutline);
}

function drawMossArm(c: PixelCanvas, shoulder: Vec2, hand: Vec2, isFront: boolean): void {
  const sx = AX + shoulder[0];
  const sy = AY + shoulder[1];
  const hx = AX + hand[0];
  const hy = AY + hand[1];
  const el = solveElbow(shoulder, hand, -4);
  const ex = AX + el[0];
  const ey = AY + el[1];

  const priMid = isFront ? KEY_COLORS.primaryLight : KEY_COLORS.primaryDark;
  const priHi = isFront ? KEY_COLORS.primaryHi : undefined;
  c.drawCapsule(sx, sy, ex, ey, 5.2, priMid, KEY_COLORS.primaryDark, priHi);
  c.drawCapsule(ex, ey, hx, hy, 4.6, KEY_COLORS.forgeSkinMid, KEY_COLORS.forgeSkinDark, KEY_COLORS.forgeSkinHi);
  // Gardening glove
  c.fillShadedEllipse(hx, hy, 5.5, 5.0, KEY_COLORS.leatherHi, KEY_COLORS.leatherMid, KEY_COLORS.leatherDark);
}

function drawPruningShears(c: PixelCanvas, hand: Vec2, angle: number, open = 0.22): void {
  const gx = AX + hand[0];
  const gy = AY + hand[1];
  // Twin steel shear blades!
  for (const dir of [-1, 1] as const) {
    const a = angle + dir * open;
    const bx = gx + Math.cos(a) * 24;
    const by = gy + Math.sin(a) * 24;
    c.drawCapsule(gx, gy, bx, by, 2.5, KEY_COLORS.forgeMetalMid, KEY_COLORS.forgeMetalDark, KEY_COLORS.forgeMetalHi);
  }
  // Pivot rivet + accent handles
  c.fillCircle(gx, gy, 3.2, KEY_COLORS.accentLight);
  c.fillCircle(gx, gy, 1.5, KEY_COLORS.white);
}

function drawMossHead(c: PixelCanvas, pose: MossPose): void {
  const cx = AX + pose.head[0];
  const cy = AY + pose.head[1];
  const hdy = pose.hatDy ?? 0;

  c.fillShadedRect(cx - 4, cy + 8, 8, 9, KEY_COLORS.forgeSkinHi, KEY_COLORS.forgeSkinMid, KEY_COLORS.forgeSkinDark, 1);
  c.fillShadedEllipse(cx, cy, 12, 13, KEY_COLORS.forgeSkinHi, KEY_COLORS.forgeSkinMid, KEY_COLORS.forgeSkinDark);
  // Soft flowing hair beneath straw hat
  c.fillShadedEllipse(cx - 8, cy + 2, 6, 10, KEY_COLORS.hairHi, KEY_COLORS.hairLight, KEY_COLORS.hairDark);

  // Iconic wide-brimmed woven straw sun hat!
  c.fillShadedEllipse(cx, cy - 10 + hdy, 25, 5.5, KEY_COLORS.woodHi, KEY_COLORS.woodMid, KEY_COLORS.woodDark);
  c.fillShadedEllipse(cx, cy - 15 + hdy, 13, 7, KEY_COLORS.woodHi, KEY_COLORS.woodMid, KEY_COLORS.woodDark);
  // Accent hat ribbon + sprouting green leaf on top!
  c.fillRect(cx - 12, cy - 13 + hdy, 24, 3, KEY_COLORS.accentLight);
  c.drawCapsule(cx + 2, cy - 22 + hdy, cx + 8, cy - 28 + hdy, 2.4, KEY_COLORS.fxGreen);
  c.fillEllipse(cx + 11, cy - 28 + hdy, 5, 3, KEY_COLORS.fxGreen);

  drawFaceFeatures(c, cx, cy, pose.expr ?? 'neutral', { eyeY: -2, mouthY: 6 });

  if (pose.dizzyStars) {
    drawDizzyStars(c, cx, cy);
  }
}

function drawMossFrame(pose: MossPose): PixelCanvas {
  const c = new PixelCanvas(FRAME_SIZE_160, FRAME_SIZE_160);
  pose.backFx?.(c, pose);

  const hx = AX + pose.hip[0];
  const hy = AY + pose.hip[1];
  const sx = AX + pose.shoulder[0];
  const sy = AY + pose.shoulder[1];

  // 1. Back leg
  const backKnee = solveKnee(pose.hip, pose.backFoot, pose.lying ? 0 : 6);
  c.drawCapsule(AX + pose.hip[0] - 2, AY + pose.hip[1], AX + backKnee[0], AY + backKnee[1], 6.0, KEY_COLORS.secondaryDark);
  c.drawCapsule(AX + backKnee[0], AY + backKnee[1], AX + pose.backFoot[0], AY + pose.backFoot[1] - 6, 5.2, KEY_COLORS.secondaryDark);
  drawGardenBoot(c, pose.backFoot, false);

  // 2. Back arm
  drawMossArm(c, [pose.shoulder[0] - 7, pose.shoulder[1] + 2], pose.backHand, false);

  // 3. Front leg
  const frontKnee = solveKnee(pose.hip, pose.frontFoot, pose.lying ? 0 : 7);
  c.drawCapsule(AX + pose.hip[0] + 2, AY + pose.hip[1], AX + frontKnee[0], AY + frontKnee[1], 6.4, KEY_COLORS.secondaryLight, KEY_COLORS.secondaryDark, KEY_COLORS.secondaryHi);
  c.drawCapsule(AX + frontKnee[0], AY + frontKnee[1], AX + pose.frontFoot[0], AY + pose.frontFoot[1] - 6, 5.4, KEY_COLORS.secondaryLight, KEY_COLORS.secondaryDark, KEY_COLORS.secondaryHi);
  drawGardenBoot(c, pose.frontFoot, true);

  // 4. Slender gardening smock + overalls + seed pouch
  if (pose.lying) {
    c.drawCapsule(hx, hy, sx, sy, 10, KEY_COLORS.primaryLight, KEY_COLORS.primaryDark, KEY_COLORS.primaryHi);
  } else {
    c.fillPolygon(
      [
        [sx - 15, sy - 2],
        [sx + 15, sy - 2],
        [hx + 14, hy + 12],
        [hx - 14, hy + 12],
      ],
      KEY_COLORS.primaryLight,
    );
    c.fillPolygon(
      [
        [sx - 14, sy - 1],
        [sx, sy - 1],
        [hx - 1, hy + 10],
        [hx - 13, hy + 10],
      ],
      KEY_COLORS.primaryHi,
    );
    // Overalls bib & straps (secondary 3-tone) + front seed pouch
    c.fillShadedRect(hx - 10, sy + 6, 21, hy - sy + 2, KEY_COLORS.secondaryHi, KEY_COLORS.secondaryLight, KEY_COLORS.secondaryDark, 2);
    c.fillRect(sx - 9, sy - 2, 3, 10, KEY_COLORS.secondaryDark);
    c.fillRect(sx + 7, sy - 2, 3, 10, KEY_COLORS.secondaryDark);
    c.fillShadedRect(hx - 16, hy - 3, 12, 11, KEY_COLORS.woodHi, KEY_COLORS.woodMid, KEY_COLORS.woodDark, 1);
  }

  // 5. Head (wide straw hat)
  drawMossHead(c, pose);

  // 6. Front arm + pruning shears
  drawMossArm(c, [pose.shoulder[0] + 6, pose.shoulder[1] + 2], pose.frontHand, true);
  if (!pose.hideShears) {
    drawPruningShears(c, pose.frontHand, pose.shearsAngle ?? -0.35);
  }

  pose.solidFx?.(c, pose);
  finishCharacterFrame(c);
  pose.frontFx?.(c, pose);
  return c;
}

const MOSS_COMMON: Record<string, { duration: number; poses: MossPose[] }> = {
  idle: {
    duration: 12,
    poses: [
      mp({ hip: [0, -50], shoulder: [2, -86], head: [4, -104], hatDy: 0, shearsAngle: -0.35 }),
      mp({ hip: [0, -53], shoulder: [2, -89], head: [4, -107], frontHand: [23, -67], hatDy: -1, shearsAngle: -0.22 }),
      mp({ hip: [0, -51], shoulder: [2, -87], head: [4, -105], frontHand: [22, -65], hatDy: 0, shearsAngle: -0.28 }),
      mp({ hip: [0, -48], shoulder: [2, -84], head: [4, -102], frontHand: [21, -62], hatDy: 1, shearsAngle: -0.4 }),
    ],
  },
  walk: {
    duration: 8,
    poses: [
      mp({ frontFoot: [22, 0], backFoot: [-20, -3], frontHand: [25, -64], backHand: [-20, -60] }),
      mp({ hip: [0, -53], shoulder: [2, -89], head: [4, -107], frontFoot: [5, 0], backFoot: [-5, 0] }),
      mp({ frontFoot: [-18, -3], backFoot: [22, 0], frontHand: [12, -60], backHand: [18, -64] }),
      mp({ hip: [0, -53], shoulder: [2, -89], head: [4, -107], frontFoot: [4, 0], backFoot: [-4, 0] }),
    ],
  },
  run: {
    duration: 6,
    poses: [
      mp({ hip: [4, -46], shoulder: [16, -80], head: [22, -97], frontFoot: [28, -4], backFoot: [-28, -10], frontHand: [30, -64], backHand: [-24, -56], expr: 'fierce', shearsAngle: -2.2 }),
      mp({ hip: [4, -49], shoulder: [16, -83], head: [22, -100], frontFoot: [8, -8], backFoot: [-8, 0], expr: 'fierce', shearsAngle: -2.0 }),
      mp({ hip: [4, -46], shoulder: [16, -80], head: [22, -97], frontFoot: [-26, -10], backFoot: [28, -4], frontHand: [-14, -58], backHand: [28, -64], expr: 'fierce', shearsAngle: -2.4 }),
      mp({ hip: [4, -49], shoulder: [16, -83], head: [22, -100], frontFoot: [-6, 0], backFoot: [8, -8], expr: 'fierce', shearsAngle: -2.1 }),
    ],
  },
  jump: {
    duration: 10,
    poses: [
      mp({ hip: [0, -56], shoulder: [4, -92], head: [6, -108], frontFoot: [16, -24], backFoot: [-14, -18], frontHand: [24, -90], backHand: [-20, -82], expr: 'fierce' }),
      mp({ hip: [0, -52], shoulder: [0, -88], head: [2, -104], frontFoot: [18, -10], backFoot: [-18, -10], frontHand: [26, -68], backHand: [-24, -68] }),
    ],
  },
  punch: {
    duration: 5,
    poses: [
      mp({ hip: [-4, -48], shoulder: [-8, -84], head: [-5, -102], frontHand: [-6, -74], shearsAngle: -2.1, expr: 'fierce' }),
      mp({
        hip: [6, -48], shoulder: [12, -84], head: [14, -102], frontFoot: [24, 0], frontHand: [36, -74], shearsAngle: 0.05, expr: 'fierce',
        frontFx: (c) => drawArcSmear(c, AX + 36, AY - 74, 12, 28, -0.9, 0.35, KEY_COLORS.fxGreen, KEY_COLORS.white),
      }),
      mp({ hip: [-4, -48], shoulder: [-8, -84], head: [-5, -102], backHand: [-24, -74], expr: 'fierce' }),
      mp({
        hip: [8, -48], shoulder: [14, -84], head: [16, -102], frontFoot: [26, 0], frontHand: [-10, -64], backHand: [42, -72], expr: 'fierce',
        frontFx: (c) => drawArcSmear(c, AX + 32, AY - 72, 14, 30, -0.4, 0.6, KEY_COLORS.fxGreen, KEY_COLORS.forgeFxBright),
      }),
      mp({ hip: [-6, -42], shoulder: [-10, -78], head: [-8, -96], frontHand: [-16, -62], shearsAngle: 2.2, expr: 'fierce' }),
      mp({
        hip: [10, -50], shoulder: [18, -86], head: [20, -104], frontFoot: [26, 0], frontHand: [38, -84], shearsAngle: -0.45, expr: 'fierce',
        frontFx: (c) => drawArcSmear(c, AX + 32, AY - 78, 16, 36, -1.2, 0.55, KEY_COLORS.fxGreen, KEY_COLORS.white),
      }),
    ],
  },
  runAttack: {
    duration: 6,
    poses: [
      mp({ hip: [-4, -42], shoulder: [10, -76], head: [16, -93], frontFoot: [14, 0], backFoot: [-24, 0], expr: 'fierce' }),
      mp({
        hip: [12, -46], shoulder: [26, -80], head: [32, -96], frontFoot: [26, -6], backFoot: [-28, -10],
        frontHand: [40, -72], backHand: [-22, -62], shearsAngle: 0.0, expr: 'fierce',
        frontFx: (c) => drawArcSmear(c, AX + 38, AY - 72, 14, 32, -0.9, 0.7, KEY_COLORS.fxGreen, KEY_COLORS.white),
      }),
      mp({ hip: [4, -46], shoulder: [8, -82], head: [10, -100], frontFoot: [22, 0], backFoot: [-16, 0] }),
    ],
  },
  airAttack: {
    duration: 6,
    poses: [
      mp({ hip: [0, -50], shoulder: [-6, -84], head: [-4, -100], frontFoot: [-8, -22], backFoot: [-18, -18], expr: 'fierce' }),
      mp({
        hip: [4, -48], shoulder: [8, -82], head: [10, -98], frontFoot: [24, -22], backFoot: [-18, -22],
        frontHand: [34, -64], shearsAngle: 0.55, expr: 'fierce',
        frontFx: (c) => drawArcSmear(c, AX + 28, AY - 64, 14, 32, -1.0, 0.75, KEY_COLORS.fxGreen, KEY_COLORS.white),
      }),
      mp({ hip: [0, -34], shoulder: [6, -68], head: [8, -86], frontFoot: [18, 0], backFoot: [-18, 0] }),
    ],
  },
  defend: {
    duration: 8,
    poses: [
      mp({ hip: [-6, -40], shoulder: [-4, -74], head: [-2, -92], frontHand: [18, -82], backHand: [12, -70], shearsAngle: -1.4, expr: 'fierce' }),
      mp({
        hip: [-8, -38], shoulder: [-6, -72], head: [-4, -90], frontHand: [22, -84], backHand: [16, -68], shearsAngle: -1.5, expr: 'fierce',
        frontFx: (c) => drawGuardGlint(c, 32),
      }),
    ],
  },
  hurt: {
    duration: 8,
    poses: [
      mp({ hip: [-8, -48], shoulder: [-18, -82], head: [-24, -98], frontHand: [8, -76], backHand: [-26, -82], expr: 'hurt' }),
      mp({ hip: [-12, -46], shoulder: [-24, -78], head: [-30, -95], frontHand: [4, -68], backHand: [-30, -74], expr: 'hurt' }),
    ],
  },
  fall: {
    duration: 10,
    poses: [
      mp({ hip: [-8, -54], shoulder: [-26, -74], head: [-38, -84], frontFoot: [24, -32], backFoot: [12, -22], expr: 'hurt', hideShears: true }),
      mp({ hip: [0, -16], shoulder: [-26, -22], head: [-40, -28], frontFoot: [38, -10], backFoot: [24, -18], lying: true, expr: 'hurt', hideShears: true }),
      mp({ hip: [0, -12], shoulder: [-24, -20], head: [-34, -32], frontFoot: [32, 0], backFoot: [18, -16], lying: true, expr: 'hurt', hideShears: true }),
    ],
  },
  getup: {
    duration: 10,
    poses: [
      mp({ hip: [-4, -26], shoulder: [8, -56], head: [14, -74], frontFoot: [18, 0], backFoot: [-18, 0], frontHand: [20, -20], expr: 'fierce' }),
      mp({ hip: [0, -42], shoulder: [4, -76], head: [6, -94], frontFoot: [16, 0], backFoot: [-16, 0] }),
    ],
  },
  ko: {
    duration: 16,
    poses: [
      mp({
        hip: [10, -16], shoulder: [-16, -18], head: [-34, -22],
        frontFoot: [46, -12], backFoot: [36, -18], frontHand: [-4, -12], backHand: [-22, -32],
        lying: true, expr: 'ko', dizzyStars: true, hideShears: true,
      }),
      mp({
        hip: [10, -16], shoulder: [-16, -18], head: [-34, -22],
        frontFoot: [46, -12], backFoot: [36, -18], frontHand: [-4, -12], backHand: [-22, -32],
        lying: true, expr: 'ko', dizzyStars: true, hideShears: true,
        frontFx: (c) => {
          c.fillCircle(AX - 24, AY - 50, 3.5, KEY_COLORS.forgeFxBright);
          c.fillCircle(AX - 40, AY - 44, 3, KEY_COLORS.fxGreen);
        },
      }),
    ],
  },
};

const MOSS_SPECIALS: Record<number, MossPose[]> = {
  // 0 藤鞭: lashing a long thorny green vine whip straight across the frame!
  0: [
    mp({ hip: [-6, -48], shoulder: [-12, -82], head: [-10, -100], frontHand: [-18, -80], hideShears: true, expr: 'fierce' }),
    mp({
      hip: [8, -48], shoulder: [16, -82], head: [18, -100], frontFoot: [26, 0], frontHand: [32, -74], hideShears: true, expr: 'fierce',
      solidFx: (c) => {
        c.drawCapsule(AX + 32, AY - 74, AX + 52, AY - 80, 3.2, KEY_COLORS.fxGreen, KEY_COLORS.secondaryDark);
        c.drawCapsule(AX + 52, AY - 80, AX + 70, AY - 70, 2.8, KEY_COLORS.fxGreen, KEY_COLORS.secondaryDark);
        // Leafy thorns along vine
        c.fillEllipse(AX + 46, AY - 86, 5, 3, KEY_COLORS.fxGreen);
        c.fillEllipse(AX + 62, AY - 64, 5, 3, KEY_COLORS.fxGreen);
      },
    }),
    mp({ hip: [2, -50], shoulder: [4, -86], head: [6, -104] }),
  ],

  // 1 種子彈: slinging rapid glowing seeds from hip pouch!
  1: [
    mp({ hip: [-4, -48], shoulder: [-4, -84], head: [-2, -102], frontHand: [-6, -54], hideShears: true, expr: 'fierce' }),
    mp({
      hip: [6, -48], shoulder: [14, -82], head: [16, -100], frontFoot: [22, 0], frontHand: [36, -74], hideShears: true, expr: 'fierce',
      frontFx: (c) => {
        c.fillEllipse(AX + 48, AY - 80, 6, 4, KEY_COLORS.fxGreen);
        c.fillEllipse(AX + 60, AY - 72, 6, 4, KEY_COLORS.forgeFxBright);
        c.fillEllipse(AX + 52, AY - 62, 6, 4, KEY_COLORS.fxGreen);
        c.fillCircle(AX + 68, AY - 78, 3, KEY_COLORS.white);
      },
    }),
    mp({ hip: [2, -50], shoulder: [4, -86], head: [6, -104] }),
  ],

  // 2 破土根: slamming palm into the ground as spiked wooden roots erupt ahead!
  2: [
    mp({ hip: [-2, -44], shoulder: [2, -78], head: [4, -96], frontHand: [18, -96], hideShears: true, expr: 'fierce' }),
    mp({
      hip: [4, -30], shoulder: [14, -60], head: [16, -78], frontFoot: [22, 0], backFoot: [-20, 0],
      frontHand: [26, -12], backHand: [-16, -54], hideShears: true, expr: 'fierce',
      solidFx: (c) => {
        // Jagged tree roots bursting out of the soil!
        c.fillPolygon(
          [
            [AX + 36, AY - 4],
            [AX + 48, AY - 58],
            [AX + 56, AY - 4],
          ],
          KEY_COLORS.woodMid,
        );
        c.fillPolygon(
          [
            [AX + 52, AY - 4],
            [AX + 66, AY - 44],
            [AX + 72, AY - 4],
          ],
          KEY_COLORS.woodDark,
        );
      },
      frontFx: (c) => {
        c.fillEllipse(AX + 54, AY - 6, 20, 5, KEY_COLORS.fxGreen);
      },
    }),
    mp({ hip: [0, -46], shoulder: [4, -82], head: [6, -100] }),
  ],

  // 3 花粉霧: sweeping arm to scatter a dense golden-green pollen cloud!
  3: [
    mp({ hip: [-4, -48], shoulder: [-8, -84], head: [-6, -102], frontHand: [-8, -76], hideShears: true, expr: 'fierce' }),
    mp({
      hip: [6, -48], shoulder: [12, -84], head: [14, -102], frontFoot: [22, 0], frontHand: [34, -76], hideShears: true, expr: 'fierce',
      frontFx: (c) => {
        c.fillCircle(AX + 50, AY - 82, 14, KEY_COLORS.forgeFxBright);
        c.fillCircle(AX + 60, AY - 66, 13, KEY_COLORS.fxGreen);
        c.fillCircle(AX + 46, AY - 54, 11, KEY_COLORS.forgeFxBright);
        c.fillCircle(AX + 66, AY - 86, 6, KEY_COLORS.white);
        c.fillCircle(AX + 38, AY - 92, 5, KEY_COLORS.fxGreen);
      },
    }),
    mp({ hip: [2, -50], shoulder: [4, -86], head: [6, -104] }),
  ],

  // 4 修枝斬: lunging forward with huge twin-blade shearing X-slash!
  4: [
    mp({ hip: [-8, -42], shoulder: [-6, -76], head: [-2, -94], frontFoot: [12, 0], backFoot: [-24, 0], frontHand: [-10, -78], shearsAngle: -2.0, expr: 'fierce' }),
    mp({
      hip: [12, -46], shoulder: [24, -80], head: [28, -98], frontFoot: [30, -4], backFoot: [-26, -8],
      frontHand: [40, -72], hideShears: true, expr: 'fierce',
      solidFx: (c) => drawPruningShears(c, [40, -72], 0.0, 0.35),
      frontFx: (c) => {
        drawArcSmear(c, AX + 36, AY - 72, 16, 36, -1.1, 0.5, KEY_COLORS.fxGreen, KEY_COLORS.white);
        drawArcSmear(c, AX + 36, AY - 72, 14, 30, -0.5, 1.1, KEY_COLORS.forgeFxBright, KEY_COLORS.white);
      },
    }),
    mp({ hip: [4, -48], shoulder: [8, -84], head: [10, -102] }),
  ],

  // 5 回春: serene healing stance bathed in rising green leaves & light!
  5: [
    mp({ hip: [0, -44], shoulder: [0, -80], head: [2, -98], frontHand: [14, -76], backHand: [-14, -76], hideShears: true }),
    mp({
      hip: [0, -48], shoulder: [0, -84], head: [2, -102], frontHand: [20, -96], backHand: [-18, -96], hideShears: true,
      frontFx: (c) => {
        // Rising emerald healing pillars & leaves
        c.fillRect(AX - 34, AY - 116, 5, 96, KEY_COLORS.fxGreen);
        c.fillRect(AX + 30, AY - 122, 5, 102, KEY_COLORS.fxGreen);
        c.fillCircle(AX - 24, AY - 90, 5, KEY_COLORS.white);
        c.fillCircle(AX + 26, AY - 104, 5, KEY_COLORS.forgeFxBright);
        c.fillEllipse(AX, AY - 126, 18, 6, KEY_COLORS.fxGreen);
      },
    }),
    mp({ hip: [0, -50], shoulder: [2, -86], head: [4, -104] }),
  ],
};

export function generateMossSheet(outDir: string): void {
  const rows = ACTION_ORDER.map((name) => {
    if (name.startsWith('special')) {
      const slot = Number(name.slice('special'.length));
      return {
        name,
        duration: 8,
        frames: MOSS_SPECIALS[slot]!.map((pose) => drawMossFrame(pose)),
      };
    }
    const spec = MOSS_COMMON[name]!;
    return {
      name,
      duration: spec.duration,
      frames: spec.poses.map((pose) => drawMossFrame(pose)),
    };
  });
  packCharacterSheet160('moss', rows, outDir);
}
