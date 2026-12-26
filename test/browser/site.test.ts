/**
 * The landing page, the details page and the recorded run, as `npm run build:site` writes them, in a real
 * browser: the story by pressing, by the wheel, by a finger and by the keys, every window it has to fit,
 * reduced motion, no script, and what a phone downloads. The browser can reach nothing but this machine.
 */
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildSite } from '../../scripts/build-site';
import { DETAILS_IMAGES, LARGE_IMAGES, PHONE_IMAGES } from '../../src/site/page';
import { AGAIN, MOVE, QUIET, READ } from '../../src/site/steps';
import { STEPS } from '../../src/site/visit';
import { audit, ring } from './audit';
import { launch, until, type Browser, type Page } from './chrome';

declare global { interface Window { blocked: string[]; seen: { step: number; at: number; by: number }[]; stir: { at: number; turned: number; by: number }; shown(): Promise<void> } }

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.webp': 'image/webp', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };
/** What is pressed to go on from each step. */
const PRESS = ['#phone .switch', '#phone .create', '.scene-code .button', '[data-to="refused"]', '.scene-refused .button', '#phone .switch'];
const SCENES = STEPS.map(({ id }) => id as string);
const LAST = SCENES.length - 1;
/** Where words stand on a photograph. */
const PICTURES = '#bar, .visit, .doors, .account-section, .team';
/** Running text with links in its sentences. */
const TEXT = '.more, .today';

let folder: string;
let server: Server;
let origin: string;
let browser: Browser;
let page: Page;
let served: string[] = [];
/** Files the server does not have for now. */
let missing = /^$/;

beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'farfield-site-'));
  await buildSite(folder);
  server = createServer((request, response) => {
    const name = new URL(request.url!, 'http://localhost').pathname.slice(1) || 'index.html';
    (missing.test(name) ? Promise.reject(new Error(name)) : readFile(join(folder, name))).then((body) => {
      served.push(name);
      response.writeHead(200, { 'content-type': TYPES[extname(name)] ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(body);
    }, () => response.writeHead(404).end());
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await launch(() => undefined);
  page = browser.pages[0]!;
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    window.blocked = [];
    addEventListener('securitypolicyviolation', (event) => window.blocked.push(event.violatedDirective + ' ' + event.blockedURI));
    // When the page was last touched or moved, how far the wheel has turned in it, and when its last turn was made.
    window.stir = { at: 0, turned: 0, by: 0 };
    for (const type of ['wheel', 'touchstart', 'touchmove', 'touchend', 'keydown', 'click', 'scroll', 'resize']) addEventListener(type, (event) => {
      const now = () => { stir.at = performance.now(); };
      if (type === 'wheel') Object.assign(stir, { turned: stir.turned + event.deltaY, by: event.timeStamp });
      now();
      setTimeout(now);
    }, { capture: true, passive: true });
    // The next recorded screen is in its frame, and at its place there.
    window.shown = async () => {
      const inside = () => document.querySelector('#screen').contentDocument;
      while (inside()?.readyState !== 'complete' || !inside().body?.childElementCount || inside().read) await new Promise((resolve) => setTimeout(resolve, 20));
      inside().read = true;
      await inside().fonts.ready;
      for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
    };` });
});

afterAll(async () => {
  await browser?.close();
  server?.closeAllConnections();
  server?.close();
  if (folder) await rm(folder, { recursive: true, force: true });
});

beforeEach(async () => {
  missing = /^$/;
  await page.send('Network.setBypassServiceWorker', { bypass: false });
  await motion('no-preference');
  await page.send('Emulation.setScriptExecutionDisabled', { value: false });
});

const resize = (width: number, height: number, deviceScaleFactor = 1) =>
  page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: width < 600 });
const motion = (value: 'reduce' | 'no-preference') => page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value }] });

async function open(width = 1440, height = 900, name = 'index.html', scale = 1): Promise<void> {
  await resize(width, height, scale);
  // Another page in between: the address alone would only move the page to a section.
  await page.goto('about:blank');
  await page.goto(`${origin}/${name}`);
  await page.run(async () => { await document.fonts.ready; });
}

const pause = (ms: number) => page.wait(ms);
const live = () => page.run(() => document.querySelector('#visit')!.classList.contains('live'));
const step = () => page.run(() => Number(document.querySelector<HTMLElement>('.stage')!.dataset.step));
/** Whether the page has moved within the last few frames. */
const moving = () => page.run(async () => {
  const before = scrollY;
  for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
  return scrollY !== before;
});
const waitStep = async (index: number) => {
  await until(async () => (await step()) === index && !(await moving()), `step ${index + 1}, “${SCENES[index]}”`);
};
/** Nothing has touched or moved the page for so long by its own clock, and everything in it has come to its place. */
const rest = (ms: number) => page.run(async (time) => {
  const left = () => window.stir.at + time - performance.now();
  const moves = () => document.getAnimations().some((one) => one instanceof CSSTransition && one.playState === 'running');
  while (left() > 0 || moves()) await new Promise((resolve) => setTimeout(resolve, Math.max(20, left())));
  for (let i = 0; i < 2; i++) await new Promise(requestAnimationFrame);
}, ms);
/** The scene has come and may be left again. */
const settled = () => rest(MOVE + READ + QUIET + 60);
/** Go straight to a step, as its part of the line does, and wait until it is drawn. */
const goTo = async (index: number) => {
  await page.run((at) => document.querySelectorAll<HTMLElement>('.parts a')[at]!.click(), index);
  await waitStep(index);
  await rest(650);
};
/** Note every step the page shows from now on, and when. */
const watchSteps = () => page.run(() => {
  const stage = document.querySelector<HTMLElement>('.stage')!;
  window.seen = [];
  new MutationObserver(() => window.seen.push({ step: Number(stage.dataset.step), at: performance.now(), by: window.stir.by }))
    .observe(stage, { attributes: true, attributeFilter: ['data-step'] });
});
const seen = () => page.run(() => window.seen.map((item) => item.step));
/** Press the first match in view where it stands. `Page.click` would scroll it to the middle, and here the place is the step. */
const point = async (selector: string, times = 1) => {
  const at = await until(() => page.run((all) => {
    for (const node of document.querySelectorAll<HTMLElement>(all)) {
      const box = node.getBoundingClientRect();
      const [x, y] = [box.left + box.width / 2, box.top + box.height / 2];
      const hit = box.width > 0 && document.elementFromPoint(x, y);
      if (hit && node.contains(hit) && getComputedStyle(node).visibility === 'visible') return { x, y };
    }
    return null;
  }, selector), `${selector} in view`);
  await page.press(at, times);
};
/** Where the two doors are in the window: the heading's distance from the bar, what is below the links, and the page's place. */
const doors = () => page.run(() => {
  const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
  return {
    heading: Math.round(box('#use-title').top - box('#bar').bottom), links: Math.round(innerHeight - box('.use-foot').bottom),
    top: Math.round(scrollY), left: Math.round(document.documentElement.scrollHeight - innerHeight - scrollY),
  };
});
/** The bright buttons that can be seen and pressed in the window, by their words. */
const bright = () => page.run(() => [...document.querySelectorAll<HTMLElement>('.button')].filter((node) => {
  const { left, top, width, height } = node.getBoundingClientRect();
  const hit = width > 0 && document.elementFromPoint(left + width / 2, top + height / 2);
  return !!hit && (node.contains(hit) || hit.contains(node)) && getComputedStyle(node).visibility === 'visible';
}).map((node) => node.innerText.trim()));
const switches = () => page.run(() => [...document.querySelectorAll('.switch')].map((e) => e.getAttribute('aria-checked')));
const press = async (key: string, code = key, windowsVirtualKeyCode = 13, text?: string, modifiers = 0) => {
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode, modifiers, ...(text && { text }) });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode, modifiers });
};
const enter = () => press('Enter', 'Enter', 13, '\r');
const tab = () => press('Tab', 'Tab', 9);
/**
 * Real turns of the wheel over the middle of the page, one every `every` milliseconds, until it is `enough`. Each says
 * when it was made, as a hand would, so a busy machine that brings them late does not make another movement of them.
 */
const wheel = async (turns: readonly number[], every = 16, enough?: () => Promise<boolean>) => {
  const turned = () => page.run(() => window.stir.turned);
  const [before, start] = [await turned(), Date.now()];
  const sent: Promise<unknown>[] = [];
  let far = 0;
  for (const [i, deltaY] of turns.entries()) {
    if (await enough?.()) break;
    sent.push(page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 300, y: 300, deltaX: 0, deltaY, timestamp: (start + i * every) / 1000 }));
    far += deltaY;
    await new Promise((resolve) => setTimeout(resolve, start + (i + 1) * every - Date.now()));
  }
  await Promise.all(sent);
  // The browser has taken them all before the page gets the last one.
  await until(async () => Math.abs(await turned() - before - far) < 1, 'every turn of the wheel on the page');
};
/** One finger over the screen of a phone, from one height to another. */
const swipe = async (from: number, to: number, x = 195) => {
  const start = Date.now();
  const send = (type: string, i: number, y?: number) => page.send('Input.dispatchTouchEvent', { type, touchPoints: y === undefined ? [] : [{ x, y }], timestamp: (start + i * 30) / 1000 });
  await send('touchStart', 0, from);
  for (let i = 1; i <= 12; i++) {
    await new Promise((resolve) => setTimeout(resolve, start + i * 30 - Date.now()));
    await send('touchMove', i, from + ((to - from) * i) / 12);
  }
  await send('touchEnd', 13);
};
const touch = (enabled: boolean) => page.send('Emulation.setTouchEmulationEnabled', { enabled, ...(enabled && { maxTouchPoints: 5 }) });
/** What a touchpad sends after a hard throw: a strong start, then a long tail that dies away. */
const THROW = Array.from({ length: 70 }, (_, i) => Math.max(1, Math.round(420 * 0.93 ** i)));

/** Windows, and the scale at which the photograph of the table fills its frame there. */
const TABLES = [[402, 714, 0.2746], [390, 699, 0.2649], [820, 1180, 0.5876], [844, 390, 0.4124], [1180, 820, 0.7178], [1440, 900, 0.7879]] as const;
const table = () => page.run(() => [...document.querySelectorAll<HTMLElement>('.desk')].map((desk) => new DOMMatrix(getComputedStyle(desk).transform).a));

it('draws the table at its size in every window, also after the window was turned', async () => {
  for (const [width, height, scale] of TABLES) {
    await open(width, height);
    const drawn = [await table()];
    await resize(height, width);
    await pause(300);
    await resize(width, height);
    await pause(300);
    drawn.push(await table());
    for (const scales of drawn) {
      expect(scales).toHaveLength(2);
      for (const each of scales) expect(each / scale, `${width} × ${height}`).toBeCloseTo(1, 2);
    }
  }
});

describe('one movement is one step', () => {
  it.each<[string, number[], number]>([
    ['one notch of the wheel', [100], 16], ['ten fast notches', Array<number>(10).fill(240), 16],
    ['a hard throw on a touchpad with its long tail', THROW, 28], ['a slow drag of two fingers', Array<number>(20).fill(6), 20],
  ])('%s', async (_what, turns, every) => {
    await open();
    await pause(300);
    await watchSteps();
    await wheel(turns, every);
    await settled();
    expect(await seen()).toEqual([1]);
    await wheel(turns.map((turn) => -turn), every);
    await settled();
    expect(await seen()).toEqual([1, 0]);
    expect(await page.run(() => scrollY)).toBe(0);
  });

  it('goes through the whole story one by one, and every step stays long enough to be read', async () => {
    await open();
    await watchSteps();
    for (let i = 0; i < LAST; i++) {
      await wheel([120, 120, 120]);
      await settled();
    }
    const times = await page.run(() => window.seen);
    expect(times.map((item) => item.step)).toEqual([1, 2, 3, 4, 5, 6]);
    for (const [index, { at }] of times.entries()) if (index) expect(at - times[index - 1]!.at).toBeGreaterThanOrEqual(MOVE + READ);
  });

  it('goes on through the whole story to the doors while the wheel keeps turning, one step after the other', async () => {
    await open(1440, 900);
    await watchSteps();
    await wheel(Array<number>(600).fill(100), 60, async () => (await doors()).heading < 60);
    expect((await doors()).heading, 'the two doors').toBeLessThan(60);
    const times = await page.run(() => window.seen);
    expect(times.map((item) => item.step)).toEqual([1, 2, 3, 4, 5, 6]);
    // By the turns themselves: how late each of them reached the page says nothing about the story.
    for (const [index, { by }] of times.entries()) if (index) expect(by - times[index - 1]!.by).toBeGreaterThanOrEqual(AGAIN - 1);
    await settled();
    expect((await doors()).heading).toBeGreaterThanOrEqual(12);
  });

  it('takes a new throw into the tail of the last one as a step of its own', async () => {
    await open();
    await watchSteps();
    // The scene can be left again before the first throw has died away.
    await wheel([...THROW.slice(0, 55), ...THROW], 28);
    await settled();
    expect(await seen()).toEqual([1, 2]);
  });

  it.each([[1440, 810], [1366, 768], [1366, 650], [1920, 1080], [2560, 1300]])('goes on from the last step to the two doors at %i × %i, whole, and back', async (width, height) => {
    await open(width, height);
    await goTo(LAST);
    await settled();
    const end = await page.run(() => scrollY);
    await watchSteps();
    const places: number[] = [];
    for (const [turns, every] of [[[100], 16], [Array<number>(10).fill(240), 16], [THROW, 28]] as const) {
      await wheel([...turns], every);
      await settled();
      const found = await doors();
      places.push(found.top);
      expect(found.heading).toBeGreaterThanOrEqual(12);
      expect(found.heading).toBeLessThan(60);
      expect(found.links).toBeGreaterThanOrEqual(0);
      // In a window of a usual height there is nothing left to scroll to.
      if (height >= 760) expect(found.left).toBe(0);
      await wheel(turns.map((turn) => -turn), every);
      await settled();
      expect(await page.run(() => scrollY)).toBe(end);
    }
    expect(new Set(places).size).toBe(1);
    expect(await seen()).toEqual([]);
    // From there the story goes on as before.
    await wheel([-120]);
    await waitStep(LAST - 1);
  });

  it('lets the page go on below the doors, and comes back to them before the story', async () => {
    await open(1440, 640);
    await goTo(LAST);
    await settled();
    const end = await page.run(() => scrollY);
    await wheel([120]);
    await settled();
    const { top } = await doors();
    expect(top).toBeGreaterThan(end + 500);
    await wheel(Array<number>(12).fill(200));
    await until(async () => (await doors()).left === 0 && !(await moving()), 'the end of the page');
    expect(await page.run(() => scrollY)).toBeGreaterThan(top + 50);
    // Turning on where the page ends changes nothing for the way back.
    await pause(300);
    await wheel([120, 120]);
    await pause(300);
    await wheel(Array<number>(40).fill(-300));
    await settled();
    expect((await doors()).top).toBe(top);
    await wheel([-120]);
    await settled();
    expect(await page.run(() => scrollY)).toBe(end);
    expect(await step()).toBe(LAST);
  });

  it('stays above the first step when the wheel turns up', async () => {
    await open();
    await settled();
    await wheel([-120, -120]);
    await settled();
    expect(await step()).toBe(0);
    expect(await page.run(() => scrollY)).toBe(0);
  });

  it('a swipe on a phone, however long', async () => {
    await open(390, 844);
    await touch(true);
    const go = async (from: number, to: number, x?: number) => {
      await swipe(from, to, x);
      await settled();
    };
    try {
      await watchSteps();
      await go(700, 640);
      await go(800, 60);
      expect(await seen()).toEqual([1, 2]);
      await go(300, 420);
      expect(await seen()).toEqual([1, 2, 1]);
      // A finger that only rests asks for nothing.
      await go(400, 390, 8);
      expect(await step()).toBe(1);
      await goTo(LAST);
      await settled();
      const end = await page.run(() => scrollY);
      // A finger that turns back at once has not left the story.
      await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 8, y: 400 }] });
      for (const y of [399, 398]) await page.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 8, y }] });
      await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await pause(300);
      await go(300, 420);
      expect(await step()).toBe(LAST - 1);
      await goTo(LAST);
      await settled();
      await go(800, 60);
      const { top, heading } = await doors();
      expect(top).toBeGreaterThan(end + 500);
      expect(heading).toBeGreaterThanOrEqual(12);
      // On a phone the doors are higher than the window: here a finger moves the page itself.
      await go(700, 300);
      await until(async () => !(await moving()), 'the page to rest');
      expect((await doors()).top).toBeGreaterThan(top + 100);
      for (let i = 0; i < 6 && (await doors()).top > top; i++) await go(200, 780);
      await until(async () => !(await moving()), 'the page to rest');
      expect(Math.abs((await doors()).top - top)).toBeLessThanOrEqual(1);
      await go(200, 700);
      expect(await page.run(() => scrollY)).toBe(end);
      expect(await step()).toBe(LAST);
    } finally {
      await touch(false);
    }
  });

  it('leaves a page that is magnified with two fingers to the finger, and rests at a step again afterwards', async () => {
    await open(390, 844);
    await touch(true);
    const magnify = (pageScaleFactor: number) => page.send('Emulation.setPageScaleFactor', { pageScaleFactor });
    const top = () => page.run(() => Math.round(scrollY));
    const rest = () => page.run((last) => {
      const [visit, stage] = [document.querySelector<HTMLElement>('#visit')!, document.querySelector<HTMLElement>('.stage')!];
      return Math.abs(scrollY - visit.offsetTop - (Number(stage.dataset.step) * (visit.offsetHeight - stage.offsetHeight)) / last);
    }, LAST);
    /** Swipe until it is so, and note where the page was after each. */
    const go = async (from: number, to: number, there: () => Promise<boolean>) => {
      const places = [await top()];
      for (let i = 0; i < 16 && !(await there()); i++) {
        await swipe(from, to);
        await pause(260);
        // A throw into one that still runs would go several times as far.
        await until(async () => !(await moving()), 'the page to run out');
        places.push(await top());
      }
      expect(await there(), places.join(', ')).toBe(true);
      return places;
    };
    try {
      await magnify(2);
      await until(() => page.run(() => visualViewport!.scale > 1.9), 'the page twice as large');
      await watchSteps();
      const down = await go(720, 120, async () => (await step()) >= 3);
      // Nothing pulls the page back, not even some time after it has run out.
      expect(down).toEqual([...down].sort((a, b) => a - b));
      await until(async () => !(await moving()), 'the page to rest');
      const [there, on] = [await top(), await step()];
      await pause(700);
      expect(await top()).toBe(there);
      expect(await seen()).toEqual(Array.from({ length: on }, (_, i) => i + 1));
      // At its usual size it is at a step again.
      await magnify(1);
      await until(async () => (await rest()) < 2, 'the page at a step');
      expect(await step()).toBe(on);

      // From the last step to the doors and back into the story, also magnified.
      await goTo(LAST);
      await settled();
      await magnify(2);
      await until(() => page.run(() => visualViewport!.scale > 1.9), 'the page twice as large');
      await go(720, 120, async () => (await doors()).heading < 60);
      await go(120, 720, async () => (await step()) < LAST);
      await magnify(1);
      await until(async () => (await rest()) < 2, 'the page at a step');
      await settled();
      const at = await step();
      await swipe(700, 400);
      await waitStep(at + 1);
    } finally {
      await magnify(1);
      await touch(false);
    }
  });

  it('a key, also when it is held down', async () => {
    await open();
    await watchSteps();
    const keys: [string, string, number, number, string?][] = [
      ['ArrowDown', 'ArrowDown', 40, 1], ['PageDown', 'PageDown', 34, 2], [' ', 'Space', 32, 3, ' '], ['ArrowUp', 'ArrowUp', 38, 2], ['PageUp', 'PageUp', 33, 1],
    ];
    await page.run(() => (document.activeElement as HTMLElement | null)?.blur());
    for (const [key, code, number, to, text] of keys) {
      await press(key, code, number, text);
      await waitStep(to);
      await settled();
      await page.run(() => (document.activeElement as HTMLElement | null)?.blur());
    }
    expect(await seen()).toEqual([1, 2, 3, 2, 1]);
    for (let i = 0; i < 40; i++) {
      await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40, autoRepeat: i > 0 });
      await pause(40);
    }
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 });
    await settled();
    expect(await step()).toBe(2);
    // From the last step a key goes on to the doors, and another one back.
    await goTo(LAST);
    await settled();
    const end = await page.run(() => scrollY);
    await press('PageDown', 'PageDown', 34);
    await settled();
    expect((await doors()).heading).toBeGreaterThanOrEqual(12);
    await press('ArrowUp', 'ArrowUp', 38);
    await settled();
    expect(await page.run(() => scrollY)).toBe(end);
    await press('End', 'End', 35);
    await until(() => page.run(() => Math.abs(scrollY + innerHeight - document.documentElement.scrollHeight) < 3), 'the end of the page');
    await press('Home', 'Home', 36);
    await waitStep(0);
    expect(await page.run(() => scrollY)).toBe(0);
  });

  it('comes to rest at a step when the scroll bar is let go between two', async () => {
    await open();
    for (const [place, to] of [[2.3, 2], [4.7, 5], [0.4, 0]] as const) {
      await page.run((at) => {
        const [visit, stage] = [document.querySelector<HTMLElement>('#visit')!, document.querySelector<HTMLElement>('.stage')!];
        scrollTo({ top: visit.offsetTop + (at * (visit.offsetHeight - stage.offsetHeight)) / 6, behavior: 'instant' });
      }, place);
      await waitStep(to);
      await pause(400);
      expect(await page.run((at) => {
        const [visit, stage] = [document.querySelector<HTMLElement>('#visit')!, document.querySelector<HTMLElement>('.stage')!];
        return Math.abs(scrollY - visit.offsetTop - (at * (visit.offsetHeight - stage.offsetHeight)) / 6);
      }, to)).toBeLessThan(2);
    }
  });
});

describe('the story', () => {
  it.each([[1536, 730], [390, 844]])('leads by its bright buttons alone to the three ways into the app at %i × %i', async (width, height) => {
    await open(width, height);
    expect(await live()).toBe(true);
    await watchSteps();
    for (const [index, selector] of PRESS.entries()) {
      await waitStep(index);
      // There is one pointer, and it is at the thing to press.
      await until(() => page.run((all) => {
        const pointers = [...document.querySelectorAll('.press-pointer.seen')];
        if (pointers.length !== 1) return false;
        const tip = pointers[0]!.getBoundingClientRect();
        return [...document.querySelectorAll(all)].some((node) => {
          const box = node.getBoundingClientRect();
          return tip.left >= box.left - 2 && tip.left <= box.right + 2 && tip.top >= box.top - 2 && tip.top <= box.bottom + 2;
        });
      }, selector), `the pointer at ${selector}`);
      await point(selector);
      await waitStep(index + 1);
    }
    expect(await seen()).toEqual([1, 2, 3, 4, 5, 6]);
    // The story ends at the doors and not in the app: nobody would see that there are three of them.
    await until(() => page.run(() => {
      const pointers = [...document.querySelectorAll('.press-pointer.seen')];
      const button = document.querySelector('.scene-morning .button')!.getBoundingClientRect();
      const tip = pointers[0]?.getBoundingClientRect();
      return pointers.length === 1 && tip!.left >= button.left - 2 && tip!.left <= button.right + 2 && tip!.top >= button.top - 2 && tip!.top <= button.bottom + 2;
    }), 'the pointer at the way to the doors');
    expect(await bright(), 'one thing to press at the end').toEqual(['Now use it yourself']);
    await point('.scene-morning .button');
    await until(async () => { const { heading } = await doors(); return heading >= 12 && heading < 60 && !(await moving()); }, 'the three doors');
    await pause(MOVE + 700);
    expect(await page.run(() => location.pathname)).toBe('/index.html');
    // All three names and buttons are in the window, and nothing says that one of them is the one to press.
    expect(await bright()).toEqual(['Open the app', 'See the step', 'Open the page']);
    expect(await page.run(() => [...document.querySelectorAll('.door .name, .door .button')].filter((node) => { const { top, bottom } = node.getBoundingClientRect(); return top < 0 || bottom > innerHeight; }).length)).toBe(0);
    expect(await page.run(() => document.querySelectorAll('.press-pointer.seen').length)).toBe(0);
    await point('.door-team .button');
    await until(() => page.run(() => location.pathname === '/org.html' && document.readyState === 'complete').catch(() => false), 'the app');
    expect(page.errors).toEqual([]);
  });

  it('does not open a door with the second click of a double click', async () => {
    await open();
    await goTo(LAST);
    await settled();
    await point('.scene-morning .button', 2);
    await pause(MOVE + 300);
    expect(await page.run(() => location.pathname)).toBe('/index.html');
    expect((await doors()).heading).toBeLessThan(60);
  });

  it.each([[1536, 730], [390, 844]])('leads past the demo to the same three doors at %i × %i', async (width, height) => {
    for (const index of [0, 3]) {
      await open(width, height);
      await goTo(index);
      await settled();
      await point('#bar .button');
      await until(async () => { const { heading } = await doors(); return heading >= 12 && heading < 60 && !(await moving()); }, `the three doors from step ${index + 1}`);
      await pause(MOVE);
      expect(await bright()).toEqual(['Open the app', 'See the step', 'Open the page']);
      expect(await page.run(() => document.querySelectorAll('.press-pointer.seen').length)).toBe(0);
      // Back up is the end of the story, and not the step it was left at.
      await wheel([-120]);
      await settled();
      expect(await step()).toBe(LAST);
    }
  });

  it('goes straight to a step from its part of the line, without the steps between', async () => {
    await open();
    await watchSteps();
    for (const index of [4, 6, 1]) {
      await point(`.parts li:nth-child(${index + 1}) a`);
      await waitStep(index);
      expect(await page.run(() => [...document.querySelectorAll('.parts a')].findIndex((part) => part.getAttribute('aria-current') === 'step'))).toBe(index);
      await pause(500);
    }
    expect(await seen()).toEqual([4, 6, 1]);
  });

  it.each([[1360, 768], [1366, 650], [1440, 810], [1440, 900], [1536, 864], [1680, 1050], [1920, 940], [1920, 1080]])('keeps the pointer’s words off all other words at %i × %i', async (width, height) => {
    await open(width, height);
    const close: string[] = [];
    for (const [index, selector] of [...PRESS, '.scene-morning .button'].entries()) {
      await goTo(index);
      await until(() => page.run(() => document.querySelectorAll('.press-pointer.seen').length === 1 && !document.querySelector('.press-pointer.blinks')), `the pointer at rest at ${selector}`);
      close.push(...await page.run((target, scene) => {
        const drawn = (e: Element) => e.getClientRects().length > 0 && getComputedStyle(e).visibility === 'visible';
        const words = (from: Element | undefined) => {
          const boxes: DOMRect[] = [];
          const walk = document.createTreeWalker(from!, NodeFilter.SHOW_TEXT);
          while (walk.nextNode()) {
            if (!walk.currentNode.textContent!.trim() || !drawn(walk.currentNode.parentElement!)) continue;
            const range = document.createRange();
            range.selectNodeContents(walk.currentNode);
            boxes.push(...range.getClientRects());
          }
          return boxes;
        };
        const apart = (a: DOMRect, b: DOMRect) => Math.max(a.left - b.right, b.left - a.right, a.top - b.bottom, b.top - a.bottom);
        const [label, ring] = ['b', 'i'].map((part) => document.querySelector(`.press-pointer ${part}`)!.getBoundingClientRect());
        const on = document.querySelector('.scene.on')!;
        const button = [...document.querySelectorAll(target)].find(drawn)!;
        const note = [...document.querySelectorAll('.stage .note')].find(drawn);
        const near = (what: string, from: Element | undefined, of: DOMRect, least: number) => {
          const boxes = words(from);
          const gap = Math.min(...boxes.map((box) => apart(of, box)));
          return boxes.length && gap >= least ? [] : [`${scene}: ${Math.round(gap)} px to ${what}`];
        };
        return [
          ...near('the note', note, label!, 18), ...near('the heading', on.querySelector('h1, h2')!, label!, 18), ...near('the words to press', button, label!, 10),
          // The ring at the tip does not lie over the words of a button either.
          ...(button.matches('.go .button') ? near('its ring', button, ring!, 0) : []),
        ];
      }, selector, SCENES[index]!));
    }
    expect(close).toEqual([]);
  });

  it('points at the airplane itself, and near the middle of a button', async () => {
    await open(1536, 730);
    for (const [index, on] of [[0, '#phone .knob'], [1, '#phone .create'], [2, '.scene-code .button'], [3, '.scene-table button.approve'], [4, '.scene-refused .button'], [5, '#phone .knob'], [6, '.scene-morning .button']] as const) {
      await goTo(index);
      const at = await until(() => page.run((selector) => {
        if (document.querySelector('.press-pointer.blinks') || !document.querySelector('.press-pointer.seen')) return null;
        const [ring, box] = [document.querySelector('.press-pointer i')!.getBoundingClientRect(), document.querySelector(selector)!.getBoundingClientRect()];
        return { across: (ring.left + ring.width / 2 - box.left) / box.width, down: (ring.top + ring.height / 2 - box.top) / box.height };
      }, on), `the pointer at rest at ${on}`);
      expect(at.across, on).toBeGreaterThan(0.2);
      expect(at.across, on).toBeLessThan(0.9);
      expect(at.down, on).toBeGreaterThan(0.2);
      expect(at.down, on).toBeLessThan(0.75);
    }
  });

  it('has the switch on while the phone is offline and off again at both ends', async () => {
    await open();
    expect(await switches()).toEqual(['false', 'false']);
    for (const index of [1, 2, 3, 4, 5]) {
      await goTo(index);
      expect(await switches(), SCENES[index]).toEqual(['true', 'true']);
    }
    await goTo(LAST);
    expect(await switches()).toEqual(['false', 'false']);
    await goTo(0);
    expect(await switches()).toEqual(['false', 'false']);
    expect(await page.run(() => document.querySelector('.switch small')!.textContent)).toBe('Off');
    expect(await page.run(() => document.querySelector('.scene-table button')!.textContent)).toBe('Approve');
  });

  it('opens the page over the phone’s own screen, and goes back to that screen with the evening', async () => {
    await open();
    const screens = () => page.run(() => ['.home', '.home .switch', '.welcome', '.registration', '.account'].filter((name) => {
      const node = document.querySelector(`#phone ${name}`)!;
      const [box, glass] = [node.getBoundingClientRect(), document.querySelector('.scene-evening .glass')!.getBoundingClientRect()];
      return getComputedStyle(node).visibility === 'visible' && box.top < glass.bottom && box.bottom > glass.top;
    }));
    const bar = () => page.run(() => [...document.querySelectorAll<HTMLElement>('#phone .status')].filter((e) => getComputedStyle(e).visibility === 'visible').map((e) => e.innerText.trim()));
    expect([await screens(), await bar()]).toEqual([['.home', '.home .switch'], ['Online']]);
    await point('#phone .switch');
    await waitStep(1);
    await settled();
    expect([await screens(), await bar()]).toEqual([['.welcome'], ['No internet']]);
    await wheel([-120]);
    await waitStep(0);
    await settled();
    expect([await screens(), await bar()]).toEqual([['.home', '.home .switch'], ['Online']]);
    expect(await switches()).toEqual(['false', 'false']);
    // At the end the same switch brings the signal back.
    await goTo(5);
    expect([await screens(), await bar()]).toEqual([['.home', '.home .switch'], ['No internet']]);
    expect(await page.run(() => document.querySelector<HTMLElement>('#phone .switch')!.innerText.replace(/\s+/g, ' ').trim())).toMatch(/^Bring the signal back/);
    await goTo(LAST);
    expect([await screens(), await bar()]).toEqual([['.account'], ['Online']]);
  });

  it.each([[1536, 730], [1920, 960], [1366, 650], [1024, 768], [768, 1024], [390, 844], [360, 640], [320, 640]])('fits the screen into the phone at %i × %i, and everything on it into the screen', async (width, height) => {
    await open(width, height);
    const found: Record<string, unknown> = {};
    for (const index of [0, 1, 2, 5, 6]) {
      await goTo(index);
      await pause(500);
      const problems = await page.run(() => {
        type Box = { left: number; right: number; top: number; bottom: number };
        const box = (e: Element): Box => { const { left, right, top, bottom } = e.getBoundingClientRect(); return { left, right, top, bottom }; };
        const shown = (e: Element) => getComputedStyle(e).visibility === 'visible' && e.getClientRects().length > 0;
        const name = (e: Element) => `${String((e as HTMLElement).className) || e.tagName} ${e.textContent!.trim().slice(0, 24)}`;
        const [glass, photo, phone] = ['.glass', '.hand > img', '.phone'].map((part) => box(document.querySelector(`.scene-evening ${part}`)!)) as [Box, Box, Box];
        const problems: string[] = [];
        // The opening of the frame, measured on the photograph: 1048 pixels wide.
        const one = (photo.right - photo.left) / 1048;
        const opening = { left: photo.left + 440.5 * one, right: photo.left + 910 * one, top: photo.top + 25 * one };
        for (const [side, over] of [['left', opening.left - glass.left], ['right', glass.right - opening.right], ['top', opening.top - glass.top]] as const) {
          if (over < 0 || over > 4 * one + 0.5) problems.push(`the glass reaches ${over.toFixed(1)} px under the frame at its ${side}`);
        }
        const texts = (e: Element) => {
          const [range, walk, lines] = [document.createRange(), document.createTreeWalker(e, NodeFilter.SHOW_TEXT), [] as Box[]];
          while (walk.nextNode()) if (walk.currentNode.textContent!.trim()) {
            range.selectNodeContents(walk.currentNode);
            lines.push(...[...range.getClientRects()].filter((line) => line.width > 1));
          }
          return lines;
        };
        const parts = [...document.querySelectorAll('#phone .status, #phone .page-top, #phone .need, #phone .ready, #phone .create, #phone .try, #phone .home .switch, #phone .show-code, #phone .giant-code, #phone .qr, #phone h3, #phone .money, #phone .received')].filter(shown);
        const words = parts.map((e) => ({
          e,
          // A line is as high as it is drawn, not as the font would have it.
          lines: e.matches('.create, .switch, .qr') ? [box(e)] : texts(e).map((line) => ({ ...line, top: Math.max(line.top, box(e).top), bottom: Math.min(line.bottom, box(e).bottom) })),
        }));
        const inner = (phone.right - phone.left) * 0.045;
        for (const { e, lines } of words) for (const line of lines) {
          if (e.matches('.create, .qr')) continue;
          if (line.left < phone.left + inner || line.right > phone.right - inner) problems.push(`${name(e)} is at the edge: ${Math.round(line.left - phone.left)} and ${Math.round(phone.right - line.right)}`);
        }
        words.forEach(({ e, lines }, i) => words.slice(i + 1).forEach((other) => {
          for (const a of lines) for (const b of other.lines) {
            if (a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 5 && b.top < a.bottom - 5) problems.push(`${name(e)} meets ${name(other.e)}`);
          }
        }));
        // The words of a button stay in it.
        for (const button of parts.filter((e) => e.matches('.create, .switch'))) for (const line of texts(button)) {
          const around = box(button);
          if (line.left < around.left || line.right > around.right || line.top < around.top || line.bottom > around.bottom) problems.push(`the words of ${name(button)} leave it`);
        }
        // What is on the screen cannot lie over the frame.
        if (getComputedStyle(document.querySelector('.scene-evening .glass')!).zIndex !== '0') problems.push('the glass is no layer of its own');
        return [...new Set(problems)];
      });
      if (problems.length) found[SCENES[index]!] = problems;
    }
    expect(found).toEqual({});
  });

  it.each([[480, 560], [560, 700], [790, 1048], [820, 1048], [900, 1000], [960, 950], [1000, 1000], [1280, 1300], [1000, 850], [1200, 940]])('lets her arm end below the window, not in the valley, at %i × %i', async (width, height) => {
    await open(width, height);
    await until(live, 'the story');
    const below = () => page.run(() => [...document.querySelectorAll<HTMLElement>('.hand')]
      .filter((one) => one.getClientRects().length && getComputedStyle(one).visibility === 'visible')
      .map((one) => Math.round(one.getBoundingClientRect().bottom - (document.querySelector('.live') ? innerHeight : one.closest('.scene')!.getBoundingClientRect().bottom))));
    for (const at of [0, 1, 2, 5, 6]) {
      await goTo(at);
      const arms = await below();
      expect(arms.length, SCENES[at]).toBeGreaterThan(0);
      expect(Math.min(...arms), SCENES[at]).toBeGreaterThanOrEqual(0);
    }
    // The same with the scenes one below the other.
    await motion('reduce');
    await open(width, height);
    expect(await live()).toBe(false);
    const arms = await below();
    expect(arms.length).toBeGreaterThan(2);
    expect(Math.min(...arms)).toBeGreaterThanOrEqual(0);
  });

  it.each([[790, 1048], [820, 1048], [1000, 1200]])('keeps the heading of the doors out from under the bar at the very end of the page at %i × %i', async (width, height) => {
    await open(width, height);
    await until(live, 'the story');
    await goTo(LAST);
    await settled();
    await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'End', code: 'End', windowsVirtualKeyCode: 35 });
    await pause(1500);
    expect((await doors()).left).toBe(0);
    expect((await doors()).heading).toBeGreaterThanOrEqual(0);
    // Nothing of the story shows between the bar and the doors.
    expect(await page.run(() => document.querySelector('.use')!.getBoundingClientRect().top - document.querySelector('#bar')!.getBoundingClientRect().bottom)).toBeLessThanOrEqual(0);
  });

  it.each([[1536, 730], [1920, 960], [768, 1024], [390, 844], [360, 640], [320, 640]])('lays the photograph of the table from edge to edge at %i × %i', async (width, height) => {
    await open(width, height);
    await goTo(3);
    const { left, right, window } = await page.run(() => {
      const box = document.querySelector('.scene-table .far img')!.getBoundingClientRect();
      return { left: box.left, right: box.right, window: document.documentElement.clientWidth };
    });
    expect(left).toBeLessThanOrEqual(0);
    expect(right).toBeGreaterThanOrEqual(window);
  });

  it.each([[1536, 730], [390, 844], [360, 640], [320, 640]])('offers the way past the demo in sight at %i × %i, off the heading', async (width, height) => {
    await open(width, height);
    for (const index of [0, 1, 3]) {
      await goTo(index);
      const { link, small, title, bar } = await page.run(() => {
        const box = (e: Element | Range) => { const { left, right, top, bottom } = e.getBoundingClientRect(); return { left, right, top, bottom }; };
        const range = document.createRange();
        range.selectNodeContents(document.querySelector('.scene.on .title')!);
        const button = document.querySelector('#bar .button')!;
        return { link: box(button), small: box(button.querySelector('small')!), title: box(range), bar: box(document.querySelector('#bar')!) };
      });
      expect(small.bottom - small.top, SCENES[index]).toBeGreaterThan(8);
      expect(link.right).toBeLessThanOrEqual(width);
      expect(link.bottom).toBeLessThanOrEqual(bar.bottom);
      expect(link.bottom <= title.top || link.left >= title.right, `${SCENES[index]}: ${JSON.stringify({ link, title })}`).toBe(true);
    }
    await goTo(LAST);
    expect(await page.run(() => document.querySelector('#bar .button')!.getClientRects().length), 'nothing left to skip').toBe(0);
  });

  it('does not skip a scene on a double click or a held key', async () => {
    await open();
    for (const [index, selector] of PRESS.entries()) {
      await goTo(index);
      await settled();
      await point(selector, 2);
      await pause(1_500);
      expect(await step(), `two clicks on ${selector}`).toBe(index + 1);
    }
    await open();
    await page.run(() => document.querySelector<HTMLElement>('#phone .switch')!.focus({ preventScroll: true }));
    await page.holdEnter(30);
    await waitStep(1);
    await pause(600);
    expect(await step()).toBe(1);
  });

  it('can be walked with the keyboard alone, and says where it is', async () => {
    await open();
    await page.run(() => document.querySelector<HTMLElement>('#phone .switch')!.focus({ preventScroll: true }));
    const told: string[] = [];
    for (let index = 1; index <= LAST; index++) {
      await enter();
      await waitStep(index);
      told.push(await until(() => page.run((before) => { const now = document.querySelector('#news')!.textContent!; return now !== before && now; }, told.at(-1) ?? ''), 'the news'));
      expect(await page.run(ring), SCENES[index]).toMatchObject({ visible: true });
    }
    expect(told).toEqual([
      expect.stringMatching(/^no internet\. it still works$/i), expect.stringMatching(/7467$/), expect.stringMatching(/same four digits$/i),
      expect.stringMatching(/^today, a plain payment is refused$/i), expect.stringMatching(/^one farfield transaction paid$/i), expect.stringMatching(/the money is there$/i),
    ]);
    expect(await page.run(() => document.activeElement!.getAttribute('href'))).toBe('#use');
    await enter();
    await until(async () => (await doors()).heading < 60 && !(await moving()), 'the three doors');
    // From there the next key goes to the first door.
    await tab();
    expect(await page.run(() => document.activeElement!.classList.contains('door-team'))).toBe(true);
    expect((await doors()).heading).toBeLessThan(60);
  });

  it('can be skipped with the first key', async () => {
    await open();
    await page.run(() => { document.body.tabIndex = -1; document.body.focus(); document.body.removeAttribute('tabindex'); });
    await tab();
    expect(await page.run(() => document.activeElement!.textContent)).toBe('Skip the story');
    await enter();
    await until(() => page.run(() => Math.abs(document.querySelector('#use')!.getBoundingClientRect().top) < 80), 'the two doors');
  });

  it('hides the scenes that are not on from the keyboard and from screen readers', async () => {
    await open();
    for (const index of SCENES.keys()) {
      await goTo(index);
      const on = await page.run(() => [...document.querySelectorAll<HTMLElement>('.scene')].map((scene) => getComputedStyle(scene.querySelector('h1, h2')!).visibility === 'visible'));
      expect(on, SCENES[index]).toEqual(SCENES.map((_, at) => at === index));
      const pressable = await page.run(() => [...document.querySelectorAll<HTMLElement>('.stage a, .stage button')].filter((e) => !e.closest('.parts') && e.getClientRects().length && getComputedStyle(e).visibility === 'visible' && getComputedStyle(e).pointerEvents !== 'none').length);
      expect(pressable, SCENES[index]).toBeLessThanOrEqual(3);
    }
  });

  it('opens at the scene its address names, and finds what has moved to the details page', async () => {
    const to = async (hash: string, path: string) => {
      await resize(1440, 900);
      await page.goto('about:blank');
      await page.send('Page.navigate', { url: `${origin}/index.html${hash}` });
      await until(() => page.run((wanted) => document.readyState === 'complete' && location.pathname === wanted, path).catch(() => false), hash);
    };
    for (const [hash, index] of [['#table', 3], ['#ledger-moment', 4], ['#morning', 6]] as const) {
      await to(hash, '/index.html');
      await waitStep(index);
    }
    for (const hash of ['#try', '#ledger', '#programmes', '#account', '#wallets']) {
      await to(hash, '/details.html');
      await until(() => page.run((id) => { const box = document.querySelector(id)!.getBoundingClientRect(); return box.height > 0 && box.top > -20 && box.top < innerHeight / 2; }, hash), `${hash} in view`);
    }
    expect(await page.run(() => document.querySelector<HTMLDetailsElement>('#wallets')!.open)).toBe(true);
  });

  it('is where it was after the back button', async () => {
    await open();
    await goTo(3);
    await settled();
    await page.run(() => document.querySelector<HTMLElement>('.how')!.click());
    await until(() => page.run(() => location.pathname === '/details.html' && document.readyState === 'complete').catch(() => false), 'the details page');
    await page.run(() => history.back());
    await until(() => page.run(() => location.pathname === '/index.html' && document.readyState === 'complete').catch(() => false), 'the story again');
    await waitStep(3);
    await pause(500);
    expect(await step()).toBe(3);
    // The same for whoever looked into the app from the two doors.
    await goTo(LAST);
    await settled();
    await wheel([120]);
    await settled();
    const { top } = await doors();
    await page.run(() => document.querySelector<HTMLElement>('.door-team')!.click());
    await until(() => page.run(() => location.pathname === '/org.html' && document.readyState === 'complete').catch(() => false), 'the app');
    await page.run(() => history.back());
    await until(() => page.run(() => location.pathname === '/index.html' && document.readyState === 'complete').catch(() => false), 'the doors again');
    await until(async () => Math.abs((await doors()).top - top) <= 1 && !(await moving()), 'the same place');
    await wheel([-120]);
    await settled();
    expect(await step()).toBe(LAST);
    expect((await doors()).top).toBeLessThan(top - 500);
  });

  it('keeps its place when the phone is turned', async () => {
    await open(390, 844);
    await goTo(3);
    await resize(844, 390);
    await until(async () => !(await live()), 'the scenes one below the other');
    expect(await page.run(() => Math.abs(document.querySelector('#table')!.getBoundingClientRect().top))).toBeLessThan(3);
    await resize(390, 844);
    await until(live, 'the scenes in one place');
    await waitStep(3);
  });

  it.each([
    ['a tablet is turned', [768, 1024], [1024, 768]], ['a tablet is turned back', [1024, 768], [768, 1024]],
    ['a window gets lower', [1440, 900], [1440, 640]], ['a window gets higher', [1280, 620], [1280, 1000]],
  ] as const)('keeps its place when %s', async (_what, before, after) => {
    const turn = async ([width, height]: readonly [number, number]) => {
      await resize(width, height);
      await until(() => page.run((w, h) => innerWidth === w && innerHeight === h, width, height), 'the other window');
      await pause(300);
    };
    await open(before[0], before[1]);
    for (const index of SCENES.keys()) {
      await turn(before);
      await goTo(index);
      await watchSteps();
      await turn(after);
      expect(await live()).toBe(true);
      expect(await seen(), SCENES[index]).toEqual([]);
      await waitStep(index);
    }
  });

  it('stays at the doors when the window gets another height', async () => {
    await open(1440, 900);
    await page.run(() => document.querySelector('#use')!.scrollIntoView({ behavior: 'instant' }));
    await until(async () => !(await moving()), 'the page to rest');
    const { heading } = await doors();
    for (const height of [1000, 640, 810]) {
      await resize(1440, height);
      await pause(400);
      const now = await doors();
      expect(Math.abs(now.heading - heading), `${height} high`).toBeLessThanOrEqual(1);
      expect(await step()).toBe(LAST);
    }
  });
});

