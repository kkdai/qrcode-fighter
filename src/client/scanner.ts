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

export function decodeQrFromImageData(
  data: Uint8ClampedArray,
  width: number,
  height: number,
): string | null {
  if (width <= 0 || height <= 0 || data.length < width * height * 4) {
    return null;
  }
  const result = jsQR(data, width, height, { inversionAttempts: 'attemptBoth' });
  if (!result || result.data.length === 0) {
    return null;
  }
  return result.data;
}

export function hashQrPayload(rawText: string): string {
  return qrHash(rawText);
}

export async function decodeQrFromImageFile(file: File): Promise<string | null> {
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

    ctx.drawImage(img, 0, 0, w, h);
    const imageData = ctx.getImageData(0, 0, w, h);
    return decodeQrFromImageData(imageData.data, w, h);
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
  private readonly video: HTMLVideoElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;

  constructor(video: HTMLVideoElement) {
    this.video = video;
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
  }

  async start(onHash: (hash: string) => void): Promise<void> {
    this.stop();
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      throw new Error(explainCameraError(null));
    }

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
    } catch (err) {
      throw new Error(explainCameraError(err));
    }

    this.video.srcObject = this.stream;
    this.video.setAttribute('playsinline', 'true');
    await this.video.play();

    const scanFrame = (): void => {
      if (!this.stream) return;
      if (this.video.readyState === this.video.HAVE_ENOUGH_DATA && this.ctx) {
        const w = this.video.videoWidth;
        const h = this.video.videoHeight;
        if (w > 0 && h > 0) {
          this.canvas.width = w;
          this.canvas.height = h;
          this.ctx.drawImage(this.video, 0, 0, w, h);
          const frame = this.ctx.getImageData(0, 0, w, h);
          const decoded = decodeQrFromImageData(frame.data, w, h);
          if (decoded !== null) {
            const hash = hashQrPayload(decoded);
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
