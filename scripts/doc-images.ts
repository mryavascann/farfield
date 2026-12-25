/**
 * Draws the pictures of the README and the guides again: `npm run docs:images`.
 *
 * The cover, the comparison and the account are the screens of the recorded testnet run (src/site/recorded-run.json).
 * The guide's other pictures are drawn by the pages' own code with example people, whose phrases are public BIP-39
 * test vectors. The cover's photographs are the site's own. Nothing is asked from the network.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { valuesLabel, type RecordedRun, type RecordedStep } from '../src/site/recorded';
import { battery, PLANE } from '../src/site/visit';
import { launch, type Page } from '../test/browser/chrome';
import { galleryHtml } from '../test/browser/gallery';
import { inlineStyles } from './lib/page';

const ROOT = resolve(import.meta.dirname, '..');
const OUT = resolve(ROOT, 'docs', 'img');
const PHOTOS = ['valley-evening.webp', 'hand.webp'];

const run = JSON.parse(await readFile(resolve(ROOT, 'src/site/recorded-run.json'), 'utf8')) as RecordedRun;
const step = (title: string): RecordedStep => {
  const found = run.steps.find((one) => one.title === title);
  if (!found) throw new Error(`The recorded run has no step “${title}”.`);
  return found;
};
/** A recorded screen as a page of its own. A phone draws no scroll bar beside its screen. */
const recorded = ({ page, html }: RecordedStep) => `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><style>${run.styles[page]}</style><style>html{scrollbar-width:none}</style><body>${html}</body></html>`;

/** The phone's clock on the cover: when the run was recorded, in UTC. */
const clock = run.recordedAt.slice(11, 16);

const cover = async () => `<!doctype html><html lang="en"><meta charset="utf-8"><style>${await inlineStyles(resolve(ROOT, 'src/site/base.css'))}</style>
<style>
  body { position: relative; width: 1600px; height: 900px; overflow: hidden; background: url(valley-evening.webp) 50% 38% / cover; }
  h1 { position: absolute; top: 48px; left: 72px; margin: 0; font: 900 228px/0.8 var(--font-head); font-stretch: condensed; letter-spacing: -0.008em; text-transform: uppercase; }
  h1 small { display: block; margin-bottom: 26px; font-size: 57px; line-height: 1; letter-spacing: 0; word-spacing: 0.06em; }
  .hand { position: absolute; top: 284px; left: 32px; width: 668px; height: 1005px; }
  .hand img { position: absolute; width: 100%; height: 100%; }
  .glass { position: absolute; left: 41.87%; top: 1.48%; width: 45.14%; height: 64.13%; overflow: hidden; border-radius: 31px; background: var(--c2); box-shadow: 0 0 0 12px #0a0d0f; }
  .glass iframe { position: absolute; top: 32px; left: 0; width: 390px; height: 900px; border: 0; transform: scale(0.7732); transform-origin: 0 0; }
  .status { position: absolute; z-index: 1; inset: 0 0 auto; display: flex; align-items: center; gap: 7px; height: 32px; padding: 0 16px; background: #fff; color: #0a0d0f; font: 800 16px/1 var(--font-body); }
  .status svg { width: 20px; height: 20px; fill: currentColor; }
  .status .plane { margin-left: auto; }
  .status .battery { width: 24px; height: 13px; }
  .panel { position: absolute; top: 372px; left: 728px; width: 800px; border-radius: 6px; overflow: hidden; background: #fff; box-shadow: 0 0 0 4px var(--c2), 0 22px 60px rgba(3, 24, 32, 0.5); }
  .panel iframe { display: block; width: 930px; height: 900px; border: 0; transform: scale(0.8603); transform-origin: 0 0; }
  .later { position: absolute; top: 322px; left: 728px; padding: 9px 18px 5px; border-radius: 6px 6px 0 0; background: var(--c2); color: #fff; font: 900 34px/1 var(--font-head); font-stretch: condensed; }
  p { position: absolute; right: 72px; bottom: 34px; margin: 0; color: #fff; font: 800 20px/1.2 var(--font-body); text-shadow: 0 0 10px rgba(3, 24, 32, 0.9), 0 0 3px rgba(3, 24, 32, 0.9); }
</style>
<body>
  <h1><small>Cash support sign-up that works with</small>no signal</h1>
  <div class="later">Later, back online</div>
  <div class="panel"><iframe src="/recorded/panel"></iframe></div>
  <div class="hand"><div class="glass"><div class="status">${clock}<svg class="plane" viewBox="0 0 24 24"><path d="${PLANE}"/></svg>${battery}</div><iframe src="/recorded/phone"></iframe></div><img src="hand.webp" alt=""></div>
  <p>${valuesLabel(run.recordedAt)}</p>
</body></html>`;