describe('without motion or without room', () => {
  it.each<[string, number, number, 'reduce' | 'no-preference']>([
    ['reduced motion on a laptop', 1440, 900, 'reduce'], ['reduced motion on a phone', 390, 844, 'reduce'],
    ['a short phone', 320, 568, 'no-preference'], ['a phone on its side', 844, 390, 'no-preference'],
  ])('%s puts the scenes one below the other, and pressing goes to the next', async (_what, width, height, value) => {
    await motion(value);
    await open(width, height);
    expect(await live()).toBe(false);
    const tops = await page.run(() => [...document.querySelectorAll<HTMLElement>('.scene')].map((scene) => scene.offsetTop));
    expect(tops).toEqual([...tops].sort((a, b) => a - b));
    expect(new Set(tops).size).toBe(SCENES.length);
    const at = () => page.run((ids) => ids.find((id) => Math.abs(document.getElementById(id)!.getBoundingClientRect().top) < 3), SCENES);
    const steps = [
      ['#evening .switch', 'night'], ['#night .create', 'code'], ['#code .button', 'table'], ['#table [data-to]', 'refused'], ['#refused .button', 'paid'], ['#paid .switch', 'morning'],
    ] as const;
    for (const [selector, next] of steps) {
      await page.click({ selector });
      await until(async () => (await at()) === next, `${next} after ${selector}`);
      await pause(450);
    }
    await page.click({ selector: '#morning .button' });
    await until(() => page.run(() => { const { top } = document.querySelector('#use-title')!.getBoundingClientRect(); return top > 0 && top < innerHeight / 2; }), 'the doors after the last scene');
    expect(await page.run(() => location.pathname)).toBe('/index.html');
    await page.run(() => scrollTo({ top: 0, behavior: 'instant' }));
    await until(async () => (await switches())[0] === 'false', 'the switch to be off again');
    expect(page.errors).toEqual([]);
  });

  it.each([[1440, 900], [390, 844]])('reads as a page without its script at %i × %i', async (width, height) => {
    await page.send('Emulation.setScriptExecutionDisabled', { value: true });
    await resize(width, height);
    await page.goto('about:blank');
    await page.goto(`${origin}/index.html`);
    const found = await page.run(() => {
      const drawn = (e: Element) => { const box = e.getBoundingClientRect(); return box.width > 0 && box.height > 0 && getComputedStyle(e).visibility === 'visible'; };
      const heads = [...document.querySelectorAll('.scene h1, .scene h2')].filter(drawn);
      return {
        scenes: heads.length, wide: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        presses: [...document.querySelectorAll('.stage button, .press-pointer')].filter(drawn).length,
        notes: [...document.querySelectorAll('.scene > .note')].filter(drawn).length,
        doors: [...document.querySelectorAll('.door')].filter(drawn).length,
      };
    });
    expect(found).toEqual({ scenes: 7, wide: 0, presses: 0, notes: 7, doors: 3 });
    expect(await page.run(audit, 44, PICTURES, TEXT)).toEqual([]);
    await page.goto(`${origin}/details.html`);
    expect(await page.run(() => [...document.querySelectorAll('.needs li, details > summary')].filter((e) => e.getClientRects().length > 0).length)).toBeGreaterThan(18);
    expect(await page.run(audit, 44, PICTURES, TEXT)).toEqual([]);
  });
});

