import { describe, expect, it } from 'vitest';
import { placePointer, type Box, type Size } from '../src/shared/pointer';

const VIEW: Size = { width: 1440, height: 810 };
const LABEL: Size = { width: 96, height: 30 };
const box = (left: number, top: number, width: number, height: number): Box => ({ left, top, width, height });
/** Everything the pointer draws around its tip, for one kind of pointer. */
const drawn = (target: Box, view: Size, kind: 'mouse' | 'touch', free?: (label: Box) => boolean, on?: { spot?: Box; filled?: Box[]; rtl?: boolean }) => {
  const { x, y, label } = placePointer(target, view, LABEL, kind, free, on);
  if (!label) throw new Error('no place for its words');
  const mark = kind === 'mouse' ? box(x, y, 33, 49) : box(x - 22, y - 22, 44, 44);
  const reach = kind === 'mouse' ? 13 : 22;
  return { x, y, mark, ring: box(x - reach, y - reach, reach * 2, reach * 2), label: box(x + label.x, y + label.y, LABEL.width, LABEL.height) };
};
const inside = (inner: Box, outer: Size) =>
  inner.left >= 0 && inner.top >= 0 && inner.left + inner.width <= outer.width && inner.top + inner.height <= outer.height;
const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left))
  * Math.max(0, Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top));

const TARGETS: [string, Box, Size][] = [
  ['a button in the middle', box(600, 400, 220, 60), VIEW],
  ['a button at the right edge', box(1290, 20, 130, 44), VIEW],
  ['a button in the bottom right corner', box(1200, 740, 230, 60), VIEW],
  ['a button as wide as a phone, at its foot', box(20, 742, 350, 56), { width: 390, height: 844 }],
  ['a small switch', box(300, 500, 90, 50), { width: 390, height: 844 }],
  ['a button at the top', box(260, 8, 120, 40), { width: 390, height: 844 }],
];

