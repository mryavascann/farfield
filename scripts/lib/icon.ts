/**
 * The product's mark, drawn in code: a white F whose middle arm is yellow. The installed app's icons
 * are files; the picture in the browser tab is part of each page, so it needs no request.
 */
import { crc32, deflateSync } from 'node:zlib';

export const ICON_BACKGROUND = '#052c38';

type Bar = { colour: string; x: [number, number]; y: [number, number] };
const mark = (stem: Pick<Bar, 'x' | 'y'>, top: Pick<Bar, 'x' | 'y'>, arm: Pick<Bar, 'x' | 'y'>): Bar[] =>
  [{ colour: '#ffffff', ...stem }, { colour: '#ffffff', ...top }, { colour: '#f5ba4d', ...arm }];
/** On a grid of 512, inside the circle that a phone may cut an icon to. */
const LARGE = mark({ x: [150, 242], y: [86, 426] }, { x: [150, 362], y: [86, 164] }, { x: [242, 338], y: [204, 276] });
/** On a grid of 32, with every edge on a whole pixel. */
const SMALL = mark({ x: [9, 15], y: [5, 27] }, { x: [9, 23], y: [5, 10] }, { x: [15, 21], y: [13, 17] });

function pngChunk(type: string, data: Buffer): Buffer {
  const payload = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const length = Buffer.alloc(4);
  const checksum = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  checksum.writeUInt32BE(crc32(payload));
  return Buffer.concat([length, payload, checksum]);
}

export function pngIcon(size: number): Buffer {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // Bits per channel.
  header[9] = 2; // RGB.

  const rgb = (colour: string) => Buffer.from(colour.slice(1), 'hex');
  const stride = 1 + size * 3; // The first byte of a row selects the unfiltered format.
  const pixels = Buffer.alloc(stride * size);
  const fill = (colour: string, [left, right]: [number, number], [top, bottom]: [number, number]) => {
    for (let y = top; y < bottom; y++) pixels.fill(rgb(colour), y * stride + 1 + left * 3, y * stride + 1 + right * 3);
  };
  fill(ICON_BACKGROUND, [0, size], [0, size]);
  const [bars, grid] = size <= 32 ? [SMALL, 32] : [LARGE, 512];
  const scale = ([from, to]: [number, number]): [number, number] => [Math.round((from * size) / grid), Math.round((to * size) / grid)];
  for (const { colour, x, y } of bars) fill(colour, scale(x), scale(y));
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(pixels)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const NO_ICON = '<link rel="icon" href="data:,">';

/** Puts the mark where the page's source says that it has no icon. */
export function withTabIcon(html: string): string {
  if (!html.includes(NO_ICON)) throw new Error('page has no place for its tab icon');
  return html.replace(NO_ICON, `<link rel="icon" href="data:image/png;base64,${pngIcon(32).toString('base64')}">`);
}
