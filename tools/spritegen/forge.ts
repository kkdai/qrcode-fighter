import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { KEY_COLORS, PixelCanvas } from './draw.ts';
import type { RGBA } from './draw.ts';
import { encodePng } from './png.ts';

const FRAME_SIZE = 160;
const AX = 80;
const AY = 148;
// 114px tall character * 0.83 = ~95px on 800x450 canvas (~1.15x enlarged for crisp mobile readability)
const FORGE_RENDER_SCALE = 0.83;

type Vec2 = readonly [number, number];
type Expression = 'neutral' | 'fierce' | 'hurt' | 'ko';
type HammerPose = {
  /** Handle grip point (local coords relative to AX, AY) */
  grip: Vec2;
  /** Direction angle in radians from grip to hammer head */
  angle: number;
  /** Handle length in px */
  len?: number;
  /** Scale multiplier for hammer head (e.g. 1.35 for 大槌落) */
  headScale?: number;
  /** Optional motion smear arc around grip */
  smear?: { startAngle: number; endAngle: number; rIn: number; rOut: number };
};

type ForgePose = {
  hip: Vec2;
  shoulder: Vec2;
  head: Vec2;
  frontFoot: Vec2;
  backFoot: Vec2;
  frontHand: Vec2;
  backHand: Vec2;
  /** Torso twist (-1 = coiled back, 0 = normal, +1 = lunging forward) */
  twist?: number;
  /** Headband tail flutter offset */
  bandDy?: number;
  expr?: Expression;
  lying?: boolean;
  dizzyStars?: boolean;
  hammer?: HammerPose | null;
  /** Custom FX drawn behind body (e.g. speed lines, back aura) */
  backFx?: (c: PixelCanvas, p: ForgePose) => void;
  /** Custom solid props drawn before outline (gets crisp ink outline) */
  solidFx?: (c: PixelCanvas, p: ForgePose) => void;
  /** Custom luminous energy FX drawn AFTER outline (glows cleanly without black ink!) */
  frontFx?: (c: PixelCanvas, p: ForgePose) => void;
};

function fp(p: Partial<ForgePose>): ForgePose {
  const frontHand = p.frontHand ?? [22, -56];
  return {
    hip: p.hip ?? [0, -44],
    shoulder: p.shoulder ?? [2, -80],
    head: p.head ?? [4, -99],
    frontFoot: p.frontFoot ?? [15, 0],
    backFoot: p.backFoot ?? [-15, 0],
    frontHand,
    backHand: p.backHand ?? [-18, -54],
    twist: p.twist ?? 0,
    bandDy: p.bandDy ?? 0,
    expr: p.expr ?? 'neutral',
    lying: p.lying ?? false,
    dizzyStars: p.dizzyStars ?? false,
    hammer:
      p.hammer === undefined
        ? { grip: frontHand, angle: -0.65, len: 28, headScale: 1 }
        : p.hammer,
    backFx: p.backFx,
    solidFx: p.solidFx,
    frontFx: p.frontFx,
  };
}

function solveKnee(hip: Vec2, foot: Vec2, bendForward: number): Vec2 {
  const mx = (hip[0] + foot[0]) / 2;
  const my = (hip[1] + foot[1]) / 2;
  return [mx + bendForward, my - 2];
}

function solveElbow(shoulder: Vec2, hand: Vec2, bendBack: number): Vec2 {
  const mx = (shoulder[0] + hand[0]) / 2;
  const my = (shoulder[1] + hand[1]) / 2;
  return [mx + bendBack, my + 5];
}

function drawRotatedBox(
  c: PixelCanvas,
  cx: number,
  cy: number,
  w: number,
  h: number,
  angle: number,
  hi: RGBA,
  mid: RGBA,
  dark: RGBA,
  outline = true,
): void {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const hw = w / 2;
  const hh = h / 2;
  const pad = Math.ceil(Math.hypot(hw, hh)) + 2;
  const x0 = Math.floor(cx - pad);
  const x1 = Math.ceil(cx + pad);
  const y0 = Math.floor(cy - pad);
  const y1 = Math.ceil(cy + pad);

  for (let py = y0; py <= y1; py += 1) {
    for (let px = x0; px <= x1; px += 1) {
      const dx = px - cx;
      const dy = py - cy;
      // Rotate into box local coords
      const lx = dx * cos + dy * sin;
      const ly = -dx * sin + dy * cos;
      if (Math.abs(lx) > hw || Math.abs(ly) > hh) continue;

      if (outline && (Math.abs(lx) > hw - 1.3 || Math.abs(ly) > hh - 1.3)) {
        c.setPixel(px, py, KEY_COLORS.forgeOutline);
      } else {
        // Directional 3-tone shading in world space (light from top-left)
        const worldLight = (-dx - dy) / Math.max(1, pad);
        if (ly < -hh + 3.5 || worldLight > 0.25) {
          c.setPixel(px, py, hi);
        } else if (ly > hh - 3.5 || worldLight < -0.2) {
          c.setPixel(px, py, dark);
        } else {
          c.setPixel(px, py, mid);
        }
      }
    }
  }
}

function drawHammerSmear(c: PixelCanvas, hm: HammerPose): void {
  if (!hm.smear) return;
  const gx = AX + hm.grip[0];
  const gy = AY + hm.grip[1];
  c.drawArc(gx, gy, hm.smear.rIn, hm.smear.rOut, hm.smear.startAngle, hm.smear.endAngle, KEY_COLORS.fxGlow);
  c.drawArc(
    gx,
    gy,
    hm.smear.rIn + (hm.smear.rOut - hm.smear.rIn) * 0.45,
    hm.smear.rOut,
    hm.smear.startAngle,
    hm.smear.endAngle,
    KEY_COLORS.forgeFxBright,
  );
  c.drawArc(
    gx,
    gy,
    hm.smear.rOut - 2.5,
    hm.smear.rOut,
    hm.smear.startAngle,
    hm.smear.endAngle,
    KEY_COLORS.white,
  );
}

