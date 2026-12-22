/**
 * How every screen of the panel and of the recipient page looks in a real browser: nothing wider than the
 * window, controls a finger can hit, readable colours, a visible focus, embedded fonts and right-to-left pages.
 * The screens come from `gallery-page.ts`; nothing here touches the network.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { direction } from '../../src/recipient/language';
import { strings, type Language } from '../../src/recipient/strings';
import { launch, until, type Browser, type Page } from './chrome';
import { galleryHtml, pageHtml } from './gallery';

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

/** What is wrong with the screen as drawn. Every control is at least `target` pixels wide and high. */
function audit(target: number): string[] {
  const problems: string[] = [];
  const view = document.documentElement;
  const name = (e: Element) => `<${e.tagName.toLowerCase()}${e.id && ` id="${e.id.replace(/-G[A-Z2-7]{55}/, '-…')}"`}${e.className && ` class="${String(e.className)}"`}> ${(e.textContent ?? '').trim().slice(0, 28)}`;
  const drawn = (e: Element) => {
    const box = e.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && !e.closest('.visually-hidden') && getComputedStyle(e).visibility !== 'hidden';
  };
  const everything = [...document.body.querySelectorAll<HTMLElement>('*')].filter(drawn);

  if (view.scrollWidth > view.clientWidth) problems.push(`the page is ${view.scrollWidth - view.clientWidth}px wider than the window`);
  for (const e of everything) {
    const box = e.getBoundingClientRect();
    if (e.closest('.table-scroll') && !e.classList.contains('table-scroll')) continue;
    if (box.right > view.clientWidth + 1 || box.left < -1) problems.push(`outside the window: ${name(e)}`);
    const { overflowX, display } = getComputedStyle(e);
    if (overflowX !== 'visible' && display !== 'inline' && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName) && !e.classList.contains('table-scroll')
      && e.scrollWidth > e.clientWidth + 1) problems.push(`cut off: ${name(e)}`);
  }

  for (const e of everything) {
    if (!e.matches('a[href], button, input, select, summary, textarea')) continue;
    // A press on its label reaches a check box or the file button as well.
    const box = ((e as HTMLInputElement).type === 'checkbox' ? e.closest('label') ?? e : e).getBoundingClientRect();
    if (box.width < target || box.height < target) problems.push(`a target of ${Math.round(box.width)}×${Math.round(box.height)}: ${name(e)}`);
  }

  const pixel = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  const seen = new Map<string, number[]>();
  const channels = (color: string): number[] => {
    if (!seen.has(color)) {
      pixel.clearRect(0, 0, 1, 1);
      pixel.fillStyle = color;
      pixel.fillRect(0, 0, 1, 1);
      seen.set(color, [...pixel.getImageData(0, 0, 1, 1).data]);
    }
    return seen.get(color)!;
  };
  const light = (color: string) => {
    const [r, g, b] = channels(color).map((value) => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const ground = (e: Element | null): string => {
    for (let at = e; at; at = at.parentElement) {
      const { backgroundColor } = getComputedStyle(at);
      if (channels(backgroundColor)[3] === 255) return backgroundColor;
    }
    return 'rgb(255, 255, 255)';
  };
  for (const e of everything) {
    const speaks = [...e.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim()) || /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName);
    if (!speaks || (e as HTMLInputElement).type === 'checkbox') continue;
    const [a, b] = [light(getComputedStyle(e).color), light(ground(e))].sort((x, y) => y - x);
    const contrast = (a! + 0.05) / (b! + 0.05);
    if (contrast < 4.5) problems.push(`contrast ${contrast.toFixed(2)}: ${name(e)}`);
  }

  for (const e of document.querySelectorAll('[hidden]')) if (e.getClientRects().length) problems.push(`hidden but drawn: ${name(e)}`);
  for (const e of everything) {
    if (e.matches('.field-error, .notice, [role="alert"], [role="status"]') && !e.innerText.trim() && e.offsetHeight > 0) problems.push(`an empty box: ${name(e)}`);
  }
  return [...new Set(problems)];
}

