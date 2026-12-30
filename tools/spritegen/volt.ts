import { KEY_COLORS, PixelCanvas } from './draw.ts';
import {
  ACTION_ORDER,
  AX,
  AY,
  FRAME_SIZE_160,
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
 * 3: 閃閃（電工）— Medium lean athletic silhouette, safety hard hat with headlamp & visor,
 * insulated utility jacket + tool belt, twin glowing Tesla coil backpack, thick insulated rubber gloves,
 * lightning arcs, coil traps, teleport warp, and thunderbolt specials.
 */
type VoltPose = {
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
  hidePack?: boolean;
  coilCharge?: boolean;
  backFx?: (c: PixelCanvas, p: VoltPose) => void;
  solidFx?: (c: PixelCanvas, p: VoltPose) => void;
  frontFx?: (c: PixelCanvas, p: VoltPose) => void;
};

function vp(p: Partial<VoltPose>): VoltPose {
  return {
    hip: p.hip ?? [0, -48],
    shoulder: p.shoulder ?? [2, -84],
    head: p.head ?? [4, -103],
    frontFoot: p.frontFoot ?? [15, 0],
    backFoot: p.backFoot ?? [-15, 0],
    frontHand: p.frontHand ?? [22, -64],
    backHand: p.backHand ?? [-18, -60],
    expr: p.expr ?? 'neutral',
    lying: p.lying ?? false,
    dizzyStars: p.dizzyStars ?? false,
    hidePack: p.hidePack ?? false,
    coilCharge: p.coilCharge ?? false,
    backFx: p.backFx,
    solidFx: p.solidFx,
    frontFx: p.frontFx,
  };
}

function drawInsulatedBoot(c: PixelCanvas, foot: Vec2, isFront: boolean): void {
  const fx = AX + foot[0];
  const fy = AY + foot[1];
  const hi = isFront ? KEY_COLORS.accentHi : KEY_COLORS.accentLight;
  const mid = isFront ? KEY_COLORS.accentLight : KEY_COLORS.accentDark;
  c.fillShadedRect(fx - 8, fy - 11, 18, 9, hi, mid, KEY_COLORS.accentDark, 2);
  c.fillRect(fx - 9, fy - 3, 20, 3, KEY_COLORS.forgeOutline);
}

function drawVoltArm(c: PixelCanvas, shoulder: Vec2, hand: Vec2, isFront: boolean): void {
  const sx = AX + shoulder[0];
  const sy = AY + shoulder[1];
  const hx = AX + hand[0];
  const hy = AY + hand[1];
  const el = solveElbow(shoulder, hand, -4);
  const ex = AX + el[0];
  const ey = AY + el[1];

  const priMid = isFront ? KEY_COLORS.primaryLight : KEY_COLORS.primaryDark;
  const priHi = isFront ? KEY_COLORS.primaryHi : undefined;
  c.drawCapsule(sx, sy, ex, ey, 5.8, priMid, KEY_COLORS.primaryDark, priHi);
  c.drawCapsule(ex, ey, hx, hy, 5.4, priMid, KEY_COLORS.primaryDark, priHi);
  // Thick insulated rubber gauntlet glove (accent 3-tone)
  const gx0 = ex + (hx - ex) * 0.55;
  const gy0 = ey + (hy - ey) * 0.55;
  c.drawCapsule(gx0, gy0, hx, hy, 6.4, KEY_COLORS.accentLight, KEY_COLORS.accentDark, KEY_COLORS.accentHi);
  c.fillShadedEllipse(hx, hy, 6.6, 6.0, KEY_COLORS.accentHi, KEY_COLORS.accentLight, KEY_COLORS.accentDark);
}

function drawLightningBolt(c: PixelCanvas, x0: number, y0: number, x1: number, y1: number): void {
  const mx1 = x0 + (x1 - x0) * 0.35;
  const my1 = y0 + (y1 - y0) * 0.35 - 7;
  const mx2 = x0 + (x1 - x0) * 0.68;
  const my2 = y0 + (y1 - y0) * 0.68 + 7;
  c.drawCapsule(x0, y0, mx1, my1, 2.4, KEY_COLORS.fxCyan);
  c.drawCapsule(mx1, my1, mx2, my2, 2.4, KEY_COLORS.forgeFxBright);
  c.drawCapsule(mx2, my2, x1, y1, 2.4, KEY_COLORS.white);
}

function drawVoltHead(c: PixelCanvas, pose: VoltPose): void {
  const cx = AX + pose.head[0];
  const cy = AY + pose.head[1];

  c.fillShadedRect(cx - 5, cy + 8, 10, 8, KEY_COLORS.forgeSkinHi, KEY_COLORS.forgeSkinMid, KEY_COLORS.forgeSkinDark, 1);
  c.fillShadedEllipse(cx, cy, 13, 13, KEY_COLORS.forgeSkinHi, KEY_COLORS.forgeSkinMid, KEY_COLORS.forgeSkinDark);
  // Spiky hair peeking from under hard hat
  c.fillPolygon(
    [
      [cx - 14, cy - 4],
      [cx - 18, cy + 2],
      [cx - 10, cy + 5],
    ],
    KEY_COLORS.hairLight,
  );

  // Iconic Electrician Safety Hard Hat with dome ridge + brim + glowing headlamp!
  c.fillShadedEllipse(cx, cy - 10, 15, 9, KEY_COLORS.accentHi, KEY_COLORS.accentLight, KEY_COLORS.accentDark);
  c.fillShadedRect(cx - 14, cy - 9, 32, 4, KEY_COLORS.accentHi, KEY_COLORS.accentLight, KEY_COLORS.accentDark, 1);
  // Headlamp on front of hard hat
  c.fillShadedRect(cx + 6, cy - 16, 8, 6, KEY_COLORS.forgeMetalHi, KEY_COLORS.forgeMetalMid, KEY_COLORS.forgeMetalDark, 1);
  c.fillRect(cx + 11, cy - 15, 3, 4, KEY_COLORS.fxCyan);

  drawFaceFeatures(c, cx, cy, pose.expr ?? 'neutral', { eyeY: -2, mouthY: 6 });

  if (pose.dizzyStars) {
    drawDizzyStars(c, cx, cy);
  }
}

function drawVoltFrame(pose: VoltPose): PixelCanvas {
  const c = new PixelCanvas(FRAME_SIZE_160, FRAME_SIZE_160);
  pose.backFx?.(c, pose);

  const hx = AX + pose.hip[0];
  const hy = AY + pose.hip[1];
  const sx = AX + pose.shoulder[0];
  const sy = AY + pose.shoulder[1];

  // 0. Twin Tesla Coil Backpack behind torso!
  if (!pose.hidePack && !pose.lying) {
    c.fillShadedRect(sx - 28, sy - 6, 16, 30, KEY_COLORS.forgeMetalHi, KEY_COLORS.forgeMetalMid, KEY_COLORS.forgeMetalDark, 2);
    // Copper coil rings + glowing cyan top sphere
    c.fillRect(sx - 26, sy - 16, 12, 10, KEY_COLORS.woodMid);
    c.fillRect(sx - 27, sy - 14, 14, 2, KEY_COLORS.fxGlow);
    c.fillRect(sx - 27, sy - 10, 14, 2, KEY_COLORS.fxGlow);
    c.fillCircle(sx - 20, sy - 20, 5.5, KEY_COLORS.fxCyan);
    c.fillCircle(sx - 21, sy - 21, 2.5, KEY_COLORS.white);
  }

  // 1. Back leg
  const backKnee = solveKnee(pose.hip, pose.backFoot, pose.lying ? 0 : 6);
  c.drawCapsule(AX + pose.hip[0] - 3, AY + pose.hip[1], AX + backKnee[0], AY + backKnee[1], 6.8, KEY_COLORS.secondaryDark);
  c.drawCapsule(AX + backKnee[0], AY + backKnee[1], AX + pose.backFoot[0], AY + pose.backFoot[1] - 6, 5.8, KEY_COLORS.secondaryDark);
  drawInsulatedBoot(c, pose.backFoot, false);

  // 2. Back arm
  drawVoltArm(c, [pose.shoulder[0] - 8, pose.shoulder[1] + 2], pose.backHand, false);

  // 3. Front leg
  const frontKnee = solveKnee(pose.hip, pose.frontFoot, pose.lying ? 0 : 7);
  c.drawCapsule(AX + pose.hip[0] + 3, AY + pose.hip[1], AX + frontKnee[0], AY + frontKnee[1], 7.2, KEY_COLORS.secondaryLight, KEY_COLORS.secondaryDark, KEY_COLORS.secondaryHi);
  c.drawCapsule(AX + frontKnee[0], AY + frontKnee[1], AX + pose.frontFoot[0], AY + pose.frontFoot[1] - 6, 6.2, KEY_COLORS.secondaryLight, KEY_COLORS.secondaryDark, KEY_COLORS.secondaryHi);
  drawInsulatedBoot(c, pose.frontFoot, true);

  // 4. Utility jacket torso + reflective safety stripes + tool belt
  if (pose.lying) {
    c.drawCapsule(hx, hy, sx, sy, 12, KEY_COLORS.primaryLight, KEY_COLORS.primaryDark, KEY_COLORS.primaryHi);
  } else {
    c.fillPolygon(
      [
        [sx - 18, sy - 3],
        [sx + 18, sy - 3],
        [hx + 14, hy + 5],
        [hx - 14, hy + 5],
      ],
      KEY_COLORS.primaryLight,
    );
    c.fillPolygon(
      [
        [sx - 17, sy - 2],
        [sx + 1, sy - 2],
        [hx - 1, hy + 3],
        [hx - 13, hy + 3],
      ],
      KEY_COLORS.primaryHi,
    );
    c.fillPolygon(
      [
        [sx + 7, sy - 2],
        [sx + 18, sy - 2],
        [hx + 14, hy + 5],
        [hx + 5, hy + 5],
      ],
      KEY_COLORS.primaryDark,
    );
    // High-vis lightning stripe & utility tool belt
    c.fillRect(sx - 14, sy + 9, 29, 4, KEY_COLORS.forgeFxBright);
    c.fillShadedRect(hx - 16, hy - 3, 32, 7, KEY_COLORS.leatherHi, KEY_COLORS.leatherMid, KEY_COLORS.leatherDark, 1);
    c.fillRect(hx + 2, hy - 4, 8, 9, KEY_COLORS.forgeMetalHi);
  }

  // 5. Head
  drawVoltHead(c, pose);

  // 6. Front arm
  drawVoltArm(c, [pose.shoulder[0] + 8, pose.shoulder[1] + 2], pose.frontHand, true);

  pose.solidFx?.(c, pose);
  finishCharacterFrame(c);

  // Crackling backpack spark on charge/specials
  if (pose.coilCharge && !pose.hidePack && !pose.lying) {
    drawLightningBolt(c, sx - 20, sy - 22, AX + pose.frontHand[0], AY + pose.frontHand[1]);
  }
  pose.frontFx?.(c, pose);
  return c;
}

const VOLT_COMMON: Record<string, { duration: number; poses: VoltPose[] }> = {
  idle: {
    duration: 12,
    poses: [
      vp({ hip: [0, -48], shoulder: [2, -84], head: [4, -103] }),
      vp({ hip: [0, -51], shoulder: [2, -87], head: [4, -106], frontHand: [23, -67], backHand: [-19, -63] }),
      vp({ hip: [0, -49], shoulder: [2, -85], head: [4, -104], frontHand: [22, -65], backHand: [-18, -61], frontFx: (c) => c.fillCircle(AX - 18, AY - 108, 3, KEY_COLORS.white) }),
      vp({ hip: [0, -46], shoulder: [2, -82], head: [4, -101], frontHand: [21, -62], backHand: [-17, -59] }),
    ],
  },
  walk: {
    duration: 8,
    poses: [
      vp({ frontFoot: [22, 0], backFoot: [-20, -3], frontHand: [26, -64], backHand: [-22, -58] }),
      vp({ hip: [0, -51], shoulder: [2, -87], head: [4, -106], frontFoot: [5, 0], backFoot: [-5, 0] }),
      vp({ frontFoot: [-18, -3], backFoot: [22, 0], frontHand: [-12, -60], backHand: [22, -64] }),
      vp({ hip: [0, -51], shoulder: [2, -87], head: [4, -106], frontFoot: [4, 0], backFoot: [-4, 0] }),
    ],
  },
  run: {
    duration: 6,
    poses: [
      vp({ hip: [4, -45], shoulder: [16, -79], head: [22, -96], frontFoot: [28, -4], backFoot: [-28, -10], frontHand: [32, -64], backHand: [-24, -56], expr: 'fierce' }),
      vp({ hip: [4, -48], shoulder: [16, -82], head: [22, -99], frontFoot: [8, -8], backFoot: [-8, 0], expr: 'fierce' }),
      vp({ hip: [4, -45], shoulder: [16, -79], head: [22, -96], frontFoot: [-26, -10], backFoot: [28, -4], frontHand: [-16, -58], backHand: [28, -64], expr: 'fierce' }),
      vp({ hip: [4, -48], shoulder: [16, -82], head: [22, -99], frontFoot: [-6, 0], backFoot: [8, -8], expr: 'fierce' }),
    ],
  },
  jump: {
    duration: 10,
    poses: [
      vp({ hip: [0, -58], shoulder: [4, -94], head: [6, -112], frontFoot: [16, -24], backFoot: [-14, -18], frontHand: [24, -92], backHand: [-20, -82], expr: 'fierce' }),
      vp({ hip: [0, -54], shoulder: [0, -90], head: [2, -108], frontFoot: [18, -10], backFoot: [-18, -10], frontHand: [26, -70], backHand: [-24, -70] }),
    ],
  },
  punch: {
    duration: 5,
    poses: [
      vp({ hip: [-4, -46], shoulder: [-8, -82], head: [-5, -101], frontHand: [-6, -74], expr: 'fierce' }),
      vp({
        hip: [6, -48], shoulder: [12, -84], head: [14, -103], frontFoot: [24, 0], frontHand: [38, -76], expr: 'fierce',
        frontFx: (c) => drawLightningBolt(c, AX + 36, AY - 76, AX + 58, AY - 76),
      }),
      vp({ hip: [-4, -46], shoulder: [-8, -82], head: [-5, -101], backHand: [-26, -74], expr: 'fierce' }),
      vp({
        hip: [8, -48], shoulder: [14, -84], head: [16, -103], frontFoot: [26, 0], frontHand: [-12, -64], backHand: [42, -74], expr: 'fierce',
        frontFx: (c) => drawLightningBolt(c, AX + 40, AY - 74, AX + 62, AY - 74),
      }),
      vp({ hip: [-6, -40], shoulder: [-10, -76], head: [-8, -94], frontHand: [-14, -62], expr: 'fierce', coilCharge: true }),
      vp({
        hip: [10, -50], shoulder: [18, -86], head: [20, -105], frontFoot: [26, 0], frontHand: [42, -88], expr: 'fierce', coilCharge: true,
        frontFx: (c) => {
          c.fillCircle(AX + 52, AY - 88, 12, KEY_COLORS.fxCyan);
          c.fillCircle(AX + 52, AY - 88, 6, KEY_COLORS.white);
        },
      }),
    ],
  },
  runAttack: {
    duration: 6,
    poses: [
      vp({ hip: [-4, -40], shoulder: [10, -74], head: [16, -91], frontFoot: [14, 0], backFoot: [-24, 0], expr: 'fierce' }),
      vp({
        hip: [12, -46], shoulder: [26, -78], head: [32, -94], frontFoot: [26, -6], backFoot: [-28, -10],
        frontHand: [44, -76], backHand: [-22, -64], expr: 'fierce', coilCharge: true,
        frontFx: (c) => {
          drawLightningBolt(c, AX + 42, AY - 76, AX + 68, AY - 76);
          c.fillCircle(AX + 54, AY - 76, 8, KEY_COLORS.fxCyan);
        },
      }),
      vp({ hip: [4, -44], shoulder: [8, -80], head: [10, -99], frontFoot: [22, 0], backFoot: [-16, 0] }),
    ],
  },
  airAttack: {
    duration: 6,
    poses: [
      vp({ hip: [0, -52], shoulder: [-6, -86], head: [-4, -104], frontFoot: [-8, -24], backFoot: [-18, -20], expr: 'fierce' }),
      vp({
        hip: [4, -50], shoulder: [8, -84], head: [10, -102], frontFoot: [26, -24], backFoot: [-18, -24],
        frontHand: [36, -66], expr: 'fierce',
        frontFx: (c) => drawLightningBolt(c, AX + 32, AY - 66, AX + 56, AY - 46),
      }),
      vp({ hip: [0, -34], shoulder: [6, -68], head: [8, -86], frontFoot: [18, 0], backFoot: [-18, 0] }),
    ],
  },
  defend: {
    duration: 8,
    poses: [
      vp({ hip: [-6, -38], shoulder: [-4, -72], head: [-2, -90], frontHand: [18, -82], backHand: [12, -70], expr: 'fierce' }),
      vp({
        hip: [-8, -36], shoulder: [-6, -70], head: [-4, -88], frontHand: [22, -84], backHand: [16, -68], expr: 'fierce',
        frontFx: (c) => drawGuardGlint(c, 32),
      }),
    ],
  },
  hurt: {
    duration: 8,
    poses: [
      vp({ hip: [-8, -46], shoulder: [-18, -80], head: [-24, -97], frontHand: [8, -76], backHand: [-28, -82], expr: 'hurt' }),
      vp({ hip: [-12, -44], shoulder: [-24, -76], head: [-30, -94], frontHand: [4, -68], backHand: [-32, -74], expr: 'hurt' }),
    ],
  },
  fall: {
    duration: 10,
    poses: [
      vp({ hip: [-8, -54], shoulder: [-26, -74], head: [-40, -84], frontFoot: [24, -32], backFoot: [12, -22], expr: 'hurt', hidePack: true }),
      vp({ hip: [0, -16], shoulder: [-26, -22], head: [-42, -28], frontFoot: [38, -10], backFoot: [24, -18], lying: true, expr: 'hurt', hidePack: true }),
      vp({ hip: [0, -12], shoulder: [-24, -20], head: [-36, -32], frontFoot: [32, 0], backFoot: [18, -16], lying: true, expr: 'hurt', hidePack: true }),
    ],
  },
  getup: {
    duration: 10,
    poses: [
      vp({ hip: [-4, -26], shoulder: [8, -56], head: [14, -74], frontFoot: [18, 0], backFoot: [-18, 0], frontHand: [20, -20], expr: 'fierce' }),
      vp({ hip: [0, -40], shoulder: [4, -74], head: [6, -93], frontFoot: [16, 0], backFoot: [-16, 0] }),
    ],
  },
  ko: {
    duration: 16,
    poses: [
      vp({
        hip: [10, -16], shoulder: [-16, -18], head: [-36, -22],
        frontFoot: [46, -12], backFoot: [36, -18], frontHand: [-4, -12], backHand: [-22, -32],
        lying: true, expr: 'ko', dizzyStars: true, hidePack: true,
      }),
      vp({
        hip: [10, -16], shoulder: [-16, -18], head: [-36, -22],
        frontFoot: [46, -12], backFoot: [36, -18], frontHand: [-4, -12], backHand: [-22, -32],
        lying: true, expr: 'ko', dizzyStars: true, hidePack: true,
        frontFx: (c) => {
          c.fillCircle(AX - 26, AY - 50, 3.5, KEY_COLORS.fxCyan);
          c.fillCircle(AX - 42, AY - 44, 3, KEY_COLORS.forgeFxBright);
        },
      }),
    ],
  },
};

const VOLT_SPECIALS: Record<number, VoltPose[]> = {
  // 0 電弧掌: palm-thrust discharging jagged lightning arcs!
  0: [
    vp({ hip: [-6, -44], shoulder: [-12, -78], head: [-10, -97], frontHand: [-8, -72], expr: 'fierce', coilCharge: true }),
    vp({
      hip: [8, -46], shoulder: [16, -80], head: [18, -99], frontFoot: [26, 0], frontHand: [40, -76], expr: 'fierce', coilCharge: true,
      frontFx: (c) => {
        drawLightningBolt(c, AX + 40, AY - 82, AX + 70, AY - 94);
        drawLightningBolt(c, AX + 40, AY - 76, AX + 72, AY - 74);
        drawLightningBolt(c, AX + 40, AY - 70, AX + 68, AY - 56);
        c.fillCircle(AX + 44, AY - 76, 7, KEY_COLORS.white);
      },
    }),
    vp({ hip: [2, -48], shoulder: [4, -84], head: [6, -103] }),
  ],

  // 1 線圈陷阱: crouching to plant a sparking mini Tesla coil on the ground!
  1: [
    vp({ hip: [-2, -38], shoulder: [4, -72], head: [6, -91], frontHand: [20, -48], expr: 'fierce' }),
    vp({
      hip: [4, -30], shoulder: [14, -60], head: [16, -78], frontFoot: [22, 0], backFoot: [-20, 0],
      frontHand: [32, -16], backHand: [-14, -56], expr: 'fierce',
      solidFx: (c) => {
        c.fillShadedRect(AX + 38, AY - 26, 22, 22, KEY_COLORS.forgeMetalHi, KEY_COLORS.forgeMetalMid, KEY_COLORS.forgeMetalDark, 2);
        c.fillRect(AX + 42, AY - 34, 14, 8, KEY_COLORS.woodMid);
      },
      frontFx: (c) => {
        c.fillCircle(AX + 49, AY - 38, 7, KEY_COLORS.fxCyan);
        c.fillCircle(AX + 49, AY - 38, 3.5, KEY_COLORS.white);
        drawLightningBolt(c, AX + 49, AY - 38, AX + 66, AY - 50);
      },
    }),
    vp({ hip: [0, -44], shoulder: [4, -80], head: [6, -99] }),
  ],

  // 2 跳電瞬移: crackling electric phase-warp silhouette!
  2: [
    vp({ hip: [-4, -46], shoulder: [-4, -82], head: [-2, -101], frontHand: [10, -86], backHand: [-10, -86], expr: 'fierce', coilCharge: true }),
    vp({
      hip: [8, -50], shoulder: [14, -86], head: [16, -105], frontFoot: [22, -8], backFoot: [-16, -4],
      frontHand: [32, -78], backHand: [-22, -72], expr: 'fierce',
      backFx: (c) => {
        // Electric afterimage streaks behind warp!
        c.fillRect(AX - 54, AY - 104, 38, 6, KEY_COLORS.fxCyan);
        c.fillRect(AX - 62, AY - 78, 46, 8, KEY_COLORS.forgeFxBright);
        c.fillRect(AX - 50, AY - 48, 36, 6, KEY_COLORS.fxCyan);
      },
      frontFx: (c) => {
        drawLightningBolt(c, AX - 26, AY - 98, AX + 42, AY - 78);
        drawLightningBolt(c, AX - 20, AY - 44, AX + 40, AY - 62);
      },
    }),
    vp({ hip: [2, -48], shoulder: [4, -84], head: [6, -103] }),
  ],

  // 3 高壓波: twin-palm charge -> firing high-voltage beam!
  3: [
    vp({ hip: [-8, -44], shoulder: [-12, -78], head: [-10, -97], frontHand: [-8, -74], backHand: [-16, -68], expr: 'fierce', coilCharge: true }),
    vp({
      hip: [8, -44], shoulder: [16, -78], head: [18, -97], frontFoot: [26, 0], frontHand: [36, -74], backHand: [30, -68], expr: 'fierce', coilCharge: true,
      frontFx: (c) => {
        c.fillRect(AX + 40, AY - 84, 34, 18, KEY_COLORS.fxCyan);
        c.fillRect(AX + 40, AY - 79, 34, 8, KEY_COLORS.white);
        drawLightningBolt(c, AX + 36, AY - 75, AX + 74, AY - 75);
      },
    }),
    vp({ hip: [2, -48], shoulder: [4, -84], head: [6, -103] }),
  ],

  // 4 絕緣護罩: raising both insulated gloves inside a glowing cyan barrier dome!
  4: [
    vp({ hip: [0, -44], shoulder: [0, -80], head: [2, -99], frontHand: [18, -78], backHand: [-18, -78], expr: 'fierce' }),
    vp({
      hip: [0, -44], shoulder: [0, -80], head: [2, -99], frontHand: [26, -86], backHand: [-24, -86], expr: 'fierce',
      frontFx: (c) => {
        // Luminous cyan hexagonal/oval shield dome around Volt!
        c.drawArc(AX, AY - 68, 46, 53, 0, Math.PI * 2, KEY_COLORS.fxCyan);
        c.drawArc(AX, AY - 68, 48, 50, -2.5, -0.6, KEY_COLORS.white);
      },
    }),
    vp({ hip: [0, -48], shoulder: [2, -84], head: [4, -103] }),
  ],

  // 5 雷擊落: pointing skyward calling down a blinding thunderbolt!
  5: [
    vp({ hip: [-2, -48], shoulder: [0, -84], head: [2, -103], frontHand: [14, -118], backHand: [-16, -68], expr: 'fierce', coilCharge: true }),
    vp({
      hip: [4, -46], shoulder: [8, -82], head: [10, -101], frontFoot: [20, 0], frontHand: [26, -114], backHand: [-16, -68], expr: 'fierce',
      frontFx: (c) => {
        // Vertical lightning pillar striking down in front!
        c.fillRect(AX + 48, AY - 138, 16, 132, KEY_COLORS.fxCyan);
        c.fillRect(AX + 52, AY - 138, 8, 132, KEY_COLORS.white);
        drawLightningBolt(c, AX + 56, AY - 136, AX + 56, AY - 10);
        c.fillEllipse(AX + 56, AY - 8, 20, 6, KEY_COLORS.forgeFxBright);
      },
    }),
    vp({ hip: [0, -48], shoulder: [2, -84], head: [4, -103] }),
  ],
};

export function generateVoltSheet(outDir: string): void {
  const rows = ACTION_ORDER.map((name) => {
    if (name.startsWith('special')) {
      const slot = Number(name.slice('special'.length));
      return {
        name,
        duration: 8,
        frames: VOLT_SPECIALS[slot]!.map((pose) => drawVoltFrame(pose)),
      };
    }
    const spec = VOLT_COMMON[name]!;
    return {
      name,
      duration: spec.duration,
      frames: spec.poses.map((pose) => drawVoltFrame(pose)),
    };
  });
  packCharacterSheet160('volt', rows, outDir);
}