function drawHammer(c: PixelCanvas, hm: HammerPose): void {
  const gx = AX + hm.grip[0];
  const gy = AY + hm.grip[1];
  const len = hm.len ?? 28;
  const hs = hm.headScale ?? 1;
  const cos = Math.cos(hm.angle);
  const sin = Math.sin(hm.angle);

  // Pommel sticking slightly past back of hand
  const px0 = gx - cos * 8;
  const py0 = gy - sin * 8;
  const hx = gx + cos * len;
  const hy = gy + sin * len;

  // Wooden handle (3-tone)
  c.drawCapsule(px0, py0, hx, hy, 3.2, KEY_COLORS.woodMid, KEY_COLORS.woodDark, KEY_COLORS.woodHi);
  c.fillCircle(px0, py0, 3.6, KEY_COLORS.forgeMetalDark);
  c.fillCircle(px0 - 1, py0 - 1, 1.8, KEY_COLORS.forgeMetalMid);

  // Beveled steel hammer head perpendicular to handle
  const headW = Math.round(16 * hs);
  const headH = Math.round(28 * hs);
  drawRotatedBox(
    c,
    hx,
    hy,
    headW,
    headH,
    hm.angle,
    KEY_COLORS.forgeMetalHi,
    KEY_COLORS.forgeMetalMid,
    KEY_COLORS.forgeMetalDark,
    true,
  );

  // Specular glint stripe on top-left face of hammer head
  const glintX = hx - cos * 2 - sin * (headH * 0.22);
  const glintY = hy - sin * 2 + cos * (headH * 0.22);
  c.fillCircle(glintX, glintY, Math.max(1.5, 2.2 * hs), KEY_COLORS.white);
}

function drawBoot(c: PixelCanvas, foot: Vec2, isFront: boolean): void {
  const fx = AX + foot[0];
  const fy = AY + foot[1];
  const hi = isFront ? KEY_COLORS.leatherHi : KEY_COLORS.leatherMid;
  const mid = isFront ? KEY_COLORS.leatherMid : KEY_COLORS.leatherDark;
  const dark = KEY_COLORS.leatherDark;

  // Boot body
  c.fillShadedRect(fx - 9, fy - 11, 18, 9, hi, mid, dark, 2);
  // Steel toe-cap (front of boot)
  c.fillShadedRect(fx + 3, fy - 9, 8, 7, KEY_COLORS.forgeMetalHi, KEY_COLORS.forgeMetalMid, KEY_COLORS.forgeMetalDark, 1);
  // Thick dark sole
  c.fillRect(fx - 10, fy - 3, 22, 3, KEY_COLORS.forgeOutline);
}

function drawArm(
  c: PixelCanvas,
  shoulder: Vec2,
  hand: Vec2,
  bendBack: number,
  isFront: boolean,
): void {
  const sx = AX + shoulder[0];
  const sy = AY + shoulder[1];
  const hx = AX + hand[0];
  const hy = AY + hand[1];
  const elbow = solveElbow(shoulder, hand, bendBack);
  const ex = AX + elbow[0];
  const ey = AY + elbow[1];

  const skinMid = isFront ? KEY_COLORS.forgeSkinMid : KEY_COLORS.forgeSkinDark;
  const skinHi = isFront ? KEY_COLORS.forgeSkinHi : KEY_COLORS.forgeSkinMid;

  // Muscular upper arm (bicep) + short tunic sleeve
  c.drawCapsule(sx, sy, ex, ey, 7.2, skinMid, KEY_COLORS.forgeSkinDark, skinHi);
  const slX = sx + (ex - sx) * 0.42;
  const slY = sy + (ey - sy) * 0.42;
  c.drawCapsule(
    sx,
    sy,
    slX,
    slY,
    8.2,
    isFront ? KEY_COLORS.primaryLight : KEY_COLORS.primaryDark,
    KEY_COLORS.primaryDark,
    isFront ? KEY_COLORS.primaryHi : undefined,
  );

  // Thick forearm
  c.drawCapsule(ex, ey, hx, hy, 6.2, skinMid, KEY_COLORS.forgeSkinDark, skinHi);

  // Leather wrist bracer with metal stud
  const bx0 = ex + (hx - ex) * 0.45;
  const by0 = ey + (hy - ey) * 0.45;
  const bx1 = ex + (hx - ex) * 0.85;
  const by1 = ey + (hy - ey) * 0.85;
  c.drawCapsule(bx0, by0, bx1, by1, 6.6, KEY_COLORS.leatherMid, KEY_COLORS.leatherDark, KEY_COLORS.leatherHi);
  c.fillCircle((bx0 + bx1) / 2, (by0 + by1) / 2, 1.8, KEY_COLORS.forgeMetalHi);

  // Big clenched fist
  c.fillShadedEllipse(hx, hy, 7.2, 6.6, skinHi, skinMid, KEY_COLORS.forgeSkinDark);
  // Knuckle line
  c.fillRect(hx + 1, hy - 2, 4, 2, KEY_COLORS.forgeSkinDark);
}