/**
 * Pieces of text that are hard to read where they are drawn. Two pictures of the window, with the words and
 * without them, tell where letters really are and what is behind them: a photograph, a scrim or a colour.
 */
async function hardToRead(): Promise<string[]> {
  const picture = async () => (await page.screenshot()).toString('base64');
  const words = await page.run(() => {
    const found: { name: string; color: string; need: number; boxes: number[][] }[] = [];
    for (const e of document.querySelectorAll<HTMLElement>('body *')) {
      const style = getComputedStyle(e);
      if (e.closest('.visually-hidden, .phone, .panel, .press-pointer') || style.visibility !== 'visible' || +style.opacity === 0) continue;
      const boxes: number[][] = [];
      for (const node of e.childNodes) {
        if (node.nodeType !== Node.TEXT_NODE || !node.textContent!.trim()) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        for (const { left, top, right, bottom } of range.getClientRects()) {
          const box = [Math.max(0, left), Math.max(0, top), Math.min(innerWidth, right), Math.min(innerHeight, bottom)].map(Math.round);
          if (box[2]! - box[0]! > 2 && box[3]! - box[1]! > 2) boxes.push(box);
        }
      }
      const size = parseFloat(style.fontSize);
      if (boxes.length) found.push({ name: `${e.tagName.toLowerCase()} “${e.textContent!.trim().replace(/\s+/g, ' ').slice(0, 40)}”`, color: style.color, need: size >= 24 || (size >= 18.66 && +style.fontWeight >= 700) ? 3 : 4.5, boxes });
    }
    return found;
  });
  const drawn = await picture();
  await page.run(() => {
    const hide = document.createElement('style');
    hide.id = 'no-words';
    hide.textContent = '*, *::before, *::after { color: transparent !important; text-decoration-color: transparent !important; transition: none !important; }';
    document.head.append(hide);
  });
  const ground = await picture();
  await page.run(() => document.querySelector('#no-words')!.remove());
  return page.run(async (list, ...pictures) => {
    const [seen, behind] = await Promise.all(pictures.map(async (data) => {
      const image = new Image();
      image.src = `data:image/png;base64,${data}`;
      await image.decode();
      const canvas = new OffscreenCanvas(image.width, image.height).getContext('2d', { willReadFrequently: true })!;
      canvas.drawImage(image, 0, 0);
      return canvas;
    }));
    const line = (value: number) => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4);
    const light = (r: number, g: number, b: number) => 0.2126 * line(r) + 0.7152 * line(g) + 0.0722 * line(b);
    const hard: string[] = [];
    for (const { name, color, need, boxes } of list) {
      const [r = 0, g = 0, b = 0, alpha = 1] = color.match(/[\d.]+/g)!.map(Number);
      const all: number[] = [];
      let [pixels, lost] = [0, 0];
      for (const [left, top, right, bottom] of boxes) {
        const area = [left!, top!, right! - left!, bottom! - top!] as const;
        pixels += area[2] * area[3];
        const [a, z] = [seen!.getImageData(...area).data, behind!.getImageData(...area).data];
        for (let i = 0; i < a.length; i += 4) {
          const back = [z[i]!, z[i + 1]!, z[i + 2]!] as const;
          const own = [r, g, b].map((value, at) => value * alpha + back[at]! * (1 - alpha)) as [number, number, number];
          // Words in the colour of what is behind them leave no letters to find.
          if (Math.max(...own.map((value, at) => Math.abs(value - back[at]!))) < 24) lost += 1;
          // The middle of a stroke: the letter's own colour is there, and it was not there without the words.
          if (Math.max(...own.map((value, at) => Math.abs(value - a[i + at]!))) > 24) continue;
          if (Math.max(...back.map((value, at) => Math.abs(value - a[i + at]!))) < 12) continue;
          const [high, low] = [light(...own), light(...back)].sort((p, q) => q - p);
          all.push((high! + 0.05) / (low! + 0.05));
        }
      }
      // Fewer than this are not letters of this text: it is under something else, or nobody can see it.
      if (all.length < pixels * 0.03) {
        if (lost > pixels / 2) hard.push(`not to be seen: ${name}`);
        continue;
      }
      // One bright leaf behind a letter does not make a word hard to read.
      const worst = all.sort((p, q) => p - q)[Math.floor(all.length * 0.03)];
      if (worst !== undefined && worst < need) hard.push(`${worst.toFixed(2)} of ${need}: ${name}`);
    }
    return hard;
  }, words, drawn, ground);
}

