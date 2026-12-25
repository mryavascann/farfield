/**
 * How every screen of the panel and of the recipient page looks in a real browser: nothing wider than the
 * window, controls a finger can hit, readable colours, a visible focus, embedded fonts and right-to-left pages.
 * The screens come from `gallery-page.ts`; nothing here touches the network.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { screen } from '../../scripts/lib/screen';
import { addressCode } from '../../src/core/address-code';
import { keypairFromMnemonic } from '../../src/core/mnemonic';
import { direction } from '../../src/recipient/language';
import { strings as panelStrings } from '../../src/org/strings';
import { strings, type Language } from '../../src/recipient/strings';
import type { RecordedRun, RecordedStep } from '../../src/site/recorded';
import { storyFacts } from '../../src/site/story';
import { audit, ring } from './audit';
import { launch, until, type Browser, type Page } from './chrome';
import { galleryHtml, pageHtml } from './gallery';

const panelCopy = panelStrings.en;

type Name = 'org' | 'recipient';
const LANGUAGES = Object.keys(strings) as Language[];
/** Languages whose headings are set in the embedded font. */
const EMBEDDED: Language[] = ['en', 'fr', 'ht', 'es', 'pt', 'sw', 'so', 'tl'];

let server: Server;
let origin: string;
let browser: Browser;
let page: Page;

