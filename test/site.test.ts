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

  it('links the two demo pages and hides the repository links while REPO_URL is empty', () => {
    const html = page();
    expect(html).toContain('href="org.html"');
    expect(html).toContain('href="recipient.html"');
    expect(html).not.toContain('Run it locally');
    expect(html).not.toContain('EVIDENCE.md');
    const withRepo = page('https://example.org/farfield/');
    expect(withRepo).toContain('Run it locally');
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
    for (const text of [intro, hero]) {
      expect(text).toContain('Testnet demo');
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
