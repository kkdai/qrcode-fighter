import qrcodeModule from 'qrcode-generator';

type QrFactory = (typeNumber: number, errorCorrectionLevel: 'L' | 'M' | 'Q' | 'H') => {
  addData(data: string, mode?: 'Byte'): void;
  make(): void;
  getModuleCount(): number;
  isDark(row: number, col: number): boolean;
};

const qrcode: QrFactory =
  typeof qrcodeModule === 'function'
    ? (qrcodeModule as unknown as QrFactory)
    : (qrcodeModule as unknown as { default: QrFactory }).default;

export const CHALLENGE_CARD_PREFIX = 'QRFC1:';
export const TRANSFER_CODE_PREFIX = 'QRFM1:';

export type ClassifiedQr =
  | { kind: 'challenge'; text: string }
  | { kind: 'transfer'; text: string }
  | { kind: 'scan'; raw: string | Uint8Array };

/**
 * Routes any scanned/uploaded/pasted QR payload by prefix.
 * Challenge cards (QRFC1:) and transfer codes (QRFM1:) must NEVER be sent to /api/scans.
 */
export function classifyQrPayload(raw: string | Uint8Array): ClassifiedQr {
  const text =
    typeof raw === 'string'
      ? raw.trim()
      : new TextDecoder('utf-8', { fatal: false }).decode(raw).trim();

  if (text.startsWith(CHALLENGE_CARD_PREFIX)) {
    return { kind: 'challenge', text };
  }
  if (text.startsWith(TRANSFER_CODE_PREFIX)) {
    return { kind: 'transfer', text };
  }
  return { kind: 'scan', raw };
}

export function renderQrToCanvas(
  canvas: HTMLCanvasElement,
  text: string,
  targetSize = 240,
): void {
  const qr = qrcode(0, 'M');
  qr.addData(text, 'Byte');
  qr.make();

  const count = qr.getModuleCount();
  const quiet = 4;
  const totalModules = count + quiet * 2;
  const cellSize = Math.max(2, Math.floor(targetSize / totalModules));
  const pxSize = totalModules * cellSize;

  canvas.width = pxSize;
  canvas.height = pxSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, pxSize, pxSize);
  ctx.fillStyle = '#000000';

  for (let row = 0; row < count; row += 1) {
    for (let col = 0; col < count; col += 1) {
      if (qr.isDark(row, col)) {
        ctx.fillRect((col + quiet) * cellSize, (row + quiet) * cellSize, cellSize, cellSize);
      }
    }
  }
}

export function downloadCanvasPng(canvas: HTMLCanvasElement, filename: string): void {
  const link = document.createElement('a');
  link.download = filename;
  link.href = canvas.toDataURL('image/png');
  link.click();
}
