import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SITE_URL } from '../src/core/brand';
import { EVIDENCE_TXS, SITE_IMAGES, siteIndexCsp, siteIndexHtml } from '../src/site/page';

const root = resolve(import.meta.dirname, '..');
const styles = readFileSync(resolve(root, 'src/site/styles.css'), 'utf8');
const script = readFileSync(resolve(root, 'src/site/main.js'), 'utf8');
const page = (repoUrl = '') => siteIndexHtml({ styles, script, repoUrl });

describe('landing page', () => {
  it('loads nothing from outside the site', () => {
    const html = page();
    expect(html).not.toMatch(/<script[^>]+src=/i);
    expect(html).not.toMatch(/<link[^>]+rel="stylesheet"/i);
    expect(html).not.toMatch(/@import|url\(\s*['"]?https?:/i);
    const sources = [...html.matchAll(/\s(?:src|srcset)="([^"]+)"/g)].flatMap((m) => m[1]!.split(',').map((part) => part.trim().split(/\s+/)[0]!));
    expect(sources.length).toBeGreaterThan(0);
    for (const src of sources) {
      expect(src).toMatch(/^img\//);
      expect(SITE_IMAGES).toContain(src.slice(4));
    }
    expect(html).toContain(`content="${siteIndexCsp()}"`);
    expect(siteIndexCsp()).toContain("img-src 'self' data:");
  });

  it('ships every listed image, small enough for the web', () => {
    for (const name of SITE_IMAGES) {
      const file = resolve(root, 'src/site/img', name);
      expect(existsSync(file), name).toBe(true);
      expect(readFileSync(file).byteLength, name).toBeLessThan(250_000);
    }
  });

  it('puts the two-tab route first, then the phone, and links the two demo pages', () => {
    const trySection = page().split('<section id="try"')[1]!.split('</section>')[0]!;
    expect(trySection).toMatch(/href="org\.html"[^>]*>\s*<span[^>]*>Organisation panel/);
    expect(trySection).toMatch(/href="recipient\.html"[^>]*>\s*<span[^>]*>Recipient page/);
    expect([...trySection.matchAll(/<h3>([^<]+)<\/h3>/g)].map(([, title]) => title)).toEqual([
      'No phone? Two tabs', 'With your phone and this site', 'Field setup, no internet at all',
    ]);
    const tabs = trySection.split('No phone? Two tabs')[1]!.split('</ol>')[0]!;
    expect(tabs.match(/<li>/g)!.length).toBeLessThanOrEqual(4);
    expect(tabs).toMatch(/Start a demo organisation[\s\S]*recipient\.html[\s\S]*Attest[\s\S]*fails? on the ledger/);
    const hosted = trySection.split('With your phone and this site')[1]!.split('</ol>')[0]!;
    expect(hosted.match(/<li>/g)).toHaveLength(4);
    expect(hosted).toMatch(/online[\s\S]*Ready offline on this phone[\s\S]*airplane mode[\s\S]*close the tab and reopen/i);
    const guide = readFileSync(resolve(root, 'docs/TRYING.md'), 'utf8');
    const phone = guide.split('## With your phone and the hosted site')[1]!.split('Follow [steps')[0]!;
    for (const steps of [hosted, phone]) {
      expect(steps).toMatch(/Continue[\s\S]*still in airplane mode[\s\S]*registration QR[\s\S]*HTTPS[\s\S]*Scan QR/i);
      expect(steps).not.toMatch(/reconnect|try again/i);
    }
    const field = trySection.split('Field setup, no internet at all')[1]!.split('</ol>')[0]!;
    expect(field.match(/<li>/g)).toHaveLength(3);
    expect(field).toMatch(/npm run kiosk[\s\S]*local Wi-Fi/);
  });

  it('keeps two routes in the README, the others in docs/TRYING.md, and every local link alive', () => {
    const readme = readFileSync(resolve(root, 'README.md'), 'utf8');
    const guide = readFileSync(resolve(root, 'docs/TRYING.md'), 'utf8');
    const section = readme.split('## Try it yourself\n')[1]!.split('\n## ')[0]!;
    expect(section.match(/^### .+$/gm)).toEqual(['### 1. Two tabs, no phone', '### 2. One command: `npm run demo`']);
    expect(section).toMatch(/four minutes/);
    expect(section).toContain('](docs/TRYING.md)');
    for (const kept of ['npm run kiosk', 'airplane mode', 'FARFIELD_KIOSK_PORT', "connect-src 'self'", 'Six phone checks', 'Send selected', 'Pay next tranche']) {
      expect(guide, kept).toContain(kept);
    }
    // Headings as GitHub links them.
    const anchors = (text: string) => [...text.matchAll(/^#+ (.+)$/gm)].map(([, title]) =>
      title!.toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replaceAll(' ', '-'));
    const files = { 'README.md': readme, 'docs/TRYING.md': guide };
    for (const [name, text] of Object.entries(files)) {
      for (const [, target] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
        if (/^https?:/.test(target!)) continue;
        const [path, anchor] = target!.split('#');
        const file = path ? resolve(root, name, '..', path) : resolve(root, name);
        expect(existsSync(file), `${name}: ${target}`).toBe(true);
        if (anchor && file.endsWith('.md')) expect(anchors(readFileSync(file, 'utf8')), `${name}: ${target}`).toContain(anchor);
      }
    }
    // The first screen offers the same routes before anything else.
    const first = readme.split('**Try it** on Stellar testnet\n')[1]!.split('\n\n')[0]!;
    for (const route of ['(#1-two-tabs-no-phone)', '`npm run demo`', '(docs/TRYING.md)']) expect(first).toContain(route);
  });

  it('hides the README and evidence links while REPO_URL is empty', () => {
    const html = page();
    expect(html).not.toContain('Instructions in the README');
    expect(html).not.toContain('#try-it-yourself');
    expect(html).not.toContain('EVIDENCE.md');
    const withRepo = page('https://example.org/farfield/');
    expect(withRepo).toContain('href="https://example.org/farfield#try-it-yourself"');
    expect(withRepo).toContain('href="https://example.org/farfield/blob/main/docs/EVIDENCE.md"');
  });

  it('labels every generated illustration and describes every image', () => {
    const html = page();
    expect(html.match(/Illustration, AI-generated/g)).toHaveLength(3);
    for (const img of html.matchAll(/<img\b[^>]*>/g)) expect(img[0]).toMatch(/alt="[^"]{20,}"/);
    expect(html).toContain('Testnet demo with fictional names.');
  });

  it('shows the hosted route, costs and scope in the right sections', () => {
    const html = page();
    const readme = readFileSync(resolve(root, 'README.md'), 'utf8');
    const intro = readme.split('\n').slice(0, 25).join('\n');
    const hero = html.split('<section id="top"')[1]!.split('</section>')[0]!;
    expect(hero).toContain('Testnet demo');
    expect(intro).toContain('on Stellar testnet');
    for (const text of [intro, hero]) {
      expect(text).not.toMatch(/no mainnet|no real funds|to be added|MoneyGram/i);
    }
    expect(SITE_URL).toBe('https://www.farfield.cash');
    expect(html).toContain(SITE_URL);
    expect(intro).toContain(SITE_URL);
    for (const path of ['/org.html', '/recipient.html']) expect(readme).toContain(SITE_URL + path);
    for (const text of [readme, html]) {
      expect(text).toContain('Roadmap');
      expect(text).toContain('≈0.17 XLM');
      expect(text).toMatch(/≈0\.00\d XLM/);
      expect(text).not.toMatch(/each checked on Horizon|were checked on Horizon|Create my aid key|beneficiary number|orbit/i);
    }
    expect(readme.split('## Mocked')[1]).toContain('MoneyGram');
    expect(html).toContain('For wallets');
    expect(page('https://example.org/repo')).toContain('docs/TOKEN-FORMAT.md');
  });

  it('uses respectful words', () => {
    const text = page().toLowerCase();
    for (const word of ['needy', 'poor', 'victim', 'helpless', 'beneficiar', 'handout', 'charity case', 'vulnerable', 'orbit']) {
      expect(text.replace(/https?:\/\/[^"\s]+/g, ''), word).not.toContain(word);
    }
  });

  it('links only transactions recorded in the evidence file', () => {
    const evidence = readFileSync(resolve(root, 'docs/EVIDENCE.md'), 'utf8');
    for (const tx of EVIDENCE_TXS) expect(evidence, tx.label).toContain(tx.hash);
  });

  it('renders current transaction links and fees from the published run', () => {
    const { transactions } = JSON.parse(readFileSync(resolve(root, 'docs/evidence.json'), 'utf8'));
    const batch = JSON.parse(readFileSync(resolve(root, 'docs/measurements/batch.json'), 'utf8'));
    const html = page();
    const hashes = [...html.matchAll(/\b[a-f0-9]{64}\b/g)].map(([hash]) => hash);
    const keys = ['opening', 'nextTranche', 'todayFailed', 'todayOpened', 'rejection.a'];
    expect(hashes.sort()).toEqual([...keys.map((key) => transactions[key].hash), batch.real.hash].sort());
    expect(html).toContain(transactions.opening.feeStroops.toLocaleString('en-US'));
    expect(readFileSync(resolve(root, 'src/site/page.ts'), 'utf8')).not.toMatch(/[a-f0-9]{64}/);
  });
});
