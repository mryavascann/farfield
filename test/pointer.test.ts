import { describe, expect, it } from 'vitest';
import { placePointer, type Box, type Size } from '../src/shared/pointer';

const VIEW: Size = { width: 1440, height: 810 };
const LABEL: Size = { width: 96, height: 30 };
const box = (left: number, top: number, width: number, height: number): Box => ({ left, top, width, height });
/** Everything the pointer draws around its tip, for one kind of pointer. */
const drawn = (target: Box, view: Size, kind: 'mouse' | 'touch', free?: (label: Box) => boolean) => {
  const { x, y, label } = placePointer(target, view, LABEL, kind, free);
  const mark = kind === 'mouse' ? box(x, y, 33, 49) : box(x - 22, y - 22, 44, 44);
  return { x, y, mark, label: box(x + label.x, y + label.y, LABEL.width, LABEL.height) };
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

  it.each(TARGETS)('keeps its usual place at %s when there is no free one', (_name, target, view) => {
    expect(drawn(target, view, kind, () => false)).toEqual(drawn(target, view, kind));
  });

  it('leaves the words of a button free', () => {
    for (const [, target, view] of TARGETS) {
      const { label } = drawn(target, view, kind);
      const words = box(target.left + target.width * 0.2, target.top + target.height * 0.3, target.width * 0.4, target.height * 0.4);
      expect(overlap(label, words)).toBe(0);
    }
  });
});
