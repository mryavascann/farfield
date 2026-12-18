import { findQr, readQrFrame } from './qr-scan';

const MAX_IMAGE_SIDE = 3_200;

function frame(source: CanvasImageSource, width: number, height: number, limit: number, canvas: HTMLCanvasElement): ImageData {
  const scale = Math.min(1, limit / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Canvas is unavailable');
  context.drawImage(source, 0, 0, w, h);
  return context.getImageData(0, 0, w, h);
}

export async function scanImage(file: File): Promise<string | null> {
  const image = new Image();
  const url = URL.createObjectURL(file);
  try {
    image.src = url;
    await image.decode();
    return findQr(frame(image, image.naturalWidth, image.naturalHeight, MAX_IMAGE_SIDE, document.createElement('canvas')));
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function scanCamera(video: HTMLVideoElement, onReady: () => void, onRead: (text: string) => void, onError: () => void): () => void {
  let stopped = false;
  let stream: MediaStream | undefined;
  let animation = 0;
  let lastScan = -Infinity;
  const canvas = document.createElement('canvas');

  function stop(): void {
    stopped = true;
    cancelAnimationFrame(animation);
    stream?.getTracks().forEach((track) => track.stop());
    video.srcObject = null;
  }

  function fail(): void {
    if (stopped) return;
    stop();
    onError();
  }

  function scan(time: number): void {
    if (stopped) return;
    try {
      if (video.videoWidth && video.readyState >= 2 && time - lastScan >= 125) {
        lastScan = time;
        const text = readQrFrame(frame(video, video.videoWidth, video.videoHeight, 960, canvas));
        if (text !== null) {
          stop();
          onRead(text);
          return;
        }
      }
      animation = requestAnimationFrame(scan);
    } catch {
      fail();
    }
  }

  async function open(): Promise<void> {
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      if (stopped) return stop();
      for (const track of stream.getVideoTracks()) track.addEventListener('ended', fail, { once: true });
      video.srcObject = stream;
      await video.play();
      if (stopped) return;
      onReady();
      animation = requestAnimationFrame(scan);
    } catch {
      fail();
    }
  }

  // Defer even the failure callback until the caller holds the stop function.
  void Promise.resolve().then(() => { if (!stopped) return open(); });
  return stop;
}