const check = async (list: readonly string[], target: number, label: string, language?: Language) => {
  const found: Record<string, string[]> = {};
  for (const screen of list) {
    await show(screen, language);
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

/** The focused control and whether its ring can be told from what is around it, or null when the focus has left the page. */
function ring(): { control: string; visible: boolean } | null {
  const e = document.activeElement;
  if (!e || e === document.body) return null;
  const style = getComputedStyle(e);
  const pixel = document.createElement('canvas').getContext('2d')!;
  const light = (color: string) => {
    pixel.fillStyle = color;
    pixel.fillRect(0, 0, 1, 1);
    const [r, g, b] = [...pixel.getImageData(0, 0, 1, 1).data].map((value) => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const inside = parseFloat(style.outlineOffset) < 0;
  let ground = 'rgb(255, 255, 255)';
  for (let at = inside ? e : e.parentElement; at; at = at.parentElement) {
    const { backgroundColor } = getComputedStyle(at);
    if (!/, 0\)$|transparent/.test(backgroundColor)) { ground = backgroundColor; break; }
  }
  const colors = [
    ...(style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) >= 3 ? [style.outlineColor] : []),
    ...(style.boxShadow.match(/(?:rgba?|oklab|oklch|color)\([^)]*\)/g) ?? []),
  ];
  const visible = colors.some((color) => {
    const [a, b] = [light(color), light(ground)].sort((x, y) => y - x);
    return (a! + 0.05) / (b! + 0.05) >= 3;
  });
  const all = [...document.querySelectorAll('*')];
  return { control: `${all.indexOf(e)} ${e.tagName.toLowerCase()} ${(e.id || e.className || (e.textContent ?? '')).slice(0, 40)}`, visible };
}

describe('the keyboard', () => {
  it.each<[Name, number]>([['org', 1440], ['recipient', 390]])('reaches every control of %s.html and shows where it is', async (name, width) => {
    await open(name, width);
    for (const screen of await screens()) {
      await show(screen);
      const controls = await page.run(() => {
        (document.activeElement as HTMLElement | null)?.blur();
        scrollTo(0, 0);
        return [...document.querySelectorAll<HTMLElement>('a[href], button:enabled, input:enabled, select:enabled, textarea:enabled, summary')]
          .filter((e) => e.getClientRects().length > 0 && (e.tagName === 'SUMMARY' || !e.closest('details:not([open])'))).length;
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
          inside: qr.left >= main.left && qr.right <= main.right, way: way.left === main.left && way.right === main.right,
        };
      }, strings[language].sendToPanel);
      expect(seen, language).toMatchObject({ qr: 540, apart: true, inside: true, way: true });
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
          code: getComputedStyle(code).direction, digits: code.textContent, ridge: getComputedStyle(document.querySelector('.progress')!).transform,
        };
      });
      expect(seen, language).toMatchObject(rtl ? { page: 'rtl', language: 'left', name: 'right', walked: 'right', ridge: 'matrix(-1, 0, 0, 1, 0, 0)' } : { page: 'ltr', language: 'right', name: 'left', walked: 'left', ridge: 'none' });
      expect(seen, language).toMatchObject({ code: 'ltr', digits: '4997' });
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
  it('shows one registration whole on a laptop: the code, what was signed and the button', async () => {
    await open('org', 1440, 900);
    await show('officer-one');
    const seen = await page.run(() => {
      const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      return { code: box('.ask-code .code').height, signed: box('.inspector').left - box('.ask-code').right, end: box('[id^="attest-"]').bottom };
    });
    expect(seen.code).toBeGreaterThan(150);
    expect(seen.signed).toBeGreaterThan(0);
    expect(seen.end).toBeLessThanOrEqual(900);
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
  ['org', 'setup', ['#setup-start', '.demo-guide', '.guide-current', '#guide-go']],
  ['org', 'officer-one', ['#tab-manager', '#tab-officer', '.officer', '.phone-registration', '.ask-code .code', '[id^="attest-G"]', '[id^="card-G"]', '[id^="ref-G"]', '#guide-go']],
  ['org', 'officer-kiosk', ['.phone-registration figcaption']],
  ['org', 'officer-attested', ['.officer > ul.plain li']],
  ['org', 'manager-one', ['#default-amount', '#apply-default', '[id^="sel-G"]', '#send-selected', '#compare', '#compare-today', '#compare-farfield', '.compare-cards > :last-child', '.paid']],
  ['org', 'compare-paid', ['.outcome', '[id^="pay-G"]']],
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
