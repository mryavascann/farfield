/** The pointer that shows where to press next, on a small page of its own in a real browser. */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { build } from 'esbuild';
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest';
import { ROOT } from '../../scripts/lib/page';
import type * as Pointer from '../../src/shared/pointer';
import { launch, until, type Browser, type Page } from './chrome';

declare global { interface Window { Pointer: typeof Pointer; presses: string[] } }

let server: Server;
let origin: string;
let browser: Browser;
let page: Page;

const html = (script: string) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'">
<title>Pointer</title><style>body{margin:0;height:3000px}button{position:absolute;left:200px;width:180px;height:60px}#first{top:120px}#second{top:320px}#sheet{position:absolute;top:600px;left:0;width:420px;height:300px;background:#eee}#sheet button{left:220px}#sheet p{position:absolute;right:0;margin:0}#cover{position:fixed;top:0;left:0;right:0;bottom:0;background:#fff}</style>
<button id="first">First</button><button id="second">Second</button><div id="sheet"><button id="third" style="top:60px">Third</button><p id="note" style="top:130px" hidden>Words that reach under the button</p></div><div id="cover" hidden></div><dialog><button id="inside" style="position:static">Inside</button></dialog>
<script>${script}
window.presses = []; for (const button of document.querySelectorAll('button')) button.addEventListener('click', () => window.presses.push(button.id));</script></html>`;

beforeAll(async () => {
  const bundle = await build({ entryPoints: [resolve(ROOT, 'src/shared/pointer.ts')], bundle: true, write: false, format: 'iife', globalName: 'Pointer', target: ['es2020'] });
  const body = html(bundle.outputFiles[0]!.text);
  server = createServer((_, response) => { response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(body); });
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  browser = await launch(() => undefined);
  page = browser.pages[0]!;
});
afterAll(async () => {
  await browser?.close();
  server?.closeAllConnections();
  server?.close();
});
beforeEach(() => open());

async function open({ touch = false, calm = false } = {}): Promise<void> {
  await page.send('Emulation.setTouchEmulationEnabled', { enabled: touch });
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: calm ? 'reduce' : 'no-preference' }] });
  await page.goto('about:blank');
  await page.goto(origin);
}
/** What a person sees of it: its words and where its tip is, or nothing. */
const seen = () => page.run(() => {
  const all = [...document.querySelectorAll<HTMLElement>('.press-pointer')];
  if (all.length > 1) throw new Error(`${all.length} pointers`);
  if (!all[0] || getComputedStyle(all[0]).visibility !== 'visible') return null;
  const { left, top } = all[0].getBoundingClientRect();
  return { words: all[0].innerText, x: left, y: top };
});
const over = (selector: string) => until(async () => {
  const at = await seen();
  return at && await page.run((s, { x, y }) => {
    const box = document.querySelector(s)!.getBoundingClientRect();
    return x > box.left && x < box.right && y > box.top && y < box.bottom;
  }, selector, at);
}, `the pointer over ${selector}`);
const gone = () => until(async () => !(await seen()), 'no pointer');
const show = (selector: string, step?: string) => page.run((s, options) => window.Pointer.pointAt(document.querySelector(s), options), selector, step === undefined ? {} : { step });
const animations = (name: string) => page.run((part) => document.querySelector('.press-pointer')!.getAnimations({ subtree: true })
  .filter((animation) => (animation as CSSAnimation).animationName.includes(part)).map((animation) => animation.effect!.getTiming().iterations), name);
const blinking = () => animations('blink');
/** Where the arrow itself is drawn: its tip, on its way as well. */
const tip = () => page.run(() => {
  const ring = document.querySelector('.press-pointer i')!.getBoundingClientRect();
  return { x: ring.left + ring.width / 2, y: ring.top + ring.height / 2 };
});

it('stands over the thing to press, blinks three times and then stays', async () => {
  await show('#first');
  expect(new Set(await blinking())).toEqual(new Set([3]));
  await over('#first');
  expect((await seen())!.words).toBe('Click here');
  await until(async () => (await blinking()).length === 0, 'the end of the blinking');
  await over('#first');
  // The same place again is nothing new.
  await show('#first');
  expect(await blinking()).toEqual([]);
});

it('comes gliding from the right of the window, and its words come when it is there', async () => {
  const way = await page.run(async () => {
    window.Pointer.pointAt(document.querySelector('#first'));
    const [ring, words] = [document.querySelector('.press-pointer i')!, document.querySelector('.press-pointer b')!];
    const seen: { x: number; right: number; words: number; top: number; bottom: number }[] = [];
    const pointer = document.querySelector('.press-pointer')!;
    const coming = () => pointer.getAnimations({ subtree: true }).some((animation) => /come|words/.test((animation as CSSAnimation).animationName));
    for (let on = true; on;) {
      on = coming();
      const box = ring.getBoundingClientRect();
      seen.push({ x: box.left + box.width / 2, right: words.getBoundingClientRect().right, words: +getComputedStyle(words).opacity, top: box.top, bottom: box.bottom });
      await new Promise(requestAnimationFrame);
    }
    return { seen, width: innerWidth, height: innerHeight };
  });
  const [first, last] = [way.seen[0]!, way.seen.at(-1)!];
  expect(first.x).toBeGreaterThan(way.width * 0.6);
  expect(last.x).toBeLessThan(380);
  for (const [i, { x, right, top, bottom }] of way.seen.entries()) {
    if (i) expect(x).toBeLessThanOrEqual(way.seen[i - 1]!.x + 1);
    expect(x).toBeLessThan(way.width);
    expect(right).toBeLessThan(way.width);
    expect(top).toBeGreaterThan(0);
    expect(bottom).toBeLessThan(way.height);
  }
  expect(first.words).toBeLessThan(0.1);
  expect(last.words).toBeGreaterThan(0.9);
});

it('stays in the window on its way when the page moves what it goes to', async () => {
  const way = await page.run(async () => {
    const target = document.querySelector<HTMLElement>('#first')!;
    window.Pointer.pointAt(target);
    // As when the page's own letters arrive and take another width.
    target.style.left = `${innerWidth - 200}px`;
    const arrow = document.querySelector('.press-pointer svg')!;
    let right = 0;
    const coming = () => arrow.closest('.press-pointer')!.getAnimations({ subtree: true }).some((animation) => (animation as CSSAnimation).animationName.includes('come'));
    while (coming()) {
      await new Promise(requestAnimationFrame);
      right = Math.max(right, arrow.getBoundingClientRect().right);
    }
    return { right, width: document.documentElement.clientWidth };
  });
  expect(way.right).toBeGreaterThan(way.width * 0.8);
  expect(way.right).toBeLessThanOrEqual(way.width);
});

it('puts its tip where it is told, and on the box of something to tick', async () => {
  const on = async (selector: string) => {
    const at = await tip();
    return page.run((s, { x, y }) => {
      const box = document.querySelector(s)!.getBoundingClientRect();
      return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
    }, selector, at);
  };
  await page.run(() => {
    document.querySelector('#first')!.innerHTML = '<i id="knob" style="position:absolute;left:8px;top:16px;width:28px;height:28px"></i>First';
    window.Pointer.pointAt(document.querySelector('#first'), { at: document.querySelector('#knob')! });
  });
  await until(() => on('#knob'), 'the tip at the knob');
  await page.run(() => {
    document.querySelector('#second')!.outerHTML = '<label id="second" style="position:absolute;top:320px;left:200px;width:300px"><input type="checkbox" id="tick"> I saved my backup card and can find it again without this phone</label>';
    window.Pointer.pointAt(document.querySelector('#second'));
  });
  await until(() => on('#tick'), 'the tip at the box');
});

it('keeps its tip off the words of a button', async () => {
  await page.run(() => { document.querySelector<HTMLElement>('#first')!.style.cssText = 'width:300px;font-size:20px'; });
  await show('#first');
  await until(async () => (await blinking()).length === 0, 'the end of the blinking');
  const { ring, words, button } = await page.run(() => {
    const range = document.createRange();
    range.selectNodeContents(document.querySelector('#first')!);
    const box = ({ left, right, top, bottom }: DOMRect) => ({ left, right, top, bottom });
    return { ring: box(document.querySelector('.press-pointer i')!.getBoundingClientRect()), words: box(range.getBoundingClientRect()), button: box(document.querySelector('#first')!.getBoundingClientRect()) };
  });
  expect(ring.left).toBeGreaterThanOrEqual(words.right);
  expect(ring.right).toBeLessThan(button.right);
  expect(Math.abs((ring.top + ring.bottom) / 2 - (button.top + button.bottom) / 2)).toBeLessThan(12);
});

it('is one pointer that goes from place to place', async () => {
  await show('#first');
  await over('#first');
  await show('#second');
  expect((await blinking()).length).toBeGreaterThan(0);
  await over('#second');
  await page.run(() => window.Pointer.stopPointing());
  await gone();
});

it('takes no press itself and is not read out', async () => {
  await show('#first');
  const { x, y } = (await over('#first'), await seen())!;
  expect(await page.run((left, top) => document.elementFromPoint(left, top)!.id, x + 2, y + 2)).toBe('first');
  expect(await page.run(() => document.querySelector('.press-pointer')!.getAttribute('aria-hidden'))).toBe('true');
  for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x: x + 2, y: y + 2, button: 'left', clickCount: 1 });
  expect(await page.run(() => window.presses)).toEqual(['first']);
  await gone();
});

it('stays away once its step was pressed, also when the button is drawn anew', async () => {
  await show('#first', 'approve');
  await over('#first');
  await page.run(() => { document.querySelector<HTMLElement>('#first')!.click(); });
  await gone();
  await show('#second', 'approve');
  expect(await seen()).toBeNull();
  await show('#second', 'pay');
  await over('#second');
});

it('goes with its target and hides when the target cannot be pressed', async () => {
  await show('#first');
  await over('#first');
  await page.run(() => scrollTo(0, 60));
  await over('#first');
  await page.run(() => { document.querySelector<HTMLElement>('#first')!.style.left = '500px'; });
  await over('#first');
  await page.run(() => { document.querySelector<HTMLElement>('#cover')!.hidden = false; });
  await gone();
  await page.run(() => { document.querySelector<HTMLElement>('#cover')!.hidden = true; });
  await over('#first');
  await page.run(() => { document.querySelector<HTMLButtonElement>('#first')!.disabled = true; });
  await gone();
  await page.run(() => { document.querySelector<HTMLButtonElement>('#first')!.disabled = false; scrollTo(0, 1500); });
  await gone();
});

it('comes to the front of an open dialog', async () => {
  await page.run(() => document.querySelector('dialog')!.showModal());
  await show('#inside');
  await over('#inside');
});

it('keeps its words on the part of the page it is told, and off the text there', async () => {
  const label = () => page.run(() => {
    const { left, right, top, bottom } = document.querySelector('.press-pointer b')!.getBoundingClientRect();
    return { left, right, top, bottom };
  });
  const box = (selector: string) => page.run((s) => {
    const { left, right, top, bottom } = document.querySelector(s)!.getBoundingClientRect();
    return { left, right, top, bottom };
  }, selector);
  await page.run(() => scrollTo(0, 400));
  await show('#third');
  await over('#third');
  const button = await box('#third');
  const usual = await label();
  expect(usual.left < button.right && usual.right > button.left && usual.top < button.bottom && usual.bottom > button.top, 'its words over the button').toBe(false);

  await page.run(() => window.Pointer.pointAt(document.querySelector('#third'), { step: 'sheet', within: document.querySelector('#sheet')! }));
  await until(async () => (await label()).right < 420, 'the words on the sheet');
  const under = await label();
  expect(under.top).toBeGreaterThan(button.bottom);

  await page.run(() => { document.querySelector<HTMLElement>('#note')!.hidden = false; });
  const note = await box('#note');
  const meets = (a: typeof note) => a.left < note.right && a.right > note.left && a.top < note.bottom && a.bottom > note.top;
  expect(meets(under), 'the text comes where the words were').toBe(true);
  await until(async () => !meets(await label()), 'the words off the text');
  expect((await label()).right).toBeLessThan(420);
  await over('#third');
});

it('covers no other button with its words while the page is scrolled', async () => {
  await open({ touch: true });
  await page.send('Emulation.setDeviceMetricsOverride', { width: 360, height: 640, deviceScaleFactor: 1, mobile: true });
  try {
    await page.run(() => {
      // One button under the other, as wide as the phone, with nothing between them.
      const sheet = document.querySelector<HTMLElement>('#sheet')!;
      sheet.style.cssText = 'top:0;width:360px;height:1800px';
      sheet.innerHTML = Array.from({ length: 12 }, (_, i) => `<button id="b${i}" style="top:${40 + i * 92}px;left:16px;width:328px;height:90px;font-size:28px">Create my key</button>`).join('');
      document.querySelector('#first')!.remove();
      document.querySelector('#second')!.remove();
      window.Pointer.pointAt(document.querySelector('#b5'), { within: sheet });
    });
    for (let top = 0; top <= 480; top += 40) {
      await page.run((y) => scrollTo(0, y), top);
      await page.wait(330);
      const covered = await page.run(() => {
        const [words, pointer] = [document.querySelector('.press-pointer b')!, document.querySelector('.press-pointer')!];
        if (getComputedStyle(pointer).visibility !== 'visible' || getComputedStyle(words).visibility !== 'visible') return [];
        const a = words.getBoundingClientRect();
        return [...document.querySelectorAll('#sheet button')].filter((button) => {
          const b = button.getBoundingClientRect();
          return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
        }).map((button) => button.id);
      });
      expect(covered, `scrolled by ${top}`).toEqual([]);
    }
    await over('#b5');
  } finally {
    await page.send('Emulation.clearDeviceMetricsOverride');
  }
});

it('stands at the end of words that run from right to left', async () => {
  await page.run(() => {
    document.documentElement.dir = 'rtl';
    document.querySelector<HTMLElement>('#first')!.style.cssText = 'width:236px;text-align:right;font-size:24px;padding:0 12px';
    document.querySelector('#first')!.textContent = 'أنشئ مفتاحي الآن';
  });
  await show('#first');
  await until(async () => (await blinking()).length === 0, 'the end of the blinking');
  const { x, left, width, covered } = await page.run(() => {
    const range = document.createRange();
    range.selectNodeContents(document.querySelector('#first')!);
    const [ring, words, button, arrow] = [document.querySelector('.press-pointer i')!, range, document.querySelector('#first')!, document.querySelector('.press-pointer svg')!].map((part) => part.getBoundingClientRect()) as [DOMRect, DOMRect, DOMRect, DOMRect];
    // How much of the first half of the words is under the arrow, as a share.
    const [across, down] = [arrow.right - (words.right - words.width / 2), Math.min(arrow.bottom, words.bottom) - Math.max(arrow.top, words.top)];
    return { x: ring.left + ring.width / 2, left: button.left, width: button.width, covered: (Math.max(0, across) * Math.max(0, down)) / (words.width * words.height * 0.5) };
  });
  expect(x).toBeGreaterThan(left);
  expect(x).toBeLessThanOrEqual(left + width / 2 + 1);
  expect(covered, 'the first half of the words is free').toBeLessThan(0.02);
});

it('draws no empty words where it is given none', async () => {
  await page.run(() => window.Pointer.pointAt(document.querySelector('#first'), { label: '' }));
  await over('#first');
  expect(await page.run(() => document.querySelector('.press-pointer b')!.getClientRects().length)).toBe(0);
});

it('is a fingertip on a touch screen', async () => {
  await open({ touch: true });
  await show('#first');
  await over('#first');
  expect((await seen())!.words).toBe('Tap here');
  expect(await page.run(() => getComputedStyle(document.querySelector('.press-pointer svg')!).display)).toBe('none');
});

it('stands still when motion is reduced', async () => {
  await open({ calm: true });
  await show('#first');
  await over('#first');
  expect(await animations('')).toEqual([]);
  expect((await tip()).x, 'there at once').toBeLessThan(380);
  expect(await page.run(() => getComputedStyle(document.querySelector('.press-pointer b')!).opacity)).toBe('1');
});
