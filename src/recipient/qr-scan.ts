import jsQR from 'jsqr';

export interface Pixels {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

function decode({ data, width, height }: Pixels): string | null {
  return jsQR(data, width, height)?.data ?? null;
}

function sample(image: Pixels, left: number, top: number, width: number, height: number, scale: number): Pixels {
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const row = (top + Math.floor(y * height / h)) * image.width;
    for (let x = 0; x < w; x++) {
      const index = (row + left + Math.floor(x * width / w)) * 4;
      const offset = (y * w + x) * 4;
      data[offset] = image.data[index]!;
      data[offset + 1] = image.data[index + 1]!;
      data[offset + 2] = image.data[index + 2]!;
      data[offset + 3] = image.data[index + 3]!;
    }
  }
  return { data, width: w, height: h };
}

function tileStarts(length: number, side: number): number[] {
  const starts: number[] = [];
  const last = length - side;
  const stride = Math.max(1, Math.floor(side * 0.65));
  for (let start = 0; start < last; start += stride) starts.push(start);
  return [...starts, last];
}

export function findQr(image: Pixels, read: (image: Pixels) => string | null = decode): string | null {
  const { width, height, data } = image;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 8 || height < 8 || data.length !== width * height * 4) return null;
  const full = read(image);
  if (full !== null) return full;

  const scale = 1_400 / Math.max(width, height);
  if (scale < 1) {
    const reduced = read(sample(image, 0, 0, width, height, scale));
    if (reduced !== null) return reduced;
  }
  const side = Math.min(width, height, 800);
  for (const top of tileStarts(height, side)) {
    for (const left of tileStarts(width, side)) {
      const tile = read(sample(image, left, top, side, side, side < 450 ? 2 : 1));
      if (tile !== null) return tile;
    }
  }
  return null;
}

export function readQrFrame(image: Pixels): string | null {
  return decode(image);
}