const SCREENS: Record<string, string> = {
  '/recorded/phone': recorded(step('The key signs one thing')),
  '/recorded/panel': recorded(step('The next payment needs no signature')),
  '/recorded/compare': recorded(step('One transaction opens and pays')),
  '/recorded/account': recorded(step('The money is there')),
  '/cover': await cover(),
  '/org.html': await galleryHtml('org'),
  '/recipient.html': await galleryHtml('recipient'),
};

const server = createServer((request, response) => {
  const name = new URL(request.url!, 'http://localhost').pathname;
  if (PHOTOS.includes(name.slice(1))) {
    void readFile(resolve(ROOT, 'src/site/img', name.slice(1))).then((body) => response.writeHead(200, { 'content-type': 'image/webp' }).end(body));
    return;
  }
  const html = SCREENS[name];
  response.writeHead(html ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' }).end(html ?? '');
});
await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const browser = await launch(() => undefined);

/** From the top of the window to `gap` pixels under the end of what `last` finds, or the whole window. */
async function take(page: Page, name: string, width: number, height: number, last?: string, gap = 0): Promise<void> {
  await page.run(async () => {
    const pages = [document, ...[...document.querySelectorAll('iframe')].map((frame) => frame.contentDocument!)];
    await Promise.all(pages.map((one) => one.fonts.ready));
    // A picture is not for pressing.
    for (const pointer of document.querySelectorAll('.press-pointer')) pointer.remove();
    await new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn)));
  });
  const end = last ? await page.run((selector) => Math.ceil([...document.querySelectorAll(selector)].filter((one) => one.checkVisibility()).at(-1)!.getBoundingClientRect().bottom), last) + gap : height;
  const jpeg = name.endsWith('.jpg');
  const { data } = await page.send('Page.captureScreenshot', {
    format: jpeg ? 'jpeg' : 'png', ...(jpeg ? { quality: 86 } : {}), clip: { x: 0, y: 0, width, height: end, scale: 1 },
  });
  await writeFile(resolve(OUT, name), Buffer.from(data as string, 'base64'));
  console.log(`docs/img/${name}: ${width} × ${end}`);
}

try {
  const page = browser.pages[0]!;
  const size = (width: number, height: number, deviceScaleFactor: number) =>
    page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: width < 600 });
  const show = async (file: 'org' | 'recipient', screen: string) => {
    await page.goto(`${origin}/${file}.html`);
    await page.run(async (name) => { (await window.gallery).show(name); }, screen);
  };

  await size(1600, 900, 1.25);
  await page.goto(`${origin}/cover`);
  await page.run(() => {
    // The panel's picture ends under what was paid.
    const panel = document.querySelector<HTMLElement>('.panel')!;
    const paid = panel.querySelector('iframe')!.contentDocument!.querySelector('.paid-done')!;
    panel.style.height = `${(paid.getBoundingClientRect().bottom + 24) * 0.8603}px`;
  });
  await take(page, 'cover.jpg', 1600, 900);

  await size(1100, 1000, 1.5);
  await page.goto(`${origin}/recorded/compare`);
  await take(page, 'compare.png', 1100, 0, '.compare-cards');
  await show('org', 'approve-one');
  await take(page, 'officer-inbox.png', 1100, 0, '#approve-details', 24);
  await show('org', 'pay-three');
  await take(page, 'manager-payout.png', 1100, 0, '#pay-details', 8);

  await size(390, 1200, 2);
  await page.goto(`${origin}/recorded/account`);
  await take(page, 'recipient-account.png', 390, 0, 'a[href*="stellar.expert"]', 24);
  await show('recipient', 'backup');
  await take(page, 'recipient-backup.png', 390, 0, '.confirm-check', 24);
  await show('recipient', 'kiosk-sent');
  await take(page, 'recipient-registration.png', 390, 0, '#recipient details', 18);
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
}
