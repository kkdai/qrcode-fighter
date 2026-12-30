const CANVAS_W = 800;
const CANVAS_H = 450;
const FLOOR_TOP_Y = 230;

let staticStageCanvas: HTMLCanvasElement | null = null;

function drawVerticalSign(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  bg: string,
  border: string,
  textColor: string,
  chars: readonly string[],
): void {
  // Subtle glow behind sign (kept desaturated/muted so characters & HUD stay dominant)
  ctx.save();
  ctx.fillStyle = border;
  ctx.globalAlpha = 0.16;
  ctx.fillRect(x - 3, y - 3, w + 6, h + 6);
  ctx.globalAlpha = 1;

  ctx.fillStyle = bg;
  ctx.fillRect(x, y, w, h);
  ctx.strokeStyle = border;
  ctx.lineWidth = 1.5;
  ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);

  ctx.fillStyle = textColor;
  ctx.font = 'bold 12px "Noto Sans TC", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const step = h / (chars.length + 0.5);
  for (let i = 0; i < chars.length; i += 1) {
    ctx.fillText(chars[i]!, x + w / 2, y + step * (i + 0.75));
  }
  ctx.restore();
}

function drawStall(
  ctx: CanvasRenderingContext2D,
  x: number,
  w: number,
  stripeA: string,
  stripeB: string,
  signText: string,
  warmTint: string,
): void {
  const awningTop = 166;
  const awningH = 18;
  const counterTop = 204;
  const counterH = FLOOR_TOP_Y - counterTop;

  // Interior dark recess + warm stall lamp glow
  ctx.fillStyle = '#151924';
  ctx.fillRect(x + 4, awningTop + awningH, w - 8, counterTop - (awningTop + awningH));
  const lampGrad = ctx.createRadialGradient(
    x + w / 2,
    awningTop + awningH + 8,
    4,
    x + w / 2,
    awningTop + awningH + 14,
    w * 0.5,
  );
  lampGrad.addColorStop(0, warmTint);
  lampGrad.addColorStop(1, 'rgba(20, 24, 34, 0)');
  ctx.fillStyle = lampGrad;
  ctx.fillRect(x + 4, awningTop + awningH, w - 8, counterTop - (awningTop + awningH));

  // Support poles
  ctx.fillStyle = '#2d3648';
  ctx.fillRect(x + 3, awningTop + awningH, 4, FLOOR_TOP_Y - (awningTop + awningH));
  ctx.fillRect(x + w - 7, awningTop + awningH, 4, FLOOR_TOP_Y - (awningTop + awningH));

  // Striped awning with scalloped lower edge
  const stripeW = 12;
  const numStripes = Math.ceil(w / stripeW);
  for (let i = 0; i < numStripes; i += 1) {
    const sx = x + i * stripeW;
    const sw = Math.min(stripeW, x + w - sx);
    ctx.fillStyle = i % 2 === 0 ? stripeA : stripeB;
    ctx.fillRect(sx, awningTop, sw, awningH);
    ctx.beginPath();
    ctx.arc(sx + sw / 2, awningTop + awningH, sw / 2, 0, Math.PI);
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(0, 0, 0, 0.25)';
  ctx.fillRect(x, awningTop, w, 3);

  // Small stall banner
  ctx.fillStyle = '#1e2536';
  ctx.fillRect(x + w * 0.2, awningTop - 13, w * 0.6, 13);
  ctx.strokeStyle = '#5c6b86';
  ctx.lineWidth = 1;
  ctx.strokeRect(x + w * 0.2, awningTop - 13, w * 0.6, 13);
  ctx.fillStyle = '#d6c6a5';
  ctx.font = 'bold 10px "Noto Sans TC", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(signText, x + w / 2, awningTop - 6.5);

  // Wooden stall counter + wheels
  ctx.fillStyle = '#332924';
  ctx.fillRect(x + 2, counterTop, w - 4, counterH);
  ctx.fillStyle = '#473932';
  ctx.fillRect(x, counterTop, w, 4);
  ctx.fillStyle = '#241c18';
  ctx.fillRect(x + 6, counterTop + 8, w - 12, counterH - 12);
  // Subtle stall wheel hints
  ctx.fillStyle = '#14171f';
  ctx.beginPath();
  ctx.arc(x + 14, FLOOR_TOP_Y - 2, 5, Math.PI, 0);
  ctx.arc(x + w - 14, FLOOR_TOP_Y - 2, 5, Math.PI, 0);
  ctx.fill();
}

function buildStaticNightMarketCanvas(): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = CANVAS_W;
  canvas.height = CANVAS_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // 1. Deep muted indigo night sky
  const skyGrad = ctx.createLinearGradient(0, 0, 0, FLOOR_TOP_Y);
  skyGrad.addColorStop(0, '#0d1324');
  skyGrad.addColorStop(0.55, '#172038');
  skyGrad.addColorStop(1, '#232840');
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, CANVAS_W, FLOOR_TOP_Y);

  // Subtle stars
  const stars = [
    [62, 26], [134, 44], [218, 22], [312, 38], [392, 18],
    [476, 30], [568, 20], [642, 42], [728, 28], [766, 54],
  ] as const;
  ctx.fillStyle = 'rgba(226, 232, 240, 0.35)';
  for (const [sx, sy] of stars) {
    ctx.fillRect(sx, sy, 2, 2);
  }

  // Soft crescent moon glow (center-right sky)
  const moonGrad = ctx.createRadialGradient(640, 56, 6, 640, 56, 48);
  moonGrad.addColorStop(0, 'rgba(235, 228, 198, 0.28)');
  moonGrad.addColorStop(1, 'rgba(235, 228, 198, 0)');
  ctx.fillStyle = moonGrad;
  ctx.beginPath();
  ctx.arc(640, 56, 48, 0, Math.PI * 2);
  ctx.fill();

  // 2. Distant Taiwan apartment silhouettes + rooftop water towers
  const buildings = [
    { x: 0, w: 72, h: 120 },
    { x: 68, w: 84, h: 142 },
    { x: 148, w: 66, h: 108 },
    { x: 210, w: 94, h: 132 },
    { x: 300, w: 76, h: 112 },
    { x: 372, w: 88, h: 138 },
    { x: 456, w: 74, h: 116 },
    { x: 526, w: 92, h: 145 },
    { x: 614, w: 78, h: 118 },
    { x: 688, w: 112, h: 134 },
  ];
  for (let i = 0; i < buildings.length; i += 1) {
    const b = buildings[i]!;
    const topY = FLOOR_TOP_Y - b.h;
    ctx.fillStyle = i % 2 === 0 ? '#141b2d' : '#192136';
    ctx.fillRect(b.x, topY, b.w, b.h);
    // Rooftop railing / stainless water tower silhouette
    if (i % 3 === 1) {
      ctx.fillStyle = '#1f2840';
      ctx.fillRect(b.x + 16, topY - 12, 10, 12);
      ctx.fillRect(b.x + 18, topY - 15, 6, 3);
    }
    // Muted warm apartment windows
    ctx.fillStyle = 'rgba(232, 202, 134, 0.18)';
    for (let wy = topY + 12; wy < 156; wy += 16) {
      for (let wx = b.x + 10; wx < b.x + b.w - 12; wx += 18) {
        if ((wx + wy + i * 7) % 3 !== 0) {
          ctx.fillRect(wx, wy, 7, 9);
        }
      }
    }
  }

  // 3. Original Night Market neon signs (kept cleanly below HUD cooldown text y=110!)
  drawVerticalSign(ctx, 14, 114, 22, 56, '#2b1822', '#b8535c', '#f3c6be', ['夜', '市', '口']);
  drawVerticalSign(ctx, 184, 108, 22, 52, '#1a2733', '#4c8fa6', '#c5e8f2', ['鐵', '板']);
  drawVerticalSign(ctx, 368, 104, 24, 54, '#2b2016', '#b88342', '#f5dca8', ['滷', '味']);
  drawVerticalSign(ctx, 560, 108, 22, 52, '#1f2b24', '#4e9670', '#c7ebd6', ['珍', '珠']);
  drawVerticalSign(ctx, 762, 114, 22, 56, '#2b1a1c', '#b85c48', '#f5cbbd', ['香', '雞', '排']);

  // 4. Night market vendor stalls & striped awnings along the back lane
  drawStall(ctx, 48, 128, '#6e3238', '#8a7e72', '炭烤串燒', 'rgba(245, 168, 84, 0.28)');
  drawStall(ctx, 212, 136, '#2c5363', '#8a8278', '鐵板牛排', 'rgba(245, 188, 110, 0.26)');
  drawStall(ctx, 396, 134, '#6b4728', '#8c8070', '蚵仔煎', 'rgba(245, 170, 90, 0.28)');
  drawStall(ctx, 588, 140, '#2e5746', '#8a8274', '木瓜牛乳', 'rgba(190, 220, 170, 0.22)');

  // 5. Perspective night-market asphalt street (walkable zone y = 230..450)
  const floorGrad = ctx.createLinearGradient(0, FLOOR_TOP_Y, 0, CANVAS_H);
  floorGrad.addColorStop(0, '#2a2e3b');
  floorGrad.addColorStop(0.5, '#222633');
  floorGrad.addColorStop(1, '#191d28');
  ctx.fillStyle = floorGrad;
  ctx.fillRect(0, FLOOR_TOP_Y, CANVAS_W, CANVAS_H - FLOOR_TOP_Y);

  // Subtle curb line & muted yellow lane stripe along back edge
  ctx.fillStyle = '#40485c';
  ctx.fillRect(0, FLOOR_TOP_Y, CANVAS_W, 4);
  ctx.fillStyle = 'rgba(196, 164, 78, 0.28)';
  ctx.fillRect(0, FLOOR_TOP_Y + 6, CANVAS_W, 2);

  // Soft warm reflections of stalls/lanterns on slightly damp asphalt
  const reflSpots = [110, 280, 460, 655];
  for (const rx of reflSpots) {
    const rGrad = ctx.createRadialGradient(rx, FLOOR_TOP_Y + 42, 8, rx, FLOOR_TOP_Y + 42, 95);
    rGrad.addColorStop(0, 'rgba(230, 152, 84, 0.08)');
    rGrad.addColorStop(1, 'rgba(230, 152, 84, 0)');
    ctx.fillStyle = rGrad;
    ctx.fillRect(rx - 95, FLOOR_TOP_Y, 190, 120);
  }

  // Perspective pavement grid lines (converging subtly toward vanishing point x=400, y=90)
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.055)';
  ctx.lineWidth = 1;
  // Horizontal depth lines (closer together near back, wider near camera)
  const hLines = [254, 284, 322, 368, 422];
  for (const hy of hLines) {
    ctx.beginPath();
    ctx.moveTo(0, hy);
    ctx.lineTo(CANVAS_W, hy);
    ctx.stroke();
  }
  // Converging vertical lane lines
  const vpX = CANVAS_W / 2;
  const vpY = 70;
  for (let bx = -120; bx <= CANVAS_W + 120; bx += 115) {
    const t = (FLOOR_TOP_Y - vpY) / (CANVAS_H - vpY);
    const topX = vpX + (bx - vpX) * t;
    ctx.beginPath();
    ctx.moveTo(topX, FLOOR_TOP_Y);
    ctx.lineTo(bx, CANVAS_H);
    ctx.stroke();
  }

  return canvas;
}

