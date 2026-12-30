import jsQRModule from 'jsqr';
import type { Options as JsQROptions, QRCode as JsQRResult } from 'jsqr';
import { qrHash } from '../gen/generate.ts';

type JsQRFn = (
  data: Uint8ClampedArray,
  width: number,
  height: number,
  options?: JsQROptions,
) => JsQRResult | null;

const jsQR: JsQRFn =
  typeof jsQRModule === 'function'
    ? (jsQRModule as unknown as JsQRFn)
    : (jsQRModule as unknown as { default: JsQRFn }).default;

/**
 * Composites RGBA pixels with transparency onto a solid white background
 * so transparent-background QR PNGs decode reliably.
 */
export function compositeOnWhite(data: Uint8ClampedArray): Uint8ClampedArray {
  let hasAlpha = false;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i]! < 255) {
      hasAlpha = true;
      break;
    }
  }
  if (!hasAlpha) return data;

  const out = new Uint8ClampedArray(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3]!;
    if (a === 255) {
      out[i] = data[i]!;
      out[i + 1] = data[i + 1]!;
      out[i + 2] = data[i + 2]!;
      out[i + 3] = 255;
    } else if (a === 0) {
      out[i] = 255;
      out[i + 1] = 255;
      out[i + 2] = 255;
      out[i + 3] = 255;
    } else {
      const inv = 255 - a;
      out[i] = Math.round((data[i]! * a + 255 * inv) / 255);
      out[i + 1] = Math.round((data[i + 1]! * a + 255 * inv) / 255);
      out[i + 2] = Math.round((data[i + 2]! * a + 255 * inv) / 255);
      out[i + 3] = 255;
    }
  }
  return out;
}

/**
 * Decodes raw QR payload bytes (works for both UTF-8 and non-UTF-8 encodings such as Big5).
 */
export function decodeQrBytesFromImageData(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): Uint8Array | null {
  if (width <= 0 || height <= 0 || data.length < width * height * 4) {
    return null;
  }
  const normalized = compositeOnWhite(data);
  const result = jsQR(normalized, width, height, { inversionAttempts: 'attemptBoth' });
  if (!result) return null;
  if (result.binaryData && result.binaryData.length > 0) {
    return new Uint8Array(result.binaryData);
  }
  if (result.data.length > 0) {
    return new TextEncoder().encode(result.data);
  }
  return null;
}

export function decodeQrFromImageData(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): string | null {
  if (width <= 0 || height <= 0 || data.length < width * height * 4) {
    return null;
  }
  const normalized = compositeOnWhite(data);
  const result = jsQR(normalized, width, height, { inversionAttempts: 'attemptBoth' });
  if (!result || result.data.length === 0) {
    return null;
  }
  return result.data;
}

export function hashQrPayload(raw: string | Uint8Array): string {
  return qrHash(raw);
}

export async function decodeQrFromImageFile(file: File): Promise<Uint8Array | null> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('無法讀取圖片檔案'));
      el.src = url;
    });

    const maxDim = 1200;
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height, 1));
    const w = Math.max(1, Math.round(img.width * scale));
    const h = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    // Paint white background first so transparent-background QR PNGs remain readable
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const imageData = ctx.getImageData(0, 0, w, h);
    return decodeQrBytesFromImageData(imageData.data, w, h);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function explainCameraError(err: unknown): string {
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
    return '此瀏覽器不支援相機存取，或目前不是 HTTPS / localhost 安全環境。請改用「上傳圖片」掃描。';
  }
  if (err instanceof DOMException) {
    if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
      return '相機權限被拒絕，請在瀏覽器設定允許相機權限，或改用「上傳圖片」掃描。';
    }
    if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
      return '找不到可用的相機裝置，請改用「上傳圖片」掃描。';
    }
    if (err.name === 'NotReadableError') {
      return '相機正被其他應用程式佔用，請關閉後再試或改用「上傳圖片」。';
    }
  }
  return '無法啟動相機，請確認權限與 HTTPS / localhost 環境，或改用「上傳圖片」。';
}

export class CameraQrScanner {
  private stream: MediaStream | null = null;
  private rafId: number | null = null;
  private runId = 0;
  private readonly video: HTMLVideoElement;
  private readonly getUserMediaFn: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
  private readonly canvas: HTMLCanvasElement | null;
  private readonly ctx: CanvasRenderingContext2D | null;

  constructor(
    video: HTMLVideoElement,
    getUserMediaFn?: (constraints: MediaStreamConstraints) => Promise<MediaStream>,
  ) {
    this.video = video;
    this.getUserMediaFn =
      getUserMediaFn ??
      ((constraints) => navigator.mediaDevices.getUserMedia(constraints));
    if (typeof document !== 'undefined') {
      this.canvas = document.createElement('canvas');
      this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    } else {
      this.canvas = null;
      this.ctx = null;
    }
  }

  async start(onHash: (hash: string) => void): Promise<void> {
    this.stop();
    const myRun = ++this.runId;

    if (
      !this.getUserMediaFn ||
      (typeof navigator !== 'undefined' &&
        !navigator.mediaDevices &&
        this.getUserMediaFn === undefined)
    ) {
      throw new Error(explainCameraError(null));
    }

    let acquiredStream: MediaStream;
    try {
      acquiredStream = await this.getUserMediaFn({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
    } catch (err) {
      if (myRun !== this.runId) return;
      throw new Error(explainCameraError(err));
    }

    // If stop() or another start() happened while awaiting permission, release the late stream immediately!
    if (myRun !== this.runId) {
      for (const track of acquiredStream.getTracks()) {
        track.stop();
      }
      return;
    }

    this.stream = acquiredStream;
    this.video.srcObject = acquiredStream;
    this.video.setAttribute?.('playsinline', 'true');

    try {
      await this.video.play();
    } catch (err) {
      if (myRun === this.runId) {
        this.stop();
        throw err;
      }
      return;
    }

    if (myRun !== this.runId) {
      this.stop();
      return;
    }

    const scanFrame = (): void => {
      if (myRun !== this.runId || !this.stream) return;
      if (this.video.readyState === this.video.HAVE_ENOUGH_DATA && this.canvas && this.ctx) {
        const w = this.video.videoWidth;
        const h = this.video.videoHeight;
        if (w > 0 && h > 0) {
          this.canvas.width = w;
          this.canvas.height = h;
          this.ctx.drawImage(this.video, 0, 0, w, h);
          const frame = this.ctx.getImageData(0, 0, w, h);
          const decodedBytes = decodeQrBytesFromImageData(frame.data, w, h);
          if (decodedBytes !== null) {
            const hash = hashQrPayload(decodedBytes);
            this.stop();
            onHash(hash);
            return;
          }
        }
      }
      this.rafId = requestAnimationFrame(scanFrame);
    };

    this.rafId = requestAnimationFrame(scanFrame);
  }

  stop(): void {
    this.runId += 1;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    this.video.srcObject = null;
  }
}
