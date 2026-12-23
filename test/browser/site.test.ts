/**
 * The landing page and the recorded run, as `npm run build:site` writes them, in a real browser: the visit
 * by pressing and by scrolling, every window it has to fit, the keyboard, reduced motion, no script, and
 * what a phone downloads. The browser can reach nothing but this machine.
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildSite } from '../../scripts/build-site';
import { LARGE_IMAGES, PHONE_IMAGES } from '../../src/site/page';
import { audit, ring } from './audit';
import { launch, until, type Browser, type Page } from './chrome';

declare global { interface Window { blocked: string[]; parts: string[] } }

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.webp': 'image/webp', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };
/** What the visit shows, in order, and what is pressed to go on from each part. */
const PARTS = ['waiting', 'key', 'code', 'table', 'refused', 'signal', 'account'];
const PRESS: [part: string, selector: string, next: string][] = [
  ['waiting', '#phone .switch', 'key'], ['key', '#phone .create', 'code'], ['code', '.moment-code .button', 'table'],
  ['table', '.scene-table button', 'signal'], ['signal', '.switch', 'account'],
];
/** A place in each part, in screens. */
const STOPS = [0, 0.22, 0.45, 0.74, 0.92, 1.16, 1.55];
const SCENES = ['evening', 'night', 'table', 'ledger-moment', 'morning'];
/** Where words stand on a photograph. */
const PICTURES = '#bar, .visit, .account-section, .team, #try';
/** Running text with links in its sentences. */
const TEXT = '.route, .routes, .tech';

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
    addEventListener('securitypolicyviolation', (event) => window.blocked.push(event.violatedDirective + ' ' + event.blockedURI));` });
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

const live = () => page.run(() => document.querySelector('#visit')!.classList.contains('live'));
const part = () => page.run(() => document.querySelector<HTMLElement>('.stage')!.dataset.part);
const waitPart = (name: string) => until(async () => (await part()) === name && !(await moving()), `the part “${name}”`, 9_000);
/** Whether the page has moved within the last few frames. */
const moving = () => page.run(async () => {
  const before = scrollY;
  for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
  return scrollY !== before;
});
/** Go to a point of the visit, in screens, and wait until it is drawn. */
const scrollToPoint = async (place: number) => {
  await page.run((to) => scrollTo({ top: to * document.querySelector<HTMLElement>('.stage')!.offsetHeight, behavior: 'instant' }), place);
  await until(() => page.run(async (to) => {
    const line = () => document.querySelector<HTMLElement>('.stage')!.getAttribute('style');
    const before = line();
    for (let i = 0; i < 6; i++) await new Promise(requestAnimationFrame);
    return line() === before && Math.abs(scrollY / document.querySelector<HTMLElement>('.stage')!.offsetHeight - to) < 0.02;
  }, place), `the visit at ${place}`, 9_000);
};
/** Note every part the page shows from now on. */
const watchParts = () => page.run(() => {
  const stage = document.querySelector<HTMLElement>('.stage')!;
  window.parts = [stage.dataset.part!];
  new MutationObserver(() => { if (window.parts.at(-1) !== stage.dataset.part) window.parts.push(stage.dataset.part!); })
    .observe(stage, { attributes: true, attributeFilter: ['data-part'] });
});
/** Press the first match in view where it stands. `Page.click` would scroll it to the middle, and here scrolling is the story. */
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
  for (let clickCount = 1; clickCount <= times; clickCount++) {
    for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount });
  }
};
const switches = () => page.run(() => [...document.querySelectorAll('.switch')].map((e) => e.getAttribute('aria-checked')));
const press = async (key: string, code = key, windowsVirtualKeyCode = 13, text?: string) => {
  await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode, ...(text && { text }) });
  await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode });
};
const enter = () => press('Enter', 'Enter', 13, '\r');
const tab = () => press('Tab', 'Tab', 9);

describe('the visit', () => {
  it.each([[1440, 900], [390, 844]])('shows the same parts in the same order by pressing and by scrolling at %i × %i', async (width, height) => {
    await open(width, height);
    expect(await live()).toBe(true);
    await watchParts();
    for (const [from, selector, next] of PRESS) {
      await waitPart(from);
      await point(selector);
      await waitPart(next);
    }
    expect(await page.run(() => window.parts)).toEqual(PARTS);

    await open(width, height);
    await watchParts();
    for (const place of STOPS) await scrollToPoint(place);
    expect(await page.run(() => window.parts)).toEqual(PARTS);
    await watchParts();
    for (const place of [...STOPS].reverse()) await scrollToPoint(place);
    expect(await page.run(() => window.parts)).toEqual([...PARTS].reverse());
    expect(page.errors).toEqual([]);
  });

  it('plays every part when the page is thrown to its end', async () => {
    await open();
    await watchParts();
    await scrollToPoint(1.6);
    expect(await page.run(() => window.parts)).toEqual(PARTS);
  });

  it('has the switch on while the phone is offline and off again at both ends', async () => {
    await open();
    expect(await switches()).toEqual(['false', 'false']);
    for (const point of [0.22, 0.45, 0.74, 1.16]) {
      await scrollToPoint(point);
      expect(await switches(), String(point)).toEqual(['true', 'true']);
    }
    await scrollToPoint(1.55);
    expect(await switches()).toEqual(['false', 'false']);
    await scrollToPoint(0.22);
    await scrollToPoint(0);
    expect(await switches()).toEqual(['false', 'false']);
    expect(await page.run(() => document.querySelector('.switch small')!.textContent)).toBe('Off');
    expect(await page.run(() => document.querySelector('.scene-table button')!.textContent)).toBe('Approve');
  });

  it('goes back to the evening when the switch is turned off at night', async () => {
    await open();
    await point('#phone .switch');
    await waitPart('key');
    await point('#phone .switch');
    await waitPart('waiting');
    expect(await switches()).toEqual(['false', 'false']);
  });

  it('does not skip a scene on a double click or a held key', async () => {
    for (const [from, selector, next] of PRESS) {
      await open();
      await scrollToPoint({ waiting: 0, key: 0.22, code: 0.45, table: 0.74, signal: 1.16 }[from]!);
      await point(selector, 2);
      await waitPart(next);
      await new Promise((resolve) => setTimeout(resolve, 600));
      expect(await part(), `two clicks on ${selector}`).toBe(next);
    }
    await open();
    await page.run(() => document.querySelector<HTMLElement>('#phone .switch')!.focus({ preventScroll: true }));
    await page.holdEnter(30);
    await waitPart('key');
    await new Promise((resolve) => setTimeout(resolve, 600));
    expect(await part()).toBe('key');
  });

  it('can be walked with the keyboard alone, and says where it is', async () => {
    await open();
    await page.run(() => document.querySelector<HTMLElement>('#phone .switch')!.focus({ preventScroll: true }));
    const told: string[] = [];
    for (const [, , next] of PRESS) {
      await enter();
      await waitPart(next);
      told.push(await page.run(() => document.querySelector('#news')!.textContent!));
      expect(await page.run(ring), next).toMatchObject({ visible: true });
    }
    expect(told).toEqual([
      expect.stringMatching(/^her phone has no signal$/i), expect.stringMatching(/1755$/), expect.stringMatching(/same four digits$/i),
      expect.stringMatching(/refused\. .*paid$/i), expect.stringMatching(/the money is there$/i),
    ]);
    expect(await page.run(() => document.activeElement!.getAttribute('href'))).toBe('#try');
  });

  it('hides the scenes that are not on from the keyboard and from screen readers, from the first moment', async () => {
    await open();
    for (const [index, point] of [0, 0.22, 0.74, 1.16, 1.55].entries()) {
      await scrollToPoint(point);
      const on = await page.run(() => [...document.querySelectorAll<HTMLElement>('.scene')].map((scene) => getComputedStyle(scene.querySelector('h1, h2')!).visibility === 'visible'));
      expect(on, SCENES[index]).toEqual(SCENES.map((_, at) => at === index));
    }
  });

  it('opens at the scene its address names', async () => {
    for (const [hash, name] of [['#table', 'table'], ['#ledger-moment', 'signal'], ['#morning', 'account']] as const) {
      await resize(1440, 900);
      await page.goto('about:blank');
      await page.send('Page.navigate', { url: `${origin}/index.html${hash}` });
      await until(() => page.run(() => document.readyState === 'complete' && location.pathname === '/index.html').catch(() => false), hash);
      await waitPart(name);
    }
  });

  it('keeps its place when the phone is turned', async () => {
    await open(390, 844);
    await scrollToPoint(0.74);
    await resize(844, 390);
    await until(async () => !(await live()), 'the scenes one below the other');
    expect(await page.run(() => Math.abs(document.querySelector('#table')!.getBoundingClientRect().top))).toBeLessThan(3);
    await resize(390, 844);
    await until(live, 'the scenes in one place');
    await waitPart('table');
  });

  it.each([
    ['a tablet is turned', [768, 1024], [1024, 768]], ['a tablet is turned back', [1024, 768], [768, 1024]],
    ['a window gets lower', [1440, 900], [1440, 640]], ['a window gets higher', [1280, 620], [1280, 1000]],
  ] as const)('keeps its place when %s', async (_what, before, after) => {
    const turn = async ([width, height]: readonly [number, number]) => {
      await resize(width, height);
      await until(() => page.run((w, h) => innerWidth === w && innerHeight === h, width, height), 'the other window');
      await new Promise((resolve) => setTimeout(resolve, 300));
    };
    await open(before[0], before[1]);
    for (const [index, place] of STOPS.entries()) {
      await turn(before);
      await scrollToPoint(place);
      await watchParts();
      await turn(after);
      expect(await live()).toBe(true);
      expect(await page.run(() => window.parts), String(place)).toEqual([PARTS[index]]);
      expect(await page.run(() => scrollY / document.querySelector<HTMLElement>('.stage')!.offsetHeight), String(place)).toBeCloseTo(place, 2);
    }
  });

  it('does not go back into the visit when the window changes further down', async () => {
    await open(1440, 900);
    const from = await page.run(() => {
      scrollTo({ top: document.querySelector<HTMLElement>('#programmes')!.offsetTop, behavior: 'instant' });
      return scrollY;
    });
    await until(async () => !(await moving()), 'the page to rest');
    await resize(1440, 1000);
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(await page.run(() => scrollY)).toBeGreaterThanOrEqual(from);
    expect(await page.run(() => document.querySelector('#visit')!.getBoundingClientRect().bottom)).toBeLessThan(0);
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
    const steps = [['#evening .switch', 'night'], ['#night [data-to="#table"]', 'table'], ['#table button', 'ledger-moment'], ['#ledger-moment .switch', 'morning']] as const;
    for (const [selector, next] of steps) {
      await page.click({ selector });
      await until(async () => (await at()) === next, `${next} after ${selector}`);
      await new Promise((resolve) => setTimeout(resolve, 450));
    }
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
        switches: [...document.querySelectorAll('.switch, .cue')].filter(drawn).length,
        labels: [...document.querySelectorAll('.scene .run-label')].filter(drawn).length,
        needs: [...document.querySelectorAll('.needs li')].filter(drawn).length,
      };
    });
    expect(found).toEqual({ scenes: 6, wide: 0, switches: 0, labels: 5, needs: 3 });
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
    // Before the payment opens, its half of the ledger is cut away.
    const closed = parseFloat(document.querySelector<HTMLElement>('.stage')!.style.getPropertyValue('--open')) < 1;
    for (const e of document.querySelectorAll<HTMLElement>('body *')) {
      const style = getComputedStyle(e);
      if (e.closest('.visually-hidden, .split, .phone, .panel') || style.visibility !== 'visible' || (closed && e.closest('.after'))) continue;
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
        for (const point of STOPS) {
          await scrollToPoint(point);
          const problems = await page.run(audit, 44, PICTURES, TEXT);
          if (problems.length) found[`${value} at ${point}`] = problems;
        }
      }
      await page.run(() => { for (const details of document.querySelectorAll('details')) details.open = true; });
      const problems = await page.run(audit, 44, PICTURES, TEXT);
      if (problems.length) found[value] = problems;
      expect(found).toEqual({});
    }
    expect(await page.run(() => window.blocked)).toEqual([]);
    expect(page.errors).toEqual([]);
  });

  it.each([
    [320, 568], [320, 640], [344, 720], [360, 740], [375, 667], [390, 844], [430, 932], [600, 960], [844, 390], [667, 375], [568, 320], [1024, 768], [1440, 900],
  ])('%i × %i keeps the two labels of a scene whole and apart', async (width, height) => {
    await open(width, height);
    const found: Record<string, string[]> = {};
    for (const point of (await live()) ? [0, 0.22, 0.74, 1.16, 1.55] : SCENES) {
      if (typeof point === 'number') await scrollToPoint(point);
      else await page.run((id) => document.getElementById(id)!.scrollIntoView({ behavior: 'instant', block: 'end' }), point);
      const problems = await page.run(() => {
        const seen = (e: Element) => getComputedStyle(e).visibility === 'visible' && e.getClientRects().length > 0;
        const lines = (selector: string) => [...document.querySelectorAll(selector)].filter(seen).flatMap((e) => {
          const range = document.createRange();
          range.selectNodeContents(e);
          return [...range.getClientRects()].filter((box) => box.width > 2 && box.bottom > 0 && box.top < innerHeight);
        });
        const [run, picture] = [lines('.run-label'), lines('.ai-label')];
        const controls = [...document.querySelectorAll('.stage .button, .stage .switch, .stage .receipt')].filter(seen).map((e) => e.getBoundingClientRect());
        // Boxes of lines that follow each other overlap by a pixel or two; their letters do not.
        const meet = (a: DOMRect, b: DOMRect, room = 0) => a.left < b.right + room && b.left < a.right + room && a.top < b.bottom - 3 && b.top < a.bottom - 3;
        return [
          ...(run.length && picture.length ? [] : ['a label is missing']),
          ...(run.some((a) => picture.some((b) => meet(a, b, 8))) ? ['the labels meet'] : []),
          ...([...run, ...picture].some((a) => controls.some((b) => meet(a, b))) ? ['a label is under a control'] : []),
          ...([...run, ...picture].some((a) => a.left < 0 || a.right > innerWidth) ? ['a label leaves the window'] : []),
        ];
      });
      if (problems.length) found[point] = problems;
    }
    expect(found).toEqual({});
  });

  /** Go through the whole page, and through every stop of the visit, and note what is hard to read. */
  async function readAll(height: number): Promise<Record<string, string[]>> {
    // Pictures are taken at once, so nothing may be on its way from one colour to another.
    await page.run(() => {
      const still = document.createElement('style');
      still.textContent = '*, *::before, *::after { transition: none !important; }';
      document.head.append(still);
    });
    const found: Record<string, string[]> = {};
    const note = async (label: string) => {
      const problems = await hardToRead();
      if (problems.length) found[label] = problems;
    };
    const inOnePlace = await live();
    if (inOnePlace) {
      for (const point of STOPS) {
        await scrollToPoint(point);
        await note(`the visit at ${point}`);
      }
    }
    const [from, to] = await page.run((first) => [document.querySelector<HTMLElement>(first)!.offsetTop, document.documentElement.scrollHeight - innerHeight], inOnePlace ? '#signal' : '#visit');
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

  it.each([[320, 640], [390, 844], [768, 1024], [844, 390], [1440, 900], [1920, 1080]])('%i × %i keeps the words readable on the photographs', async (width, height) => {
    await open(width, height);
    expect(await readAll(height)).toEqual({});
  });

  // A laptop or a phone on its side has no photograph while it is offline: only the small ones are kept.
  it.each([[390, 844], [768, 1024], [844, 390], [1024, 768], [1440, 900]])('%i × %i keeps the words readable when no photograph comes', async (width, height) => {
    missing = /^img\//;
    await page.send('Network.setBypassServiceWorker', { bypass: true });
    await open(width, height);
    expect(await page.run(() => [...document.images].filter((image) => image.naturalWidth > 0).length)).toBe(0);
    expect(await readAll(height)).toEqual({});
    // No sign of a broken picture and no description lies over the heading; a screen reader still has the description.
    expect(await page.run(() => [...document.images].filter((image) => image.complete && getComputedStyle(image).opacity !== '0').map((image) => image.currentSrc))).toEqual([]);
  });

  it.each([[1440, 900], [390, 844]])('reaches every control with the keyboard at %i × %i and shows where it is', async (width, height) => {
    await motion('reduce');
    await open(width, height);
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
      while (!next.disabled) {
        const loaded = new Promise((resolve) => frame.addEventListener('load', resolve, { once: true }));
        next.click();
        await loaded;
        await new Promise((resolve) => setTimeout(resolve, 100));
        seen.push({ page: Math.round(scrollY), screen: Math.round(frame.contentWindow!.scrollY) });
      }
      return seen;
    });
    expect(steps.map((step) => step.page)).toEqual(steps.map(() => 0));
    // The screens themselves still open at the part the step is about.
    expect(steps.some((step) => step.screen > 0)).toBe(true);
  });
});

describe('what is downloaded', () => {
  const images = () => [...new Set(served.filter((name) => name.startsWith('img/')).map((name) => name.slice(4)))].sort();
  const size = async (names: string[]) => (await Promise.all([...new Set(names)].map((name) => readFile(join(folder, name))))).reduce((sum, body) => sum + body.length, 0);
  const settle = async () => { for (let before = -1; before !== served.length;) { before = served.length; await new Promise((resolve) => setTimeout(resolve, 700)); } };

  it('stays small on a phone: under 0.9 MB for the visit, and no photograph for a large screen', async () => {
    served = [];
    await open(390, 844, 'index.html', 3);
    await settle();
    expect(images().filter((name) => (LARGE_IMAGES as readonly string[]).includes(name))).toEqual([]);
    expect(await size(served.filter((name) => name !== 'sw.js'))).toBeLessThan(900_000);
    // The photographs below the visit wait until the page is scrolled to them.
    expect(images()).not.toContain('hold.webp');
    expect(images()).not.toContain('team-table.webp');
    await page.run(async () => {
      for (let top = 0; top < document.documentElement.scrollHeight; top += innerHeight / 2) {
        scrollTo({ top, behavior: 'instant' });
        await new Promise((resolve) => setTimeout(resolve, 60));
      }
    });
    await settle();
    expect(images()).toEqual([...PHONE_IMAGES].sort());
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
