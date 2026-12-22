import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkFrozen, readFrozen } from '../scripts/lib/frozen';
import { SITE_URL } from '../src/core/brand';
import { copy as panelCopy, fill } from '../src/org/strings';
import { pageMode } from '../src/recipient/config';
import { copy as phoneCopy } from '../src/recipient/strings';
import { EVIDENCE_TXS, LARGE_IMAGES, PHONE_IMAGES, SITE_IMAGES, siteIndexCsp, siteIndexHtml } from '../src/site/page';
import type { RecordedRun } from '../src/site/recorded';
import { storyFacts } from '../src/site/story';

const root = resolve(import.meta.dirname, '..');
const read = (name: string) => readFileSync(resolve(root, 'src/site', name), 'utf8');
const styles = `${read('base.css')}\n${read('styles.css')}`;
const story = storyFacts(JSON.parse(read('recorded-run.json')) as RecordedRun, (hash) => checkFrozen(hash, readFrozen(hash)));
const page = (repoUrl = '') => siteIndexHtml({ styles, script: read('main.js'), repoUrl, story });
/** What the page says, without markup and the pages of code in its head. */
const words = (html: string) => html.split('</noscript>').at(-1)!.split('<script>')[0]!.replace(/<symbol[\s\S]*?<\/symbol>/g, '')
  .replace(/<br[^>]*>/g, '').replace(/<\/?(?:b|span|bdi|code|strong|i)\b[^>]*>/g, '').replace(/<[^>]+>/g, '\n').replace(/[ \t]+/g, ' ');