function drawTorso(c: PixelCanvas, pose: ForgePose): void {
  const hx = AX + pose.hip[0];
  const hy = AY + pose.hip[1];
  const sx = AX + pose.shoulder[0];
  const sy = AY + pose.shoulder[1];
  const tw = (pose.twist ?? 0) * 5;

  if (pose.lying) {
    // Broad horizontal torso for fall/down/ko
    c.drawCapsule(hx, hy, sx, sy, 15, KEY_COLORS.primaryLight, KEY_COLORS.primaryDark, KEY_COLORS.primaryHi);
    // Leather apron draped across middle
    c.drawCapsule(
      hx + (sx - hx) * 0.15,
      hy + (sy - hy) * 0.15 - 2,
      hx + (sx - hx) * 0.78,
      hy + (sy - hy) * 0.78 - 2,
      11,
      KEY_COLORS.leatherMid,
      KEY_COLORS.leatherDark,
      KEY_COLORS.leatherHi,
    );
    return;
  }

  // Inverted-triangle muscular torso polygon (wide shoulders -> tapered waist)
  const shoulderHalfW = 24;
  const waistHalfW = 15;
  const torsoPts: Vec2[] = [
    [sx - shoulderHalfW + tw * 0.5, sy - 4],
    [sx + shoulderHalfW + tw * 0.5, sy - 4],
    [hx + waistHalfW, hy + 4],
    [hx - waistHalfW, hy + 4],
  ];
  c.fillPolygon(torsoPts, KEY_COLORS.primaryLight);

  // Top-left chest highlight
  const hiPts: Vec2[] = [
    [sx - shoulderHalfW + 2 + tw * 0.5, sy - 3],
    [sx + 2 + tw * 0.5, sy - 3],
    [hx - 2, hy - 8],
    [hx - waistHalfW + 2, hy - 8],
  ];
  c.fillPolygon(hiPts, KEY_COLORS.primaryHi);

  // Right-side shadow
  const darkPts: Vec2[] = [
    [sx + 10 + tw * 0.5, sy - 3],
    [sx + shoulderHalfW + tw * 0.5, sy - 3],
    [hx + waistHalfW, hy + 4],
    [hx + 6, hy + 4],
  ];
  c.fillPolygon(darkPts, KEY_COLORS.primaryDark);

  // Broad muscular deltoid caps
  c.fillShadedEllipse(sx - 20 + tw * 0.4, sy + 2, 10, 9, KEY_COLORS.primaryHi, KEY_COLORS.primaryLight, KEY_COLORS.primaryDark);
  c.fillShadedEllipse(sx + 19 + tw * 0.4, sy + 2, 10, 9, KEY_COLORS.primaryHi, KEY_COLORS.primaryLight, KEY_COLORS.primaryDark);

  // Heavy blacksmith leather apron (bib + skirt)
  const apronPts: Vec2[] = [
    [sx - 12 + tw * 0.6, sy + 3],
    [sx + 14 + tw * 0.6, sy + 3],
    [hx + 16, hy + 18],
    [hx - 14, hy + 18],
  ];
  c.fillPolygon(apronPts, KEY_COLORS.leatherMid);

  // Apron top-left highlight & right shadow
  c.fillPolygon(
    [
      [sx - 11 + tw * 0.6, sy + 4],
      [sx - 1 + tw * 0.6, sy + 4],
      [hx - 2, hy + 16],
      [hx - 13, hy + 16],
    ],
    KEY_COLORS.leatherHi,
  );
  c.fillPolygon(
    [
      [sx + 7 + tw * 0.6, sy + 4],
      [sx + 14 + tw * 0.6, sy + 4],
      [hx + 16, hy + 18],
      [hx + 8, hy + 18],
    ],
    KEY_COLORS.leatherDark,
  );
  // Apron pocket & stitching
  c.fillRect(hx - 4, hy - 14, 14, 9, KEY_COLORS.leatherDark);
  c.fillRect(hx - 3, hy - 13, 12, 7, KEY_COLORS.leatherMid);
  c.fillRect(hx - 3, hy - 13, 12, 1, KEY_COLORS.leatherHi);
  // Apron neck strap
  c.drawCapsule(sx - 10 + tw * 0.5, sy - 6, sx - 9 + tw * 0.6, sy + 4, 2, KEY_COLORS.leatherDark);
  c.drawCapsule(sx + 11 + tw * 0.5, sy - 6, sx + 12 + tw * 0.6, sy + 4, 2, KEY_COLORS.leatherDark);

  // Heavy waist belt + accent buckle
  c.fillShadedRect(hx - 16, hy - 4, 33, 7, KEY_COLORS.forgeOutline, KEY_COLORS.leatherDark, KEY_COLORS.forgeOutline, 1);
  c.fillShadedRect(hx + 1, hy - 5, 10, 9, KEY_COLORS.accentHi, KEY_COLORS.accentLight, KEY_COLORS.accentDark, 1);
  c.fillRect(hx + 4, hy - 2, 4, 3, KEY_COLORS.leatherDark);
}

function drawHead(c: PixelCanvas, pose: ForgePose): void {
  const cx = AX + pose.head[0];
  const cy = AY + pose.head[1];
  const expr = pose.expr ?? 'neutral';

  // Thick muscular neck
  c.fillShadedRect(cx - 8, cy + 8, 15, 10, KEY_COLORS.forgeSkinHi, KEY_COLORS.forgeSkinMid, KEY_COLORS.forgeSkinDark, 2);

  // Flowing headband tail behind head
  const bdy = pose.bandDy ?? 0;
  c.drawCapsule(cx - 12, cy - 6, cx - 25, cy - 2 + bdy, 3.2, KEY_COLORS.accentLight, KEY_COLORS.accentDark, KEY_COLORS.accentHi);
  c.drawCapsule(cx - 12, cy - 4, cx - 22, cy + 5 + bdy, 2.5, KEY_COLORS.accentDark);

  // Head shape (3-tone skin)
  c.fillShadedEllipse(cx, cy, 14, 15, KEY_COLORS.forgeSkinHi, KEY_COLORS.forgeSkinMid, KEY_COLORS.forgeSkinDark);

  // Ear
  c.fillShadedEllipse(cx - 11, cy + 1, 3.5, 4.5, KEY_COLORS.forgeSkinHi, KEY_COLORS.forgeSkinMid, KEY_COLORS.forgeSkinDark);

  // Spiky short hair on top (3-tone)
  c.fillShadedEllipse(cx - 2, cy - 11, 14, 7, KEY_COLORS.hairHi, KEY_COLORS.hairLight, KEY_COLORS.hairDark);
  c.fillPolygon(
    [
      [cx - 15, cy - 10],
      [cx - 10, cy - 20],
      [cx - 2, cy - 14],
      [cx + 4, cy - 21],
      [cx + 12, cy - 12],
    ],
    KEY_COLORS.hairLight,
  );
  c.fillPolygon(
    [
      [cx - 13, cy - 12],
      [cx - 10, cy - 19],
      [cx - 4, cy - 14],
    ],
    KEY_COLORS.hairHi,
  );

  // Blacksmith headband (accent 3-tone)
  c.fillShadedRect(cx - 14, cy - 10, 28, 6, KEY_COLORS.accentHi, KEY_COLORS.accentLight, KEY_COLORS.accentDark, 1);

  // Full rugged blacksmith beard (3-tone)
  c.fillShadedEllipse(cx + 3, cy + 10, 12, 8, KEY_COLORS.hairHi, KEY_COLORS.hairLight, KEY_COLORS.hairDark);
  c.fillShadedRect(cx - 6, cy + 6, 20, 8, KEY_COLORS.hairHi, KEY_COLORS.hairLight, KEY_COLORS.hairDark, 1);

  // Nose
  c.fillRect(cx + 6, cy - 1, 4, 4, KEY_COLORS.forgeSkinDark);
  c.fillRect(cx + 7, cy - 1, 2, 2, KEY_COLORS.forgeSkinHi);

  // Facial expression!
  if (expr === 'ko') {
    // X-eyes
    for (let d = -2; d <= 2; d += 1) {
      c.setPixel(cx + 4 + d, cy - 3 + d, KEY_COLORS.forgeOutline);
      c.setPixel(cx + 4 + d, cy - 3 - d, KEY_COLORS.forgeOutline);
      c.setPixel(cx + 10 + d, cy - 3 + d, KEY_COLORS.forgeOutline);
      c.setPixel(cx + 10 + d, cy - 3 - d, KEY_COLORS.forgeOutline);
    }
    // Slack open mouth
    c.fillRect(cx + 4, cy + 5, 6, 4, KEY_COLORS.forgeOutline);
  } else if (expr === 'hurt') {
    // Wincing squeezed-shut eyes (> <)
    c.fillRect(cx + 2, cy - 4, 4, 2, KEY_COLORS.forgeOutline);
    c.fillRect(cx + 4, cy - 2, 3, 2, KEY_COLORS.forgeOutline);
    c.fillRect(cx + 9, cy - 4, 4, 2, KEY_COLORS.forgeOutline);
    c.fillRect(cx + 8, cy - 2, 3, 2, KEY_COLORS.forgeOutline);
    // Open grimacing mouth
    c.fillRect(cx + 3, cy + 4, 9, 5, KEY_COLORS.forgeOutline);
    c.fillRect(cx + 4, cy + 5, 7, 2, KEY_COLORS.white);
  } else if (expr === 'fierce') {
    // Furrowed angry brow
    c.drawCapsule(cx + 1, cy - 6, cx + 13, cy - 4, 1.3, KEY_COLORS.hairDark);
    // Intense eyes with white sclera
    c.fillRect(cx + 3, cy - 4, 4, 3, KEY_COLORS.white);
    c.fillRect(cx + 5, cy - 4, 2, 3, KEY_COLORS.forgeOutline);
    c.fillRect(cx + 9, cy - 4, 4, 3, KEY_COLORS.white);
    c.fillRect(cx + 11, cy - 4, 2, 3, KEY_COLORS.forgeOutline);
    // Gritted teeth! (咬牙)
    c.fillRect(cx + 2, cy + 4, 10, 5, KEY_COLORS.forgeOutline);
    c.fillRect(cx + 3, cy + 5, 8, 3, KEY_COLORS.white);
    c.setPixel(cx + 6, cy + 6, KEY_COLORS.forgeOutline);
    c.setPixel(cx + 9, cy + 6, KEY_COLORS.forgeOutline);
  } else {
    // Neutral determined brow & eyes
    c.fillRect(cx + 2, cy - 6, 11, 2, KEY_COLORS.hairDark);
    c.fillRect(cx + 3, cy - 4, 3, 3, KEY_COLORS.white);
    c.fillRect(cx + 5, cy - 4, 2, 3, KEY_COLORS.forgeOutline);
    c.fillRect(cx + 9, cy - 4, 3, 3, KEY_COLORS.white);
    c.fillRect(cx + 11, cy - 4, 2, 3, KEY_COLORS.forgeOutline);
    // Confident slight grin
    c.fillRect(cx + 4, cy + 5, 6, 2, KEY_COLORS.forgeOutline);
  }

  if (pose.dizzyStars) {
    c.fillCircle(cx - 8, cy - 22, 3, KEY_COLORS.forgeFxBright);
    c.fillCircle(cx + 4, cy - 25, 3.5, KEY_COLORS.fxGlow);
    c.fillCircle(cx + 15, cy - 20, 2.5, KEY_COLORS.forgeFxBright);
  }
}

