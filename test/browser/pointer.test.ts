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
}, `the pointer over ${selector}`, 2_000);
const gone = () => until(async () => !(await seen()), 'no pointer', 2_000);
const show = (selector: string, step?: string) => page.run((s, options) => window.Pointer.pointAt(document.querySelector(s), options), selector, step === undefined ? {} : { step });
const blinking = () => page.run(() => document.querySelector('.press-pointer')!.getAnimations({ subtree: true }).map((animation) => animation.effect!.getTiming().iterations));

it('stands over the thing to press, blinks three times and then stays', async () => {
  await show('#first');
  await over('#first');
  expect((await seen())!.words).toBe('Click here');
  expect(new Set(await blinking())).toEqual(new Set([3]));
  await until(async () => (await blinking()).length === 0, 'the end of the blinking', 5_000);
  await over('#first');
  // The same place again is nothing new.
  await show('#first');
  expect(await blinking()).toEqual([]);
});

it('is one pointer that goes from place to place', async () => {
  await show('#first');
  await over('#first');
  await show('#second');
  await over('#second');
  expect((await blinking()).length).toBeGreaterThan(0);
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
  expect((await label()).left, 'beside the button, over the edge of the sheet').toBeGreaterThan(button.right);

  await page.run(() => window.Pointer.pointAt(document.querySelector('#third'), { step: 'sheet', within: document.querySelector('#sheet')! }));
  await until(async () => (await label()).right < 420, 'the words on the sheet', 2_000);
  const under = await label();
  expect(under.top).toBeGreaterThan(button.bottom);

  await page.run(() => { document.querySelector<HTMLElement>('#note')!.hidden = false; });
  const note = await box('#note');
  const meets = (a: typeof note) => a.left < note.right && a.right > note.left && a.top < note.bottom && a.bottom > note.top;
  expect(meets(under), 'the text comes where the words were').toBe(true);
  await until(async () => !meets(await label()), 'the words off the text', 2_000);
  expect((await label()).right).toBeLessThan(420);
  await over('#third');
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
  expect(await blinking()).toEqual([]);
});