describe.each(['mouse', 'touch'] as const)('the %s pointer', (kind) => {
  it.each(TARGETS)('puts its tip on %s', (_name, target, view) => {
    const { x, y } = drawn(target, view, kind);
    expect(x).toBeGreaterThan(target.left);
    expect(x).toBeLessThan(target.left + target.width);
    expect(y).toBeGreaterThan(target.top);
    expect(y).toBeLessThan(target.top + target.height);
  });

  it.each(TARGETS)('stays in the window beside %s', (_name, target, view) => {
    const { mark, label } = drawn(target, view, kind);
    expect(inside(mark, view)).toBe(true);
    expect(inside(label, view)).toBe(true);
    expect(overlap(mark, label)).toBe(0);
  });

  it.each(TARGETS)('moves its words off what stands beside %s', (_name, target, view) => {
    const usual = drawn(target, view, kind);
    const free = (label: Box) => overlap(label, usual.label) === 0;
    const { x, y, mark, label } = drawn(target, view, kind, free);
    expect([x, y]).toEqual([usual.x, usual.y]);
    expect(overlap(label, usual.label)).toBe(0);
    expect(overlap(label, target)).toBe(0);
    expect(overlap(label, mark)).toBe(0);
    expect(inside(label, view)).toBe(true);
  });

  it.each(TARGETS)('keeps its words to itself at %s when there is no free place for them', (_name, target, view) => {
    const { x, y } = drawn(target, view, kind);
    expect(placePointer(target, view, LABEL, kind, () => false)).toEqual({ x, y, label: null });
  });

  it('leaves the words of a button free', () => {
    for (const [, target, view] of TARGETS) {
      const { label } = drawn(target, view, kind);
      const words = box(target.left + target.width * 0.2, target.top + target.height * 0.3, target.width * 0.4, target.height * 0.4);
      expect(overlap(label, words)).toBe(0);
    }
  });

  it('stands in the middle of a target without words', () => {
    const target = box(600, 400, 220, 60);
    const { x, y } = drawn(target, VIEW, kind);
    expect(Math.abs(x - 710)).toBeLessThan(12);
    expect(Math.abs(y - 430)).toBeLessThan(12);
  });

  it.each<[string, Box, Box[]]>([
    ['a button with its words in the middle', box(600, 400, 280, 60), [box(680, 418, 120, 24)]],
    ['a button with room for the pointer at its right', box(68, 384, 238, 60), [box(98, 401, 156, 25)]],
    ['a tall button with two lines and an arrow', box(630, 487, 262, 170), [box(643, 512, 136, 48), box(643, 560, 143, 56), box(838, 540, 38, 38)]],
    ['a button as wide as a phone', box(20, 743, 350, 54), [box(117, 757, 156, 26)]],
  ])('keeps off the words of %s, and near its middle', (_name, target, filled) => {
    const { x, y, mark, ring, label } = drawn(target, VIEW, kind, undefined, { filled });
    expect(x).toBeGreaterThan(target.left);
    expect(x).toBeLessThan(target.left + target.width);
    expect(y).toBeGreaterThan(target.top);
    expect(y).toBeLessThan(target.top + target.height);
    for (const words of filled) {
      expect(overlap(ring, words)).toBe(0);
      expect(overlap(label, words)).toBe(0);
      if (kind === 'mouse') expect(overlap(mark, words)).toBe(0);
    }
    // Not at a corner: its middle is nearer than any corner.
    const [centreX, centreY] = [target.left + target.width / 2, target.top + target.height / 2];
    expect(Math.abs(y - centreY)).toBeLessThan(target.height * 0.3);
    expect(Math.abs(x - centreX)).toBeLessThan(target.width * 0.45);
  });

  it('stands at the right of words that are in the middle, on every button alike', () => {
    for (const width of [128, 156, 162, 163]) {
      const words = box(195 - width / 2, 758, width, 24);
      const { x } = drawn(box(20, 742, 350, 56), { width: 390, height: 844 }, kind, () => true, { filled: [words] });
      expect(x, `${width}`).toBeGreaterThan(195 + width / 2);
    }
  });

  it('keeps its words a little inside the target they stand over', () => {
    const { label } = drawn(box(94, 626, 202, 170), { width: 390, height: 844 }, 'touch', (words) => words.top + words.height < 626, { spot: box(250, 700, 28, 28) });
    expect(label.left + label.width).toBeLessThanOrEqual(94 + 202 - 6);
    expect(label.left).toBeGreaterThanOrEqual(94 + 6);
  });

  it('still finds a place on a button full of words', () => {
    const target = box(600, 400, 150, 44);
    const { x, y, label } = drawn(target, VIEW, kind, undefined, { filled: [box(606, 404, 138, 36)] });
    expect(x > 600 && x < 750 && y > 400 && y < 444).toBe(true);
    expect(overlap(label, target)).toBe(0);
  });

  it('leaves the beginning of the words to be read, whichever way they run', () => {
    // Two buttons of the application on a phone, full of words: 0.45 of a line is its first two or three words.
    for (const [target, lines] of [
      [box(600, 400, 150, 44), [box(606, 406, 138, 32)]],
      [box(500, 300, 320, 96), [box(510, 312, 300, 34), box(510, 348, 300, 34)]],
    ] as const) {
      for (const rtl of [false, true]) {
        const { x, mark } = drawn(target, VIEW, kind, undefined, { filled: [...lines], rtl });
        expect(rtl ? x <= target.left + target.width / 2 : x >= target.left + target.width / 2, `${rtl}`).toBe(true);
        expect(x > target.left && x < target.left + target.width).toBe(true);
        for (const line of lines) {
          const first = box(rtl ? line.left + line.width * 0.55 : line.left, line.top, line.width * 0.45, line.height);
          expect(overlap(mark, first)).toBe(0);
          expect(overlap(mark, line)).toBeLessThan(line.width * line.height * 0.2);
        }
      }
    }
    // With room at both sides it is at the end of the words.
    const words = box(660, 418, 100, 24);
    expect(drawn(box(600, 400, 220, 60), VIEW, kind, undefined, { filled: [words], rtl: true }).x).toBeLessThan(660);
    expect(drawn(box(600, 400, 220, 60), VIEW, kind, undefined, { filled: [words] }).x).toBeGreaterThan(760);
  });

  it('stays on a target that reaches over the edge of the window, and off its words', () => {
    // The large button of a page that is scrolled: its first line is still to be seen.
    const target = box(20, 560, 320, 150);
    const lines = [box(34, 580, 120, 40), box(34, 624, 130, 40)];
    const { x, y, mark } = drawn(target, { width: 360, height: 640 }, kind, undefined, { filled: lines });
    expect(x > 20 && x < 340 && y > 560 && y < 640).toBe(true);
    for (const line of lines) expect(overlap(mark, line)).toBe(0);
    // So little of it is left that the arrow does not fit: its tip is still on it.
    const cut = drawn(box(400, 780, 220, 60), VIEW, kind);
    expect(cut.y).toBeGreaterThan(780);
  });

  it('covers next to nothing of a picture it has no room beside', () => {
    // "Create my key" and its arrow, cut off by the foot of a phone that lies on its side.
    const picture = box(722, 336, 26, 22);
    const filled = [box(598, 318, 88, 28), box(598, 350, 92, 34), picture];
    const { mark, ring } = drawn(box(587, 304, 172, 156), { width: 829, height: 390 }, 'mouse', undefined, { filled });
    for (const line of filled.slice(0, 2)) expect(overlap(mark, line)).toBe(0);
    for (const line of filled) expect(overlap(ring, line)).toBe(0);
    expect(overlap(mark, picture)).toBeLessThan(picture.width * picture.height * 0.2);
  });

  it('puts its tip on the part of the target it is told', () => {
    const [target, knob] = [box(640, 430, 246, 120), box(772, 486, 44, 44)];
    const { x, y, label } = drawn(target, VIEW, kind, undefined, { spot: knob, filled: [box(656, 450, 90, 80)] });
    expect(x > knob.left && x < knob.left + knob.width && y > knob.top && y < knob.top + knob.height).toBe(true);
    expect(overlap(label, knob)).toBe(0);
    // Its words are next to the target.
    expect(Math.max(label.left - 886, 640 - label.left - label.width, label.top - 550, 430 - label.top - label.height)).toBeLessThan(40);
  });
});
