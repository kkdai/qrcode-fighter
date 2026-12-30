export type RGBA = readonly [number, number, number, number];

// Fixed key colors for 4-slot palette replacement (3-tone: highlight + mid/light + dark shades)
// Legacy 2-tone sheets use Light + Dark; new 3-tone sheets also use Hi for top-left highlights.
export const KEY_COLORS = {
  hairHi: [255, 140, 255, 255] as RGBA,
  hairLight: [255, 0, 255, 255] as RGBA,
  hairDark: [176, 0, 176, 255] as RGBA,
  primaryHi: [255, 140, 140, 255] as RGBA,
  primaryLight: [255, 0, 0, 255] as RGBA,
  primaryDark: [176, 0, 0, 255] as RGBA,
  secondaryHi: [140, 255, 140, 255] as RGBA,
  secondaryLight: [0, 255, 0, 255] as RGBA,
  secondaryDark: [0, 176, 0, 255] as RGBA,
  accentHi: [140, 140, 255, 255] as RGBA,
  accentLight: [0, 0, 255, 255] as RGBA,
  accentDark: [0, 0, 176, 255] as RGBA,
  // Fixed non-swapped colors (legacy values preserved byte-for-byte for characters 1-5 & effects)
  outline: [24, 24, 36, 255] as RGBA,
  skinLight: [244, 203, 168, 255] as RGBA,
  skinDark: [210, 155, 114, 255] as RGBA,
  metalLight: [204, 216, 228, 255] as RGBA,
  metalDark: [122, 138, 156, 255] as RGBA,
  white: [248, 250, 252, 255] as RGBA,
  fxBright: [255, 232, 102, 255] as RGBA,
  fxGlow: [255, 138, 51, 255] as RGBA,
  fxCyan: [110, 231, 255, 255] as RGBA,
  fxGreen: [110, 240, 140, 255] as RGBA,
  // Forge 160x160 3-tone fixed colors (separate names so legacy sheets stay byte-identical)
  forgeOutline: [22, 20, 32, 255] as RGBA,
  forgeSkinHi: [255, 224, 194, 255] as RGBA,
  forgeSkinMid: [240, 196, 158, 255] as RGBA,
  forgeSkinDark: [194, 138, 98, 255] as RGBA,
  leatherHi: [164, 114, 74, 255] as RGBA,
  leatherMid: [118, 76, 46, 255] as RGBA,
  leatherDark: [76, 46, 28, 255] as RGBA,
  woodHi: [196, 146, 92, 255] as RGBA,
  woodMid: [142, 98, 56, 255] as RGBA,
  woodDark: [94, 62, 34, 255] as RGBA,
  forgeMetalHi: [240, 246, 252, 255] as RGBA,
  forgeMetalMid: [188, 202, 218, 255] as RGBA,
  forgeMetalDark: [104, 118, 138, 255] as RGBA,
  forgeFxBright: [255, 236, 116, 255] as RGBA,
} as const;