function drawForgeFrame(pose: ForgePose): PixelCanvas {
  const c = new PixelCanvas(FRAME_SIZE, FRAME_SIZE);

  pose.backFx?.(c, pose);

  // 1. Back leg + boot
  const backKnee = solveKnee(pose.hip, pose.backFoot, pose.lying ? 0 : 6);
  c.drawCapsule(
    AX + pose.hip[0] - 4,
    AY + pose.hip[1],
    AX + backKnee[0],
    AY + backKnee[1],
    8.5,
    KEY_COLORS.secondaryDark,
    KEY_COLORS.forgeOutline,
  );
  c.drawCapsule(
    AX + backKnee[0],
    AY + backKnee[1],
    AX + pose.backFoot[0],
    AY + pose.backFoot[1] - 6,
    7.2,
    KEY_COLORS.secondaryDark,
  );
  drawBoot(c, pose.backFoot, false);

  // 2. Back arm
  drawArm(c, [pose.shoulder[0] - 12, pose.shoulder[1] + 2], pose.backHand, -6, false);

  // 3. Front leg + boot
  const frontKnee = solveKnee(pose.hip, pose.frontFoot, pose.lying ? 0 : 8);
  c.drawCapsule(
    AX + pose.hip[0] + 4,
    AY + pose.hip[1],
    AX + frontKnee[0],
    AY + frontKnee[1],
    9,
    KEY_COLORS.secondaryLight,
    KEY_COLORS.secondaryDark,
    KEY_COLORS.secondaryHi,
  );
  c.drawCapsule(
    AX + frontKnee[0],
    AY + frontKnee[1],
    AX + pose.frontFoot[0],
    AY + pose.frontFoot[1] - 6,
    7.6,
    KEY_COLORS.secondaryLight,
    KEY_COLORS.secondaryDark,
    KEY_COLORS.secondaryHi,
  );
  drawBoot(c, pose.frontFoot, true);

  // 4. Broad inverted-triangle torso + leather apron
  drawTorso(c, pose);

  // 5. Expressive head
  drawHead(c, pose);

  // 6. Front arm
  drawArm(c, [pose.shoulder[0] + 10, pose.shoulder[1] + 2], pose.frontHand, -5, true);

  // 7. Sledgehammer + solid special props
  if (pose.hammer) {
    drawHammer(c, pose.hammer);
  }
  pose.solidFx?.(c, pose);

  // Crisp 2px dark outer silhouette outline on character & solid weapons
  c.addOutline(KEY_COLORS.forgeOutline);
  c.addOutline(KEY_COLORS.forgeOutline);

  // 8. Luminous energy FX (smear arcs, sparks, waves, guard barrier) drawn cleanly after outline
  if (pose.hammer?.smear) {
    drawHammerSmear(c, pose.hammer);
  }
  pose.frontFx?.(c, pose);

  return c;
}