beforeAll(async () => {
  const pages: Record<string, string> = { '/org.html': await galleryHtml('org'), '/recipient.html': await galleryHtml('recipient') };
  // The page as it stands when its settings cannot be read, and as it stands before its script runs.
  for (const name of ['org', 'recipient']) {
    pages[`/${name}-broken.html`] = pages[`/${name}.html`]!.replace(/<script>[\s\S]*<\/script>/, () => `<script>document.getElementById('${name}').textContent = 'This page is missing its settings.'</script>`);
    pages[`/${name}-loading.html`] = pages[`/${name}.html`]!.replace(/<script>[\s\S]*<\/script>/, '');
  }
  // The recipient page itself, with settings it refuses.
  pages['/recipient-refused.html'] = (await pageHtml('recipient')).replace('id="farfield-config">null<', 'id="farfield-config">[]<');
  server = createServer((request, response) => {
    const html = pages[new URL(request.url!, 'http://localhost').pathname];
    response.writeHead(html ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' }).end(html ?? '');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await launch(() => undefined);
  page = browser.pages[0]!;
});

afterAll(async () => {
  await browser?.close();
  server?.closeAllConnections();
  server?.close();
});

async function open(name: string, width = 1440, height = 900): Promise<void> {
  await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
  await page.goto(`${origin}/${name}.html`);
}
const resize = (width: number, height = 900) =>
  page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
const screens = () => page.run(async () => (await window.gallery).names);
const show = (screen: string, language: Language = 'en') => page.run(async (name, code) => {
  (await window.gallery).show(name, code as never);
  await document.fonts.ready;
}, screen, language);

const check = async (list: readonly string[], target: number, label: string, language?: Language, opened = false) => {
  const found: Record<string, string[]> = {};
  for (const screen of list) {
    await show(screen, language);
    // The backup card is written out until its picture is painted; that state has a test of its own.
    await until(() => page.run(() => !document.querySelector('.backup-card:not(.pictured)')), `the picture of the backup card: ${screen}`);
    if (opened) await page.run(() => { for (const box of document.querySelectorAll('details')) box.open = true; });
    const problems = await page.run(audit, target);
    if (problems.length) found[`${screen}, ${label}`] = problems;
  }
  return found;
};

describe('every screen', () => {
  it.each<[Name, number, number]>([
    ['org', 390, 44], ['org', 768, 44], ['org', 1180, 44], ['org', 1280, 44], ['org', 1440, 44], ['org', 1920, 44],
    ['recipient', 320, 48], ['recipient', 360, 48], ['recipient', 390, 48], ['recipient', 500, 48], ['recipient', 768, 48], ['recipient', 1090, 48], ['recipient', 1440, 48],
  ])('of %s.html fits a window %i px wide and can be read and pressed', async (name, width, target) => {
    await open(name, width);
    expect(await check(await screens(), target, `${width} px`)).toEqual({});
    expect(page.errors).toEqual([]);
    expect(await page.run(() => window.blocked)).toEqual([]);
  });

  it.each([390, 1280, 1440])('of org.html is as sound with all its details open, %i px wide', async (width) => {
    await open('org', width);
    expect(await check(await screens(), 44, `${width} px, opened`, undefined, true)).toEqual({});
  });

  it('of the recipient page fits a phone in all 18 languages', async () => {
    await open('recipient', 360, 740);
    const some = ['welcome', 'backup', 'registration', 'account', 'restore', 'move-confirm', 'cash-confirm', 'kiosk-sent', 'kiosk-mismatch', 'secret-warning'];
    for (const language of LANGUAGES) expect(await check(some, 48, language, language)).toEqual({});
  });

  it.each<[Name, number]>([['org', 1440], ['org', 390], ['recipient', 360]])('of %s.html still fits %i px when its fonts cannot be used', async (name, width) => {
    await open(name, width);
    await page.run(() => {
      for (const { cssRules, ownerNode } of document.styleSheets) {
        if (!ownerNode) continue;
        for (let i = cssRules.length - 1; i >= 0; i--) if (cssRules[i] instanceof CSSFontFaceRule) (cssRules[i]!.parentStyleSheet as CSSStyleSheet).deleteRule(i);
      }
    });
    expect(await page.run(() => document.fonts.size)).toBe(0);
    expect(await check(await screens(), 44, `${width} px without fonts`)).toEqual({});
  });
});

describe('the written backup card, for a phone that cannot draw its picture', () => {
  it.each([320, 360, 390, 1440])('shows every word on one line and the whole secret key, %i px wide', async (width) => {
    await open('recipient', width);
    await page.run(() => { HTMLCanvasElement.prototype.toBlob = (done) => done(null); });
    for (const screen of ['backup', 'kiosk-backup']) {
      await show(screen);
      await until(() => page.run(() => !!document.querySelector('.backup-card > p')), 'the words about the missing picture');
      const seen = await page.run(() => {
        const card = document.querySelector<HTMLElement>('.backup-card')!;
        // The widest words of the list, and a code font as wide as those of Android and Linux.
        const words = [...card.querySelectorAll('li')];
        words.forEach((word, i) => { word.textContent = ['mushroom', 'uncommon', 'umbrella', 'swamp'][i % 4]!; });
        const lines = [...card.querySelectorAll('code')];
        for (const line of lines) line.style.letterSpacing = 'calc(0.603em - 1ch)';
        const box = (e: Element) => { const range = document.createRange(); range.selectNodeContents(e); return [...range.getClientRects()]; };
        const sign = card.querySelector('.larger')!.getBoundingClientRect();
        const covered = [...card.querySelectorAll(':scope > p')].flatMap(box).filter((line) => line.right > sign.left && line.left < sign.right && line.top < sign.bottom && line.bottom > sign.top).length;
        const edge = lines[0]!.parentElement!.getBoundingClientRect().right;
        return {
          pictured: card.matches('.pictured'), words: words.length, split: words.filter((word) => box(word).length !== 1).length,
          key: lines.map((line) => line.textContent!.length), cut: lines.filter((line) => box(line).some(({ right }) => right > edge + 0.6)).length,
          said: !!card.querySelector(':scope > p'), covered,
        };
      });
      expect(seen, screen).toEqual({ pictured: false, words: 12, split: 0, key: [28, 28], cut: 0, said: true, covered: 0 });
      expect(await page.run(audit, 44), screen).toEqual([]);
    }
  });
});

describe('the keyboard', () => {
  it.each<[Name, number]>([['org', 1440], ['recipient', 390]])('reaches every control of %s.html and shows where it is', async (name, width) => {
    await open(name, width);
    for (const screen of await screens()) {
      await show(screen);
      await until(() => page.run(() => [...document.querySelectorAll('iframe')].every((frame) => !!frame.contentDocument?.querySelector('.language-selector'))), 'the practice phone');
      const controls = await page.run(() => {
        (document.activeElement as HTMLElement | null)?.blur();
        scrollTo(0, 0);
        const pages = [document, ...[...document.querySelectorAll('iframe')].map((frame) => frame.contentDocument!)];
        return pages.flatMap((page) => [...page.querySelectorAll<HTMLElement>('a[href], button:enabled, input:enabled, select:enabled, textarea:enabled, summary')])
          .filter((e) => e.getClientRects().length > 0 && e.checkVisibility()).length;
      });
      // Start from the top of the page, not from where the last screen was left.
      await page.run(() => { document.body.tabIndex = -1; document.body.focus(); document.body.removeAttribute('tabindex'); });
      const reached = new Map<string, boolean>();
      for (let i = 0; i <= controls; i++) {
        for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
        const at = await page.run(ring);
        if (!at || reached.has(at.control)) break;
        reached.set(at.control, at.visible);
      }
      expect([...reached].filter(([, visible]) => !visible).map(([control]) => control), `${screen}: no visible focus`).toEqual([]);
      expect(reached.size, `${screen}: controls reached`).toBe(controls);
    }
  }, 120_000);
});

/** The fonts that really drew the text of the first match. */
async function drawnWith(selector: string): Promise<{ embedded: number; other: number }> {
  await page.send('DOM.enable');
  await page.send('CSS.enable');
  const { root } = await page.send('DOM.getDocument', { depth: 0 }) as { root: { nodeId: number } };
  const { nodeId } = await page.send('DOM.querySelector', { nodeId: root.nodeId, selector }) as { nodeId: number };
  const { fonts } = await page.send('CSS.getPlatformFontsForNode', { nodeId }) as { fonts: { isCustomFont: boolean; glyphCount: number }[] };
  const count = (custom: boolean) => fonts.filter((font) => font.isCustomFont === custom).reduce((sum, font) => sum + font.glyphCount, 0);
  return { embedded: count(true), other: count(false) };
}

/** Words of headings and controls that run over two lines. */
function brokenWords(): string[] {
  const broken: string[] = [];
  for (const e of document.querySelectorAll<HTMLElement>('h1, h2, .wordmark, .lead, button, summary, a, label')) {
    for (const node of e.childNodes) {
      if (node.nodeType !== Node.TEXT_NODE || !e.getClientRects().length) continue;
      for (const { index, 0: word } of node.textContent!.matchAll(/[^\s-]+/g)) {
        const range = document.createRange();
        range.setStart(node, index);
        range.setEnd(node, index + word.length);
        const lines = new Set([...range.getClientRects()].filter((box) => box.width > 0).map((box) => Math.round(box.bottom)));
        if (Math.max(...lines) - Math.min(...lines) > 8) broken.push(word);
      }
    }
  }
  return broken;
}

describe('the recipient page', () => {
  it.each([320, 360])('breaks no word of a heading or a control on a phone %i px wide', async (width) => {
    await open('recipient', width, 740);
    const found: Record<string, string[]> = {};
    // Burmese is written without spaces: it has no words to look for.
    for (const language of LANGUAGES.filter((code) => code !== 'my')) {
      for (const screen of ['welcome', 'registration', 'account', 'account-error', 'restore', 'restore-confirm', 'move', 'move-confirm', 'move-sent', 'cash-waiting', 'cash-done', 'secret-warning', 'kiosk-registration', 'kiosk-done', 'kiosk-reset']) {
        await show(screen, language);
        const words = await page.run(brokenWords);
        if (words.length) found[`${screen} ${language}`] = words;
      }
    }
    expect(found).toEqual({});
  });

  it('shows the code, the QR and the send button together on a laptop', async () => {
    await open('recipient', 1440, 760);
    for (const language of ['en', 'ar'] as const) {
      await show('registration', language);
      const seen = await page.run((label) => {
        const box = (e: Element) => e.getBoundingClientRect();
        const qr = box(document.querySelector('.registration-qr')!), code = box(document.querySelector('.address-code')!);
        const send = box([...document.querySelectorAll('button')].find((b) => b.textContent === label)!);
        const main = box(document.querySelector('main')!), way = box(document.querySelector('.progress')!);
        return {
          qr: qr.width, bottom: Math.max(qr.bottom, send.bottom), apart: qr.left >= code.right || qr.right <= code.left,
          inside: qr.left >= main.left && qr.right <= main.right, way: [Math.round(way.left - main.left), Math.round(main.right - way.right)],
        };
      }, strings[language].sendToPanel);
      expect(seen, language).toMatchObject({ qr: 540, apart: true, inside: true, way: [20, 20] });
      expect(seen.bottom, language).toBeLessThanOrEqual(760);
    }
  });

  it('draws every code and amount in the embedded font, and headings where the font has the letters', async () => {
    await open('recipient', 390);
    for (const language of LANGUAGES) {
      await show('registration', language);
      expect(await drawnWith('.address-code strong'), language).toEqual({ embedded: 4, other: 0 });
      const heading = await drawnWith('h1');
      expect(EMBEDDED.includes(language) ? heading.other : heading.embedded, `${language} heading`).toBe(0);
      await show('account', language);
      expect((await drawnWith('.account-balance')).other, language).toBe(0);
    }
  });

  it('sets a programme name the embedded font cannot spell in the font of the phone', async () => {
    await open('recipient', 390);
    await show('kiosk-named');
    expect((await drawnWith('.wordmark')).embedded).toBe(0);
    await show('kiosk-welcome');
    expect((await drawnWith('.wordmark')).other).toBe(0);
  });

  it('says what is wrong when it cannot start, and still offers its languages', async () => {
    await open('recipient-refused', 390);
    const seen = await page.run(() => {
      const box = document.querySelector('.language-selector')!.getBoundingClientRect();
      const language = document.documentElement.lang as Language;
      return { language, alert: document.querySelector('[role="alert"]')!.textContent, wide: box.width, high: box.height };
    });
    expect(seen.alert).toBe(strings[seen.language].configError);
    expect(seen.wide).toBeGreaterThanOrEqual(120);
    expect(seen.high).toBe(48);
    expect(await page.run(audit, 48)).toEqual([]);
  });

  it('turns the page around for right-to-left languages and leaves codes, keys and amounts as they are', async () => {
    await open('recipient', 390);
    for (const language of LANGUAGES) {
      await show('registration', language);
      const rtl = direction(language) === 'rtl';
      const seen = await page.run(() => {
        const side = (selector: string) => {
          const box = document.querySelector(selector)!.getBoundingClientRect();
          return box.left + box.width / 2 < innerWidth / 2 ? 'left' : 'right';
        };
        const code = document.querySelector('.address-code strong')!;
        return {
          page: getComputedStyle(document.querySelector('main')!).direction, language: side('.language-selector'), name: side('.top > :first-child'), walked: side('.progress i'),
          code: getComputedStyle(code).direction, digits: code.textContent,
        };
      });
      expect(seen, language).toMatchObject(rtl ? { page: 'rtl', language: 'left', name: 'right', walked: 'right' } : { page: 'ltr', language: 'right', name: 'left', walked: 'left' });
      expect(seen, language).toMatchObject({ code: 'ltr', digits: '4997' });
    }
  });

  it('shows how far somebody has come in four equal straight pieces between the margins', async () => {
    await open('recipient', 390, 844);
    for (const [screen, language, walked] of [['welcome', 'en', 1], ['backup', 'en', 2], ['registration', 'ar', 3], ['account', 'en', 4]] as const) {
      await show(screen, language);
      const seen = await page.run(() => {
        const pieces = [...document.querySelectorAll('.progress i')].map((piece) => ({ box: piece.getBoundingClientRect(), color: getComputedStyle(piece).backgroundColor }));
        const ink = getComputedStyle(document.body).color;
        const all = document.querySelector('.progress')!.getBoundingClientRect();
        return {
          wide: new Set(pieces.map(({ box }) => Math.round(box.width))).size, straight: new Set(pieces.map(({ box }) => box.top)).size, high: pieces[0]!.box.height,
          dark: pieces.map(({ color }) => color === ink), left: all.left, right: innerWidth - all.right, picture: getComputedStyle(document.querySelector('.progress')!).backgroundImage,
        };
      });
      expect(seen, screen).toEqual({ wide: 1, straight: 1, high: 6, dark: [0, 1, 2, 3].map((i) => i < walked), left: 20, right: 20, picture: 'none' });
    }
  });

  it('shows the registration QR as wide as the phone, with the four digits above it', async () => {
    for (const width of [320, 390]) {
      await open('recipient', width, 640);
      await show('registration');
      const seen = await page.run(() => {
        const code = document.querySelector('.address-code strong')!.getBoundingClientRect();
        const qr = document.querySelector('.registration-qr')!.getBoundingClientRect();
        return { qr: [qr.width, qr.height], gap: qr.top - code.bottom, digits: code.height };
      });
      expect(seen.qr).toEqual([width, width]);
      expect(seen.gap).toBeGreaterThanOrEqual(0);
      expect(seen.gap).toBeLessThan(40);
      expect(seen.digits).toBeGreaterThan(width * 0.3);
    }
  });

  describe('the backup card set large', () => {
    const LARGE = 'dialog.large-card';
    const button = () => page.click({ selector: '.backup-card .larger' });
    const isOpen = () => page.run((selector) => !!document.querySelector<HTMLDialogElement>(selector)?.open, LARGE);
    const closed = async () => {
      await until(async () => !await page.run((selector) => !!document.querySelector(selector), LARGE), 'the large card to go');
      // The card and its picture can be gone from the page only with the secret words in them.
      expect(await page.run(() => document.activeElement?.className)).toBe('larger');
    };
    const card = async (screen = 'backup', language: Language = 'en') => {
      await show(screen, language);
      await until(() => page.run(() => !!document.querySelector<HTMLImageElement>('.backup-card > img')?.naturalWidth), 'the picture of the backup card');
    };
    const key = async (name: string, code: number) => {
      for (const type of ['keyDown', 'keyUp']) await page.send('Input.dispatchKeyEvent', { type, key: name, code: name, windowsVirtualKeyCode: code });
    };

    it('opens over the whole screen by a press on the card, and closes by its button, Escape and Back', async () => {
      await open('recipient', 390, 844);
      await card();
      expect(await page.run(() => {
        const sign = document.querySelector('.backup-card .larger')!;
        const box = sign.getBoundingClientRect(), around = sign.parentElement!.getBoundingClientRect();
        return { name: sign.getAttribute('aria-label'), opens: sign.getAttribute('aria-haspopup'), size: [box.width, box.height], inside: box.right <= around.right && box.top >= around.top };
      })).toEqual({ name: strings.en.backupCard, opens: 'dialog', size: [48, 48], inside: true });
      const address = await page.run(() => location.href);
      // Anywhere on the card, as somebody would press it to read the words.
      await page.click({ selector: '.backup-card > img' });
      const seen = await page.run((selector) => {
        const large = document.querySelector<HTMLDialogElement>(selector)!;
        const box = large.getBoundingClientRect();
        const size = (part: string) => parseFloat(getComputedStyle(large.querySelector(part)!).fontSize);
        return {
          box: [box.left, box.top, box.width, box.height], modal: large.matches(':modal'), name: document.getElementById(large.getAttribute('aria-labelledby')!)?.textContent,
          words: [...large.querySelectorAll('li')].map((word) => word.textContent).join(' '), word: size('li'), digits: size('strong'), key: size('code'),
          qr: large.querySelector('img')!.getBoundingClientRect().width, focus: large.contains(document.activeElement), scrolls: large.scrollHeight > large.clientHeight,
          state: JSON.stringify(history.state), title: document.title,
        };
      }, LARGE);
      expect(seen).toMatchObject({ box: [0, 0, 390, 844], modal: true, name: strings.en.backupCard, words: expect.stringMatching(/^(abandon ){11}about$/), focus: true, scrolls: true });
      expect(seen.word, 'the words').toBeGreaterThanOrEqual(24);
      expect(seen.digits, 'the code').toBeGreaterThanOrEqual(90);
      expect(seen.key, 'the secret key').toBeGreaterThanOrEqual(17);
      expect(seen.qr, 'the QR').toBeGreaterThanOrEqual(300);
      expect(seen.state + seen.title, 'nothing secret in the history').not.toMatch(/abandon|\bS[A-Z2-7]{10}/);
      expect(await page.run(() => location.href)).toBe(address);

      await page.click({ selector: `${LARGE} button` });
      await closed();
      await button();
      // The focus stays in it.
      for (let i = 0; i < 3; i++) await key('Tab', 9);
      expect(await page.run((selector) => {
        const at = document.activeElement;
        return at === document.body || !!at?.closest(selector);
      }, LARGE)).toBe(true);
      await key('Escape', 27);
      await closed();
      await button();
      expect(await isOpen()).toBe(true);
      await page.run(() => history.back());
      await closed();
      expect(await page.run(() => location.href)).toBe(address);
      // Closing it any way leaves no second step on the way back.
      expect(await page.run(() => history.state)).toBeNull();
      expect(page.errors).toEqual([]);
      expect(await page.run(() => window.blocked)).toEqual([]);
    });

    it.each([[320, 568], [360, 640], [390, 844], [1536, 730], [1536, 600]])('fits a window of %i×%i in every language, whole words and nothing cut', async (width, height) => {
      await open('recipient', width, height);
      const wrong: Record<string, unknown> = {};
      for (const language of width < 700 ? LANGUAGES : ['en', 'ar'] as const) {
        await card('backup', language);
        await button();
        const seen = await page.run((selector) => {
          const large = document.querySelector<HTMLDialogElement>(selector)!;
          // The widest words of the list.
          large.querySelectorAll('li').forEach((word, i) => { word.textContent = ['mushroom', 'uncommon', 'umbrella', 'swamp'][i % 4]!; });
          // Right to left, the scroll bar stands at the left.
          const left = large.getBoundingClientRect().left + large.clientLeft;
          const right = left + large.clientWidth;
          const problems = [...large.querySelectorAll<HTMLElement>('*')].filter((e) => {
            const box = e.getBoundingClientRect();
            return box.width > 0 && (box.left < left - 1 || box.right > right + 1 || e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== 'inline');
          }).map((e) => `${e.tagName} ${e.className}`);
          const columns = [...large.querySelectorAll('li')].map((e) => { const range = document.createRange(); range.selectNodeContents(e); return range.getBoundingClientRect(); });
          if (columns.some((a) => columns.some((b) => a !== b && a.left < b.right && b.left < a.right && a.top < b.bottom - 2 && b.top < a.bottom - 2))) problems.push('words over words');
          const close = large.querySelector('button')!.getBoundingClientRect();
          if (close.width < 48 || close.height < 48 || close.right > right || close.left < left) problems.push('the close button');
          if (large.scrollWidth > large.clientWidth) problems.push('sideways');
          return { problems, start: getComputedStyle(large.querySelector('h2')!).direction, words: getComputedStyle(large.querySelector('ol')!).direction };
        }, LARGE);
        const want = { problems: [], start: direction(language), words: 'ltr' };
        if (JSON.stringify(seen) !== JSON.stringify(want)) wrong[language] = seen;
        await key('Escape', 27);
        await closed();
      }
      expect(wrong).toEqual({});
    });

    it('leaves the card as it was where the browser has no dialog', async () => {
      await open('recipient', 390, 844);
      await page.run(() => { delete (HTMLDialogElement.prototype as Partial<HTMLDialogElement>).showModal; });
      await card();
      expect(await page.run(() => document.querySelector('.larger'))).toBeNull();
      await page.click({ selector: '.backup-card > img' });
      expect(await isOpen()).toBe(false);
      expect(page.errors).toEqual([]);
    });
  });

  it('keeps the main action in one full-width block at the end of the first two steps', async () => {
    await open('recipient', 390, 844);
    for (const screen of ['welcome', 'backup-saved', 'kiosk-welcome']) {
      await show(screen);
      const seen = await page.run(() => {
        const box = document.querySelector('.primary')!.getBoundingClientRect();
        return { left: box.left, right: box.right, end: Math.round(box.bottom + scrollY - document.documentElement.scrollHeight), height: box.height };
      });
      expect(seen, screen).toMatchObject({ left: 0, right: 390, end: 0 });
      expect(seen.height, screen).toBeGreaterThan(120);
    }
  });
});

describe('the organisation panel', () => {
  // What a first-time visitor needs on each step, and the one thing to press there.
  const STEPS: Record<string, { button: string | null; also: string[] }> = {
    start: { button: '#setup-start', also: ['#start-title'] },
    // Nobody has registered yet: whoever tries it needs no second phone. Then the camera comes first.
    register: { button: '#practice-open', also: ['.phone-qr', '#register-title', '.phone-pictures', '#scan-start'] },
    'register-setup': { button: '#practice-open', also: ['.phone-qr', '#register-title', '.setup-progress', '#scan-start'] },
    'register-camera-refused': { button: '#practice-open', also: ['.phone-qr', '#register-title', '#scan-start'] },
    'register-again': { button: '#scan-start', also: ['.phone-qr', '#register-title', '.phone-pictures', '#practice-open'] },
    // Phones on the kiosk's network register by themselves: there is nothing to press.
    'register-kiosk': { button: null, also: ['.phone-qr', '#register-title', '.arrives', '#scan-start', '#practice-open'] },
    practice: { button: null, also: ['#register-title', '.practice-phone iframe'] },
    'practice-owed': { button: '#go-pay', also: ['#register-title', '.practice-phone iframe'] },
    'practice-registered': { button: '#practice-new', also: ['#register-title', '#real-phone', '.practice-phone iframe'] },
    'approve-one': { button: '[id^="attest-"]', also: ['.ask-code .code', '[id^="ref-"]', '.signed-short'] },
    'approve-practice': { button: '[id^="attest-"]', also: ['.ask-code .code', '[id^="ref-"]', '.practice-phone iframe'] },
    'approve-none': { button: '#go-pay', also: ['#approve-title'] },
    'pay-none': { button: '#go-register', also: ['#pay-title'] },
    'pay-one': { button: '#send-selected', also: ['[id^="sel-"]', '#default-amount', '#see-compare'] },
    'pay-own': { button: '#send-selected', also: ['.own-amount:not([hidden])', '#default-amount'] },
    'pay-practice': { button: '#send-selected', also: ['[id^="sel-"]', '#default-amount', '.practice-phone iframe'] },
    paid: { button: '#next-person', also: ['#pay-title', '.paid-sum', '.paid-on-phone', '[id^="pay-G"]'] },
    'paid-practice': { button: '#next-person', also: ['#pay-title', '.paid-sum', '.paid-on-phone', '.app-itself', '#real-phone', '.practice-phone iframe'] },
    'compare-ready': { button: '#compare-today', also: ['#compare-title', '#compare-farfield'] },
    'compare-refused': { button: '#compare-farfield', also: ['#compare-title', '.verdict'] },
    'compare-paid': { button: '#compare-back', also: ['.compare-farfield .verdict'] },
  };

  it.each([[1280, 720], [1366, 650], [1440, 810], [1536, 730], [1920, 950]])('shows every step whole in a window of %i×%i, with one thing to press and one pointer at it', async (width, height) => {
    await open('org', width, height);
    for (const [screen, { button, also }] of Object.entries(STEPS)) {
      await show(screen);
      const seen = await page.run((list) => ({
        outside: list.filter((selector) => {
          const box = document.querySelector(selector)?.getBoundingClientRect();
          return !box || box.width === 0 || box.top < 0 || box.left < 0 || box.bottom > innerHeight || box.right > innerWidth;
        }),
        buttons: [...document.querySelectorAll('.primary:not(:disabled)')].map((e) => e.id),
        yellow: [...document.querySelectorAll('button')].filter((e) => getComputedStyle(e).backgroundColor === 'rgb(245, 186, 77)').map((e) => e.id),
      }), [...also, ...(button ? [button] : [])]);
      expect(seen.outside, `${screen}: not in the window`).toEqual([]);
      expect(seen.buttons, screen).toHaveLength(button ? 1 : 0);
      expect(seen.yellow, screen).toEqual(seen.buttons);

      const pointer = () => page.run((selector) => {
        const seen = document.querySelectorAll('.press-pointer.seen');
        const target = selector ? document.querySelector(selector)!.getBoundingClientRect() : undefined;
        const tip = seen[0]?.querySelector('i')?.getBoundingClientRect();
        const [x, y] = tip ? [tip.left + tip.width / 2, tip.top + tip.height / 2] : [0, 0];
        return { count: seen.length, at: !!target && x >= target.left - 1 && x <= target.right + 1 && y >= target.top - 1 && y <= target.bottom + 1 };
      }, button);
      if (button) await until(async () => (await pointer()).at, `${screen}: the pointer at the button`);
      expect(await pointer(), screen).toEqual({ count: button ? 1 : 0, at: !!button });
    }
  });

  it('points at nothing while a question about deleting is open', async () => {
    await open('org', 1440, 810);
    await show('register-reset');
    expect(await page.run(() => [document.querySelectorAll('.primary').length, document.querySelectorAll('.press-pointer.seen').length])).toEqual([0, 0]);
  });

  it('puts the first action in the first window of a phone', async () => {
    await open('org', 390, 844);
    for (const screen of ['start', 'register', 'register-setup', 'register-again', 'approve-one', 'pay-one', 'paid', 'compare-ready']) {
      await show(screen);
      expect(await page.run(() => document.querySelector('.primary:not(:disabled)')!.getBoundingClientRect().bottom), screen).toBeLessThanOrEqual(844);
    }
  });

  it('keeps the practice phone beside the work, and under it where the window is narrow', async () => {
    const boxes = () => page.run(() => {
      const [phone, sheet] = ['.practice-phone', '.panel-sheet'].map((selector) => document.querySelector(selector)!.getBoundingClientRect());
      return { beside: phone!.left >= sheet!.right, under: phone!.top >= sheet!.bottom, wide: phone!.width };
    });
    for (const width of [1100, 1440, 1920]) {
      await open('org', width, 810);
      await show('approve-practice');
      expect(await boxes(), String(width)).toMatchObject({ beside: true, under: false, wide: 412 });
    }
    await open('org', 390, 844);
    await show('practice');
    expect(await boxes()).toMatchObject({ beside: false, under: true, wide: 390 });
  });

  it.each([[1280, 720], [1366, 650], [1440, 810], [1536, 730], [1920, 950]])('puts the practice phone in the middle, right beside the title, while it is its turn (%i×%i)', async (width, height) => {
    await open('org', width, height);
    const seen = () => page.run(() => {
      const box = (selector: string) => {
        const { left, right, top, bottom, width, height } = document.querySelector(selector)!.getBoundingClientRect();
        return { left, right, top, bottom, width, height };
      };
      const words = document.createRange();
      words.selectNodeContents(document.querySelector('.panel-sheet h2')!);
      const frame = document.querySelector('iframe')!;
      const button = frame.contentDocument?.querySelector('.primary')?.getBoundingClientRect();
      return { phone: box('.practice-phone iframe'), title: words.getBoundingClientRect().right, foot: button?.bottom, inside: frame.clientHeight, page: document.documentElement.clientWidth };
    });
    for (const screen of ['practice', 'practice-setup']) {
      await show(screen);
      await until(async () => (await seen()).foot, 'the page in the phone');
      const { phone, title, page: wide } = await seen();
      expect(phone.width, screen).toBeGreaterThanOrEqual(420);
      expect(phone.height / phone.width, `${screen}: the shape of a phone`).toBeGreaterThan(1.25);
      expect(phone.bottom, screen).toBeLessThanOrEqual(height);
      expect(Math.abs((phone.left + phone.right) / 2 - wide / 2), `${screen}: in the middle`).toBeLessThan(width * 0.06);
      expect(phone.left - title, `${screen}: beside the title`).toBeGreaterThan(16);
      expect(phone.left - title, `${screen}: beside the title`).toBeLessThan(width * 0.16);
    }
    for (const screen of ['practice-welcome', 'practice-backup', 'practice-registration']) {
      await page.run(async (name) => { (await document.querySelector('iframe')!.contentWindow!.gallery).show(name); }, screen);
      // The card is written out until its picture is painted.
      await until(() => page.run(() => {
        const inside = document.querySelector('iframe')!.contentDocument!;
        return !inside.querySelector('.backup-card') || !!inside.querySelector<HTMLImageElement>('.backup-card > img')?.naturalWidth;
      }), 'the backup card');
      const { foot, inside } = await seen();
      expect(foot, `${screen}: its button without scrolling`).toBeLessThanOrEqual(inside);
    }
    // The words over the code as wide as DejaVu Sans, the system font of many a Linux, sets them: 16.7 times their size.
    await page.run(() => {
      const digits = document.querySelector('iframe')!.contentDocument!.querySelector<HTMLElement>('.address-code')!;
      const words = document.createRange();
      words.selectNodeContents(digits.firstChild!);
      digits.style.whiteSpace = 'nowrap';
      const spare = parseFloat(getComputedStyle(digits).fontSize) * 16.7 - words.getBoundingClientRect().width;
      digits.style.letterSpacing = `${spare / words.toString().length}px`;
      digits.style.whiteSpace = '';
    });
    const { foot, inside } = await seen();
    expect(foot, 'the button under the widest words').toBeLessThanOrEqual(inside);
    // With somebody already registered in it, or a setup that stopped, a button of the panel is next.
    for (const screen of ['practice-registered', 'practice-stopped']) {
      await show(screen);
      await until(async () => (await seen()).inside && page.run(() => document.querySelector('iframe')!.contentDocument?.documentElement?.classList.contains('hushed')), `${screen}: a phone that points at nothing`);
      expect((await seen()).phone.left, screen).toBeGreaterThan(width / 2);
    }
  });

  it.each([[1024, 768], [1280, 720], [1366, 650], [1440, 810], [1536, 730]])('shows the whole button of the practice phone in all 18 languages (%i×%i)', async (width, height) => {
    await open('org', width, height);
    await show('practice');
    await until(() => page.run(() => !!document.querySelector('iframe')?.contentDocument?.querySelector('.primary')), 'the page in the phone');
    const wrong: string[] = [];
    for (const language of LANGUAGES) for (const screen of ['practice-welcome', 'practice-backup', 'practice-registration']) {
      await page.run(async (name, code) => {
        const view = document.querySelector('iframe')!.contentWindow!;
        (await view.gallery).show(name, code as never);
        await view.document.fonts.ready;
      }, screen, language);
      await until(() => page.run(() => {
        const inside = document.querySelector('iframe')!.contentDocument!;
        return !inside.querySelector('.backup-card') || !!inside.querySelector<HTMLImageElement>('.backup-card > img')?.naturalWidth;
      }), 'the backup card');
      const { below, cut } = await page.run(async () => {
        // The screen is fitted in the frame after the picture came.
        for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
        const frame = document.querySelector('iframe')!;
        const button = frame.contentDocument!.querySelector<HTMLElement>('.primary')!;
        const words = frame.contentDocument!.createRange();
        words.selectNodeContents(button);
        const [text, box] = [words.getBoundingClientRect(), button.getBoundingClientRect()];
        return { below: Math.round(box.bottom - frame.clientHeight), cut: Math.round(Math.max(box.top - text.top, text.bottom - box.bottom, text.right - box.right, box.left - text.left)) };
      });
      if (below > 0) wrong.push(`${language} ${screen}: ${below} px under the edge`);
      if (cut > 0) wrong.push(`${language} ${screen}: ${cut} px of its words cut off`);
    }
    expect(wrong).toEqual([]);
  });

  it('keeps the pointer’s words off the phone and off every other text', async () => {
    const touched = () => page.run(() => {
      const label = document.querySelector('.press-pointer.seen b')?.getBoundingClientRect();
      if (!label) return ['no pointer'];
      const meets = (b: DOMRect) => b.width > 0 && b.left < label.right && b.right > label.left && b.top < label.bottom && b.bottom > label.top;
      const found = [...document.querySelectorAll('.practice-phone, button, input, select')].filter((e) => e.checkVisibility() && meets(e.getBoundingClientRect())).map((e) => e.id || e.className);
      const walk = document.createTreeWalker(document.querySelector('.app')!, NodeFilter.SHOW_TEXT);
      while (walk.nextNode()) {
        const range = document.createRange();
        range.selectNodeContents(walk.currentNode);
        if (walk.currentNode.textContent!.trim() && walk.currentNode.parentElement!.checkVisibility() && [...range.getClientRects()].some(meets)) found.push(walk.currentNode.textContent!);
      }
      if (label.left < 0 || label.right > innerWidth || label.bottom > innerHeight) found.push('outside the window');
      return found;
    });
    const wrong: Record<string, string[]> = {};
    for (const [width, height] of [[1280, 720], [1366, 768], [1440, 810], [1536, 730], [1680, 900], [1920, 950], [390, 844]] as const) {
      await open('org', width, height);
      for (const screen of ['register', 'approve-one', 'approve-practice', 'pay-one', 'pay-practice', 'pay-three', 'paid', 'paid-practice', 'compare-ready', 'compare-paid']) {
        await show(screen);
        await page.run(() => document.querySelector('.primary:not(:disabled)')!.scrollIntoView({ block: 'nearest' }));
        await until(async () => !(await touched()).includes('no pointer'), `${screen}: the pointer`);
        await until(async () => !(await touched()).length, 'a free place', 1_000).catch(() => undefined);
        const found = await touched();
        if (found.length) wrong[`${screen} ${width}`] = found;
      }
    }
    expect(wrong).toEqual({});
  });

  it.each([[1001, 768], [1024, 768], [1100, 768], [1180, 800], [1280, 720], [1440, 900]])('keeps the sum clear of the button beside it (%i×%i)', async (width, height) => {
    await open('org', width, height);
    for (const screen of ['paid', 'paid-practice', 'paid-waiting', 'paid-waiting-practice']) {
      await show(screen);
      const gap = await page.run(() => {
        const words = document.createRange();
        words.selectNodeContents(document.querySelector('.paid-sum')!);
        const [sum, button] = [words.getBoundingClientRect(), document.querySelector('#next-person')!.getBoundingClientRect()];
        return button.top >= sum.bottom ? 999 : button.left - sum.right;
      });
      expect(gap, screen).toBeGreaterThanOrEqual(20);
    }
  });

  it('says that this was the app right over the two ways on, larger than what stands beside it', async () => {
    for (const [width, height] of [[1280, 720], [1536, 730], [1920, 960], [390, 844], [360, 640]] as const) {
      await open('org', width, height);
      await show('paid-practice');
      const seen = await page.run(() => {
        const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
        const size = (selector: string) => parseFloat(getComputedStyle(document.querySelector(selector)!).fontSize);
        const [line, next, real] = ['.app-itself', '#next-person', '#real-phone'].map(box) as [DOMRect, DOMRect, DOMRect];
        return {
          larger: size('.app-itself') / size('.paid-on-phone'), over: next.top - line.bottom, apart: real.top - next.bottom,
          edges: [Math.round(line.left - next.left), Math.round(real.left - next.left), Math.round(real.right - next.right)], start: line.top,
        };
      });
      expect(seen.larger, String(width)).toBeGreaterThanOrEqual(1.4);
      expect(seen.over, String(width)).toBeGreaterThanOrEqual(8);
      expect(seen.over, String(width)).toBeLessThanOrEqual(24);
      expect(seen.apart, String(width)).toBeGreaterThanOrEqual(8);
      expect(seen.apart, String(width)).toBeLessThanOrEqual(24);
      expect(seen.edges, String(width)).toEqual([0, 0, 0]);
      expect(seen.start, `${width}: read without scrolling`).toBeLessThan(height * 0.62);
    }
  });

  it.each(['paid', 'paid-practice'])('keeps everything beside the payment under one “Details” (%s)', async (screen) => {
    await open('org', 1536, 730);
    await show(screen);
    const seen = await page.run(() => {
      const sheet = document.querySelector('.panel-sheet')!;
      const drawn = [...sheet.querySelectorAll('summary')].filter((e) => e.checkVisibility()).map((e) => e.textContent);
      const box = sheet.querySelector<HTMLDetailsElement>('#pay-details')!;
      const outside = [...sheet.querySelectorAll('button, a, p')].filter((e) => !box.contains(e)).map((e) => e.textContent!.trim());
      return { drawn, inside: box.textContent!, outside: outside.join(' | '), foot: box.getBoundingClientRect().bottom };
    });
    expect(seen.drawn).toEqual([panelCopy.details]);
    for (const text of [panelCopy.countersTitle, panelCopy.rolesNote, panelCopy.sharedNote, panelCopy.compareLink, panelCopy.unbind, ...(screen === 'paid' ? [panelCopy.resultsTitle, '1 account opened'] : [])]) {
      expect(seen.inside, text).toContain(text);
      expect(seen.outside, text).not.toContain(text);
    }
    expect(seen.foot, 'the whole screen in one look').toBeLessThanOrEqual(730);
  });

  it('keeps the words of the yellow button on one line on a computer', async () => {
    const broken: string[] = [];
    for (const [width, height] of [[1024, 768], [1180, 800], [1241, 720], [1280, 720], [1366, 650], [1440, 810], [1536, 730], [1680, 900], [1920, 950]] as const) {
      await open('org', width, height);
      for (const screen of ['start', 'register', 'register-again', 'approve-one', 'approve-practice', 'pay-one', 'pay-practice', 'pay-three', 'paid', 'paid-practice']) {
        await show(screen);
        const lines = await page.run(() => {
          const range = document.createRange();
          range.selectNodeContents(document.querySelector('.primary')!);
          return new Set([...range.getClientRects()].map((line) => Math.round(line.top))).size;
        });
        if (lines !== 1) broken.push(`${screen} ${width}: ${lines} lines`);
      }
    }
    expect(broken.join('\n')).toBe('');
  });

  it('never cuts an amount of money, whatever stands beside it', async () => {
    const cut: string[] = [];
    for (const width of [360, 390, 768, 1001, 1024, 1100, 1180, 1280, 1366, 1440, 1920]) {
      await open('org', width, 810);
      for (const screen of ['pay-one', 'pay-practice', 'pay-three', 'paid', 'paid-practice']) {
        await show(screen);
        for (const amount of ['37.42', '250', '118.75', '249.1234567']) {
          cut.push(...await page.run((text) => [...document.querySelectorAll<HTMLInputElement>('#default-amount, [id^="tranche-"]')].flatMap((input) => {
            input.value = text;
            input.dispatchEvent(new Event('input', { bubbles: true }));
            return input.scrollWidth > input.clientWidth ? [`${input.id.slice(0, 14)} ${text}: ${input.scrollWidth} in ${input.clientWidth}`] : [];
          }), amount).then((list) => list.map((line) => `${screen} ${width}: ${line}`)));
        }
      }
    }
    expect(cut.join('\n')).toBe('');
  });

  it('shows one registration whole on a laptop: the code, what was signed and the button', async () => {
    await open('org', 1440, 900);
    await show('approve-one');
    const seen = await page.run(() => {
      const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      return { code: box('.ask-code .code').height, apart: box('.attest').left - box('.ask-code').right, signed: box('.signed-short').bottom, end: box('[id^="attest-"]').bottom };
    });
    expect(seen.code).toBeGreaterThan(150);
    expect(seen.apart).toBeGreaterThan(0);
    expect(Math.max(seen.signed, seen.end)).toBeLessThanOrEqual(900);
  });

  it('names the two outcomes of the comparison only when each is known', async () => {
    await open('org', 1440, 900);
    const words = async (screen: string) => {
      await show(screen);
      return page.run(() => [...document.querySelectorAll('.compare .verdict')].map((e) => e.textContent));
    };
    expect(await words('compare-ready')).toEqual([]);
    expect(await words('compare-unknown')).toEqual([]);
    expect(await words('compare-refused')).toEqual(['Refused']);
    expect(await words('compare-working')).toEqual(['Refused']);
    expect(await words('compare-paid')).toEqual(['Refused', 'Paid']);
  });
});

it.each<[Name, string, readonly string[]]>([
  ['org', 'start', ['#setup-start']],
  ['org', 'register', ['#step-register', '#step-approve', '#step-pay', '.phone-address', '#scan-start', '#practice-open', '#paste-token', '#open-recipient']],
  ['org', 'approve-one', ['.ask-code .code', '[id^="attest-G"]', '[id^="card-G"]', '[id^="ref-G"]', '.claim-hash', '#raw-token']],
  ['org', 'register-kiosk', ['.phone-address figcaption']],
  ['org', 'approve-none', ['#approved li']],
  ['org', 'pay-one', ['#default-amount', '[id^="sel-G"]', '[id^="amt-G"]', '#send-selected', '#see-compare', '#open-compare']],
  ['org', 'compare-ready', ['#compare', '#compare-today', '#compare-farfield', '.compare-cards > :last-child']],
  ['org', 'compare-paid', ['.outcome', '.effects']],
  ['org', 'paid', ['.paid', '[id^="pay-G"]', '[id^="tranche-G"]']],
  ['recipient', 'backup', ['.backup-card > img', '.confirm-check']],
  ['recipient', 'registration', ['.address-code strong']],
  ['recipient', 'account', ['.account-balance']],
])('%s.html keeps the names other scripts hold on to: %s', async (name, screen, selectors) => {
  await open(name);
  await show(screen);
  // The backup card's picture is drawn a moment after the card.
  if (screen === 'backup') await until(() => page.run(() => document.querySelector('.backup-card > img') !== null), 'the picture of the backup card');
  expect(await page.run((list) => list.filter((selector) => !document.querySelector(selector)), selectors)).toEqual([]);
});

it.each(['org-broken', 'recipient-broken', 'org-loading', 'recipient-loading'])('%s.html is a page and not text in a corner', async (name) => {
  await open(name, 390);
  const seen = await page.run(() => {
    const range = document.createRange();
    range.selectNodeContents(document.querySelector('main')!);
    const box = range.getBoundingClientRect();
    return { left: box.left, top: box.top, size: parseFloat(getComputedStyle(document.querySelector('main p') ?? document.querySelector('main')!).fontSize) };
  });
  expect(seen.left).toBeGreaterThanOrEqual(12);
  expect(seen.top).toBeGreaterThanOrEqual(12);
  expect(seen.size).toBeGreaterThanOrEqual(14);
  expect(await page.run(audit, 44)).toEqual([]);
});

describe('a recording of these screens', () => {
  // The run is recorded again when the pages change. The landing page has to read the same facts from it.
  it('tells the landing page what it needs to know', async () => {
    const [plain, paid] = ['94c6446a1dfc748b4ceca2aa5ba336e1609f044eeca6f3112f60b3f77c344237', '09bfa983596b8206b4245c637a7a878634ae391b4a33e0d9bb2358f83c594656'];
    const address = keypairFromMnemonic('abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about').publicKey();
    const steps: RecordedStep[] = [];
    const keep = async (of: RecordedStep['page'], name: string, transactions: RecordedStep['transactions'] = []) => {
      await open(of === 'panel' ? 'org' : 'recipient', of === 'panel' ? 1440 : 390);
      await show(name);
      steps.push({ page: of, title: name, text: '', html: (await page.run(screen)).html, transactions });
    };
    await keep('recipient', 'welcome');
    await keep('recipient', 'registration');
    await keep('panel', 'approve-one');
    await keep('panel', 'compare-refused', [{ hash: plain!, label: 'Plain payment' }]);
    await keep('panel', 'compare-paid', [{ hash: paid!, label: 'Opening and first payment' }]);
    await keep('recipient', 'account');
    const run: RecordedRun = { recordedAt: '2026-12-22T13:00:00Z', site: origin, contract: '', styles: { panel: '', recipient: '' }, steps };
    const facts = (recorded: RecordedRun) => storyFacts(recorded, (hash) => ({
      ledger: 1, closedAt: '2026-12-22T12:52:02Z', successful: hash === paid, feeStroops: 300_000, resultCode: hash === paid ? 'txSuccess' : 'paymentNoDestination',
      payments: hash === paid ? [{ to: address, amount: '37.4200000' }] : [],
    }));

    expect(facts(run)).toMatchObject({
      address, code: addressCode(address), programme: 'HH-0001', amount: '37.42', allowance: '0.1', receivedAt: '2026-12-22T12:52:02Z',
      token: expect.stringMatching(/^FF1\.[A-Z2-7]{232}$/), claimHash: expect.stringMatching(/^[0-9a-f]{8}…[0-9a-f]{8}$/), received: expect.stringMatching(/^12\/22\/2026, /),
      effects: ['Account created', 'USDC trustline created', '37.42 USDC credited'], refused: { hash: plain, result: 'op_no_destination' }, paid: { hash: paid },
    });
    // A screen that no longer shows a fact still stops the build.
    for (const [name, what] of [['address-code', 'code on the phone'], ['ask-code', 'code on the panel'], ['claim-hash', 'claim hash'], ['outcome failed', 'result'], ['account-balance', 'amount'], ['spendable', 'fee allowance'], ['effects', 'result']] as const) {
      const changed = { ...run, steps: steps.map((step) => ({ ...step, html: step.html.replaceAll(`class="${name}"`, 'class="other"') })) };
      expect(() => facts(changed), name).toThrow(what);
    }
  });
});
