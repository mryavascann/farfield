import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { siteCsp } from '../scripts/build-site';
import { bundlePage, inlineStyles, ROOT } from '../scripts/lib/page';
import { contentSecurityPolicy } from '../server/kiosk-server';
import { testnetConnectSources } from '../src/core/network';
import { strings, type Language } from '../src/recipient/strings';
import { siteIndexCsp } from '../src/site/page';
import { recordedPolicy } from '../src/site/recorded';

const read = (name: string) => readFileSync(resolve(ROOT, name), 'utf8');
const FONTS = readdirSync(resolve(ROOT, 'src/fonts'));

describe('content security policy', () => {
  const services = testnetConnectSources();
  const testnet = `'self' ${services.join(' ')}`;
  it.each<[string, string, string | undefined, string?]>([
    ['the landing page', siteIndexCsp(), undefined],
    ['the recorded run', recordedPolicy(), undefined],
    ['the hosted panel', siteCsp({ frames: true }), testnet, "'self'"],
    ['the hosted recipient page', siteCsp({ installable: true }), testnet],
    ['the laptop’s pages on the local network', contentSecurityPolicy(false, services), "'self'"],
    ['the laptop’s pages on itself', contentSecurityPolicy(true, services), testnet],
  ])('gives %s its embedded fonts and nothing else', (_page, policy, connect, frames) => {
    const directives = Object.fromEntries(policy.split('; ').map((directive) => {
      const [name, ...sources] = directive.split(' ');
      return [name!, sources.join(' ')];
    }));
    expect(directives).toMatchObject({ 'default-src': "'none'", 'script-src': "'unsafe-inline'", 'style-src': "'unsafe-inline'", 'font-src': 'data:' });
    expect(directives['connect-src']).toBe(connect);
    expect(directives['frame-src']).toBe(frames);
  });

  it('lets only the site itself hold any of the hosted pages', () => {
    const { headers } = JSON.parse(read('vercel.json')) as { headers: { source: string; headers: { key: string; value: string }[] }[] };
    const framing = headers.filter((rule) => rule.headers.some(({ key }) => /frame|security-policy/i.test(key)));
    expect(framing.map(({ source }) => source)).toEqual(['/(.*)']);
    expect(framing[0]!.headers).toEqual(expect.arrayContaining([
      { key: 'Content-Security-Policy', value: "frame-ancestors 'self'" }, { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
    ]));
  });
});

describe.each(['org', 'recipient'] as const)('the %s page', (name) => {
  let html: string;
  let styles: string;
  beforeAll(async () => {
    html = await bundlePage(`src/${name}`);
    styles = /<style>([\s\S]*?)<\/style>/.exec(html)![1]!;
  });

  it('carries its fonts and loads nothing from outside', () => {
    expect(styles.match(/@font-face/g)).toHaveLength(name === 'org' ? 3 : 1);
    const urls = [...styles.matchAll(/url\(["']?([^"')]+)/g)].map((match) => match[1]!);
    expect(urls.filter((url) => !url.startsWith('data:'))).toEqual([]);
    // A WOFF2 file starts with "wOF2".
    expect(urls.filter((url) => url.startsWith('data:font/woff2;base64,d09GMg'))).toHaveLength(name === 'org' ? 3 : 1);
    expect(styles).not.toContain('@import');
  });

  it('says where its fonts come from', () => {
    expect(styles).toContain('SIL Open Font License');
    expect(styles).toContain('docs/FONTS.md');
  });
});

describe('the styles of the site’s own pages', () => {
  it('carry their fonts and pictures and say where the fonts come from', async () => {
    const styles = (await Promise.all(['base', 'common', 'styles', 'details', 'recorded'].map((name) => inlineStyles(resolve(ROOT, `src/site/${name}.css`))))).join('\n');
    const urls = [...styles.matchAll(/url\(["']?([^"')]+)/g)].map((match) => match[1]!);
    expect(urls.filter((url) => url.startsWith('data:font/woff2;base64,d09GMg'))).toHaveLength(4);
    // The two outlines of the mountains; a WebP file starts with "RIFF".
    expect(urls.filter((url) => url.startsWith('data:image/webp;base64,UklGR'))).toHaveLength(2);
    expect(urls).toHaveLength(6);
    expect(styles).toContain('SIL Open Font License');
    expect(styles).toContain('docs/FONTS.md');
  });

  it('style nothing that the page does not have', async () => {
    const source = (...names: string[]) => names.map((name) => read(`src/site/${name}`)).join('');
    const page = source('page.ts', 'visit.ts', 'html.ts', 'main.ts', 'page-script.ts');
    const details = source('details.ts', 'html.ts', 'details-page.ts', 'page-script.ts');
    const recorded = source('recorded.ts', 'recorded-page.js');
    const named = (file: string) => [...new Set(rules(read(file)).flatMap(({ selector }) => [...selector.matchAll(/[.#]([a-z][\w-]*)/gi)].map(([, name]) => name!)))];
    for (const [file, holds] of [
      ['src/site/styles.css', page], ['src/site/details.css', details], ['src/site/recorded.css', recorded], ['src/site/base.css', page], ['src/site/common.css', page + details],
    ] as const) {
      expect(named(file).filter((name) => !new RegExp(`(?<![\\w-])${name}(?![\\w-])`).test(holds)), file).toEqual([]);
    }
  });
});

it('keeps the recipient page small enough for a weak link', async () => {
  expect(Buffer.byteLength(await bundlePage('src/recipient'))).toBeLessThan(1_376_507);
});

it('publishes the licence of every embedded font', () => {
  const page = read('docs/FONTS.md');
  expect(FONTS.length).toBeGreaterThan(0);
  for (const file of FONTS) expect(page).toContain(`\`${file}\``);
  for (const line of [
    'Copyright 2020 The Archivo Project Authors (https://github.com/Omnibus-Type/Archivo)',
    'Copyright 2014 The Nunito Project Authors (https://github.com/googlefonts/nunito)',
    'SIL OPEN FONT LICENSE Version 1.1 - 26 February 2007',
    'THE FONT SOFTWARE IS PROVIDED "AS IS"',
  ]) expect(page).toContain(line);
});

/** Languages whose letters are not all in the heading font: their headings use the phone's own font. */
const PHONE_FONT: Language[] = ['uk', 'ru', 'ar', 'prs', 'ps', 'tr', 'am', 'ha', 'bn', 'my'];

describe('the heading font', () => {
  const styles = read('src/recipient/styles.css');
  const ranges = (/unicode-range:\s*([^;]+)/.exec(styles)?.[1] ?? '').split(',').map((range) => {
    const [from, to = from] = range.trim().slice(2).split('-');
    return [parseInt(from!, 16), parseInt(to!, 16)] as const;
  });
  // The tick of a status line is not a letter: every phone draws its own.
  const missing = (language: Language) => [...new Set(Object.values(strings[language]).join(''))]
    .filter((letter) => letter !== '✓' && !ranges.some(([from, to]) => letter.codePointAt(0)! >= from && letter.codePointAt(0)! <= to));

  it.each(Object.keys(strings) as Language[])('is used in %s only when it has every letter', (language) => {
    const own = PHONE_FONT.includes(language);
    expect(missing(language).length > 0).toBe(own);
    expect(new RegExp(`:lang\\(${language}\\)`).test(styles)).toBe(own);
  });
});

/** Every rule of a stylesheet with the at-rules around it. */
function rules(css: string): { around: string[]; selector: string; body: string }[] {
  const found: { around: string[]; selector: string; body: string }[] = [];
  const open: string[] = [];
  let text = '';
  for (const char of css.replace(/\/\*[\s\S]*?\*\//g, '')) {
    if (char === '{') {
      open.push(text.trim());
      text = '';
    } else if (char === '}') {
      const selector = open.pop()!;
      if (text.trim()) found.push({ around: [...open], selector, body: text });
      text = '';
    } else text += char;
  }
  return found;
}

describe.each(['src/org/styles.css', 'src/recipient/styles.css', 'src/site/base.css', 'src/site/common.css', 'src/site/styles.css', 'src/site/details.css', 'src/site/recorded.css'])('%s on an older browser', (file) => {
  const all = rules(read(file));
  const asked = ({ around }: { around: string[] }) => around.some((rule) => rule.startsWith('@supports'));
  const NEW = /\d(?:svh|dvh|lvh|cqw|cqh|cqi|cqb|cqmin|cqmax)\b|color-mix\(/;

  it('states an older value next to every newer one', () => {
    for (const rule of all.filter((item) => !asked(item))) {
      const older = new Set<string>();
      for (const declaration of rule.body.split(';')) {
        const [property, value] = [declaration.slice(0, declaration.indexOf(':')).trim(), declaration.slice(declaration.indexOf(':') + 1)];
        if (!property) continue;
        if (NEW.test(value)) expect(older, `${rule.selector} { ${declaration.trim()} }`).toContain(property);
        else older.add(property);
      }
    }
  });

  it('divides no length by a length: Safari on the iPhone knows how, and gets it wrong', () => {
    expect(read(file)).not.toMatch(/atan2?\(|\btan\(/);
  });

  it('leans on no newer selector or property', () => {
    for (const { around, selector, body } of all) {
      expect(around.join(' ') + selector).not.toMatch(/@property|@layer|@container|&/);
      if (!asked({ around })) expect(selector).not.toMatch(/:is\(|:where\(|:has\(/);
      expect(body, selector).not.toMatch(/(?:^|[;\s])(?:inset|aspect-ratio|margin-inline|padding-inline|margin-block|padding-block)\s*:/);
    }
  });
});