const FORGE_COMMON: Record<string, { duration: number; poses: ForgePose[] }> = {
  idle: {
    duration: 12,
    poses: [
      fp({
        hip: [0, -44], shoulder: [2, -80], head: [4, -99],
        frontHand: [22, -56], backHand: [-20, -54], bandDy: 0,
        hammer: { grip: [22, -56], angle: -0.72, len: 28 },
      }),
      fp({
        hip: [0, -47], shoulder: [2, -84], head: [4, -103],
        frontHand: [24, -61], backHand: [-22, -58], bandDy: -3,
        hammer: { grip: [24, -61], angle: -0.58, len: 28 },
      }),
      fp({
        hip: [0, -45], shoulder: [2, -82], head: [4, -101],
        frontHand: [23, -58], backHand: [-20, -56], bandDy: 1,
        hammer: { grip: [23, -58], angle: -0.52, len: 28 },
      }),
      fp({
        hip: [0, -42], shoulder: [2, -78], head: [4, -97],
        frontHand: [21, -54], backHand: [-19, -52], bandDy: 4,
        hammer: { grip: [21, -54], angle: -0.66, len: 28 },
      }),
    ],
  },
  walk: {
    duration: 8,
    poses: [
      fp({ frontFoot: [22, 0], backFoot: [-20, -3], frontHand: [26, -58], backHand: [-22, -52], bandDy: 2 }),
      fp({ hip: [0, -46], shoulder: [2, -82], head: [4, -101], frontFoot: [6, 0], backFoot: [-6, 0], frontHand: [18, -56], backHand: [-14, -56], bandDy: 0 }),
      fp({ frontFoot: [-18, -3], backFoot: [22, 0], frontHand: [10, -54], backHand: [18, -58], bandDy: -2 }),
      fp({ hip: [0, -46], shoulder: [2, -82], head: [4, -101], frontFoot: [4, 0], backFoot: [-4, 0], frontHand: [20, -56], backHand: [-16, -55], bandDy: 1 }),
    ],
  },
  run: {
    duration: 6,
    poses: [
      fp({
        hip: [4, -42], shoulder: [15, -76], head: [21, -93],
        frontFoot: [28, -4], backFoot: [-28, -10],
        frontHand: [32, -62], backHand: [-26, -50],
        twist: 0.7, bandDy: -4, expr: 'fierce',
        hammer: { grip: [32, -62], angle: -2.4, len: 26 },
      }),
      fp({
        hip: [4, -45], shoulder: [15, -79], head: [21, -96],
        frontFoot: [8, -7], backFoot: [-8, 0],
        frontHand: [22, -56], backHand: [-10, -56],
        twist: 0.5, bandDy: -2, expr: 'fierce',
        hammer: { grip: [22, -56], angle: -2.2, len: 26 },
      }),
      fp({
        hip: [4, -42], shoulder: [15, -76], head: [21, -93],
        frontFoot: [-26, -10], backFoot: [28, -4],
        frontHand: [-16, -52], backHand: [30, -60],
        twist: 0.7, bandDy: -5, expr: 'fierce',
        hammer: { grip: [-16, -52], angle: -2.6, len: 26 },
      }),
      fp({
        hip: [4, -45], shoulder: [15, -79], head: [21, -96],
        frontFoot: [-6, 0], backFoot: [8, -7],
        frontHand: [14, -58], backHand: [6, -56],
        twist: 0.5, bandDy: -1, expr: 'fierce',
        hammer: { grip: [14, -58], angle: -2.3, len: 26 },
      }),
    ],
  },
  jump: {
    duration: 10,
    poses: [
      fp({
        hip: [0, -56], shoulder: [4, -92], head: [6, -110],
        frontFoot: [16, -24], backFoot: [-14, -18],
        frontHand: [24, -90], backHand: [-22, -78],
        expr: 'fierce', bandDy: 6,
        hammer: { grip: [24, -90], angle: -1.3, len: 26 },
      }),
      fp({
        hip: [0, -52], shoulder: [0, -88], head: [2, -106],
        frontFoot: [18, -10], backFoot: [-18, -10],
        frontHand: [28, -68], backHand: [-26, -68],
        bandDy: -5,
        hammer: { grip: [28, -68], angle: -0.4, len: 26 },
      }),
    ],
  },
  punch: {
    duration: 5,
    poses: [
      // jab1 windup
      fp({
        hip: [-4, -43], shoulder: [-8, -78], head: [-5, -97],
        frontFoot: [14, 0], backFoot: [-18, 0],
        frontHand: [-10, -72], backHand: [-22, -62],
        twist: -0.9, expr: 'fierce',
        hammer: { grip: [-10, -72], angle: -2.3, len: 26 },
      }),
      // jab1 strike (hammer swing with arc smear!)
      fp({
        hip: [6, -44], shoulder: [12, -80], head: [14, -99],
        frontFoot: [24, 0], backFoot: [-16, 0],
        frontHand: [36, -74], backHand: [-20, -64],
        twist: 1.0, expr: 'fierce',
        hammer: {
          grip: [36, -74],
          angle: 0.1,
          len: 26,
          smear: { startAngle: -1.3, endAngle: 0.25, rIn: 14, rOut: 32 },
        },
      }),
      // jab2 windup (back fist coiled)
      fp({
        hip: [-5, -43], shoulder: [-10, -78], head: [-6, -97],
        frontFoot: [18, 0], backFoot: [-18, 0],
        frontHand: [-14, -66], backHand: [-26, -74],
        twist: -1.0, expr: 'fierce',
        hammer: { grip: [-14, -66], angle: -2.6, len: 24 },
      }),
      // jab2 strike (heavy straight cross punch)
      fp({
        hip: [8, -43], shoulder: [16, -79], head: [18, -98],
        frontFoot: [26, 0], backFoot: [-18, 0],
        frontHand: [-16, -64], backHand: [42, -74],
        twist: 1.1, expr: 'fierce',
        hammer: { grip: [-16, -64], angle: -2.5, len: 24 },
        frontFx: (c) => {
          c.fillEllipse(AX + 54, AY - 74, 14, 7, KEY_COLORS.fxGlow);
          c.fillEllipse(AX + 56, AY - 74, 8, 4, KEY_COLORS.forgeFxBright);
        },
      }),
      // jab3 deep windup (low crouch before massive uppercut)
      fp({
        hip: [-6, -34], shoulder: [-12, -68], head: [-10, -86],
        frontFoot: [18, 0], backFoot: [-22, 0],
        frontHand: [-20, -48], backHand: [-24, -62],
        twist: -1.1, expr: 'fierce',
        hammer: { grip: [-20, -48], angle: 2.3, len: 28, headScale: 1.1 },
      }),
      // jab3 burst (rising uppercut hammer sweep with huge golden arc!)
      fp({
        hip: [8, -48], shoulder: [16, -86], head: [16, -105],
        frontFoot: [24, 0], backFoot: [-14, 0],
        frontHand: [36, -98], backHand: [-18, -62],
        twist: 1.2, expr: 'fierce',
        hammer: {
          grip: [36, -98],
          angle: -0.95,
          len: 28,
          headScale: 1.15,
          smear: { startAngle: -1.1, endAngle: 0.75, rIn: 16, rOut: 36 },
        },
      }),
    ],
  },
  runAttack: {
    duration: 6,
    poses: [
      fp({
        hip: [-4, -36], shoulder: [10, -68], head: [16, -85],
        frontFoot: [14, 0], backFoot: [-26, 0],
        frontHand: [-16, -62], backHand: [-24, -56],
        twist: -0.8, expr: 'fierce',
        hammer: { grip: [-16, -62], angle: -2.4, len: 28 },
      }),
      fp({
        hip: [8, -42], shoulder: [20, -74], head: [26, -90],
        frontFoot: [24, -6], backFoot: [-28, -10],
        frontHand: [32, -72], backHand: [-20, -58],
        twist: 1.2, expr: 'fierce',
        hammer: {
          grip: [32, -72],
          angle: 0.05,
          len: 26,
          headScale: 1.1,
          smear: { startAngle: -1.2, endAngle: 0.4, rIn: 14, rOut: 32 },
        },
        backFx: (c) => {
          c.fillRect(AX - 56, AY - 88, 28, 4, KEY_COLORS.white);
          c.fillRect(AX - 62, AY - 68, 34, 4, KEY_COLORS.forgeFxBright);
          c.fillRect(AX - 50, AY - 48, 24, 4, KEY_COLORS.fxGlow);
        },
      }),
      fp({
        hip: [5, -40], shoulder: [10, -76], head: [12, -95],
        frontFoot: [24, 0], backFoot: [-18, 0],
        frontHand: [30, -58], backHand: [-16, -54],
        hammer: { grip: [30, -58], angle: 0.45, len: 26 },
      }),
    ],
  },
  airAttack: {
    duration: 6,
    poses: [
      fp({
        hip: [0, -48], shoulder: [-8, -82], head: [-5, -100],
        frontFoot: [-8, -22], backFoot: [-20, -18],
        frontHand: [-10, -96], backHand: [-22, -80],
        expr: 'fierce',
        hammer: { grip: [-10, -96], angle: -2.0, len: 24, headScale: 1.05 },
      }),
      fp({
        hip: [4, -48], shoulder: [10, -82], head: [12, -100],
        frontFoot: [22, -20], backFoot: [-18, -24],
        frontHand: [28, -64], backHand: [-20, -74],
        expr: 'fierce',
        hammer: {
          grip: [28, -64],
          angle: 0.6,
          len: 26,
          headScale: 1.1,
          smear: { startAngle: -1.4, endAngle: 0.75, rIn: 14, rOut: 32 },
        },
      }),
      fp({
        hip: [0, -32], shoulder: [8, -66], head: [11, -84],
        frontFoot: [20, 0], backFoot: [-20, 0],
        frontHand: [24, -42], backHand: [-16, -46],
        hammer: { grip: [24, -42], angle: 0.75, len: 26 },
      }),
    ],
  },
  defend: {
    duration: 8,
    poses: [
      fp({
        hip: [-6, -34], shoulder: [-4, -68], head: [-2, -86],
        frontFoot: [18, 0], backFoot: [-20, 0],
        frontHand: [18, -82], backHand: [12, -70],
        twist: -0.4, expr: 'fierce',
        hammer: { grip: [18, -82], angle: 1.45, len: 26 },
      }),
      fp({
        hip: [-8, -32], shoulder: [-6, -65], head: [-4, -83],
        frontFoot: [20, 0], backFoot: [-22, 0],
        frontHand: [22, -84], backHand: [16, -68],
        twist: -0.5, expr: 'fierce',
        hammer: { grip: [22, -84], angle: 1.52, len: 28, headScale: 1.08 },
        frontFx: (c) => {
          c.fillRect(AX + 32, AY - 98, 5, 68, KEY_COLORS.fxCyan);
          c.fillRect(AX + 34, AY - 92, 2, 56, KEY_COLORS.white);
        },
      }),
    ],
  },
  hurt: {
    duration: 8,
    poses: [
      fp({
        hip: [-8, -43], shoulder: [-18, -78], head: [-24, -95],
        frontFoot: [12, 0], backFoot: [-22, 0],
        frontHand: [10, -76], backHand: [-30, -82],
        expr: 'hurt', bandDy: -4,
        hammer: { grip: [10, -76], angle: -1.1, len: 26 },
      }),
      fp({
        hip: [-12, -41], shoulder: [-24, -75], head: [-30, -92],
        frontFoot: [8, 0], backFoot: [-26, 0],
        frontHand: [6, -68], backHand: [-34, -74],
        expr: 'hurt', bandDy: -7,
        hammer: { grip: [6, -68], angle: -0.8, len: 26 },
      }),
    ],
  },
  fall: {
    duration: 10,
    poses: [
      fp({
        hip: [-8, -54], shoulder: [-28, -74], head: [-42, -84],
        frontFoot: [24, -32], backFoot: [12, -22],
        frontHand: [-14, -92], backHand: [-34, -60],
        expr: 'hurt', hammer: null,
      }),
      fp({
        hip: [0, -18], shoulder: [-28, -24], head: [-44, -30],
        frontFoot: [38, -10], backFoot: [24, -20],
        frontHand: [-10, -32], backHand: [-32, -14],
        lying: true, expr: 'hurt', hammer: null,
      }),
      fp({
        hip: [0, -14], shoulder: [-26, -22], head: [-38, -34],
        frontFoot: [32, 0], backFoot: [18, -18],
        frontHand: [-8, -16], backHand: [-28, -8],
        lying: true, expr: 'hurt', hammer: null,
      }),
    ],
  },
  getup: {
    duration: 10,
    poses: [
      fp({
        hip: [-4, -24], shoulder: [8, -52], head: [14, -70],
        frontFoot: [20, 0], backFoot: [-20, 0],
        frontHand: [24, -18], backHand: [-8, -22],
        expr: 'fierce',
        hammer: { grip: [24, -18], angle: 0.4, len: 26 },
      }),
      fp({
        hip: [0, -36], shoulder: [4, -70], head: [6, -89],
        frontFoot: [18, 0], backFoot: [-18, 0],
        frontHand: [24, -52], backHand: [-16, -52],
        hammer: { grip: [24, -52], angle: -0.5, len: 26 },
      }),
    ],
  },
  ko: {
    duration: 16,
    poses: [
      fp({
        hip: [10, -18], shoulder: [-18, -20], head: [-36, -24],
        frontFoot: [46, -12], backFoot: [36, -18],
        frontHand: [-4, -12], backHand: [-24, -34],
        lying: true, expr: 'ko', dizzyStars: true, hammer: null,
      }),
      fp({
        hip: [10, -18], shoulder: [-18, -20], head: [-36, -24],
        frontFoot: [46, -12], backFoot: [36, -18],
        frontHand: [-4, -12], backHand: [-24, -34],
        lying: true, expr: 'ko', dizzyStars: true, hammer: null,
        frontFx: (c) => {
          c.fillCircle(AX - 28, AY - 52, 3.5, KEY_COLORS.forgeFxBright);
          c.fillCircle(AX - 44, AY - 46, 3, KEY_COLORS.fxGlow);
        },
      }),
    ],
  },
};

