import { describe, expect, it } from 'vitest';
import { MOVE, QUIET, READ, Turns } from '../src/site/steps';

/** One story of `last + 1` steps, moved by nothing but wheel events: [milliseconds, delta]. */
function story(events: readonly (readonly [number, number])[], from = 0, last = 6) {
  let step = from;
  let started = -Infinity;
  let left = 0;
  const turns = new Turns();
  const shown: [number, number][] = [];
  for (const [now, delta] of events) {
    const free = now >= started + MOVE + READ;
    const way = turns.turn(delta, now, free);
    if (way === 'mine' || way === 0) continue;
    if (step + way < 0 || step + way > last) {
      left += 1;
      continue;
    }
    step += way;
    started = now;
    shown.push([now, step]);
  }
  return { step, shown, left };
}
const notches = (count: number, gap: number, from = 0, delta = 100) => Array.from({ length: count }, (_, i) => [from + i * gap, delta] as const);
/** A hard throw on a touchpad: it grows for a moment, then fades for more than a second. */
const fling = (from = 0, sign = 1) => Array.from({ length: 95 }, (_, i) => [from + i * 16, sign * Math.max(1, Math.round(i < 6 ? 20 * (i + 1) : 120 * 0.94 ** (i - 6)))] as const);

describe('one movement is one step', () => {
  it.each([
    ['one notch', notches(1, 0)], ['ten fast notches', notches(10, 25)], ['a wheel that spins on for four seconds', notches(100, 40)],
    ['a throw on a touchpad with its tail', fling()], ['two throws while the scene still changes', [...notches(5, 30), ...notches(5, 30, 450)]],
  ])('%s', (_name, events) => {
    expect(story(events).step).toBe(1);
  });

  it('goes back in the same way', () => {
    expect(story(fling(0, -1), 4).step).toBe(3);
    expect(story(notches(10, 25, 0, -100), 4).step).toBe(3);
  });

  it('two movements are two steps, and a second one that began early waits for its turn', () => {
    expect(story([...notches(8, 30), ...notches(8, 30, 2_000)]).step).toBe(2);
    expect(story([...fling(), ...fling(95 * 16 + QUIET + 20)]).step).toBe(2);
    const early = story([...notches(5, 30), ...notches(20, 40, MOVE)]);
    expect(early.step).toBe(2);
    expect(early.shown[1]![0]).toBeGreaterThanOrEqual(MOVE + READ);
  });

  it('turning round is a new movement', () => {
    expect(story([...notches(5, 30), ...notches(3, 60, MOVE + READ, -100)]).shown.map(([, step]) => step)).toEqual([1, 0]);
  });

  it('a finger that only rests on the touchpad moves nothing', () => {
    expect(story([[0, 1], [16, 2], [32, 1]]).step).toBe(0);
  });

  it('leaves the story only with a movement of its own', () => {
    expect(story(fling(), 5)).toMatchObject({ step: 6, left: 0 });
    const after = story([...fling(), ...notches(3, 30, 3_000)], 5);
    expect(after).toMatchObject({ step: 6 });
    expect(after.left).toBeGreaterThan(0);
  });
});

it('a movement that has done its work elsewhere on the page makes no step, whatever the last one was', () => {
  const turns = new Turns();
  turns.turn(400, 0, true);
  for (let at = 5_000; at < 6_000; at += 16) {
    if (at < 5_200) turns.spend(at);
    else expect(turns.turn(-300, at, true)).toBe('mine');
  }
  expect(turns.turn(-300, 6_000 + QUIET, true)).toBe(-1);
});

it('keeps a scene long enough to be read and not so long that it annoys', () => {
  expect(MOVE).toBeGreaterThanOrEqual(800);
  expect(MOVE).toBeLessThanOrEqual(1_000);
  expect(MOVE + READ).toBeLessThanOrEqual(1_400);
});