/**
 * Draws the cached static Taiwan Night Market stage plus lightweight animated
 * swaying lantern strings (60fps-friendly).
 */
export function drawNightMarketStage(ctx: CanvasRenderingContext2D, tick: number): void {
  if (!staticStageCanvas) {
    staticStageCanvas = buildStaticNightMarketCanvas();
  }

  if (staticStageCanvas) {
    ctx.drawImage(staticStageCanvas, 0, 0);
  } else {
    ctx.fillStyle = '#182032';
    ctx.fillRect(0, 0, CANVAS_W, FLOOR_TOP_Y);
    ctx.fillStyle = '#242834';
    ctx.fillRect(0, FLOOR_TOP_Y, CANVAS_W, CANVAS_H - FLOOR_TOP_Y);
  }

  // Animated draped lantern string across midground (cleanly between HUD and stall banners)
  ctx.save();
  ctx.strokeStyle = 'rgba(15, 20, 30, 0.75)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(0, 116);
  ctx.quadraticCurveTo(200, 134, 400, 120);
  ctx.quadraticCurveTo(600, 134, CANVAS_W, 116);
  ctx.stroke();

  const lanternCount = 9;
  for (let i = 0; i < lanternCount; i += 1) {
    const u = (i + 0.5) / lanternCount;
    const lx = u * CANVAS_W;
    // Parabolic sag along each half-span
    const localU = (u * 2) % 1;
    const sag = Math.sin(localU * Math.PI) * 10;
    const ly = 118 + sag;

    const sway = Math.sin(tick * 0.045 + i * 0.9) * 2.2;
    const pulse = 0.85 + 0.15 * Math.sin(tick * 0.07 + i * 1.3);

    // Soft warm lantern halo (desaturated so characters pop)
    const halo = ctx.createRadialGradient(lx + sway, ly + 8, 2, lx + sway, ly + 8, 22);
    halo.addColorStop(0, `rgba(245, 148, 72, ${(0.22 * pulse).toFixed(3)})`);
    halo.addColorStop(1, 'rgba(245, 148, 72, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(lx + sway, ly + 8, 22, 0, Math.PI * 2);
    ctx.fill();

    // Lantern body
    ctx.fillStyle = i % 2 === 0 ? '#a83632' : '#b8682c';
    ctx.beginPath();
    ctx.ellipse(lx + sway, ly + 8, 6.5, 8.5, 0, 0, Math.PI * 2);
    ctx.fill();
    // Warm inner core
    ctx.fillStyle = `rgba(255, 214, 138, ${(0.55 * pulse).toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(lx + sway - 1, ly + 7, 3, 4.5, 0, 0, Math.PI * 2);
    ctx.fill();
    // Top & bottom dark caps + tassel
    ctx.fillStyle = '#261d1c';
    ctx.fillRect(lx + sway - 3, ly - 1, 6, 2);
    ctx.fillRect(lx + sway - 3, ly + 15, 6, 2);
    ctx.fillStyle = '#c48f3b';
    ctx.fillRect(lx + sway - 0.5, ly + 17, 1.5, 5);
  }
  ctx.restore();
}