const FORGE_SPECIALS: Record<number, ForgePose[]> = {
  // 0 鐵砧拳: coiled backswing -> giant iron anvil-fist punch -> recovery
  0: [
    fp({
      hip: [-8, -38], shoulder: [-18, -74], head: [-14, -93],
      frontFoot: [14, 0], backFoot: [-22, 0],
      frontHand: [-28, -70], backHand: [-18, -58],
      twist: -1.2, expr: 'fierce', hammer: null,
    }),
    fp({
      hip: [10, -42], shoulder: [22, -78], head: [22, -97],
      frontFoot: [30, 0], backFoot: [-20, 0],
      frontHand: [40, -76], backHand: [-20, -58],
      twist: 1.3, expr: 'fierce', hammer: null,
      solidFx: (c) => {
        // Colossal gleaming iron anvil fist (gets crisp ink outline!)
        c.fillShadedRect(AX + 32, AY - 96, 36, 28, KEY_COLORS.forgeMetalHi, KEY_COLORS.forgeMetalMid, KEY_COLORS.forgeMetalDark, 3);
        c.fillRect(AX + 38, AY - 76, 28, 7, KEY_COLORS.forgeMetalDark);
        c.fillRect(AX + 34, AY - 94, 18, 4, KEY_COLORS.white);
      },
      frontFx: (c) => {
        // Blazing impact edge (clean luminous glow)
        c.fillEllipse(AX + 70, AY - 82, 5, 16, KEY_COLORS.fxGlow);
        c.fillEllipse(AX + 71, AY - 82, 3, 10, KEY_COLORS.forgeFxBright);
      },
    }),
    fp({
      hip: [4, -42], shoulder: [8, -78], head: [10, -97],
      frontHand: [26, -62], backHand: [-18, -56],
    }),
  ],

  // 1 火星濺射: raise hammer -> strike glowing iron to spray sparks -> recovery
  1: [
    fp({
      hip: [-4, -42], shoulder: [-8, -78], head: [-6, -97],
      frontHand: [10, -98], backHand: [20, -60],
      twist: -0.6, expr: 'fierce',
      hammer: { grip: [10, -98], angle: -1.6, len: 28 },
    }),
    fp({
      hip: [6, -42], shoulder: [12, -78], head: [14, -97],
      frontFoot: [22, 0], backFoot: [-18, 0],
      frontHand: [32, -68], backHand: [22, -64],
      twist: 0.9, expr: 'fierce',
      hammer: {
        grip: [32, -68],
        angle: 0.25,
        len: 28,
        smear: { startAngle: -1.4, endAngle: 0.35, rIn: 14, rOut: 32 },
      },
      frontFx: (c) => {
        // Directional furnace spark burst!
        c.fillCircle(AX + 44, AY - 82, 5, KEY_COLORS.fxGlow);
        c.fillCircle(AX + 44, AY - 82, 2.5, KEY_COLORS.forgeFxBright);
        c.fillCircle(AX + 58, AY - 68, 5.5, KEY_COLORS.forgeFxBright);
        c.fillCircle(AX + 48, AY - 52, 5, KEY_COLORS.fxGlow);
        c.fillCircle(AX + 66, AY - 84, 4.5, KEY_COLORS.forgeFxBright);
        c.fillCircle(AX + 68, AY - 54, 4.5, KEY_COLORS.fxGlow);
        c.drawCapsule(AX + 42, AY - 70, AX + 62, AY - 76, 1.8, KEY_COLORS.forgeFxBright);
        c.drawCapsule(AX + 42, AY - 64, AX + 64, AY - 60, 1.8, KEY_COLORS.fxGlow);
      },
    }),
    fp({
      hip: [2, -43], shoulder: [4, -79], head: [6, -98],
      frontHand: [24, -60], backHand: [-16, -56],
    }),
  ],

  // 2 風箱衝撞: low bull-charge crouch -> roaring shoulder ram with furnace wind -> recovery
  2: [
    fp({
      hip: [-10, -32], shoulder: [6, -64], head: [14, -80],
      frontFoot: [14, 0], backFoot: [-28, 0],
      frontHand: [-14, -48], backHand: [-26, -52],
      twist: -0.5, expr: 'fierce',
      hammer: { grip: [-14, -48], angle: -2.7, len: 26 },
    }),
    fp({
      hip: [14, -38], shoulder: [32, -68], head: [36, -84],
      frontFoot: [34, -6], backFoot: [-34, -10],
      frontHand: [18, -60], backHand: [-28, -58],
      twist: 1.3, expr: 'fierce',
      hammer: { grip: [-28, -58], angle: -2.8, len: 26 },
      backFx: (c) => {
        c.fillRect(AX - 62, AY - 84, 34, 6, KEY_COLORS.white);
        c.fillRect(AX - 56, AY - 62, 32, 6, KEY_COLORS.forgeFxBright);
        c.fillRect(AX - 50, AY - 40, 28, 5, KEY_COLORS.fxGlow);
      },
      frontFx: (c) => {
        c.fillEllipse(AX + 48, AY - 64, 18, 26, KEY_COLORS.fxGlow);
        c.fillEllipse(AX + 52, AY - 64, 10, 18, KEY_COLORS.forgeFxBright);
      },
    }),
    fp({
      hip: [4, -40], shoulder: [8, -76], head: [10, -95],
      frontFoot: [24, 0], backFoot: [-18, 0],
    }),
  ],

  // 3 淬火波: dip red-hot hammer -> sweep cyan-white steam quenching wave -> recovery
  3: [
    fp({
      hip: [-4, -36], shoulder: [-4, -72], head: [-2, -91],
      frontHand: [18, -94], backHand: [-18, -60],
      expr: 'fierce',
      hammer: { grip: [18, -94], angle: -1.4, len: 28, headScale: 1.1 },
    }),
    fp({
      hip: [8, -36], shoulder: [18, -70], head: [20, -88],
      frontFoot: [26, 0], backFoot: [-20, 0],
      frontHand: [32, -46], backHand: [-16, -64],
      twist: 1.0, expr: 'fierce',
      hammer: { grip: [32, -46], angle: 0.35, len: 26 },
      frontFx: (c) => {
        c.fillEllipse(AX + 56, AY - 56, 16, 36, KEY_COLORS.fxCyan);
        c.fillEllipse(AX + 60, AY - 56, 9, 26, KEY_COLORS.white);
        c.fillCircle(AX + 46, AY - 88, 4, KEY_COLORS.fxCyan);
        c.fillCircle(AX + 50, AY - 24, 4, KEY_COLORS.white);
      },
    }),
    fp({
      hip: [3, -42], shoulder: [6, -78], head: [8, -97],
      frontHand: [26, -54], backHand: [-16, -54],
    }),
  ],

  // 4 大槌落: raise giant hammer high overhead -> thunderous downward cleave with giant arc -> recovery
  4: [
    fp({
      hip: [-4, -46], shoulder: [-4, -84], head: [-2, -103],
      frontFoot: [16, 0], backFoot: [-18, 0],
      frontHand: [6, -112], backHand: [-8, -110],
      twist: -0.6, expr: 'fierce',
      hammer: { grip: [2, -112], angle: -1.57, len: 18, headScale: 1.45 },
    }),
    fp({
      hip: [8, -30], shoulder: [22, -62], head: [26, -79],
      frontFoot: [28, 0], backFoot: [-24, 0],
      frontHand: [36, -30], backHand: [22, -34],
      twist: 1.2, expr: 'fierce',
      hammer: {
        grip: [32, -30],
        angle: 0.45,
        len: 28,
        headScale: 1.45,
        smear: { startAngle: -1.9, endAngle: 0.55, rIn: 20, rOut: 44 },
      },
      frontFx: (c) => {
        // Ground-shattering impact shockwave
        c.fillEllipse(AX + 46, AY - 6, 26, 7, KEY_COLORS.fxGlow);
        c.fillEllipse(AX + 46, AY - 7, 16, 4, KEY_COLORS.forgeFxBright);
      },
    }),
    fp({
      hip: [4, -36], shoulder: [10, -70], head: [12, -89],
      frontFoot: [22, 0], backFoot: [-18, 0],
      frontHand: [28, -42], backHand: [-12, -52],
      hammer: { grip: [28, -42], angle: 0.7, len: 28, headScale: 1.2 },
    }),
  ],

  // 5 百鍊連打: coiled twin-fist stance -> explosive multi-afterimage flurry -> recovery
  5: [
    fp({
      hip: [-6, -38], shoulder: [-8, -74], head: [-6, -93],
      frontFoot: [16, 0], backFoot: [-18, 0],
      frontHand: [10, -72], backHand: [-14, -68],
      twist: -0.7, expr: 'fierce', hammer: null,
    }),
    fp({
      hip: [8, -42], shoulder: [16, -78], head: [18, -97],
      frontFoot: [26, 0], backFoot: [-18, 0],
      frontHand: [40, -82], backHand: [36, -64],
      twist: 1.1, expr: 'fierce', hammer: null,
      frontFx: (c) => {
        // Rapid multi-fist afterimage flurry!
        const punches: readonly [number, number][] = [
          [56, -96],
          [64, -82],
          [60, -68],
          [54, -54],
        ];
        for (let i = 0; i < punches.length; i += 1) {
          const [px, py] = punches[i]!;
          c.drawCapsule(AX + 28, AY + py + 2, AX + px, AY + py, 4.5, KEY_COLORS.fxGlow, undefined, KEY_COLORS.forgeFxBright);
          c.fillShadedEllipse(AX + px + 4, AY + py, 7, 5.5, KEY_COLORS.forgeSkinHi, KEY_COLORS.forgeSkinMid, KEY_COLORS.forgeSkinDark);
        }
      },
    }),
    fp({
      hip: [2, -42], shoulder: [4, -78], head: [6, -97],
      frontHand: [22, -62], backHand: [-16, -58],
    }),
  ],
};