export class PixelCanvas {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.data = new Uint8Array(width * height * 4);
  }

  setPixel(x: number, y: number, color: RGBA): void {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || ix >= this.width || iy < 0 || iy >= this.height) return;
    const idx = (iy * this.width + ix) * 4;
    this.data[idx] = color[0];
    this.data[idx + 1] = color[1];
    this.data[idx + 2] = color[2];
    this.data[idx + 3] = color[3];
  }

  fillRect(x: number, y: number, w: number, h: number, color: RGBA): void {
    const x0 = Math.round(x);
    const y0 = Math.round(y);
    const x1 = x0 + Math.round(w);
    const y1 = y0 + Math.round(h);
    for (let py = y0; py < y1; py += 1) {
      for (let px = x0; px < x1; px += 1) {
        this.setPixel(px, py, color);
      }
    }
  }

  fillCircle(cx: number, cy: number, r: number, color: RGBA): void {
    const r2 = r * r;
    const x0 = Math.floor(cx - r);
    const x1 = Math.ceil(cx + r);
    const y0 = Math.floor(cy - r);
    const y1 = Math.ceil(cy + r);
    for (let py = y0; py <= y1; py += 1) {
      for (let px = x0; px <= x1; px += 1) {
        const dx = px - cx;
        const dy = py - cy;
        if (dx * dx + dy * dy <= r2) {
          this.setPixel(px, py, color);
        }
      }
    }
  }

  fillEllipse(cx: number, cy: number, rx: number, ry: number, color: RGBA): void {
    const x0 = Math.floor(cx - rx);
    const x1 = Math.ceil(cx + rx);
    const y0 = Math.floor(cy - ry);
    const y1 = Math.ceil(cy + ry);
    for (let py = y0; py <= y1; py += 1) {
      for (let px = x0; px <= x1; px += 1) {
        const nx = (px - cx) / rx;
        const ny = (py - cy) / ry;
        if (nx * nx + ny * ny <= 1) {
          this.setPixel(px, py, color);
        }
      }
    }
  }

  drawCapsule(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    radius: number,
    color: RGBA,
    shade?: RGBA,
    highlight?: RGBA,
  ): void {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) * 2));
    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps;
      const px = x0 + dx * t;
      const py = y0 + dy * t;
      this.fillCircle(px, py, radius, color);
      if (highlight && radius >= 2.5) {
        this.fillCircle(px - radius * 0.28, py - radius * 0.28, radius * 0.5, highlight);
      }
      if (shade && radius >= 2) {
        this.fillCircle(px + radius * 0.25, py + radius * 0.3, radius * 0.55, shade);
      }
    }
  }

  /** Filled convex/simple polygon via scanline rasterizer (crisp pixel art, no AA). */
  fillPolygon(points: readonly (readonly [number, number])[], color: RGBA): void {
    if (points.length < 3) return;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const [, y] of points) {
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    const y0 = Math.floor(minY);
    const y1 = Math.ceil(maxY);
    for (let y = y0; y <= y1; y += 1) {
      const intersections: number[] = [];
      for (let i = 0; i < points.length; i += 1) {
        const [ax, ay] = points[i]!;
        const [bx, by] = points[(i + 1) % points.length]!;
        if ((ay <= y && by > y) || (by <= y && ay > y)) {
          const t = (y - ay) / (by - ay);
          intersections.push(ax + t * (bx - ax));
        }
      }
      intersections.sort((a, b) => a - b);
      for (let i = 0; i + 1 < intersections.length; i += 2) {
        const xStart = Math.round(intersections[i]!);
        const xEnd = Math.round(intersections[i + 1]!);
        for (let x = xStart; x <= xEnd; x += 1) {
          this.setPixel(x, y, color);
        }
      }
    }
  }

  /** Draw a thick pixel-art arc (great for hammer swing motion smears!). */
  drawArc(
    cx: number,
    cy: number,
    rInner: number,
    rOuter: number,
    startAngle: number,
    endAngle: number,
    color: RGBA,
  ): void {
    const x0 = Math.floor(cx - rOuter - 1);
    const x1 = Math.ceil(cx + rOuter + 1);
    const y0 = Math.floor(cy - rOuter - 1);
    const y1 = Math.ceil(cy + rOuter + 1);
    const rIn2 = rInner * rInner;
    const rOut2 = rOuter * rOuter;
    const norm = (a: number): number => {
      let v = a % (Math.PI * 2);
      if (v < 0) v += Math.PI * 2;
      return v;
    };
    const s = norm(startAngle);
    const e = norm(endAngle);
    for (let y = y0; y <= y1; y += 1) {
      for (let x = x0; x <= x1; x += 1) {
        const dx = x - cx;
        const dy = y - cy;
        const d2 = dx * dx + dy * dy;
        if (d2 < rIn2 || d2 > rOut2) continue;
        const a = norm(Math.atan2(dy, dx));
        const inRange = s <= e ? a >= s && a <= e : a >= s || a <= e;
        if (inRange) {
          this.setPixel(x, y, color);
        }
      }
    }
  }

  /** Draws a 3-tone shaded box with top-left highlight and bottom-right shadow. */
  fillShadedRect(
    x: number,
    y: number,
    w: number,
    h: number,
    hi: RGBA,
    mid: RGBA,
    dark: RGBA,
    bevel = 2,
  ): void {
    this.fillRect(x, y, w, h, mid);
    this.fillRect(x, y, w, bevel, hi);
    this.fillRect(x, y, bevel, h, hi);
    this.fillRect(x, y + h - bevel, w, bevel, dark);
    this.fillRect(x + w - bevel, y, bevel, h, dark);
  }

  /** Draws a 3-tone shaded ellipse with top-left light source. */
  fillShadedEllipse(
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    hi: RGBA,
    mid: RGBA,
    dark: RGBA,
  ): void {
    const x0 = Math.floor(cx - rx);
    const x1 = Math.ceil(cx + rx);
    const y0 = Math.floor(cy - ry);
    const y1 = Math.ceil(cy + ry);
    for (let py = y0; py <= y1; py += 1) {
      for (let px = x0; px <= x1; px += 1) {
        const nx = (px - cx) / rx;
        const ny = (py - cy) / ry;
        const d = nx * nx + ny * ny;
        if (d > 1) continue;
        // Directional dot with top-left light (-0.65, -0.75)
        const light = -nx * 0.65 - ny * 0.75;
        if (light > 0.35) {
          this.setPixel(px, py, hi);
        } else if (light < -0.25) {
          this.setPixel(px, py, dark);
        } else {
          this.setPixel(px, py, mid);
        }
      }
    }
  }

  addOutline(outlineColor: RGBA = KEY_COLORS.outline): void {
    const copy = new Uint8Array(this.data);
    const dirs = [
      [-1, 0],
      [1, 0],
      [0, -1],
      [0, 1],
    ] as const;
    for (let y = 0; y < this.height; y += 1) {
      for (let x = 0; x < this.width; x += 1) {
        const idx = (y * this.width + x) * 4;
        if (copy[idx + 3] !== 0) continue;
        let touchesOpaque = false;
        for (const [ox, oy] of dirs) {
          const nx = x + ox;
          const ny = y + oy;
          if (nx < 0 || nx >= this.width || ny < 0 || ny >= this.height) continue;
          if (copy[(ny * this.width + nx) * 4 + 3]! > 0) {
            touchesOpaque = true;
            break;
          }
        }
        if (touchesOpaque) {
          this.setPixel(x, y, outlineColor);
        }
      }
    }
  }

  blit(src: PixelCanvas, destX: number, destY: number): void {
    for (let y = 0; y < src.height; y += 1) {
      for (let x = 0; x < src.width; x += 1) {
        const sIdx = (y * src.width + x) * 4;
        const a = src.data[sIdx + 3]!;
        if (a === 0) continue;
        const tx = destX + x;
        const ty = destY + y;
        if (tx < 0 || tx >= this.width || ty < 0 || ty >= this.height) continue;
        const dIdx = (ty * this.width + tx) * 4;
        this.data[dIdx] = src.data[sIdx]!;
        this.data[dIdx + 1] = src.data[sIdx + 1]!;
        this.data[dIdx + 2] = src.data[sIdx + 2]!;
        this.data[dIdx + 3] = a;
      }
    }
  }
}