describe('every window', () => {
  it.each([[320, 640], [360, 740], [390, 844], [768, 1024], [1024, 768], [1440, 900], [1920, 1080]])('%i × %i holds the whole page', async (width, height) => {
    for (const value of ['no-preference', 'reduce'] as const) {
      await motion(value);
      await open(width, height);
      const found: Record<string, string[]> = {};
      if (await live()) {
        for (const index of SCENES.keys()) {
          await goTo(index);
          const problems = await page.run(audit, 44, PICTURES, TEXT);
          if (problems.length) found[`${value} at ${SCENES[index]}`] = problems;
        }
      }
      const below = await page.run(audit, 44, PICTURES, TEXT);
      if (below.length) found[value] = below;
      await page.goto(`${origin}/details.html`);
      const closed = await page.run(audit, 44, PICTURES, TEXT);
      if (closed.length) found[`${value}, details`] = closed;
      await page.run(() => { for (const details of document.querySelectorAll('details')) details.open = true; });
      const problems = await page.run(audit, 44, PICTURES, TEXT);
      if (problems.length) found[`${value}, details open`] = problems;
      await page.goto(`${origin}/report.html`);
      const report = await page.run(audit, 44, PICTURES, TEXT);
      if (report.length) found[`${value}, report`] = report;
      expect(found).toEqual({});
    }
    expect(await page.run(() => window.blocked)).toEqual([]);
    expect(page.errors).toEqual([]);
  });

  it.each([
    [320, 568], [320, 640], [344, 720], [360, 740], [375, 667], [390, 844], [430, 932], [600, 960], [844, 390], [667, 375], [568, 320], [1024, 768], [1440, 900],
  ])('%i × %i keeps the words of a scene in one place, whole and apart', async (width, height) => {
    await open(width, height);
    const found: Record<string, string[]> = {};
    const places = new Set<string>();
    const inOnePlace = await live();
    for (const [index, id] of SCENES.entries()) {
      if (inOnePlace) await goTo(index);
      else await page.run((at) => document.getElementById(at)!.scrollIntoView({ behavior: 'instant', block: 'end' }), id);
      const { problems, place } = await page.run((scene) => {
        const seen = (e: Element) => getComputedStyle(e).visibility === 'visible' && e.getClientRects().length > 0;
        const lines = (selector: string) => [...document.querySelectorAll(selector)].filter(seen).flatMap((e) => {
          const range = document.createRange();
          range.selectNodeContents(e);
          return [...range.getClientRects()].filter((box) => box.width > 2 && box.bottom > 0 && box.top < innerHeight);
        });
        const [note, line] = [lines('.stage .note'), lines(`#${scene} .line`)];
        const controls = [...document.querySelectorAll('.stage .button, .stage .switch, .stage .create, .stage .ticket')].filter(seen).map((e) => e.getBoundingClientRect());
        // Boxes of lines that follow each other overlap by a pixel or two; their letters do not.
        const meet = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom - 3 && b.top < a.bottom - 3;
        return {
          problems: [
            ...(note.length ? [] : ['the line about the run is missing']),
            ...(line.length ? [] : ['the sentence is missing']),
            ...(note.some((a) => controls.some((b) => meet(a, b))) ? ['the line about the run is under a control'] : []),
            ...(line.some((a) => controls.some((b) => meet(a, b))) ? ['the sentence is under a control'] : []),
            ...([...note, ...line].some((a) => a.left < 0 || a.right > innerWidth) ? ['a line leaves the window'] : []),
          ],
          place: line[0] && `${Math.round(line[0].left)}, ${Math.round(line[0].top)}`,
        };
      }, id);
      if (problems.length) found[id] = problems;
      if (inOnePlace) places.add(place!);
    }
    expect(found).toEqual({});
    // The eye finds the sentence where the last one was. At the table a middle-sized window has it lower.
    if (inOnePlace) expect(places.size).toBe(width / height >= 0.7525 && width / height <= 1.5 ? 2 : 1);
  });

  // Half the screen of a laptop, and less.
  it.each([
    [480, 560], [512, 580], [560, 700], [600, 640], [640, 540], [640, 620], [683, 650], [720, 789], [760, 620], [820, 640], [900, 560], [960, 700], [1010, 700],
  ])('%i × %i, a window beside another one, shows every step whole', async (width, height) => {
    for (const value of ['no-preference', 'reduce'] as const) {
      await motion(value);
      await open(width, height);
      expect(await live()).toBe(value !== 'reduce');
      // On the photograph of the table her phone is partly outside a narrow window; the laptop shows the code whole.
      await page.run(() => { document.head.appendChild(document.createElement('style')).textContent = '.on-phone { visibility: hidden; }'; });
      const found: Record<string, string[]> = {};
      for (const [index, id] of SCENES.entries()) {
        if (value !== 'reduce') {
          await goTo(index);
          await until(() => page.run(() => document.querySelector('.press-pointer.seen')), 'the pointer');
        } else await page.run((at) => document.getElementById(at)!.scrollIntoView({ behavior: 'instant', block: 'end' }), id);
        const drawn = await page.run((scene) => {
          type Box = { left: number; right: number; top: number; bottom: number };
          const problems: string[] = [];
          const seen = (e: Element) => getComputedStyle(e).visibility === 'visible' && e.getClientRects().length > 0;
          const near = (selector: string) => [...document.querySelectorAll(selector)].filter(seen).filter((e) => {
            const box = e.getBoundingClientRect();
            return box.bottom > 0 && box.top < innerHeight;
          });
          const lines = (e: Node): Box[] => {
            const [range, texts, found] = [document.createRange(), document.createTreeWalker(e, NodeFilter.SHOW_TEXT), [] as Box[]];
            while (texts.nextNode()) {
              range.selectNodeContents(texts.currentNode);
              found.push(...[...range.getClientRects()].filter((box) => box.width > 2));
            }
            return found;
          };
          const meet = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom - 3 && b.top < a.bottom - 3;
          // While the payment is shown, the morning ends at the seam and the night begins there.
          const open = /inset\(\S+ ([\d.]+)%/.exec(getComputedStyle(document.querySelector('.after')!).clipPath);
          const width = document.documentElement.clientWidth;
          const seam = width * (1 - Number(open?.[1] ?? 0) / 100);
          const inside = (e: Element) => (e.closest('.before') ? [seam, width] : e.closest('.after') ? [0, seam] : [0, width]) as [number, number];

          const tickets = near('.ticket');
          for (const ticket of tickets) {
            const [box, [left, right]] = [ticket.getBoundingClientRect(), inside(ticket)];
            const name = ticket.querySelector('b')!.textContent!;
            if (box.left < left + 8 || box.right > right - 8) problems.push(`“${name}” leaves its place: ${Math.round(box.left)} to ${Math.round(box.right)} of ${Math.round(left)} to ${Math.round(right)}`);
            if (lines(ticket).some((line) => line.left < box.left + 6 || line.right > box.right - 6 || line.top < box.top || line.bottom > box.bottom)) problems.push(`the words of “${name}” leave it`);
            const around = [...near('.line').flatMap(lines), ...near('.words .button, .switch, .phone').map((e) => e.getBoundingClientRect()), ...tickets.filter((e) => e !== ticket).map((e) => e.getBoundingClientRect())];
            if (around.some((other) => meet(box, other))) problems.push(`“${name}” is over something else`);
          }
          for (const title of near(`#${scene} .title`)) {
            const [left, right] = inside(title);
            if (lines(title).some((line) => line.left < left || line.right > right)) problems.push('the heading is cut');
            // The phone may stand before the foot of the heading, not before its middle.
            const [foot, letters] = [title.getBoundingClientRect().bottom, parseFloat(getComputedStyle(title).fontSize) * 0.7];
            for (const glass of near('.glass')) {
              const covered = foot - glass.getBoundingClientRect().top;
              if (covered > letters * 0.2) problems.push(`the phone covers ${Math.round(covered)} of ${Math.round(letters)} of the heading`);
            }
          }
          if (near('#bar a').flatMap(lines).some((line) => line.left < seam && line.right > seam)) problems.push('a link of the bar is half in the morning and half in the night');
          const label = near('.press-pointer.seen b').map((e) => e.getBoundingClientRect())[0];
          if (label && near('.stage .note').flatMap(lines).some((line) => meet(label, line))) problems.push('the pointer’s words are over the line about the run');
          return problems;
        }, id);
        const problems = [...drawn, ...(await page.run(audit, 44, PICTURES, TEXT))];
        if (problems.length) found[id] = problems;
      }
      expect(found, value).toEqual({});
    }
  });

  /** Go through the whole page, and through every stop of the visit, and note what is hard to read. */
  async function readAll(height: number, name: string): Promise<Record<string, string[]>> {
    // Pictures are taken at once, so nothing may be on its way from one colour to another.
    await page.run(() => {
      const still = document.createElement('style');
      still.textContent = '*, *::before, *::after { transition: none !important; } .press-pointer { display: none; }';
      document.head.append(still);
      for (const details of document.querySelectorAll('details')) details.open = true;
    });
    const found: Record<string, string[]> = {};
    const note = async (label: string) => {
      const problems = await hardToRead();
      if (problems.length) found[label] = problems;
    };
    const inOnePlace = name === 'index.html' && await live();
    if (inOnePlace) {
      for (const index of SCENES.keys()) {
        await goTo(index);
        await note(`the story at ${SCENES[index]}`);
      }
    }
    const [from, to] = await page.run((first) => [document.querySelector<HTMLElement>(first)!.offsetTop, document.documentElement.scrollHeight - innerHeight], inOnePlace ? '#use' : 'main');
    for (let top = from!; ; top += height * 0.6) {
      await page.run((y) => scrollTo({ top: y, behavior: 'instant' }), Math.min(top, to!));
      await until(() => page.run(() => [...document.images].every((image) => {
        const box = image.getBoundingClientRect();
        return image.complete || !box.width || box.top > innerHeight || box.bottom < 0;
      })), 'the photographs in view');
      await until(async () => !(await moving()), 'the page to rest');
      await note(`${Math.round(Math.min(top, to!))} px down`);
      if (top >= to!) break;
    }
    return found;
  }

  const READ_AT = [[320, 640], [390, 844], [768, 1024], [844, 390], [1440, 900], [1920, 1080]] as const;
  const BOTH = ['index.html', 'details.html'] as const;
  it.each(READ_AT.flatMap(([width, height]) => BOTH.map((name) => [width, height, name] as const)))('%i × %i keeps the words of %s readable on the photographs', async (width, height, name) => {
    await open(width, height, name);
    expect(await readAll(height, name)).toEqual({});
  });

  // A laptop or a phone on its side has no photograph while it is offline: only the small ones are kept.
  it.each([[390, 844], [768, 1024], [844, 390], [1024, 768], [1440, 900]].flatMap(([width, height]) => BOTH.map((name) => [width!, height!, name] as const)))('%i × %i keeps the words of %s readable when no photograph comes', async (width, height, name) => {
    missing = /^img\//;
    await page.send('Network.setBypassServiceWorker', { bypass: true });
    await open(width, height, name);
    expect(await page.run(() => [...document.images].filter((image) => image.naturalWidth > 0).length)).toBe(0);
    expect(await readAll(height, name)).toEqual({});
    // No sign of a broken picture and no description lies over the heading; a screen reader still has the description.
    expect(await page.run(() => [...document.images].filter((image) => image.complete && getComputedStyle(image).opacity !== '0').map((image) => image.currentSrc))).toEqual([]);
  });

  it.each([[1440, 900], [390, 844]].flatMap(([width, height]) => BOTH.map((name) => [width!, height!, name] as const)))('reaches every control with the keyboard at %i × %i on %s and shows where it is', async (width, height, name) => {
    await motion('reduce');
    await open(width, height, name);
    const controls = await page.run(() => [...document.querySelectorAll<HTMLElement>('a[href], button:enabled, summary')]
      .filter((e) => e.getClientRects().length > 0 && getComputedStyle(e).visibility === 'visible' && (e.tagName === 'SUMMARY' || !e.closest('details:not([open])'))).length);
    await page.run(() => { document.body.tabIndex = -1; document.body.focus(); document.body.removeAttribute('tabindex'); });
    const reached = new Map<string, boolean>();
    const covered: string[] = [];
    for (let i = 0; i <= controls; i++) {
      await tab();
      const at = await page.run(ring);
      if (!at || reached.has(at.control)) break;
      reached.set(at.control, at.visible);
      // The bar at the top stays in place; the focus must not end up under it.
      if (await page.run(() => {
        const e = document.activeElement!;
        const box = e.getBoundingClientRect();
        return !e.closest('#bar') && !!document.elementFromPoint(box.left + box.width / 2, box.top + 2)?.closest('#bar');
      })) covered.push(at.control);
    }
    expect([...reached].filter(([, visible]) => !visible).map(([control]) => control)).toEqual([]);
    expect(covered).toEqual([]);
    expect(reached.size).toBe(controls);
  });

  it.each([[320, 640], [390, 844], [768, 1024], [1440, 900]])('%i × %i holds every step of the recorded run', async (width, height) => {
    await open(width, height, 'recorded.html');
    const found: Record<string, string[]> = {};
    for (;;) {
      const [count, last] = await page.run(() => [document.querySelector('.recorded-count')!.textContent!, document.querySelector<HTMLButtonElement>('#next')!.disabled] as const);
      const problems = await page.run(audit, 44);
      if (problems.length) found[count] = problems;
      if (last) break;
      await page.run(() => document.querySelector<HTMLElement>('#next')!.click());
    }
    expect(found).toEqual({});
    expect(await page.run(() => window.blocked)).toEqual([]);
  });

  it.each([[390, 844], [1440, 900]])('%i × %i keeps its place while the recorded screens change', async (width, height) => {
    await open(width, height, 'recorded.html');
    const steps = await page.run(async () => {
      const frame = document.querySelector<HTMLIFrameElement>('#screen')!;
      const next = document.querySelector<HTMLButtonElement>('#next')!;
      const seen: { page: number; screen: number }[] = [];
      await window.shown();
      while (!next.disabled) {
        next.click();
        await window.shown();
        seen.push({ page: Math.round(scrollY), screen: Math.round(frame.contentWindow!.scrollY) });
      }
      return seen;
    });
    expect(steps.map((step) => step.page)).toEqual(steps.map(() => 0));
    // Where a screen does not fit, it opens at the part the step is about.
    if (width < 600) expect(steps.some((step) => step.screen > 0)).toBe(true);
  });
});

describe('the example report', () => {
  it('gives the very file the build made with the app’s export, one press from the page', async () => {
    const downloads = await mkdtemp(join(tmpdir(), 'farfield-downloads-'));
    try {
      await open(1536, 730, 'report.html');
      await page.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
      await page.click({ text: 'Download the CSV' });
      const name = await until(async () => (await readdir(downloads)).find((file) => file.endsWith('.csv')), 'the file');
      const got = await readFile(join(downloads, name), 'utf8');
      expect(got).toBe(await readFile(join(folder, name), 'utf8'));
      expect(got.trim().split('\r\n')).toHaveLength(1 + await page.run(() => document.querySelectorAll('tbody tr').length));
    } finally {
      await rm(downloads, { recursive: true, force: true });
    }
  });

  it.each([[360, 640], [390, 844], [820, 1180], [1024, 768], [1536, 730]])('at %i × %i shows the label, the figures and every row inside the window', async (width, height) => {
    await open(width, height, 'report.html');
    const found = await page.run(() => {
      const wide = document.documentElement.clientWidth;
      const boxes = [...document.querySelectorAll('.totals strong, .rows th, .rows td, .report-label')].map((e) => {
        const range = document.createRange();
        range.selectNodeContents(e);
        return { name: e.textContent!.slice(0, 30), box: range.getBoundingClientRect() };
      }).filter(({ box }) => box.width > 2);
      const outside = boxes.filter(({ box }) => box.left < 8 || box.right > wide - 8).map(({ name }) => name);
      const over = [...document.querySelectorAll('tbody tr')].flatMap((row) => {
        const cells = [...row.children].map((cell) => { const range = document.createRange(); range.selectNodeContents(cell); return range.getBoundingClientRect(); });
        return cells.some((a, i) => cells.some((b, j) => i < j && a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 3 && b.top < a.bottom - 3)) ? [row.textContent!.slice(0, 20)] : [];
      });
      return { outside, over, button: document.querySelector('.button')!.getBoundingClientRect().bottom <= innerHeight };
    });
    expect(found).toEqual({ outside: [], over: [], button: true });
  });
});

describe('the recorded screens', () => {
  it('open at the officer’s step from the door of the officer, and at the first one otherwise', async () => {
    await open(1536, 730);
    await page.run(() => document.querySelector('#use')!.scrollIntoView({ behavior: 'instant' }));
    await page.click({ selector: '.door-officer' });
    await until(() => page.run(() => document.querySelector('#step-title')?.textContent), 'the recorded run');
    expect(await page.run(() => [location.pathname + location.hash, document.querySelector('#step-count')!.textContent, document.querySelector('#step-title')!.textContent]))
      .toEqual(['/recorded.html#approve', 'Step 4 of 8', 'The field officer checks the person']);
    await open(1536, 730, 'recorded.html');
    expect(await page.run(() => document.querySelector('#step-count')!.textContent)).toBe('Step 1 of 8');
  });

  it.each([[390, 844], [1024, 768], [1536, 730]])('at %i × %i go on when somebody presses the yellow button on them, by hand', async (width, height) => {
    await open(width, height, 'recorded.html');
    const count = () => page.run(() => document.querySelector('#step-count')!.textContent!);
    /** The middle of the part of the yellow button that shows, in the middle of the window. */
    const button = () => page.run(() => {
      const frame = document.querySelector<HTMLIFrameElement>('#screen')!;
      const box = frame.contentDocument!.querySelector('.primary')?.getBoundingClientRect();
      if (!box) return undefined;
      const [top, bottom] = [Math.max(0, box.top), Math.min(frame.clientHeight, box.bottom)];
      if (bottom - top < 30) return undefined;
      const place = () => frame.getBoundingClientRect().top + frame.clientTop + (top + bottom) / 2;
      scrollBy(0, place() - innerHeight / 2);
      return { x: frame.getBoundingClientRect().left + frame.clientLeft + box.left + box.width / 2, y: place() };
    });
    const press = async (x: number, y: number) => {
      for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    };
    const pressed: number[] = [];
    for (let step = 1; step < 8; step++) {
      expect(await count()).toBe(`Step ${step} of 8`);
      // The screen is loaded and has moved to what the step is about.
      await page.run(() => window.shown());
      const at = await button();
      if (at) {
        await press(at.x, at.y);
        pressed.push(step);
      } else await page.run(() => document.querySelector<HTMLElement>('#next')!.click());
    }
    expect(pressed).toEqual(expect.arrayContaining([2, 4]));
    // The last one has nowhere to go.
    await page.run(() => window.shown());
    const last = await button();
    if (last) await press(last.x, last.y);
    await pause(300);
    expect(await count()).toBe('Step 8 of 8');
  });

  it.each([[390, 844], [768, 1024], [1440, 900], [1536, 730]])('at %i × %i open at what the step is about, cut no line and leave the buttons in view', async (width, height) => {
    await open(width, height, 'recorded.html');
    const found = await page.run(async () => {
      const problems: string[] = [];
      const { steps } = JSON.parse(document.querySelector('#run')!.textContent!) as { steps: { focus?: string[] }[] };
      const frame = document.querySelector<HTMLIFrameElement>('#screen')!;
      const [previous, next] = ['#previous', '#next'].map((id) => document.querySelector<HTMLButtonElement>(id)!);
      for (const [index, step] of steps.entries()) {
        await window.shown();
        const [view, inside] = [frame.contentWindow!, frame.contentDocument!];
        const name = `step ${index + 1}`;
        for (const button of [previous!, next!]) if (button.getBoundingClientRect().bottom > innerHeight) problems.push(`${name}: ${button.textContent} is below the window`);
        const texts = inside.createTreeWalker(inside.body, NodeFilter.SHOW_TEXT);
        for (let node = texts.nextNode(); node; node = texts.nextNode()) {
          if (!node.textContent!.trim() || !node.parentElement!.checkVisibility() || node.parentElement!.closest('.visually-hidden, select')) continue;
          const range = inside.createRange();
          range.selectNodeContents(node);
          for (const line of range.getClientRects()) if (line.width > 1 && line.top < -2 && line.bottom > 2) problems.push(`${name}: the top edge cuts “${node.textContent!.trim().slice(0, 30)}”`);
        }
        const last = step.focus?.length ? inside.querySelector(step.focus.at(-1)!) : undefined;
        if (last === null) problems.push(`${name}: ${step.focus!.at(-1)} is not on the screen`);
        const box = last?.getBoundingClientRect();
        if (box && (box.top < 0 || box.top > view.innerHeight / 2 && box.bottom > view.innerHeight)) problems.push(`${name}: what it is about is out of view`);
        const digits = inside.querySelector('.address-code strong');
        if (digits) {
          const range = inside.createRange();
          range.selectNodeContents(digits);
          if (range.getClientRects().length !== 1) problems.push(`${name}: the four digits break over two lines`);
        }
        next!.click();
      }
      return problems;
    });
    expect(found).toEqual([]);
    // At the end there is nothing left to press for.
    const color = (id: string) => page.run((selector) => getComputedStyle(document.querySelector(selector)!).backgroundColor, id);
    const ended = await color('#next');
    await page.click({ selector: '#previous' });
    expect(await color('#next')).not.toBe(ended);
  });
});

describe('what is downloaded', () => {
  const images = () => [...new Set(served.filter((name) => name.startsWith('img/')).map((name) => name.slice(4)))].sort();
  const size = async (names: string[]) => (await Promise.all([...new Set(names)].map((name) => readFile(join(folder, name))))).reduce((sum, body) => sum + body.length, 0);
  const settle = async () => { for (let before = -1; before !== served.length;) { before = served.length; await pause(700); } };

  it('stays small on a phone: under 0.9 MB for the story, and no photograph for a large screen', async () => {
    served = [];
    await open(390, 844, 'index.html', 3);
    await settle();
    expect(images().filter((name) => (LARGE_IMAGES as readonly string[]).includes(name))).toEqual([]);
    expect(await size(served.filter((name) => name !== 'sw.js'))).toBeLessThan(900_000);
    // The photographs below the story wait until the page is scrolled to them.
    expect(images()).not.toContain('hold.webp');
    expect(images()).not.toContain('team-table.webp');
    await page.run(async () => {
      for (let top = 0; top < document.documentElement.scrollHeight; top += innerHeight / 2) {
        scrollTo({ top, behavior: 'instant' });
        for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
      }
    });
    await until(() => images().length >= PHONE_IMAGES.length, 'the photographs below the story').catch(() => undefined);
    await settle();
    expect(images()).toEqual([...PHONE_IMAGES].sort());
    served = [];
    await open(390, 844, 'details.html', 3);
    await settle();
    expect(images().filter((name) => (LARGE_IMAGES as readonly string[]).includes(name))).toEqual([]);
    for (const name of images()) expect([...PHONE_IMAGES, ...DETAILS_IMAGES]).toContain(name);
  });

  it('asks nothing of any other host', async () => {
    served = [];
    await open(1440, 900);
    await settle();
    expect(images().filter((name) => name.endsWith('-phone.webp'))).toEqual([]);
    expect(browser.refused).toEqual([]);
    expect(await page.run(() => window.blocked)).toEqual([]);
  });
});

it('opens the built files under the address of the site, its service worker included, as a recording needs', async () => {
  const asked: string[] = [];
  const own = await launch(() => undefined, {
    origin: 'https://www.farfield.cash',
    file: (name) => {
      asked.push(name);
      const path = join(folder, name);
      return existsSync(path) ? { type: TYPES[extname(name)] ?? 'application/octet-stream', body: readFileSync(path) } : undefined;
    },
  });
  try {
    const [tab] = own.pages;
    await tab!.goto('https://www.farfield.cash/recipient.html');
    // It is active only when it has kept every file of its list.
    await until(() => tab!.run(async () => (await navigator.serviceWorker.getRegistrations()).some(({ active }) => active)), 'the service worker of the files');
    expect(await tab!.run(() => [isSecureContext, location.host])).toEqual([true, 'www.farfield.cash']);
    expect(asked).toEqual(expect.arrayContaining(['recipient.html', 'sw.js']));
  } finally { await own.close(); }
});