export function generateForgeSheet(outDir: string): void {
  const actionOrder = [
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

  const rows: Array<{ name: string; duration: number; frames: PixelCanvas[] }> = [];
  let maxCols = 0;

  for (const name of actionOrder) {
    let duration = 6;
    let poses: ForgePose[];
    if (name.startsWith('special')) {
      const slot = Number(name.slice('special'.length));
      poses = FORGE_SPECIALS[slot]!;
      duration = 8;
    } else {
      const spec = FORGE_COMMON[name]!;
      duration = spec.duration;
      poses = spec.poses;
    }
    maxCols = Math.max(maxCols, poses.length);
    rows.push({
      name,
      duration,
      frames: poses.map((pose) => drawForgeFrame(pose)),
    });
  }

  const sheetW = maxCols * FRAME_SIZE;
  const sheetH = rows.length * FRAME_SIZE;
  const sheet = new PixelCanvas(sheetW, sheetH);

  const actionsMeta: Record<
    string,
    { frames: Array<{ x: number; y: number; w: number; h: number }>; duration: number; anchor: [number, number] }
  > = {};

  rows.forEach((row, rowIdx) => {
    const rects: Array<{ x: number; y: number; w: number; h: number }> = [];
    row.frames.forEach((frame, colIdx) => {
      const x = colIdx * FRAME_SIZE;
      const y = rowIdx * FRAME_SIZE;
      sheet.blit(frame, x, y);
      rects.push({ x, y, w: FRAME_SIZE, h: FRAME_SIZE });
    });
    actionsMeta[row.name] = {
      frames: rects,
      duration: row.duration,
      anchor: [AX, AY],
    };
  });

  writeFileSync(resolve(outDir, 'forge.png'), encodePng(sheetW, sheetH, sheet.data));
  writeFileSync(
    resolve(outDir, 'forge.json'),
    `${JSON.stringify(
      {
        code: 'forge',
        frameSize: [FRAME_SIZE, FRAME_SIZE],
        anchor: [AX, AY],
        renderScale: FORGE_RENDER_SCALE,
        actions: actionsMeta,
      },
      null,
      2,
    )}\n`,
  );
}
