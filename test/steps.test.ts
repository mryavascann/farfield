import { describe, expect, it } from 'vitest';
import { AGAIN, MOVE, QUIET, READ, Turns } from '../src/site/steps';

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

/** How a throw fades: slowly or fast, with coarse or fine events, unevenly, and with a last part of single pixels. */
const fading = (from: number, half: number, gap: number, length: number, rough = 0) => Array.from({ length: Math.floor(length / gap) }, (_, i) => {
  const wave = 1 + rough * Math.sin(i * 2.4);
  return [from + i * gap, Math.max(1, Math.round(gap * 7 * wave * 0.5 ** ((i * gap) / half)))] as const;
});
/** The stream without the events of some moments: a busy page hands several of them over as one. */
const bundled = (events: readonly (readonly [number, number])[], every: number) => {
  const all: [number, number][] = [];
  for (const [at, delta] of events) {
    const slot = Math.ceil(at / every) * every;
    if (all.at(-1)?.[0] === slot) all.at(-1)![1] += delta;
    else all.push([slot, delta]);
  }
  return all;
};

describe('one movement is one step', () => {
  it.each([
    ['one notch', notches(1, 0)], ['ten fast notches', notches(10, 25)], ['a wheel that spins for a second', notches(40, 30)],
    ['a throw on a touchpad with its tail', fling()], ['two throws while the scene still changes', [...notches(5, 30), ...notches(5, 30, 450)]],
    ['a throw that fades fast', fading(0, 120, 8, 1_600)], ['a throw that fades for three seconds', fading(0, 350, 16, 3_000)],
    ['an uneven throw', fading(0, 300, 16, 3_000, 0.35)], ['a throw on a page that is busy', bundled(fading(0, 300, 16, 3_000, 0.2), 90)],
    ['a throw that ends in single pixels', [...fading(0, 200, 16, 1_600), ...notches(250, 16, 1_600, 1)]],
    ['a finger that starts slowly and then throws', [...notches(12, 16, 0, 4), ...fading(192, 250, 16, 2_600)]],
  ])('%s', (_name, events) => {
    expect(story(events).step).toBe(1);
    expect(story(events.map(([at, delta]) => [at, -delta] as const), 4).step).toBe(3);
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

  it('a new throw into the tail of the last one is a step of its own', () => {
    const tail = fading(0, 350, 16, 1_700);
    expect(story([...tail, ...fading(1_700, 250, 16, 1_600)]).shown.map(([, step]) => step)).toEqual([1, 2]);
    // One that comes while the scene still changes waits until the scene can be left.
    const early = story([...fading(0, 200, 16, 800), ...fading(800, 300, 16, 2_000)]);
    expect(early.shown.map(([, step]) => step)).toEqual([1, 2]);
    expect(early.shown[1]![0]).toBeGreaterThanOrEqual(MOVE + READ);
    // Three in a row, each into the tail of the one before.
    expect(story([0, 1_500, 3_000].flatMap((from) => fading(from, 300, 16, 1_500))).shown.map(([, step]) => step)).toEqual([1, 2, 3]);
  });

  it.each([
    ['a notch every 60 ms', notches(200, 60)], ['a notch every 40 ms', notches(300, 40)], ['a notch every 150 ms', notches(90, 150)],
    ['two fingers that keep pulling', notches(800, 16, 0, 6)], ['a hand that turns unevenly', notches(200, 60).map(([at, delta], i) => [at + ((i * 7) % 5) * 9, delta] as const)],
    ['a hard start that goes on more slowly', [...notches(12, 20), ...notches(170, 70, 240)]],
  ])('%s without a rest goes through the whole story, one step after the other', (_name, events) => {
    const { shown, left } = story(events);
    expect(shown.map(([, step]) => step)).toEqual([1, 2, 3, 4, 5, 6]);
    // The next movement of the same turn goes on to the doors.
    expect(left).toBeGreaterThan(0);
    for (const [i, [at]] of shown.entries()) if (i) {
      expect(at - shown[i - 1]![0]).toBeGreaterThanOrEqual(AGAIN);
      expect(at - shown[i - 1]![0]).toBeLessThan(AGAIN + 500);
    }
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

it('a movement that goes on past the place where it came from makes a step only after the same time', () => {
  const turns = new Turns();
  turns.spend(0);
  const steps: number[] = [];
  for (let at = 16; at < 4_000; at += 16) if (turns.turn(-60, at, true) === -1) steps.push(at);
  expect(steps).toHaveLength(2);
  expect(steps[0]).toBeGreaterThanOrEqual(AGAIN);
});

it('keeps a scene long enough to be read and not so long that it annoys', () => {
  expect(AGAIN).toBeGreaterThanOrEqual(MOVE + READ);
  expect(AGAIN).toBeLessThanOrEqual(1_600);
  expect(MOVE).toBeGreaterThanOrEqual(800);
  expect(MOVE).toBeLessThanOrEqual(1_000);
  expect(MOVE + READ).toBeLessThanOrEqual(1_400);
});