const scenes = (html: string) => [...html.matchAll(/<article class="scene[^"]*" id="([^"]+)">([\s\S]*?)<\/article>/g)].map(([, id, body]) => ({ id: id!, body: body! }));

describe('landing page', () => {
  it('loads nothing from outside the site', () => {
    const html = page();
    expect(html).not.toMatch(/<script[^>]+src=/i);
    expect(html).not.toMatch(/<link[^>]+rel="stylesheet"/i);
    expect(html).not.toMatch(/@import|url\(\s*['"]?https?:/i);
    const sources = [...html.matchAll(/\s(?:src|srcset|imagesrcset)="([^"]+)"/g)].flatMap((m) => m[1]!.split(',').map((part) => part.trim().split(/\s+/)[0]!));
    for (const [, href] of html.matchAll(/<link rel="preload"[^>]* href="([^"]+)"/g)) sources.push(href!);
    expect([...new Set(sources)].sort()).toEqual(SITE_IMAGES.map((name) => `img/${name}`).sort());
    expect(html).toContain(`content="${siteIndexCsp()}"`);
    expect(siteIndexCsp()).toContain("img-src 'self' data:");
  });

  it('ships every listed image and no other, small enough for the web', () => {
    expect(readdirSync(resolve(root, 'src/site/img')).sort()).toEqual([...SITE_IMAGES].sort());
    for (const name of SITE_IMAGES) {
      const file = resolve(root, 'src/site/img', name);
      expect(existsSync(file), name).toBe(true);
      expect(readFileSync(file).byteLength, name).toBeLessThan(250_000);
    }
  });

  it('gives a phone the small photographs first and the later ones when the page is there', () => {
    const html = page();
    for (const [picture] of html.matchAll(/<picture[\s\S]*?<\/picture>/g)) {
      const phone = /<source media="\(max-aspect-ratio: 3\/4\)" srcset="img\/([^" ]+)">/.exec(picture)?.[1];
      expect(PHONE_IMAGES, picture).toContain(phone);
      for (const [name] of picture.split('<img')[1]!.matchAll(/[\w-]+\.webp/g)) expect(LARGE_IMAGES, picture).toContain(name);
    }
    const [first, ...later] = scenes(html);
    expect(first!.body).not.toContain('loading="lazy"');
    for (const { id, body } of later) for (const [img] of body.matchAll(/<img\b[^>]*>/g)) expect(img, id).toContain('loading="lazy"');
    // What the first screen of a phone loads besides the page itself.
    const bytes = ['valley-evening-phone.webp', 'hand.webp'].map((name) => readFileSync(resolve(root, 'src/site/img', name)).byteLength);
    expect(bytes[0]! + bytes[1]!).toBeLessThan(250_000);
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

  it('labels every generated illustration and describes every photograph once', () => {
    const html = page();
    const label = 'Illustration, AI-generated';
    for (const { id, body } of scenes(html)) expect(body.split(label), id).toHaveLength(2);
    const sections = html.split('</article>').at(-1)!.split('<section').slice(1).filter((section) => section.includes('<img'));
    expect(sections).toHaveLength(3);
    for (const section of sections) expect(section.split(label)).toHaveLength(2);
    const described = new Set<string>();
    for (const [img] of html.matchAll(/<img\b[^>]*>/g)) {
      const [, name = ''] = /src="img\/([a-z-]+?)(?:-1440)?\.webp"/.exec(img)!;
      const [, alt] = /alt="([^"]*)"/.exec(img)!;
      if (alt) {
        expect(alt.length, img).toBeGreaterThanOrEqual(20);
        described.add(name);
      }
    }
    // The hand and its front are parts of a picture whose content is told in words.
    expect([...described].sort()).toEqual(['hold', 'table', 'team-table', 'valley-evening', 'valley-morning', 'valley-night']);
    expect(html).toContain('Testnet demo with fictional names.');
    expect(html).toContain('The phone and laptop screens are redrawn from the working demo, with values from the recorded run.');
  });

  it('says in every scene of the visit that the run is recorded, with the values of the record', () => {
    const html = page();
    expect(scenes(html).map(({ id }) => id)).toEqual(['evening', 'night', 'table', 'ledger-moment', 'morning']);
    for (const { id, body } of scenes(html)) expect(words(body), id).toContain(story.label);
    const text = words(html);
    for (const value of [story.code, story.programme, story.claimHash, story.received, `${story.amount} USDC`, story.refused.result, ...story.effects]) expect(text, value).toContain(value);
    for (const { hash } of [story.refused, story.paid]) expect(html).toContain(`href="https://stellar.expert/explorer/testnet/tx/${hash}"`);
    // Taken from the record, not typed.
    const source = read('visit.ts') + read('page.ts');
    for (const value of [story.code, story.amount, story.programme, story.received, story.claimHash, story.refused.hash.slice(0, 8), story.paid.hash.slice(0, 8), '22 Dec 2026']) {
      expect(source, value).not.toContain(value);
    }
  });

  it('shows the screens of the story in the words of the product', () => {
    const text = words(scenes(page()).map(({ body }) => body).join('\n'));
    const values = { code: story.code, hash: story.claimHash, value: story.amount, asset: 'USDC' };
    for (const line of [
      phoneCopy.onlineWelcome, phoneCopy.readyOffline, phoneCopy.restore, phoneCopy.createKey, phoneCopy.accountTitle, phoneCopy.registrationOnlineTitle,
      phoneCopy.registrationOnlineIntro, fill(phoneCopy.spendableXlm, { value: story.allowance }), phoneCopy.move, phoneCopy.cashOut, phoneCopy.payments,
      phoneCopy.refresh, fill(phoneCopy.paymentReceived, values), phoneCopy.transactionLink,
      panelCopy.heading, panelCopy.testnet, panelCopy.keysNote, panelCopy.inspectorTitle, panelCopy.signedTrust, panelCopy.signedAmount, panelCopy.signedSender,
      panelCopy.signedOrg, panelCopy.refLabel, fill(panelCopy.claimHash, values), panelCopy.hashNote, panelCopy.attest,
    ]) expect(text, line).toContain(line);
    const flat = text.replace(/\s+/g, ' ');
    expect(flat).toContain(fill(phoneCopy.showCode, values));
    expect(page()).toMatch(new RegExp(`${panelCopy.askCode.split('{code}')[0]!.trim()}<strong>${story.code}\\?</strong>`));
  });

  it('says where the page comes from and where the balance can be seen', () => {
    // A page from the officer's laptop stays offline (`pageMode`), so only the online page finds the balance by itself.
    expect(pageMode(false, { backedUp: true })).toBe('offline');
    const text = words(page()).replace(/\s+/g, ' ');
    expect(text).toContain('In the field, the page can also come from the officer’s laptop over local Wi-Fi.');
    expect(text).toContain('Once online, a recipient page opened from this site shows the payment by itself.');
    expect(text).toContain(`After the field setup, open it here and choose ${phoneCopy.restore}.`);
    expect(text).not.toContain('the open recipient page shows');
  });

  it('marks the airplane mode switch as a setting of the phone, not a part of the product', () => {
    const evening = scenes(page())[0]!.body;
    expect(evening).toMatch(/role="switch"[^>]* aria-describedby="phone-setting"[\s\S]*id="phone-setting">Phone setting</);
  });

  it('works without the script: nothing to press that would do nothing', () => {
    const html = page();
    const without = /<noscript><style>([\s\S]*?)<\/style><\/noscript>/.exec(html)![1]!;
    for (const hidden of ['.switch', '.cue', 'button.button', 'button.attest']) expect(without).toContain(hidden);
    expect(html.split('</noscript>')[1]).not.toMatch(/<h[12][^>]*hidden/);
  });

  it('shows the hosted route, costs and scope in the right sections', () => {
    const html = page();
    const readme = readFileSync(resolve(root, 'README.md'), 'utf8');
    const intro = readme.split('\n').slice(0, 25).join('\n');
    const hero = html.split('<header')[1]!.split('</article>')[0]!;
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
    const hashes = [...new Set([...html.matchAll(/\b[a-f0-9]{64}\b/g)].map(([hash]) => hash))];
    const keys = ['opening', 'nextTranche', 'todayFailed', 'todayOpened', 'rejection.a'];
    expect(hashes.sort()).toEqual([...keys.map((key) => transactions[key].hash), batch.real.hash, story.refused.hash, story.paid.hash].sort());
    expect(html).toContain(transactions.opening.feeStroops.toLocaleString('en-US'));
    for (const name of ['page.ts', 'visit.ts', 'story.ts']) expect(read(name)).not.toMatch(/[a-f0-9]{64}/);
  });
});
